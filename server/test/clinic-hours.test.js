// График врача в медцентре: обычные часы и отдельный день, только внутри графика медцентра; кто его меняет; кабинет один на одного врача; подтверждение записи пациента.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { HORIZON, hoursTick } from '../src/clinic-hours.js';
import { scheduleTick } from '../src/schedule-notice.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, P, P2, D, clinic, d1, d2, main, north, r1, r2, pid, P3, pid3; const C = {}, ID = {};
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
  [D, d1] = await person('Анна Соколова', '+37499700021', 'doctor'); [, d2] = await person('Борис Орлов', '+37499700022', 'doctor'); [P, pid] = await person('Арам', '+37499700023'); [P2] = await person('Лилит', '+37499700024'); [P3, pid3] = await person('Мариам', '+37499700025');
  for (const d of [d1, d2]) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d]);
  await db.query("UPDATE profiles SET nick = 'anna' WHERE user_id = $1", [d1]);
  main = good(await C.owner.get(A + '/branches'))[0].id; await unlock(C.owner); north = good(await C.owner.post(A + '/branches', { name: 'Север', tz: T })).id;
  r1 = good(await C.owner.post(`${A}/branches/${main}/rooms`, { name: '1' })).id; r2 = good(await C.owner.post(`${A}/branches/${main}/rooms`, { name: '2' })).id;
  const heart = good(await C.owner.post(A + '/departments', { name: 'Кардиология', doctorIds: [d1] })).id;
  await add('manager', { post: 'manager', branchIds: [main] }); await add('managerN', { post: 'manager', branchIds: [north] }); await add('chief', { post: 'chief', branchIds: [main] });
  await add('head', { post: 'head', departmentIds: [heart] }); await add('admin', { post: 'admin', branchIds: [main] }); await add('reception', { post: 'reception', branchIds: [main] });
});
after(async () => { await app.close(); await db.end(); });

test('часы врача только внутри графика медцентра, кабинет обязателен, перерыв вычитается сам', async () => {
  // Медцентр работает с понедельника по пятницу с 9 до 18, перерыв с 13 до 14.
  assert.equal(bad(await save(C.owner, d1, week(w('08:00', '12:00'))), 409, 'outside_hours').dow, 1); assert.equal(bad(await save(C.owner, d1, week(w('10:00', '12:00'), [6])), 409, 'outside_hours').dow, 6);
  bad(await save(C.owner, d1, week([{ from: '10:00', to: '12:00' }])), 400, 'room_required'); bad(await save(C.owner, d1, week([...w('10:00', '12:00'), ...w('11:00', '13:00')])), 400, 'bad_schedule');
  assert.equal((await free()).days.length, 0);
  assert.deepEqual(good(await save(C.owner, d1, week(w('10:00', '16:00')))), { kept: [], skipped: [] });
  const v = await view(d1); assert.deepEqual(times(v), ['10:00 13:00', '14:00 16:00']); assert.equal(v.own, false); assert.deepEqual(times(await view(d1, addDays(mon, 5))), []);
  assert.equal((await db.query('SELECT max(day) - $2::date AS n FROM clinic_shifts WHERE doctor_id = $1', [d1, today])).rows[0].n > HORIZON - 4, true, 'смены стоят на 90 дней вперёд');
  const s = await free(`&from=${mon}&days=1`); assert.deepEqual([s.slot, s.days[0].slots.map((x) => x.t).slice(-3)], [30, ['14:30', '15:00', '15:30']]);
  const l = good(await C.owner.get(A + '/doctors')); assert.deepEqual(l.map((x) => [x.nick === 'anna', x.days > 5]), [[true, true], [false, false]]);
});

