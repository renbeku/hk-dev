// Будущие записи не теряются: врач уходит из медцентра, врача, пациента или медцентр блокируют и удаляют. Запись и перенос из панели по правилам приложения.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { apptCareTick } from '../src/appt-care.js';
import { sha256, newToken } from '../src/crypto.js';
import { addDays, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, clinic, branch, plain, n = 0;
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
/** Врач медцентра без кабинета: время задаёт личный график. */
const ownDoctor = async (name) => {
  const d = await user(name, 'doctor'); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [plain.id, d.id]);
  good(await d.put('/api/app/schedule/rules', { rules: { slot: 30, week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((k) => [k, [['00:00', '24:00']]])), breaks: [], horizon: 30, notice: 0, maxPerDay: 0 } })); return d;
};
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
  plain = await user('Без кабинета', 'clinic');
});
after(async () => { await app.close(); await db.end(); });

test('медцентр убирает врача: сначала список записей, затем отмена с уведомлением', async () => {
  const d = await clinicDoctor('Анна Белая'), p = await user('Иван Петров', 'patient'), id = await take(p, d, '10:00');
  const e = bad(await O.post('/clinic/api/app/workplaces/remove', { peerId: d.id }), 409, 'doctor_has_appts');
  assert.equal(e.count, 1); assert.deepEqual([e.appts[0].id, e.appts[0].day, e.appts[0].t, e.appts[0].patient, e.appts[0].branchId], [id, day, '10:00', 'Иван Петров', branch]);
  assert.equal((await row(id)).status, 'new'); assert.equal(good(await O.get('/clinic/api/app/workplaces')).current.some((x) => x.id === d.id), true, 'без согласия врач остаётся');
  assert.equal(good(await O.post('/clinic/api/app/workplaces/remove', { peerId: d.id, appts: 'cancel' })).cancelled, 1);
  assert.equal((await row(id)).status, 'cancelled');
  assert.deepEqual((await told(p.id, 'appt_cancelled')).map((x) => x.title), ['Запись отменена медцентром']);
  assert.match((await told(d.id, 'workplace_removed'))[0].body, /Отменено записей: 1$/);
  const log = good(await O.get(`${A}/appts/${id}`)).log[0]; assert.deepEqual([log.who, log.reason, log.after.status], ['Владелец Альфа', 'Врач больше не работает в медцентре', 'cancelled']);
});

test('врач уходит сам: тот же порядок; без записей уходит сразу', async () => {
  const d = await clinicDoctor('Борис Серый'), p = await user('Олег Лось', 'patient'), id = await take(p, d, '10:00');
  bad(await d.post('/api/app/workplaces/remove', { peerId: clinic }), 409, 'doctor_has_appts');
  good(await p.post(`/api/app/appointments/${id}/cancel`));
  assert.equal(good(await d.post('/api/app/workplaces/remove', { peerId: clinic })).cancelled, 0);
  bad(await d.post('/api/app/workplaces/remove', { peerId: clinic }), 404);
});

test('право сотрудника: без ведения записей врача с записями не убрать, имена не видны', async () => {
  const d = await clinicDoctor('Вера Лис'), p = await user('Пётр Сом', 'patient'); await take(p, d, '10:00');
  await unlock();
  const id = good(await O.post(A + '/members', { name: 'Кадры', post: 'chief', permissions: ['doctors.manage'], branchIds: [] })).id;
  const code = (await unlock(), good(await O.post(`${A}/members/${id}/key`))).code, M = new Client(app), k = new Authenticator();
  const s = good(await M.post(A + '/activate', { key: code })); good(await M.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device: 'Кадры', terms: true, phone: '+37477123457' }));
  const e = bad(await M.post('/clinic/api/app/workplaces/remove', { peerId: d.id }), 409, 'doctor_has_appts');
  assert.equal(e.count, 1); assert.equal(e.appts[0].patient, undefined);
  bad(await M.post('/clinic/api/app/workplaces/remove', { peerId: d.id, appts: 'cancel' }), 403, 'no_appts_right');
  bad(await M.get(A + '/appts/lost'), 403); await unlock(); good(await O.post(`${A}/members/${id}/dismiss`));
});

