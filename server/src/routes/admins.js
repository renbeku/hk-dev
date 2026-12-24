// Управление админами. Права проверяются на сервере при каждом запросе.
// Супер админ управляет всеми админами, в том числе главными. Главный админ — руководитель персонала:
// приглашает, блокирует, возвращает, удаляет обычных админов и модераторов, меняет им роли и права, даёт названия.
// Главных админов назначает, блокирует, размораживает и удаляет только супер админ.
import { sha256, newToken } from '../crypto.js';
import { audit, tx, HttpError, ADMIN_PERMISSIONS, revokeUserSessions, validateReason } from '../lib.js';
import { requireConfirm } from '../guards.js';

const permsSchema = { type: 'array', maxItems: 10, items: { type: 'string', enum: ADMIN_PERMISSIONS }, uniqueItems: true };
const idParams = { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } };
const reasonBody = (extra = {}, req = []) => ({ body: { type: 'object', required: ['reason', ...req], additionalProperties: false, properties: { reason: { type: 'string' }, confirm: { type: 'boolean' }, ...extra } } });

/** Админ, которым может управлять текущий пользователь (под блокировкой строки), иначе 404 / 403. */
export async function manageable(q, req, id) {
  const t = (await q.query(
    `SELECT u.id, u.status, u.display_name, a.head, a.permissions, a.role_id, a.title, a.salary_minor, a.salary_currency
       FROM users u JOIN admin_profiles a ON a.user_id = u.id WHERE u.id = $1 AND u.role = 'admin' AND a.deleted_at IS NULL FOR UPDATE OF a`, [id])).rows[0];
  if (!t) throw new HttpError(404, 'not_found');
  if (req.auth.user.role === 'superadmin') return t;
  if (t.id === req.auth.user.id) throw new HttpError(403, 'not_self');
  if (t.head) throw new HttpError(403, 'head_only_owner');
  return t;
}

