// Кабинет медцентра: отделения и граница доступа. Заведующий кардиологией не видит хирургию ни одним запросом.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, H, W, clinic, heart, surg, dH, dS, dN, main, north, room, pH, pS, aH, aS, hId, wId, roleId, doctors;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7));
const at = (hm, day = mon) => momentOf(day, toMin(hm), T).toISOString();
const book = (c, doctorId, hm, x = {}) => c.post(A + '/appts', { doctorId, branchId: main, at: at(hm), minutes: 30, ...x });
const row = async (id) => (await db.query('SELECT * FROM clinic_members WHERE id = $1', [id])).rows[0];
async function join(cid, mid, device, by) {   // by: владелец медцентра, он выдаёт ключ сотруднику; самому владельцу его выдаёт HealKap
  const key = good(by ? await by.post(`${A}/members/${mid}/key`) : await hk.post(`/api/panel/clinics/${cid}/members/${mid}/key`, { identity: 'document' })).code, c = new Client(app), k = new Authenticator();
  const s = (await c.post(A + '/activate', { key })).json;
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  c.k = k; return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
const ALL = ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'audit.view'];

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  clinic = good(await hk.post('/api/panel/clinics', { legalName: 'Альфа', name: 'Альфа', city: 'Ереван', email: 'a@clinic.am', timezone: T, currency: 'AMD', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  O = await join(clinic, good(await hk.get('/api/panel/clinics/' + clinic)).members[0].id, 'Главный'); await unlock(O);
  const user = async (name) => { const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'u' + Math.random().toString(36).slice(2, 10)])).rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [id]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, id]); return id; };
  dH = await user('Кардиолог'); dS = await user('Хирург'); dN = await user('Новый'); doctors = [dH, dS, dN];
  main = good(await O.get(A + '/branches'))[0].id; north = good(await O.post(A + '/branches', { name: 'Север', tz: T })).id;
  room = good(await O.post(`${A}/branches/${main}/rooms`, { name: '101' })).id; const free = good(await O.post(`${A}/branches/${main}/rooms`, { name: '102' })).id; await openAlways(db, clinic);
  for (const [doctorId, roomId] of [[dH, free], [dS, room]]) good(await O.post(A + '/shifts', { doctorId, branchId: main, roomId, from: mon, start: '09:00', end: '18:00' }));
  pH = good(await O.post(A + '/patients', { name: 'Сердечный Пациент', phone: '+37499000001' })).id; pS = good(await O.post(A + '/patients', { name: 'Хирургический Пациент', phone: '+37499000002' })).id;
  aH = good(await book(O, dH, '10:00', { patientId: pH })).id; aS = good(await book(O, dS, '11:00', { patientId: pS })).id;
});
after(async () => { await app.close(); await db.end(); });

test('отделения: создание, врач только в одном, повтор названия, подтверждение личности', async () => {
  heart = good(await O.post(A + '/departments', { name: 'Кардиология', doctorIds: [dH, dS] })).id;
  surg = good(await O.post(A + '/departments', { name: 'Хирургия', doctorIds: [dS] })).id;
  const l = good(await O.get(A + '/departments')); assert.deepEqual(l.departments.map((d) => d.name), ['Кардиология', 'Хирургия']);
  assert.deepEqual(Object.fromEntries(l.doctors.map((d) => [d.id, d.departmentId])), { [dH]: heart, [dS]: surg, [dN]: null });
  bad(await O.post(A + '/departments', { name: 'хирургия' }), 409, 'conflict');
  bad(await O.post(A + '/departments', { name: 'Чужие', doctorIds: [pH] }), 404, 'doctor_not_found');
  good(await O.patch(`${A}/departments/${heart}`, { name: 'Кардиология и сосуды' })); good(await O.patch(`${A}/departments/${heart}`, { name: 'Кардиология' }));
  assert.equal(good(await O.get(A + '/departments')).doctors.find((d) => d.id === dH).departmentId, heart, 'без списка врачей состав прежний');
  await db.query(`UPDATE sessions SET stepup_until = NULL WHERE kind = 'clinic'`);
  bad(await O.patch(`${A}/departments/${heart}`, { doctorIds: [] }), 403, 'stepup_required');
  await unlock(O);
});

