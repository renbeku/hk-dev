// «Заметки» владельца (HKS): личное облако супер админа в панели. Текст, фото, видео и документы.
// Видит, меняет и удаляет их только владелец (app.panel({ owner: true })).
// Всё хранится зашифрованным ключом сервера HK_FILE_KEY (AES-256-GCM, filekey.js): заголовок, текст, имена файлов
// и сами файлы. В базе и её резервных копиях открытого текста нет.
// Файлы до 500 МБ: тело запроса читается потоком и режется на части по 1 МБ, каждая часть шифруется отдельно
// (AAD: файл и номер части) и ложится строкой в owner_note_chunks. Так память службы не растёт с размером файла,
// а видео отдаётся по частям (Range): расшифровываются только нужные куски.
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { copyBlobIfEnabled, readMirroredBlob } from '../blob-storage.js';
import { audit, HttpError } from '../lib.js';
import { sealBuf, openBuf, sealStr, openStr } from '../filekey.js';
import { sniff } from './hk-messages.js';
import { parseRange } from '../media.js';

export const CHUNK = 1024 * 1024;
export const FILE_MAX = 500 * 1024 * 1024;
const NOTES_MAX = 2000, FILES_PER_NOTE = 100;
const uuid = { type: 'string', format: 'uuid' };
const idParams = { type: 'object', required: ['id'], properties: { id: uuid } };
const cleanName = (n) => String(n || 'file').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '').trim().slice(0, 160) || 'file';
const INLINE = new Set(['image', 'video', 'audio']);
const aadNote = (id, f) => `owner_note|${id}|${f}`;
const aadFile = (id) => `owner_note_file|${id}|name`;
const aadChunk = (id, i) => `owner_note_chunk|${id}|${i}`;

