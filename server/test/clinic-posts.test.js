// Кабинет медцентра: должности, филиалы, подчинение и ключи сотрудников, которые выдаёт владелец.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { POSTS, POST_RIGHTS } from '../src/clinic-posts.js';

let app, db, hk, clinic, other, heart, surg, cardioN, dH, dS, main, north;
const SHARED = ['chats', 'notices', 'profile.edit'], own = (post) => POST_RIGHTS[post].filter((p) => !SHARED.includes(p)).sort();
const C = {}, ID = {};   // вход и номер сотрудника по должности
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const row = async (id) => (await db.query('SELECT * FROM clinic_members WHERE id = $1', [id])).rows[0];
const last = async (action) => (await db.query('SELECT * FROM clinic_audit WHERE action = $1 ORDER BY id DESC LIMIT 1', [action])).rows[0];
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  c.k = k; await unlock(c); return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
const key = async (id, by = C.owner) => good(await by.post(`${A}/members/${id}/key`)).code;
const add = (by, body) => by.post(A + '/members', { name: 'Человек', ...body });
const names = async (c) => good(await c.get(A + '/members')).filter((m) => m.status !== 'dismissed').map((m) => m.name).sort();
const card = async (c, id) => good(await c.get(A + '/members')).find((m) => m.id === id);
async function clinicOf(name, email) {
  const id = good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email, timezone: T, currency: 'AMD', owner: { name: 'Хозяин ' + name, phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + id)).members[0].id;
  return { id, mid, c: await enter(good(await hk.post(`/api/panel/clinics/${id}/members/${mid}/key`, { identity: 'document' })).code, 'Главный') };
}

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  const x = await clinicOf('Альфа', 'a@clinic.am'); clinic = x.id; C.owner = x.c; ID.owner = x.mid; other = await clinicOf('Бета', 'b@clinic.am');
  const doctor = async (name) => { const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'u' + Math.random().toString(36).slice(2, 10)])).rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [id]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, id]); return id; };
  dH = await doctor('Кардиолог'); dS = await doctor('Хирург');
  main = good(await C.owner.get(A + '/branches'))[0].id; north = good(await C.owner.post(A + '/branches', { name: 'Север', tz: T })).id;
  heart = good(await C.owner.post(A + '/departments', { name: 'Кардиология', doctorIds: [dH] })).id; surg = good(await C.owner.post(A + '/departments', { name: 'Хирургия', doctorIds: [dS] })).id;
  cardioN = good(await C.owner.post(A + '/departments', { name: 'Кардиология', branchId: north, doctorIds: [dH] })).id;
});
after(async () => { await app.close(); await db.end(); });

test('центр с одним филиалом: управляющему и главврачу открыто всё, что положено по должности, новый филиал сам им не открывается', async () => {
  const o = other.c, m = good(await add(o, { name: 'Управляющий Б', post: 'manager' })).id, b = good(await o.get(A + '/branches'))[0].id;
  assert.deepEqual((await row(m)).branch_ids, [b]); assert.deepEqual([...(await row(m)).permissions].sort(), [...POST_RIGHTS.manager].sort());
  const c = await enter(good(await o.post(`${A}/members/${m}/key`)).code, 'Бета'), a = good(await add(c, { name: 'Админ Б', post: 'admin' })).id; assert.ok((await row(a)).permissions.includes('chats'));
  assert.equal(good(await c.get(A + '/me')).member.bounded, false); good(await c.get('/clinic/api/app/schedule/calendar'));
  await db.query(`INSERT INTO clinic_patients(clinic_id, name) VALUES($1,'Без записей')`, [other.id]); assert.equal(good(await c.get(A + '/patients')).length, 1);
  good(await o.post(A + '/branches', { name: 'Второй', tz: T })); assert.equal(good(await c.get(A + '/me')).member.bounded, true); assert.equal(good(await c.get(A + '/branches')).length, 1); assert.equal(good(await c.get(A + '/patients')).length, 0);
  bad(await add(o, { post: 'admin' }), 400, 'branch_required');
});

