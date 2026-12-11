// Своё фото в панели: любой вошедший админ меняет только своё; смотреть фото могут все, кто вошёл в панель.
import { audit, tx, HttpError } from '../lib.js';
import { sniff } from './hk-messages.js';

const MAX = 2 * 1024 * 1024;

export default async function (app) {
  const { db } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX + 1024 }, (req, body, done) => done(null, body));

  app.post('/me/avatar', { onRequest: app.panel(), bodyLimit: MAX + 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    if (!Buffer.isBuffer(req.body) || req.body.length > MAX) throw new HttpError(400, 'bad_media');
    const t = sniff(req.body, 'x.jpg');
    if (!t || t.kind !== 'image' || t.mime === 'image/gif') throw new HttpError(400, 'bad_media');
    return tx(db, async (q) => {
      const r = await q.query(
        `INSERT INTO admin_avatars(user_id, mime, data) VALUES($1,$2,$3)
         ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now() RETURNING extract(epoch FROM updated_at)::bigint AS v`,
        [req.auth.user.id, t.mime, req.body]);
      await audit(q, { req, action: 'admin.avatar_set', targetType: 'user', targetId: req.auth.user.id, after: { bytes: req.body.length } });
      return { url: `/api/panel/avatar/${req.auth.user.id}?v=${r.rows[0].v}` };
    });
  });

  app.post('/me/avatar/delete', { onRequest: app.panel() }, async (req) =>
    tx(db, async (q) => {
      await q.query('DELETE FROM admin_avatars WHERE user_id = $1', [req.auth.user.id]);
      await audit(q, { req, action: 'admin.avatar_delete', targetType: 'user', targetId: req.auth.user.id });
      return { ok: true };
    }));

  app.get('/avatar/:id', { onRequest: app.panel(), schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req, reply) => {
    const r = (await db.query('SELECT mime, data FROM admin_avatars WHERE user_id = $1', [req.params.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('content-type', r.mime).header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, max-age=86400').send(r.data);
  });
}