test('два врача в одном кабинете в одно время невозможны, и при одновременном сохранении тоже', async () => {
  const e = bad(await save(C.owner, d2, week(w('12:00', '17:00'))), 409, 'room_busy'); assert.ok(e.day && e.count > 50 && e.skippable);
  assert.equal(good(await save(C.owner, d2, week(w('12:00', '17:00'), [1]), { skip: true })).skipped.length, e.count / 5); assert.equal((await view(d2)).missing, true, 'день без смены видно');
  good(await save(C.owner, d2, week(w('12:00', '17:00', r2)))); good(await save(C.owner, d2, {})); assert.deepEqual(times(await view(d2)), []);
  const on = addDays(mon, 1); good(await day(C.owner, d1, on, []));
  const r = await Promise.all([d1, d2, d1, d2].map((d) => day(C.owner, d, on, w('09:00', '12:00'))));
  assert.equal(new Set((await db.query('SELECT doctor_id FROM clinic_shifts WHERE day = $1 AND room_id = $2', [on, r1])).rows.map((x) => x.doctor_id)).size, 1); assert.ok(r.some((x) => x.status === 200) && r.some((x) => x.status === 409 && x.json.error === 'room_busy'));
  // И записи: пациентов двух врачей не посадить в один кабинет на одно время.
  const free1 = addDays(mon, 2); good(await day(C.owner, d2, free1, w('10:00', '13:00', r2))); const patient = good(await C.owner.post(A + '/patients', { name: 'Без аккаунта' })).id;
  const b = await Promise.all([d1, d2, d1, d2].map((doctorId) => C.owner.post(A + '/appts', { doctorId, branchId: main, roomId: r1, at: at('11:00', free1), minutes: 30, patientId: patient })));
  assert.deepEqual(b.map((x) => x.status).sort(), [200, 409, 409, 409]);
});

test('отдельный день: добавить, изменить, убрать, вернуть обычные часы', async () => {
  const on = addDays(mon, 3);
  bad(await day(C.owner, d1, on, w('08:00', '10:00')), 409, 'outside_hours'); bad(await day(C.owner, d1, addDays(today, -1), []), 400, 'bad_day');
  assert.deepEqual(good(await day(C.owner, d1, on, [...w('09:00', '10:00'), ...w('12:00', '15:00', r2)])).ranges.map((r) => [r.from, r.to, r.roomId]), [['09:00', '10:00', r1], ['12:00', '13:00', r2], ['14:00', '15:00', r2]]);
  assert.equal((await view(d1, on)).own, true); good(await save(C.owner, d1, week(w('10:00', '17:00')))); assert.equal((await view(d1, on)).ranges.length, 3, 'обычные часы отдельный день не меняют'); assert.deepEqual(times(await view(d1)), ['10:00 13:00', '14:00 17:00']);
  const url = `${A}/doctors/${d1}/days/${on}/reset`; good(await C.owner.post(url, { branchId: main })); assert.deepEqual(times(await view(d1, on)), ['10:00 13:00', '14:00 17:00']); assert.equal((await view(d1, on)).own, false);
  good(await day(C.owner, d1, on, [])); assert.deepEqual((await free(`&from=${on}&days=1`)).days.some((x) => x.day === on), false); good(await C.owner.post(url, { branchId: main })); bad(await C.owner.post(`${A}/doctors/${d2}/days/${on}/reset`, { branchId: north }), 409, 'no_usual_hours');
  // Правка смены в «Сменах» тоже делает день отдельным.
  const id = good(await C.owner.get(`${A}/shifts?from=${on}&days=1`)).shifts.find((s) => s.doctorId === d1).id; good(await C.owner.patch(`${A}/shifts/${id}`, { start: '09:30', end: '12:30' })); assert.equal((await view(d1, on)).own, true);
  good(await C.owner.post(url, { branchId: main })); assert.ok(good(await C.owner.get(A + '/audit')).some((e) => e.action === 'hours.day'));
});

test('меняют владелец, управляющий, главврач и заведующий, каждый в своих границах; администратор нет, замещающий да', async () => {
  const on = addDays(mon, 4), url = `${A}/doctors/${d1}/days/${on}`;
  for (const n of ['manager', 'chief', 'head']) good(await day(C[n], d1, on, w('10:00', '11:00')));
  for (const n of ['admin', 'reception']) { bad(await day(C[n], d1, on, []), 403, 'missing_permission'); bad(await save(C[n], d1, {}), 403, 'missing_permission'); bad(await C[n].post(url + '/reset', { branchId: main }), 403); bad(await C[n].post(A + '/shifts', { doctorId: d1, branchId: main, roomId: r1, from: on, start: '09:00', end: '10:00' }), 403, 'missing_permission'); }
  assert.equal(good(await C.reception.get(A + '/doctors')).length, 2); assert.deepEqual(good(await C.head.get(A + '/doctors')).map((x) => x.id), [d1]);
  bad(await day(C.head, d2, on, []), 404, 'doctor_not_found'); bad(await C.head.get(`${A}/doctors/${d2}/hours?branch=${main}`), 404); bad(await day(C.managerN, d1, on, []), 404, 'branch_not_found'); good(await C.managerN.put(`${A}/doctors/${d2}/hours`, { branchId: north, week: week([{ from: '15:00', to: '18:00' }], [5]), rules: RULES }));
  await unlock(C.owner); good(await C.owner.post(`${A}/members/${ID.chief}/acting`, { memberId: ID.head, until: addDays(today, 3) }));
  good(await day(C.head, d2, on, w('10:00', '12:00', r2))); good(await C.owner.post(`${A}/members/${ID.chief}/acting/end`)); bad(await day(C.head, d2, on, []), 404); good(await C.owner.post(url + '/reset', { branchId: main }));
});

