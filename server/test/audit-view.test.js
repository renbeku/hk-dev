// Журнал понятными словами: кто, с кем, почему; стёртые аккаунты без имён; ни одного кода без перевода.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { REASONS, reasonOf, whoOf, targetOf, routeOf, diffOf, codesFor } from '../../admin/audit-view.js';

let app, db;
const S = {}, ROLE = { doctor: 'Врач', patient: 'Пациент', clinic: 'Медцентр', admin: 'Администратор', superadmin: 'Владелец' };
const HELP = { ROLE, PERMS: { moderate: 'Модерация' }, fmt: String, money: String, fmtBytes: String, loc: 'ru-RU' };
const src = (dir) => readdirSync(new URL(dir, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? src(`${dir}${e.name}/`) : e.name.endsWith('.js') ? [readFileSync(new URL(dir + e.name, import.meta.url), 'utf8')] : []));
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  S.k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, S.k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(S.k1); await S.owner.stepup(S.k1);
  const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Аня Админ', permissions: ['moderate'] });
  S.admin = new Client(app); S.ak = new Authenticator();
  await S.admin.enroll(tokenFrom(inv.json.inviteLink), S.ak); await S.admin.enroll(tokenFrom(inv.json.inviteLink), new Authenticator()).catch(() => {});
  await S.admin.login(S.ak);
});
after(async () => { await app.close(); await db.end(); });
const last = async (q = '') => (await S.owner.get('/api/panel/audit?limit=1' + q)).json[0];

test('неизвестный логин: кто неизвестен, введённое нигде не сохраняется', async () => {
  const typed = 'MoyParol2026';
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: typed, password: 'x1234567' })).status, 401);
  const r = await last();
  assert.deepEqual(whoOf(r, ROLE), { title: 'Неизвестный', sub: 'логин не найден' });
  assert.equal(reasonOf(r).text, 'Такого логина нет'); assert.ok(r.ip);
  assert.ok(!JSON.stringify(r).toLowerCase().includes(typed.toLowerCase()), 'логин мог быть паролем');
  assert.equal((await last('&who=unknown')).id, r.id);
  assert.notEqual((await last('&who=system'))?.id, r.id, 'неизвестный не считается системой');
});

test('отказ админу: видно, кто, какой раздел и почему, и на главной то же самое', async () => {
  assert.equal((await S.admin.get('/api/panel/staff/ledger')).status >= 400, true);
  assert.equal((await S.admin.get('/api/panel/accounts')).status, 403);
  const r = await last('&group=errors');
  assert.deepEqual(whoOf(r, ROLE), { name: 'Аня Админ', title: '', sub: 'Администратор' });
  assert.deepEqual(targetOf(r, ROLE).items, [{ title: 'Аккаунты', sub: '' }]);
  assert.equal(reasonOf(r).text, 'Нет права на этот раздел');
  const home = (await S.owner.get('/api/panel/dashboard')).json.recent.find((x) => x.id === r.id);
  const sec = (await S.owner.get('/api/panel/security/events?kind=denied&limit=1')).json[0];
  const em = (await S.owner.get('/api/panel/emergency/log')).json.find((x) => x.id === r.id);
  for (const x of [home, sec, em]) assert.deepEqual([x.id, whoOf(x, ROLE), targetOf(x, ROLE), reasonOf(x)], [r.id, whoOf(r, ROLE), targetOf(r, ROLE), reasonOf(r)]);
  assert.equal(sec.kind, 'denied');
  assert.equal((await S.admin.get('/api/panel/dashboard')).json.recent, undefined, 'права админа не расширены');
});

