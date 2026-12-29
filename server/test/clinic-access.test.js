// Кабинет медцентра: создание в панели, одноразовые ключи, вход сотрудников, права, устройства, блокировка, журнал.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';

let app, db, owner, key1, head, plain, step = 0;
const S = {};
const A = '/clinic/api/app/clinic';
const ORG = { legalName: 'ООО Линия', timezone: 'Asia/Yerevan', currency: 'AMD', country: 'Армения', licenseNo: 'Л 1' };
const panelKey = async (clinic, mid) => { const r = await owner.post(`/api/panel/clinics/${clinic}/members/${mid}/key`, { identity: 'document' }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.code; };
const staffKey = async (mid) => { const r = await S.owner.c.post(`${A}/members/${mid}/key`); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.code; };
async function activate(clinicKey, device, extra = {}) {
  const c = new Client(app), k = new Authenticator(); c.ip = extra.ip || '10.1.0.' + ++step;
  const s = await c.post(A + '/activate', { key: clinicKey }); if (s.status !== 200) return { c, s };
  const f = await c.post(A + '/activate/finish', { ticket: s.json.ticket, response: k.create(s.json.options), device, terms: extra.terms ?? true, phone: '+37477123456' });
  return { c, k, s, f };
}
async function passkey(c, k) {
  const o = (await c.post(A + '/login/options')).json;
  return c.post(A + '/login', { challengeId: o.challengeId, response: k.get(o.options) });
}
const confirm = async (p) => { const o = (await p.c.post(A + '/unlock/options')).json, r = await p.c.post(A + '/unlock', { challengeId: o.challengeId, response: p.k.get(o.options) }); assert.equal(r.status, 200, JSON.stringify(r.json)); };

before(async () => {
  ({ app, db } = await setup());
  key1 = new Authenticator(); const key2 = new Authenticator();
  const token = tokenFrom(cli('owner-init', 'Владелец'));
  owner = new Client(app); await owner.enroll(token, key1); await owner.enroll(token, key2);
  await owner.login(key1); await owner.stepup(key1);
});
after(async () => { await app.close(); await db.end(); });

test('медцентр создаёт только руководство HealKap', async () => {
  const body = { ...ORG, name: 'Медцентр Линия', city: 'Ереван', email: 'line@example.com', owner: { name: 'Анна Владелец', phone: '+37499111111' } };
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Обычный Админ', permissions: ['accounts'] });
  const ak = new Authenticator(), admin = new Client(app); plain = admin; await admin.enroll(tokenFrom(inv.json.inviteLink), ak); await admin.login(ak);
  assert.equal((await admin.post('/api/panel/clinics', body)).status, 403);
  assert.equal((await admin.get('/api/panel/clinics')).status, 403);
  const hi = await owner.post('/api/panel/admins/invite', { name: 'Главный Админ', head: true });
  const hk = new Authenticator(); head = new Client(app); await head.enroll(tokenFrom(hi.json.inviteLink), hk); await head.login(hk); await head.stepup(hk);

  assert.equal((await head.post('/api/panel/clinics', { ...body, timezone: 'Mars/Base' })).status, 400);
  const r = await head.post('/api/panel/clinics', body);
  assert.equal(r.status, 200, JSON.stringify(r.json)); S.id = r.json.id;
  assert.equal((await owner.post('/api/panel/clinics', body)).status, 409);
  const c = (await owner.get('/api/panel/clinics/' + S.id)).json;
  assert.match(c.number, /^HK M \d{6}$/); assert.equal(c.status, 'created'); assert.equal(c.org.legalName, 'ООО Линия');
  assert.deepEqual([c.members[0].role, c.members[0].status, c.members[0].phone], ['owner', 'invited', '+37499111111']);
  S.ownerId = c.members[0].id;
  assert.equal((await owner.post('/api/panel/clinics', { ...body, email: 'other@example.com', owner: { name: 'Без Связи' } })).json.error, 'owner_contact_required');
  const raw = (await db.query('SELECT phone_enc FROM clinic_members WHERE id = $1', [S.ownerId])).rows[0].phone_enc;
  assert.ok(!raw.includes('99111111'), 'телефон в базе зашифрован');
});

test('ключ владельца: одноразовый, с пределом попыток и отзывом, в базе только хеш', async () => {
  const first = await panelKey(S.id, S.ownerId), second = await panelKey(S.id, S.ownerId);
  const c = new Client(app);
  assert.equal((await c.post(A + '/activate', { key: first })).status, 400, 'новый ключ гасит прежний');
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM clinic_keys')).rows).includes(second.replace(/ /g, '')));
  const bad = second.slice(0, -1) + (second.endsWith('A') ? 'B' : 'A');
  for (let i = 0; i < 5; i++) assert.equal((await c.post(A + '/activate', { key: bad })).status, 400);
  assert.equal((await c.post(A + '/activate', { key: second })).status, 400, 'после пяти ошибок ключ не действует');
  const third = await panelKey(S.id, S.ownerId);
  assert.equal((await owner.post(`/api/panel/clinics/${S.id}/members/${S.ownerId}/key/revoke`)).status, 200);
  assert.equal((await c.post(A + '/activate', { key: third })).status, 400, 'отозван');
  const old = await panelKey(S.id, S.ownerId); await db.query(`UPDATE clinic_keys SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL`);
  assert.equal((await c.post(A + '/activate', { key: old })).status, 400, 'срок вышел');

  const k = await panelKey(S.id, S.ownerId);
  assert.equal((await activate(k, 'Кабинет директора', { terms: false })).f.json.error, 'terms_required', 'без согласия с правилами ключ не тратится');
  const a = await activate(k.toLowerCase(), 'Кабинет директора');
  assert.equal(a.f.status, 200, JSON.stringify(a.f.json));
  assert.deepEqual([a.f.json, a.s.json.secret, a.s.json.qr], [{ ok: true }, undefined, undefined], 'приложение аутентификатор не нужно');
  S.owner = a;
  assert.equal((await c.post(A + '/activate', { key: k })).status, 400, 'второй раз ключ не действует');
  const me = (await a.c.get(A + '/me')).json;
  assert.deepEqual([me.member.role, me.device.name, me.lockMinutes], ['owner', 'Кабинет директора', 5]);
  assert.equal((await a.c.get('/clinic/api/app/me')).json.role, 'clinic', 'сотрудник работает от имени медцентра');
});

test('сотрудник: создаёт владелец, важные действия с подтверждением, права проверяет сервер', async () => {
  const o = S.owner.c, b = { name: 'Мария Регистратор', role: 'admin', email: 'm@example.com', accessUntil: '2099-01-31' };
  assert.equal((await o.post(A + '/members', b)).json.error, 'stepup_required');
  await confirm(S.owner);
  const r = await o.post(A + '/members', b); assert.equal(r.status, 200, JSON.stringify(r.json)); S.adminId = r.json.id;
  const m = (await o.get(A + '/members')).json.find((x) => x.id === S.adminId);
  assert.deepEqual([m.status, m.email, m.accessUntil], ['invited', 'm@example.com', '2099-01-31']);
  assert.equal((await o.post(A + '/members', { name: 'Второй Владелец', role: 'owner' })).status, 400, 'владельца так не создать');
  S.admin = await activate(await staffKey(S.adminId), 'Регистратура 1'); assert.equal(S.admin.f.status, 200);
  // Ключ сотруднику выдаёт только владелец медцентра: ни супер админ, ни главный админ (решение от 25.12.2026).
  for (const c of [owner, head]) for (const [act, x] of [['key', {}], ['key/revoke', {}], ['reset', { reason: 'Потерян телефон' }]]) assert.equal((await c.post(`/api/panel/clinics/${S.id}/members/${S.adminId}/${act}`, x)).json.error, 'staff_by_clinic', act);
  // Почта медцентра: через неё задают новый общий пароль. Меняют её супер админ и главный админ, админ с правом «Аккаунты» нет.
  const ed = (c, b2) => c.post(`/api/panel/accounts/${S.id}/edit`, { reason: 'Исправление', ...b2 });
  assert.equal((await ed(plain, { email: 'evil@example.com' })).json.error, 'clinic_email_locked');
  assert.equal((await ed(plain, { city: 'Гюмри' })).status, 200, 'остальные данные админ меняет');
  assert.equal((await ed(head, { email: 'line3@example.com' })).status, 200);
  assert.equal((await ed(owner, { email: 'line2@example.com', city: 'Ереван' })).status, 200);
  const a = S.admin.c, P = '/clinic/api/app';
  assert.equal((await a.get(P + '/chats')).status, 403, 'звонки и сообщения включает владелец');
  assert.equal((await o.patch(`${A}/members/${S.adminId}`, { permissions: [...m.permissions, 'chats'] })).status, 200);
  for (const u of ['/schedule', '/schedule/calendar?from=2099-01-01&days=7', '/chats', '/notifications', '/workplaces', '/me/page', '/e2ee/me']) assert.equal((await a.get(P + u)).status, 200, u);
  for (const u of ['/sales', '/market/my', '/clinic/roles', '/clinic/audit', '/clinic/settings', '/me/sessions', '/me/documents', '/me/2fa', '/hk/feed']) assert.equal((await a.get(P + u)).status, 403, u);
  assert.equal((await a.post(P + '/workplaces', { peerId: S.id })).status, 403);
  assert.equal((await a.post(P + '/me/profile-change', { changes: {} })).status, 403);
  assert.equal((await a.post(P + '/me/password', {})).status, 403);
  assert.equal((await a.req('PUT', P + '/e2ee/backup', {})).status, 403, 'код восстановления переписки только у владельца');
  assert.equal((await o.get(P + '/me/documents')).status, 403, 'и владельцу открыты только маршруты кабинета');
  assert.equal((await a.get(A + '/devices')).json.length, 1, 'видит только своё устройство');
  assert.equal((await o.get(A + '/devices')).json.length, 2);
});

test('фото медцентра: из кабинета через проверку, в панели сразу, снимок виден в карточке', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), U = '/api/panel/clinics/' + S.id;
  await owner.stepup(key1);
  assert.equal((await S.admin.c.upload('/clinic/api/app/me/avatar', png)).status, 403, 'без права на страницу нельзя');
  const r = await S.owner.c.upload('/clinic/api/app/me/avatar', png); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.pending, true);
  assert.equal((await S.owner.c.get('/clinic/api/app/me/profile-change')).json.request.photo, true);
  assert.equal((await owner.get(U)).json.photo, null, 'до проверки прежнее');
  assert.equal((await owner.post(`/api/panel/accounts/${S.id}/edit`, { photo: 'data:image/png;base64,' + png.toString('base64'), reason: 'Фото медцентра' })).status, 200);
  const url = (await owner.get(U)).json.photo; assert.match(url, new RegExp(`^/accounts/${S.id}/photo\\?v=\\d+$`));
  assert.equal((await owner.get('/api/panel' + url)).status, 200);
});