test('сотрудник отделения: без отделения не сохранить, уведомления ему закрыты, переписку включает владелец', async () => {
  const m = { name: 'Заведующий', position: 'Заведующий', role: 'custom', permissions: ALL };
  bad(await O.post(A + '/members', { ...m, reach: 'departments' }), 400, 'department_required');
  bad(await O.post(A + '/members', { ...m, reach: 'departments', departmentIds: [clinic] }), 404, 'department_not_found');
  bad(await O.post(A + '/members', { ...m, reach: 'own' }), 400);
  hId = good(await O.post(A + '/members', { ...m, reach: 'departments', departmentIds: [heart] })).id;
  await db.query("UPDATE clinic_members SET post = 'head' WHERE id = $1", [hId]);   // график врачей меняет заведующий, а не «другая должность»
  assert.deepEqual((await row(hId)).permissions.filter((p) => ['chats', 'notices'].includes(p)), ['chats']);
  H = await join(clinic, hId, 'Кардиология', O);
  const me = good(await H.get(A + '/me')).member; assert.deepEqual([me.reach, me.departments, me.bounded], ['departments', ['Кардиология'], true]);
  await db.query(`UPDATE clinic_members SET permissions = $2 WHERE id = $1`, [hId, ALL]);   // даже если право попало в базу мимо проверки
  for (const u of ['/notifications', '/schedule/calendar', '/clinic/departments', '/clinic/members']) bad(await H.get('/clinic/api/app' + u), 403, 'missing_permission');
  bad(await H.post(`/clinic/api/app/appointments/${aS}/cancel`), 403, 'missing_permission');
  bad(await H.post('/clinic/api/app/schedule/blocks', { at: at('10:00'), on: true }), 403, 'missing_permission');
});

test('записи и смены: чужого отделения нет ни в списках, ни по номеру', async () => {
  const l = good(await H.get(`${A}/appts?from=${mon}`)); assert.deepEqual(l.appts.map((a) => a.id), [aH]); assert.deepEqual(l.busy, []);
  assert.ok(!JSON.stringify(l).includes('Хирург') && !JSON.stringify(l).includes(dS));
  const s = good(await H.get(`${A}/shifts?from=${mon}&days=1`)), txt = JSON.stringify(s);
  assert.deepEqual(s.doctors.map((d) => d.id), [dH]); assert.ok(!txt.includes(dS));
  const taken = s.shifts.find((x) => x.roomId === room); assert.deepEqual([taken.id, taken.doctorId], [null, null], 'занятый кабинет виден без имени');
  good(await H.get(`${A}/appts/${aH}`)); bad(await H.get(`${A}/appts/${aS}`), 404, 'appt_not_found');
  bad(await H.patch(`${A}/appts/${aS}`, { v: 1, comment: 'x' }), 404); bad(await H.post(`${A}/appts/${aS}/status`, { v: 1, status: 'confirmed' }), 404);
  bad(await book(H, dS, '15:00', { patientId: pH }), 404, 'doctor_not_found');
  bad(await H.patch(`${A}/appts/${aH}`, { v: 1, doctorId: dS, at: at('15:00'), reason: 'x' }), 404, 'doctor_not_found');
  const sid = good(await O.get(`${A}/shifts?from=${mon}&days=1`)).shifts.find((x) => x.doctorId === dS).id;
  bad(await H.patch(`${A}/shifts/${sid}`, { start: '10:00', end: '12:00' }), 404); bad(await H.req('DELETE', `${A}/shifts/${sid}`), 404);
  bad(await H.post(A + '/shifts', { doctorId: dS, branchId: main, from: addDays(mon, 1), start: '09:00', end: '10:00' }), 404, 'doctor_not_found');
  const ab = { kind: 'off', from: addDays(mon, 20), to: addDays(mon, 20) };
  bad(await H.post(A + '/absences', { doctorId: dS, ...ab }), 404); const id = good(await O.post(A + '/absences', { doctorId: dS, ...ab })).id;
  assert.equal(good(await H.get(`${A}/shifts?from=${addDays(mon, 20)}&days=1`)).absences.length, 0); bad(await H.req('DELETE', `${A}/absences/${id}`), 404);
  const c = good(await H.post(A + '/shifts/copy', { branchId: main, from: mon, weeks: 1 })); assert.equal(c.created, 1, 'повторены только смены своих врачей');
  assert.equal((await db.query('SELECT count(*)::int n FROM clinic_shifts WHERE doctor_id = $1', [dS])).rows[0].n, 1);
});

