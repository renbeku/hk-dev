// Кабинет медцентра: исполняющий обязанности и выбранный филиал.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
import { addDays, dowOf, localDay, momentOf } from '../src/zone.js';

let app, db, hk, clinic, heart, cardioN, dH, dS, dN, main, north, rooms = {};
const C = {}, ID = {};
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', today = localDay(new Date(), T), mon = addDays(today, 7);
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  c.k = k; await unlock(c); return c;
}
const add = async (name, by, body) => { ID[name] = good(await by.post(A + '/members', { name, ...body })).id; C[name] = await enter(good(await C.owner.post(`${A}/members/${ID[name]}/key`)).code, name); };
const me = async (c) => good(await c.get(A + '/me')).member;
const act = (by, who, instead, until = addDays(today, 5)) => by.post(`${A}/members/${ID[instead]}/acting`, { memberId: ID[who], until });
const end = (by, instead) => by.post(`${A}/members/${ID[instead]}/acting/end`);
const names = async (c) => good(await c.get(A + '/members')).map((m) => m.name).sort();
const last = async (action) => (await db.query('SELECT * FROM clinic_audit WHERE action = $1 ORDER BY id DESC LIMIT 1', [action])).rows[0];

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  clinic = good(await hk.post('/api/panel/clinics', { legalName: 'Альфа', name: 'Альфа', city: 'Ереван', email: 'a@clinic.am', timezone: T, currency: 'AMD', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  ID.owner = good(await hk.get('/api/panel/clinics/' + clinic)).members[0].id;
  C.owner = await enter(good(await hk.post(`/api/panel/clinics/${clinic}/members/${ID.owner}/key`, { identity: 'document' })).code, 'Главный');
  const doctor = async (name) => { const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'u' + Math.random().toString(36).slice(2, 10)])).rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [id]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, id]); return id; };
  dH = await doctor('Кардиолог Анна'); dS = await doctor('Хирург Борис'); dN = await doctor('Невролог Вера');
  main = good(await C.owner.get(A + '/branches'))[0].id; north = good(await C.owner.post(A + '/branches', { name: 'Север', tz: T })).id;
  for (const b of [main, north]) rooms[b] = good(await C.owner.post(`${A}/branches/${b}/rooms`, { name: '1' })).id;
  heart = good(await C.owner.post(A + '/departments', { name: 'Кардиология', doctorIds: [dH] })).id; cardioN = good(await C.owner.post(A + '/departments', { name: 'Хирургия', branchId: north, doctorIds: [dS] })).id;
  await add('manager', C.owner, { post: 'manager', branchIds: [main] }); await add('managerN', C.owner, { post: 'manager', branchIds: [north] });
  await add('chief', C.manager, { post: 'chief', branchIds: [main] }); await add('admin', C.manager, { post: 'admin', branchIds: [main] }); await add('reception', C.admin, { post: 'reception', branchIds: [main] });
  await add('head', C.chief, { post: 'head', departmentIds: [heart] }); await add('both', C.owner, { post: 'reception', branchIds: [main, north] });
  const pat = async (name, d, b, hm) => { good(await C.owner.post(A + '/shifts', { doctorId: d, branchId: b, roomId: rooms[b], from: mon, start: '09:00', end: '18:00' })); await unlock(C.owner); return good(await C.owner.post(A + '/appts', { doctorId: d, branchId: b, at: momentOf(mon, hm, T).toISOString(), minutes: 30, patient: { name } })); };
  await pat('Пациент Главного', dH, main, 600); await pat('Пациент Севера', dS, north, 600);
});
after(async () => { await app.close(); await db.end(); });