test('фото сотрудника: своё меняет сам, чужое владелец, в базе зашифровано, чужим не видно', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), a = S.admin.c, o = S.owner.c;
  assert.equal((await a.get(A + '/me')).json.member.photo, null);
  const r = await a.upload(A + '/me/photo', png); assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await a.get(A + '/me')).json.member.photo, r.json.photo);
  assert.equal((await o.get(A + '/members')).json.find((x) => x.id === S.adminId).photo, r.json.photo);
  for (const c of [a, o]) assert.equal((await c.get('/clinic' + r.json.photo)).status, 200);
  const row = (await db.query('SELECT data_enc FROM clinic_photos WHERE member_id = $1', [S.adminId])).rows[0].data_enc;
  assert.ok(!row.includes(png.subarray(0, 8)), 'снимок в базе зашифрован');
  assert.equal((await a.upload(A + `/members/${S.ownerId}/photo`, png)).status, 403, 'чужое меняет только владелец');
  assert.equal((await a.upload(A + '/me/photo', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status, 400);
  assert.equal((await o.upload(A + `/members/${S.adminId}/photo`, png)).status, 200);
  const p = (await owner.get('/api/panel/clinics/' + S.id)).json.members.find((x) => x.id === S.adminId).photo;
  assert.equal((await owner.get('/api/panel' + p)).status, 200, 'панель показывает то же фото');
  assert.equal((await new Client(app).get('/clinic' + r.json.photo)).status, 401);
  assert.equal((await o.req('DELETE', A + `/members/${S.adminId}/photo`)).status, 200);
  assert.equal((await a.get('/clinic' + r.json.photo)).status, 404);
  assert.deepEqual((await db.query(`SELECT action FROM clinic_audit WHERE action LIKE 'member.photo%' AND result = 'ok' ORDER BY id`)).rows.map((x) => x.action), ['member.photo', 'member.photo', 'member.photo_off']);
});

