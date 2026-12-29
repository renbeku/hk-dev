// Кабинет медцентра, этап 2, часть 2: записи к врачам по сменам, пациенты без аккаунта, история, права, связь с приложением и панелью.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, ENV, openAlways } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { matcher } from '../src/patient-filter.js';
import { purgeUser } from '../src/purge.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, R, P, clinic, other, d1, d2, main, north, room, room2, pat, first, rId;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', PHONE = '+37499700088';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7));
const at = (hm, day = mon) => momentOf(day, toMin(hm), T).toISOString();
const book = (c, hm, x = {}) => c.post(A + '/appts', { doctorId: d1, branchId: main.id, at: at(hm), minutes: 30, patientId: pat, ...x });
const card = async (id, c = O) => good(await c.get(`${A}/appts/${id}`));
const status = async (id, s, x = {}, c = O) => c.post(`${A}/appts/${id}/status`, { v: (await card(id)).v, status: s, ...x });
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
  rId = good(m).id; R = await join(clinic, rId, 'Стойка', O);
});
after(async () => { await app.close(); await db.end(); });

test('пациент без аккаунта: телефон зашифрован, поиск по имени и номеру, чужой медцентр не видит', async () => {
  const before = (await db.query('SELECT count(*)::int n FROM users')).rows[0].n;
  pat = good(await O.post(A + '/patients', { name: 'Иван 50% Петров', phone: PHONE, birth: '1980-05-01' })).id;
  assert.equal((await db.query('SELECT count(*)::int n FROM users')).rows[0].n, before, 'аккаунт не создаётся');
  const row = (await db.query('SELECT * FROM clinic_patients WHERE id = $1', [pat])).rows[0];
  for (const k of ['phone_enc', 'birth_enc']) assert.match(row[k], /^fk1\./);
  // Ищем значения целиком: короткие цифры случайно встречаются в номерах, хешах и шифротексте.
  assert.ok(!JSON.stringify(row).includes(PHONE.slice(1)) && !JSON.stringify(row).includes('1980-05-01'));
  for (const q of ['петров', '50%', PHONE, '+374 99 700088']) assert.equal(good(await O.get(`${A}/patients?q=${encodeURIComponent(q)}`))[0]?.phone, PHONE, q);
  assert.equal(good(await O.get(`${A}/patients?q=${encodeURIComponent('5_%')}`)).length, 0);
  const c = good(await O.get(`${A}/patients/${pat}`)); assert.equal(c.birth, '1980-05-01'); assert.deepEqual(c.appts, []);
  assert.equal(good(await P.get(A + '/patients')).length, 0); bad(await P.get(`${A}/patients/${pat}`), 404);
  bad(await O.post(A + '/patients', { name: 'Кто-то', birth: addDays(today, 3) }), 400, 'bad_birth');
});

test('запись только в смену, без пересечений врача и кабинета; кабинет берётся из смены', async () => {
  first = good(await book(O, '10:00', { service: 'Консультация', price: 1500000, discount: 500000, comment: 'Просил окно', source: 'phone' })).id;
  const c = await card(first);
  assert.deepEqual([c.status, c.roomId, c.price, c.discount, c.currency, c.comment, c.source, c.member], ['new', room, 1500000, 500000, 'AMD', 'Просил окно', 'phone', 'Владелец Альфа']);
  assert.ok(!(await db.query('SELECT comment_enc FROM appointments WHERE id = $1', [first])).rows[0].comment_enc.includes('Просил'));
  bad(await book(O, '10:15'), 409, 'doctor_busy'); bad(await book(O, '09:45'), 409, 'doctor_busy');
  bad(await book(O, '08:30'), 409, 'out_of_shift'); bad(await book(O, '12:45'), 409, 'out_of_shift'); bad(await book(O, '17:45'), 409, 'out_of_shift');
  bad(await book(O, '10:00', { doctorId: d2, roomId: room }), 409, 'room_busy');
  good(await book(O, '10:30')); good(await book(O, '10:00', { doctorId: d2 }));
  bad(await book(O, '11:00', { price: 1, discount: 2 }), 400, 'bad_discount'); bad(await book(O, '10:00', { at: at('10:00', addDays(today, -1)), roomId: room }), 400, 'bad_day');
  bad(await O.post(A + '/appts', { doctorId: d1, branchId: main.id, at: at('11:00'), minutes: 30 }), 400, 'patient_required');
});

