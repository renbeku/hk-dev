// Свои данные сотрудников в панели: фото и имя.
// Супер админ меняет свои данные сразу: выше него никого нет.
// Админ и главный админ — только через заявку: заявку админа одобряет главный админ (или супер админ),
// заявку главного админа — только супер админ. Свою заявку одобрить нельзя. Смотреть фото могут все, кто вошёл в панель.
import { copyBlobIfEnabled, readMirroredBlob } from '../blob-storage.js';
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { sniff } from './hk-messages.js';

const MAX = 2 * 1024 * 1024;
const idParams = { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } };
const NAME_RE = "^[\\p{L}][\\p{L} .'\\-]{0,78}[\\p{L}.]$";   // буквы любого алфавита, пробел, точка, апостроф, дефис

export default async function (app) {
  const { db } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX + 1024 }, (req, body, done) => done(null, body));
  const isOwner = (req) => req.auth.user.role === 'superadmin';

  const image = (body) => {
    if (!Buffer.isBuffer(body) || body.length > MAX) throw new HttpError(400, 'bad_media');
    const t = sniff(body, 'x.jpg');
    if (!t || t.kind !== 'image' || t.mime === 'image/gif') throw new HttpError(400, 'bad_media');
    return t.mime;
  };
  const setAvatar = async (q, uid, mime, data) => (await q.query(
    `INSERT INTO admin_avatars(user_id, mime, data) VALUES($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now() RETURNING extract(epoch FROM updated_at)::bigint AS v`,
    [uid, mime, data])).rows[0].v;
  // Заявка сотрудника: новая заявка того же вида заменяет ожидающую.
  const request = async (req, kind, vals = {}) => {const result=await tx(db, async (q) => {
    await q.query(`UPDATE staff_changes SET status = 'cancelled', decided_at = now() WHERE user_id = $1 AND kind = $2 AND status = 'pending'`, [req.auth.user.id, kind]);
    const r = (await q.query('INSERT INTO staff_changes(user_id, kind, name, mime, data) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [req.auth.user.id, kind, vals.name ?? null, vals.mime ?? null, vals.data ?? null])).rows[0];
    await audit(q, { req, action: 'staff.change_request', targetType: 'user', targetId: req.auth.user.id, after: { kind, id: r.id, ...(vals.name ? { name: vals.name } : {}), ...(vals.data ? { bytes: vals.data.length } : {}) } });
    return { pending: true, id: r.id };
  });
  if(kind==='avatar')await copyBlobIfEnabled(app,req,'staff_changes',result.id);
  return result;
  };

  app.post('/me/avatar', { onRequest: app.panel(), bodyLimit: MAX + 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const mime = image(req.body);
    if (!isOwner(req)) return request(req, 'avatar', { mime, data: req.body });
    const result=await tx(db, async (q) => {
      const v = await setAvatar(q, req.auth.user.id, mime, req.body);
      await audit(q, { req, action: 'admin.avatar_set', targetType: 'user', targetId: req.auth.user.id, after: { bytes: req.body.length } });
      return { url: `/api/panel/avatar/${req.auth.user.id}?v=${v}` };
    });
    await copyBlobIfEnabled(app,req,'admin_avatars',req.auth.user.id);
    return result;
  });

  app.post('/me/avatar/delete', { onRequest: app.panel() }, async (req) => {
    if (!isOwner(req)) {
      if (!(await db.query('SELECT 1 FROM admin_avatars WHERE user_id = $1', [req.auth.user.id])).rows[0]) throw new HttpError(409, 'no_photo');
      return request(req, 'avatar_delete');
    }
    return tx(db, async (q) => {
      await q.query('DELETE FROM admin_avatars WHERE user_id = $1', [req.auth.user.id]);
      await audit(q, { req, action: 'admin.avatar_delete', targetType: 'user', targetId: req.auth.user.id });
      return { ok: true };
    });
  });

  // Имя сотрудника. У супер админа имя — надпись в шапке панели (/settings/panel-title), здесь только админы.
  app.post('/me/name', { preHandler: app.panel(), schema: { body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', minLength: 2, maxLength: 80, pattern: NAME_RE } } } } }, async (req) => {
    if (isOwner(req)) throw new HttpError(409, 'owner_title');
    const name = req.body.name.trim().replace(/\s+/g, ' ');
    if (name === req.auth.user.display_name) throw new HttpError(409, 'no_changes');
    return request(req, 'name', { name });
  });

  // Свои заявки (ожидают решения и последние решённые).
  app.get('/me/changes', { preHandler: app.panel() }, async (req) => (await db.query(
    `SELECT id, kind, name, status, created_at, decided_at, reason FROM staff_changes
      WHERE user_id = $1 AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 10`, [req.auth.user.id])).rows);

  app.post('/me/changes/:id/cancel', { preHandler: app.panel(), schema: idParams }, async (req) => tx(db, async (q) => {
    const r = await q.query(`UPDATE staff_changes SET status = 'cancelled', decided_at = now() WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING kind`, [req.params.id, req.auth.user.id]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    await audit(q, { req, action: 'staff.change_cancel', targetType: 'user', targetId: req.auth.user.id, after: { id: req.params.id, kind: r.rows[0].kind } });
    return { ok: true };
  }));

  // Кто решает: супер админ — все заявки; главный админ — заявки обычных админов (не главных и не свои).
  const decider = (extra = {}) => app.panel({ ...extra });

  app.get('/staff-changes', { preHandler: decider() }, async (req) => (await db.query(
    `SELECT c.id, c.user_id, u.display_name AS user_name, coalesce(a.head, false) AS head, a.title, c.kind, c.name, c.created_at
       FROM staff_changes c JOIN users u ON u.id = c.user_id LEFT JOIN admin_profiles a ON a.user_id = c.user_id
      WHERE c.status = 'pending' AND u.role = 'admin' AND ($1 OR ($2 AND NOT coalesce(a.head, false) AND c.user_id <> $3)) ORDER BY c.created_at`,
    [isOwner(req), !!req.auth.head, req.auth.user.id])).rows);

  const pending = async (q, req) => {
    const c = (await q.query(
      `SELECT c.*, u.display_name AS user_name, coalesce(a.head, false) AS head FROM staff_changes c JOIN users u ON u.id = c.user_id
         LEFT JOIN admin_profiles a ON a.user_id = c.user_id WHERE c.id = $1 AND c.status = 'pending' AND u.role = 'admin' FOR UPDATE OF c`, [req.params.id])).rows[0];
    if (!c) throw new HttpError(404, 'not_found');
    if (c.user_id === req.auth.user.id) throw new HttpError(403, 'not_self');
    if (!isOwner(req)) {
      if (!req.auth.head) throw new HttpError(403, 'staff_only');
      if (c.head) throw new HttpError(403, 'head_only_owner');
    }
    return c;
  };

  app.get('/staff-changes/:id/avatar', { onRequest: decider(), schema: idParams }, async (req, reply) => {
    const c = await readMirroredBlob(db,app.objectStorage,'staff_changes',()=>tx(db,(q)=>pending(q,req)));
    if (c.kind !== 'avatar') throw new HttpError(404, 'not_found');
    return reply.header('content-type', c.mime).header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'no-store').send(c.data);
  });

  app.post('/staff-changes/:id/approve', { preHandler: decider(), schema: idParams }, async (req) => {let avatarId;const result=await tx(db, async (q) => {
    const c = await pending(q, req);
    if (c.kind === 'name') await q.query('UPDATE users SET display_name = $2 WHERE id = $1', [c.user_id, c.name]);
    else if (c.kind === 'avatar') {await setAvatar(q, c.user_id, c.mime, c.data);avatarId=c.user_id;}
    else await q.query('DELETE FROM admin_avatars WHERE user_id = $1', [c.user_id]);
    await q.query(`UPDATE staff_changes SET status = 'approved', decided_by = $2, decided_at = now(), data = NULL WHERE id = $1`, [c.id, req.auth.user.id]);
    await audit(q, { req, action: 'staff.change_approve', targetType: 'user', targetId: c.user_id, before: c.kind === 'name' ? { name: c.user_name } : undefined, after: { kind: c.kind, id: c.id, ...(c.kind === 'name' ? { name: c.name } : {}) } });
    return { ok: true };
  });
  if(avatarId)await copyBlobIfEnabled(app,req,'admin_avatars',avatarId);
  return result;
  });

  app.post('/staff-changes/:id/reject', { preHandler: decider(), schema: { ...idParams, body: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string', maxLength: 1000 } } } } }, async (req) => tx(db, async (q) => {
    const c = await pending(q, req), reason = validateReason(req.body.reason);
    await q.query(`UPDATE staff_changes SET status = 'rejected', decided_by = $2, decided_at = now(), reason = $3, data = NULL WHERE id = $1`, [c.id, req.auth.user.id, reason]);
    await audit(q, { req, action: 'staff.change_reject', targetType: 'user', targetId: c.user_id, after: { kind: c.kind, id: c.id }, reason });
    return { ok: true };
  }));

  app.get('/avatar/:id', { onRequest: app.panel(), schema: idParams }, async (req, reply) => {
    const r = await readMirroredBlob(db,app.objectStorage,'admin_avatars',async()=>(await db.query('SELECT user_id AS id,mime,data,storage_object_id FROM admin_avatars WHERE user_id = $1',[req.params.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('content-type', r.mime).header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, max-age=86400').send(r.data);
  });
}