test('пациенты: только записанные к своим врачам', async () => {
  assert.deepEqual(good(await H.get(A + '/patients')).map((p) => p.id), [pH]);
  for (const q of ['Хирургический', '+37499000002']) assert.deepEqual(good(await H.get(`${A}/patients?q=${encodeURIComponent(q)}`)), []);
  bad(await H.get(`${A}/patients/${pS}`), 404); bad(await H.patch(`${A}/patients/${pS}`, { name: 'Другой' }), 404); bad(await book(H, dH, '16:00', { patientId: pS }), 404, 'patient_not_found');
  // Общий пациент: визиты к чужому врачу не показываются.
  good(await book(O, dS, '12:00', { patientId: pH }));
  assert.deepEqual(good(await H.get(`${A}/patients/${pH}`)).appts.map((a) => a.id), [aH]);
  await db.query(`UPDATE appointments SET status = 'done' WHERE doctor_id = $1 AND clinic_patient_id = $2`, [dS, pH]);
  const p = good(await H.get(A + '/patients'))[0]; assert.deepEqual([p.visits, p.last], [0, null]);
  const own = good(await H.post(A + '/patients', { name: 'Свой Новый' })).id; good(await H.get(`${A}/patients/${own}`));
  good(await book(H, dH, '16:00', { patientId: own }));
  good(await book(H, dH, '16:30', { patient: { name: 'Прямо из записи' } }));
  const u = (await db.query(`INSERT INTO users(role, status, display_name, login) VALUES('patient','active','Петя','petya') RETURNING id`)).rows[0].id;
  await db.query('UPDATE clinic_patients SET user_id = $2 WHERE id = $1', [pS, u]);
  bad(await H.post(A + '/patients', { name: 'Петя', nick: '@petya' }), 409, 'patient_elsewhere'); bad(await O.post(A + '/patients', { name: 'Петя', nick: '@petya' }), 409, 'patient_exists');
});

test('лист ожидания и история: только свои врачи', async () => {
  const w = { minutes: 30, from: addDays(today, 1), till: addDays(today, 5) };
  bad(await H.post(A + '/waits', { ...w, patientId: pH, branchId: main }), 400, 'doctor_required'); bad(await H.post(A + '/waits', { ...w, patientId: pH, doctorId: dS, branchId: main }), 404, 'doctor_not_found');
  bad(await H.post(A + '/waits', { ...w, patientId: pS, doctorId: dH, branchId: main }), 404, 'patient_not_found');
  const mine = good(await H.post(A + '/waits', { ...w, patientId: pH, doctorId: dH, branchId: main })).id, alien = good(await O.post(A + '/waits', { ...w, patientId: pS, doctorId: dS })).id, any = good(await O.post(A + '/waits', { ...w, patientId: pS })).id;
  assert.deepEqual(good(await H.get(A + '/waits')).map((x) => x.id), [mine]);
  for (const id of [alien, any]) bad(await H.post(`${A}/waits/${id}/remove`), 404); good(await H.post(`${A}/waits/${mine}/remove`));
  const log = good(await H.get(A + '/audit')), ns = (await db.query('SELECT number FROM appointments WHERE doctor_id = $1', [dS])).rows.map((r) => '№ ' + r.number);
  assert.ok(log.some((e) => e.action === 'appt.create' && e.name === 'Хозяин'), 'запись к своему врачу видна, кто бы её ни сделал');
  assert.ok(!log.some((e) => ns.includes(e.target) || e.action === 'member.create' || e.target === 'Хирург'));
});

test('граница складывается с филиалом и меняется сразу вместе с составом отделения', async () => {
  await unlock(O);
  const post = (x) => db.query('UPDATE clinic_members SET post = $2 WHERE id = $1', [hId, x]); await post('other');   // филиал заведующего задаёт его отделение, здесь проверяем саму границу
  good(await O.patch(`${A}/members/${hId}`, { branchIds: [north] })); assert.deepEqual(good(await H.get(`${A}/appts?from=${mon}`)).appts, []); assert.deepEqual(good(await H.get(A + '/patients')), []);
  good(await O.patch(`${A}/members/${hId}`, { branchIds: [] }));
  good(await O.patch(`${A}/departments/${heart}`, { doctorIds: [dH, dS] })); good(await H.get(`${A}/appts/${aS}`));
  good(await O.patch(`${A}/departments/${heart}`, { doctorIds: [] })); assert.deepEqual(good(await H.get(`${A}/appts?from=${mon}`)).appts, [], 'пустое отделение значит никого, а не всех');
  bad(await H.get(`${A}/appts/${aH}`), 404); await post('head'); await db.query("UPDATE clinic_members SET permissions = array_append(array_remove(permissions, 'schedule.edit'), 'schedule.edit') WHERE id = $1", [hId]); bad(await H.post(A + '/shifts/copy', { branchId: main, from: mon, weeks: 1 }), 400, 'nothing_to_copy');
  good(await O.patch(`${A}/departments/${heart}`, { doctorIds: [dH] })); good(await O.patch(`${A}/departments/${surg}`, { doctorIds: [dS] }));
  // Панель HealKap меняет список врачей: отделение и будущие смены остальных не теряются.
  good(await hk.put(`/api/panel/profiles/${clinic}/staff`, { doctorIds: [dH, dS], reason: 'Новый ушёл из медцентра' }));
  assert.equal(good(await O.get(A + '/departments')).doctors.find((d) => d.id === dH).departmentId, heart); assert.ok((await db.query('SELECT 1 FROM clinic_shifts WHERE doctor_id = $1', [dH])).rowCount);
});