test('стёртый аккаунт: имени нет ни в строке, ни в «было и стало», ни в выгрузке; есть роль, кто и почему', async () => {
  await S.owner.stepup(S.k1);
  const mk = async (name, email) => (await S.owner.post('/api/panel/accounts', { role: 'patient', name, email, reason: 'Просьба' })).json.id;
  const id = await mk('Лусине Тайная', 'l@example.com'), id2 = await mk('Арам Скрытый', 'a@example.com');
  const alive = (await S.owner.get('/api/panel/audit?q=' + id)).json[0];
  assert.equal(targetOf(alive, ROLE).items[0].name, 'Лусине Тайная');
  assert.deepEqual(diffOf(alive, HELP).map((d) => d.label[0]).sort(), ['Имя', 'Роль']);
  assert.equal((await S.owner.post(`/api/panel/accounts/${id}/delete`, { confirm: true, reason: 'Попросил сам' })).status, 200);
  await S.owner.stepup(S.k1);
  assert.equal((await S.owner.post(`/api/panel/accounts/${id}/purge`, { confirm: true, reason: 'Срочно стереть' })).status, 200);
  assert.equal((await S.owner.post(`/api/panel/accounts/${id2}/delete`, { confirm: true, reason: 'Дубль' })).status, 200);
  await db.query(`UPDATE users SET purge_at = now() - interval '1 day' WHERE id = $1`, [id2]);
  const { purgeExpired } = await import('../src/purge.js'); assert.equal(await purgeExpired(app), 1);
  const rows = (await S.owner.get('/api/panel/audit?limit=200')).json;
  assert.ok(!/Тайная|Скрытый/.test(JSON.stringify(rows)));
  for (const u of ['/api/panel/audit/export', '/api/panel/audit/export?format=json']) assert.ok(!/Тайная|Скрытый/.test((await S.owner.get(u)).raw.toString()));
  const a = targetOf(rows.find((r) => r.action === 'account.purge'), ROLE).items[0];
  assert.deepEqual([a.title, a.sub, a.erased.by, a.erased.reason], ['Стёртый аккаунт', ['Пациент'], 'GARANT', 'Срочно стереть']);
  const b = targetOf(rows.find((r) => r.action === 'account.purge_auto'), ROLE).items[0];
  assert.deepEqual([b.sub, b.erased.by, b.erased.reason, b.erased.auto], [['Пациент'], 'GARANT', 'Дубль', true]);
  assert.equal((await S.owner.get('/api/panel/audit/verify')).json.intact, true);
});

test('поиск по словам с экрана находит записи по коду', async () => {
  const codes = codesFor('такого логина', { 'app.login': 'Вход в приложение' });
  assert.deepEqual(codes, ['unknown_login']);
  const r = (await S.owner.get('/api/panel/audit?q=' + encodeURIComponent('такого логина') + '&codes=' + codes)).json;
  assert.ok(r.length && r.every((x) => x.reason === 'unknown_login'));
  assert.equal((await S.owner.get("/api/panel/audit?codes=a'b")).status, 400);
});

test('у каждой причины отказа и ошибки в коде сервера есть понятный текст', () => {
  const code = src('../src/').join('\n'), found = new Set();
  for (const m of code.matchAll(/reason: '([^']+)', result: '(?:failed|denied)'/g)) found.add(m[1]);
  for (const m of code.matchAll(/(?:return deny|return fail|await refuse)\('([^']+)'/g)) found.add(m[1]);
  for (const m of code.matchAll(/HttpError\(400, '(captcha_[a-z]+)'/g)) found.add(m[1]);
  for (const m of code.matchAll(/\[\d+, '(console_[a-z_]+)'\]/g)) found.add(m[1]);
  assert.ok(found.size >= 15, String(found.size));
  assert.deepEqual([...found].filter((x) => !REASONS[x]), []);
  assert.equal(reasonOf({ result: 'failed', reason: 'something_new' }).text, 'Причина не указана', 'незнакомый код на экран не попадает');
  assert.equal(reasonOf({ result: 'ok', reason: 'hk_message' }), null);
});

test('у каждого адреса панели есть название раздела, и в русских текстах нет тире и дефисов', () => {
  const lost = new Set();
  for (const f of src('../src/')) for (const m of f.matchAll(/app\.(?:get|post|put|patch|delete|all)\('(\/panel\/[^']+)'/g)) if (['Панель', 'Служебный запрос'].includes(routeOf('GET /api' + m[1]).section)) lost.add(m[1]);
  assert.deepEqual([...lost], []);
  assert.deepEqual(routeOf('POST /api/panel/staff/ledger'), { section: 'Зарплаты', change: true });
  assert.equal(routeOf('GET /garant/api/panel/accounts').section, 'Аккаунты');
  const file = readFileSync(new URL('../../admin/audit-view.js', import.meta.url), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  for (const m of file.matchAll(/'([^'\n]*[А-Яа-яё][^'\n]*)'/g)) assert.ok(!/[–—]|[а-яё]-[а-яё]/i.test(m[1]), m[1]);
});
