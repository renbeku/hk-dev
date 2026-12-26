// Часы работы у каждого филиала свои: копия при обновлении и у нового филиала, выходной в одном или нескольких, права, пояса, общий вход.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup, cli, tokenFrom, Authenticator, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { readFileSync } from 'node:fs';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, P, P2, D, clinic, d1, d2, main, north, r1, r2, pid; const C = {}, ID = {};
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', RULES = { slot: 30, notice: 2, horizon: 60, maxPerDay: 0 };
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7)), at = (hm, day = mon) => momentOf(day, toMin(hm), T).toISOString();
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
async function enter(key) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device: 'ПК', terms: true, phone: '+37477123456' })); c.k = k; return c;
}
async function add(name, body) { await unlock(C.owner); ID[name] = good(await C.owner.post(A + '/members', { name, ...body })).id; C[name] = await enter(good(await C.owner.post(`${A}/members/${ID[name]}/key`)).code); }
const w = (from, to, roomId = r1) => [{ from, to, roomId }], week = (list, days = [1, 2, 3, 4, 5]) => Object.fromEntries(days.map((d) => [d, list]));
const save = (c, d, wk, x = {}) => c.put(`${A}/doctors/${d}/hours`, { branchId: main, week: wk, rules: RULES, ...x });
const day = (c, d, on, ranges, branchId = main) => c.put(`${A}/doctors/${d}/days/${on}`, { branchId, ranges });
const view = async (d, on = mon, branch = main, c = C.owner) => good(await c.get(`${A}/doctors/${d}/hours?branch=${branch}&from=${on}&days=1`)).days[0];
const times = (x) => x.ranges.map((r) => `${r.from} ${r.to}`);
const free = async (q = '', c = P) => good(await c.get(`/api/app/doctors/${d1}/slots?clinic=${clinic}${q}`));
const book = (hm, on = mon, c = P) => c.post('/api/app/appointments', { doctorId: d1, clinicId: clinic, at: at(hm, on) });
const appt = async (id) => good(await C.owner.get(`${A}/appts/${id}`));
const status = async (id, s, c = C.owner) => c.post(`${A}/appts/${id}/status`, { v: (await appt(id)).v, status: s, ...(s === 'cancelled' ? { reason: 'Врач занят' } : {}) });
const told = async (id, kind) => (await db.query('SELECT title FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at', [id, kind])).rows.map((x) => x.title);

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  clinic = good(await hk.post('/api/panel/clinics', { legalName: 'Альфа', name: 'Альфа', city: 'Ереван', email: 'a@clinic.am', timezone: T, currency: 'AMD', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  ID.owner = good(await hk.get('/api/panel/clinics/' + clinic)).members[0].id;
  C.owner = await enter(good(await hk.post(`/api/panel/clinics/${clinic}/members/${ID.owner}/key`, { identity: 'document' })).code);
  await db.query("UPDATE clinics SET status = 'active' WHERE user_id = $1", [clinic]); await db.query("UPDATE users SET status = 'active' WHERE id = $1", [clinic]);
  const person = async (name, phone, role) => { const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone, code: '123456', ...(role ? { role } : {}) })); const id = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id; await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]); return [c, id]; };
  [D, d1] = await person('Анна Соколова', '+37499700021', 'doctor'); [, d2] = await person('Борис Орлов', '+37499700022', 'doctor'); [P, pid] = await person('Арам', '+37499700023'); [P2] = await person('Лилит', '+37499700024');
  for (const d of [d1, d2]) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d]);
  await db.query("UPDATE profiles SET nick = 'anna' WHERE user_id = $1", [d1]);
  main = good(await C.owner.get(A + '/branches'))[0].id; await unlock(C.owner); north = good(await C.owner.post(A + '/branches', { name: 'Север', tz: T })).id;
  r1 = good(await C.owner.post(`${A}/branches/${main}/rooms`, { name: '1' })).id; r2 = good(await C.owner.post(`${A}/branches/${main}/rooms`, { name: '2' })).id;
  const heart = good(await C.owner.post(A + '/departments', { name: 'Кардиология', doctorIds: [d1] })).id;
  await add('manager', { post: 'manager', branchIds: [main] }); await add('managerN', { post: 'manager', branchIds: [north] }); await add('chief', { post: 'chief', branchIds: [main] });
  await add('head', { post: 'head', departmentIds: [heart] }); await add('admin', { post: 'admin', branchIds: [main] }); await add('reception', { post: 'reception', branchIds: [main] });
});
after(async () => { await app.close(); await db.end(); });


