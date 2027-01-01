import { readMirroredBlob, copyBlobIfEnabled } from '../blob-storage.js';
// Фото профиля, которое человек ставит себе в приложении. Его видят собеседники: в чатах, звонках, поиске.
// У врача или медцентра фото из страницы профиля (панель) главнее; это — запасное.
import { HttpError } from '../lib.js';
import { sniff } from './hk-messages.js';
import { upsertChange } from './profile-changes.js';
import { tx } from '../lib.js';
import { tryOpen } from '../read-only.js';

const MAX = 2 * 1024 * 1024;
/** SQL: адрес фото пользователя (u — псевдоним таблицы users): сначала фото страницы профиля, затем фото из приложения. */
export const AVATAR_URL = (u) => `coalesce(
  (SELECT '/api/app/profile-media/' || pm.id FROM profile_media pm WHERE pm.profile_id = ${u}.id AND pm.kind = 'avatar' ORDER BY pm.pos, pm.created_at LIMIT 1),
  (SELECT '/api/app/user-avatar/' || ua.user_id || '?v=' || extract(epoch FROM ua.updated_at)::bigint FROM user_avatars ua WHERE ua.user_id = ${u}.id))`;
/** То же фото для открытой страницы /ник и превью ссылки: сначала фото страницы, иначе то, которое человек поставил в приложении. id: выражение SQL с номером аккаунта. */
export const PUBLIC_AVATAR = (id) => `coalesce(
  (SELECT '/api/public/profile-media/' || pm.id FROM profile_media pm WHERE pm.profile_id = ${id} AND pm.kind = 'avatar' ORDER BY pm.pos, pm.created_at LIMIT 1),
  (SELECT '/api/public/user-avatar/' || ua.user_id || '?v=' || extract(epoch FROM ua.updated_at)::bigint FROM user_avatars ua WHERE ua.user_id = ${id}))`;

/** SQL: то же фото для панели (маршрут /accounts/:id/photo, право «accounts»); v меняется вместе с фото, поэтому кэш не показывает прежнее. */
export const PANEL_PHOTO = (u) => `coalesce(
  (SELECT '/accounts/' || ${u}.id || '/photo?v=' || pm.id FROM profile_media pm WHERE pm.profile_id = ${u}.id AND pm.kind = 'avatar' ORDER BY pm.pos, pm.created_at LIMIT 1),
  (SELECT '/accounts/' || ${u}.id || '/photo?v=' || (extract(epoch FROM ua.updated_at) * 1000)::bigint FROM user_avatars ua WHERE ua.user_id = ${u}.id))`;

export default async function (app) {
  const { db } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX + 1024 }, (req, body, done) => done(null, body));

  app.post('/app/me/avatar', { onRequest: app.appAuth(), bodyLimit: MAX + 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    if (!Buffer.isBuffer(req.body) || req.body.length > MAX) throw new HttpError(400, 'bad_media');
    const t = sniff(req.body, 'x.jpg');
    if (!t || t.kind !== 'image' || t.mime === 'image/gif') throw new HttpError(400, 'bad_media');
    // Фото меняется только через модерацию (у всех: пациент, врач, медцентр): фото уходит в заявку.
    // Для режима чтения шаг «фото» засчитан уже при загрузке; другие увидят фото после одобрения.
    const id=await tx(db, async (q) => { const id=await upsertChange(q, req.auth.user.id, {}, { mime: t.mime, data: req.body }); await tryOpen(q, app, req.auth.user.id, req); return id; });
    if(id)await copyBlobIfEnabled(app,req,'profile_change_requests',id);
    return { pending: true };
  });
  // Удалить фото нельзя: его можно только заменить новым (через модерацию).
  app.post('/app/me/avatar/delete', { preHandler: app.appAuth() }, async () => { throw new HttpError(400, 'photo_cannot_remove'); });
  // Смотреть фото может любой вошедший в приложение; фото заблокированных и удалённых не отдаются.
  app.get('/app/user-avatar/:id', { preHandler: app.appAuth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req, reply) => {
    const r = await readMirroredBlob(db,app.objectStorage,'user_avatars',async () => (await db.query(`SELECT a.user_id AS id,a.mime,a.data,a.storage_object_id,CASE WHEN u.role='clinic' THEN 'organizations' ELSE 'profiles' END AS storage_class FROM user_avatars a JOIN users u ON u.id = a.user_id WHERE a.user_id = $1 AND (u.status = 'active' OR u.id = $2)`, [req.params.id, req.auth.user.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('content-type', r.mime).header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, max-age=86400').send(r.data);
  });
}