export default async function (app) {
  const { db, cfg } = app;
  const owner = () => app.panel({ owner: true });
  const key = () => { if (!cfg.fileKey) throw new HttpError(503, 'file_key_missing'); return cfg.fileKey; };

  // Тело загрузки не читается целиком: обработчик получает поток (проверка владельца идёт раньше, в preValidation).
  if (app.hasContentTypeParser('application/octet-stream')) app.removeContentTypeParser('application/octet-stream');
  app.addContentTypeParser('application/octet-stream', (req, payload, done) => done(null, payload));

  // Недогруженные файлы (обрыв связи) убираются при старте службы.
  app.addHook('onReady', async () => { await db.query(`DELETE FROM owner_note_files WHERE NOT done AND created_at < now() - interval '1 day'`); });

  const noteOut = (k, r) => ({
    id: r.id, title: openStr(k, r.title_enc, aadNote(r.id, 'title')), body: openStr(k, r.body_enc, aadNote(r.id, 'body')),
    createdAt: r.created_at, updatedAt: r.updated_at, files: [],
  });
  const fileOut = (k, f) => ({ id: f.id, name: openStr(k, f.name_enc, aadFile(f.id)), kind: f.kind, mime: f.mime, size: Number(f.size), createdAt: f.created_at });

  app.get('/notes', { preHandler: owner() }, async (req) => {
    const k = key(), uid = req.auth.user.id;
    const notes = (await db.query('SELECT id, title_enc, body_enc, created_at, updated_at FROM owner_notes WHERE owner_id = $1 ORDER BY updated_at DESC', [uid])).rows.map((r) => noteOut(k, r));
    const byId = new Map(notes.map((n) => [n.id, n]));
    const files = (await db.query(
      `SELECT f.id, f.note_id, f.name_enc, f.kind, f.mime, f.size, f.created_at FROM owner_note_files f JOIN owner_notes n ON n.id = f.note_id
        WHERE n.owner_id = $1 AND f.done ORDER BY f.created_at`, [uid])).rows;
    for (const f of files) byId.get(f.note_id)?.files.push(fileOut(k, f));
    return notes;
  });

  const noteBody = { type: 'object', additionalProperties: false, properties: { title: { type: 'string', maxLength: 200 }, body: { type: 'string', maxLength: 100000 } } };
  const mine = async (req, id) => {
    const r = (await db.query('SELECT id FROM owner_notes WHERE id = $1 AND owner_id = $2', [id, req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
  };

  app.post('/notes', { preHandler: owner(), schema: { body: noteBody } }, async (req) => {
    const k = key(), id = randomUUID(), uid = req.auth.user.id;
    if ((await db.query('SELECT count(*)::int AS n FROM owner_notes WHERE owner_id = $1', [uid])).rows[0].n >= NOTES_MAX) throw new HttpError(409, 'too_many');
    await db.query('INSERT INTO owner_notes(id, owner_id, title_enc, body_enc) VALUES($1,$2,$3,$4)',
      [id, uid, sealStr(k, (req.body.title || '').trim(), aadNote(id, 'title')), sealStr(k, req.body.body || '', aadNote(id, 'body'))]);
    return { id };
  });

  app.patch('/notes/:id', { preHandler: owner(), schema: { params: idParams, body: noteBody } }, async (req) => {
    const k = key(), { id } = req.params;
    await mine(req, id);
    const set = [], vals = [id];
    if (req.body.title !== undefined) { vals.push(sealStr(k, req.body.title.trim(), aadNote(id, 'title'))); set.push(`title_enc = $${vals.length}`); }
    if (req.body.body !== undefined) { vals.push(sealStr(k, req.body.body, aadNote(id, 'body'))); set.push(`body_enc = $${vals.length}`); }
    await db.query(`UPDATE owner_notes SET ${[...set, 'updated_at = now()'].join(', ')} WHERE id = $1`, vals);
    return { ok: true };
  });

  app.delete('/notes/:id', { preHandler: owner(), schema: { params: idParams } }, async (req) => {
    await mine(req, req.params.id);
    await db.query('DELETE FROM owner_notes WHERE id = $1', [req.params.id]);   // файлы и их части удаляются каскадом
    await audit(db, { req, action: 'notes.delete', targetType: 'owner_note', targetId: req.params.id });
    return { ok: true };
  });

  // Загрузка файла в заметку: ?name=, тело — сам файл (application/octet-stream), до 500 МБ.
  app.post('/notes/:id/files', {
    preHandler: owner(),
    schema: { params: idParams, querystring: { type: 'object', properties: { name: { type: 'string', maxLength: 300 } } } },
  }, async (req) => {
    const k = key(), noteId = req.params.id;
    await mine(req, noteId);
    if (!req.body || typeof req.body.on !== 'function') throw new HttpError(415, 'bad_media');
    const declared = Number(req.headers['content-length']);
    if (declared > FILE_MAX) { req.body.resume(); throw new HttpError(413, 'too_large'); }
    if ((await db.query('SELECT count(*)::int AS n FROM owner_note_files WHERE note_id = $1', [noteId])).rows[0].n >= FILES_PER_NOTE) { req.body.resume(); throw new HttpError(409, 'too_many'); }
    const fid = randomUUID(), name = cleanName(req.query.name);
    await db.query('INSERT INTO owner_note_files(id, note_id, name_enc) VALUES($1,$2,$3)', [fid, noteId, sealStr(k, name, aadFile(fid))]);
    let idx = 0, size = 0, head = null, parts = [], len = 0;
    const chunkIds=[];
    const put = async (buf) => {
      if (idx === 0) head = buf.subarray(0, 64);
      const row=await db.query('INSERT INTO owner_note_chunks(file_id, idx, data) VALUES($1,$2,$3) RETURNING object_source_id', [fid, idx, sealBuf(k, buf, aadChunk(fid, idx))]);
      chunkIds.push(row.rows[0].object_source_id);
      idx++;
    };
    try {
      for await (const piece of req.body) {
        size += piece.length;
        if (size > FILE_MAX) throw new HttpError(413, 'too_large');
        parts.push(piece); len += piece.length;
        while (len >= CHUNK) {
          const all = Buffer.concat(parts, len);
          await put(all.subarray(0, CHUNK));
          parts = [all.subarray(CHUNK)]; len -= CHUNK;
        }
      }
      if (len) await put(Buffer.concat(parts, len));
      if (!size) throw new HttpError(400, 'empty');
      const t = (head && head.length >= 12 && sniff(head, name)) || { kind: 'document', mime: 'application/octet-stream' };
      // Офисные документы (zip и ole) отдаются как файл для скачивания, а не открываются в панели.
      await db.query('UPDATE owner_note_files SET kind = $2, mime = $3, size = $4, chunks = $5, done = true WHERE id = $1', [fid, t.kind, t.mime, size, idx]);
      await db.query('UPDATE owner_notes SET updated_at = now() WHERE id = $1', [noteId]);
      if(chunkIds.length<=4)for(const id of chunkIds)await copyBlobIfEnabled(app,req,'owner_note_chunks',id);
      return { id: fid, name, kind: t.kind, mime: t.mime, size };
    } catch (e) {
      await db.query('DELETE FROM owner_note_files WHERE id = $1', [fid]).catch(() => {});
      if (!req.body.readableEnded) req.body.resume();
      throw e instanceof HttpError ? e : new HttpError(400, 'upload_failed');
    }
  });

  const fileOf = async (req) => {
    const f = (await db.query(
      `SELECT f.id, f.name_enc, f.kind, f.mime, f.size, f.chunks FROM owner_note_files f JOIN owner_notes n ON n.id = f.note_id
        WHERE f.id = $1 AND n.owner_id = $2 AND f.done`, [req.params.id, req.auth.user.id])).rows[0];
    if (!f) throw new HttpError(404, 'not_found');
    return f;
  };

  // Отдача файла. Range поддерживается для всех файлов: видео на iPhone без него не играет, большие файлы докачиваются.
  app.get('/notes/files/:id', { preHandler: owner(), schema: { params: idParams } }, async (req, reply) => {
    const k = key(), f = await fileOf(req), size = Number(f.size), name = openStr(k, f.name_enc, aadFile(f.id));
    const inline = INLINE.has(f.kind) || f.mime === 'application/pdf';
    reply.header('Content-Type', f.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-store').header('Accept-Ranges', 'bytes')
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`);
    let start = 0, end = size - 1;
    const r = parseRange(req.headers.range, size);
    if (r === 'bad') return reply.code(416).header('Content-Range', `bytes */${size}`).send(Buffer.alloc(0));
    if (r) { ({ start, end } = r); reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`); }
    reply.header('Content-Length', String(end - start + 1));
    if (req.method === 'HEAD') return reply.send();
    const first = Math.floor(start / CHUNK), last = Math.floor(end / CHUNK);
    async function* parts() {
      for (let i = first; i <= last; i++) {
        const row=await readMirroredBlob(db,app.objectStorage,'owner_note_chunks',async()=>(await db.query(`SELECT c.object_source_id AS id,c.data,c.storage_object_id FROM owner_note_chunks c JOIN owner_note_files f ON f.id=c.file_id JOIN owner_notes n ON n.id=f.note_id WHERE c.file_id=$1 AND c.idx=$2 AND f.done AND n.owner_id=$3`,[f.id,i,req.auth.user.id])).rows[0]);
        if (!row) throw new Error('chunk missing');
        const buf = openBuf(k, row.data, aadChunk(f.id, i));
        const from = i === first ? start - i * CHUNK : 0, to = i === last ? end - i * CHUNK + 1 : buf.length;
        yield buf.subarray(from, to);
      }
    }
    return reply.send(Readable.from(parts()));
  });

  app.delete('/notes/files/:id', { preHandler: owner(), schema: { params: idParams } }, async (req) => {
    const f = await fileOf(req);
    await db.query('DELETE FROM owner_note_files WHERE id = $1', [f.id]);
    await audit(db, { req, action: 'notes.file_delete', targetType: 'owner_note_file', targetId: f.id });
    return { ok: true };
  });
}