test('главврач на время становится управляющим: права и подчинённые меняются сразу, в срок возвращаются сами', async () => {
  bad(await act(C.chief, 'head', 'manager'), 404); bad(await act(C.managerN, 'chief', 'manager'), 404);
  assert.deepEqual(await names(C.chief), ['head']);
  assert.equal(good(await act(C.owner, 'chief', 'manager')).status, 'active');
  const m = await me(C.chief); assert.equal(m.post, 'manager'); assert.deepEqual(m.acting, { name: 'manager', until: addDays(today, 5) });
  assert.deepEqual(await names(C.chief), ['admin', 'head', 'reception']);
  const list = good(await C.owner.get(A + '/members')), row = (n) => list.find((x) => x.name === n);
  assert.equal(row('chief').post, 'chief'); assert.equal(row('chief').acting.name, 'manager'); assert.equal(row('manager').substitute.name, 'chief');
  // Управляющий временного управляющего не меняет, сам замещающий себя и того, кого замещает, тоже.
  assert.ok(!(await names(C.manager)).includes('chief')); await unlock(C.chief);
  bad(await C.chief.patch(`${A}/members/${ID.manager}`, { position: 'x' }), 404); bad(await end(C.chief, 'manager'), 404);
  const id = good(await C.chief.post(A + '/members', { name: 'Новый', post: 'admin', branchIds: [main] })).id; assert.ok(id);
  bad(await C.chief.post(A + '/members', { name: 'Ещё', post: 'manager', branchIds: [north] }), 403, 'not_subordinate');
  const log = await last('member.acting'); assert.deepEqual([log.target, log.after.instead, log.after.post], ['chief', 'manager', 'manager']);
  await db.query(`UPDATE clinic_acting SET until = now() - interval '1 second'`);
  assert.equal((await me(C.chief)).post, 'chief'); assert.equal((await me(C.chief)).acting, null); assert.deepEqual(await names(C.chief), ['head']);
  bad(await C.chief.post(A + '/members', { name: 'Ещё', post: 'admin', branchIds: [main] }), 403, 'not_subordinate');
});

test('кого нельзя: себя, старшего над младшим, чужой филиал, шире границы, двоих сразу; срок не в прошлом', async () => {
  await unlock(C.owner); await unlock(C.manager);
  bad(await act(C.owner, 'manager', 'manager'), 409, 'acting_place'); bad(await act(C.owner, 'manager', 'chief'), 409, 'acting_place');
  bad(await act(C.owner, 'reception', 'managerN'), 409, 'acting_place'); bad(await act(C.owner, 'both', 'manager'), 409, 'acting_place');
  bad(await act(C.owner, 'reception', 'head'), 409, 'acting_place');   // видит весь филиал, а заведующий только отделение
  bad(await act(C.owner, 'owner', 'manager'), 404); bad(await act(C.owner, 'reception', 'both'), 403, 'not_subordinate');
  bad(await act(C.owner, 'chief', 'manager', addDays(today, -1)), 400, 'bad_day'); bad(await act(C.owner, 'chief', 'manager', addDays(today, 400)), 400, 'bad_day');
  bad(await C.owner.post(`${A}/members/${ID.manager}/acting`, { until: today }), 400, 'acting_who');
  good(await act(C.manager, 'reception', 'admin')); bad(await act(C.manager, 'chief', 'admin'), 409); bad(await act(C.owner, 'reception', 'chief'), 409, 'acting_exists');
  assert.ok((await me(C.reception)).permissions.includes('schedule.edit'));
  good(await end(C.manager, 'admin')); assert.ok(!(await me(C.reception)).permissions.includes('schedule.edit')); bad(await end(C.manager, 'admin'), 409, 'bad_state');
  assert.equal((await last('member.acting_end')).target, 'reception');
});

test('переписка и чужие права не передаются', async () => {
  await unlock(C.owner); await unlock(C.manager);
  good(await C.owner.patch(`${A}/members/${ID.admin}`, { permissions: ['appts.view', 'appts.manage', 'patients', 'chats', 'notices', 'orders', 'staff.view', 'staff.manage'] }));
  good(await act(C.manager, 'reception', 'admin')); let p = (await me(C.reception)).permissions;
  assert.ok(!p.includes('chats') && !p.includes('orders') && !p.includes('notices') && p.includes('staff.manage')); bad(await C.reception.get('/clinic/api/app/chats'), 403);
  good(await end(C.owner, 'admin')); good(await act(C.owner, 'reception', 'admin')); p = (await me(C.reception)).permissions; assert.ok(p.includes('orders') && p.includes('notices') && !p.includes('chats'));
  assert.deepEqual((await db.query('SELECT permissions FROM clinic_members WHERE id = $1', [ID.reception])).rows[0].permissions.sort(), ['appts.manage', 'appts.view', 'patients'], 'в карточке права прежние');
  good(await end(C.owner, 'admin'));
});