const H = A + '/branch-hours', WD = [0, 1, 2, 3, 4, 5, 6], NINE = [['09:00', '18:00']];
const all = (list, days = WD) => Object.fromEntries(WD.map((d) => [d, days.includes(d) ? list : []]));
const hours = async (c = C.owner, q = '') => Object.fromEntries(good(await c.get(H + q)).map((b) => [b.id, b]));
const put = (c, id, wk, breaks = []) => c.put(`${H}/${id}`, { week: wk, breaks });
const special = (c, on, branchIds, x) => c.put(`${A}/branch-days/${on}`, { branchIds, ...x });
const OLD = '/clinic/api/app/schedule';   // этим адресом пользуются общий вход и программы прежних версий

test('обновление копирует прежние часы и особые дни во все филиалы', async () => {
  const own = new pg.Pool({ connectionString: ENV.HK_MIGRATE_DATABASE_URL }), c = await own.connect(), sql = readFileSync(new URL('../migrations/106_branch_hours.sql', import.meta.url), 'utf8');
  try {
    for (const saved of [false, true]) {
      await c.query('BEGIN'); await c.query('DROP TABLE clinic_branch_hours, clinic_branch_days');
      if (saved) { await c.query('INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2)', [clinic, JSON.stringify({ slot: 30, week: all([['10:00', '15:00']]), breaks: [], horizon: 30, notice: 2, maxPerDay: 0 })]); await c.query('INSERT INTO doctor_schedule_days(user_id, day, off) VALUES($1,$2,true)', [clinic, mon]); }
      await c.query(sql);
      const rows = (await c.query('SELECT branch_id, week, breaks FROM clinic_branch_hours WHERE clinic_id = $1', [clinic])).rows, days = (await c.query('SELECT branch_id, off FROM clinic_branch_days WHERE clinic_id = $1', [clinic])).rows;
      assert.deepEqual(rows, [{ branch_id: north, week: saved ? all([['10:00', '15:00']]) : all(NINE, [1, 2, 3, 4, 5]), breaks: saved ? [] : [['13:00', '14:00']] }], 'без сохранённого графика действовали обычные часы');
      assert.deepEqual(days, saved ? [{ branch_id: north, off: true }] : []);
      await c.query('ROLLBACK');
    }
  } finally { await c.query('ROLLBACK'); c.release(); await own.end(); }
});

test('у филиалов разные часы, врач принимает внутри часов своего филиала', async () => {
  good(await put(C.owner, main, all(NINE))); good(await put(C.owner, north, all([['12:00', '20:00']])));
  const h = await hours(); assert.deepEqual([h[main].week[1], h[north].week[1]], [NINE, [['12:00', '20:00']]]);
  const N = (from, to) => [{ from, to }], both = (wk) => C.owner.put(`${A}/doctors/${d2}/hours`, { branchId: north, week: week(wk), rules: RULES });
  bad(await both(N('10:00', '14:00')), 409, 'outside_hours'); good(await both(N('18:00', '20:00'))); bad(await save(C.owner, d1, week(w('10:00', '19:00'))), 409, 'outside_hours'); good(await save(C.owner, d1, week(w('10:00', '18:00'))));
  // Сузили один филиал: врачи другого не меняются.
  const r = good(await put(C.owner, main, all([['10:00', '12:00']]))); assert.deepEqual(r.outside, { shifts: 0, appts: 0 });
  assert.deepEqual([times(await view(d1)), times(await view(d2, mon, north))], [['10:00 12:00'], ['18:00 20:00']]);
  assert.ok(!good(await C.owner.get(`${A}/shifts?from=${mon}&days=1`)).shifts.some((s) => s.outside), 'смена сверяется с часами своего филиала');
  bad(await put(C.owner, main, { 1: [['12:00', '10:00']] }), 400, 'bad_schedule'); good(await put(C.owner, main, all(NINE)));
});

