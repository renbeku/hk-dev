// Врача стёрли навсегда: приёмы, журнал и выплаты остаются у медцентров, личные записи стираются.
// Фоновая очистка не трогает аккаунт, который успели восстановить.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { purgeExpired, purgeUser } from '../src/purge.js';
import { addDays, localDay, momentOf } from '../src/zone.js';

let app, db, hk;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', today = localDay(new Date(), T), past = addDays(today, -40), month = past.slice(0, 7);
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); };
const one = async (sql, args) => (await db.query(sql, args)).rows[0];
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
async function center(name) {
  const id = good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email: `c${Math.random().toString(36).slice(2, 8)}@clinic.am`, timezone: T, currency: 'AMD', owner: { name: 'Хозяин ' + name, phone: '+37499111111' } })).id;
  await openAlways(db, id);
  const key = good(await hk.post(`/api/panel/clinics/${id}/members/${good(await hk.get('/api/panel/clinics/' + id)).members[0].id}/key`, { identity: 'document' })).code, c = new Client(app), k = new Authenticator();
  const s = good(await c.post(A + '/activate', { key })); good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device: 'Главный', terms: true, phone: '+37477123456' }));
  c.k = k; await unlock(c);
  const branch = good(await c.get(A + '/branches'))[0].id;
  return { id, c, branch, room: good(await c.post(`${A}/branches/${branch}/rooms`, { name: '101' })).id, patient: good(await c.post(A + '/patients', { name: 'Пациент ' + name })).id };
}
let n = 0;
async function doctor(name, ...clinics) {
  const id = (await one(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'exdoc' + ++n])).id;
  await db.query(`INSERT INTO profiles(user_id, kind, published, specialty) VALUES($1,'doctor',true,'Кардиолог')`, [id]);
  for (const c of clinics) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [c.id, id]);
  return id;
}
const appt = async (doc, at, status, c, x = {}) => (await one(`INSERT INTO appointments(doctor_id, patient_id, starts_at, kind, status, service, clinic_id, clinic_patient_id, branch_id, room_id, clinic_price)
  VALUES($1,$2,$3,'offline',$4,'Консультация',$5,$6,$7,$8,$9) RETURNING id`, [doc, x.patient || null, at, status, c?.id || null, c?.patient || null, c?.branch || null, c?.room || null, c ? 500000 : 0])).id;
const log = (id) => db.query(`INSERT INTO clinic_appt_log(appt_id, who, action, after) VALUES($1,'Хозяин','create','{"status":"new"}')`, [id]);
const erase = async (id) => good(await hk.post(`/api/panel/accounts/${id}/purge`, { reason: 'Просьба врача', confirm: true }));

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
});
after(async () => { await app.close(); await db.end(); });

