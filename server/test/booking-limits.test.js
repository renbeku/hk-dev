// Запись не попадает туда, где приёма не будет: врач отсутствует, время прошло, филиал закрыт, пациент уже записан. И что остаётся после ухода врача и закрытия филиала.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { sha256, newToken } from '../src/crypto.js';
import { addDays, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, clinic, branch, n = 0;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', why = 'Проверка правил';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const day = addDays(localDay(new Date(), T), 4), at = (hm, d = day) => momentOf(d, toMin(hm), T).toISOString();
const user = async (name, role) => {
  const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES($1,'active',$2,$3,'Ереван') RETURNING id`, [role, name, 'user' + ++n])).rows[0].id;
  if (role !== 'patient') await db.query('INSERT INTO profiles(user_id, kind, published) VALUES($1,$2,true)', [id, role]);
  const c = new Client(app), token = newToken();
  await db.query(`INSERT INTO sessions(user_id, kind, token_hash, expires_at) VALUES($1,'app',$2, now() + interval '1 day')`, [id, sha256(token)]);
  c.jar.hk_app = token; c.id = id; return c;
};
/** Врач со сменой в медцентре в день day. */
const clinicDoctor = async (name) => { const d = await user(name, 'doctor'); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d.id]); await unlock(); good(await O.post(A + '/shifts', { doctorId: d.id, branchId: branch, from: day, start: '09:00', end: '18:00' })); return d; };
const take = async (p, d, hm, dd) => good(await p.post('/api/app/appointments', { doctorId: d.id, at: at(hm, dd) })).id;
const row = async (id) => (await db.query('SELECT status, starts_at, doctor_id FROM appointments WHERE id = $1', [id])).rows[0];
const told = async (id, kind) => (await db.query(`SELECT title, body FROM notifications WHERE user_id = $1 AND ($2::text IS NULL OR kind = $2) ORDER BY created_at DESC`, [id, kind ?? null])).rows;
let key;
const unlock = async () => { const o = good(await O.post(A + '/unlock/options')); good(await O.post(A + '/unlock', { challengeId: o.challengeId, response: key.get(o.options) })); };

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  clinic = good(await hk.post('/api/panel/clinics', { legalName: 'Альфа', name: 'Альфа', city: 'Ереван', email: 'a@clinic.am', timezone: T, currency: 'AMD', owner: { name: 'Владелец Альфа', phone: '+37499111111' } })).id;
  good(await hk.post(`/api/panel/clinics/${clinic}/status`, { status: 'active', reason: why }));
  const mid = good(await hk.get('/api/panel/clinics/' + clinic)).members[0].id, code = good(await hk.post(`/api/panel/clinics/${clinic}/members/${mid}/key`, { identity: 'document' })).code;
  O = new Client(app); key = new Authenticator();
  const s = good(await O.post(A + '/activate', { key: code }));
  good(await O.post(A + '/activate/finish', { ticket: s.ticket, response: key.create(s.options), device: 'Стойка', terms: true, phone: '+37477123456' }));
  branch = good(await O.get(A + '/branches'))[0].id; await openAlways(db, clinic);
});
after(async () => { await app.close(); await db.end(); });

const card = async (id) => good(await O.get(`${A}/appts/${id}`));
const confirm = async (id, x = {}) => O.post(`${A}/appts/${id}/status`, { v: (await card(id)).v, status: 'confirmed', ...x });
const slots = async (p, d, on = day) => good(await p.get(`/api/app/doctors/${d.id}/slots?from=${on}&days=1`)).days.filter((x) => x.day === on).flatMap((x) => x.slots.map((s) => s.t));

test('подтвердить можно только приём, который состоится: врач на месте, аккаунт работает, время не прошло', async () => {
  const d = await clinicDoctor('Анна Бел'), p = await user('Иван', 'patient'), id = await take(p, d, '10:00'), stop = async () => good(await O.get(`${A}/appts/${id}/rooms`)).stop;
  const off = good(await O.post(A + '/absences', { doctorId: d.id, kind: 'sick', from: day, to: day })).id;
  assert.equal(await stop(), 'out_of_shift'); bad(await confirm(id), 409, 'out_of_shift'); good(await O.req('DELETE', `${A}/absences/${off}`));
  await db.query("UPDATE users SET status = 'suspended' WHERE id = $1", [d.id]);
  assert.equal(await stop(), 'doctor_away'); bad(await confirm(id), 409, 'doctor_away'); await db.query("UPDATE users SET status = 'active' WHERE id = $1", [d.id]);
  await db.query("UPDATE appointments SET starts_at = now() - interval '20 minutes' WHERE id = $1", [id]);
  assert.equal(await stop(), 'appt_past'); bad(await confirm(id), 409, 'appt_past'); assert.equal((await row(id)).status, 'new');
  // Её переносят, и тогда подтверждают.
  good(await O.patch(`${A}/appts/${id}`, { v: (await card(id)).v, at: at('11:00'), reason: why })); assert.equal(await stop(), undefined); good(await confirm(id));
});

test('выходной филиала: прежние записи остаются, новых нет ни у пациента, ни у сотрудника', async () => {
  const d = await clinicDoctor('Борис Вол'), p = await user('Нина', 'patient'), q = await user('Олег', 'patient'), id = await take(p, d, '10:00'), days = '/clinic/api/app/schedule/days/' + day;
  const put = (hm) => O.post(A + '/appts', { doctorId: d.id, branchId: branch, at: at(hm), minutes: 30, patient: { name: 'По телефону' } });
  good(await O.put(days, { off: true })); assert.deepEqual(await slots(q, d), []); bad(await q.post('/api/app/appointments', { doctorId: d.id, at: at('12:00') }), 409, 'slot_unavailable'); bad(await put('12:00'), 409, 'outside_hours');
  const cal = good(await d.get(`/api/app/schedule/calendar?from=${day}&days=1`)).days[0].slots; good(await confirm(id));   // судьбу прежней записи решает медцентр
  assert.ok(!cal.some((s) => s.status === 'free')); assert.equal(good(await d.get(`/api/app/schedule/calendar?from=${day}&days=1`)).days[0].slots.filter((s) => s.appt)[0].appt.id, id);
  // Часы короче: свободно только в них.
  good(await O.put(days, { off: false, ranges: [['14:00', '15:00']] })); assert.deepEqual(await slots(q, d), ['14:00', '14:30']); bad(await put('12:00'), 409, 'outside_hours'); good(await put('14:00'));
  good(await O.post(days + '/reset')); assert.ok((await slots(q, d)).includes('12:00'));
});

test('пациент: одна предстоящая запись к одному врачу и не к двум врачам сразу', async () => {
  const d = await clinicDoctor('Вера Гай'), d2 = await clinicDoctor('Глеб Дан'), p = await user('Рита', 'patient'), ask = (x, hm) => p.post('/api/app/appointments', { doctorId: x.id, at: at(hm) });
  const id = await take(p, d, '10:00'); bad(await ask(d, '12:00'), 409, 'already_booked'); bad(await ask(d2, '10:00'), 409, 'patient_busy');
  assert.equal(good(await p.get(`/api/app/doctors/${d.id}/slots?from=${day}&days=1`)).booked, at('10:00')); assert.equal(good(await p.get(`/api/app/doctors/${d2.id}/slots?from=${day}&days=1`)).booked, undefined);
  good(await ask(d2, '10:30'));
  good(await p.post(`/api/app/appointments/${id}/cancel`)); good(await ask(d, '12:00'));   // отменил и записался снова
  // Две заявки в один миг к двум врачам: проходит одна.
  const s = await user('Слава', 'patient'), r = await Promise.all([d, d2].map((x) => s.post('/api/app/appointments', { doctorId: x.id, at: at('15:00') }))); assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
  // Прошедший приём новой записи не мешает.
  await db.query("UPDATE appointments SET starts_at = now() - interval '1 day' WHERE patient_id = $1", [p.id]); good(await ask(d, '16:00'));
});

test('филиал в другом поясе: врач видит одно время в календаре и в уведомлении, пациент время филиала', async () => {
  await unlock(); const b = good(await O.post(A + '/branches', { name: 'Дальний', tz: 'Europe/Moscow' })).id, d = await user('Дима Ель', 'doctor'), p = await user('Тая', 'patient'); await openAlways(db, clinic);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d.id]); good(await O.post(A + '/shifts', { doctorId: d.id, branchId: b, from: day, start: '09:00', end: '18:00' }));
  const when = momentOf(day, 600, 'Europe/Moscow').toISOString(), id = good(await p.post('/api/app/appointments', { doctorId: d.id, at: when })).id; good(await confirm(id));
  const mine = good(await d.get(`/api/app/schedule/calendar?from=${day}&days=1`)).days[0].slots.find((s) => s.appt).t; assert.equal(mine, '11:00');
  assert.match((await told(d.id, 'appt_new'))[0].body, /11:00/); assert.match((await told(p.id, 'appt_confirmed'))[0].body, /10:00/);
  good(await p.post(`/api/app/appointments/${id}/cancel`)); assert.match((await told(d.id, 'appt_cancelled'))[0].body, /11:00/); assert.match((await told(clinic, 'appt_cancelled'))[0].body, /10:00/);
});

test('филиал с человеком без входа в архив не уходит', async () => {
  await unlock(); const b = good(await O.post(A + '/branches', { name: 'Малый', tz: T })).id, id = good(await O.post(A + '/people', { name: 'Медсестра Ева', position: 'Медсестра', branchIds: [b, branch] })).key.slice(2);
  bad(await O.post(`${A}/branches/${b}/archive`), 409, 'branch_has_staff');
  good(await O.post(`${A}/people/${id}/dismiss`, {})); good(await O.post(`${A}/branches/${b}/archive`));
});

test('врач ушёл: его сегодняшняя смена закончилась, вчерашняя осталась', async () => {
  const d = await user('Егор Жук', 'doctor'), z = ['Asia/Yerevan', 'America/New_York'].find((t) => { const m = toMin(new Intl.DateTimeFormat('en-GB', { timeZone: t, hour: '2-digit', minute: '2-digit' }).format(new Date())); return m > 60 && m < 1300; });
  const now = toMin(new Intl.DateTimeFormat('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit' }).format(new Date())), on = localDay(new Date(), z);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d.id]); await db.query('UPDATE clinic_branches SET timezone = $2 WHERE id = $1', [branch, z]);
  for (const [x, a, b] of [[addDays(on, -1), 540, 600], [on, now - 60, now + 30], [on, now + 40, now + 100], [addDays(on, 1), 540, 600]]) await db.query('INSERT INTO clinic_shifts(clinic_id, doctor_id, branch_id, day, from_min, to_min) VALUES($1,$2,$3,$4,$5,$6)', [clinic, d.id, branch, x, a, b]);
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, d.id]); await db.query('UPDATE clinic_branches SET timezone = NULL WHERE id = $1', [branch]);
  const left = (await db.query("SELECT to_char(day, 'YYYY-MM-DD') AS day, to_min FROM clinic_shifts WHERE doctor_id = $1 ORDER BY day", [d.id])).rows;
  assert.deepEqual(left.map((s) => s.day), [addDays(on, -1), on]); assert.ok(left[1].to_min >= now && left[1].to_min <= now + 1);
});

test('две услуги с одним названием в одной категории не создать', async () => {
  const S = A + '/services', s = { category: 'Приём', name: 'Осмотр', minutes: 30, price: 1000 }, a = good(await O.post(S, s)).id;
  bad(await O.post(S, { ...s, name: ' осмотр ' }), 409, 'service_exists'); const b = good(await O.post(S, { ...s, subcategory: 'Дети' })).id;
  bad(await O.put(`${S}/${b}`, s), 409, 'service_exists'); good(await O.put(`${S}/${a}`, { ...s, price: 2000 }));
  good(await O.post(`${S}/${a}/archive`, { on: true })); good(await O.put(`${S}/${b}`, s)); bad(await O.post(`${S}/${a}/archive`, { on: false }), 409, 'service_exists');
});


test('лимит записей за день использует пояс филиала даже после полуночи в поясе врача', async () => {
  const d = await user('Тест лимита', 'doctor'), p = await user('Тест первый', 'patient'), q = await user('Тест второй', 'patient');
  const z = 'Europe/Berlin', on = addDays(localDay(new Date(), z), 10);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d.id]);
  await db.query('UPDATE clinic_branches SET timezone = $2 WHERE id = $1', [branch, z]);
  await db.query('INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2)', [d.id, { slot:30, week:{}, breaks:[], horizon:30, notice:0, maxPerDay:1 }]);
  try {
    await db.query('INSERT INTO clinic_shifts(clinic_id, doctor_id, branch_id, day, from_min, to_min) VALUES($1,$2,$3,$4,1320,1380)', [clinic,d.id,branch,on]);
    const t = hm => momentOf(on, toMin(hm), z).toISOString();
    good(await p.post('/api/app/appointments', { doctorId:d.id, clinicId:clinic, at:t('22:00') }));
    bad(await q.post('/api/app/appointments', { doctorId:d.id, clinicId:clinic, at:t('22:30') }),409,'slot_unavailable');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM appointments WHERE doctor_id=$1',[d.id])).rows[0].n,1);
  } finally { await db.query('UPDATE clinic_branches SET timezone = NULL WHERE id=$1',[branch]); }
});
