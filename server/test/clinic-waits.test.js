// Лист ожидания: поиск свободного времени, уведомления, автоматическое закрытие, права и филиалы.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { waitsTick } from '../src/routes/clinic-waits.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, R, P, clinic, other, d1, d2, main, north, room, room2, pat;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7));
const at = (hm, day = mon) => momentOf(day, toMin(hm), T).toISOString();
const book = (c, hm, x = {}) => c.post(A + '/appts', { doctorId: d1, branchId: main.id, at: at(hm), minutes: 30, patientId: pat, ...x });
const card = async (id, c = O) => good(await c.get(`${A}/appts/${id}`));
async function join(cid, mid, device, by) {   // by: владелец медцентра, он выдаёт ключ сотруднику; самому владельцу его выдаёт HealKap
  const key = good(by ? await by.post(`${A}/members/${mid}/key`) : await hk.post(`/api/panel/clinics/${cid}/members/${mid}/key`, { identity: 'document' })).code, c = new Client(app), k = new Authenticator();
  const s = (await c.post(A + '/activate', { key })).json;
  const f = await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' });
  assert.equal(f.status, 200, JSON.stringify(f.json));
  c.k = k; return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  const mk = async (name, email) => good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email, timezone: T, currency: 'AMD', owner: { name: 'Владелец ' + name, phone: '+37499111111' } })).id;
  clinic = await mk('Альфа', 'a@clinic.am'); other = await mk('Бета', 'b@clinic.am'); await openAlways(db, clinic, other);
  const own = async (cid) => join(cid, good(await hk.get('/api/panel/clinics/' + cid)).members[0].id, 'Главный');
  O = await own(clinic); P = await own(other);
  const user = async (name) => { const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'u' + Math.random().toString(36).slice(2, 10)])).rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [id]); return id; };
  d1 = await user('Анна'); d2 = await user('Борис');
  for (const d of [d1, d2]) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d]);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [other, d1]);
  main = good(await O.get(A + '/branches'))[0];
  await unlock(O);
  north = good(await O.post(A + '/branches', { name: 'Север', tz: T })).id;
  room = good(await O.post(`${A}/branches/${main.id}/rooms`, { name: '101' })).id; room2 = good(await O.post(`${A}/branches/${main.id}/rooms`, { name: '102' })).id;
  for (const [doctorId, r] of [[d1, room], [d2, room2]]) good(await O.post(A + '/shifts', { doctorId, branchId: main.id, roomId: r, from: mon, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00' }));
  await unlock(O);
  const m = await O.post(A + '/members', { name: 'Регистратор', position: '', role: 'custom', permissions: ['appts.view', 'appts.manage'], branchIds: [north] });
  R = await join(clinic, good(m).id, 'Стойка', O);
});
after(async () => { await app.close(); await db.end(); });


const W = A + '/waits', list = async (c = O) => good(await c.get(W)), one = async (id) => (await list()).find((w) => w.id === id);
const wait = (x = {}, c = O) => c.post(W, { patientId: pat, doctorId: d1, branchId: main.id, minutes: 30, from: mon, till: mon, ...x });
const notes = async (user) => (await db.query(`SELECT title, body, open FROM notifications WHERE user_id = $1 AND kind = 'appt_free' ORDER BY id`, [user])).rows;
const patient = async (name) => good(await O.post(A + '/patients', { name })).id;
const cancel = async (id) => good(await O.post(`${A}/appts/${id}/status`, { v: (await card(id)).v, status: 'cancelled', reason: 'Заболел' }));
let w1, a1, user;

test('проверка полей, чужой медцентр и филиал сотрудника', async () => {
  pat = await patient('Ашот Петросян');
  bad(await wait({ till: addDays(mon, -1) }), 400, 'bad_day'); bad(await wait({ from: today, till: addDays(today, 200) }), 400, 'wait_too_far');
  bad(await wait({ fromMin: 600, toMin: 610 }), 400, 'bad_wait_hours'); bad(await wait({}, P), 404, 'patient_not_found');
  bad(await wait({ branchId: null }, R), 404, 'branch_not_found'); bad(await wait({}, R), 404, 'branch_not_found');
});

test('время находится сразу: первое свободное в удобные часы', async () => {
  a1 = good(await book(O, '10:00', { patientId: await patient('Первый'), minutes: 60 })).id;
  w1 = good(await wait({ fromMin: 600, toMin: 660 })).id;
  assert.equal((await one(w1)).offer, null, 'удобный час занят');
  bad(await wait(), 409, 'already_waiting');
  const p2 = await patient('Второй'), w2 = good(await wait({ patientId: p2, fromMin: 600, toMin: 1080 })).id, o = (await one(w2)).offer;
  assert.equal(new Date(o.at).toISOString(), at('11:00')); assert.equal(o.doctorId, d1);
  const w3 = good(await wait({ patientId: p2, doctorId: null, fromMin: 600, toMin: 660 })).id;
  assert.equal((await one(w3)).offer.doctorId, d2, 'любой врач: свободен второй');
  const lunch = good(await wait({ patientId: await patient('Обед'), fromMin: 765, toMin: 900 })).id;
  assert.equal(new Date((await one(lunch)).offer.at).toISOString(), at('14:00'), 'в перерыв не предлагаем');
  assert.deepEqual(await list(P), []); assert.equal((await list(R)).length, 0, 'ожидания другого филиала не видны');
  for (const id of [w2, w3, lunch]) good(await O.post(`${W}/${id}/remove`)); bad(await O.post(`${W}/${w2}/remove`), 404, 'wait_not_found');
});

test('отмена записи: время найдено, пациент и медцентр узнают один раз', async () => {
  user = (await db.query(`INSERT INTO users(role, status, display_name, login) VALUES('patient','active','Ашот','ashot') RETURNING id`)).rows[0].id;
  await db.query('UPDATE clinic_patients SET user_id = $2 WHERE id = $1', [pat, user]); await db.query(`UPDATE clinics SET status = 'active' WHERE user_id = $1`, [clinic]);
  await waitsTick(app); assert.equal((await notes(user)).length, 0);
  await cancel(a1); await waitsTick(app); await waitsTick(app);
  assert.equal(new Date((await one(w1)).offer.at).toISOString(), at('10:00'));
  const n = await notes(user); assert.equal(n.length, 1); assert.match(n[0].body, /10:00/); assert.equal((await notes(clinic))[0].open, 'waits');
  a1 = good(await book(O, '10:00', { patientId: await patient('Третий'), minutes: 60 })).id; await waitsTick(app);
  assert.equal((await one(w1)).offer, null, 'место снова заняли');
  await cancel(a1); await waitsTick(app); assert.equal((await notes(user)).length, 1, 'не чаще раза в час'); assert.ok((await one(w1)).offer);
});

test('запись пациента закрывает ожидание, запись на другой день нет', async () => {
  const other1 = good(await O.post(A + '/shifts', { doctorId: d1, branchId: main.id, roomId: room, from: addDays(mon, 1), start: '09:00', end: '12:00' }));
  assert.ok(other1); good(await book(O, '09:00', { at: at('09:00', addDays(mon, 1)) })); assert.ok(await one(w1));
  good(await book(O, '10:00')); assert.equal(await one(w1), undefined);
  assert.equal((await db.query('SELECT status FROM clinic_waits WHERE id = $1', [w1])).rows[0].status, 'booked');
});