test('двое записывают на одно время одновременно: проходит один', async () => {
  const r = await Promise.all([1, 2, 3, 4].map(() => book(O, '15:00')));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409, 409, 409]);
});

test('перенос: нужна причина, чужая правка не затирается, история ведётся', async () => {
  const v = (await card(first)).v, url = `${A}/appts/${first}`;
  bad(await O.patch(url, { v, at: at('16:00') }), 400, 'reason_required');
  bad(await O.patch(url, { v, at: at('15:00'), reason: 'Просьба' }), 409, 'doctor_busy');
  good(await O.patch(url, { v, at: at('16:00'), doctorId: d2, minutes: 45, reason: 'Просьба пациента' }));
  bad(await O.patch(url, { v, service: 'Другая' }), 409, 'changed');
  const c = await card(first); assert.deepEqual([c.doctorId, c.minutes, c.roomId], [d2, 45, room2]);
  assert.deepEqual([c.log[0].action, c.log[0].reason, c.log[0].before.doctor, c.log[0].after.doctor], ['move', 'Просьба пациента', 'Dr Анна', 'Dr Борис']);
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM clinic_appt_log')).rows).includes('Просьба'));
  good(await O.patch(url, { v: c.v, service: 'Осмотр' })); assert.equal((await card(first)).log[0].action, 'edit');
});

test('статусы: до дня приёма не «прибыл», отмена с причиной и навсегда', async () => {
  good(await status(first, 'confirmed')); bad(await status(first, 'arrived'), 409, 'too_early'); bad(await status(first, 'no_show'), 409, 'too_early');
  bad(await status(first, 'cancelled'), 400, 'reason_required'); good(await status(first, 'cancelled', { reason: 'Заболел' }));
  bad(await status(first, 'confirmed'), 409, 'appt_closed'); bad(await O.patch(`${A}/appts/${first}`, { v: (await card(first)).v, service: 'x' }), 409, 'appt_closed');
  const id = good(await book(O, '16:00', { doctorId: d2 })).id;   // время отменённой записи свободно
  await db.query(`UPDATE appointments SET starts_at = now() - interval '5 minutes' WHERE id = $1`, [id]);
  for (const s of ['arrived', 'started', 'no_show', 'arrived', 'done']) good(await status(id, s));
  bad(await status(id, 'arrived'), 409, 'appt_closed');
  assert.equal(good(await O.get(`${A}/patients?q=петров`.replace('петров', encodeURIComponent('петров'))))[0].visits, 1);
});

