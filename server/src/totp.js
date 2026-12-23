// Двухфакторная защита: одноразовые коды из приложения аутентификатора (TOTP, RFC 6238: SHA-1, 6 цифр, шаг 30 с)
// и резервные коды на случай потери телефона. Секрет хранится зашифрованным ключом сервера (AES-256-GCM):
// в отличие от телефона и почты, сервер должен уметь его прочитать, чтобы проверить код.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function unbase32(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of s.replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}

export const newSecret = () => base32(randomBytes(20));
export function hotp(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
export const stepNow = (t = Date.now()) => Math.floor(t / 30000);
/** Шаг, на котором код верен (допуск ±1 шаг на неточные часы телефона), или null. Шаги не новее lastStep не принимаются. */
export function checkTotp(secret, code, lastStep = null, t = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepNow(t);
  for (const s of [now, now - 1, now + 1]) if ((lastStep == null || s > lastStep) && hotp(secret, s) === code) return s;
  return null;
}
export const otpauthUri = (secret, account) =>
  `otpauth://totp/${encodeURIComponent('HealKap:' + account)}?secret=${secret}&issuer=HealKap&algorithm=SHA1&digits=6&period=30`;

const key = (hmacKey) => createHmac('sha256', hmacKey).update('totp-secret-key').digest();
export function sealSecret(secret, hmacKey) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(hmacKey), iv);
  const enc = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
export function openSecret(sealed, hmacKey) {
  const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', key(hmacKey), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

// Резервные коды: 10 штук вида «k7m2 x9pq», каждый срабатывает один раз. Храним только HMAC.
const BC = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newBackupCodes(n = 10) {
  return Array.from({ length: n }, () => { const r = randomBytes(8); const s = [...r].map((x) => BC[x % BC.length]).join(''); return s.slice(0, 4) + ' ' + s.slice(4); });   // через пробел: на платформе нет дефисов; при вводе любые разделители отбрасываются
}
export const normBackup = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const backupHash = (hmacKey, c) => createHmac('sha256', hmacKey).update('backup:' + normBackup(c)).digest('hex');