test('все маршруты приложения для сотрудника закрыты, пока не названы явно', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/clinic.js', import.meta.url), 'utf8');
  const listed = [...src.matchAll(/'((?:GET|POST|PUT|PATCH|DELETE) \/app\/[^']+)'/g)].map((m) => m[1]);
  assert.ok(listed.length > 60);
  for (const r of new Set(listed)) { const [method, url] = r.split(' '); assert.ok(app.hasRoute({ method, url: '/api' + url }), 'маршрута нет: ' + r); }
});

test('свой набор прав действует сразу', async () => {
  const o = S.owner.c;
  await confirm(S.owner);
  assert.equal((await o.post(A + '/roles', { name: 'Бухгалтер', permissions: ['staff'] })).status, 400, 'неизвестное право');
  const role = (await o.post(A + '/roles', { name: 'Заказы', permissions: ['orders'] })).json.id;
  assert.equal((await o.patch(`${A}/members/${S.adminId}`, { role: 'custom', roleId: role })).status, 200);
  assert.equal((await S.admin.c.get('/clinic/api/app/sales')).status, 200);
  assert.equal((await S.admin.c.get('/clinic/api/app/chats')).status, 200, 'включённую переписку набор прав не забирает');
  assert.equal((await o.patch(`${A}/members/${S.adminId}`, { permissions: ['orders'] })).status, 200);
  assert.equal((await o.put(`${A}/roles/${role}`, { name: 'Заказы', permissions: ['chats'] })).status, 200);
  assert.equal((await S.admin.c.get('/clinic/api/app/chats')).status, 403, 'набор прав переписку не открывает');
  assert.equal((await o.patch(`${A}/members/${S.adminId}`, { permissions: ['chats'] })).status, 200);
  assert.equal((await S.admin.c.get('/clinic/api/app/sales')).status, 403);
  assert.equal((await S.admin.c.get('/clinic/api/app/chats')).status, 200);
  assert.equal((await o.req('DELETE', `${A}/roles/${role}`)).status, 409);
  assert.equal((await o.patch(`${A}/members/${S.adminId}`, { role: 'admin' })).status, 200);
  assert.equal((await o.req('DELETE', `${A}/roles/${role}`)).status, 200);
  assert.equal((await o.patch(`${A}/members/${S.ownerId}`, { role: 'admin' })).status, 403, 'владельца меняет только HealKap');
});