test('права: филиал, телефон и чужой медцентр', async () => {
  assert.equal(good(await R.get(`${A}/appts?from=${mon}&days=1`)).appts.length, 0);
  assert.ok(good(await R.get(`${A}/appts?from=${mon}&days=1`)).busy.every((x) => Object.keys(x).sort().join() === 'at,doctorId,minutes'));
  bad(await book(R, '11:30'), 404, 'branch_not_found'); bad(await R.get(`${A}/appts/${first}`), 404);
  bad(await R.get(`${A}/patients/${pat}`), 403, 'missing_permission'); assert.deepEqual(good(await R.get(A + '/patients')), []);
  // Пациент другого филиала: по фамилии не виден, при записи находится по целому телефону, номер скрыт.
  const find = async (s) => good(await R.get(`${A}/patients?q=${encodeURIComponent(s)}`));
  assert.deepEqual([await find('Петров'), await find(PHONE)], [[], []]); assert.deepEqual(good(await R.get(`${A}/patients?book=true&q=${encodeURIComponent('Петров')}`)), []);
  const hit = good(await R.get(`${A}/patients?book=true&q=${encodeURIComponent(PHONE)}`))[0]; assert.ok(hit.id === pat && hit.phone.includes('*') && hit.visits === undefined);
  bad(await P.get(`${A}/appts/${first}`), 404); bad(await P.post(A + '/appts', { doctorId: d1, branchId: main.id, at: at('11:30'), minutes: 30, patientId: pat }), 404);
  const pb = good(await P.get(A + '/branches'))[0].id;
  good(await P.post(A + '/shifts', { doctorId: d1, branchId: pb, from: mon, start: '09:00', end: '18:00' }));
  bad(await P.post(A + '/appts', { doctorId: d1, branchId: pb, at: at('11:30'), minutes: 30, patientId: pat }), 404, 'patient_not_found');
  // Врач занят в первом медцентре: второй записать не может и видит только «занято».
  bad(await P.post(A + '/appts', { doctorId: d1, branchId: pb, at: at('15:00'), minutes: 30, patient: { name: 'Чужой' } }), 409, 'doctor_busy');
  const x = good(await P.get(`${A}/appts?from=${mon}&days=1`)); assert.equal(x.appts.length, 0); assert.ok(x.busy.length > 0 && !JSON.stringify(x).includes('Петров'));
  assert.equal((await db.query(`SELECT count(*)::int n FROM clinic_patients WHERE name = 'Чужой'`)).rows[0].n, 0, 'при отказе пациент не остаётся');
});

test('смену с записями не убрать, отсутствие сообщает о записях, номер изменений растёт', async () => {
  const rev = async () => BigInt(good(await O.get(A + '/rev')).rev), was = await rev();
  const s = good(await O.get(`${A}/shifts?from=${mon}&days=1`)).shifts.find((x) => x.doctorId === d1 && x.from === '14:00' && x.branchId === main.id);
  assert.equal(bad(await O.req('DELETE', `${A}/shifts/${s.id}`), 409, 'shift_has_appts').count, 1);
  bad(await O.patch(`${A}/shifts/${s.id}`, { start: '16:00', end: '18:00' }), 409, 'shift_has_appts');
  assert.equal(await rev(), was, 'отказ ничего не меняет');
  const a = good(await O.post(A + '/absences', { doctorId: d1, kind: 'sick', from: mon, to: mon })); assert.equal(a.appts, 2);
  bad(await book(O, '11:30'), 409, 'out_of_shift'); good(await O.req('DELETE', `${A}/absences/${a.id}`)); assert.ok(await rev() > was);
});