test('запись пациента ждёт подтверждения: время занято, врач узнаёт только после него', async () => {
  const mine = async (hm) => good(await D.get(`/api/app/schedule/calendar?from=${mon}&days=1`)).days[0].slots.find((s) => s.at === at(hm));
  const n = (await told(d1, 'appt_new')).length, b = good(await book('10:00')); assert.equal(b.wait, true); bad(await book('10:00', mon, P2), 409, 'slot_unavailable');
  assert.ok((await told(clinic, 'appt_new')).includes('Новая запись ждёт подтверждения')); assert.equal((await told(d1, 'appt_new')).length, n); let s = await mine('10:00'); assert.deepEqual([s.status, s.appt], ['busy', undefined]);
  bad(await D.post(`/api/app/appointments/${b.id}/cancel`), 404); assert.equal(good(await P.get('/api/app/appointments')).find((x) => x.id === b.id).wait, true);
  assert.deepEqual(good(await C.reception.get(A + '/appts/waiting')).map((x) => x.id), [b.id]); assert.deepEqual(good(await C.managerN.get(A + '/appts/waiting')), []);
  good(await status(b.id, 'confirmed', C.reception)); assert.equal((await told(d1, 'appt_new')).at(-1), 'Новая запись'); assert.equal((await told(pid, 'appt_confirmed')).length, 1); s = await mine('10:00'); assert.equal(s.appt.patient, 'Арам'); assert.deepEqual(good(await C.owner.get(A + '/appts/waiting')), []);
  // Не подтвердили: пациент узнаёт, врача не беспокоим.
  bad(await book('11:00'), 409, 'already_booked'); const c = good(await book('11:00', mon, P3)), m = (await told(d1, 'appt_cancelled')).length; good(await status(c.id, 'cancelled')); assert.equal((await told(d1, 'appt_cancelled')).length, m); assert.equal((await told(pid3, 'appt_cancelled')).length, 1);
  // Время прошло, а ответа нет: запись остаётся в ожидании, медцентр её переносит, а пациент может отменить сам. Подтверждённую после начала пациент не отменит.
  const late = good(await book('11:30', mon, P3)); await db.query("UPDATE appointments SET starts_at = now() - interval '20 minutes' WHERE id = $1", [late.id]);
  assert.deepEqual(good(await C.reception.get(A + '/appts/waiting')).map((x) => x.id), [late.id]); let x = good(await P3.get('/api/app/appointments')).find((y) => y.id === late.id); assert.deepEqual([x.wait, x.past, x.status], [true, true, 'booked']);
  await db.query("UPDATE appointments SET status = 'confirmed' WHERE id = $1", [late.id]); bad(await P3.post(`/api/app/appointments/${late.id}/cancel`), 409, 'already_started');
  await db.query("UPDATE appointments SET status = 'new' WHERE id = $1", [late.id]); good(await P3.post(`/api/app/appointments/${late.id}/cancel`)); assert.equal((await appt(late.id)).status, 'cancelled');
});