test('товары медцентра: добавляет и меняет сотрудник с правом «Заказы и товары», в истории видно название', async () => {
  const o = S.owner.c, a = S.admin.c, M = '/clinic/api/app/market', U = M + '/products/';
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, 1)]);
  await confirm(S.owner);
  const role = (await o.post(A + '/roles', { name: 'Без товаров', permissions: ['chats'] })).json.id;
  await o.patch(`${A}/members/${S.adminId}`, { role: 'custom', roleId: role });
  assert.equal((await a.upload(M + '/photos', PNG)).status, 403); assert.equal((await a.get(M + '/my')).status, 403);
  await o.put(`${A}/roles/${role}`, { name: 'Товары', permissions: ['orders'] });
  const uid = (await db.query('SELECT clinic_id FROM clinic_members WHERE id = $1', [S.adminId])).rows[0].clinic_id;
  await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1, 'pro', now())`, [uid]);
  const item = async (over) => ({ title: 'Тонометр', category: 'Приборы', price: 1490, photos: [(await a.upload(M + '/photos', PNG)).json.id], ...over });
  const r = await a.post(M + '/products', await item()); assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await a.put(U + r.json.id, await item({ title: 'Тонометр на плечо' }))).json.status, 'pending');
  const my = (await a.get(M + '/my')).json; assert.equal(my.products[0].title, 'Тонометр на плечо'); assert.equal(my.checkups, 'Чекапы');
  assert.equal((await a.post(U + r.json.id + '/hide', { hidden: true })).status, 200);
  assert.equal((await a.post(U + r.json.id + '/draft/cancel')).status, 404, 'изменений на проверке нет');
  assert.equal((await a.post(U + r.json.id + '/delete')).status, 200);
  const log = (await db.query(`SELECT action, target, result FROM clinic_audit WHERE clinic_id = $1 AND action LIKE 'product.%' AND result = 'ok' ORDER BY id`, [uid])).rows;
  assert.deepEqual(log.map((x) => [x.action, x.target]), [['product.create', 'Тонометр'], ['product.edit', 'Тонометр на плечо'], ['product.hide', 'Тонометр на плечо'], ['product.delete', 'Тонометр на плечо']]);
  await o.patch(`${A}/members/${S.adminId}`, { role: 'admin' }); await o.req('DELETE', `${A}/roles/${role}`);
});

test('блокировка экрана: данные закрыты до подтверждения личности', async () => {
  const a = S.admin.c;
  assert.equal((await a.post(A + '/lock')).status, 200);
  const r = await a.get('/clinic/api/app/chats'); assert.deepEqual([r.status, r.json.error], [423, 'locked']);
  assert.equal((await a.get(A + '/state')).json.locked, true);
  assert.equal((await a.post(A + '/unlock', { code: '000000' })).status, 400, 'открывают только Passkey и код экрана');
  assert.equal((await a.get('/clinic/api/app/chats')).status, 423);
  const o = (await a.post(A + '/unlock/options')).json;
  assert.equal((await a.post(A + '/unlock', { challengeId: o.challengeId, response: S.owner.k.get(o.options) })).status, 401, 'чужой Passkey не подходит');
  const o2 = (await a.post(A + '/unlock/options')).json;
  assert.equal((await a.post(A + '/unlock', { challengeId: o2.challengeId, response: S.admin.k.get(o2.options) })).status, 200);
  assert.equal((await a.get('/clinic/api/app/chats')).status, 200);
  await db.query(`UPDATE sessions SET last_seen_at = now() - interval '11 minutes' WHERE member_id = $1`, [S.adminId]);
  assert.equal((await a.get('/clinic/api/app/chats')).status, 423, 'после 10 минут простоя сервер закрывает сам');
  await confirm(S.admin);
});

test('фоновые запросы не продлевают время до блокировки', async () => {
  const c = S.owner.c, back = (min) => db.query(`UPDATE sessions SET last_seen_at = now() - make_interval(mins => $1) WHERE kind = 'clinic' AND revoked_at IS NULL`, [min]);
  const seen = async () => (await db.query(`SELECT max(last_seen_at) > now() - interval '1 minute' AS ok FROM sessions WHERE kind = 'clinic' AND revoked_at IS NULL`)).rows[0].ok;
  const open = () => db.query(`UPDATE sessions SET locked_at = NULL, last_seen_at = now() WHERE kind = 'clinic' AND revoked_at IS NULL`);
  await open();
  await back(3); assert.equal((await c.req('GET', A + '/me', undefined, undefined, { 'x-hk-idle': '1' })).status, 200); assert.equal(await seen(), false, 'за компьютером никого');
  assert.equal((await c.get(A + '/me')).status, 200); assert.equal(await seen(), true, 'человек работает');
  await back(120); assert.equal((await c.req('GET', A + '/me', undefined, undefined, { 'x-hk-idle': '1' })).status, 423);
  await open();
});

test('код экрана: 6 цифр открывают экран, важные действия не подтверждают, после пяти ошибок не действует', async () => {
  const a = S.admin.c;
  await db.query('UPDATE sessions SET stepup_until = NULL WHERE member_id = $1', [S.adminId]);
  assert.equal((await a.put(A + '/pin', { pin: '482915' })).json.error, 'stepup_required');
  await confirm(S.admin);
  for (const pin of ['111111', '123456', '987654']) assert.equal((await a.put(A + '/pin', { pin })).json.error, 'easy_pin');
  for (const pin of ['12345', '12345a', '1234567']) assert.equal((await a.put(A + '/pin', { pin })).status, 400);
  assert.equal((await a.put(A + '/pin', { pin: '482915' })).status, 200);
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM clinic_members WHERE id = $1', [S.adminId])).rows[0]).includes('482915'), 'в базе только хеш');
  assert.equal((await a.get(A + '/me')).json.pin, true);
  await a.post(A + '/lock'); assert.equal((await a.get(A + '/state')).json.pin, true);
  const no = await a.post(A + '/unlock', { pin: '482916' }); assert.deepEqual([no.status, no.json.error], [401, 'bad_pin']); assert.equal((await a.get(A + '/me')).status, 423);
  assert.equal((await a.post(A + '/unlock', { pin: '482915' })).status, 200); assert.equal((await a.get(A + '/me')).status, 200);
  assert.equal((await a.put(A + '/pin', { pin: '482917' })).json.error, 'stepup_required', 'код экрана не подтверждает важные действия');
  await a.post(A + '/lock');
  const tries = await Promise.all(Array.from({ length: 8 }, (_, i) => a.post(A + '/unlock', { pin: '30000' + i })));
  assert.equal(tries.filter((r) => r.json.error === 'bad_pin').length, 4); assert.equal(tries.filter((r) => r.json.error === 'pin_blocked').length, 4);
  assert.equal((await a.post(A + '/unlock', { pin: '482915' })).json.error, 'pin_blocked', 'верный код после пяти ошибок уже не подходит'); assert.equal((await a.get(A + '/state')).json.pin, false);
  await confirm(S.admin); assert.equal((await a.get(A + '/me')).status, 200);
  await a.post(A + '/lock'); assert.equal((await a.post(A + '/unlock', { pin: '482915' })).status, 200, 'после Passkey код снова действует');
  await confirm(S.admin); assert.equal((await a.post(A + '/pin/off')).status, 200);
  await a.post(A + '/lock'); assert.equal((await a.post(A + '/unlock', { pin: '482915' })).json.error, 'bad_pin'); await confirm(S.admin);
});

test('вход: Passkey; новое устройство ждёт владельца, удалённое подключается заново', async () => {
  const back = new Client(app); back.ip = '10.1.0.200'; back.jar.hk_clinic_dev = S.admin.c.jar.hk_clinic_dev;
  let r = await passkey(back, S.admin.k); assert.equal(r.json.needDevice, false);
  assert.equal((await back.get(A + '/me')).status, 401);
  assert.equal((await back.post(A + '/login/finish', { ticket: r.json.ticket })).status, 200);
  assert.equal((await back.post(A + '/login/finish', { ticket: r.json.ticket })).json.error, 'ticket_expired', 'второй раз не входит');
  r = await passkey(back, S.admin.k);
  assert.equal((await back.post(A + '/login/code', { ticket: r.json.ticket, code: '123456' })).status, 200, 'прежняя программа для компьютера');
  assert.equal((await back.get(A + '/me')).json.device.name, 'Регистратура 1');

  const pc = new Client(app); pc.ip = '10.1.0.201';
  r = await passkey(pc, S.admin.k); assert.equal(r.json.needDevice, true);
  assert.equal((await pc.post(A + '/login/finish', { ticket: r.json.ticket })).json.error, 'device_required');
  r = await pc.post(A + '/login/finish', { ticket: r.json.ticket, device: 'Регистратура 2' });
  assert.deepEqual([r.status, r.json.error], [403, 'device_pending']); assert.equal((await pc.get(A + '/me')).status, 401);
  const list = (await S.owner.c.get(A + '/devices')).json, d = list.find((x) => x.name === 'Регистратура 2');
  assert.equal(d.status, 'pending');
  await confirm(S.owner);
  const act = (id, a) => S.owner.c.post(`${A}/devices/${id}/${a}`);
  assert.equal((await S.admin.c.post(`${A}/devices/${d.id}/approve`)).status, 403);
  assert.equal((await act(d.id, 'approve')).status, 200);
  const enter = async () => { const x = await passkey(pc, S.admin.k); return pc.post(A + '/login/finish', { ticket: x.json.ticket, device: 'Регистратура 2' }); };
  assert.equal((await enter()).status, 200); assert.equal((await pc.get(A + '/me')).status, 200);
  await act(d.id, 'end'); assert.equal((await pc.get(A + '/me')).status, 401, 'сеанс завершён');
  assert.equal((await enter()).status, 200);
  await act(d.id, 'block'); assert.equal((await pc.get(A + '/me')).status, 401);
  assert.equal((await enter()).json.error, 'device_blocked');
  await act(d.id, 'remove'); assert.equal((await enter()).json.error, 'device_pending', 'после удаления снова нужно подтверждение');
  // Ключ нового устройства от HealKap: Passkey создаётся на нём
  const k = new Authenticator(), nw = new Client(app), s = await nw.post(A + '/activate', { key: await panelKey(S.id, S.ownerId) });
  assert.equal(s.json.first, false);
  assert.equal((await nw.post(A + '/activate/finish', { ticket: s.json.ticket, response: k.create(s.json.options), device: 'Ноутбук' })).status, 200);
  assert.equal((await nw.get(A + '/me')).json.device.name, 'Ноутбук');
});

test('другая организация недоступна', async () => {
  const r = await owner.post('/api/panel/clinics', { ...ORG, name: 'Другой Центр', city: 'Гюмри', email: 'other@example.com', owner: { name: 'Чужой Владелец', phone: '+37499333333' } });
  const mid = (await owner.get('/api/panel/clinics/' + r.json.id)).json.members[0].id;
  const x = await activate(await panelKey(r.json.id, mid), 'Чужой ПК'); await confirm(x);
  assert.equal((await x.c.patch(`${A}/members/${S.adminId}`, { position: 'x' })).status, 404);
  assert.equal((await x.c.post(`${A}/members/${S.adminId}/dismiss`)).status, 404);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  assert.equal((await S.admin.c.upload(A + '/me/photo', png)).status, 200);
  assert.equal((await x.c.get(`${A}/photo/${S.adminId}`)).status, 404, 'фото сотрудников другого медцентра не отдаётся');
  assert.equal((await x.c.upload(`${A}/members/${S.adminId}/photo`, png)).status, 404);
  const dev = (await S.owner.c.get(A + '/devices')).json[0].id;
  assert.equal((await x.c.post(`${A}/devices/${dev}/block`)).status, 404);
  assert.ok((await x.c.get(A + '/audit')).json.every((e) => !/Мария|Линия/.test(JSON.stringify(e))));
  assert.equal((await owner.post(`/api/panel/clinics/${S.id}/members/${mid}/key`)).status, 404);
});

test('общий вход медцентра выключает владелец; кабинету сотрудников он не подходит', async () => {
  const { hashPassword } = await import('../src/routes/public.js');
  await db.query(`UPDATE users SET login = 'line_med', pw_hash = $2 WHERE id = $1`, [S.id, await hashPassword('Secret12')]);
  const c = new Client(app); c.ip = '10.1.0.220';
  assert.equal((await c.post('/api/app/auth/login', { login: 'line_med', password: 'Secret12' })).status, 200);
  assert.equal((await c.get('/api/app/clinic/members')).status, 403);
  assert.ok((await c.get('/api/app/me')).json.lockMinutes >= 1, 'через сколько минут снова просить пароль');
  await confirm(S.owner);
  assert.equal((await S.owner.c.put(A + '/settings', { lockMinutes: 5, sharedLogin: false })).json.sharedLogin, false);
  assert.equal((await c.get('/api/app/me')).status, 401, 'прежние общие сеансы завершены');
  assert.equal((await c.post('/api/app/auth/login', { login: 'line_med', password: 'Secret12' })).json.error, 'clinic_staff_login');
});

test('увольнение сразу закрывает доступ, история остаётся, менять её нельзя', async () => {
  await staffKey(S.adminId);
  await confirm(S.owner);
  assert.equal((await S.owner.c.post(`${A}/members/${S.adminId}/dismiss`)).status, 200);
  assert.equal((await db.query('SELECT 1 FROM clinic_photos WHERE member_id = $1', [S.adminId])).rowCount, 0, 'фото уволенного стёрто');
  assert.equal((await S.admin.c.get(A + '/me')).status, 401);
  assert.equal((await passkey(new Client(app), S.admin.k)).status, 401);
  assert.equal((await db.query('SELECT 1 FROM clinic_keys WHERE member_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [S.adminId])).rowCount, 0);
  const log = (await S.owner.c.get(A + '/audit')).json, all = (await db.query('SELECT * FROM clinic_audit WHERE clinic_id = $1', [S.id])).rows;
  assert.equal(log[0].action, 'member.dismiss');
  const acts = new Set(all.map((e) => e.action));
  for (const a of ['key.wrong', 'member.activate', 'member.create', 'member.edit', 'login', 'unlock', 'device.request', 'device.approve', 'device.block', 'role.edit', 'access.denied', 'org.security', 'healkap.key']) assert.ok(acts.has(a), a);
  assert.ok(all.some((e) => e.action === 'unlock' && e.result === 'failed') && all.some((e) => e.member_name === 'Мария Регистратор'));
  assert.ok(!/482915|482916/.test(JSON.stringify(all)), 'кодов экрана в истории нет');
  await assert.rejects(db.query('DELETE FROM clinic_audit')); await assert.rejects(db.query(`UPDATE clinic_audit SET action = 'x'`));
});

test('HealKap: сброс входа, передача прав владельца, закрытие медцентра', async () => {
  const u = '/api/panel/clinics/' + S.id;
  assert.equal((await head.post(u + '/owner', { name: 'Новый Владелец', phone: '+37499222222', reason: 'Продажа' })).status, 403, 'действующего владельца меняет только супер админ');
  assert.equal((await owner.post(u + '/owner', { name: 'Новый Владелец', phone: '+37499222222', reason: 'Продажа' })).status, 200);
  assert.equal((await S.owner.c.get(A + '/me')).status, 401, 'прежний владелец отключён');
  const m = (await owner.get(u)).json.members; assert.deepEqual(m.map((x) => [x.role, x.name]), [['owner', 'Новый Владелец']]);
  assert.equal((await head.post(`${u}/members/${m[0].id}/key`, { identity: 'document' })).json.error, 'clinic_owner_locked', 'ключ преемнику тоже выдаёт супер админ');
  const n = await activate(await panelKey(S.id, m[0].id), 'Кабинет'); assert.equal((await n.c.get(A + '/me')).status, 200);
  // Главный админ не может войти вместо владельца: ни сбросить ему вход, ни выдать ключ, в том числе после сброса супер админом.
  const locked = async (path, body) => assert.deepEqual(await head.post(u + path, body).then((r) => [r.status, r.json.error]), [403, 'clinic_owner_locked'], path);
  await locked(`/members/${m[0].id}/reset`, { reason: 'Потерян телефон' });
  await locked(`/members/${m[0].id}/key`, { identity: 'document' });
  assert.equal((await n.c.get(A + '/me')).status, 200, 'владелец остался в кабинете');
  assert.equal((await head.get(u)).json.ownerLocked, true); assert.equal((await owner.get(u)).json.ownerLocked, false);
  assert.equal((await owner.post(`${u}/members/${m[0].id}/reset`, { reason: 'Потерян телефон' })).status, 200);
  await locked(`/members/${m[0].id}/key`, { identity: 'document' }); await locked('/owner', { name: 'Другой Владелец', phone: '+37499222223', reason: 'Продажа' });
  assert.equal((await n.c.get(A + '/me')).status, 401);
  const n2 = await activate(await panelKey(S.id, m[0].id), 'Кабинет'); assert.equal(n2.f.status, 200);
  assert.equal((await owner.post(u + '/status', { status: 'suspended', reason: 'Проверка' })).status, 200);
  assert.equal((await n2.c.get(A + '/me')).status, 401);
  assert.equal((await owner.post(`${u}/members/${m[0].id}/key`)).json.error, 'clinic_closed');
  assert.equal((await owner.post(u + '/status', { status: 'active', reason: 'Проверено' })).status, 200);
  assert.equal((await passkey(new Client(app), n2.k)).status, 200);
});

test('панель и кабинет не расходятся: один статус, один адрес, один тариф, пациенты видят только подтверждённых', async () => {
  const body = { ...ORG, name: 'Новый Центр', city: 'Ереван', actualAddress: 'Абовяна 1', plan: 'pro', email: 'new@example.com', owner: { name: 'Лилит Новая', email: 'lilit@example.com' } };
  assert.equal((await head.post('/api/panel/clinics', body)).status, 403, 'тариф назначает только супер админ');
  const id = (await owner.post('/api/panel/clinics', body)).json.id, u = '/api/panel/clinics/' + id;
  let c = (await owner.get(u)).json; const mid = c.members[0].id;
  assert.deepEqual([c.status, c.plan, c.org.actualAddress], ['created', 'pro', 'Абовяна 1']);
  await owner.stepup(key1);
  assert.equal((await owner.post(`${u}/members/${mid}/key`)).json.error, 'identity_required', 'без проверки личности ключа нет');
  const pat = new Client(app); pat.ip = '10.1.0.230';
  const pid = (await owner.post('/api/panel/accounts', { role: 'patient', name: 'Пациент', email: 'pat@example.com', reason: 'Проверка' })).json.id;
  const { hashPassword } = await import('../src/routes/public.js');
  await db.query(`UPDATE users SET login = 'pat_one', pw_hash = $2 WHERE id = $1`, [pid, await hashPassword('Secret12')]);
  assert.equal((await pat.post('/api/app/auth/login', { login: 'pat_one', password: 'Secret12' })).status, 200);
  const seen = async () => (await pat.get('/api/app/directory')).json.some((x) => x.id === id);
  const x = await activate(await panelKey(id, mid), 'ПК'); assert.equal(x.f.status, 200);
  assert.equal((await owner.get(u)).json.status, 'pending', 'владелец вошёл, медцентр ждёт подтверждения');
  assert.ok((await owner.get('/api/panel/inbox')).json.items.some((i) => i.page === 'clinics' && i.sub === 'confirm'));
  assert.ok((await head.get('/api/panel/inbox')).json.items.some((i) => i.sub === 'confirm'));
  assert.equal(await seen(), false);
  await owner.stepup(key1);
  assert.equal((await owner.post(u + '/status', { status: 'active', reason: 'Проверено' })).status, 200);
  assert.equal(await seen(), true);
  const me = (await x.c.get(A + '/me')).json; assert.deepEqual([me.clinic.status, me.clinic.plan], ['active', 'pro']);
  await db.query(`UPDATE profiles SET address = 'Туманяна 5' WHERE user_id = $1`, [id]);   // медцентр сменил адрес на своей странице
  assert.equal((await owner.get(u)).json.org.actualAddress, 'Туманяна 5');
  assert.equal((await owner.put(u, { ...ORG, actualAddress: 'Комитаса 3' })).status, 200);
  assert.equal((await db.query('SELECT address FROM profiles WHERE user_id = $1', [id])).rows[0].address, 'Комитаса 3');
  assert.equal((await owner.post(`/api/panel/accounts/${id}/block`, { reason: 'Проверка' })).json.error, 'clinic_status_page');
  assert.equal((await owner.get('/api/panel/accounts?kind=clinic')).json.find((r) => r.id === id).clinic_status, 'active');
});

test('медцентр с платформы подключается к кабинету; удаление аккаунта стирает доступ', async () => {
  const id = (await owner.post('/api/panel/accounts', { role: 'clinic', name: 'Старый Центр', email: 'old@example.com', reason: 'Проверка' })).json.id;
  const u = '/api/panel/clinics/' + id;
  assert.equal((await owner.get(u)).json.connected, false);
  assert.equal((await owner.post(u + '/owner', { name: 'Пётр Старый', email: 'petr@example.com', reason: 'Первый' })).status, 404, 'сначала данные организации');
  assert.equal((await owner.put(u, ORG)).status, 200);
  assert.equal((await owner.get(u)).json.status, 'active');
  assert.equal((await head.post(u + '/owner', { name: 'Пётр Старый', email: 'petr@example.com', reason: 'Первый владелец' })).status, 200);
  const mid = (await owner.get(u)).json.members[0].id, x = await activate(await panelKey(id, mid), 'ПК'); assert.equal(x.f.status, 200);
  await owner.stepup(key1);
  assert.equal((await owner.post(`/api/panel/accounts/${id}/purge`, { reason: 'Просьба', confirm: true })).status, 200);
  assert.equal((await x.c.get(A + '/me')).status, 401);
  assert.equal((await db.query('SELECT 1 FROM clinic_members WHERE clinic_id = $1', [id])).rowCount, 0);
});
