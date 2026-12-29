// Кабинет медцентра: исполняющий обязанности и выбранный филиал.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { hotp, stepNow } from '../src/totp.js';
import { addDays, dowOf, localDay, momentOf } from '../src/zone.js';
import { tx } from '../src/lib.js';
import { purgeUser } from '../src/purge.js';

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
  await add('chief', C.manager, { post: 'chief', branchIds: [main] }); await add('admin', C.manager, { post: 'admin', branchIds: [main] }); await add('reception', C.manager, { post: 'reception', branchIds: [main] });
  await add('head', C.manager, { post: 'head', departmentIds: [heart] }); await add('both', C.owner, { post: 'reception', branchIds: [main, north] });
  await openAlways(db, clinic);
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

test('врачей принимает тот, кто сейчас замещает главврача, даже если назначил управляющий без этого права', async () => {
  await unlock(C.owner); await unlock(C.manager); const see = (c) => c.get('/clinic/api/app/workplaces/search?q=анна');
  assert.ok(!(await me(C.manager)).permissions.includes('doctors.manage')); bad(await see(C.manager), 403); bad(await see(C.head), 403); good(await see(C.chief));
  good(await act(C.manager, 'head', 'chief')); assert.ok((await me(C.head)).permissions.includes('doctors.manage')); good(await see(C.head));
  bad(await C.head.post(A + '/members', { name: 'Ещё', post: 'reception', branchIds: [main] }), 403, 'not_subordinate');
  good(await end(C.manager, 'chief')); bad(await see(C.head), 403);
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
  assert.ok((await me(C.reception)).permissions.includes('staff.manage')); assert.ok(!(await me(C.reception)).permissions.includes('schedule.edit'), 'график врачей администратор не меняет');
  good(await end(C.manager, 'admin')); assert.ok(!(await me(C.reception)).permissions.includes('staff.manage')); bad(await end(C.manager, 'admin'), 409, 'bad_state');
  assert.equal((await last('member.acting_end')).target, 'reception');
});

