// Кабинет медцентра, этап 2: филиалы, кабинеты, смены, отсутствия, часовой пояс, доступ по филиалам, фото медцентра.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, ENV, openAlways } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, R, clinic, other, d1, d2, main, north, room;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const user = async (role, name) => {
  const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES($1,'active',$2,$3,'Ереван') RETURNING id`, [role, name, 'u' + Math.random().toString(36).slice(2, 9)])).rows[0].id;
  await db.query('INSERT INTO profiles(user_id, kind, published) VALUES($1,$2,true)', [id, role]);
  return id;
};
async function join(cid, mid, device, by) {   // by: владелец медцентра, он выдаёт ключ сотруднику; самому владельцу его выдаёт HealKap
  const key = good(by ? await by.post(`${A}/members/${mid}/key`) : await hk.post(`/api/panel/clinics/${cid}/members/${mid}/key`, { identity: 'document' })).code, c = new Client(app), k = new Authenticator();
  const s = (await c.post(A + '/activate', { key })).json;
  const f = await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' });
  assert.equal(f.status, 200, JSON.stringify(f.json));
  c.k = k; return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7));   // понедельник, до которого не меньше недели
const shifts = async (c, from = mon, days = 7) => good(await c.get(`${A}/shifts?from=${from}&days=${days}`)).shifts;

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  const mk = async (name, email) => good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email, timezone: T, currency: 'AMD', owner: { name: 'Владелец ' + name, phone: '+37499111111' } })).id;
  clinic = await mk('Линия', 'a@example.com'); other = await mk('Соседи', 'b@example.com'); await openAlways(db, clinic, other);
  O = await join(clinic, (await hk.get('/api/panel/clinics/' + clinic)).json.members[0].id, 'Кабинет директора');
  d1 = await user('doctor', 'Иван Соколов'); d2 = await user('doctor', 'Елена Орлова');
  for (const d of [d1, d2]) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d]);
});
after(async () => { await app.close(); await db.end(); });

test('филиалы: основной есть сразу и берёт адрес медцентра; пояс, названия и закрытие проверяются', async () => {
  const [m] = good(await O.get(A + '/branches')); main = m;
  assert.deepEqual([m.main, m.name, m.tz], [true, 'Основной филиал', T]);
  await db.query(`UPDATE profiles SET address = 'Туманяна 5' WHERE user_id = $1`, [clinic]);
  assert.equal(good(await O.get(A + '/branches'))[0].address, 'Туманяна 5');
  bad(await O.patch(`${A}/branches/${m.id}`, { address: 'Другой' }), 409, 'main_branch');
  bad(await O.post(`${A}/branches/${m.id}/archive`), 409, 'main_branch');
  bad(await O.post(A + '/branches', { name: 'Север', tz: 'Mars/Base' }), 400, 'bad_timezone');
  const id = good(await O.post(A + '/branches', { name: 'Север', tz: 'Europe/Moscow', address: 'Комитаса 1' })).id;
  bad(await O.post(A + '/branches', { name: 'север', tz: T }), 409, 'conflict');
  north = good(await O.get(A + '/branches')).find((b) => b.id === id);
  room = good(await O.post(`${A}/branches/${main.id}/rooms`, { name: '101' })).id;
  bad(await O.post(`${A}/branches/${main.id}/rooms`, { name: '101' }), 409, 'conflict');
  assert.deepEqual((await hk.get('/api/panel/clinics/' + clinic)).json.branches.map((b) => b.name), ['Основной филиал', 'Север'], 'панель видит те же филиалы');
});

test('смены: повтор по дням, перерыв, врач и кабинет не занимаются дважды', async () => {
  const body = { doctorId: d1, branchId: main.id, roomId: room, from: mon, until: addDays(mon, 6), dows: [1, 3], start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00' };
  assert.equal(good(await O.post(A + '/shifts', body)).created, 4);
  assert.deepEqual((await shifts(O)).map((s) => [s.day, s.from, s.to]), [[mon, '09:00', '13:00'], [mon, '14:00', '18:00'], [addDays(mon, 2), '09:00', '13:00'], [addDays(mon, 2), '14:00', '18:00']]);
  const one = { doctorId: d1, branchId: main.id, roomId: room, from: mon }, room2 = good(await O.post(`${A}/branches/${main.id}/rooms`, { name: '102' })).id;
  bad(await O.post(A + '/shifts', { ...one, roomId: null, start: '20:00', end: '21:00' }), 400, 'room_required');
  assert.equal(bad(await O.post(A + '/shifts', { ...one, start: '12:00', end: '12:30' }), 409, 'doctor_busy').day, mon);
  good(await O.post(A + '/shifts', { ...one, start: '13:00', end: '14:00' }));   // встык можно
  bad(await O.post(A + '/shifts', { ...one, doctorId: d2, roomId: room, start: '10:00', end: '11:00' }), 409, 'room_busy');
  good(await O.post(A + '/shifts', { ...one, doctorId: d2, roomId: room2, start: '10:00', end: '11:00' }));
  // Север живёт по Москве: 17:00 там это 18:00 в Ереване, а 16:00 ещё занято.
  bad(await O.post(A + '/shifts', { ...one, branchId: north.id, roomId: null, start: '16:00', end: '17:00' }), 409, 'doctor_busy');
  good(await O.post(A + '/shifts', { ...one, branchId: north.id, roomId: null, start: '17:00', end: '19:00' }));
  bad(await O.post(A + '/shifts', { ...one, start: '11:00', end: '10:00' }), 400, 'bad_schedule');
  bad(await O.post(A + '/shifts', { ...one, from: addDays(today, -1), start: '10:00', end: '11:00' }), 400, 'bad_day');
  bad(await O.post(A + '/shifts', { ...one, branchId: north.id, roomId: room, start: '20:00', end: '21:00' }), 400, 'room_not_found');
});

test('два администратора одновременно: место достаётся одному', async () => {
  const day = addDays(mon, 4), b = { doctorId: d2, branchId: main.id, roomId: room, from: day, start: '09:00', end: '12:00' };
  const r = await Promise.all(Array.from({ length: 6 }, () => O.post(A + '/shifts', b)));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409, 409, 409, 409, 409]);
});

test('правка, удаление и копирование недели', async () => {
  const s = (await shifts(O)).find((x) => x.doctorId === d2 && x.day === addDays(mon, 4));
  good(await O.patch(`${A}/shifts/${s.id}`, { start: '10:00', end: '13:00', roomId: room }));
  assert.deepEqual((await shifts(O)).filter((x) => x.id === s.id).map((x) => [x.from, x.to, x.roomId]), [['10:00', '13:00', room]]);
  const n = (await shifts(O)).filter((x) => x.branchId === main.id).length;
  assert.deepEqual(good(await O.post(A + '/shifts/copy', { branchId: main.id, from: mon, weeks: 2 })), { created: n * 2, skipped: 0 });
  assert.deepEqual(good(await O.post(A + '/shifts/copy', { branchId: main.id, from: mon, weeks: 1 })), { created: 0, skipped: n }, 'второй раз занято');
  good(await O.req('DELETE', `${A}/shifts/${s.id}`));
  assert.ok(!(await shifts(O)).some((x) => x.id === s.id));
  bad(await O.post(`${A}/rooms/${room}/archive`), 409, 'room_in_use');
  bad(await O.post(`${A}/branches/${north.id}/archive`), 409, 'branch_in_use');
});

test('отпуск не удаляет смены и не ставится дважды', async () => {
  const n = (await shifts(O)).length, b = { doctorId: d1, kind: 'vacation', from: mon, to: addDays(mon, 3) };
  const { id } = good(await O.post(A + '/absences', b));
  bad(await O.post(A + '/absences', { ...b, kind: 'sick' }), 409, 'absence_exists');
  const r = good(await O.get(`${A}/shifts?from=${mon}&days=7`));
  assert.equal(r.shifts.length, n); assert.deepEqual(r.absences.map((a) => [a.kind, a.from]), [['vacation', mon]]);
  good(await O.req('DELETE', `${A}/absences/${id}`));
});

test('сотрудник видит и меняет только свои филиалы', async () => {
  await unlock(O);
  const mid = good(await O.post(A + '/members', { name: 'Главврач Севера', post: 'chief', branchIds: [north.id] })).id;
  bad(await O.post(A + '/members', { name: 'Чужой', role: 'admin', branchIds: [other] }), 404, 'branch_not_found');
  R = await join(clinic, mid, 'Север', O);
  assert.deepEqual(good(await R.get(A + '/branches')).map((b) => b.name), ['Север']);
  const list = await shifts(R), hidden = list.filter((s) => !s.branchId);
  assert.ok(hidden.length && hidden.every((s) => s.id === null && s.roomId === null), 'о других филиалах известно только, что врач занят');
  assert.ok(hidden.every((s) => s.at === momentOf(s.day, toMin(s.from), T).toISOString()), 'момент начала точный и для чужого пояса');
  bad(await R.post(A + '/shifts', { doctorId: d2, branchId: main.id, from: mon, start: '20:00', end: '21:00' }), 404, 'branch_not_found');
  const foreign = (await shifts(O)).find((s) => s.branchId === main.id);
  bad(await R.req('DELETE', `${A}/shifts/${foreign.id}`), 404);
  good(await R.post(A + '/shifts', { doctorId: d2, branchId: north.id, from: mon, start: '20:00', end: '21:00' }));
  bad(await R.post(A + '/branches', { name: 'Юг', tz: T }), 403, 'missing_permission');
  await db.query('DELETE FROM clinic_shifts WHERE branch_id = $1', [north.id]);
  bad(await O.post(`${A}/branches/${north.id}/archive`), 409, 'branch_has_staff');
});

test('чужой медцентр закрыт; ушедший врач теряет будущие смены', async () => {
  const P = await join(other, (await hk.get('/api/panel/clinics/' + other)).json.members[0].id, 'Соседи');
  const s = (await shifts(O))[0];
  assert.equal((await shifts(P)).length, 0);
  bad(await P.req('DELETE', `${A}/shifts/${s.id}`), 404); bad(await P.patch(`${A}/branches/${main.id}`, { name: 'Взлом' }), 404);
  bad(await P.patch(`${A}/rooms/${room}`, { name: 'Взлом' }), 404); bad(await P.post(A + '/shifts', { doctorId: d1, branchId: main.id, from: mon, start: '06:00', end: '07:00' }), 404);
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, d1]);
  assert.ok(!(await shifts(O, mon, 28)).some((x) => x.doctorId === d1));
});

test('график считается в поясе медцентра, журнал ведётся', async () => {
  await db.query('DELETE FROM doctor_schedules WHERE user_id = $1', [clinic]);   // обычные часы: с 9 до 18
  await db.query(`UPDATE clinics SET timezone = 'Asia/Tokyo' WHERE user_id = $1`, [clinic]);
  const r = good(await O.get('/clinic/api/app/schedule')); assert.equal(r.tz, 'Asia/Tokyo'); assert.equal(r.today, localDay(new Date(), 'Asia/Tokyo'));
  const slot = good(await O.get(`/clinic/api/app/schedule/calendar?from=${mon}&days=1`)).days[0].slots[0];
  assert.deepEqual([slot.t, slot.at], ['09:00', momentOf(mon, 540, 'Asia/Tokyo').toISOString()]);
  // Пациент видит время приёма по часам медцентра, и в списке записей, и в окне отзыва.
  const phone = '+37499700077', P = new Client(app);
  good(await P.post('/api/app/auth/sms/verify', { phone, code: '123456' }));
  await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status) SELECT $1, id, date_trunc('day', now()) - interval '9 hours', 30, '', 'offline', 'confirmed' FROM users WHERE phone_hash = $2`, [clinic, hmac(ENV.HK_HMAC_KEY, phone)]);
  const mine = good(await P.get('/api/app/appointments'))[0], due = good(await P.get('/api/app/reviews/due')).items[0];
  assert.deepEqual([mine.day, mine.t], [localDay(new Date(mine.at), 'Asia/Tokyo'), '00:00']); assert.deepEqual([due.day, due.t], [mine.day, '00:00']);
  const acts = new Set((await db.query('SELECT action FROM clinic_audit WHERE clinic_id = $1', [clinic])).rows.map((x) => x.action));
  for (const a of ['branch.create', 'room.create', 'shift.create', 'shift.edit', 'shift.delete', 'shift.copy', 'absence.create', 'absence.delete']) assert.ok(acts.has(a), a);
});

test('фото медцентра из кабинета уходит на проверку; без права нельзя', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const put = (c) => app.inject({ method: 'POST', url: '/clinic/api/app/me/avatar', headers: { 'content-type': 'application/octet-stream', 'x-hk-csrf': '1', origin: 'https://healk.site', host: 'healk.site', cookie: Object.entries(c.jar).map(([k, v]) => k + '=' + v).join('; ') }, payload: png });
  assert.equal((await put(R)).statusCode, 403);
  const r = await put(O); assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().pending, true);
  assert.equal(good(await O.get('/clinic/api/app/me/profile-change')).request.photo, true);
});
