// Одноразовые ключи подключения сотрудников медцентра. Ключ показывается один раз; в базе лежит только его хеш.
import { randomInt } from 'node:crypto';
import { hmac, safeEqual } from './crypto.js';
import { HttpError } from './lib.js';
import { clinicAudit, OPEN_STATUS } from './clinic.js';
import { ENTRY } from './clinic-posts.js';

const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ', LEN = 20, LOOKUP = 6, MAX_ATTEMPTS = 5;
export const normKey = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hash = (cfg, code) => hmac(cfg.hmacKey, 'clinic-key:' + code);

/** Прежние неиспользованные ключи сотрудника гаснут: действует только последний. */
export const revokeKeys = (q, memberId) => q.query('UPDATE clinic_keys SET revoked_at = now() WHERE member_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [memberId]);

export async function issueKey(q, cfg, member, createdBy) {
  await revokeKeys(q, member.id);
  const code = Array.from({ length: LEN }, () => ABC[randomInt(ABC.length)]).join('');
  const r = (await q.query(
    `INSERT INTO clinic_keys(clinic_id, member_id, lookup, code_hash, created_by, expires_at) VALUES($1,$2,$3,$4,$5, now() + make_interval(mins => $6)) RETURNING id, expires_at`,
    [member.clinic_id, member.id, code.slice(0, LOOKUP), hash(cfg, code), createdBy, cfg.clinicKeyMinutes])).rows[0];
  return { id: r.id, code: code.match(/.{4}/g).join(' '), expiresAt: r.expires_at, minutes: cfg.clinicKeyMinutes };
}

const LIVE = `k.used_at IS NULL AND k.revoked_at IS NULL AND k.expires_at > now() AND k.attempts < ${MAX_ATTEMPTS}
  AND m.status IN ('invited','active') AND ${ENTRY} AND c.status = ANY($2) AND u.status = 'active' AND NOT u.demo`;
const FROM = `FROM clinic_keys k JOIN clinic_members m ON m.id = k.member_id JOIN clinics c ON c.user_id = k.clinic_id JOIN users u ON u.id = c.user_id`;
const COLS = 'k.id AS key_id, k.code_hash, m.*, u.display_name AS clinic_name';

/** Проверить введённый ключ. Причину отказа наружу не говорим, неверные попытки считаем. */
export async function checkKey(app, req, input) {
  const { db, cfg } = app, code = normKey(input);
  const k = code.length === LEN ? (await db.query(`SELECT ${COLS} ${FROM} WHERE k.lookup = $1 AND ${LIVE}`, [code.slice(0, LOOKUP), OPEN_STATUS])).rows[0] : null;
  if (k && safeEqual(k.code_hash, hash(cfg, code))) return k;
  if (k) {
    await db.query('UPDATE clinic_keys SET attempts = attempts + 1 WHERE id = $1', [k.key_id]);
    await clinicAudit(db, { req, member: k, action: 'key.wrong', result: 'failed' });
  }
  throw new HttpError(400, 'bad_key');
}
/** Тот же ключ ещё действует (под блокировкой строки)? Второй раз им не воспользоваться. */
export async function takeKey(q, keyId) {
  const k = (await q.query(`SELECT ${COLS} ${FROM} WHERE k.id = $1 AND ${LIVE} FOR UPDATE OF k, m`, [keyId, OPEN_STATUS])).rows[0];
  if (!k) throw new HttpError(400, 'bad_key');
  await q.query('UPDATE clinic_keys SET used_at = now() WHERE id = $1', [keyId]);
  return k;
}
