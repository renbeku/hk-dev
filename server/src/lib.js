import { sha256, newToken, hmac } from './crypto.js';

export const ADMIN_PERMISSIONS = ['moderate', 'complaints', 'support', 'verify_review', 'accounts', 'records', 'licenses', 'stats'];
export const DANGEROUS = new Set([
  'admin.revoke', 'broadcast.send', 'maintenance.enable', 'maintenance.disable', 'maintenance.allow', 'settings.theme',
  'settings.features', 'plan.features', 'emergency.rollback', 'account.block', 'tariff.update', 'role.update', 'verify.set', 'verify.unset', 'recovery.complete',
  'platform.disable', 'hk.post.hide', 'hk.post.restore',
]);

/** «В сети»: приложение обращалось к серверу в последние 75 секунд (открытое приложение опрашивает сервер чаще). */
export const ONLINE = (u) => `(${u}.last_seen_at IS NOT NULL AND ${u}.last_seen_at > now() - interval '75 seconds')`;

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
  // Режим обслуживания: войти в приложение могут только аккаунты из списка «Доступ во время обслуживания».
  if (kind === 'app') {
    const m = (await pool.query(`SELECT value FROM platform_settings WHERE key = 'maintenance'`)).rows[0]?.value;
    if (m?.enabled && !(m.allow || []).includes(userId)) throw new HttpError(503, 'maintenance', { message: m.message || '' });
  }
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

/**
 * Единый поиск человека по ФИО, ID (целиком или началом), телефону или почте.
 * Телефон и почта хранятся только как HMAC, поэтому ищутся по точному совпадению (телефон — с «+» и кодом страны).
 * Возвращает SQL-условие (для пустого запроса — всегда истинное) и 4 параметра, номера которых начинаются с `from`.
 */
export function personSearch(hmacKey, rawQ, alias = 'u', from = 1) {
  const q = String(rawQ ?? '').trim().slice(0, 80);
  const esc = q.replace(/[\\%_]/g, (c) => '\\' + c);
  const phone = /^\+?\d{8,15}$/.test(q) ? hmac(hmacKey, q.startsWith('+') ? q : '+' + q) : null;
  const email = /^[^@\s]+@[^@\s]+$/.test(q) ? hmac(hmacKey, 'email:' + q.toLowerCase()) : null;
  const n = (i) => `$${from + i}`;
  return {
    sql: `(${n(0)}::text IS NULL OR ${alias}.display_name ILIKE '%' || ${n(0)} || '%' ESCAPE '\\' OR ${alias}.id::text ILIKE ${n(1)} || '%' ESCAPE '\\' OR ${alias}.phone_hash = ${n(2)} OR ${alias}.email_hash = ${n(3)})`,
    args: [q ? esc : null, q ? esc : null, phone, email],
  };
}

/** Маска телефона как у Apple: +374 99 *** *09 (видны код страны, две первые и две последние цифры). */
export function maskPhone(phone) {
  const d = String(phone || '').replace(/\D/g, ''); if (d.length < 8) return null;
  const n = d.slice(-8);
  return `+374 ${n.slice(0, 2)} *** *${n.slice(-2)}`;
}
/** Маска почты как у Apple: a***m@example.com (первая и последняя буква имени, домен целиком). */
export function maskEmail(email) {
  const e = String(email || '').trim().toLowerCase(), at = e.lastIndexOf('@'); if (at < 1) return null;
  const u = e.slice(0, at), dom = e.slice(at + 1);
  return (u.length <= 2 ? u[0] + '*' : u[0] + '***' + u[u.length - 1]) + '@' + dom;
}
