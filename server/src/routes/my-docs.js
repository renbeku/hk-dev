import { readMirroredBlob, copyBlobIfEnabled, reserveExternalBlob, confirmExternalBlob } from '../blob-storage.js';
// «Мои документы» в приложении: снимки, фото и файлы пользователя. Видит, скачивает и удаляет их только владелец.
// Новые документы шифруются на телефоне ключом аккаунта (e2ee.js): приходит шифротекст и конверт в заголовке X-HK-Doc-Enc,
// имя и тип сервер не знает. Старые открытые документы приложение заменяет зашифрованными (PUT).
// В списке также фото со страницы аккаунта (галерея врача или медцентра) — кроме фото профиля; фото из переписок сюда не попадают.
import { HttpError, tx } from '../lib.js';
import { sniff } from './hk-messages.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { params: { type: 'object', required: ['id'], properties: { id: uuid } } };
const MAX_MB = 15, MAX_COUNT = 300;
// Конверт: JSON из base64-полей, без ключей в открытом виде (ключ файла упакован для владельца).
const ENC_RE = /^\{[A-Za-z0-9+/=":,{}_]{20,4000}\}$/;
const encOf = (req) => { const v = req.headers['x-hk-doc-enc']; if (v == null) return null; const s = String(v); if (!ENC_RE.test(s)) throw new HttpError(400, 'bad_media'); try { JSON.parse(s); } catch { throw new HttpError(400, 'bad_media'); } return s; };
const cleanName = (n) => String(n || 'file').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '').trim().slice(0, 120) || 'file';

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  if (!app.hasContentTypeParser('application/octet-stream'))
    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 26 * 1024 * 1024 }, (req, body, done) => done(null, body));

  app.get('/app/me/documents', { preHandler: auth() }, async (req, reply) => {
    const me = req.auth.user.id;
    const docs = (await db.query(`SELECT id, kind, mime, name, size, enc, created_at FROM user_documents WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_COUNT}`, [me])).rows;
    const page = (await db.query(`SELECT id, mime, size, created_at FROM profile_media WHERE profile_id = $1 AND kind = 'gallery' ORDER BY pos, created_at`, [me])).rows;
    reply.header('Cache-Control', 'no-store');
    return {
      items: docs.map((d) => ({ id: d.id, kind: d.kind, mime: d.mime, name: d.name, size: d.size, createdAt: d.created_at, url: `/api/app/me/documents/${d.id}`, own: true, ...(d.enc ? { enc: d.enc } : {}) }))
        .concat(page.map((m, i) => ({ id: m.id, kind: 'photo', mime: m.mime, name: `Фото со страницы ${i + 1}`, size: m.size, createdAt: m.created_at, url: `/api/app/profile-media/${m.id}`, own: false, source: 'page' }))),
    };
  });

  app.post('/app/me/documents', {
    onRequest: auth(), bodyLimit: 26 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, kind: { type: 'string', enum: ['photo', 'xray', 'file'] } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_media');
    const enc = encOf(req);
    let kind, mime, name;
    if (enc) {   // зашифрованный: содержимое не проверить, только размер (шифротекст на 16 байт длиннее файла)
      if (!req.body.length || req.body.length > MAX_MB * 1024 * 1024 + 16) throw new HttpError(400, 'bad_media');
      kind = ['photo', 'xray', 'file'].includes(req.query.kind) ? req.query.kind : 'file';
      mime = 'application/octet-stream'; name = '';
    } else {
      name = cleanName(req.query.name);
      const t = sniff(req.body, name);
      if (!t || req.body.length > MAX_MB * 1024 * 1024) throw new HttpError(400, 'bad_media');
      kind = t.kind === 'image' ? (req.query.kind === 'xray' ? 'xray' : 'photo') : 'file';
      mime = t.mime;
    }
    let prepared=null;
    if(enc&&app.cfg.medicalS3Only){
      if((await db.query('SELECT count(*)::int n FROM user_documents WHERE user_id=$1',[me])).rows[0].n>=MAX_COUNT)throw new HttpError(400,'too_many_documents');
      prepared=await reserveExternalBlob(db,app.objectStorage,'user_documents','medical',req.body);
    }
    const result = await tx(db, async (q) => {
      // Both encrypted and legacy uploads share the same per-account limit.
      // Serialize just the short count+insert transaction, not upload or validation.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['my-documents:' + me]);
      if ((await q.query('SELECT count(*)::int n FROM user_documents WHERE user_id = $1', [me])).rows[0].n >= MAX_COUNT) throw new HttpError(400, 'too_many_documents');
      const d=prepared?(await q.query('INSERT INTO user_documents(id,user_id,kind,mime,name,size,data,enc,storage_object_id) VALUES($1,$2,$3,$4,$5,$6,NULL,$7,$8) RETURNING id,created_at',[prepared.id,me,kind,mime,name,req.body.length,enc,await confirmExternalBlob(q,prepared)])).rows[0]:
        (await q.query('INSERT INTO user_documents(user_id, kind, mime, name, size, data, enc) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id, created_at',[me,kind,mime,name,req.body.length,req.body,enc])).rows[0];
      return { id: d.id, kind, mime, name, size: req.body.length, createdAt: d.created_at, url: `/api/app/me/documents/${d.id}`, own: true, ...(enc ? { enc } : {}) };
    });
    if(enc&&!prepared) await copyBlobIfEnabled(app,req,'user_documents',result.id);
    return result;
  });

  app.get('/app/me/documents/:id', { preHandler: auth(), schema: idParams }, async (req, reply) => {
    const d = await readMirroredBlob(db,app.objectStorage,'user_documents',async () => (await db.query('SELECT id,mime,name,data,enc,storage_object_id FROM user_documents WHERE id=$1 AND user_id=$2',[req.params.id,req.auth.user.id])).rows[0]);
    if (!d) throw new HttpError(404, 'not_found');
    if (d.enc) return reply.header('Content-Type', 'application/octet-stream').header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, no-store').send(d.data);
    const inline = d.mime.startsWith('image/') || d.mime.startsWith('video/') || d.mime.startsWith('audio/') || d.mime === 'application/pdf';
    return reply.header('Content-Type', d.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, max-age=3600').header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(d.name)}`).send(d.data);
  });

  // Заменить старый открытый документ зашифрованным (приложение делает это само). Уже зашифрованный не трогается.
  app.put('/app/me/documents/:id', {
    onRequest: auth(), bodyLimit: 26 * 1024 * 1024, config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: { ...idParams, querystring: { type: 'object', properties: { kind: { type: 'string', enum: ['photo', 'xray', 'file'] } } } },
  }, async (req) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length || req.body.length > MAX_MB * 1024 * 1024 + 16) throw new HttpError(400, 'bad_media');
    const enc = encOf(req); if (!enc) throw new HttpError(400, 'bad_media');
    const r = await db.query(`UPDATE user_documents SET data = $3, enc = $4, size = $5, mime = 'application/octet-stream', name = ''
      WHERE id = $1 AND user_id = $2 AND enc IS NULL RETURNING id`, [req.params.id, req.auth.user.id, req.body, enc, req.body.length]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    await copyBlobIfEnabled(app,req,'user_documents',req.params.id);
    return { ok: true };
  });

  app.delete('/app/me/documents/:id', { preHandler: auth(), schema: idParams }, async (req) => {
    const r = await db.query('DELETE FROM user_documents WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
}
