// Push-уведомления приложения: подписка устройства, проверка адреса службы, отправка при сообщении от HealKap,
// шифрование для устройства (RFC 8291) и удаление недействительной подписки.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createHmac, createDecipheriv, randomBytes } from 'node:crypto';
import { genVapidKeys } from '../src/push.js';

const vapid = genVapidKeys();
process.env.HK_VAPID_PUBLIC_KEY = vapid.publicKey; process.env.HK_VAPID_PRIVATE_KEY = vapid.privateKey;
const { setup, Client, Authenticator, cli, tokenFrom } = await import('./helpers.js');

let app, db, owner;
const sentTo = []; let reply = 201;
const realFetch = globalThis.fetch;
before(async () => {
  ({ app, db } = await setup());
  globalThis.fetch = async (url, init) => { sentTo.push({ url: String(url), init }); return new Response(null, { status: reply }); };
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(); const c0 = new Client(app); await c0.enroll(token, k); await c0.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k); await owner.stepup(k);
});
after(async () => { globalThis.fetch = realFetch; await app.close(); await db.end(); });

// Расшифровка на стороне «устройства» — как это делает телефон.
const hmac = (k, d) => createHmac('sha256', k).update(d).digest();
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);
function decrypt(body, ua, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], as = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const ikm = hkdf(auth, ua.computeSecret(as), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), as]), 32);
  const d = createDecipheriv('aes-128-gcm', hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
  d.setAuthTag(ct.subarray(-16));
  const plain = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString();
}

