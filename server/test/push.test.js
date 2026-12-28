// Push-уведомления приложения: подписка устройства, проверка адреса службы, отправка при сообщении от HealKap,
// шифрование для устройства (RFC 8291) и удаление недействительной подписки.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createHmac, createDecipheriv, randomBytes } from 'node:crypto';
import { genVapidKeys } from '../src/push.js';
import { notify } from '../src/notify.js';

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
  assert.equal((await pat.post('/api/app/auth/register', { login: 'push_user', password: 'Secret12', last: 'Push', first: 'User', mid: '', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: 'push@example.com', phone: '+37477100102' })).status, 200);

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

  // Язык человека: наш текст переведён, рядом поле lang для сервис-воркера.
  sentTo.length = 0;
  assert.equal((await pat.post('/api/app/me/lang', { lang: 'hy' })).status, 200);
  const uid = (await db.query(`SELECT id FROM users WHERE login = 'push_user'`)).rows[0].id;
  await notify(db, app, uid, { kind: 'appt_confirmed', title: 'Запись подтверждена', body: 'Dr A · 24 дек., 14:30', open: 'appointments' });
  for (let i = 0; i < 50 && !sentTo.length; i++) await new Promise((r) => setTimeout(r, 20));
  const p = JSON.parse(decrypt(sentTo[0].init.body, ua, auth));
  assert.equal(p.title, 'Գրանցումը հաստատված է'); assert.equal(p.lang, 'hy'); assert.match(p.body, /^Dr A · 24 դեկ, 14:30$/);
  await pat.post('/api/app/me/lang', { lang: 'ru' });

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
  assert.equal((await pat.post('/api/app/auth/register', { login: 'push_user2', password: 'Secret12', last: 'Push', first: 'Two', mid: '', birth: '1991-01-01', sex: 'Женский', city: 'Гюмри', email: 'push2@example.com', phone: '+37477100103' })).status, 200);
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

  // Заявка на удаление аккаунта → push и строка в «Уведомлениях», обе ведут в «Модерация → Удаление данных».
  const del = (await db.query(`INSERT INTO deletion_requests(user_id, due_at) VALUES($1, now() + interval '30 days') RETURNING id`, [uid])).rows[0].id;
  await panelPushTick(app);
  assert.equal(sentTo.length, 1);
  const d = JSON.parse(decrypt(sentTo[0].init.body, ua, auth));
  assert.equal(d.title, 'Новая заявка на удаление аккаунта');
  assert.equal(d.open, 'moderation:deletion');
  const waiting = async () => (await owner.get('/api/panel/inbox')).json.items.find((i) => i.sub === 'deletion')?.n;
  assert.equal(await waiting(), 1);
  await db.query(`UPDATE deletion_requests SET status = 'approved' WHERE id = $1`, [del]);
  assert.equal(await waiting(), 1, 'одобрена, но ещё не исполнена — напоминание остаётся');
  await db.query(`UPDATE deletion_requests SET status = 'executed' WHERE id = $1`, [del]);
  assert.equal(await waiting(), undefined);
  const { inboxItems, pushKinds } = await import('../src/routes/notifications.js');
  await db.query(`UPDATE deletion_requests SET status = 'received' WHERE id = $1`, [del]);
  const { ADMIN_PERMISSIONS } = await import('../src/lib.js');
  assert.ok(!(await inboxItems(db, false, ADMIN_PERMISSIONS, true)).some((i) => i.key === 'deletion'), 'админам не видно, только владельцу');
  assert.ok(!pushKinds(false, ADMIN_PERMISSIONS, true).some((g) => g.items.some(([k]) => k === 'deletion')));

  // Язык панели на этом телефоне: push по словарю панели.
  assert.equal((await owner.post('/api/panel/push/subscribe', { ...sub, lang: 'xx' })).status, 400);
  assert.equal((await owner.post('/api/panel/push/subscribe', { ...sub, lang: 'en' })).status, 200);
  await panelPushTick(app); sentTo.length = 0;
  await db.query(`INSERT INTO complaints(reporter_id, target_type, target_id, text) VALUES($1, 'profile', 'x', 'y')`, [uid]);
  await panelPushTick(app);
  const en = JSON.parse(decrypt(sentTo[0].init.body, ua, auth));
  assert.equal(en.title, 'New complaint'); assert.match(en.body, /^Open complaints: \d+$/);
  await owner.post('/api/panel/push/subscribe', { ...sub, lang: 'ru' });

  // Отключение на телефоне.
  assert.equal((await owner.post('/api/panel/push/unsubscribe', { endpoint: sub.endpoint })).status, 200);
  assert.equal((await db.query('SELECT count(*)::int n FROM panel_push_subscriptions')).rows[0].n, 0);
});