test('стёрли врача двух медцентров: приёмы, журнал, смены и статистика на месте, будущая запись отменена, личная стёрта', async () => {
  const a = await center('Альфа'), b = await center('Бета'), d = await doctor('Анна Кардиолог', a, b);
  const user = (await one(`INSERT INTO users(role, status, display_name, login) VALUES('patient','active','Пётр Иванов','expat') RETURNING id`)).id;
  await db.query('UPDATE clinic_patients SET user_id = $2 WHERE id = $1', [a.patient, user]);
  const was = momentOf(past, 600, T), done = await appt(d, was, 'done', a, { patient: user }), open = await appt(d, momentOf(past, 660, T), 'confirmed', a), beta = await appt(d, momentOf(past, 720, T), 'done', b);
  await log(done); await log(beta);
  for (const c of [a, b]) await db.query('INSERT INTO clinic_shifts(clinic_id, doctor_id, branch_id, room_id, day, from_min, to_min) VALUES($1,$2,$3,$4,$5,540,1080),($1,$2,$3,$4,$6,540,1080)', [c.id, d, c.branch, c.room, past, addDays(today, 5)]);
  const day = async (c) => good(await c.c.get(`${A}/appts?from=${past}`)).appts.map((x) => [x.id, x.doctor, x.status]), stats = async () => { const s = good(await hk.get('/api/panel/stats?period=all')); return [s.money, s.popular, s.consultations]; };
  const alpha = await day(a), bet = await day(b); assert.equal(alpha.length, 2);
  const rooms = async () => good(await a.c.get(`${A}/rooms?day=${past}`)).rooms[0], room0 = await rooms(); assert.equal(room0.shifts[0].doctor, 'Dr Кардиолог Анна');
  const money = await stats();   // дальше записи, которых после стирания не будет: предстоящая отменится, личная сотрётся
  const soon = await appt(d, momentOf(addDays(today, 5), 600, T), 'confirmed', a, { patient: user }), own = await appt(d, momentOf(past, 900, T), 'done', null, { patient: user });

  await erase(d);
  assert.equal(await one('SELECT 1 FROM users WHERE id = $1', [d]), undefined);
  assert.equal(await one('SELECT 1 FROM appointments WHERE id = $1', [own]), undefined, 'личная запись стёрта');
  assert.deepEqual(await day(a), alpha); assert.deepEqual(await day(b), bet); assert.deepEqual(await stats(), money, 'сумма прошлых приёмов не изменилась');
  assert.deepEqual(await rooms(), room0, 'прошлый день кабинета тот же');
  const x = good(await a.c.get(`${A}/appts/${done}`)); assert.equal(x.doctor, 'Dr Кардиолог Анна'); assert.equal(x.price, 500000); assert.equal(x.log.length, 1); assert.notEqual(x.doctorId, d);
  assert.equal(good(await a.c.get(`${A}/appts/${soon}`)).status, 'cancelled'); assert.equal(good(await a.c.get(`${A}/appts/${soon}/rooms`)).stop, 'doctor_not_found');
  const sh = good(await a.c.get(`${A}/shifts?from=${past}`)), col = sh.doctors.find((y) => y.id === x.doctorId);
  assert.deepEqual([col.name, col.specialty, col.off], ['Dr Кардиолог Анна', 'Кардиолог', 'left']); assert.equal(sh.shifts.filter((s) => s.doctorId === x.doctorId).length, 1);
  assert.equal(good(await a.c.get(`${A}/shifts?from=${addDays(today, 5)}`)).shifts.length, 0, 'будущие смены убраны');
  assert.equal(good(await a.c.get(`${A}/patients/${a.patient}`)).appts.filter((y) => y.doctor === 'Dr Кардиолог Анна').length, 3, 'история в карточке пациента');
  assert.ok(good(await hk.get('/api/panel/records?limit=200')).some((r) => r.id === done && r.doctor_name === 'Анна Кардиолог' && r.doctor_id === null));
  const report = await hk.get('/api/panel/stats/report'); assert.equal(report.status, 200); assert.equal(report.raw.toString().split('\n').filter((l) => l.endsWith(';Кардиолог')).length, 4);
  // У медцентров разные строки о враче, прежнего номера аккаунта в записях нет.
  const refs = (await db.query('SELECT DISTINCT ex_doctor_id AS id, doctor_id FROM appointments')).rows; assert.equal(refs.length, 2); assert.ok(refs.every((r) => r.id && r.id !== d && r.doctor_id === null));

  // Приём, который не успели закрыть, медцентр закрывает и правит сам; перенести его к другому врачу тоже можно.
  let o = good(await a.c.get(`${A}/appts/${open}`)); const next = await doctor('Борис Новый', a);
  good(await a.c.patch(`${A}/appts/${open}`, { v: o.v, doctorId: o.doctorId, price: 700000 })); good(await a.c.post(`${A}/appts/${open}/status`, { v: o.v + 1, status: 'started' }));
  await db.query('INSERT INTO clinic_shifts(clinic_id, doctor_id, branch_id, room_id, day, from_min, to_min) VALUES($1,$2,$3,$4,$5,540,1080)', [a.id, next, a.branch, a.room, addDays(today, 3)]);
  o = good(await a.c.get(`${A}/appts/${open}`)); good(await a.c.patch(`${A}/appts/${open}`, { v: o.v, doctorId: next, at: momentOf(addDays(today, 3), 600, T).toISOString(), reason: 'Другой врач' }));
  assert.deepEqual(await one('SELECT doctor_id, ex_doctor_id FROM appointments WHERE id = $1', [open]), { doctor_id: next, ex_doctor_id: null });

  // Повторное стирание ничего не меняет, а аккаунт самого медцентра стирается целиком.
  assert.equal(await purgeUser(db, d, app), false); assert.equal(good(await a.c.get(`${A}/appts/${done}`)).log.length, 1);
  await erase(b.id); assert.equal((await one('SELECT count(*)::int AS n FROM clinic_ex_doctors')).n, 1);
});