test('переписка и чужие права не передаются', async () => {
  await unlock(C.owner); await unlock(C.manager);
  good(await C.owner.patch(`${A}/members/${ID.admin}`, { permissions: ['appts.view', 'appts.manage', 'patients', 'chats', 'notices', 'goods', 'orders', 'staff.view', 'staff.manage'] }));
  good(await act(C.manager, 'reception', 'admin')); let p = (await me(C.reception)).permissions;
  assert.ok(!p.includes('chats') && !p.includes('goods') && !p.includes('notices') && p.includes('orders') && p.includes('staff.manage')); bad(await C.reception.get('/clinic/api/app/chats'), 403);
  good(await end(C.owner, 'admin')); good(await act(C.owner, 'reception', 'admin')); p = (await me(C.reception)).permissions; assert.ok(p.includes('goods') && p.includes('notices') && !p.includes('chats'));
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

test('временный вход врача по коду из приложения: ключ даёт владелец, в срок закрыты код, Passkey, открытый сеанс и новый ключ', async () => {
  await unlock(C.owner); await unlock(C.chief); good(await end(C.chief, 'head'));
  const dC = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active','Врач Кодов','kodov','Ереван') RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [dC]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, dC]);
  const stand = async () => good(await C.chief.post(`${A}/members/${ID.head}/acting`, { doctorId: dC, until: addDays(today, 3) })), key = async () => good(await C.owner.post(`${A}/members/${id}/key`)).code;
  const { id } = await stand(); bad(await C.chief.post(`${A}/members/${id}/key`), 403);
  const c = new Client(app), k = new Authenticator(), t = good(await c.post(A + '/activate', { key: await key() })), n = good(await c.post(A + '/activate/code', { ticket: t.ticket })), secret = n.secret.replace(/ /g, '');
  const code = async () => { await db.query('UPDATE clinic_codes SET last_step = $2 WHERE member_id = $1', [id, stepNow() - 5]); return hotp(secret, stepNow()); };
  good(await c.post(A + '/activate/finish', { ticket: t.ticket, code: hotp(secret, stepNow()), device: 'Врач', terms: true, phone: '+37477123456' }));
  let m = await me(c); assert.deepEqual([m.post, m.departments], ['head', ['Кардиология']]);
  good(await c.post(A + '/unlock', { code: await code() })); const p = good(await c.post(A + '/passkey/options')); good(await c.post(A + '/passkey', { challengeId: p.challengeId, response: k.create(p.options) }));
  // Ключ выдан и даже введён, но подключение не закончено: в срок закрывается и оно.
  const spare = new Client(app), half = good(await spare.post(A + '/activate', { key: await key() })), late = await key();
  const shut = async () => {
    bad(await c.get(A + '/me'), 401); bad(await c.post(A + '/unlock', { code: await code() }), 401); assert.deepEqual(good(await c.post(A + '/code/people')), []); bad(await c.post(A + '/code/login', { member: id, code: await code() }), 401, 'code_no_device');
    const o = good(await c.post(A + '/login/options')); bad(await c.post(A + '/login', { challengeId: o.challengeId, response: k.get(o.options) }), 403, 'access_closed');
    bad(await spare.post(A + '/activate/finish', { ticket: half.ticket, response: k.create(half.options), device: 'Второй' }), 400); bad(await new Client(app).post(A + '/activate', { key: late }), 400, 'bad_key');
  };
  await db.query(`UPDATE clinic_members SET access_until = now() - interval '1 second' WHERE id = $1`, [id]); await db.query(`UPDATE clinic_acting SET until = now() - interval '1 second' WHERE member_id = $1`, [id]); await shut();
  // Следующий срок: тот же вход и тот же код, новый ключ не нужен. Закончили раньше срока: закрыто сразу.
  assert.deepEqual(await stand(), { id, status: 'active' }); assert.equal(good(await c.post(A + '/code/people')).length, 1); good(await c.post(A + '/code/login', { member: id, code: await code() })); m = await me(c); assert.equal(m.post, 'head');
  good(await end(C.chief, 'head')); await shut(); await stand();
});

test('перенос отделения меняет филиал и у замещающих, показывает это заранее и закрывает то, что стало бы шире', async () => {
  await unlock(C.owner); await unlock(C.chief); const U = `${A}/departments/${heart}`, place = async (c) => (await me(c)).branchIds;
  const move = async (branchId, check) => good(await C.owner.patch(U, { branchId, ...(check ? { check } : {}) })), rows = async () => (await db.query('SELECT member_id, branch_ids, ended_at IS NULL AS on FROM clinic_acting ORDER BY id')).rows;
  good(await end(C.owner, 'head'));
  // Временный вход врача: филиал меняется и у него, и у заведующего. Проверка ничего не меняет.
  const t = good(await C.chief.post(`${A}/members/${ID.head}/acting`, { doctorId: dN, until: addDays(today, 3) })); assert.equal(t.id, ID.temp);
  const o = good(await C.temp.post(A + '/login/options')), l = good(await C.temp.post(A + '/login', { challengeId: o.challengeId, response: C.temp.k.get(o.options) })); good(await C.temp.post(A + '/login/finish', { ticket: l.ticket }));
  const was = await rows(), seen = await move(north, true);
  assert.deepEqual([seen.people.map((p) => p.id).sort(), seen.ended], [[ID.head, ID.temp].sort(), []]); assert.deepEqual(await rows(), was); assert.deepEqual(await place(C.head), [main]);
  await move(north); for (const c of [C.head, C.temp]) assert.deepEqual(await place(c), [north]);
  assert.equal((await me(C.temp)).post, 'head'); assert.deepEqual((await last('department.edit')).after.people.length, 2);
  await move(main); for (const c of [C.head, C.temp]) assert.deepEqual(await place(c), [main]);
  good(await end(C.owner, 'head')); assert.deepEqual((await move(north, true)).people.map((p) => p.id), [ID.head], 'закончившийся временный вход не считается');
  // Заведующий замещает главврача Главного: с отделением в другом филиале его права главврача открылись бы и там.
  good(await act(C.owner, 'head', 'chief')); assert.equal((await me(C.head)).post, 'chief');
  assert.deepEqual((await move(north, true)).ended, ['head']); assert.equal((await me(C.head)).post, 'chief', 'после проверки замещение на месте');
  await move(north); const m = await me(C.head); assert.deepEqual([m.post, m.acting, m.branchIds], ['head', null, [north]]);
  assert.deepEqual([(await last('member.acting_end')).target, (await last('member.acting_end')).after.instead], ['head', 'chief']);
  // Событие двух филиалов видно при выборе любого из них, номера филиалов наружу не уходят.
  for (const b of [main, north]) { const e = good(await C.owner.get(`${A}/audit?branch=${b}`)).find((x) => x.action === 'department.edit'); assert.ok(e && e.after.people.includes('head') && !e.after.branches, b); }
  await move(main);
});

test('график, отсутствия и история считаются по границе на сегодня, вместе с замещением', async () => {
  await unlock(C.owner); await unlock(C.managerN);
  const away = (c, doctorId) => c.post(A + '/absences', { doctorId, kind: 'vacation', from: addDays(today, 40), to: addDays(today, 41) }), rules = (c) => c.req('PUT', '/clinic/api/app/schedule/rules', { rules: { slot: 30, week: {}, breaks: [], horizon: 30, notice: 0, maxPerDay: 0 } });
  const here = async (c) => good(await c.get(`${A}/shifts?from=${mon}`)).doctors.find((d) => d.id === dH)?.here;
  bad(await away(C.managerN, dH), 409, 'doctor_other_branch'); assert.equal(await here(C.managerN), false); assert.equal((await rules(C.managerN)).status, 403);
  good(await act(C.owner, 'managerN', 'manager')); await unlock(C.managerN);
  assert.equal(await here(C.managerN), true); assert.equal((await me(C.managerN)).bounded, false); good(await rules(C.managerN));
  const id = good(await away(C.managerN, dH)).id;
  const seen = async (c, b) => good(await c.get(`${A}/audit${b ? '?branch=' + b : ''}`)).filter((e) => e.action === 'absence.create').length;
  assert.deepEqual([await seen(C.managerN, main), await seen(C.managerN, north), await seen(C.owner, main), await seen(C.owner, north)], [1, 0, 1, 0]);
  good(await end(C.owner, 'manager')); bad(await C.managerN.req('DELETE', `${A}/absences/${id}`), 409, 'doctor_other_branch'); assert.equal((await rules(C.managerN)).status, 403);
  // Регистратор вместо администратора своего филиала: права новые, граница прежняя.
  good(await C.owner.patch(`${A}/members/${ID.admin}`, { permissions: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'staff.view', 'staff.manage'] }));
  good(await act(C.owner, 'reception', 'admin')); await unlock(C.reception);
  bad(await away(C.reception, dS), 403, 'missing_permission'); assert.equal((await rules(C.reception)).status, 403); good(await C.owner.req('DELETE', `${A}/absences/${id}`));
  good(await end(C.owner, 'admin'));
});

test('смена должности, увольнение и приостановка заканчивают или не расширяют замещение', async () => {
  await unlock(C.owner); good(await act(C.owner, 'chief', 'manager'));
  good(await C.owner.patch(`${A}/members/${ID.chief}`, { branchIds: [north] })); assert.equal((await me(C.chief)).acting, null);
  good(await C.owner.patch(`${A}/members/${ID.chief}`, { branchIds: [main] })); good(await act(C.owner, 'chief', 'manager'));
  good(await C.owner.post(`${A}/members/${ID.manager}/suspend`)); assert.equal((await me(C.chief)).post, 'manager', 'на время отпуска вход управляющего можно закрыть');
  good(await C.owner.post(`${A}/members/${ID.manager}/dismiss`)); assert.equal((await me(C.chief)).post, 'chief');
});

/** Новый врач медцентра замещает заведующего и уже вошёл по временному входу. */
async function tempDoctor(login) {
  const d = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$1,'Ереван') RETURNING id`, [login])).rows[0].id;
  await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [d]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d]);
  await unlock(C.owner); const key = async (id) => good(await C.owner.post(`${A}/members/${id}/key`)).code;
  const { id } = good(await C.owner.post(`${A}/members/${ID.head}/acting`, { doctorId: d, until: addDays(today, 3) })), c = await enter(await key(id), login);
  assert.equal((await me(c)).post, 'head'); return { d, id, c, spare: await key(id) };
}
const free = async () => (await db.query('UPDATE clinic_acting SET ended_at = now() WHERE ended_at IS NULL')) && db.query(`UPDATE clinic_members m SET access_until = now() WHERE EXISTS (SELECT 1 FROM clinic_acting a WHERE a.member_id = m.id AND a.temp)`);
const shut = async (x) => {
  bad(await x.c.get(A + '/me'), 401); bad(await x.c.get(A + '/patients'), 401); bad(await new Client(app).post(A + '/activate', { key: x.spare }), 400, 'bad_key');
  const o = good(await x.c.post(A + '/login/options')); bad(await x.c.post(A + '/login', { challengeId: o.challengeId, response: x.c.k.get(o.options) }), 403, 'access_closed');
};

test('врач ушёл из медцентра или его аккаунт закрыт: временный вход и замещение заканчиваются сразу', async () => {
  await free(); await unlock(C.owner); const over = async (x) => (await db.query('SELECT ended_at IS NOT NULL AS over FROM clinic_acting WHERE member_id = $1 ORDER BY created_at DESC LIMIT 1', [x.id])).rows[0].over;
  // Исключил медцентр, ушёл сам, поправили состав в панели, заблокировали аккаунт, удалили аккаунт.
  const ways = {
    kicked: async () => good(await C.owner.post('/clinic/api/app/workplaces/remove', { peerId: ways.d })),
    panel: async () => good(await hk.req('PUT', `/api/panel/profiles/${clinic}/staff`, { reason: 'Состав врачей изменён', doctorIds: (await db.query('SELECT doctor_id FROM clinic_staff WHERE clinic_id = $1 AND doctor_id <> $2', [clinic, ways.d])).rows.map((r) => r.doctor_id) })),
    blocked: async () => { good(await hk.post(`/api/panel/accounts/${ways.d}/block`, { reason: 'Проверка аккаунта' })); },
    purged: async () => assert.equal(await tx(db, (q) => purgeUser(q, ways.d, app)), true),       // стёрли сразу: от врача остаётся только имя в прошлых приёмах
    raw_staff: () => db.query('DELETE FROM clinic_staff WHERE doctor_id = $1', [ways.d]),        // мимо кода: держит проверка при запросе
    raw_status: () => db.query(`UPDATE users SET status = 'deleted' WHERE id = $1`, [ways.d]),
  };
  for (const w of ['kicked', 'panel', 'blocked', 'purged', 'raw_staff', 'raw_status']) {
    const x = await tempDoctor(w); ways.d = x.d; await ways[w](); await shut(x);
    if (!w.startsWith('raw')) { assert.equal(await over(x), true, w); const e = await last('member.acting_end'); assert.deepEqual([e.target, e.after.instead], [(await db.query('SELECT full_name FROM clinic_members WHERE id = $1', [x.id])).rows[0].full_name, 'head']); }
    // Прежнее не мешает назначить другого.
    await unlock(C.owner); const next = await C.owner.post(`${A}/members/${ID.head}/acting`, { doctorId: dN, until: today }); assert.equal(next.status, 200, w + JSON.stringify(next.json)); await free();
  }
});

test('у замещающего не больше прав, чем сейчас у того, кого замещают', async () => {
  await free(); await unlock(C.owner);
  await add('boss', C.owner, { post: 'manager', branchIds: [main] }); await add('clerk', C.owner, { post: 'reception', branchIds: [main] });
  const stand = async () => { await unlock(C.owner); good(await act(C.owner, 'clerk', 'boss')); assert.equal((await me(C.clerk)).post, 'manager'); }, edit = async (who, b) => { await unlock(C.owner); return good(await C.owner.patch(`${A}/members/${ID[who]}`, b)); };
  // Забрали одно право: у замещающего его тоже нет, вернули: снова есть.
  await stand(); const all = (await me(C.boss)).permissions; assert.ok((await me(C.clerk)).permissions.includes('schedule.edit'));
  await edit('boss', { permissions: all.filter((p) => p !== 'schedule.edit') }); assert.ok(!(await me(C.clerk)).permissions.includes('schedule.edit')); assert.equal((await me(C.clerk)).post, 'manager');
  await edit('boss', { permissions: all }); assert.ok((await me(C.clerk)).permissions.includes('schedule.edit'));
  // Понизили: замещение закончилось и не оживает, когда должность вернули.
  await edit('boss', { post: 'admin' }); let m = await me(C.clerk); assert.deepEqual([m.post, m.acting], ['reception', null]); assert.ok(!m.permissions.includes('staff.manage'));
  await unlock(C.clerk); bad(await C.clerk.post(`${A}/members/${ID.head}/suspend`), 403); await edit('boss', { post: 'manager' }); assert.equal((await me(C.clerk)).post, 'reception');
  // Перевели в другой филиал: свои записи замещающего там не нужны, замещение закончилось.
  await stand(); await C.owner.post(`${A}/members/${ID.managerN}/suspend`); await edit('boss', { branchIds: [north] }); m = await me(C.clerk); assert.deepEqual([m.post, m.branchIds], ['reception', [main]]); await edit('boss', { branchIds: [main] });
  // Срок доступа того, кого замещают, вышел: держит проверка при запросе.
  await stand(); await db.query(`UPDATE clinic_members SET access_until = now() - interval '1 second' WHERE id = $1`, [ID.boss]); assert.equal((await me(C.clerk)).post, 'reception'); await db.query('UPDATE clinic_members SET access_until = NULL WHERE id = $1', [ID.boss]);
  assert.equal((await me(C.clerk)).post, 'manager'); await edit('boss', { post: 'admin' });
});

test('временный вход врача сужается вместе с тем, кого он замещает; закончившийся не мешает закрыть филиал', async () => {
  await free(); await unlock(C.owner); const eyes = good(await C.owner.post(A + '/departments', { name: 'Глазное', doctorIds: [dN] })).id, both = good(await C.owner.patch(`${A}/members/${ID.head}`, { departmentIds: [heart, eyes] })); assert.ok(both);
  const x = await tempDoctor('narrow'); assert.deepEqual((await me(x.c)).departments.sort(), ['Глазное', 'Кардиология']);
  await unlock(C.owner); good(await C.owner.patch(`${A}/members/${ID.head}`, { departmentIds: [heart] })); let m = await me(x.c); assert.deepEqual([m.post, m.departments], ['head', ['Кардиология']]);
  good(await C.owner.post(`${A}/members/${ID.head}/dismiss`)); await shut(x);
  const spare = good(await C.owner.post(A + '/branches', { name: 'Запасной', tz: T })).id; await db.query('UPDATE clinic_members SET branch_ids = $2 WHERE id = $1', [x.id, [spare]]); await unlock(C.owner); good(await C.owner.post(`${A}/branches/${spare}/archive`));
});

test('свои права замещающего действуют в его границах, временные в границах того, кого он замещает', async () => {
  await free(); await unlock(C.owner);
  const patient = async (name, d, b, room, hm) => { good(await C.owner.post(A + '/shifts', { doctorId: d, branchId: b, roomId: room, from: mon, start: '09:00', end: '18:00' })); await unlock(C.owner); return good(await C.owner.post(A + '/appts', { doctorId: d, branchId: b, at: momentOf(mon, hm, T).toISOString(), minutes: 30, patient: { name } })); };
  const room = good(await C.owner.post(`${A}/branches/${main}/rooms`, { name: 'Второй' })).id, dX = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active','Врач Другой','drugoy','Ереван') RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [dX]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, dX]); await openAlways(db, clinic); await patient('Пациент Другого Врача', dX, main, room, 660);
  await add('ruler', C.owner, { post: 'manager', branchIds: [main] }); await add('cardio', C.owner, { post: 'head', departmentIds: [heart] }); await add('rulerN', C.owner, { post: 'manager', branchIds: [north] });
  const list = async (c, q = '') => good(await c.post(A + '/patients/search' + q, {})).map((p) => p.name).sort(), seen = async (c) => good(await c.get(`${A}/appts?from=${mon}&to=${mon}`)), set = async (who, permissions) => { await unlock(C.owner); good(await C.owner.patch(`${A}/members/${ID[who]}`, { permissions })); };
  const before = await list(C.cardio), all = (await me(C.ruler)).permissions, whole = await list(C.ruler); assert.deepEqual(before, ['Пациент Главного']); assert.ok(whole.includes('Пациент Другого Врача'));
  // У управляющего права на пациентов нет: заведующий видит только своих, хотя записи ему открыты по всему филиалу.
  await unlock(C.owner); good(await act(C.owner, 'cardio', 'ruler')); await set('ruler', all.filter((p) => p !== 'patients'));
  const m = await me(C.cardio); assert.equal(m.post, 'manager'); assert.ok(m.permissions.includes('patients') && m.permissions.includes('staff.manage')); assert.deepEqual(await list(C.cardio), before);
  const text = JSON.stringify(await seen(C.cardio)); assert.ok(text.includes(dX), 'записи всего филиала');
  const other = (await db.query(`SELECT id FROM clinic_patients WHERE name = 'Пациент Другого Врача'`)).rows[0].id, own = (await db.query(`SELECT id FROM clinic_patients WHERE name = 'Пациент Главного'`)).rows[0].id;
  bad(await C.cardio.get(`${A}/patients/${other}`), 404); good(await C.cardio.get(`${A}/patients/${own}`));
  await set('ruler', all); assert.deepEqual(await list(C.cardio), whole); good(await C.cardio.get(`${A}/patients/${other}`));
  // Второй филиал: своё право там не действует, временное не действует в своём.
  await unlock(C.owner); good(await end(C.owner, 'ruler')); const north0 = (await me(C.rulerN)).permissions; good(await act(C.owner, 'rulerN', 'ruler')); await set('ruler', all.filter((p) => p !== 'patients'));
  assert.deepEqual((await me(C.rulerN)).branchIds.sort(), [main, north].sort()); assert.deepEqual(await list(C.rulerN), ['Пациент Севера']); { const x = await me(C.rulerN); assert.deepEqual([x.bounded, x.somePatients], [false, true]); } assert.deepEqual(await list(C.rulerN, '?branch=' + main), []); bad(await C.rulerN.get(`${A}/patients/${own}`), 404);
  await set('ruler', all); await set('rulerN', north0.filter((p) => p !== 'patients'));
  const now = await list(C.rulerN); assert.ok(now.includes('Пациент Главного') && !now.includes('Пациент Севера')); await set('rulerN', north0); assert.ok((await list(C.rulerN)).includes('Пациент Севера'));
  await unlock(C.owner); good(await end(C.owner, 'ruler'));
  // Границы одинаковые: регистратор того же филиала видит телефон в окне приёма, как и до замещения.
  await db.query('UPDATE clinic_members SET branch_ids = $2 WHERE id = $1', [ID.clerk, [main]]); const visit = good(await C.clerk.get(`${A}/appts?from=${mon}`)).appts.find((x) => x.patient === 'Пациент Главного').id, tel = async () => good(await C.clerk.get(`${A}/appts/${visit}`)).patient.phone;
  await unlock(C.owner); good(await C.owner.patch(`${A}/patients/${own}`, { phone: '+37491123456' })); const was = await tel(); assert.equal(was, '+37491123456');
  await set('ruler', all.filter((p) => p !== 'patients')); await unlock(C.owner); good(await act(C.owner, 'clerk', 'ruler')); assert.equal((await me(C.clerk)).post, 'manager'); assert.equal(await tel(), was);
  // Права, которое у управляющего забрали, замещающий его главврач никому не раздаёт, хотя сам его имеет.
  await unlock(C.owner); good(await end(C.owner, 'ruler')); good(await act(C.owner, 'chief', 'ruler')); await unlock(C.chief);
  assert.ok((await me(C.chief)).permissions.includes('patients')); const hire = (permissions) => C.chief.post(A + '/members', { name: 'Стойка Вторая', post: 'reception', branchIds: [main], permissions });
  bad(await hire(['appts.view', 'patients']), 403, 'rights_exceed'); const { id } = good(await hire(['appts.view'])); bad(await C.chief.patch(`${A}/members/${id}`, { permissions: ['appts.view', 'patients'] }), 403, 'rights_exceed');
  // Во время замещения владелец открыл второй филиал и управляющему, и главврачу: сотрудников замещающий принимает по-прежнему, но только в филиале замещения.
  const both = async (who) => { await unlock(C.owner); good(await C.owner.patch(`${A}/members/${ID[who]}`, { branchIds: [main, north] })); }, at = (name, b) => C.chief.post(A + '/members', { name, post: 'reception', branchIds: [b], permissions: ['appts.view'] });
  await unlock(C.owner); good(await C.owner.post(`${A}/members/${ID.rulerN}/suspend`)); await both('ruler'); await both('chief'); assert.equal((await me(C.chief)).post, 'manager');
  good(await at('Стойка Третья', main)); assert.equal((await at('Стойка Севера', north)).status, 403);
  await unlock(C.owner); good(await end(C.owner, 'ruler'));
});
