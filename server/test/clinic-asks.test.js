// Врач на телефоне: где приём, прошедшие приёмы, просьба перенести запись, закрытое окно или день видит администратор филиала.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, ENV, openAlways } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, R, P, D, D2, clinic, other, d1, d2, main, north, room, pat, appt;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7));
const at = (hm, day = mon) => momentOf(day, toMin(hm), T).toISOString();
const asks = async (c = O, q = '') => good(await c.get(A + '/asks' + q));
const told = async (id, kind = 'appt_ask') => (await db.query('SELECT title, body, open FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY id', [id, kind])).rows;
async function join(cid, mid, by) {
  const key = good(by ? await by.post(`${A}/members/${mid}/key`) : await hk.post(`/api/panel/clinics/${cid}/members/${mid}/key`, { identity: 'document' })).code, c = new Client(app), k = new Authenticator();
  const s = (await c.post(A + '/activate', { key })).json;
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device: 'ПК', terms: true, phone: '+37477123456' }));
  c.k = k; return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  const mk = async (name, email) => good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email, timezone: T, currency: 'AMD', owner: { name: 'Владелец ' + name, phone: '+37499111111' } })).id;
  clinic = await mk('Альфа', 'a@clinic.am'); other = await mk('Бета', 'b@clinic.am'); await openAlways(db, clinic, other);
  const own = async (cid) => join(cid, good(await hk.get('/api/panel/clinics/' + cid)).members[0].id);
  O = await own(clinic); P = await own(other);
  for (const id of [clinic, other]) { await db.query("UPDATE clinics SET status = 'active' WHERE user_id = $1", [id]); await db.query("UPDATE users SET status = 'active' WHERE id = $1", [id]); }
  const doc = async (name, phone) => { const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role: 'doctor' })); const id = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id; await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]); return [c, id]; };
  [D, d1] = await doc('Анна', '+37499700021'); [D2, d2] = await doc('Борис', '+37499700022');
  for (const [c, d] of [[clinic, d1], [clinic, d2], [other, d1]]) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [c, d]);
  main = good(await O.get(A + '/branches'))[0].id; await unlock(O);
  north = good(await O.post(A + '/branches', { name: 'Север', address: 'Северная, 1', tz: T })).id;
  room = good(await O.post(`${A}/branches/${main}/rooms`, { name: '101' })).id; const second = good(await O.post(`${A}/branches/${main}/rooms`, { name: '102' })).id;
  const shift = (doctorId, branchId, day, start, end, roomId) => O.post(A + '/shifts', { doctorId, branchId, from: day, start, end, ...(roomId ? { roomId } : {}) });
  good(await shift(d1, main, mon, '09:00', '13:00', room)); good(await shift(d1, north, mon, '14:00', '18:00')); good(await shift(d2, main, mon, '09:00', '13:00', second));
  await unlock(O);
  const id = good(await O.post(A + '/members', { name: 'Стойка', post: 'reception', branchIds: [north] })).id; R = await join(clinic, id, O);
  pat = good(await O.post(A + '/patients', { name: 'Иван Петров', phone: '+37499700088' })).id;
  appt = good(await O.post(A + '/appts', { doctorId: d1, branchId: main, at: at('10:00'), minutes: 30, patientId: pat })).id;
});
after(async () => { await app.close(); await db.end(); });
const cal = async (c = D) => good(await c.get(`/api/app/schedule/calendar?from=${mon}&days=1`));
const slot = async (hm) => (await cal()).days[0].slots.find((s) => s.at === at(hm));

test('в графике врача видно медцентр, филиал, адрес, кабинет и ждёт ли запись; телефона пациента нет', async () => {
  const c = await cal(); assert.deepEqual(c.clinics.map((x) => x.name).sort(), ['Альфа', 'Бета']); assert.equal(c.managed, true);
  const b = await slot('10:00'); assert.equal(b.status, 'booked'); assert.equal(b.clinic, clinic); assert.equal(b.room, '101'); assert.equal(b.appt.wait, true);
  const n = await slot('15:00'); assert.equal(n.status, 'free'); assert.equal(n.place, 'Север, Северная, 1'); assert.equal(n.room, '');
  assert.ok(!JSON.stringify(c).includes('700088'));
  good(await O.post(`${A}/appts/${appt}/status`, { v: good(await O.get(`${A}/appts/${appt}`)).v, status: 'confirmed' })); assert.equal((await slot('10:00')).appt.wait, false);
});

