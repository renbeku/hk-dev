// «Мои документы» в приложении: снимки, фото и файлы пользователя. Видит, скачивает и удаляет их только владелец.
// В списке также фото со страницы аккаунта (галерея врача или медцентра) — кроме фото профиля; фото из переписок сюда не попадают.
import { HttpError } from '../lib.js';
import { sniff } from './hk-messages.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { params: { type: 'object', required: ['id'], properties: { id: uuid } } };
const MAX_MB = 15, MAX_COUNT = 300;
const cleanName = (n) => String(n || 'file').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '').trim().slice(0, 120) || 'file';

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  if (!app.hasContentTypeParser('application/octet-stream'))
    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 26 * 1024 * 1024 }, (req, body, done) => done(null, body));

  app.get('/app/me/documents', { preHandler: auth() }, async (req, reply) => {
    const me = req.auth.user.id;
    const docs = (await db.query(`SELECT id, kind, mime, name, size, created_at FROM user_documents WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_COUNT}`, [me])).rows;
    const page = (await db.query(`SELECT id, mime, size, created_at FROM profile_media WHERE profile_id = $1 AND kind = 'gallery' ORDER BY pos, created_at`, [me])).rows;
    reply.header('Cache-Control', 'no-store');
    return {
      items: docs.map((d) => ({ id: d.id, kind: d.kind, mime: d.mime, name: d.name, size: d.size, createdAt: d.created_at, url: `/api/app/me/documents/${d.id}`, own: true }))
        .concat(page.map((m, i) => ({ id: m.id, kind: 'photo', mime: m.mime, name: `Фото со страницы ${i + 1}`, size: m.size, createdAt: m.created_at, url: `/api/app/profile-media/${m.id}`, own: false, source: 'page' }))),
    };
  });

  app.post('/app/me/documents', {
    onRequest: auth(), bodyLimit: 26 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, kind: { type: 'string', enum: ['photo', 'xray', 'file'] } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_media');
    const name = cleanName(req.query.name), t = sniff(req.body, name);
    if (!t || req.body.length > MAX_MB * 1024 * 1024) throw new HttpError(400, 'bad_media');
    if ((await db.query('SELECT count(*)::int n FROM user_documents WHERE user_id = $1', [me])).rows[0].n >= MAX_COUNT) throw new HttpError(400, 'too_many_documents');
    const kind = t.kind === 'image' ? (req.query.kind === 'xray' ? 'xray' : 'photo') : 'file';
    const r = await db.query('INSERT INTO user_documents(user_id, kind, mime, name, size, data) VALUES($1,$2,$3,$4,$5,$6) RETURNING id, created_at',
      [me, kind, t.mime, name, req.body.length, req.body]);
    const d = r.rows[0];
    return { id: d.id, kind, mime: t.mime, name, size: req.body.length, createdAt: d.created_at, url: `/api/app/me/documents/${d.id}`, own: true };
  });

  app.get('/app/me/documents/:id', { preHandler: auth(), schema: idParams }, async (req, reply) => {
    const d = (await db.query('SELECT mime, name, data FROM user_documents WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.user.id])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    const inline = d.mime.startsWith('image/') || d.mime.startsWith('video/') || d.mime.startsWith('audio/') || d.mime === 'application/pdf';
    return reply.header('Content-Type', d.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, max-age=3600').header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(d.name)}`).send(d.data);
  });

  app.delete('/app/me/documents/:id', { preHandler: auth(), schema: idParams }, async (req) => {
    const r = await db.query('DELETE FROM user_documents WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
}