test('подтверждение: сотрудник выбирает кабинет и длительность, врач и кабинет после этого заняты', async () => {
  const b = good(await book('11:00', mon, P3)), id = b.id, card = await appt(id); assert.deepEqual([card.service, card.minutes, card.roomId, b.minutes], ['Консультация', 30, r1, 30]);
  const rooms = async (c = C.reception, n = 30) => good(await c.get(`${A}/appts/${id}/rooms?minutes=${n}`)), confirm = (x, c = C.reception, v = 1) => c.post(`${A}/appts/${id}/status`, { v, status: 'confirmed', ...x });
  let r = await rooms(); assert.deepEqual(r.rooms.map((x) => [x.id, !!x.busy]).sort(), [[r1, false], [r2, false]].sort()); assert.equal(r.stop, undefined);
  // Соседний кабинет занят другим врачом: его видно в списке, и поставить туда нельзя.
  const other = (await db.query(`INSERT INTO appointments(doctor_id, starts_at, minutes, kind, status, service, clinic_id, clinic_patient_id, branch_id, room_id, member_id) SELECT $1, $2, 60, 'offline', 'confirmed', '', clinic_id, clinic_patient_id, branch_id, $3, (SELECT id FROM clinic_members WHERE clinic_id = a.clinic_id LIMIT 1) FROM appointments a WHERE id = $4 RETURNING id`, [d2, at('10:30'), r2, id])).rows[0].id;
  r = await rooms(); const held = r.rooms.find((x) => x.id === r2).busy; assert.deepEqual([held.from, held.to], ['10:30', '11:30']); bad(await confirm({ roomId: r2 }), 409, 'room_busy');
  bad(await confirm({ roomId: ID.owner }), 400, 'room_not_found'); await db.query('DELETE FROM appointments WHERE id = $1', [other]);
  // Следующего пациента длинная запись не сдвигает: сервер отвечает, когда врач занят.
  const next = good(await book('12:30', mon, P2)).id; r = await rooms(C.reception, 120); assert.deepEqual([r.stop, r.busy], ['doctor_busy', { from: '12:30', to: '13:00' }]);
  assert.deepEqual(bad(await confirm({ minutes: 120 }), 409, 'doctor_busy').busy, { from: '12:30', to: '13:00' }); assert.equal((await appt(id)).status, 'new');
  good(await confirm({ roomId: r2, minutes: 90 })); const done = await appt(id); assert.deepEqual([done.status, done.roomId, done.minutes], ['confirmed', r2, 90]);
  const log = done.log.find((x) => x.action === 'status'); assert.deepEqual([log.before.room, log.after.room, log.before.minutes, log.after.minutes], ['1', '2', 30, 90]);
  const free = good(await P2.get(`/api/app/doctors/${d1}/slots?from=${mon}&days=1`)).days.filter((d) => d.day === mon).flatMap((d) => d.slots.map((s) => s.t)); for (const t of ['11:00', '11:30', '12:00', '12:30']) assert.ok(!free.includes(t), t);
  // Из переписки видно записи этого человека, и только в своём филиале.
  assert.deepEqual(good(await C.reception.get(`${A}/appts/peer/${pid3}`)).map((x) => x.id).includes(id), true); assert.deepEqual(good(await C.managerN.get(`${A}/appts/peer/${pid3}`)), []);
  for (const x of [id, next]) good(await C.owner.post(`${A}/appts/${x}/status`, { v: (await appt(x)).v, status: 'cancelled', reason: 'тест' }));
});

test('день с записями не теряет их: новые часы оставляют его прежним, сам день не убрать', async () => {
  assert.equal(bad(await day(C.owner, d1, mon, []), 409, 'shift_has_appts').count, 1);
  assert.deepEqual(good(await save(C.owner, d1, week(w('14:00', '17:00')))).kept, [mon, addDays(mon, 2)]); assert.deepEqual(times(await view(d1)), ['10:00 13:00', '14:00 17:00']); assert.equal((await view(d1)).own, true);
  bad(await C.owner.post(`${A}/doctors/${d1}/days/${mon}/reset`, { branchId: main }), 409, 'shift_has_appts'); assert.deepEqual(times(await view(d1)), ['10:00 13:00', '14:00 17:00']);
});