test('управляющий ведёт второй филиал, пока там никого нет, потом он снова закрыт', async () => {
  await unlock(C.owner); const list = async () => good(await C.managerN.get(A + '/patients')).map((x) => x.name);
  assert.deepEqual(await list(), ['Пациент Севера']);
  good(await act(C.owner, 'managerN', 'manager')); assert.equal((await list()).length, 2); assert.equal(good(await C.managerN.get(A + '/branches')).length, 2);
  // Сверху выбран один филиал: остальное не показывается, чужой филиал по номеру не открыть.
  assert.deepEqual(good(await C.managerN.get(`${A}/patients?branch=${main}`)).map((x) => x.name), ['Пациент Главного']);
  good(await end(C.owner, 'manager')); assert.deepEqual(await list(), ['Пациент Севера']);
  for (const u of ['patients', 'waits', 'audit']) bad(await C.managerN.get(`${A}/${u}?branch=${main}`), 404, 'branch_not_found');
  assert.deepEqual(good(await C.owner.get(`${A}/patients?branch=${north}`)).map((x) => x.name), ['Пациент Севера']);
  const log = good(await C.owner.get(`${A}/audit?branch=${north}`)); const at = new Set((await db.query('SELECT DISTINCT branch_id FROM clinic_audit WHERE id = ANY($1)', [log.map((e) => e.id)])).rows.map((r) => r.branch_id));
  assert.ok(at.has(north) && at.has(null) && !at.has(main), 'свой филиал и общее, без чужого филиала');
  assert.deepEqual(good(await C.owner.get(`${A}/patients?branch=${clinic}`)), []);
});

test('врач замещает заведующего: временный вход, только его отделение, в срок закрывается, второй раз без нового ключа', async () => {
  await unlock(C.owner); await unlock(C.chief);
  bad(await C.chief.post(`${A}/members/${ID.head}/acting`, { doctorId: clinic, until: today }), 404, 'doctor_not_found');
  const r = good(await C.chief.post(`${A}/members/${ID.head}/acting`, { doctorId: dN, until: addDays(today, 3) })); assert.equal(r.status, 'invited'); assert.equal(good(await C.owner.get(A + '/members')).find((x) => x.id === r.id).accessUntil, addDays(today, 3));
  bad(await C.chief.post(`${A}/members/${r.id}/key`), 403); ID.temp = r.id; await unlock(C.owner);
  C.temp = await enter(good(await C.owner.post(`${A}/members/${r.id}/key`)).code, 'Врач');
  const m = await me(C.temp); assert.equal(m.post, 'head'); assert.deepEqual(m.departments, ['Кардиология']);
  assert.deepEqual(good(await C.temp.get(A + '/patients')).map((x) => x.name), ['Пациент Главного']); assert.equal(good(await C.temp.get(`${A}/appts?from=${mon}`)).appts.length, 1);
  await unlock(C.chief); good(await end(C.chief, 'head')); bad(await C.temp.get(A + '/me'), 401);
  const again = good(await C.chief.post(`${A}/members/${ID.head}/acting`, { doctorId: dN, until: today })); assert.deepEqual(again, { id: r.id, status: 'active' });
  await unlock(C.owner); bad(await C.owner.post(`${A}/members/${ID.chief}/acting`, { doctorId: dN, until: today }), 409, 'doctor_taken');
});

test('смена должности, увольнение и приостановка заканчивают или не расширяют замещение', async () => {
  await unlock(C.owner); good(await act(C.owner, 'chief', 'manager'));
  good(await C.owner.patch(`${A}/members/${ID.chief}`, { branchIds: [north] })); assert.equal((await me(C.chief)).acting, null);
  good(await C.owner.patch(`${A}/members/${ID.chief}`, { branchIds: [main] })); good(await act(C.owner, 'chief', 'manager'));
  good(await C.owner.post(`${A}/members/${ID.manager}/suspend`)); assert.equal((await me(C.chief)).post, 'manager', 'на время отпуска вход управляющего можно закрыть');
  good(await C.owner.post(`${A}/members/${ID.manager}/dismiss`)); assert.equal((await me(C.chief)).post, 'chief');
});