test('врач ушёл из медцентра: вместе с ним исчезает место в отделении и связь с кабинетом, само не возвращается', async () => {
  const id = good(await O.post(A + '/members', { name: 'Зав Хирургией', post: 'head', departmentIds: [surg], doctorId: dS })).id; W = await join(clinic, id, 'Хирургия', O);
  assert.deepEqual([...new Set(good(await W.get(`${A}/appts?from=${mon}`)).appts.map((a) => a.doctorId))], [dS]); bad(await W.get(`${A}/appts/${aH}`), 404);
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, dS]);
  assert.equal((await row(id)).doctor_id, null); assert.deepEqual(good(await W.get(`${A}/appts?from=${mon}`)).appts, []); assert.deepEqual(good(await W.get(A + '/patients')), []);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, dS]); assert.deepEqual(good(await W.get(`${A}/appts?from=${mon}`)).appts, []);
  good(await O.post(`${A}/members/${id}/dismiss`)); good(await O.patch(`${A}/departments/${surg}`, { doctorIds: [dS] }));
});

test('смена границы и набор прав переписку не включают и не забирают, архив только пустой', async () => {
  roleId = good(await O.post(A + '/roles', { name: 'Старший', permissions: ['appts.view', 'chats'] })).id;
  const id = good(await O.post(A + '/members', { name: 'Старший', role: 'custom', roleId })).id; assert.deepEqual((await row(id)).permissions, ['appts.view']); good(await O.patch(`${A}/members/${id}`, { permissions: ['appts.view', 'chats'] }));
  good(await O.patch(`${A}/members/${id}`, { reach: 'departments', departmentIds: [surg] })); assert.deepEqual((await row(id)).permissions, ['appts.view', 'chats']);
  good(await O.put(`${A}/roles/${roleId}`, { name: 'Старший', permissions: ['appts.view', 'patients'] })); assert.deepEqual((await row(id)).permissions, ['appts.view', 'patients', 'chats']);
  bad(await O.post(`${A}/departments/${surg}/archive`), 409, 'department_in_use');
  good(await O.patch(`${A}/departments/${surg}`, { doctorIds: [] })); bad(await O.post(`${A}/departments/${surg}/archive`), 409, 'department_in_use');
  good(await O.patch(`${A}/members/${id}`, { reach: 'clinic' })); assert.deepEqual((await row(id)).department_ids, []);
  good(await O.post(`${A}/departments/${surg}/archive`)); assert.deepEqual(good(await O.get(A + '/departments')).departments.map((d) => d.id), [heart]);
  good(await O.post(A + '/departments', { name: 'Хирургия' }));   // название архивного отделения свободно
});

test('филиальная граница: общий график медцентра закрыт, остальное как раньше; без границы всё открыто', async () => {
  const id = good(await O.post(A + '/members', { name: 'Стойка', role: 'admin', branchIds: [main] })).id, R = await join(clinic, id, 'Стойка', O);
  assert.equal((await row(id)).post, 'admin'); assert.ok(!(await row(id)).permissions.includes('chats'), 'переписка общая для филиалов, сама она не открывается');
  good(await O.patch(`${A}/members/${id}`, { permissions: ALL })); bad(await R.get('/clinic/api/app/schedule/calendar'), 403); good(await R.get('/clinic/api/app/notifications')); good(await R.get(`${A}/appts/${aS}`));
  bad(await O.patch(`${A}/members/${id}`, { branchIds: [] }), 400, 'branch_required'); good(await O.patch(`${A}/members/${id}`, { branchIds: [main, north] })); good(await R.get('/clinic/api/app/schedule/calendar'));
  await db.query(`UPDATE clinic_members SET branch_ids = '{}' WHERE id = $1`, [id]); good(await O.patch(`${A}/members/${id}`, { name: 'Стойка 2', branchIds: [] })); good(await R.get('/clinic/api/app/schedule/calendar'));   // прежний администратор всех филиалов
});