test('кабинеты ведут владелец, управляющий и главврач своего филиала', async () => {
  const add1 = (c, b, name) => c.post(`${A}/branches/${b}/rooms`, { name });
  for (const c of ['manager', 'chief']) {
    const id = good(await add1(C[c], main, 'Новый ' + c)).id; good(await C[c].patch(`${A}/rooms/${id}`, { name: 'Процедурный ' + c })); good(await C[c].post(`${A}/rooms/${id}/archive`));
    bad(await add1(C[c], north, 'Чужой'), 404, 'branch_not_found');
  }
  const far = good(await add1(C.managerN, north, '1')).id; bad(await C.manager.patch(`${A}/rooms/${far}`, { name: 'Чужой' }), 404, 'room_not_found'); bad(await C.chief.post(`${A}/rooms/${far}/archive`), 404, 'room_not_found'); good(await C.managerN.post(`${A}/rooms/${far}/archive`));
  for (const c of ['head', 'admin', 'reception']) { bad(await add1(C[c], main, 'Нет'), 403); bad(await C[c].patch(`${A}/rooms/${r2}`, { name: 'Нет' }), 403); bad(await C[c].post(`${A}/rooms/${r2}/archive`), 403); }
});

test('занятый кабинет: видно кем и на какое время, чужого врача по имени не раскрываем', async () => {
  const on = addDays(mon, 3); good(await day(C.owner, d1, on, w('09:00', '12:00', r1))); good(await day(C.owner, d2, on, w('14:00', '16:00', r2)));
  const x = bad(await day(C.owner, d2, on, w('11:00', '13:00', r1)), 409, 'room_busy'); assert.equal(x.day, on); assert.deepEqual([x.busy.from, x.busy.to], ['09:00', '12:00']); assert.match(x.busy.name, /Анна/);
  const y = bad(await day(C.head, d1, on, w('15:00', '17:00', r2)), 409, 'room_busy'); assert.deepEqual(y.busy, { from: '14:00', to: '16:00' });   // этот врач не из отделения заведующего
  const z = bad(await C.owner.post(A + '/shifts', { doctorId: d2, branchId: main, roomId: r1, from: on, start: '10:00', end: '11:00' }), 409, 'room_busy'); assert.match(z.busy.name, /Анна/);
  const north2 = bad(await day(C.managerN, d1, on, w('11:00', '13:00', null), north), 409, 'doctor_busy'); assert.equal(north2.busy, undefined);   // где врач занят в другом филиале, управляющему не сообщаем
  // Запись в кабинет, где в это время принимает другой врач.
  const put = (c, d, hm, roomId) => c.post(A + '/appts', { doctorId: d, branchId: main, ...(roomId ? { roomId } : {}), at: at(hm, on), minutes: 30, patient: { name: 'Гость' } });
  good(await day(C.owner, d2, on, w('09:00', '12:00', r2))); assert.match(bad(await put(C.reception, d2, '09:30', r1), 409, 'room_busy').busy.name, /Анна/);
  good(await day(C.owner, d1, on, [])); good(await day(C.owner, d2, on, []));
});

test('администратор и регистратор: только записи в свободное окно, отмена, перенос, подтверждение и приход', async () => {
  const on = addDays(mon, 4), t = (hm) => at(hm, on), title = (id) => told(id, 'appt_cancelled'); good(await day(C.owner, d1, on, w('09:00', '12:00', r1)));
  for (const c of [C.admin, C.reception]) {
    const abs = { doctorId: d1, kind: 'off', from: on, to: on }, shift = good(await C.owner.get(`${A}/shifts?from=${on}&days=1`)).shifts.find((s) => s.doctorId === d1);
    bad(await save(c, d1, week(w('09:00', '12:00'))), 403); bad(await day(c, d1, on, []), 403); bad(await c.post(`${A}/doctors/${d1}/days/${on}/reset`, { branchId: main }), 403); bad(await c.post(A + '/absences', abs), 403);
    bad(await c.post(A + '/shifts', { doctorId: d1, branchId: main, roomId: r2, from: on, start: '13:00', end: '14:00' }), 403); bad(await c.patch(`${A}/shifts/${shift.id}`, { start: '09:00', end: '13:00' }), 403); bad(await c.req("DELETE", `${A}/shifts/${shift.id}`), 403); bad(await c.post(A + '/shifts/copy', { branchId: main, from: on, weeks: 1 }), 403);
    bad(await c.put('/clinic/api/app/schedule/rules', { rules: { slot: 30, week: {}, breaks: [], horizon: 30, notice: 2, maxPerDay: 0 } }), 403);
    const put = (hm) => c.post(A + '/appts', { doctorId: d1, branchId: main, at: t(hm), minutes: 30, patient: { name: 'По телефону' } });
    bad(await put('15:00'), 409, 'out_of_shift'); const own = good(await put('09:00')).id; bad(await put('09:00'), 409, 'doctor_busy');
    bad(await C.owner.post(`${A}/appts/${own}/status`, { v: (await appt(own)).v, status: 'cancelled' }), 400, 'reason_required'); good(await status(own, 'cancelled', c)); const again = good(await put('09:00')).id; good(await status(again, 'cancelled', c));   // окно свободно сразу
    // Запись пациента: подтвердить, перенести, удалить. Пациент и врач узнают, в истории остаётся кто и почему.
    const id = good(await book('10:00', on, P3)).id; good(await status(id, 'confirmed', c));
    bad(await c.patch(`${A}/appts/${id}`, { v: (await appt(id)).v, at: t('13:00'), reason: 'Просьба пациента' }), 409, 'out_of_shift'); good(await c.patch(`${A}/appts/${id}`, { v: (await appt(id)).v, at: t('11:00'), reason: 'Просьба пациента' }));
    const n = [(await title(pid3)).length, (await title(d1)).length]; good(await status(id, 'cancelled', c)); assert.deepEqual([(await title(pid3)).length, (await title(d1)).length], [n[0] + 1, n[1] + 1]);
    const last = (await appt(id)).log[0]; assert.deepEqual([last.after.status, last.reason, last.who], ['cancelled', 'Врач занят', c === C.admin ? 'admin' : 'reception']);
    // Приход отмечают в день приёма.
    const now = good(await put('10:30')).id; await db.query("UPDATE appointments SET starts_at = now() - interval '1 minute' WHERE id = $1", [now]); good(await status(now, 'arrived', c)); await db.query('DELETE FROM appointments WHERE id = $1', [now]);
  }
  good(await day(C.owner, d1, on, [])); good(await C.owner.post(`${A}/doctors/${d1}/days/${on}/reset`, { branchId: main }));
});