test('пациент с аккаунтом: запись видна в приложении и у врача, отмена доходит до медцентра, переносит медцентр', async () => {
  const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone: '+37499700099', code: '123456' }));
  const uid = (await db.query(`UPDATE users SET login = 'mariam', display_name = 'Мариам', dm_policy = 'all' WHERE phone_hash = $1 RETURNING id`, [hmac(ENV.HK_HMAC_KEY, '+37499700099')])).rows[0].id;
  bad(await book(O, '11:30', { patientId: undefined, patient: { name: 'Кто', nick: 'nobody' } }), 404, 'user_not_found');
  const id = good(await book(O, '11:30', { patientId: undefined, patient: { name: 'Мариам С.', nick: '@Mariam' } })).id;
  bad(await O.post(A + '/patients', { name: 'Ещё раз', nick: 'mariam' }), 409, 'patient_exists');
  const mine = good(await c.get('/api/app/appointments'))[0]; assert.deepEqual([mine.id, mine.t, mine.clinic, mine.status], [id, '11:30', 'Альфа', 'booked']);
  assert.ok(good(await c.get('/api/app/notifications')).items.some((n) => n.title === 'Новая запись'));
  // Панель видит ту же запись. Имя пациента без аккаунта HealKap не показывает.
  const rec = good(await hk.get('/api/panel/records')); assert.equal(rec.find((x) => x.id === id).clinic_name, 'Альфа');
  assert.ok(rec.some((x) => x.patient_name === 'Пациент без аккаунта') && !JSON.stringify(rec).includes('Петров'));
  bad(await c.post(`/api/app/appointments/${id}/move`, { at: at('12:00') }), 409, 'clinic_booking');
  good(await c.post(`/api/app/appointments/${id}/cancel`, {}));
  const k = await card(id); assert.equal(k.status, 'cancelled'); assert.match(k.log[0].who, /^Пациент/);
  assert.ok(good(await O.get('/clinic/api/app/notifications')).items.some((n) => n.title === 'Пациент отменил запись'));
  // Аккаунт стёрт: личные записи исчезают, учёт медцентра остаётся без связи с аккаунтом.
  await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, kind) VALUES($1,$2,now(),'online')`, [d2, uid]);
  await purgeUser(db, uid);
  assert.equal((await db.query('SELECT patient_id FROM appointments WHERE id = $1', [id])).rows[0].patient_id, null);
});

test('журнал медцентра: действия с записями и пациентами', async () => {
  const acts = new Set((await db.query('SELECT action FROM clinic_audit WHERE clinic_id = $1', [clinic])).rows.map((x) => x.action));
  for (const a of ['patient.create', 'appt.create', 'appt.edit', 'appt.move', 'appt.status', 'appt.cancel']) assert.ok(acts.has(a), a);
});

test('запись из приложения: пациент выбирает врача медцентра, время берётся из смен, запись видна в кабинете', async () => {
  const mk = async (phone) => { const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456' })).status, 200);
    return { c, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id }; };
  const A1 = await mk('+37499700191'), A2 = await mk('+37499700192');
  await db.query("UPDATE users SET display_name = 'Арам' WHERE id = $1", [A1.id]);
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [other, d1]);
  for (const d of [d1, d2, clinic]) await db.query("INSERT INTO profiles(user_id, kind, nick) VALUES($1,$2,$3) ON CONFLICT (user_id) DO NOTHING", [d, d === clinic ? 'clinic' : 'doctor', 'n' + d.slice(0, 8)]);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2),($1,$3) ON CONFLICT DO NOTHING', [clinic, d1, d2]);
  const day = addDays(mon, 8);
  for (const [doctorId, r] of [[d1, room2], [d2, room]]) await O.post(A + '/shifts', { doctorId, branchId: main.id, roomId: r, from: day, start: '09:00', end: '12:00' });
  const url = (d, from = day) => `/api/app/doctors/${d}/slots?from=${from}&days=1`, get = async (d, c = A1.c) => good(await c.get(url(d)));
  assert.equal((await get(d2)).reason, 'not_connected', 'HealKap ещё не подтвердил медцентр');
  await db.query("UPDATE clinics SET status = 'active' WHERE user_id = $1", [clinic]);
  assert.equal((await get(clinic)).reason, 'choose_doctor'); bad(await A1.c.post('/api/app/appointments', { doctorId: clinic, at: at('10:00', day) }), 409, 'choose_doctor');
  const dir = good(await A1.c.get('/api/app/directory')).find((x) => x.id === clinic);
  if (dir) { assert.equal(dir.cabinet, true); assert.ok(dir.staff.includes(d2)); }

  const free = (await get(d2)).days[0].slots.filter((x) => x.free).map((x) => x.t);
  assert.deepEqual(free, ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'], 'время из смены, а не из личного графика');
  bad(await A1.c.post('/api/app/appointments', { doctorId: d2, at: at('15:00', day) }), 409, 'slot_unavailable');
  bad(await A1.c.post('/api/app/appointments', { doctorId: d2, clinicId: other, at: at('10:00', day) }), 409, 'not_connected');
  const id = good(await A1.c.post('/api/app/appointments', { doctorId: d2, clinicId: clinic, at: at('10:00', day), service: 'Осмотр' })).id;
  bad(await A2.c.post('/api/app/appointments', { doctorId: d2, at: at('10:00', day) }), 409, 'slot_unavailable');
  const c = await card(id); assert.deepEqual([c.source, c.status, c.patient.name, c.service, c.roomId], ['app', 'new', 'Арам', 'Консультация', room]);
  bad(await book(O, '11:30', { at: at('11:30', day), roomId: room }), 409, 'room_busy');   // в этом кабинете в это время принимает другой врач
  await db.query('UPDATE appointments SET room_id = $2 WHERE id = $1', [good(await book(O, '11:30', { at: at('11:30', day), roomId: room2 })).id, room]);   // такая запись могла остаться с прежних времён
  assert.ok(!(await get(d2)).days[0].slots.some((x) => x.t === '11:30'), 'кабинет занят другим врачом');
  const own = good(await A1.c.get('/api/app/appointments'))[0]; assert.deepEqual([own.clinic, own.movable, own.status], ['Альфа', false, 'booked']);
  bad(await A1.c.post('/api/app/appointments', { doctorId: d2, at: at('11:00', day) }), 409, 'already_booked');   // к одному врачу одна предстоящая запись
  good(await A2.c.post('/api/app/appointments', { doctorId: d2, at: at('11:00', day) }));
  assert.equal((await db.query('SELECT count(*)::int n FROM clinic_patients WHERE clinic_id = $1 AND user_id = $2', [clinic, A1.id])).rows[0].n, 1, 'пациент в базе один раз');
  assert.ok(good(await O.get(`${A}/appts?from=${day}`)).appts.some((x) => x.id === id));
  good(await O.patch(`${A}/appts/${id}`, { v: c.v, source: 'app', service: 'Приём' }));
  const n = await db.query("SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND title = 'Новая запись ждёт подтверждения'", [clinic]); assert.equal(n.rows[0].n, 2);

  // Медцентр выключил запись или врача отключили: новых записей нет, прежние остаются.
  await db.query("INSERT INTO account_feature_overrides(user_id, feature_key, value) VALUES($1,'booking','false')", [clinic]);
  assert.equal((await get(d2)).booking, false); bad(await A2.c.post('/api/app/appointments', { doctorId: d2, at: at('09:00', day) }), 403, 'booking_off');
  await db.query("DELETE FROM account_feature_overrides WHERE user_id = $1", [clinic]); assert.equal((await get(d2)).booking, true);
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, d2]);
  assert.equal((await get(d2)).reason, 'not_connected'); assert.equal(good(await A1.c.get('/api/app/appointments')).filter((x) => x.status === 'booked').length, 1);
});

test('данные аккаунта: только с разрешения пациента при записи, с 16 лет, отзыв закрывает сразу', async () => {
  const VER = '2026-12-28', yes = { clinicId: clinic, version: VER, lang: 'ru' }, day = addDays(mon, 15);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [clinic, d2]);
  good(await O.post(A + '/shifts', { doctorId: d2, branchId: main.id, roomId: room2, from: day, start: '09:00', end: '18:00' }));
  const mk = async (phone, login, birth) => { const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone, code: '123456' }));
    const id = (await db.query(`UPDATE users SET login = $2, display_name = $2, dm_policy = 'all', birth = $3, sex = 'Женский', city = 'Гюмри' WHERE phone_hash = $1 RETURNING id`, [hmac(ENV.HK_HMAC_KEY, phone), login, birth])).rows[0].id; return { c, id }; };
  const N = await mk('+37499700301', 'nare', '1990-03-05'), K = await mk('+37499700302', 'karen', addDays(today, -15 * 365)), S = await mk('+37499700303', 'sona', '1985-07-07');
  const row = async (login) => good(await O.post(A + '/patients/search', { q: login }))[0], slots = async (c) => good(await c.get(`/api/app/doctors/${d2}/slots?from=${day}&days=1`));
  const reserve = (c, hm, x = {}) => c.post('/api/app/appointments', { doctorId: d2, at: at(hm, day), ...x });

  // Сотрудник сам привязал аккаунт по нику: ни в карточке, ни в списке, ни в отборе данных нет.
  const linked = good(await O.post(A + '/patients', { name: 'Сона', nick: 'sona' })).id;
  const s1 = good(await O.get(`${A}/patients/${linked}`)); assert.deepEqual([s1.birth, s1.sex, s1.city, s1.fromAccount], ['', '', '', []]);
  assert.equal(good(await O.post(A + '/patients/search', { birthday: '7' })).length, 0);
  assert.ok(!good(await O.get(A + '/patients/cities')).some((x) => x.name === 'Gyumri'));

  // Записался без галочки: запись есть, данных нет. С галочкой: видно и помечено, что из аккаунта.
  assert.equal((await slots(N.c)).share.name, 'Альфа'); const plain = good(await reserve(N.c, '09:00')).id; assert.equal((await row('nare')).birth, '');
  good(await N.c.post(`/api/app/appointments/${plain}/cancel`));   // к одному врачу одна предстоящая запись
  bad(await reserve(N.c, '09:30', { share: { ...yes, version: addDays(today, 400) } }), 400, 'consent_required');
  good(await reserve(S.c, '14:30', { share: { ...yes, clinicId: other } })); assert.equal((await row('sona')).birth, '', 'галочка была для другого медцентра');
  const shared = good(await reserve(N.c, '09:30', { share: yes })).id;
  const n = await row('nare'); assert.deepEqual([n.birth, n.sex, n.city, n.fromAccount], ['1990-03-05', 'Женский', 'Gyumri', ['birth', 'sex', 'city']]);
  assert.equal((await slots(N.c)).share, undefined, 'второй раз не спрашиваем');
  assert.equal(good(await P.post(A + '/patients/search', {})).length, 0, 'другой медцентр не видит');
  const kept = (await db.query('SELECT version::text, lang FROM clinic_consents WHERE user_id = $1', [N.id])).rows; assert.deepEqual(kept, [{ version: VER, lang: 'ru' }]);
  // Форма вернула значения аккаунта как есть: себе медцентр их не копирует. Своё значение важнее.
  good(await O.patch(`${A}/patients/${n.id}`, { birth: n.birth, sex: n.sex, city: 'Севан' }));
  const raw = (await db.query('SELECT birth_enc, sex_enc, city_enc FROM clinic_patients WHERE id = $1', [n.id])).rows[0]; assert.ok(!raw.birth_enc && !raw.sex_enc && /^fk1\./.test(raw.city_enc));
  assert.deepEqual([(await row('nare')).city, (await row('nare')).fromAccount], ['Sevan', ['birth', 'sex']]);

  // До 16 лет не спрашиваем и не отдаём, даже если приложение прислало разрешение.
  assert.equal((await slots(K.c)).share, undefined); good(await reserve(K.c, '10:00', { share: yes })); assert.equal((await row('karen')).birth, '');
  await db.query('INSERT INTO clinic_consents(user_id, clinic_id, version, lang) VALUES($1,$2,$3,$4)', [K.id, clinic, VER, 'ru']); assert.equal((await row('karen')).birth, '');

  // Отзыв в «Конфиденциальности»: своё у медцентра остаётся, из аккаунта пропадает сразу; можно разрешить снова.
  assert.deepEqual(good(await N.c.get('/api/app/me/clinic-access')).map((x) => x.name), ['Альфа']);
  bad(await S.c.req('DELETE', '/api/app/me/clinic-access/' + clinic), 404, 'not_found');
  good(await N.c.req('DELETE', '/api/app/me/clinic-access/' + clinic));
  const off = await row('nare'); assert.deepEqual([off.birth, off.sex, off.city, off.fromAccount], ['', '', 'Sevan', []]);
  assert.equal((await slots(N.c)).share.name, 'Альфа'); good(await N.c.post(`/api/app/appointments/${shared}/cancel`)); good(await reserve(N.c, '11:00', { share: yes }));
  assert.equal((await db.query('SELECT count(*)::int n FROM clinic_consents WHERE user_id = $1', [N.id])).rows[0].n, 2, 'история согласия остаётся');

  // Карточку закрыли по просьбе пациента: новая запись из приложения открывает её снова.
  await db.query('UPDATE clinic_patients SET closed_at = now() WHERE id = $1', [n.id]); assert.equal(await row('nare'), undefined);
  await db.query("UPDATE appointments SET status = 'cancelled' WHERE patient_id = $1", [N.id]); bad(await hk.post('/api/panel/records', { doctorId: d2, patientId: N.id, startsAt: at('12:00', day), kind: 'offline', reason: 'Просьба пациента' }), 409, 'patient_closed');
  good(await reserve(N.c, '12:00')); assert.equal((await row('nare')).id, n.id);
});

test('фильтры пациентов: строгие, все сразу, только с правом «Пациенты»', async () => {
  const md = today.slice(4), add = async (name, x) => good(await O.post(A + '/patients', { name, ...x })).id;
  await add('Фильтр А', { birth: '1990' + (md === '-02-29' ? '-02-28' : md), sex: 'Мужской', city: 'Капан' }); await add('Фильтр Б', { birth: addDays(today, 5).replace(/^\d{4}/, '1960').replace('-02-29', '-02-28'), sex: 'Женский', city: 'капан' }); await add('Фильтр В', {});
  const seek = async (f) => good(await O.post(A + '/patients/search', { q: 'Фильтр', ...f })).map((p) => p.name.at(-1)).sort().join('');
  assert.equal(await seek({}), 'АБВ'); assert.equal(await seek({ birthday: 'today' }), 'А'); assert.equal(await seek({ birthday: 'week' }), 'АБ'); assert.equal(await seek({ birthday: String(+today.slice(5, 7)) }).then((s) => s.includes('А')), true);
  assert.equal(await seek({ sex: 'Женский' }), 'Б'); assert.equal(await seek({ city: 'Капан' }), 'АБ'); assert.equal(await seek({ city: 'Капан', sex: 'Мужской' }), 'А'); assert.equal(await seek({ ageFrom: 50 }), 'Б'); assert.equal(await seek({ ageTo: 50 }), 'А');
  assert.equal(await seek({ visit: 'never', booked: 'no', account: 'no' }), 'АБВ'); assert.equal(await seek({ visit: 'month' }), ''); assert.equal(await seek({ doctor: d1 }), '');
  assert.ok(good(await O.post(A + '/patients/search', { booked: 'yes', doctor: d2 })).every((p) => p.next || p.last));
  bad(await O.post(A + '/patients/search', { ageFrom: 40, ageTo: 20 }), 400, 'bad_age');
  assert.deepEqual(good(await O.get(A + '/patients/cities')).filter((x) => x.name.toLowerCase() === 'kapan').map((x) => x.count), [2]);
  bad(await R.post(A + '/patients/search', { sex: 'Женский' }), 403); bad(await R.get(A + '/patients/cities'), 403);
});

test('день рождения 29 февраля в обычный год приходится на 28 февраля', () => {
  const on = (day, birth) => matcher({ birthday: 'today' }, day)({ birth });
  assert.ok(on('2027-02-28', '2000-02-29') && !on('2028-02-28', '2000-02-29') && on('2028-02-29', '2000-02-29') && !on('2027-03-01', '2000-02-29'));
});

test('база одна на медцентр: филиал карточки, филиалы из записей, граница сотрудника', async () => {
  const add = async (name, x = {}) => good(await O.post(A + '/patients', { name, ...x })).id, find = async (c, q, b = '') => good(await c.post(A + '/patients/search' + (b && '?branch=' + b), { q }));
  const id = await add('База Север', { branchId: north }), free = await add('База Общая');   // филиал не выбран: основной
  assert.deepEqual((await find(O, 'База Север'))[0].branches, ['Север']); assert.deepEqual((await find(O, 'База Общая'))[0].branches, [main.name]);
  bad(await O.post(A + '/patients', { name: 'Чужой филиал', branchId: '00000000-0000-4000-8000-000000000001' }), 404, 'branch_not_found');
  const m = good(await O.post(A + '/members', { name: 'Админ Севера', post: 'admin', branchIds: [north] })).id, N = await join(clinic, m, 'Север', O);
  // Карточку завели в его филиале: видит и без записей. Общую и основного филиала нет.
  assert.deepEqual((await find(N, 'База')).map((p) => p.id), [id]); bad(await N.get(`${A}/patients/${free}`), 404);
  const mine = good(await N.post(A + '/patients', { name: 'База Админа' })).id; assert.deepEqual(good(await N.get(`${A}/patients/${mine}`)).branches, ['Север'], 'филиал один, подставился сам');
  // Пациента записали в другой филиал: владелец видит оба, сотрудник севера только свой.
  await db.query("INSERT INTO appointments(doctor_id, starts_at, minutes, kind, status, clinic_id, clinic_patient_id, branch_id) VALUES($1, now() - interval '900 days', 30, 'offline', 'done', $2, $3, $4)", [d1, clinic, id, main.id]);
  assert.deepEqual((await find(O, 'База Север'))[0].branches, [main.name, 'Север']); assert.deepEqual((await find(N, 'База Север'))[0].branches, ['Север']);
  assert.deepEqual((await find(O, 'База', main.id)).map((p) => p.id).sort(), [id, free].sort(), 'отбор по филиалу'); assert.equal((await find(O, 'База', north)).length, 2);
  bad(await N.post(A + '/patients/search?branch=' + main.id, {}), 404, 'branch_not_found');
});

test('HealKap закрыл врачу доступ: к нему не записывают и смен не ставят, прежние записи в списке «врач недоступен»', async () => {
  const u = `UPDATE users SET closed_at = CASE WHEN $2 THEN now() END WHERE id = $1`, day = addDays(mon, 21), shift = (d = day) => O.post(A + '/shifts', { doctorId: d2, branchId: north, from: d, start: '09:00', end: '12:00' });
  const go = (hm) => book(O, hm, { doctorId: d2, branchId: north, at: at(hm, day) });
  good(await shift()); const id = good(await go('09:00')).id;
  const list = async () => good(await O.get(`${A}/shifts?from=${day}&days=1`)), s = (await list()).shifts.find((x) => x.doctorId === d2);
  await db.query(u, [d2, true]);
  bad(await go('10:00'), 409, 'doctor_away'); bad(await shift(addDays(day, 1)), 409, 'doctor_away');
  bad(await O.patch(`${A}/shifts/${s.id}`, { start: '09:00', end: '13:00' }), 409, 'doctor_away'); good(await O.patch(`${A}/shifts/${s.id}`, { start: '09:00', end: '11:00' }));
  bad(await O.put(`${A}/doctors/${d2}/days/${addDays(day, 1)}`, { branchId: north, ranges: [{ from: '09:00', to: '10:00' }] }), 409, 'doctor_away');
  bad(await O.post(A + '/shifts/copy', { branchId: north, from: day, weeks: 1 }), 400, 'nothing_to_copy');
  assert.equal((await list()).doctors.find((x) => x.id === d2).off, 'away');
  assert.equal(good(await O.get(A + '/appts/lost')).find((x) => x.id === id)?.off, 'away');
  await db.query(u, [d2, false]);
  good(await go('10:00')); assert.ok(!good(await O.get(A + '/appts/lost')).some((x) => x.id === id));
});
