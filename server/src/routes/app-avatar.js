// Фото профиля, которое человек ставит себе в приложении. Его видят собеседники: в чатах, звонках, поиске.
// У врача или медцентра фото из страницы профиля (панель) главнее; это — запасное.
import { HttpError } from '../lib.js';
import { sniff } from './hk-messages.js';
import { isPro, upsertChange } from './profile-changes.js';
import { tx } from '../lib.js';

const MAX = 2 * 1024 * 1024;
/** SQL: адрес фото пользователя (u — псевдоним таблицы users): сначала фото страницы профиля, затем фото из приложения. */
export const AVATAR_URL = (u) => `coalesce(
  (SELECT '/api/app/profile-media/' || pm.id FROM profile_media pm WHERE pm.profile_id = ${u}.id AND pm.kind = 'avatar' ORDER BY pm.pos, pm.created_at LIMIT 1),
  (SELECT '/api/app/user-avatar/' || ua.user_id || '?v=' || extract(epoch FROM ua.updated_at)::bigint FROM user_avatars ua WHERE ua.user_id = ${u}.id))`;

export default async function (app) {
  const { db } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX + 1024 }, (req, body, done) => done(null, body));

  app.post('/app/me/avatar', { onRequest: app.appAuth(), bodyLimit: MAX + 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    if (!Buffer.isBuffer(req.body) || req.body.length > MAX) throw new HttpError(400, 'bad_media');
    const t = sniff(req.body, 'x.jpg');
    if (!t || t.kind !== 'image' || t.mime === 'image/gif') throw new HttpError(400, 'bad_media');
    // Врач и медцентр меняют фото только через модерацию: фото уходит в заявку.
    if (isPro(req.auth.user)) { await tx(db, (q) => upsertChange(q, req.auth.user.id, {}, { mime: t.mime, data: req.body })); return { pending: true }; }
    const r = await db.query(`INSERT INTO user_avatars(user_id, mime, data) VALUES($1,$2,$3)
      ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now() RETURNING extract(epoch FROM updated_at)::bigint AS v`,
    [req.auth.user.id, t.mime, req.body]);
    return { url: `/api/app/user-avatar/${req.auth.user.id}?v=${r.rows[0].v}` };
  });
  app.post('/app/me/avatar/delete', { preHandler: app.appAuth() }, async (req) => {
    if (isPro(req.auth.user)) { await tx(db, (q) => upsertChange(q, req.auth.user.id, {}, 'remove')); return { pending: true }; }
    await db.query('DELETE FROM user_avatars WHERE user_id = $1', [req.auth.user.id]);
    return { ok: true };
  });
  // Смотреть фото может любой вошедший в приложение; фото заблокированных и удалённых не отдаются.
  app.get('/app/user-avatar/:id', { preHandler: app.appAuth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req, reply) => {
    const r = (await db.query(`SELECT a.mime, a.data FROM user_avatars a JOIN users u ON u.id = a.user_id WHERE a.user_id = $1 AND (u.status = 'active' OR u.id = $2)`, [req.params.id, req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('content-type', r.mime).header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, max-age=86400').send(r.data);
  });
}
