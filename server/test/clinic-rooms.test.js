// Раздел «Кабинеты»: занятость по дням, закрытие кабинета на время, кто его закрывает и что при этом видит пациент.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { HORIZON, hoursTick } from '../src/clinic-hours.js';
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

const R = A + '/rooms', rooms = async (c, on = mon, branch) => good(await c.get(`${R}?day=${on}${branch ? '&branch=' + branch : ''}`)).rooms;
const shut = (c, room, from, to, x = {}) => c.post(`${R}/${room}/blocks`, { day: mon, from, till: mon, to, reason: 'Уборка', ...x });
const slots = async (doctor = d1) => good(await P.get(`/api/app/doctors/${doctor}/slots?clinic=${clinic}&from=${mon}&days=1`)).days[0]?.slots.map((x) => x.t) || [];

test('кабинет закрывают на время, на это время в него не записать', async () => {
  good(await save(C.owner, d1, week(w('10:00', '12:00')))); assert.deepEqual(await slots(), ['10:00', '10:30', '11:00', '11:30']);
  bad(await shut(C.owner, r1, '11:00', '10:00'), 400, 'bad_room_time'); bad(await shut(C.owner, r1, '10:00', '11:00', { reason: ' ' }), 400, 'reason_required');
  bad(await shut(C.owner, r1, '10:00', '11:00', { day: '2026-02-31' }), 400, 'bad_day'); bad(await shut(C.owner, r1, '10:00', '11:00', { day: addDays(today, -3), till: addDays(today, -3) }), 400, 'bad_room_time');
  const id = good(await shut(C.reception, r1, '10:00', '11:00')).id; bad(await shut(C.owner, r1, '10:30', '12:00'), 409, 'room_closed');
  const [a, b] = await rooms(C.owner, mon, main); assert.deepEqual([a.name, b.name], ['1', '2']); assert.deepEqual(a.shifts, [{ from: 600, to: 720, doctor: 'Dr Соколова Анна' }]);
  assert.deepEqual(a.blocks.map((x) => [x.id, x.from, x.to, x.reason, x.who]), [[id, 600, 660, 'Уборка', 'reception']]); assert.deepEqual([b.blocks, b.shifts], [[], []]);
  assert.ok(!(await db.query('SELECT reason_enc::text AS s FROM clinic_room_blocks')).rows[0].s.includes('Уборка'), 'причина хранится зашифрованной');
  // Второй кабинет свободен: пациент записывается. Закрыт и он: времени нет.
  assert.deepEqual(await slots(), ['10:00', '10:30', '11:00', '11:30']); const id2 = good(await shut(C.owner, r2, '00:00', '24:00')).id; assert.deepEqual(await slots(), ['11:00', '11:30']);
  bad(await book('10:00'), 409); good(await C.owner.post(`${R}/blocks/${id2}/remove`)); bad(await C.owner.post(`${R}/blocks/${id2}/remove`), 404, 'block_not_found');
  // Запись на закрытое время ждёт в свободном кабинете, закрытый при подтверждении не принимается.
  const v = good(await book('10:00')).id, list = good(await C.reception.get(`${A}/appts/${v}/rooms`)); const rs = list.rooms || list;
  assert.equal(rs.find((x) => x.id === r1).busy.closed, true); assert.ok(!rs.find((x) => x.id === r2).busy);
  const x = bad(await C.reception.post(`${A}/appts/${v}/status`, { v: (await appt(v)).v, status: 'confirmed', roomId: r1 }), 409, 'room_busy'); assert.equal(x.busy.closed, true);
  good(await C.reception.post(`${A}/appts/${v}/status`, { v: (await appt(v)).v, status: 'confirmed', roomId: r2 }));
  assert.deepEqual((await rooms(C.owner, mon, main))[1].appts.map((y) => [y.from, y.to, y.patient, y.doctor, y.status]), [[600, 630, 'Арам', 'Dr Соколова Анна', 'confirmed']]);
  good(await C.reception.post(`${R}/blocks/${id}/remove`)); assert.deepEqual((await rooms(C.owner, mon, main))[0].blocks, []);
  const log = (await db.query("SELECT action FROM clinic_audit WHERE action LIKE 'room.%block' AND result = 'ok' ORDER BY id")).rows.map((y) => y.action); assert.deepEqual(log, ['room.block', 'room.block', 'room.unblock', 'room.unblock']);
});

test('если на это время есть записи, сначала показывают их', async () => {
  const e = bad(await shut(C.manager, r2, '09:00', '18:00'), 409, 'room_has_appts'); assert.deepEqual([e.count, e.appts.map((x) => [x.t, x.patient, x.doctor])], [1, [['10:00', 'Арам', 'Dr Соколова Анна']]]);
  assert.equal(good(await shut(C.manager, r2, '09:00', '18:00', { keep: true })).left, 1);
  const r = (await rooms(C.owner, mon, main))[1]; assert.deepEqual([r.appts.length, r.blocks.length], [1, 1], 'запись осталась');
  // Несколько дней: виден каждый день. Кабинет можно закрыть и с другой причиной позже.
  good(await shut(C.manager, r1, '12:00', '15:00', { till: addDays(mon, 2) })); const days = []; for (const n of [0, 1, 2, 3]) days.push((await rooms(C.owner, addDays(mon, n), main))[0].blocks.map((x) => [x.from, x.to]));
  assert.deepEqual(days, [[[720, 1440]], [[0, 1440]], [[0, 900]], []], JSON.stringify(days));
});

test('каждый видит кабинеты своих филиалов, закрывает тот, кто ведёт записи', async () => {
  assert.equal((await rooms(C.owner)).length, 2); assert.equal((await rooms(C.managerN)).length, 0); bad(await C.reception.get(`${R}?day=${mon}&branch=${north}`), 404, 'branch_not_found');
  bad(await shut(C.managerN, r1, '08:00', '09:00'), 404, 'room_not_found'); const id = (await rooms(C.owner))[0].blocks[0].id; bad(await C.managerN.post(`${R}/blocks/${id}/remove`), 404);
  bad(await P.get(`${R}?day=${mon}`), 403); bad(await D.post(`${R}/${r1}/blocks`, { day: mon, from: '08:00', till: mon, to: '09:00', reason: 'х' }), 403);
  await add('viewer', { post: 'other', branchIds: [main], permissions: ['appts.view'] }); assert.equal((await rooms(C.viewer)).length, 2); bad(await shut(C.viewer, r1, '08:00', '09:00'), 403); bad(await C.viewer.post(`${R}/blocks/${id}/remove`), 403);
});

test('закрытие кабинета в отсутствующий местный час отклоняется', async () => {
  const tz = 'Europe/Berlin';
  let year = new Date().getUTCFullYear(), day;
  for (;;) { const d = new Date(Date.UTC(year, 2, 31)); d.setUTCDate(31-d.getUTCDay()); day=d.toISOString().slice(0,10); if (+d>Date.now()+864e5) break; year++; }
  await db.query('UPDATE clinics SET timezone = $2 WHERE user_id = $1', [clinic, tz]);
  try {
    const body = { day, from: '02:15', till: day, to: '02:45', reason: 'Тест перевода часов' };
    bad(await C.owner.post(`${R}/${r1}/blocks`, body), 400, 'bad_room_time');
    const ok = good(await C.owner.post(`${R}/${r1}/blocks`, {...body, from: '03:15', to: '03:45'}));
    good(await C.owner.post(`${R}/blocks/${ok.id}/remove`));
  } finally { await db.query('UPDATE clinics SET timezone = $2 WHERE user_id = $1', [clinic,T]); }
});
