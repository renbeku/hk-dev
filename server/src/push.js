// Web Push без сторонних библиотек: подпись VAPID (ES256) и шифрование aes128gcm (RFC 8291, RFC 8188).
// Сообщение шифруется ключами устройства: служба уведомлений (Apple, Google, Mozilla) не видит его текст.
import { langOf } from './lang.js';
import { createECDH, createHmac, createCipheriv, createPrivateKey, randomBytes, sign } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');

/** Новая пара ключей VAPID (P-256): открытый ключ отдаётся приложению, закрытый хранится в настройках сервера. */
export function genVapidKeys() {
  const e = createECDH('prime256v1'); e.generateKeys();
  return { publicKey: b64u(e.getPublicKey()), privateKey: b64u(e.getPrivateKey()) };
}

// Отправлять можно только в известные службы уведомлений: адрес подписки приходит от устройства, и иначе сервер
// можно было бы заставить обращаться к произвольным адресам.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.services\.mozilla\.com$/];
export function endpointAllowed(endpoint) {
  try { const u = new URL(endpoint); return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((r) => r.test(u.hostname)); } catch { return false; }
}

const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

/** Шифрует текст для устройства (aes128gcm, одна запись). */
export function encryptPayload(payload, p256dh, auth) {
  const ua = Buffer.from(p256dh, 'base64url'), secret = Buffer.from(auth, 'base64url');
  const e = createECDH('prime256v1'); e.generateKeys();
  const as = e.getPublicKey(), shared = e.computeSecret(ua);
  const ikm = hkdf(secret, shared, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const salt = randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload, 'utf8'), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, body]);
}

/** Заголовок Authorization с подписью VAPID для адреса подписки. */
export function vapidAuth(endpoint, publicKey, privateKey, subject) {
  const P = Buffer.from(publicKey, 'base64url');
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(P.subarray(1, 33)), y: b64u(P.subarray(33, 65)) }, format: 'jwk' });
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKey}`;
}

/**
 * Рассылка уведомления пользователям. Не задерживает ответ панели: вызывается без await.
 * message: готовое сообщение или функция (язык) => сообщение. Язык человека, если он не русский, уходит полем lang (для sw.js).
 * Подписки, которые служба уведомлений считает недействительными (404/410), удаляются.
 */
export async function pushToUsers(app, userIds, message, { table = 'push_subscriptions', pref = null } = {}) {
  if (!['push_subscriptions', 'panel_push_subscriptions'].includes(table)) throw new Error('bad push table');
  const { cfg, db, log } = app;
  if (!cfg.vapidPublicKey || !cfg.vapidPrivateKey || !userIds.length) return { sent: 0 };
  // pref — вид уведомления, который человек может выключить у себя (user_push_prefs). null — обязательное, приходит всегда.
  const subs = (await db.query(`SELECT s.id, s.endpoint, s.p256dh, s.auth, ${table === 'push_subscriptions' ? 'u' : 's'}.lang FROM ${table} s JOIN users u ON u.id = s.user_id WHERE s.user_id = ANY($1::uuid[])
      AND ($2::text IS NULL OR NOT EXISTS (SELECT 1 FROM user_push_prefs p WHERE p.user_id = s.user_id AND $2 = ANY(p.off)))`, [userIds, table === 'push_subscriptions' ? pref : null])).rows;
  const ready = new Map(), payloadFor = (code) => {
    const lang = langOf(code);   // в приложении язык человека, в панели язык этого телефона
    if (!ready.has(lang)) ready.set(lang, JSON.stringify({ ...(typeof message === 'function' ? message(lang) : message), ...(lang === 'ru' ? {} : { lang }) }));
    return ready.get(lang);
  };
  let sent = 0;
  const one = async (s) => {
    if (!endpointAllowed(s.endpoint)) return;
    try {
      const r = await fetch(s.endpoint, {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { Authorization: vapidAuth(s.endpoint, cfg.vapidPublicKey, cfg.vapidPrivateKey, cfg.origin), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
        body: encryptPayload(payloadFor(s.lang), s.p256dh, s.auth),
      });
      if (r.status === 404 || r.status === 410) await db.query(`DELETE FROM ${table} WHERE id = $1`, [s.id]);
      else if (r.ok) { sent++; await db.query(`UPDATE ${table} SET last_ok_at = now() WHERE id = $1`, [s.id]); }
      else log.warn({ status: r.status, host: new URL(s.endpoint).hostname }, 'push rejected');
    } catch (e) { log.warn({ err: e.message }, 'push failed'); }
  };
  // Не больше 20 запросов одновременно.
  for (let i = 0; i < subs.length; i += 20) await Promise.all(subs.slice(i, i + 20).map(one));
  return { sent };
}
