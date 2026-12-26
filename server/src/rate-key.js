// Чей это запрос для ограничения частоты: вошедшие считаются по аккаунту, остальные по IP.
// В медцентре или у мобильного оператора за одним IP много людей: с общим счётчиком входящие звонки у части телефонов пропадали.
import { sha256 } from './crypto.js';
import { APP_COOKIE } from './guards.js';
import { CLINIC_COOKIE } from './clinic.js';

// Вход, регистрация, восстановление пароля и подключение сотрудника всегда по IP: иначе лимит попыток обходился бы своим сеансом.
const BY_IP = /^\/api\/app\/(auth|clinic\/(activate|login|code\/(login|people)))(\/|\?|$)/;
const TTL = 60e3, MAX = 20000;

export function rateKey(db) {
  const known = new Map();   // хеш токена -> { key, until }; запоминаются только действующие сеансы
  return async (req) => {
    if (!req.url.startsWith('/api/app/') || BY_IP.test(req.url)) return req.ip;
    const clinic = req.cookies?.[CLINIC_COOKIE], token = clinic || req.cookies?.[APP_COOKIE];
    if (!token) return req.ip;
    const hash = sha256(token), hit = known.get(hash);
    if (hit && hit.until > Date.now()) return hit.key;
    const s = (await db.query('SELECT user_id, member_id FROM sessions WHERE token_hash = $1 AND kind = $2 AND revoked_at IS NULL AND expires_at > now()',
      [hash, clinic ? 'clinic' : 'app'])).rows[0];
    if (!s) { known.delete(hash); return req.ip; }   // поддельная cookie своего счётчика не получает
    // Сотрудники медцентра работают в одном аккаунте, поэтому у каждого свой счётчик.
    const key = s.member_id ? 'm:' + s.member_id : 'u:' + s.user_id;
    if (known.size >= MAX) known.clear();
    known.set(hash, { key, until: Date.now() + TTL });
    return key;
  };
}