test('сотрудник с доступом к филиалу или отделению: чужие записи врача только считаются и не отменяются', async () => {
  const d = await clinicDoctor('Рита Чуж'), p1 = await user('Свой Пациент', 'patient'), p2 = await user('Чужой Пациент', 'patient');
  const own = await take(p1, d, '10:00'), other = await take(p2, d, '11:00');
  await unlock(); const b2 = good(await O.post(A + '/branches', { name: 'Второй', tz: T })).id;
  await db.query('UPDATE appointments SET branch_id = $2 WHERE id = $1', [other, b2]);
  await unlock();
  const dep = good(await O.post(A + '/departments', { name: 'Другое отделение', doctorIds: [] })).id;
  const join = async (name, phone, extra) => {
    const id = good(await O.post(A + '/members', { name, permissions: ['doctors.manage', 'appts.view', 'appts.manage'], ...extra })).id;
    const code = (await unlock(), good(await O.post(`${A}/members/${id}/key`))).code, M = new Client(app), k = new Authenticator(), s = good(await M.post(A + '/activate', { key: code }));
    good(await M.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device: name, terms: true, phone })); return M;
  };
  const url = '/clinic/api/app/workplaces/remove', M = await join('Филиал', '+37477123458', { post: 'chief', branchIds: [branch] }), D = await join('Отделение', '+37477123459', { post: 'other', reach: 'departments', departmentIds: [dep] });
  const e = bad(await M.post(url, { peerId: d.id }), 409, 'doctor_has_appts');
  assert.deepEqual([e.count, e.hidden, e.appts.map((a) => a.id)], [2, 1, [own]]); assert.ok(!JSON.stringify(e).includes('Чужой'));
  bad(await M.post(url, { peerId: d.id, appts: 'cancel' }), 403, 'appts_other_scope');
  bad(await D.post(url, { peerId: d.id }), 403, 'missing_permission');   // врачей принимают и убирают только главврач и владелец
  for (const id of [own, other]) assert.equal((await row(id)).status, 'new');
  // Чужую запись решили другие: дальше сотрудник справляется сам.
  await db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [other]);
  assert.equal(good(await M.post(url, { peerId: d.id, appts: 'cancel' })).cancelled, 1); assert.equal((await row(own)).status, 'cancelled');
});

test('список врачей в панели: тот же вопрос; прежние потерянные записи видны и переносятся', async () => {
  const d = await clinicDoctor('Глеб Рой'), d2 = await clinicDoctor('Дина Мак'), p = await user('Нина Ива', 'patient'), a = await take(p, d, '10:00'), b = await take(await user('Олег Ива', 'patient'), d, '11:00');
  const others = (await db.query('SELECT doctor_id FROM clinic_staff WHERE clinic_id = $1 AND doctor_id <> $2', [clinic, d.id])).rows.map((x) => x.doctor_id);
  assert.equal(bad(await hk.put(`/api/panel/profiles/${clinic}/staff`, { doctorIds: others, reason: why }), 409, 'doctor_has_appts').count, 2);
  // Так врач уходил до этого правила: строка связи исчезла, записи остались.
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, d.id]);
  assert.deepEqual(good(await O.get(A + '/appts/lost')).map((x) => [x.id, x.off]), [[a, 'left'], [b, 'left']]);
  const seen = (await O.get(`${A}/shifts?from=${day}&days=1`)).json.doctors.find((x) => x.id === d.id); assert.equal(seen?.off, 'left', 'в расписании врач с записями виден');
  assert.ok(!(await O.get(`${A}/shifts?from=${addDays(day, 10)}&days=1`)).json.doctors.some((x) => x.id === d.id), 'в другие дни его нет');
  const v = good(await O.get(`${A}/appts/${a}`)).v;
  bad(await O.patch(`${A}/appts/${a}`, { v, at: at('12:00'), reason: why }), 404, 'doctor_not_found');
  good(await O.patch(`${A}/appts/${a}`, { v, doctorId: d2.id, reason: why }));
  assert.equal((await told(p.id, 'appt_moved'))[0].title, 'Запись перенесена');
  good(await O.post(`${A}/appts/${b}/status`, { v: good(await O.get(`${A}/appts/${b}`)).v, status: 'cancelled', reason: why }));
  assert.deepEqual(good(await O.get(A + '/appts/lost')), []);
  good(await hk.put(`/api/panel/profiles/${clinic}/staff`, { doctorIds: others.filter((x) => x !== d2.id), reason: why, appts: 'cancel' }));
  assert.equal((await row(a)).status, 'cancelled'); assert.equal((await told(p.id, 'appt_cancelled'))[0].title, 'HealKap отменил запись');
});

