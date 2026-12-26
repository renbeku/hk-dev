// Кабинет медцентра: вход по коду из приложения аутентификатора вместо Passkey.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
import { hotp, stepNow } from '../src/totp.js';

let app, db, hk, clinic, ownerId;
const O = {}, W = {};   // владелец и сотрудник: клиент, номер, секрет приложения
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); };
const last = async (action) => (await db.query('SELECT * FROM clinic_audit WHERE action = $1 ORDER BY id DESC LIMIT 1', [action])).rows[0];
const raw = (secret) => secret.replace(/ /g, '');
/** Код текущей минуты, как будто прежний вводили давно. */
const code = async (p) => { await db.query('UPDATE clinic_codes SET last_step = $2 WHERE member_id = $1', [p.id, stepNow() - 5]); return hotp(raw(p.secret), stepNow()); };
const wrong = (p) => { const ok = [-2, -1, 0, 1, 2].map((n) => hotp(raw(p.secret), stepNow() + n)); return ['111111', '222222', '333333', '444444', '555555', '666666'].find((c) => !ok.includes(c)); };
const sure = async (p) => good(await p.c.post(A + '/unlock', { code: await code(p) }));
const form = { device: 'Регистратура', terms: true, phone: '+37477123456' };
/** Подключение по ключу с приложением. */
async function join(key, c = new Client(app)) {
  const a = good(await c.post(A + '/activate', { key })), n = good(await c.post(A + '/activate/code', { ticket: a.ticket }));
  good(await c.post(A + '/activate/finish', { ticket: a.ticket, code: hotp(raw(n.secret), stepNow()), ...form }));
  return { c, secret: n.secret, id: good(await c.get(A + '/me')).member.id };
}
const newKey = async (id) => { await sure(O); return good(await O.c.post(`${A}/members/${id}/key`)).code; };

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  clinic = good(await hk.post('/api/panel/clinics', { legalName: 'Альфа', name: 'Альфа', city: 'Ереван', email: 'a@clinic.am', timezone: T, currency: 'AMD', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  ownerId = good(await hk.get('/api/panel/clinics/' + clinic)).members[0].id;
});
after(async () => { await app.close(); await db.end(); });
const hkKey = async () => good(await hk.post(`/api/panel/clinics/${clinic}/members/${ownerId}/key`, { identity: 'document' })).code;

test('первое подключение: способ включается только после верного кода, секрет в базе зашифрован', async () => {
  const c = new Client(app), a = good(await c.post(A + '/activate', { key: await hkKey() })); assert.equal(a.code, false);
  bad(await c.post(A + '/activate/finish', { ticket: a.ticket, ...form }), 400, 'passkey_failed'); bad(await c.post(A + '/activate/finish', { ticket: a.ticket, code: '123456', ...form }), 400, 'bad_code');
  const n = good(await c.post(A + '/activate/code', { ticket: a.ticket })); assert.match(n.qr, /^data:image\/svg/); assert.equal(raw(n.secret).length, 32);
  bad(await c.post(A + '/activate/finish', { ticket: a.ticket, code: wrong(n), ...form }), 400, 'bad_code'); bad(await c.get(A + '/me'), 401);
  good(await c.post(A + '/activate/finish', { ticket: a.ticket, code: hotp(raw(n.secret), stepNow()), ...form }));
  const me = good(await c.get(A + '/me')); assert.deepEqual([me.ways, me.clinic.status], [{ passkey: false, code: true }, 'pending']); assert.deepEqual((await last('member.activate')).after, { way: 'code' });
  const row = (await db.query('SELECT * FROM clinic_codes')).rows; assert.equal(row.length, 1); assert.ok(!JSON.stringify(row).includes(raw(n.secret)));
  assert.equal((await db.query('SELECT 1 FROM clinic_tickets')).rowCount, 0); bad(await c.post(A + '/activate/code', { ticket: a.ticket }), 401, 'ticket_expired');
  Object.assign(O, { c, secret: n.secret, id: ownerId });
});

test('старой программе приходит одна подсказка обновиться, новой и браузеру нет', async () => {
  const n = async () => (await db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'program_old'", [clinic])).rowCount;
  const as = async (ua) => { O.c.ua = ua; good(await O.c.get(A + '/me')); delete O.c.ua; return n(); }, WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
  assert.equal(await as(WIN + ' Chrome/140'), 0); assert.equal(await as(WIN + ' HealKapDesktop/1.0.21 SelfUpdate'), 0);
  O.c.ua = WIN + ' HealKapDesktop/1.0.20'; await Promise.all(Array.from({ length: 8 }, () => O.c.get(A + '/me'))); delete O.c.ua; assert.equal(await n(), 1, 'открыли сразу на нескольких компьютерах');
  assert.equal(await as(WIN + ' HealKapDesktop/1.32.0'), 1); assert.equal(await as(WIN + ' HealKapDesktop/1.0.20'), 1);
});

test('важное действие требует свежий код, использованный второй раз не проходит', async () => {
  const add = () => O.c.post(A + '/members', { name: 'Регистратор', post: 'reception' });
  bad(await add(), 403, 'stepup_required');
  const x = await code(O); good(await O.c.post(A + '/unlock', { code: x })); bad(await O.c.post(A + '/unlock', { code: x }), 409, 'code_used');
  const id = good(await add()).id; Object.assign(W, await join(await newKey(id))); assert.equal(W.id, id);
  good(await O.c.post(A + '/lock')); bad(await O.c.get(A + '/me'), 423); assert.deepEqual(good(await O.c.get(A + '/state')).ways, { passkey: false, code: true });
  await sure(O); good(await O.c.get(A + '/me'));
  await db.query('UPDATE sessions SET stepup_until = now() - interval \'1 second\' WHERE kind = \'clinic\''); bad(await add(), 403, 'stepup_required'); bad(await W.c.put(A + '/pin', { pin: '482915' }), 403, 'stepup_required');
});

test('вход по коду только на подключённом компьютере и только своим кодом', async () => {
  good(await W.c.post(A + '/logout')); assert.deepEqual(good(await W.c.post(A + '/code/people')), [{ id: W.id, name: 'Регистратор' }]);
  const far = new Client(app); assert.deepEqual(good(await far.post(A + '/code/people')), []); bad(await far.post(A + '/code/login', { member: W.id, code: await code(W) }), 401, 'code_no_device');
  bad(await W.c.post(A + '/code/login', { member: O.id, code: await code(O) }), 401, 'code_no_device'); bad(await W.c.post(A + '/code/login', { member: W.id, code: await code(O) }), 400, 'bad_code');
  const x = await code(W); good(await W.c.post(A + '/code/login', { member: W.id, code: x })); good(await W.c.get(A + '/me')); assert.equal((await last('login')).device_name, 'Регистратура');
  bad(await W.c.post(A + '/code/login', { member: W.id, code: x }), 409, 'code_used');
  assert.equal((await db.query('SELECT failures FROM clinic_codes WHERE member_id = $1', [W.id])).rows[0].failures, 0);
});

test('пять неверных кодов закрывают вход, дальше пауза растёт, медцентр получает уведомление', async () => {
  const until = async () => (await db.query('SELECT round(extract(epoch FROM locked_until - now()) / 60)::int m FROM clinic_codes WHERE member_id = $1', [W.id])).rows[0].m;
  const miss = () => W.c.post(A + '/code/login', { member: W.id, code: wrong(W) });
  for (let i = 0; i < 4; i++) bad(await miss(), 400, 'bad_code');
  bad(await miss(), 429, 'code_locked'); assert.equal(await until(), 15); bad(await W.c.post(A + '/code/login', { member: W.id, code: await code(W) }), 429, 'code_locked'); bad(await W.c.post(A + '/unlock', { code: await code(W) }), 429, 'code_locked');
  assert.equal((await last('code.locked')).member_id, W.id); assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND title = 'Вход по коду закрыт на время'`, [clinic])).rows[0].n, 1);
  const wait = () => db.query('UPDATE clinic_codes SET locked_until = now() - interval \'1 second\'');
  await wait(); const all = await Promise.all(Array.from({ length: 8 }, miss)); assert.equal(all.filter((r) => r.json.error === 'bad_code').length, 4, 'одновременные попытки считаются по одной'); assert.equal(await until(), 60);
  await wait(); await db.query('UPDATE clinic_codes SET failures = 14 WHERE member_id = $1', [W.id]); bad(await miss(), 429); assert.equal(await until(), 1440);
  await wait(); good(await W.c.post(A + '/code/login', { member: W.id, code: await code(W) })); assert.equal((await db.query('SELECT failures FROM clinic_codes WHERE member_id = $1', [W.id])).rows[0].failures, 0);
});

test('второй компьютер: ключ и код из того же приложения, либо приложение настраивается заново', async () => {
  const c = new Client(app), a = good(await c.post(A + '/activate', { key: await newKey(W.id) })); assert.deepEqual([a.first, a.code], [false, true]);
  bad(await c.post(A + '/activate/finish', { ticket: a.ticket, code: wrong(W), device: 'Второй' }), 400, 'bad_code'); good(await c.post(A + '/activate/finish', { ticket: a.ticket, code: await code(W), device: 'Второй' })); good(await c.get(A + '/me'));
  const old = W.secret, r = await join(await newKey(W.id)); W.secret = r.secret; W.far = r.c; assert.notEqual(r.secret, old);
  bad(await W.c.post(A + '/code/login', { member: W.id, code: hotp(raw(old), stepNow()) }), 400, 'bad_code'); good(await W.c.post(A + '/code/login', { member: W.id, code: await code(W) }));
});

test('Passkey добавляют позже, код отключают только при нём', async () => {
  const k = new Authenticator(); bad(await W.c.post(A + '/passkey/options'), 403, 'stepup_required'); await sure(W); bad(await W.c.post(A + '/code/off'), 409, 'passkey_first');
  const o = good(await W.c.post(A + '/passkey/options')); assert.deepEqual(good(await W.c.post(A + '/passkey', { challengeId: o.challengeId, response: k.create(o.options) })), { passkey: true, code: true });
  bad(await W.c.post(A + '/passkey', { challengeId: o.challengeId, response: k.create(o.options) }), 400, 'challenge_expired');
  good(await W.c.post(A + '/code/login', { member: W.id, code: await code(W) })); await sure(W); assert.deepEqual(good(await W.c.post(A + '/code/off')), { passkey: true, code: false });
  assert.deepEqual(good(await W.c.post(A + '/code/people')), []); bad(await W.c.post(A + '/unlock', { code: hotp(raw(W.secret), stepNow()) }), 400, 'bad_code');
  const l = good(await W.c.post(A + '/login/options')), t = good(await W.c.post(A + '/login', { challengeId: l.challengeId, response: k.get(l.options) })); assert.equal(t.needDevice, false); good(await W.c.post(A + '/login/finish', { ticket: t.ticket }));
});

test('приостановка, блокировка компьютера, сброс и увольнение закрывают вход по коду', async () => {
  Object.assign(W, await join(await newKey(W.id))); const list = async () => good(await W.c.post(A + '/code/people')).length; assert.equal(await list(), 1);
  const act = async (u, b) => { await sure(O); good(await O.c.post(A + u, b)); };
  await act(`/members/${W.id}/suspend`); assert.equal(await list(), 0); bad(await W.c.post(A + '/code/login', { member: W.id, code: await code(W) }), 401, 'code_no_device'); await act(`/members/${W.id}/restore`); assert.equal(await list(), 1);
  const d = good(await O.c.get(A + '/devices')).find((x) => x.memberId === W.id && x.name === 'Регистратура' && x.status !== 'blocked');
  await db.query(`UPDATE clinic_devices SET status = 'blocked' WHERE member_id = $1`, [W.id]); assert.equal(await list(), 0); await db.query(`UPDATE clinic_devices SET status = 'active' WHERE member_id = $1`, [W.id]); assert.ok(d);
  await act(`/members/${W.id}/reset`, { reason: 'Потерял телефон' }); assert.equal(await list(), 0); assert.equal((await db.query('SELECT 1 FROM clinic_codes WHERE member_id = $1', [W.id])).rowCount, 0); bad(await W.c.get(A + '/me'), 401);
  const n = await join(await newKey(W.id)); W.secret = n.secret; await act(`/members/${W.id}/dismiss`); assert.equal((await db.query('SELECT 1 FROM clinic_codes WHERE member_id = $1', [W.id])).rowCount, 0); bad(await n.c.get(A + '/me'), 401);
  good(await hk.post(`/api/panel/clinics/${clinic}/members/${O.id}/reset`, { reason: 'Владелец потерял телефон' })); bad(await O.c.get(A + '/me'), 401); assert.equal((await db.query('SELECT 1 FROM clinic_codes')).rowCount, 0);
  Object.assign(O, await join(await hkKey())); await sure(O);
});