test('медцентр сузил график: обычные часы подстроились, день с записью остался и отмечен; вернул график, вернулись и часы', async () => {
  const put = (days, x = {}) => C.owner.put('/clinic/api/app/schedule/rules', { rules: { slot: 30, week: week([['11:00', '16:00']], days), breaks: [], horizon: 30, notice: 2, maxPerDay: 0, ...x } });
  const on = addDays(mon, 7), r = good(await put([1, 2, 3, 4])); assert.equal(r.outside.appts, 2); assert.ok(r.outside.shifts >= 1);
  assert.deepEqual(times(await view(d1, on)), ['14:00 16:00']); assert.deepEqual(times(await view(d1, addDays(on, 4))), []); assert.equal((await view(d1)).ranges[0].outside, true);
  assert.ok(good(await C.owner.get(`${A}/shifts?from=${mon}&days=1`)).shifts.some((s) => s.outside));
  good(await C.owner.put(`/clinic/api/app/schedule/days/${on}`, { off: true })); assert.deepEqual(times(await view(d1, on)), []); good(await C.owner.post(`/clinic/api/app/schedule/days/${on}/reset`)); assert.deepEqual(times(await view(d1, on)), ['14:00 16:00']);
  good(await put([1, 2, 3, 4, 5], { week: week([['09:00', '18:00']]) })); assert.deepEqual(times(await view(d1, addDays(on, 4))), ['14:00 17:00']);
});

test('пациенту показываем только свободные дни, причину и ближайший день', async () => {
  // Сегодня часы есть, но до приёма осталось меньше положенного: день не предлагаем и говорим почему.
  await db.query('DELETE FROM clinic_shifts WHERE doctor_id = $1 AND day < $2', [d1, mon]); const now = localDay(new Date(), T);
  const span = new Date(+new Date() + 30 * 60000), m = toMin(new Intl.DateTimeFormat('en-GB', { timeZone: T, hour: '2-digit', minute: '2-digit' }).format(span));
  if (localDay(span, T) === now && m + 60 < 1440) {
    await db.query(`INSERT INTO doctor_schedule_days(user_id, day, off, ranges) VALUES($1,$2,false,'[["00:00","24:00"]]') ON CONFLICT (user_id, day) DO UPDATE SET off = false, ranges = excluded.ranges`, [clinic, now]);
    await db.query('INSERT INTO clinic_shifts(clinic_id, doctor_id, branch_id, room_id, day, from_min, to_min) VALUES($1,$2,$3,$4,$5,$6,$7)', [clinic, d1, main, r1, now, m - (m % 5), m - (m % 5) + 60]);
    const r = await free(); assert.deepEqual(r.why, { code: 'late', day: now, hours: 2 }); assert.equal(r.days[0].day, mon);
  }
  await db.query('DELETE FROM clinic_shifts WHERE doctor_id = $1 AND day < $2', [d1, addDays(today, 40)]); const far = await free('&days=21');
  assert.ok(far.days[0].day >= addDays(today, 40), 'свободное время дальше трёх недель тоже находится'); assert.ok(far.days.every((x) => x.slots.length && x.slots.every((s) => s.free)));
});