test('аккаунт врача удалён: записи отменены, время свободно, все предупреждены, восстановление ничего не возвращает', async () => {
  const d = await clinicDoctor('Егор Вяз'), p = await user('Яна Ель', 'patient'), id = await take(p, d, '10:00');
  await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, kind, status) VALUES($1,$2, now() - interval '2 days', 'offline', 'confirmed')`, [d.id, p.id]);
  good(await hk.post(`/api/panel/accounts/${d.id}/delete`, { reason: why }));
  assert.equal((await row(id)).status, 'cancelled');
  assert.equal((await told(p.id, 'appt_cancelled'))[0].title, 'Врач больше не принимает в HealKap, запись отменена');
  assert.equal((await told(clinic, 'appt_cancelled'))[0].title, 'Аккаунт врача удалён, запись отменена');
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM appointments WHERE doctor_id = $1 AND status = 'confirmed'`, [d.id])).rows[0].n, 1, 'прошедший приём не трогаем: о нём можно оставить отзыв');
  good(await hk.post(`/api/panel/accounts/${d.id}/restore`, { reason: why }));
  assert.equal((await row(id)).status, 'cancelled');
  const slot = good(await p.get(`/api/app/doctors/${d.id}/slots?from=${day}&days=1`)).days[0].slots.find((s) => s.t === '10:00'); assert.equal(slot.free, true);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'record.cancel' AND target_id = $1`, [id])).rows[0].n, 1);
});

test('аккаунт пациента удалён по заявке: врач и медцентр узнают; медцентр может записать его снова без аккаунта', async () => {
  const d = await clinicDoctor('Жанна Рис'), o = await ownDoctor('Зоя Мир'), p = await user('Кира Клён', 'patient'), a = await take(p, d, '10:00');
  bad(await p.post('/api/app/appointments', { doctorId: o.id, at: at('10:00') }), 409, 'patient_busy');   // у двух врачей сразу быть нельзя
  const b = await take(p, o, '10:30');
  good(await O.post(`${A}/appts/${a}/status`, { v: good(await O.get(`${A}/appts/${a}`)).v, status: 'confirmed' }));   // о неподтверждённой записи врач не знает
  await p.post('/api/app/me/deletion-request');
  const rq = (await db.query('SELECT id FROM deletion_requests WHERE user_id = $1', [p.id])).rows[0].id;
  good(await hk.post(`/api/panel/deletion-requests/${rq}/transition`, { status: 'verifying', note: why })); good(await hk.post(`/api/panel/deletion-requests/${rq}/transition`, { status: 'approved', note: why }));
  assert.deepEqual([(await row(a)).status, (await row(b)).status], ['cancelled', 'cancelled']);
  for (const id of [d.id, o.id, clinic]) assert.equal((await told(id, 'appt_cancelled'))[0].title, 'Аккаунт пациента удалён, запись отменена');
  const pat = (await db.query('SELECT id FROM clinic_patients WHERE user_id = $1', [p.id])).rows[0].id;
  const again = good(await O.post(A + '/appts', { doctorId: d.id, branchId: branch, at: at('10:00'), minutes: 30, patientId: pat })).id;
  await apptCareTick(app); assert.equal((await row(again)).status, 'new');
});

test('безвозвратное удаление и записи к удалённым раньше', async () => {
  const o = await ownDoctor('Инна Дуб'), o2 = await ownDoctor('Карл Лев'), p = await user('Лина Ода', 'patient'); await take(p, o, '10:00'); const b = await take(p, o2, '11:00');
  good(await hk.post(`/api/panel/accounts/${o.id}/purge`, { reason: why, confirm: true }));
  assert.equal((await told(p.id, 'appt_cancelled')).length, 1);
  await db.query(`UPDATE users SET status = 'deleted', deleted_at = now(), purge_at = now() + interval '9 days' WHERE id = $1`, [o2.id]);
  await apptCareTick(app); await apptCareTick(app);
  assert.equal((await row(b)).status, 'cancelled'); assert.equal((await told(p.id, 'appt_cancelled')).length, 2, 'сообщаем один раз');
});

test('блокировка врача: записи остаются, все предупреждены; вне кабинета за сутки отменяются сами', async () => {
  const d = await clinicDoctor('Мира Луг'), o = await ownDoctor('Нил Бор'), p = await user('Ося Тис', 'patient'), a = await take(p, d, '12:00'), b = await take(p, o, '13:00'), tomorrow = localDay(new Date(Date.now() + 20 * 36e5), T);
  const soon = await take(p, o, '23:30', localDay(new Date(), T) === tomorrow ? tomorrow : localDay(new Date(), T)).catch(() => null);
  assert.deepEqual(good(await hk.post(`/api/panel/accounts/${d.id}/block`, { reason: why })).appts, { kept: 1, cancelled: 0 });
  assert.equal((await row(a)).status, 'new');
  assert.match((await told(p.id, 'appt_paused'))[0].body, /медцентр сообщит\.$/); assert.match((await told(clinic, 'appt_paused'))[0].body, /Перенесите её к другому врачу/);
  assert.deepEqual(good(await O.get(A + '/appts/lost')).map((x) => [x.id, x.off]), [[a, 'away']]);
  bad(await O.post(A + '/appts', { doctorId: d.id, branchId: branch, at: at('15:00'), minutes: 30, patient: { name: 'Новый пациент' } }), 409, 'doctor_away');
  good(await hk.post(`/api/panel/accounts/${d.id}/unblock`, { reason: why }));
  assert.equal((await told(p.id, 'appt_resumed'))[0].title, 'Запись остаётся в силе'); assert.deepEqual(good(await O.get(A + '/appts/lost')), []);

  const r = good(await hk.post(`/api/panel/accounts/${o.id}/block`, { reason: why })).appts; assert.deepEqual(r, { kept: 1, cancelled: soon ? 1 : 0 });
  if (soon) assert.equal((await row(soon)).status, 'cancelled', 'до приёма меньше суток: ждать нечего');
  assert.equal((await row(b)).status, 'confirmed');
  await apptCareTick(app); assert.equal((await row(b)).status, 'confirmed');
  await db.query(`UPDATE appointments SET starts_at = now() + interval '23 hours' WHERE id = $1`, [b]);
  await apptCareTick(app); assert.equal((await row(b)).status, 'cancelled');
  assert.equal((await told(p.id, 'appt_cancelled'))[0].title, 'Врач недоступен, запись отменена');
});

test('панель: запись по правилам приложения, врач и пациент узнают, двое на одно время не попадают', async () => {
  const o = await ownDoctor('Поля Юг'), p = await user('Сева Рог', 'patient'), p2 = await user('Тая Сон', 'patient'), rec = (x = {}) => hk.post('/api/panel/records', { doctorId: o.id, patientId: p.id, startsAt: at('10:00'), kind: 'offline', reason: why, ...x });
  const s = good(await hk.get(`/api/panel/records/slots?doctor=${o.id}&from=${day}`)); assert.equal(s.days[0].day, day); assert.ok(s.days[0].slots.some((x) => x.at === at('10:00'))); assert.deepEqual(s.places.map((x) => x.name), ['Без кабинета']);
  const r = await Promise.all([rec(), rec({ patientId: p2.id }), rec(), p2.post('/api/app/appointments', { doctorId: o.id, at: at('10:00') })]);
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409, 409, 409]);
  assert.equal((await told(o.id, 'appt_new')).length, 1);
  bad(await rec({ startsAt: '2020-01-01T10:00:00Z' }), 409, 'slot_unavailable'); bad(await rec({ startsAt: at('10:15') }), 409, 'slot_unavailable');
  const id = good(await rec({ startsAt: at('12:00') })).id, id2 = good(await rec({ startsAt: at('13:00'), patientId: p2.id })).id;
  assert.equal((await told(p.id, 'appt_new'))[0].title, 'HealKap записал вас на приём');
  const mv = (rid, t) => hk.post(`/api/panel/records/${rid}/reschedule`, { startsAt: t, reason: why });
  bad(await mv(id, at('13:00')), 409, 'slot_unavailable'); bad(await mv(id, '2020-01-01T10:00:00Z'), 409, 'slot_unavailable');
  assert.ok(!good(await hk.get(`/api/panel/records/slots?record=${id}&from=${day}`)).days[0].slots.some((x) => x.at === at('13:00')));
  assert.deepEqual((await Promise.all([mv(id, at('15:00')), mv(id2, at('15:00'))])).map((x) => x.status).sort(), [200, 409]);
  const free = await user('Уля Лес', 'doctor'); bad(await rec({ doctorId: free.id }), 409, 'not_connected');
});

test('панель: запись к врачу кабинета идёт по сменам и видна медцентру; счётчик ожидания', async () => {
  const d = await clinicDoctor('Фая Бук'), p = await user('Эмма Кук', 'patient'), body = { doctorId: d.id, patientId: p.id, kind: 'offline', reason: why };
  bad(await hk.post('/api/panel/records', { ...body, startsAt: at('19:00') }), 409, 'slot_unavailable');
  const id = good(await hk.post('/api/panel/records', { ...body, startsAt: at('16:00') })).id;
  assert.equal(good(await O.get(`${A}/appts/${id}`)).status, 'new'); assert.equal((await told(clinic, 'appt_new'))[0].title, 'HealKap записал пациента, подтвердите запись');
  bad(await hk.get(`/api/panel/records/slots?record=${id}`), 409, 'clinic_booking');
  const waiting = good(await hk.get('/api/panel/records?status=waiting')); assert.ok(waiting.some((x) => x.id === id)); assert.ok(waiting.every((x) => ['new', 'pending'].includes(x.status)));
});

test('блокировка пациента и закрытие медцентра: записи в силе, стороны предупреждены', async () => {
  const d = await clinicDoctor('Ольга Кит'), p = await user('Рим Сад', 'patient'), a = await take(p, d, '10:00');
  const ok = (id) => O.get(`${A}/appts/${id}`).then((r) => O.post(`${A}/appts/${id}/status`, { v: good(r).v, status: 'confirmed' })); good(await ok(a));
  good(await hk.post(`/api/panel/accounts/${p.id}/block`, { reason: why }));
  assert.equal((await told(d.id, 'appt_paused'))[0].title, 'Аккаунт пациента временно недоступен'); assert.equal((await told(clinic, 'appt_paused'))[0].title, 'Аккаунт пациента временно недоступен');
  good(await hk.post(`/api/panel/accounts/${p.id}/unblock`, { reason: why }));
  good(await hk.post(`/api/panel/clinics/${clinic}/status`, { status: 'suspended', reason: why }));
  assert.equal((await told(p.id, 'appt_paused'))[0].title, 'Медцентр временно недоступен в HealKap');
  good(await hk.post(`/api/panel/clinics/${clinic}/status`, { status: 'active', reason: why }));
  assert.equal((await told(p.id, 'appt_resumed'))[0].title, 'Запись остаётся в силе'); assert.equal((await row(a)).status, 'confirmed');
});