test('push владельцу: сбои и нагрузка, изменения админов, перезапуск сервера — без открытой панели', async () => {
  const { opsAlertsTick, opsAuditTick, bootReport, heartbeat, opsState } = await import('../src/ops-push.js');
  const { audit } = await import('../src/lib.js');
  reply = 201; sentTo.length = 0;
  const ua = createECDH('prime256v1'); ua.generateKeys(); const auth = randomBytes(16);
  const sub = { endpoint: 'https://web.push.apple.com/panel-ops', keys: { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  assert.equal((await owner.post('/api/panel/push/subscribe', sub)).status, 200);
  sentTo.length = 0;
  const got = () => sentTo.map((s) => JSON.parse(decrypt(s.init.body, ua, auth)));

  // Сбои: первая проверка после запуска сообщает только о срочном.
  let alerts = [{ level: 'warn', code: 'load_high', text: 'Высокая нагрузка процессора: 9.00 при ядрах: 2.' }];
  const snap = async () => ({ alerts });
  await opsAlertsTick(app, snap);
  assert.equal(sentTo.length, 0, 'старое «внимание» после запуска не присылаем');
  alerts = [...alerts, { level: 'crit', code: 'db_down', text: 'База данных не отвечает.' }];
  await opsAlertsTick(app, snap);
  assert.deepEqual(got().map((p) => [p.title, p.body, p.open]), [['Сбой на сервере', 'База данных не отвечает.', 'monitor']]);
  sentTo.length = 0;
  await opsAlertsTick(app, snap);
  assert.equal(sentTo.length, 0, 'то же самое не повторяем каждую минуту');
  alerts = [{ level: 'warn', code: 'disk_high', text: 'Диск заполнен на 88%.' }];
  await opsAlertsTick(app, snap);
  assert.deepEqual(got().map((p) => p.title), ['Внимание: сервер'], 'новое предупреждение приходит сразу');
  sentTo.length = 0;
  await opsAlertsTick(app, snap); await opsAlertsTick(app, snap);
  assert.deepEqual(got().map((p) => p.body).sort(), ['База данных снова отвечает.', 'Нагрузка процессора снова в норме.'], 'о восстановлении — когда сбоя нет 3 проверки подряд');

  // Изменения: действие другого админа и неудачный вход приходят, свои — нет.
  sentTo.length = 0; opsState.auditId = null;
  await opsAuditTick(app);
  const adminId = (await db.query("SELECT id FROM users WHERE login = 'push_user2'")).rows[0].id;
  const ownerId = (await db.query("SELECT id FROM users WHERE role = 'superadmin' LIMIT 1")).rows[0].id;
  await audit(db, { actor: { id: adminId, role: 'admin' }, action: 'account.block', targetType: 'user', targetId: adminId });
  await audit(db, { actor: { id: adminId, role: 'admin' }, action: 'settings.blur', targetType: 'user', targetId: adminId });
  await audit(db, { actor: { id: ownerId, role: 'superadmin' }, action: 'tariff.update', targetType: 'tariff', targetId: 'x' });
  await audit(db, { action: 'panel.login', result: 'failed' });
  await opsAuditTick(app);
  const p = got();
  assert.equal(p.length, 2, JSON.stringify(p));
  assert.equal(p[0].title, 'Изменение в панели'); assert.match(p[0].body, /: Аккаунт заблокирован$/); assert.equal(p[0].open, 'audit');
  assert.equal(p[1].title, 'Безопасность: неудачный вход'); assert.equal(p[1].open, 'seclog');
  sentTo.length = 0;
  for (let i = 0; i < 5; i++) await audit(db, { actor: { id: adminId, role: 'admin' }, action: 'review.hide', targetType: 'review', targetId: String(i) });
  await opsAuditTick(app);
  assert.deepEqual(got().map((x) => x.title), ['Изменений в панели: 5'], 'много изменений — одним уведомлением');

  // Тот же журнал на армянском: переведены наши слова, имя остаётся.
  await owner.post('/api/panel/push/subscribe', { ...sub, lang: 'hy' }); await opsAuditTick(app); sentTo.length = 0;
  await audit(db, { actor: { id: adminId, role: 'admin' }, action: 'account.block', targetType: 'user', targetId: adminId });
  await audit(db, { action: 'panel.login', result: 'failed' });
  await opsAuditTick(app);
  const hy = got();
  assert.equal(hy[0].title, 'Փոփոխություն վահանակում'); assert.ok(!/[А-Яа-я]/.test(hy[0].body.split(': ').pop()), hy[0].body);
  assert.equal(hy[1].body, 'Անհաջող փորձ: մուտք վահանակ');
  await owner.post('/api/panel/push/subscribe', { ...sub, lang: 'ru' });

  // Перезапуск: штатный и после падения.
  sentTo.length = 0;
  await heartbeat(db, true);
  assert.equal((await bootReport(app)).title, 'Сервер перезапущен');
  await db.query("UPDATE ops_state SET updated_at = now() - interval '7 minutes' WHERE key = 'heartbeat'");
  const crash = await bootReport(app);
  assert.equal(crash.title, 'Сбой: сервер падал'); assert.match(crash.body, /около 7 мин/);
  assert.deepEqual(got().map((x) => x.title), ['Сервер перезапущен', 'Сбой: сервер падал']);

  // Шестерёнка: отключённые виды не приходят.
  const pr = (await owner.get('/api/panel/push/prefs')).json;
  assert.deepEqual(pr.groups.map((g) => g.title), ['Заявки на проверку', 'Сервер и панель']);
  assert.ok(pr.groups.flatMap((g) => g.items).every((i) => i.on), 'по умолчанию включено всё');
  assert.equal((await owner.put('/api/panel/push/prefs', { off: ['evil'] })).json.error, 'bad_kind');
  assert.equal((await owner.put('/api/panel/push/prefs', { off: ['ops_restart', 'ops_changes'] })).status, 200);
  assert.equal((await owner.get('/api/panel/push/prefs')).json.groups[1].items.find((i) => i.key === 'ops_restart').on, false);
  sentTo.length = 0;
  await bootReport(app);
  await audit(db, { actor: { id: adminId, role: 'admin' }, action: 'account.block', targetType: 'user', targetId: adminId });
  await audit(db, { action: 'panel.login', result: 'failed' });
  await opsAuditTick(app);
  assert.deepEqual(got().map((x) => x.title), ['Безопасность: неудачный вход'], 'перезапуск и изменения выключены, безопасность — нет');
  await owner.put('/api/panel/push/prefs', { off: [] });

  // Пробное уведомление: только при подписке.
  assert.equal((await owner.post('/api/panel/push/test', {})).status, 200);
  assert.equal((await owner.post('/api/panel/push/unsubscribe', { endpoint: sub.endpoint })).status, 200);
  assert.equal((await owner.post('/api/panel/push/test', {})).json.error, 'no_subscription');
});

test('настройки уведомлений в приложении: выключенное не приходит, обязательное и важное — всегда', async () => {
  const { notify } = await import('../src/notify.js');
  reply = 201; sentTo.length = 0;
  const pat = new Client(app);
  assert.equal((await pat.post('/api/app/auth/register', { login: 'push_pref', password: 'Secret12', last: 'Pref', first: 'User', mid: '', birth: '1992-01-01', sex: 'Мужской', city: 'Ереван', email: 'pref@example.com', phone: '+37477100104' })).status, 200);
  const uid = (await db.query("SELECT id FROM users WHERE login = 'push_pref'")).rows[0].id;
  const ua = createECDH('prime256v1'); ua.generateKeys(); const auth = randomBytes(16);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/pref', keys: { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  assert.equal((await pat.post('/api/app/push/subscribe', sub)).status, 200);
  const titles = () => sentTo.filter((x) => x.url === sub.endpoint).map((x) => JSON.parse(decrypt(x.init.body, ua, auth)).title);
  const wait = () => new Promise((r) => setTimeout(r, 250));

  const pr = (await pat.get('/api/app/push/prefs')).json;
  assert.deepEqual(pr.groups.map((g) => g.locked), [false, true]);
  assert.ok(pr.groups[1].items.some((i) => i.key === 'appt' && i.on && i.locked), 'записи на приём — всегда');
  assert.equal((await pat.put('/api/app/push/prefs', { off: ['appt'] })).json.error, 'bad_kind', 'обязательное выключить нельзя');
  assert.equal((await pat.put('/api/app/push/prefs', { off: ['hk', 'moderation'] })).status, 200);

  await notify(db, app, uid, { kind: 'profile_approved', title: 'Изменения одобрены' });
  await notify(db, app, uid, { kind: 'appt_new', title: 'Новая запись' });
  await notify(db, app, uid, { kind: 'order_status', title: 'Заказ HK-1 отправлен' });
  await wait();
  assert.deepEqual(titles().sort(), ['Заказ HK-1 отправлен', 'Новая запись'], 'модерация выключена, запись и заказ пришли');
  assert.equal((await db.query("SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'profile_approved'", [uid])).rows[0].n, 1, 'в списке «Уведомления» остаётся');

  // Push от HealKap: обычное не приходит тому, кто выключил новости; важное — приходит.
  sentTo.length = 0;
  const msg = { title: 'Новости', body: 'Обычная новость', open: 'feed', audience: { type: 'users', ids: [uid] } };
  let pv = await owner.post('/api/panel/hk/push/preview', msg);
  assert.equal((await owner.post('/api/panel/hk/push', { ...msg, important: true, confirm: true, confirmToken: pv.json.confirmToken })).json.error, 'preview_mismatch', 'тип входит в подтверждение');
  assert.equal((await owner.post('/api/panel/hk/push', { ...msg, confirm: true, confirmToken: pv.json.confirmToken })).status, 200);
  await wait();
  assert.deepEqual(titles(), [], 'обычное — не пришло');
  const imp = { ...msg, title: 'Важно', body: 'Важное сообщение', important: true };
  pv = await owner.post('/api/panel/hk/push/preview', imp);
  assert.equal((await owner.post('/api/panel/hk/push', { ...imp, confirm: true, confirmToken: pv.json.confirmToken })).status, 200);
  await wait();
  assert.deepEqual(titles(), ['Важно'], 'важное — пришло');
});

test('«Очистить» в уведомлениях панели: заявки остаются в разделах, новые и повторные видны снова', async () => {
  const uid = (await db.query("SELECT id FROM users WHERE login = 'push_user2'")).rows[0].id, inbox = async () => (await owner.get('/api/panel/inbox')).json;
  const add = async () => (await db.query(`INSERT INTO complaints(reporter_id, target_type, target_id, text) VALUES($1, 'profile', 'x', 'y') RETURNING id`, [uid])).rows[0].id;
  const first = await add(), seen = await inbox();
  assert.ok(seen.total > 0); assert.equal(seen.ids.length, seen.total);
  const later = await add();   // пришла, пока окно уже открыто: очищается только показанное
  assert.equal((await owner.post('/api/panel/inbox/clear', { ids: seen.ids })).status, 200);
  assert.deepEqual((await inbox()).items.map((i) => [i.sub, i.n]), [['complaints', 1]]);
  assert.equal((await owner.post('/api/panel/inbox/clear', { ids: (await inbox()).ids })).status, 200);
  assert.deepEqual(await inbox(), { items: [], total: 0, ids: [], hidden: seen.total + 1 });
  assert.equal((await db.query("SELECT count(*)::int n FROM complaints WHERE id = ANY($1) AND status = 'open'", [[first, later]])).rows[0].n, 2, 'сами жалобы не тронуты');
  // Решили, а потом обжаловали или открыли снова: опять видно.
  await db.query("UPDATE complaints SET status = 'appeal' WHERE id = $1", [first]); assert.equal((await inbox()).total, 1);
  await db.query("UPDATE complaints SET status = 'resolved' WHERE id = $1", [later]); await inbox();
  await db.query("UPDATE complaints SET status = 'open' WHERE id = $1", [later]); assert.equal((await inbox()).total, 2);
  assert.equal((await owner.post('/api/panel/inbox/clear', { ids: ['x'] })).status, 400);
  assert.equal((await new Client(app).post('/api/panel/inbox/clear', { ids: [] })).status, 401);
});