test('врач просит перенести: только в свою смену и свободное время, видит администратор нужных филиалов', async () => {
  const url = `/api/app/appointments/${appt}/ask-move`;
  bad(await D2.post(url, { at: at('11:00') }), 404); bad(await D.post(url, { at: at('13:15') }), 409, 'slot_unavailable'); bad(await D.post(url, { at: at('12:45') }), 409, 'slot_unavailable');
  bad(await D.post(url, { at: at('10:00') }), 409, 'slot_unavailable'); bad(await D.post(url, { at: new Date(Date.now() - 864e5).toISOString() }), 409, 'slot_unavailable');
  good(await D.post(url, { at: at('15:00') }));
  assert.equal(new Date((await slot('10:00')).appt.ask).toISOString(), at('15:00'));
  const [k] = await asks(); assert.equal(k.kind, 'move'); assert.equal(k.branchId, north); assert.equal(k.appt.patient, 'Иван Петров'); assert.equal(k.appt.branchId, main);
  assert.deepEqual(await asks(R), [], 'запись в другом филиале'); assert.deepEqual(await asks(P), []); bad(await R.post(`${A}/asks/${k.id}/close`), 404, 'ask_not_found'); bad(await P.post(`${A}/asks/${k.id}/close`), 404, 'ask_not_found');
  assert.equal((await told(clinic))[0].title, 'Врач просит перенести запись');
  good(await D.post(url, { at: at('11:00') })); assert.deepEqual((await asks()).map((x) => new Date(x.at).toISOString()), [at('11:00')], 'новая просьба вместо прежней');
  assert.equal((await asks(O, `?branch=${main}`)).length, 1); assert.equal((await asks(O, `?branch=${north}`)).length, 0);
  good(await D.post(url + '/cancel')); assert.deepEqual(await asks(), []); assert.equal((await slot('10:00')).appt.ask, undefined);
});

test('отказ врач видит, перенос закрывает просьбу сам', async () => {
  const url = `/api/app/appointments/${appt}/ask-move`; good(await D.post(url, { at: at('11:00') }));
  good(await O.post(`${A}/asks/${(await asks())[0].id}/close`)); assert.equal((await told(d1)).at(-1).title, 'Медцентр оставил прежнее время записи');
  good(await D.post(url, { at: at('16:00') })); const [k] = await asks();
  good(await O.patch(`${A}/appts/${appt}`, { v: k.appt.v, branchId: k.branchId, at: k.at, reason: 'Просьба врача' })); assert.deepEqual(await asks(), []);
  const s = await slot('16:00'); assert.equal(s.status, 'booked'); assert.equal(s.place, 'Север, Северная, 1');
  assert.deepEqual(good(await O.get(`${A}/appts/${appt}`)).log.map((l) => l.action).filter((x) => /ask|move/.test(x)), ['move', 'ask', 'ask_no', 'ask', 'ask', 'ask']);
});

test('врач медцентра свой график только видит; прежние закрытия не прячут часы, медцентр видит их как просьбы', async () => {
  for (const r of [D.put('/api/app/schedule/rules', { rules: {} }), D.put(`/api/app/schedule/days/${mon}`, { off: true }), D.post(`/api/app/schedule/days/${mon}/reset`), D.post('/api/app/schedule/blocks', { at: at('14:00'), on: true })]) bad(await r, 403, 'clinic_schedule');
  good(await D.get('/api/app/schedule'));
  await db.query('INSERT INTO doctor_schedule_days(user_id, day, off) VALUES($1,$2,true)', [d1, mon]); await db.query('INSERT INTO doctor_slot_blocks(user_id, starts_at) VALUES($1,$2)', [d1, at('14:00')]);
  assert.equal((await slot('14:00')).status, 'free'); assert.equal((await cal()).days[0].off, false);
  const add = (branch, kind, x = null) => db.query('INSERT INTO clinic_asks(clinic_id, branch_id, doctor_id, kind, at, day) VALUES($1,$2,$3,$4,$5,$6)', [clinic, branch, d1, kind, x, mon]);
  await add(north, 'window', at('14:00')); await add(north, 'day'); await add(main, 'day');
  assert.deepEqual((await asks()).map((x) => [x.kind, x.left]).sort(), [['day', 0], ['day', 1], ['window', 0]]); assert.equal((await asks(R)).length, 2); assert.deepEqual(await asks(P), []);
  for (const k of await asks()) good(await O.post(`${A}/asks/${k.id}/close`)); assert.deepEqual(await asks(), []);
});

test('прошедшие приёмы: свои, по страницам, без отменённых; после ухода из медцентра их нет', async () => {
  const add = (h, status, x = {}) => db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, kind, status, clinic_id, clinic_patient_id, branch_id, room_id) VALUES($1,NULL,now() - make_interval(hours => $2),30,'offline',$3,$4,$5,$6,$7)`, [d1, h, status, clinic, pat, main, room]);
  for (let i = 0; i < 32; i++) await add(24 + i, 'done');
  await add(5, 'no_show'); await add(6, 'cancelled'); await add(7, 'confirmed');
  const url = '/api/app/schedule/past', p = good(await D.get(url)); assert.equal(p.items.length, 30); assert.equal(p.more, true);
  assert.deepEqual(p.items.slice(0, 3).map((x) => x.missed), [true, false, false]); assert.equal(p.items[0].room, '101'); assert.equal(p.items[0].clinic, 'Альфа'); assert.ok(!JSON.stringify(p).includes('700088'));
  const q = good(await D.get(`${url}?before=${encodeURIComponent(p.items.at(-1).at)}`)); assert.equal(q.items.length, 4); assert.equal(q.more, false);
  assert.equal(good(await D.get(`${url}?clinic=${other}`)).items.length, 0); assert.equal(good(await D2.get(url)).items.length, 0); bad(await O.get(url), 403);
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, d1]); assert.equal(good(await D.get(url)).items.length, 0);
});
