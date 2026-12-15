// Управление админами — только владелец. Права проверяются на сервере при каждом запросе.
import { sha256, newToken } from '../crypto.js';
import { audit, tx, HttpError, ADMIN_PERMISSIONS, revokeUserSessions, validateReason } from '../lib.js';
import { requireConfirm } from '../guards.js';

const permsSchema = { type: 'array', maxItems: 10, items: { type: 'string', enum: ADMIN_PERMISSIONS }, uniqueItems: true };

export default async function (app) {
  const { db, cfg } = app;
  const owner = (extra = {}) => app.panel({ owner: true, ...extra });

  app.get('/', { preHandler: owner() }, async () =>
    (await db.query(
      `SELECT u.id, u.display_name, u.status, (SELECT extract(epoch FROM updated_at)::bigint FROM admin_avatars av WHERE av.user_id = u.id) AS avatar_v, a.permissions, a.role_id, (SELECT name FROM admin_roles r WHERE r.id = a.role_id) AS role_name, u.created_at,
              (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS open_sessions,
              (SELECT count(*)::int FROM webauthn_credentials c WHERE c.user_id = u.id AND c.revoked_at IS NULL) AS keys
         FROM users u JOIN admin_profiles a ON a.user_id = u.id WHERE u.role = 'admin' ORDER BY u.created_at DESC`)).rows);

  app.post('/invite', {
    preHandler: owner({ noCooldown: true }),
    schema: { body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', minLength: 2, maxLength: 80 }, permissions: permsSchema, roleId: { type: 'string', format: 'uuid' } } } },
  }, async (req) => tx(db, async (q) => {
    let perms = req.body.permissions || [];
    if (req.body.roleId) {
      const r = (await q.query('SELECT permissions FROM admin_roles WHERE id = $1', [req.body.roleId])).rows[0];
      if (!r) throw new HttpError(404, 'role_not_found');
      perms = r.permissions;
    }
    const u = await q.query(`INSERT INTO users(role, status, display_name) VALUES('admin','invited',$1) RETURNING id`, [req.body.name]);
    await q.query('INSERT INTO admin_profiles(user_id, permissions, role_id, invited_by) VALUES($1,$2,$3,$4)', [u.rows[0].id, perms, req.body.roleId || null, req.auth.user.id]);
    const token = newToken();
    await q.query(`INSERT INTO enrollment_tokens(token_hash, user_id, purpose, expires_at) VALUES($1,$2,'admin_invite', now() + make_interval(mins => $3))`, [sha256(token), u.rows[0].id, cfg.enrollMinutes]);
    await audit(q, { req, action: 'admin.invite', targetType: 'user', targetId: u.rows[0].id, after: { permissions: perms, roleId: req.body.roleId || null } });
    return { id: u.rows[0].id, inviteLink: `${cfg.origin}/${cfg.adminPath}/#enroll=${token}`, expiresInMinutes: cfg.enrollMinutes };
  }));

  app.patch('/:id/permissions', {
    preHandler: owner({ noCooldown: true }),
    schema: { body: { type: 'object', required: ['permissions', 'reason'], additionalProperties: false, properties: { permissions: permsSchema, reason: { type: 'string' } } } },
  }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const cur = await q.query(`SELECT a.permissions FROM admin_profiles a JOIN users u ON u.id = a.user_id WHERE u.id = $1 AND u.role = 'admin' FOR UPDATE`, [req.params.id]);
      if (!cur.rows[0]) throw new HttpError(404, 'not_found');
      await q.query('UPDATE admin_profiles SET permissions = $2, role_id = NULL, updated_at = now() WHERE user_id = $1', [req.params.id, req.body.permissions]);
      await audit(q, { req, action: 'admin.permissions', targetType: 'user', targetId: req.params.id, before: { permissions: cur.rows[0].permissions }, after: { permissions: req.body.permissions }, reason });
      return { ok: true };
    });
  });

  app.patch('/:id/role', {
    preHandler: owner({ noCooldown: true }),
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } }, body: { type: 'object', required: ['roleId', 'reason'], additionalProperties: false, properties: { roleId: { type: 'string', format: 'uuid' }, reason: { type: 'string' } } } },
  }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const role = (await q.query('SELECT permissions FROM admin_roles WHERE id = $1', [req.body.roleId])).rows[0];
      if (!role) throw new HttpError(404, 'role_not_found');
      const cur = (await q.query(`SELECT a.permissions, a.role_id FROM admin_profiles a JOIN users u ON u.id = a.user_id WHERE u.id = $1 AND u.role = 'admin' FOR UPDATE`, [req.params.id])).rows[0];
      if (!cur) throw new HttpError(404, 'not_found');
      await q.query('UPDATE admin_profiles SET permissions = $2, role_id = $3, updated_at = now() WHERE user_id = $1', [req.params.id, role.permissions, req.body.roleId]);
      await audit(q, { req, action: 'admin.role', targetType: 'user', targetId: req.params.id, before: { permissions: cur.permissions, roleId: cur.role_id }, after: { permissions: role.permissions, roleId: req.body.roleId }, reason });
      return { ok: true };
    });
  });

  // Новая ссылка входа для админа, у которого старая устарела или ключ потерян. Прежние неиспользованные ссылки гаснут.
  app.post('/:id/relink', { preHandler: owner({ noCooldown: true, stepup: true }), schema: { body: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const u = (await q.query(`SELECT id, status FROM users WHERE id = $1 AND role = 'admin' AND status IN ('invited','active')`, [req.params.id])).rows[0];
      if (!u) throw new HttpError(404, 'not_found');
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
      const r = await q.query(`UPDATE users SET status = $2 WHERE id = $1 AND role = 'admin' AND status = ANY($3) RETURNING status`, [req.params.id, to, from]);
      if (!r.rows[0]) throw new HttpError(404, 'not_found');
      if (killSessions) await revokeUserSessions(q, req.params.id, 'panel');
      if (to === 'revoked') await q.query('UPDATE webauthn_credentials SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
      // Неиспользованные ссылки входа гаснут при приостановке и отзыве: новую выдаст только владелец («новая ссылка»).
      if (to !== 'active') await q.query(`UPDATE enrollment_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [req.params.id]);
      await audit(q, { req, action, targetType: 'user', targetId: req.params.id, before: { status: from }, after: { status: to }, reason });
      return { ok: true };
    });
  }
  app.post('/:id/suspend', { preHandler: owner() }, (req) => setStatus(req, ['active'], 'suspended', 'admin.suspend', true));
  app.post('/:id/restore', { preHandler: owner({ noCooldown: true }) }, (req) => setStatus(req, ['suspended'], 'active', 'admin.restore', false));
  // Отзыв: повторная проверка личности + отдельное подтверждение; сеансы завершаются, история остаётся.
  app.post('/:id/revoke', { preHandler: owner({ stepup: true }) }, async (req) => {
    requireConfirm(req.body);
    return setStatus(req, ['active', 'suspended', 'invited'], 'revoked', 'admin.revoke', true);
  });
}
