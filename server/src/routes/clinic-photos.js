import { readMirroredBlob, copyBlobIfEnabled } from '../blob-storage.js';
// Фото сотрудников медцентра. Своё меняет сам сотрудник, фото остальных владелец. Пациенты их не видят,
// поэтому модерации нет; в базе снимок лежит зашифрованным ключом HK_FILE_KEY.
import { tx, HttpError } from '../lib.js';
import { clinicAudit } from '../clinic.js';
import { openBuf, sealBuf } from '../filekey.js';
import { sniff } from './hk-messages.js';

const MAX = 2 * 1024 * 1024, MIME = ['image/jpeg', 'image/png', 'image/webp'];
const byId = { params: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } };
const aad = (id) => 'clinic_photo|' + id;

/** Отдаёт фото сотрудника этого медцентра; панель пользуется тем же. */
export async function sendPhoto(app, reply, clinicId, memberId) {
  const r = await readMirroredBlob(app.db,app.objectStorage,'clinic_photos',async () => (await app.db.query('SELECT p.member_id AS id,p.mime,p.data_enc AS data,p.storage_object_id FROM clinic_photos p JOIN clinic_members m ON m.id = p.member_id WHERE m.id = $1 AND m.clinic_id = $2', [memberId, clinicId])).rows[0]);
  if (!r) throw new HttpError(404, 'not_found');
  if (!app.cfg.fileKey) throw new HttpError(503, 'file_key_missing');
  return reply.header('content-type', r.mime).header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, max-age=300').send(openBuf(app.cfg.fileKey, r.data, aad(memberId)));
}

export default async function (app) {
  const { db, cfg } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX + 1024 }, (req, body, done) => done(null, body));
  // Права проверяются до чтения файла.
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }];
  const upload = { onRequest: guard, bodyLimit: MAX + 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  /** Чью карточку меняем: свою или, для владельца, чужую; уволенных не трогаем. */
  async function target(q, req) {
    const id = req.params.id ?? req.auth.member.id;
    const m = (await q.query(`SELECT id, full_name FROM clinic_members WHERE id = $1 AND clinic_id = $2 AND status <> 'dismissed' FOR UPDATE`, [id, req.auth.member.clinic_id])).rows[0];
    if (!m) throw new HttpError(404, 'not_found');
    return m;
  }
  const save = async (req) => {
    const t = Buffer.isBuffer(req.body) && req.body.length <= MAX ? sniff(req.body, 'x.jpg') : null;
    if (!t || !MIME.includes(t.mime)) throw new HttpError(400, 'bad_media');
    if (!cfg.fileKey) throw new HttpError(503, 'file_key_missing');
    const result = await tx(db, async (q) => {
      const m = await target(q, req);
      const r = (await q.query(`INSERT INTO clinic_photos(member_id, mime, data_enc) VALUES($1,$2,$3)
        ON CONFLICT (member_id) DO UPDATE SET mime = EXCLUDED.mime, data_enc = EXCLUDED.data_enc, updated_at = now() RETURNING ${PHOTO_V('updated_at')} AS v`, [m.id, t.mime, sealBuf(cfg.fileKey, req.body, aad(m.id))])).rows[0];
      await clinicAudit(q, { req, action: 'member.photo', target: m.full_name });
      return { photo: photoUrl(m.id, r.v), memberId:m.id };
    });
    await copyBlobIfEnabled(app,req,'clinic_photos',result.memberId);
    return {photo:result.photo};
  };
  const drop = (req) => tx(db, async (q) => {
    const m = await target(q, req);
    if ((await q.query('DELETE FROM clinic_photos WHERE member_id = $1', [m.id])).rowCount) await clinicAudit(q, { req, action: 'member.photo_off', target: m.full_name });
    return { photo: null };
  });
  app.post('/me/photo', upload, save);
  app.delete('/me/photo', { onRequest: guard }, drop);
  app.post('/members/:id/photo', { ...upload, schema: byId }, save);
  app.delete('/members/:id/photo', { onRequest: guard, schema: byId }, drop);
  app.get('/photo/:id', { onRequest: guard, config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: byId }, (req, reply) => sendPhoto(app, reply, req.auth.member.clinic_id, req.params.id));
}

/** SQL: версия фото для адреса; меняется вместе со снимком, поэтому кэш не показывает прежний. */
export const PHOTO_V = (col) => `(extract(epoch FROM ${col}) * 1000)::bigint`;
export const photoUrl = (id, v) => (v ? `/api/app/clinic/photo/${id}?v=${v}` : null);