test('подписка на уведомления и push при сообщении от HealKap', async () => {
  assert.equal((await new Client(app).get('/api/public/push-key')).json.key, vapid.publicKey);
  const pat = new Client(app);
  assert.equal((await pat.post('/api/app/auth/register', { login: 'push_user', password: 'Secret12', last: 'Push', first: 'User', mid: '', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: 'push@example.com', phone: '' })).status, 200);

  const ua = createECDH('prime256v1'); ua.generateKeys(); const auth = randomBytes(16);
  const sub = { endpoint: 'https://web.push.apple.com/QGx-test', keys: { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  assert.equal((await new Client(app).post('/api/app/push/subscribe', sub)).status, 401, 'только после входа');
  assert.equal((await pat.post('/api/app/push/subscribe', { ...sub, endpoint: 'https://evil.example.com/x' })).json.error, 'bad_endpoint', 'только известные службы уведомлений');
  assert.equal((await pat.post('/api/app/push/subscribe', { ...sub, endpoint: 'http://web.push.apple.com/x' })).json.error, 'bad_endpoint');
  assert.equal((await pat.post('/api/app/push/subscribe', sub)).status, 200);
  assert.equal((await pat.post('/api/app/push/subscribe', sub)).status, 200, 'повторная подписка того же устройства не дублируется');
  assert.equal((await db.query('SELECT count(*)::int n FROM push_subscriptions')).rows[0].n, 1);

  const msg = { channels: ['chat'], body: 'Онлайн-запись уже работает', mediaIds: [], location: null, audience: { type: 'all' } };
  const pv = await owner.post('/api/panel/hk/messages/preview', msg);
  const sent = await owner.post('/api/panel/hk/messages', { ...msg, confirm: true, confirmToken: pv.json.confirmToken });
  assert.equal(sent.status, 200);
  for (let i = 0; i < 50 && !sentTo.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(sentTo.length, 1, 'уведомление ушло на устройство');
  const { url, init } = sentTo[0];
  assert.equal(url, sub.endpoint);
  assert.match(init.headers.Authorization, new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${vapid.publicKey}$`));
  assert.equal(init.headers['Content-Encoding'], 'aes128gcm');
  assert.ok(!init.body.toString().includes('Онлайн'), 'текст зашифрован');
  assert.deepEqual(JSON.parse(decrypt(init.body, ua, auth)), { title: 'HealKap', body: 'Онлайн-запись уже работает', tag: 'hk-' + sent.json.id, open: 'hk', kind: 'chat', group: 'chat-hk' });
  for (let i = 0; i < 50; i++) { if ((await db.query('SELECT last_ok_at FROM push_subscriptions')).rows[0].last_ok_at) break; await new Promise((r) => setTimeout(r, 20)); }

  // Пост только в ленту уведомление не присылает.
  sentTo.length = 0;
  const fm = { ...msg, channels: ['feed'], body: 'Пост в ленту' };
  const pvf = await owner.post('/api/panel/hk/messages/preview', fm);
  assert.equal((await owner.post('/api/panel/hk/messages', { ...fm, confirm: true, confirmToken: pvf.json.confirmToken })).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sentTo.length, 0, 'посты в ленту без уведомлений');

  // Служба уведомлений ответила 410 (устройство удалило приложение) — подписка удаляется.
  reply = 410; sentTo.length = 0;
  const pv2 = await owner.post('/api/panel/hk/messages/preview', { ...msg, body: 'Второе' });
  await owner.post('/api/panel/hk/messages', { ...msg, body: 'Второе', confirm: true, confirmToken: pv2.json.confirmToken });
  for (let i = 0; i < 50; i++) { if (!(await db.query('SELECT count(*)::int n FROM push_subscriptions')).rows[0].n) break; await new Promise((r) => setTimeout(r, 20)); }
  assert.equal((await db.query('SELECT count(*)::int n FROM push_subscriptions')).rows[0].n, 0);

  // Отписка при выходе.
  reply = 201;
  await pat.post('/api/app/push/subscribe', sub);
  assert.equal((await pat.post('/api/app/push/unsubscribe', { endpoint: sub.endpoint })).status, 200);
  assert.equal((await db.query('SELECT count(*)::int n FROM push_subscriptions')).rows[0].n, 0);
});

test('push-уведомление от суперадмина: предпросмотр, запись в «Уведомления», доставка на устройство', async () => {
  reply = 201; sentTo.length = 0;
  const pat = new Client(app);
  assert.equal((await pat.post('/api/app/auth/register', { login: 'push_user2', password: 'Secret12', last: 'Push', first: 'Two', mid: '', birth: '1991-01-01', sex: 'Женский', city: 'Гюмри', email: 'push2@example.com', phone: '' })).status, 200);
  const uid = (await db.query("SELECT id FROM users WHERE login = 'push_user2'")).rows[0].id;
  const ua = createECDH('prime256v1'); ua.generateKeys(); const auth = randomBytes(16);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/push-two', keys: { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  assert.equal((await pat.post('/api/app/push/subscribe', sub)).status, 200);

  const msg = { title: 'Обновление HealKap', body: 'Новые врачи уже в приложении', open: 'feed', audience: { type: 'users', ids: [uid] } };
  assert.equal((await pat.post('/api/panel/hk/push/preview', msg)).status, 401, 'только панель');
  assert.equal((await owner.post('/api/panel/hk/push/preview', { ...msg, title: '  ' })).json.error, 'empty_message');
  assert.equal((await owner.post('/api/panel/hk/push/preview', { ...msg, open: 'evil' })).status, 400);
  const pv = await owner.post('/api/panel/hk/push/preview', msg);
  assert.equal(pv.json.recipients, 1);
  assert.equal((await owner.post('/api/panel/hk/push', { ...msg, body: 'Другой текст', confirm: true, confirmToken: pv.json.confirmToken })).json.error, 'preview_mismatch', 'отправляется только то, что было в предпросмотре');
  const sent = await owner.post('/api/panel/hk/push', { ...msg, confirm: true, confirmToken: pv.json.confirmToken });
  assert.equal(sent.status, 200); assert.equal(sent.json.recipients, 1);
  for (let i = 0; i < 50 && !sentTo.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(sentTo.length, 1);
  assert.equal(sentTo[0].url, sub.endpoint);
  const p = JSON.parse(decrypt(sentTo[0].init.body, ua, auth));
  assert.equal(p.title, 'Обновление HealKap'); assert.equal(p.body, 'Новые врачи уже в приложении'); assert.equal(p.open, 'feed'); assert.equal(p.kind, 'admin', 'текст виден на экране телефона');
  const n = (await db.query('SELECT kind, title, body, open FROM notifications WHERE user_id = $1', [uid])).rows;
  assert.deepEqual(n, [{ kind: 'system', title: 'Обновление HealKap', body: 'Новые врачи уже в приложении', open: 'feed' }]);
  assert.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE action = 'hk.push.send'")).rows[0].n, 1);
});

test('push панели: суперадмин получает уведомление о новой заявке, даже когда панель закрыта', async () => {
  const { panelPushTick } = await import('../src/routes/notifications.js');
  reply = 201; sentTo.length = 0;
  const ua = createECDH('prime256v1'); ua.generateKeys(); const auth = randomBytes(16);
  const sub = { endpoint: 'https://web.push.apple.com/panel-owner', keys: { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  assert.equal((await new Client(app).post('/api/panel/push/subscribe', sub)).status, 401, 'только после входа в панель');
  assert.equal((await owner.get('/api/panel/push/key')).json.key, vapid.publicKey);
  assert.equal((await owner.post('/api/panel/push/subscribe', { ...sub, endpoint: 'https://evil.example.com/x' })).json.error, 'bad_endpoint');
  assert.equal((await owner.post('/api/panel/push/subscribe', sub)).status, 200);
  assert.equal((await db.query('SELECT count(*)::int n FROM panel_push_subscriptions')).rows[0].n, 1);
  assert.equal((await db.query("SELECT count(*)::int n FROM push_subscriptions WHERE endpoint = $1", [sub.endpoint])).rows[0].n, 0, 'не в подписках приложения');

  await panelPushTick(app);
  assert.equal(sentTo.length, 0, 'то, что уже ждало решения, не присылается');

  // Новая заявка на изменение данных → push «Новая заявка на изменение данных».
  const uid = (await db.query("SELECT id FROM users WHERE login = 'push_user2'")).rows[0].id;
  await db.query(`INSERT INTO profile_change_requests(user_id, data) VALUES($1, '{}')`, [uid]);
  await panelPushTick(app);
  assert.equal(sentTo.length, 1);
  assert.equal(sentTo[0].url, sub.endpoint);
  const p = JSON.parse(decrypt(sentTo[0].init.body, ua, auth));
  assert.equal(p.title, 'Новая заявка на изменение данных');
  assert.equal(p.open, 'moderation:changes');
  assert.match(p.body, /Изменения данных и фото на проверку: \d+/);

  sentTo.length = 0;
  await panelPushTick(app);
  assert.equal(sentTo.length, 0, 'без новых заявок — без уведомлений');

  // Отключение на телефоне.
  assert.equal((await owner.post('/api/panel/push/unsubscribe', { endpoint: sub.endpoint })).status, 200);
  assert.equal((await db.query('SELECT count(*)::int n FROM panel_push_subscriptions')).rows[0].n, 0);
});