test('обычные часы продлеваются каждый день, ушедший врач их теряет', async () => {
  const last = async () => (await db.query("SELECT to_char(max(day), 'YYYY-MM-DD') AS d FROM clinic_shifts WHERE doctor_id = $1", [d1])).rows[0].d, was = await last();
  await hoursTick(app); assert.equal(await last(), was); await hoursTick(app, new Date(Date.now() + 7 * 864e5)); assert.equal(await last(), addDays(was, 7));
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, d1]);
  assert.equal((await db.query('SELECT 1 FROM clinic_doctor_hours WHERE doctor_id = $1', [d1])).rowCount, 0); assert.equal((await db.query('SELECT 1 FROM clinic_doctor_days WHERE doctor_id = $1', [d1])).rowCount, 0); await hoursTick(app);
});

test('график изменили: врачу одно уведомление обо всех правках, через пять минут тишины', async () => {
  const pass = () => db.query("UPDATE clinic_staff SET schedule_changed_at = schedule_changed_at - interval '6 minutes'"), n = async (id) => (await told(id, 'schedule_changed')).length;
  for (const d of [d1, d2]) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [clinic, d]);   // прежние проверки убирали врача
  await pass(); await scheduleTick(app);
  const [a, b] = [await n(d1), await n(d2)], on = addDays(mon, 21), next = addDays(on, 1);
  good(await day(C.owner, d1, on, w('10:00', '12:00'))); good(await day(C.owner, d1, on, w('10:00', '11:00'))); good(await day(C.owner, d1, next, []));
  await scheduleTick(app); assert.equal(await n(d1), a, 'сразу не пишем: правки ещё идут');
  await pass(); await scheduleTick(app); await scheduleTick(app);
  assert.deepEqual([await n(d1), await n(d2)], [a + 1, b]);
  const x = good(await D.get('/api/app/notifications?lang=en')).items[0]; assert.deepEqual([x.title, x.body, x.open], ['The medical center changed your schedule', 'Альфа', 'schedule']);
  await day(C.owner, d1, on, w('07:00', '08:00')); await pass(); await scheduleTick(app); assert.equal(await n(d1), a + 1, 'отклонённая правка не считается');
  const id = good(await C.owner.post(A + '/absences', { doctorId: d2, kind: 'off', from: on, to: on })).id; good(await C.owner.req('DELETE', `${A}/absences/${id}`));
  await pass(); await scheduleTick(app); assert.equal(await n(d2), b + 1);
  // Тот же день сохранили без изменений: писать не о чем.
  good(await day(C.owner, d1, on, w('10:00', '11:00'))); await pass(); await scheduleTick(app); assert.equal(await n(d1), a + 1, 'день не изменился');
  // Смена поставлена руками, обычных часов у врача нет, а медцентр в этот день закрылся: врач должен узнать. Кого это не касается, тому не пишем.
  const off = `/clinic/api/app/schedule/days/${on}`, other = await n(d2);
  good(await C.owner.put(off, { off: true })); await pass(); await scheduleTick(app); assert.deepEqual([await n(d1), await n(d2)], [a + 2, other]);
  good(await C.owner.put(off, { off: true })); await pass(); await scheduleTick(app); assert.equal(await n(d1), a + 2, 'закрыт и так');
  good(await C.owner.post(off + '/reset')); await pass(); await scheduleTick(app); assert.equal(await n(d1), a + 3);
});

test('doctor-hours invalid calendar date returns 400, not a server error', async () => {
  for (const from of ['2026-99-99','2026-02-30']) {
    bad(await C.owner.get(`${A}/doctors/${d1}/hours?branch=${main}&from=${from}&days=1`), 400, 'bad_day');
  }
});