test('выходной и особые часы: в одном филиале или сразу в нескольких, запись пациентов это учитывает', async () => {
  const slots = async (d, on = mon) => (good(await P.get(`/api/app/doctors/${d}/slots?clinic=${clinic}&from=${on}&days=1`)).days.find((x) => x.day === on)?.slots.length || 0);
  assert.ok(await slots(d1) && await slots(d2));
  good(await special(C.owner, mon, [main], { off: true })); assert.equal(await slots(d1), 0); assert.ok(await slots(d2), 'другой филиал работает');
  assert.deepEqual((await hours())[north].special, []); assert.deepEqual((await hours())[main].special, [{ day: mon, off: true, ranges: [] }]);
  good(await special(C.owner, mon, [main, north], { off: true })); assert.deepEqual([await slots(d1), await slots(d2)], [0, 0]);
  good(await special(C.owner, mon, [main, north], { usual: true })); assert.ok(await slots(d1) && await slots(d2)); assert.deepEqual((await hours())[main].special, []);
  good(await special(C.owner, mon, [north], { ranges: [['12:00', '19:00']] })); assert.deepEqual(times(await view(d2, mon, north)), ['18:00 19:00']);
  assert.deepEqual((await hours(C.owner, `?branch=${north}&from=${mon}&days=1`)), { [north]: { ...(await hours())[north], special: [{ day: mon, off: false, ranges: [['12:00', '19:00']] }] } }); good(await special(C.owner, mon, [north], { usual: true }));
  bad(await special(C.owner, mon, [north], {}), 400, 'bad_schedule'); bad(await special(C.owner, addDays(today, -2), [north], { off: true }), 400, 'bad_day');
  const log = good(await C.owner.get(A + '/audit')).filter((e) => e.action === 'schedule.day'); assert.ok(log.some((e) => e.target.startsWith('Север') && e.after.time === ''));
});

test('часы основного филиала одни и те же в кабинете и у общего входа', async () => {
  const rules = { slot: 20, week: all([['08:00', '17:00']]), breaks: [['12:00', '13:00']], horizon: 45, notice: 3, maxPerDay: 7 }, before = (await hours())[north].week;
  good(await C.owner.put(OLD + '/rules', { rules })); const a = (await hours())[main]; assert.deepEqual([a.week, a.breaks], [rules.week, rules.breaks]); assert.deepEqual((await hours())[north].week, before, 'другие филиалы не меняются');
  good(await put(C.owner, main, all(NINE), [['13:00', '14:00']])); good(await special(C.owner, mon, [main], { off: true }));
  const s = good(await C.owner.get(OLD)); assert.deepEqual(s.rules, { ...rules, week: all(NINE), breaks: [['13:00', '14:00']] }, 'остальные правила не потерялись'); assert.deepEqual(s.special, [{ day: mon, off: true, ranges: null }]);
  good(await C.owner.post(`${OLD}/days/${mon}/reset`)); assert.deepEqual((await hours())[main].special, []);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM clinic_branch_hours WHERE branch_id = $1', [main])).rows[0].n, 0, 'второй копии нет');
});

test('права: управляющий и главврач в своём филиале, заведующий и администратор нет', async () => {
  for (const n of ['manager', 'chief']) { good(await put(C[n], main, all(NINE))); bad(await put(C[n], north, all(NINE)), 404, 'branch_not_found'); bad(await special(C[n], mon, [main, north], { off: true }), 404, 'branch_not_found'); }
  assert.deepEqual((await hours())[main].special, [], 'отказ ничего не меняет'); assert.deepEqual(Object.keys(await hours(C.managerN)), [north]); bad(await C.managerN.get(`${H}?branch=${main}`), 404, 'branch_not_found');
  for (const n of ['head', 'admin', 'reception']) { bad(await put(C[n], main, all(NINE)), 403, 'missing_permission'); bad(await special(C[n], mon, [main], { off: true }), 403, 'missing_permission'); assert.deepEqual(Object.keys(await hours(C[n])), [main]); }
});

test('новый филиал получает часы основного, день считается по его поясу', async () => {
  const Z = 'Pacific/Kiritimati', there = localDay(new Date(), Z);   // там раньше всех наступает новый день
  good(await special(C.owner, mon, [main], { off: true })); await unlock(C.owner);
  const far = good(await C.owner.post(A + '/branches', { name: 'Восток', tz: Z })).id, h = await hours(); assert.deepEqual([h[far].week, h[far].breaks, h[far].special, h[far].today], [h[main].week, h[main].breaks, h[main].special, there]);
  bad(await special(C.owner, addDays(there, -1), [far], { off: true }), 400, 'bad_day');
  good(await special(C.owner, mon, [main], { usual: true })); assert.equal((await hours())[far].special.length, 1, 'дальше часы у каждого свои');
  good(await C.owner.put(`${A}/doctors/${d2}/days/${addDays(mon, 1)}`, { branchId: far, ranges: [{ from: '09:00', to: '10:00' }] }));
  const s = good(await C.owner.get(`${A}/shifts?from=${addDays(mon, 1)}&days=1`)).shifts.find((x) => x.branchId === far); assert.equal(s.at, momentOf(addDays(mon, 1), 540, Z).toISOString()); assert.ok(!s.outside);
});
