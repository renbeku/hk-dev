import { sha256, newToken } from './crypto.js';

export const ADMIN_PERMISSIONS = ['moderate', 'complaints', 'support', 'verify_review', 'accounts', 'records', 'licenses', 'stats'];
export const DANGEROUS = new Set([
  'admin.revoke', 'broadcast.send', 'maintenance.enable', 'maintenance.disable', 'settings.theme',
  'settings.features', 'plan.features', 'emergency.rollback', 'account.block', 'tariff.update', 'role.update', 'verify.set', 'verify.unset', 'recovery.complete',
]);

export class HttpError extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

/** Запись в журнал. Принимает пул или клиент транзакции. */
export async function audit(q, { req, actor, action, targetType, targetId, before, after, reason, result = 'ok' }) {
  const a = actor || req?.auth?.user || null;
  await q.query(
    `INSERT INTO audit_log(actor_id, actor_role, action, target_type, target_id, before, after, reason, result, ip, prev_hash, hash)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'','')`,
    [a?.id ?? null, a?.role ?? null, action, targetType ?? null, targetId ?? null,
      before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after),
      reason ?? null, result, req?.ip ?? null]);
}

export async function tx(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

export async function createSession(pool, cfg, req, userId, kind) {
  const token = newToken();
  const ttl = kind === 'panel' ? cfg.panelSessionHours * 3600e3 : cfg.appSessionDays * 86400e3;
  const { rows } = await pool.query(
    `INSERT INTO sessions(user_id, kind, token_hash, expires_at, ip, user_agent)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING id, expires_at`,
    [userId, kind, sha256(token), new Date(Date.now() + ttl), req.ip, String(req.headers['user-agent'] || '').slice(0, 200)]);
  return { token, id: rows[0].id, expires: rows[0].expires_at };
}

export async function revokeUserSessions(q, userId, kind = null) {
  await q.query(
    `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND ($2::text IS NULL OR kind = $2)`,
    [userId, kind]);
}

export function validateReason(reason, min = 3) {
  if (typeof reason !== 'string' || reason.trim().length < min) throw new HttpError(400, 'reason_required');
  return reason.trim().slice(0, 1000);
}