test('владелец назначает управляющего, тот главврача, администратора и ниже; общее для филиалов само не открывается', async () => {
  bad(await add(C.owner, { post: 'manager' }), 400, 'branch_required'); bad(await add(C.owner, {}), 400, 'post_required'); bad(await add(C.owner, { post: 'head' }), 400, 'department_required');
  for (const post of ['owner', 'nurse', 'doctor']) bad(await add(C.owner, { post }), 400);
  ID.manager = good(await add(C.owner, { name: 'Управляющий', post: 'manager', branchIds: [main] })).id; ID.managerN = good(await add(C.owner, { name: 'Управляющий С', post: 'manager', branchIds: [north] })).id;
  for (const p of ['manager', 'managerN']) C[p] = await enter(await key(ID[p]), p);
  ID.chief = good(await add(C.manager, { name: 'Главврач', post: 'chief' })).id; ID.admin = good(await add(C.manager, { name: 'Администратор', post: 'admin' })).id; ID.other = good(await add(C.owner, { name: 'Бухгалтер', post: 'other', position: 'Бухгалтер', permissions: ['orders'] })).id;
  assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND title = 'Сотрудник ждёт ключ'`, [clinic])).rows[0].n, 2, 'владелец узнаёт, кому нужен ключ');
  for (const p of ['chief', 'admin', 'other']) C[p] = await enter(await key(ID[p]), p);
  ID.head = good(await add(C.manager, { name: 'Зав Кардио', post: 'head', departmentIds: [heart] })).id; ID.head2 = good(await add(C.manager, { name: 'Зав Хирургией', post: 'head', departmentIds: [surg] })).id; ID.reception = good(await add(C.manager, { name: 'Регистратор', post: 'reception' })).id;
  for (const p of ['head', 'reception']) C[p] = await enter(await key(ID[p]), p);
  for (const p of ['manager', 'chief', 'admin', 'reception', 'head']) { const m = await card(C.owner, ID[p]); assert.deepEqual([[...m.permissions].sort(), m.rightsChanged, m.branchIds, m.wide], [own(p), false, [main], false], p); }
  const boss = Object.fromEntries(good(await C.owner.get(A + '/members')).map((m) => [m.name, m.boss]));
  assert.deepEqual([boss['Управляющий'], boss['Главврач'], boss['Администратор'], boss['Зав Кардио'], boss['Регистратор'], boss['Бухгалтер'], boss['Хозяин Альфа']], ['Хозяин Альфа', 'Управляющий', 'Управляющий', 'Главврач', 'Администратор', 'Хозяин Альфа', null]);
  assert.deepEqual(await names(C.manager), ['Администратор', 'Главврач', 'Зав Кардио', 'Зав Хирургией', 'Регистратор']); assert.deepEqual(await names(C.chief), ['Администратор', 'Зав Кардио', 'Зав Хирургией', 'Регистратор']); assert.deepEqual(await names(C.admin), ['Регистратор']); assert.deepEqual(await names(C.head), []); assert.deepEqual(await names(C.managerN), []);
  assert.deepEqual([(await card(C.admin, ID.reception)).can, (await card(C.chief, ID.head)).can, (await card(C.manager, ID.admin)).can, (await card(C.owner, ID.admin)).can], [['edit', 'suspend'], ['edit', 'suspend', 'dismiss', 'acting'], ['edit', 'suspend', 'dismiss', 'acting'], ['edit', 'suspend', 'dismiss', 'acting', 'key', 'reset']]);
});

test('в филиале один управляющий и один главврач, один человек может вести несколько филиалов', async () => {
  bad(await add(C.owner, { post: 'manager', branchIds: [main] }), 409, 'manager_exists'); bad(await add(C.manager, { post: 'chief' }), 409, 'chief_exists'); bad(await add(C.owner, { post: 'chief', branchIds: [main, north] }), 409, 'chief_exists');
  bad(await C.owner.patch(`${A}/members/${ID.manager}`, { branchIds: [main, north] }), 409, 'manager_exists');
  const id = good(await add(C.managerN, { name: 'Главврач С', post: 'chief' })).id; assert.deepEqual((await row(id)).branch_ids, [north]); good(await C.owner.post(`${A}/members/${id}/dismiss`));
  good(await C.owner.patch(`${A}/members/${ID.chief}`, { branchIds: [main, north] })); const m = await card(C.owner, ID.chief); assert.equal(m.wide, true); assert.equal(m.boss, 'Управляющий, Управляющий С');
  assert.equal((await names(C.manager)).includes('Главврач'), false, 'главврачом двух филиалов управляет владелец'); good(await C.owner.patch(`${A}/members/${ID.chief}`, { branchIds: [main] }));
});

test('никто не назначает равных и старших, не меняет себя, чужих и другой филиал', async () => {
  const NO = { manager: ['manager', 'other'], chief: ['manager', 'chief', 'other'], admin: ['manager', 'chief', 'head', 'admin', 'other'] };
  for (const [who, list] of Object.entries(NO)) for (const post of list) bad(await add(C[who], { post, departmentIds: [heart] }), 403, 'not_subordinate');
  // Администратор своих регистраторов меняет, но новых людей принимают управляющий, главврач или владелец.
  bad(await add(C.chief, { post: 'head', departmentIds: [surg] }), 409, 'department_has_head'); bad(await add(C.chief, { post: 'admin', branchIds: [north] }), 403, 'not_subordinate');
  bad(await add(C.admin, { post: 'reception' }), 403, 'hire_by_manager'); bad(await add(C.manager, { post: 'head', departmentIds: [heart] }), 409, 'department_has_head'); bad(await add(C.manager, { post: 'head', departmentIds: [cardioN] }), 403, 'not_subordinate');
  for (const post of ['chief', 'admin', 'reception']) bad(await add(C.manager, { post, branchIds: [north] }), 403, 'not_subordinate'); bad(await add(C.manager, { post: 'admin', branchIds: [main, north] }), 403, 'not_subordinate');
  const ALIEN = { manager: ['owner', 'manager', 'managerN', 'other'], managerN: ['owner', 'manager', 'chief', 'admin', 'head', 'reception'], chief: ['owner', 'manager', 'managerN', 'chief', 'other'], admin: ['owner', 'manager', 'chief', 'admin', 'head', 'other'] };
  for (const [who, list] of Object.entries(ALIEN)) for (const t of list) { bad(await C[who].patch(`${A}/members/${ID[t]}`, { name: 'Другой' }), 404, 'not_found'); bad(await C[who].post(`${A}/members/${ID[t]}/suspend`), 404, 'not_found'); }
  for (const p of ['head', 'reception', 'other']) { bad(await add(C[p], { post: 'reception' }), 403, 'missing_permission'); bad(await C[p].patch(`${A}/members/${ID.reception}`, { name: 'Другой' }), 403, 'missing_permission'); }
  bad(await C.manager.patch(`${A}/members/${ID.admin}`, { post: 'manager' }), 403, 'not_subordinate'); bad(await C.admin.patch(`${A}/members/${ID.reception}`, { branchIds: [north] }), 403, 'not_subordinate'); assert.deepEqual((await row(ID.reception)).branch_ids, [main], 'отказ ничего не сохраняет');
  bad(await C.owner.patch(`${A}/members/${ID.owner}`, { name: 'Другой' }), 403, 'owner_by_healkap'); bad(await other.c.patch(`${A}/members/${ID.admin}`, { name: 'Другой' }), 404); bad(await other.c.post(`${A}/members/${ID.admin}/key`), 404);
});

test('больше своих прав никто не даёт, общее для всех филиалов открывает только владелец', async () => {
  const R = POST_RIGHTS.reception.filter((p) => p !== 'notices');
  for (const p of ['orders', 'schedule.edit']) good(await C.admin.patch(`${A}/members/${ID.reception}`, { permissions: R })) && p === 'orders' && bad(await C.admin.patch(`${A}/members/${ID.reception}`, { permissions: [...R, p] }), 403, 'rights_exceed');
  bad(await C.admin.patch(`${A}/members/${ID.reception}`, { permissions: [...R, 'chats'] }), 403, 'rights_exceed'); good(await C.owner.patch(`${A}/members/${ID.admin}`, { permissions: [...own('admin'), 'chats'] }));
  bad(await C.admin.patch(`${A}/members/${ID.reception}`, { permissions: [...R, 'chats'] }), 403, 'rights_exceed'); good(await C.admin.get('/clinic/api/app/chats')); good(await C.manager.patch(`${A}/members/${ID.admin}`, { name: 'Администратор', permissions: [...own('admin'), 'chats'] }));
  assert.equal((await card(C.owner, ID.admin)).rightsChanged, true); good(await C.owner.patch(`${A}/members/${ID.admin}`, { permissions: own('admin') })); bad(await C.admin.get('/clinic/api/app/chats'), 403);
  // Руководящие права регистратору и заведующему не достаются, даже если попали в базу.
  await db.query('UPDATE clinic_members SET permissions = $2 WHERE id = ANY($1)', [[ID.reception, ID.head], [...own('head'), 'staff.manage', 'departments.manage']]);
  bad(await C.reception.get(A + '/members'), 403, 'missing_permission'); bad(await C.head.post(A + '/departments', { name: 'Своё' }), 403, 'missing_permission'); bad(await add(C.head, { post: 'reception' }), 403, 'missing_permission');
  await db.query('UPDATE clinic_members SET permissions = $2 WHERE id = $1', [ID.reception, own('reception')]); await db.query('UPDATE clinic_members SET permissions = $2 WHERE id = $1', [ID.head, own('head')]);
  // Урезанный управляющий не наделяет заведующего тем, чего у него нет.
  good(await C.owner.patch(`${A}/members/${ID.manager}`, { permissions: own('manager').filter((p) => p !== 'audit.view') }));
  const id = good(await C.chief.post(A + '/departments', { name: 'Неврология' })).id, h = good(await add(C.manager, { name: 'Зав Н', post: 'head', departmentIds: [id] })).id; assert.ok(!(await row(h)).permissions.includes('audit.view'));
  good(await C.chief.post(`${A}/members/${h}/dismiss`)); assert.equal((await db.query('SELECT head_id FROM clinic_departments WHERE id = $1', [id])).rows[0].head_id, null, 'после увольнения заведующего отделение свободно');
  good(await C.owner.patch(`${A}/members/${ID.manager}`, { permissions: own('manager') }));
});

test('врачей принимают и убирают управляющий, главврач и владелец, врача из другого филиала убирает владелец', async () => {
  const W = '/clinic/api/app/workplaces', fresh = async (name) => { const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'w' + Math.random().toString(36).slice(2, 10)])).rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [id]); return id; };
  const a = await fresh('Новый Врач'), b = await fresh('Просит Врач');
  // Даже если право записали в базу администратору, сервер его не даёт.
  await db.query("UPDATE clinic_members SET permissions = array_append(permissions, 'doctors.manage') WHERE id = $1", [ID.admin]);
  for (const p of ['admin', 'reception', 'head', 'other']) { bad(await C[p].get(W + '/search?q=Новый'), 403, 'missing_permission'); bad(await C[p].post(W, { peerId: a }), 403, 'missing_permission'); bad(await C[p].post(W + '/remove', { peerId: dH }), 403, 'missing_permission'); }
  await db.query("UPDATE clinic_members SET permissions = array_remove(permissions, 'doctors.manage') WHERE id = $1", [ID.admin]);
  const ask = async (d) => (await db.query("INSERT INTO clinic_links(clinic_id, doctor_id, initiated_by) VALUES($1,$2,'doctor') RETURNING id", [clinic, d])).rows[0].id, id = await ask(b);
  bad(await C.admin.post(`${W}/${id}/accept`), 403, 'missing_permission'); assert.equal(good(await C.manager.post(`${W}/${id}/accept`)).status, 'moderation');
  good(await C.chief.post(W, { peerId: a })); good(await C.chief.post(`${W}/${good(await C.chief.get(W)).links.find((l) => l.peer.id === a).id}/cancel`));
  // dH работает и в отделении другого филиала, новый врач только в этом.
  for (const p of ['manager', 'chief']) { bad(await C[p].post(W + '/remove', { peerId: dH }), 403, 'doctor_elsewhere'); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, a]); good(await C[p].post(W + '/remove', { peerId: a })); }
});

test('главврач принимает, меняет и увольняет весь персонал филиала, кроме управляющего', async () => {
  const dep = good(await C.chief.post(A + '/departments', { name: 'Новое' })).id;
  for (const [post, extra] of [['admin'], ['reception'], ['head', { departmentIds: [dep] }]]) {
    const id = good(await add(C.chief, { name: 'Принят ' + post, post, ...extra })).id; assert.deepEqual((await row(id)).branch_ids, [main]); assert.deepEqual([...(await row(id)).permissions].sort(), own(post));
    good(await C.chief.patch(`${A}/members/${id}`, { name: 'Изменён ' + post })); assert.deepEqual((await card(C.chief, id)).can.slice(0, 3), ['edit', 'suspend', 'dismiss']); good(await C.chief.post(`${A}/members/${id}/dismiss`)); assert.equal((await row(id)).status, 'dismissed');
  }
  // Того, кого приостановил управляющий, главврач не возвращает.
  good(await C.manager.post(`${A}/members/${ID.admin}/suspend`)); bad(await C.chief.post(`${A}/members/${ID.admin}/restore`), 403, 'suspended_above'); good(await C.manager.post(`${A}/members/${ID.admin}/restore`)); C.admin = await enter(await key(ID.admin), 'admin');
  bad(await C.chief.post(`${A}/members/${ID.manager}/dismiss`), 404, 'not_found'); good(await C.chief.post(`${A}/departments/${dep}/archive`));
});

test('каждая должность видит только своё', async () => {
  const on = async (c, url) => (await c.get('/clinic/api/app' + url)).status;
  const SEE = { '/clinic/appts': ['manager', 'chief', 'head', 'admin', 'reception'], '/chats': [], '/notifications': [], '/schedule/calendar': [], '/clinic/audit': ['manager', 'chief', 'head'], '/clinic/members': ['manager', 'chief', 'head', 'admin'], '/clinic/departments': ['manager', 'chief', 'head', 'admin'], '/sales': ['other'], '/posts/my': [], '/clinic/roles': [], '/clinic/settings': [], '/subscription': [], '/e2ee/rotate': [] };
  for (const [u, who] of Object.entries(SEE)) for (const p of POSTS) assert.equal(await on(C[p], u + (u === '/clinic/appts' ? '?from=2099-01-01' : '')), who.includes(p) ? 200 : 403, p + ' ' + u);
  const d = good(await C.head.get(A + '/departments')); assert.deepEqual([d.departments.map((x) => x.id), d.doctors.map((x) => [x.id, x.departmentIds])], [[heart], [[dH, [heart]]]]); assert.deepEqual(good(await C.admin.get(A + '/departments')), { departments: [], doctors: [] });
});

test('отделения по филиалам: чужих не видно и не изменить, врач в разных филиалах может быть в разных отделениях', async () => {
  const l = good(await C.owner.get(A + '/departments')); assert.deepEqual(l.doctors.find((x) => x.id === dH).departmentIds.sort(), [heart, cardioN].sort()); assert.equal(l.departments.filter((x) => x.name === 'Кардиология').length, 2);
  assert.deepEqual(good(await C.managerN.get(A + '/departments')).departments.map((x) => x.id), [cardioN]); assert.ok(!good(await C.chief.get(A + '/departments')).departments.some((x) => x.id === cardioN));
  bad(await C.managerN.patch(`${A}/departments/${heart}`, { name: 'Моё' }), 404, 'department_not_found'); bad(await C.managerN.post(`${A}/departments/${heart}/archive`), 404); bad(await C.managerN.post(A + '/departments', { name: 'Моё', branchId: main }), 404, 'branch_not_found'); bad(await C.managerN.patch(`${A}/departments/${cardioN}`, { branchId: main }), 404, 'branch_not_found');
  const id = good(await C.managerN.post(A + '/departments', { name: 'Лор' })).id; assert.equal((await db.query('SELECT branch_id FROM clinic_departments WHERE id = $1', [id])).rows[0].branch_id, north); bad(await C.owner.post(`${A}/branches/${north}/archive`), 409);
  // Отделение переносят в другой филиал: заведующий переходит с ним, врач со своим отделением там остаётся в своём.
  bad(await C.owner.patch(`${A}/departments/${heart}`, { branchId: north }), 409, 'conflict'); good(await C.owner.patch(`${A}/departments/${heart}`, { branchId: north, name: 'Сердце' }));
  assert.deepEqual((await row(ID.head)).branch_ids, [north]); assert.deepEqual(good(await C.owner.get(A + '/departments')).doctors.find((x) => x.id === dH).departmentIds, [cardioN]); assert.deepEqual(await names(C.chief), ['Администратор', 'Зав Хирургией', 'Регистратор']);
  good(await C.owner.patch(`${A}/departments/${heart}`, { branchId: main, name: 'Кардиология', doctorIds: [dH] })); assert.deepEqual((await row(ID.head)).branch_ids, [main]); good(await C.managerN.post(`${A}/departments/${id}/archive`));
});

test('управляющий видит записи, пациентов и историю только своего филиала, заведующий тоже', async () => {
  await openAlways(db, clinic);
  const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10), on = (t) => `${day}T${t}:00.000Z`;
  for (const branchId of [main, north]) good(await C.owner.post(A + '/shifts', { doctorId: dH, branchId, from: day, start: branchId === main ? '09:00' : '15:00', end: branchId === main ? '14:00' : '20:00' }));
  const book = async (c, branchId, t, name) => good(await c.post(A + '/appts', { doctorId: dH, branchId, at: on(t), minutes: 30, patient: { name } })).id, aM = await book(C.manager, main, '06:00', 'Главный Пациент'), aN = await book(C.managerN, north, '12:00', 'Северный Пациент');
  for (const [c, mine, alien, name] of [[C.manager, aM, aN, 'Главный Пациент'], [C.head, aM, aN, 'Главный Пациент'], [C.managerN, aN, aM, 'Северный Пациент']]) {
    assert.deepEqual(good(await c.get(`${A}/appts?from=${day}`)).appts.map((a) => a.id), [mine]); bad(await c.get(`${A}/appts/${alien}`), 404); assert.deepEqual(good(await c.get(A + '/patients')).map((p) => p.name), [name]);
    const other = (await db.query('SELECT number FROM appointments WHERE id = $1', [alien])).rows[0].number, log = good(await c.get(A + '/audit')); assert.ok(!log.some((e) => e.target === '№ ' + other));
  }
  const log = good(await C.manager.get(`${A}/audit?member=${ID.chief}`)); assert.ok(log.some((e) => e.action === 'department.create' && e.target.includes('Неврология')), 'действия подчинённых видны'); assert.ok(!good(await C.managerN.get(`${A}/audit?member=${ID.chief}`)).length);
  bad(await C.managerN.post(A + '/appts', { doctorId: dH, branchId: main, at: on('07:00'), minutes: 30, patient: { name: 'Чужой' } }), 404, 'branch_not_found');
});

test('ключ и сброс входа: только владелец этого медцентра, под подтверждением и в истории', async () => {
  for (const p of ['manager', 'chief', 'admin']) for (const u of ['key', 'key/revoke', 'reset']) bad(await C[p].post(`${A}/members/${ID.reception}/${u}`, u === 'reset' ? { reason: 'Потерян' } : {}), 403, 'missing_permission');
  bad(await C.owner.post(`${A}/members/${ID.owner}/key`), 403, 'owner_by_healkap'); bad(await C.owner.post(`${A}/members/${ID.owner}/reset`, { reason: 'Потерян' }), 403, 'owner_by_healkap');
  const code = await key(ID.head2); assert.match(code, /^(\w{4} ){4}\w{4}$/); assert.equal((await last('member.key')).target, 'Зав Хирургией'); assert.ok((await card(C.owner, ID.head2)).keyUntil);
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM clinic_keys')).rows).includes(code.replace(/ /g, '')) && !JSON.stringify((await db.query('SELECT * FROM clinic_audit')).rows).includes(code), 'сам ключ нигде не хранится');
  good(await C.owner.post(`${A}/members/${ID.head2}/key/revoke`)); bad(await new Client(app).post(A + '/activate', { key: code }), 400, 'bad_key'); bad(await C.owner.post(`${A}/members/${ID.head2}/key/revoke`), 409, 'bad_state');
  bad(await C.owner.post(`${A}/members/${ID.head2}/reset`, { reason: 'Потерян' }), 409, 'bad_state'); bad(await C.owner.post(`${A}/members/${ID.reception}/reset`, { reason: ' ' }), 400, 'reason_required');
  const old = C.reception; good(await C.owner.post(`${A}/members/${ID.reception}/reset`, { reason: 'Потерян телефон' }));
  bad(await old.get(A + '/me'), 401); assert.deepEqual([(await row(ID.reception)).status, (await row(ID.reception)).post, (await last('member.reset')).after], ['invited', 'reception', { reason: 'Потерян телефон' }]);
  const o = good(await old.post(A + '/login/options')); bad(await old.post(A + '/login', { challengeId: o.challengeId, response: old.k.get(o.options) }), 401, 'passkey_failed');
  C.reception = await enter(await key(ID.reception), 'Новый'); assert.equal(good(await C.reception.get(A + '/me')).member.post, 'reception');
  await db.query(`UPDATE sessions SET stepup_until = NULL WHERE kind = 'clinic'`); bad(await C.owner.post(`${A}/members/${ID.reception}/key`), 403, 'stepup_required'); bad(await C.owner.post(`${A}/members/${ID.reception}/reset`, { reason: 'Потерян' }), 403, 'stepup_required');
  for (const p of ['owner', 'manager', 'chief', 'admin']) await unlock(C[p]);
});

test('приостановить может руководитель, вернуть не ниже того, кто приостановил, уволить от главврача и выше', async () => {
  bad(await C.admin.post(`${A}/members/${ID.reception}/dismiss`), 403, 'dismiss_by_chief');
  good(await C.manager.post(`${A}/members/${ID.reception}/suspend`)); bad(await C.reception.get(A + '/me'), 401); bad(await C.admin.post(`${A}/members/${ID.reception}/restore`), 403, 'suspended_above'); assert.deepEqual((await card(C.admin, ID.reception)).can, ['edit']);
  good(await C.manager.post(`${A}/members/${ID.reception}/restore`)); good(await C.admin.post(`${A}/members/${ID.reception}/suspend`)); good(await C.admin.post(`${A}/members/${ID.reception}/restore`));
  // Приостановленного главврача можно временно заменить, вернуть его тогда нельзя. Пока главврача нет, заведующими руководит управляющий, нет и его, владелец.
  good(await C.owner.post(`${A}/members/${ID.chief}/suspend`)); bad(await C.manager.post(`${A}/members/${ID.chief}/restore`), 403, 'suspended_above'); assert.equal((await card(C.owner, ID.head)).boss, 'Управляющий'); const id = good(await add(C.manager, { name: 'Замена', post: 'chief' })).id;
  bad(await C.owner.post(`${A}/members/${ID.chief}/restore`), 409, 'chief_exists'); good(await C.manager.post(`${A}/members/${id}/dismiss`));
  good(await C.owner.post(`${A}/members/${ID.manager}/suspend`)); assert.deepEqual([(await card(C.owner, ID.head)).boss, (await card(C.owner, ID.admin)).boss], ['Хозяин Альфа', 'Хозяин Альфа']); for (const p of ['manager', 'chief']) { good(await C.owner.post(`${A}/members/${ID[p]}/restore`)); C[p] = await enter(await key(ID[p]), p); }
});

test('увольнение главврачом: доступ закрыт сразу, ключ переписки пора сменить, меняет его владелец', async () => {
  const id = ID.head2;
  await db.query(`INSERT INTO e2ee_keys(user_id, enc_pub, sig_pub) VALUES($1,'a','b')`, [clinic]);
  const due = async () => (await db.query('SELECT rotate_at FROM e2ee_keys WHERE user_id = $1', [clinic])).rows[0].rotate_at;
  const n = await enter(await key(id), 'Хирургия'), tok = (await db.query('SELECT token_hash FROM clinic_devices WHERE member_id = $1', [id])).rows[0].token_hash;
  await db.query(`INSERT INTO e2ee_devices(id, user_id, ik, cert, place) VALUES(gen_random_uuid(),$1,'i','c',$2)`, [clinic, 'c:' + tok]); assert.equal(await due(), null);
  good(await C.chief.post(`${A}/members/${id}/dismiss`)); bad(await n.get(A + '/me'), 401); assert.ok(await due()); bad(await C.chief.get('/clinic/api/app/e2ee/rotate'), 403); good(await C.owner.get('/clinic/api/app/e2ee/rotate'));
});

test('граница отделений у администратора, связь с аккаунтом врача', async () => {
  good(await C.owner.patch(`${A}/members/${ID.admin}`, { reach: 'departments', departmentIds: [heart] })); assert.deepEqual(await names(C.admin), []); bad(await add(C.admin, { post: 'reception' }), 403, 'hire_by_manager'); good(await add(C.owner, { name: 'Р К', post: 'reception', branchIds: [main], reach: 'departments', departmentIds: [heart] }));
  good(await C.chief.patch(`${A}/members/${ID.head}`, { doctorId: dH })); bad(await C.owner.patch(`${A}/members/${ID.chief}`, { doctorId: dH }), 409, 'doctor_taken'); bad(await C.owner.patch(`${A}/members/${ID.chief}`, { doctorId: clinic }), 404, 'doctor_not_found');
  assert.equal(good(await C.head.get(A + '/me')).member.doctorId, dH);
});

test('прежняя программа без должностей: роль «Администратор» и «Свои права» работают, должность не теряется', async () => {
  const id = good(await C.owner.post(A + '/members', { name: 'Старый', role: 'custom', permissions: ['appts.view'] })).id; assert.deepEqual([(await row(id)).post, (await row(id)).permissions, (await row(id)).branch_ids], ['other', ['appts.view'], []]);
  good(await C.owner.patch(`${A}/members/${id}`, { role: 'admin', branchIds: [main] })); assert.equal((await row(id)).post, 'admin'); good(await C.owner.patch(`${A}/members/${ID.chief}`, { role: 'custom', roleId: null, name: 'Главврач' })); assert.equal((await row(ID.chief)).post, 'chief');
  const c = good(await hk.get('/api/panel/clinics/' + clinic)).members.find((m) => m.id === ID.head); assert.deepEqual([c.post, c.departments, c.boss], ['head', ['Кардиология'], 'Главврач']);
});

test('администратор всех филиалов: ставит только владелец и только явно, новый филиал открывается сам', async () => {
  const id = good(await add(C.owner, { name: 'Общий', post: 'admin', branchIds: [north] })).id, c = await enter(await key(id), 'Общий');
  bad(await C.owner.patch(`${A}/members/${id}`, { branchIds: [] }), 400, 'branch_required');
  bad(await C.owner.patch(`${A}/members/${ID.chief}`, { everyBranch: true }), 403, 'rights_exceed'); bad(await C.manager.patch(`${A}/members/${ID.admin}`, { everyBranch: true }), 403, 'rights_exceed');
  assert.equal(good(await c.get(A + '/branches')).length, 1);
  good(await C.owner.patch(`${A}/members/${id}`, { everyBranch: true })); assert.deepEqual((await row(id)).branch_ids, []);
  const fresh = good(await C.owner.post(A + '/branches', { name: 'Новый', tz: T })).id; assert.ok(good(await c.get(A + '/branches')).some((b) => b.id === fresh));
  const log = (await db.query("SELECT before, after FROM clinic_audit WHERE clinic_id = $1 AND action = 'member.edit' ORDER BY id DESC LIMIT 1", [clinic])).rows[0]; assert.deepEqual([log.before.everyBranch, log.after.everyBranch], [false, true]);
  assert.notEqual((await c.patch(`${A}/members/${ID.manager}`, { name: 'Чужой' })).status, 200, 'выше управляющего он не стал');
  good(await C.owner.patch(`${A}/members/${id}`, { branchIds: [north] })); assert.equal(good(await c.get(A + '/branches')).length, 1);
});