export default async function (app) {
  const { db, cfg } = app;
  const owner = (extra = {}) => app.panel({ owner: true, ...extra });
  const staff = (extra = {}) => app.panel({ staff: true, ...extra });

  app.get('/', { preHandler: staff() }, async (req) =>
    (await db.query(
      `SELECT u.id, u.display_name, u.status, (SELECT extract(epoch FROM updated_at)::bigint FROM admin_avatars av WHERE av.user_id = u.id) AS avatar_v,
              a.permissions, a.role_id, (SELECT name FROM admin_roles r WHERE r.id = a.role_id) AS role_name, u.created_at, a.head, a.title, a.salary_minor, a.salary_currency,
              (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS open_sessions,
              (SELECT count(*)::int FROM webauthn_credentials c WHERE c.user_id = u.id AND c.revoked_at IS NULL) AS keys,
              ($1 OR (NOT a.head AND u.id <> $2)) AS can_manage
         FROM users u JOIN admin_profiles a ON a.user_id = u.id WHERE u.role = 'admin' AND a.deleted_at IS NULL ORDER BY a.head DESC, u.created_at DESC`,
      [req.auth.user.role === 'superadmin', req.auth.user.id])).rows);

  app.post('/invite', {
    preHandler: staff({ noCooldown: true }),
    schema: { body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', minLength: 2, maxLength: 80 }, permissions: permsSchema, roleId: { type: 'string', format: 'uuid' }, head: { type: 'boolean' }, title: { type: 'string', maxLength: 60 } } } },
  }, async (req) => {
    const head = !!req.body.head;
    if (head && req.auth.user.role !== 'superadmin') throw new HttpError(403, 'head_only_owner');
    return tx(db, async (q) => {
      let perms = head ? [...ADMIN_PERMISSIONS] : req.body.permissions || [];
      let roleId = head ? null : req.body.roleId || null;
      if (roleId) {
        const r = (await q.query('SELECT permissions FROM admin_roles WHERE id = $1', [roleId])).rows[0];
        if (!r) throw new HttpError(404, 'role_not_found');
        perms = r.permissions;
      }
      const title = (req.body.title || '').trim();
      const u = await q.query(`INSERT INTO users(role, status, display_name) VALUES('admin','invited',$1) RETURNING id`, [req.body.name]);
      await q.query('INSERT INTO admin_profiles(user_id, permissions, role_id, invited_by, head, title) VALUES($1,$2,$3,$4,$5,$6)', [u.rows[0].id, perms, roleId, req.auth.user.id, head, title]);
      const token = newToken();
      await q.query(`INSERT INTO enrollment_tokens(token_hash, user_id, purpose, expires_at) VALUES($1,$2,'admin_invite', now() + make_interval(mins => $3))`, [sha256(token), u.rows[0].id, cfg.enrollMinutes]);
      await audit(q, { req, action: head ? 'admin.invite_head' : 'admin.invite', targetType: 'user', targetId: u.rows[0].id, after: { permissions: perms, roleId, head, title } });
      return { id: u.rows[0].id, inviteLink: `${cfg.origin}/${cfg.adminPath}/#enroll=${token}`, expiresInMinutes: cfg.enrollMinutes };
    });
  });

  app.patch('/:id/permissions', {
    preHandler: staff({ noCooldown: true }),
    schema: { ...idParams, body: { type: 'object', required: ['permissions', 'reason'], additionalProperties: false, properties: { permissions: permsSchema, reason: { type: 'string' } } } },
  }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const cur = await manageable(q, req, req.params.id);
      if (cur.head) throw new HttpError(409, 'head_has_all');
      await q.query('UPDATE admin_profiles SET permissions = $2, role_id = NULL, updated_at = now() WHERE user_id = $1', [req.params.id, req.body.permissions]);
      await audit(q, { req, action: 'admin.permissions', targetType: 'user', targetId: req.params.id, before: { permissions: cur.permissions }, after: { permissions: req.body.permissions }, reason });
      return { ok: true };
    });
  });

  app.patch('/:id/role', {
    preHandler: staff({ noCooldown: true }),
    schema: { ...idParams, body: { type: 'object', required: ['roleId', 'reason'], additionalProperties: false, properties: { roleId: { type: 'string', format: 'uuid' }, reason: { type: 'string' } } } },
  }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const role = (await q.query('SELECT permissions FROM admin_roles WHERE id = $1', [req.body.roleId])).rows[0];
      if (!role) throw new HttpError(404, 'role_not_found');
      const cur = await manageable(q, req, req.params.id);
      if (cur.head) throw new HttpError(409, 'head_has_all');
      await q.query('UPDATE admin_profiles SET permissions = $2, role_id = $3, updated_at = now() WHERE user_id = $1', [req.params.id, role.permissions, req.body.roleId]);
      await audit(q, { req, action: 'admin.role', targetType: 'user', targetId: req.params.id, before: { permissions: cur.permissions, roleId: cur.role_id }, after: { permissions: role.permissions, roleId: req.body.roleId }, reason });
      return { ok: true };
    });
  });

  // Название должности («Старший модератор», «Финансовый директор»…). Главным админам даёт только супер админ.
  app.patch('/:id/title', { preHandler: staff({ noCooldown: true }), schema: { ...idParams, ...reasonBody({ title: { type: 'string', maxLength: 60 } }, ['title']) } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const cur = await manageable(q, req, req.params.id);
      const title = req.body.title.trim();
      await q.query('UPDATE admin_profiles SET title = $2, updated_at = now() WHERE user_id = $1', [cur.id, title]);
      await audit(q, { req, action: 'admin.title', targetType: 'user', targetId: cur.id, before: { title: cur.title }, after: { title }, reason });
      return { ok: true };
    });
  });

  // Назначить главным админом и разжаловать из главных — только супер админ.
  app.post('/:id/promote', { preHandler: owner({ noCooldown: true, stepup: true }), schema: { ...idParams, ...reasonBody() } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const cur = await manageable(q, req, req.params.id);
      if (cur.head) throw new HttpError(409, 'already_head');
      await q.query('UPDATE admin_profiles SET head = true, permissions = $2, role_id = NULL, updated_at = now() WHERE user_id = $1', [cur.id, ADMIN_PERMISSIONS]);
      await audit(q, { req, action: 'admin.promote_head', targetType: 'user', targetId: cur.id, before: { head: false, permissions: cur.permissions }, after: { head: true }, reason });
      return { ok: true };
    });
  });
  // Разжаловать: главного (только супер админ) — в обычного админа; обычного — снять все права и роль.
  app.post('/:id/demote', { preHandler: staff({ noCooldown: true }), schema: { ...idParams, ...reasonBody() } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const cur = await manageable(q, req, req.params.id);
      if (cur.head) await q.query('UPDATE admin_profiles SET head = false, updated_at = now() WHERE user_id = $1', [cur.id]);
      else await q.query(`UPDATE admin_profiles SET permissions = '{}', role_id = NULL, updated_at = now() WHERE user_id = $1`, [cur.id]);
      await audit(q, { req, action: cur.head ? 'admin.demote_head' : 'admin.demote', targetType: 'user', targetId: cur.id, before: { head: cur.head, permissions: cur.permissions, roleId: cur.role_id }, after: cur.head ? { head: false } : { permissions: [] }, reason });
      return { ok: true };
    });
  });

  // Новая ссылка входа для админа, у которого старая устарела или ключ потерян. Прежние неиспользованные ссылки гаснут.
  app.post('/:id/relink', { preHandler: staff({ noCooldown: true, stepup: true }), schema: { ...idParams, ...reasonBody() } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const u = await manageable(q, req, req.params.id);
      if (!['invited', 'active'].includes(u.status)) throw new HttpError(404, 'not_found');
      await q.query(`UPDATE enrollment_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'admin_invite' AND used_at IS NULL`, [u.id]);
      const token = newToken();
      await q.query(`INSERT INTO enrollment_tokens(token_hash, user_id, purpose, expires_at) VALUES($1,$2,'admin_invite', now() + make_interval(mins => $3))`, [sha256(token), u.id, cfg.enrollMinutes]);
      await audit(q, { req, action: 'admin.relink', targetType: 'user', targetId: u.id, reason });
      return { inviteLink: `${cfg.origin}/${cfg.adminPath}/#enroll=${token}`, expiresInMinutes: cfg.enrollMinutes };
    });
  });

  async function setStatus(req, from, to, action, killSessions) {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const t = await manageable(q, req, req.params.id);
      if (!from.includes(t.status)) throw new HttpError(404, 'not_found');
      await q.query('UPDATE users SET status = $2 WHERE id = $1', [t.id, to]);
      if (killSessions) await revokeUserSessions(q, t.id, 'panel');
      if (to === 'revoked') await q.query('UPDATE webauthn_credentials SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [t.id]);
      // Неиспользованные ссылки входа гаснут при приостановке и отзыве: новую выдаёт руководитель («новая ссылка»).
      if (to !== 'active') await q.query(`UPDATE enrollment_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [t.id]);
      if (action === 'admin.delete') await q.query('UPDATE admin_profiles SET deleted_at = now(), updated_at = now() WHERE user_id = $1', [t.id]);
      await audit(q, { req, action, targetType: 'user', targetId: t.id, before: { status: t.status, head: t.head }, after: { status: to }, reason });
      return { ok: true };
    });
  }
  // Заблокировать (заморозить) и разморозить.
  app.post('/:id/suspend', { preHandler: staff(), schema: idParams }, (req) => setStatus(req, ['active', 'invited'], 'suspended', 'admin.suspend', true));
  app.post('/:id/restore', { preHandler: staff({ noCooldown: true }), schema: idParams }, (req) => setStatus(req, ['suspended'], 'active', 'admin.restore', false));
  // Отзыв: повторная проверка личности + отдельное подтверждение; сеансы завершаются, история остаётся.
  app.post('/:id/revoke', { preHandler: staff({ stepup: true }), schema: idParams }, async (req) => {
    requireConfirm(req.body);
    return setStatus(req, ['active', 'suspended', 'invited'], 'revoked', 'admin.revoke', true);
  });
  // Удалить: как отзыв, и админ пропадает из списков. Журнал действий и бухгалтерия сохраняются.
  app.post('/:id/delete', { preHandler: staff({ stepup: true }), schema: idParams }, async (req) => {
    requireConfirm(req.body);
    return setStatus(req, ['active', 'suspended', 'invited', 'revoked'], 'revoked', 'admin.delete', true);
  });
}