test('фоновое стирание врача: выплаты и расходы прошлого месяца те же, последний день работы стоит, оклад дальше не идёт', async () => {
  const c = await center('Гамма'), d = await doctor('Вера Хирург', c), done = await appt(d, momentOf(past, 600, T), 'done', c); await log(done);
  await unlock(c.c);
  const key = good(await c.c.post(A + '/pay/rates', { key: 'd:' + d, branchId: c.branch, amount: 30000000, from: month + '-01' })).key;
  good(await c.c.post(A + '/pay/accrue', { month, expect: [{ currency: 'AMD', amount: 30000000 }] }));
  good(await c.c.post(A + '/pay/entries', { op: randomUUID(), key, branchId: c.branch, kind: 'payout', month, amount: 10000000 }));
  const pay = async () => { const p = good(await c.c.get(`${A}/pay?month=${month}`)); const x = p.people.find((y) => y.key === key); return [x.name, x.sums, p.due]; }, report = async () => { const { total, paid, positions, branches } = good(await c.c.get(`${A}/pay/report?month=${month}`)); return { total, paid, positions, branches }; };
  const p0 = await pay(), r0 = await report(); assert.equal(r0.total[0].amount, 30000000);
  await db.query(`UPDATE users SET status = 'deleted', deleted_at = now(), purge_at = now() - interval '1 minute' WHERE id = $1`, [d]);
  assert.equal(await purgeExpired(app), 1); assert.equal(await purgeExpired(app), 0, 'повторный запуск ничего не находит');
  assert.deepEqual(await pay(), p0); assert.deepEqual(await report(), r0);
  assert.equal((await one(`SELECT to_char(ended_on, 'YYYY-MM-DD') AS d FROM clinic_people WHERE clinic_id = $1`, [c.id])).d, today);
  assert.equal(good(await c.c.get(`${A}/appts/${done}`)).doctor, 'Dr Хирург Вера');
  assert.equal(good(await c.c.get(`${A}/appts/${done}`)).log.length, 1);
});

test('восстановление и очистка на двух соединениях: проходит то, что успело первым', async () => {
  const make = async () => { const id = await doctor('Гонка'); await db.query(`UPDATE users SET status = 'deleted', status_before_delete = 'active', deleted_at = now(), purge_at = now() - interval '1 minute' WHERE id = $1`, [id]); return id; };
  const lock = (q, id) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['appt:' + id]);
  const waits = async () => { for (let i = 0; i < 200; i++) { if ((await one(`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`)).n) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail('второй должен ждать первого'); };
  // Первым восстановление: очистка уже выбрала аккаунт и ждёт замок.
  const kept = await make(), q = await db.connect();
  try {
    await q.query('BEGIN'); await lock(q, kept);
    const job = purgeExpired(app); await waits();
    await q.query(`UPDATE users SET status = 'active', status_before_delete = NULL, deleted_at = NULL, purge_at = NULL WHERE id = $1`, [kept]); await q.query('COMMIT');
    assert.equal(await job, 0);
  } finally { q.release(); }
  assert.equal((await one('SELECT status FROM users WHERE id = $1', [kept])).status, 'active'); assert.ok(await one('SELECT 1 FROM profiles WHERE user_id = $1', [kept]), 'страница на месте');
  assert.equal(await one(`SELECT 1 FROM audit_log WHERE action = 'account.purge_auto' AND target_id = $1`, [kept]), undefined, 'ложной отметки о стирании нет');
  // Первой очистка: восстановление ждёт её и честно отвечает, что аккаунта больше нет.
  const gone = await make(), p = await db.connect();
  try {
    await p.query('BEGIN'); assert.equal(await purgeUser(p, gone, app, undefined, { expired: true }), true);
    const back = hk.post(`/api/panel/accounts/${gone}/restore`, { reason: 'Передумал' }); await waits();
    await p.query('COMMIT'); bad(await back, 404, 'not_found');
  } finally { p.release(); }
  // Ручное стирание работает при любом статусе.
  await erase(kept); assert.equal(await one('SELECT 1 FROM users WHERE id = $1', [kept]), undefined);
});
