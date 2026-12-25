// Кабинет медцентра: семь должностей, подчинение и ключи сотрудников, которые выдаёт владелец.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
import { POSTS, POST_RIGHTS } from '../src/clinic-posts.js';

let app, db, hk, clinic, other, heart, surg, dH, dS, main, north;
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
const names = async (c) => good(await c.get(A + '/members')).map((m) => m.name).sort();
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
});
after(async () => { await app.close(); await db.end(); });

test('владелец назначает главврача и администратора, права берутся из должности', async () => {
  ID.chief = good(await add(C.owner, { name: 'Главврач', post: 'chief' })).id; ID.admin = good(await add(C.owner, { name: 'Администратор', post: 'admin' })).id; ID.other = good(await add(C.owner, { name: 'Бухгалтер', post: 'other', position: 'Бухгалтер', permissions: ['orders'] })).id;
  for (const p of ['chief', 'admin']) { const m = await card(C.owner, ID[p]); assert.deepEqual([...m.permissions].sort(), [...POST_RIGHTS[p]].sort()); assert.deepEqual([m.post, m.boss, m.rightsChanged, m.reach], [p, 'Хозяин Альфа', false, 'clinic']); }
  assert.deepEqual([(await row(ID.admin)).role, (await row(ID.chief)).role], ['admin', 'custom']);
  bad(await add(C.owner, { post: 'chief' }), 409, 'chief_exists'); bad(await add(C.owner, {}), 400, 'post_required'); bad(await add(C.owner, { post: 'owner' }), 400); bad(await add(C.owner, { post: 'head' }), 400, 'department_required');
  for (const p of ['chief', 'admin', 'other']) C[p] = await enter(await key(ID[p]), p);
  assert.equal(good(await C.chief.get(A + '/me')).member.post, 'chief');
});

test('главврач назначает заведующих, заведующий набирает врачей и медсестёр, администратор регистраторов', async () => {
  ID.head = good(await add(C.chief, { name: 'Зав Кардио', post: 'head', departmentIds: [heart] })).id; ID.head2 = good(await add(C.chief, { name: 'Зав Хирургией', post: 'head', departmentIds: [surg] })).id;
  assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND title = 'Сотрудник ждёт ключ'`, [clinic])).rows[0].n, 2, 'владелец узнаёт, кому нужен ключ');
  C.head = await enter(await key(ID.head), 'head');
  ID.nurse = good(await add(C.head, { name: 'Медсестра К', post: 'nurse', departmentIds: [heart] })).id; ID.doctor = good(await add(C.head, { name: 'Врач К', post: 'doctor', doctorId: dH })).id;
  ID.nurse2 = good(await add(C.chief, { name: 'Медсестра Х', post: 'nurse', departmentIds: [surg] })).id; ID.reception = good(await add(C.admin, { name: 'Регистратор', post: 'reception' })).id;
  for (const p of ['nurse', 'doctor', 'reception']) C[p] = await enter(await key(ID[p]), p);
  assert.deepEqual(await names(C.head), ['Врач К', 'Медсестра К']); assert.deepEqual(await names(C.admin), ['Регистратор']);
  assert.deepEqual(await names(C.chief), ['Врач К', 'Зав Кардио', 'Зав Хирургией', 'Медсестра К', 'Медсестра Х']); assert.equal((await names(C.owner)).length, 10);
  const boss = Object.fromEntries(good(await C.owner.get(A + '/members')).map((m) => [m.name, m.boss]));
  assert.deepEqual([boss['Врач К'], boss['Медсестра К'], boss['Медсестра Х'], boss['Зав Кардио'], boss['Регистратор'], boss['Хозяин Альфа']], ['Зав Кардио', 'Зав Кардио', 'Зав Хирургией', 'Главврач', 'Администратор', null]);
  assert.deepEqual((await card(C.owner, ID.doctor)).departments, ['Кардиология'], 'отделение врача берётся из его аккаунта');
  assert.deepEqual([(await card(C.head, ID.nurse)).can, (await card(C.chief, ID.nurse)).can, (await card(C.owner, ID.nurse)).can], [['edit', 'suspend'], ['edit', 'suspend', 'dismiss'], ['edit', 'suspend', 'dismiss', 'key', 'reset']]);
});

test('никто не назначает равных и старших, не меняет себя и чужих', async () => {
  for (const p of ['chief', 'admin', 'reception', 'other']) bad(await add(C.chief, { post: p }), 403, 'not_subordinate');
  for (const p of ['chief', 'admin', 'reception', 'other']) bad(await add(C.head, { post: p }), 403, 'not_subordinate');
  bad(await add(C.head, { post: 'head', departmentIds: [heart] }), 403, 'not_subordinate'); bad(await add(C.chief, { post: 'head', departmentIds: [heart] }), 409, 'department_has_head');
  for (const p of ['chief', 'admin', 'other']) bad(await add(C.admin, { post: p }), 403, 'not_subordinate'); bad(await add(C.admin, { post: 'nurse', departmentIds: [heart] }), 403, 'not_subordinate');
  bad(await add(C.head, { post: 'nurse', departmentIds: [surg] }), 403, 'not_subordinate'); bad(await add(C.head, { post: 'nurse', departmentIds: [heart, surg] }), 403, 'not_subordinate'); bad(await add(C.head, { post: 'doctor', doctorId: dS }), 403, 'not_subordinate');
  for (const [who, targets] of Object.entries({ chief: ['owner', 'chief', 'admin', 'reception', 'other'], head: ['owner', 'chief', 'admin', 'head', 'head2', 'nurse2', 'reception'], admin: ['owner', 'chief', 'admin', 'head', 'nurse', 'other'] }))
    for (const t of targets) { bad(await C[who].patch(`${A}/members/${ID[t]}`, { name: 'Другой' }), 404, 'not_found'); bad(await C[who].post(`${A}/members/${ID[t]}/suspend`), 404, 'not_found'); }
  for (const p of ['nurse', 'doctor', 'reception', 'other']) { bad(await C[p].get(A + '/members'), 403, 'missing_permission'); bad(await add(C[p], { post: 'nurse' }), 403, 'missing_permission'); }
  bad(await C.chief.patch(`${A}/members/${ID.nurse}`, { post: 'admin' }), 403, 'not_subordinate'); bad(await C.head.patch(`${A}/members/${ID.nurse}`, { departmentIds: [heart, surg] }), 403, 'not_subordinate');
  assert.deepEqual([(await row(ID.nurse)).post, (await row(ID.nurse)).department_ids], ['nurse', [heart]], 'отказ ничего не сохраняет');
  bad(await C.owner.patch(`${A}/members/${ID.owner}`, { name: 'Другой' }), 403, 'owner_by_healkap'); bad(await other.c.patch(`${A}/members/${ID.nurse}`, { name: 'Другой' }), 404); bad(await other.c.post(`${A}/members/${ID.nurse}/key`), 404);
});

test('больше своих прав никто не даёт, право владельца сохраняется при чужой правке, лишние права не действуют', async () => {
  bad(await C.head.patch(`${A}/members/${ID.nurse}`, { permissions: ['appts.view', 'orders'] }), 403, 'rights_exceed'); bad(await C.chief.patch(`${A}/members/${ID.nurse}`, { permissions: ['posts'] }), 403, 'rights_exceed'); bad(await C.head.patch(`${A}/members/${ID.nurse}`, { permissions: ['doctors.manage'] }), 403, 'rights_exceed');
  good(await C.owner.patch(`${A}/members/${ID.nurse}`, { permissions: ['appts.view', 'orders'] })); assert.equal((await card(C.owner, ID.nurse)).rightsChanged, true);
  good(await C.head.patch(`${A}/members/${ID.nurse}`, { permissions: ['appts.view', 'orders', 'patients'] })); good(await C.nurse.get('/clinic/api/app/sales'));
  good(await C.head.patch(`${A}/members/${ID.nurse}`, { permissions: ['appts.view'] })); assert.equal((await card(C.owner, ID.nurse)).rightsChanged, false);
  // Руководящие права медсестре, врачу и регистратору не достаются, переписка и уведомления тем, у кого есть граница, тоже.
  good(await C.owner.patch(`${A}/members/${ID.nurse}`, { permissions: ['appts.view', 'staff.view', 'staff.manage', 'departments.manage', 'chats'] })); assert.deepEqual((await row(ID.nurse)).permissions, ['appts.view']);
  await db.query('UPDATE clinic_members SET permissions = $2 WHERE id = $1', [ID.nurse, ['appts.view', 'staff.view', 'staff.manage', 'departments.manage']]);
  bad(await C.nurse.get(A + '/members'), 403, 'missing_permission'); bad(await C.nurse.post(A + '/departments', { name: 'Своё' }), 403, 'missing_permission'); await db.query('UPDATE clinic_members SET permissions = $2 WHERE id = $1', [ID.nurse, ['appts.view']]);
  // Урезанный главврач не наделяет заведующего тем, чего у него нет.
  good(await C.owner.patch(`${A}/members/${ID.chief}`, { permissions: POST_RIGHTS.chief.filter((p) => p !== 'audit.view') }));
  const id = good(await C.owner.post(A + '/departments', { name: 'Неврология' })).id, h = good(await add(C.chief, { name: 'Зав Н', post: 'head', departmentIds: [id] })).id; assert.ok(!(await row(h)).permissions.includes('audit.view'));
  good(await C.chief.post(`${A}/members/${h}/dismiss`)); assert.equal((await db.query('SELECT head_id FROM clinic_departments WHERE id = $1', [id])).rows[0].head_id, null, 'после увольнения заведующего отделение свободно');
  good(await C.owner.patch(`${A}/members/${ID.chief}`, { permissions: POST_RIGHTS.chief }));
});

test('каждая должность видит только своё', async () => {
  const on = async (c, url) => (await c.get('/clinic/api/app' + url)).status;
  const SEE = { '/clinic/appts': ['chief', 'head', 'admin', 'reception', 'nurse', 'doctor'], '/chats': ['chief', 'admin'], '/notifications': ['chief', 'admin', 'reception'], '/clinic/audit': ['chief', 'head'], '/clinic/members': ['chief', 'head', 'admin'], '/clinic/departments': ['chief', 'head', 'admin'], '/sales': ['other'], '/posts/my': [], '/clinic/roles': [], '/clinic/settings': [], '/subscription': [], '/e2ee/rotate': [] };
  for (const [u, who] of Object.entries(SEE)) for (const p of POSTS) assert.equal(await on(C[p], u + (u === '/clinic/appts' ? '?from=2099-01-01' : '')), who.includes(p) ? 200 : 403, p + ' ' + u);
  const d = good(await C.head.get(A + '/departments')); assert.deepEqual([d.departments.map((x) => x.name), d.doctors.map((x) => x.id)], [['Кардиология'], [dH]]); assert.deepEqual(good(await C.admin.get(A + '/departments')), { departments: [], doctors: [] });
  for (const p of ['head', 'admin']) bad(await C[p].post(A + '/departments', { name: 'Новое' }), 403, 'missing_permission'); good(await C.chief.patch(`${A}/departments/${heart}`, { name: 'Кардиология' }));
  assert.equal(good(await C.doctor.get(A + '/me')).member.bounded, true);
});

test('ключ и сброс входа: только владелец этого медцентра, под подтверждением и в истории', async () => {
  for (const p of ['chief', 'head', 'admin']) for (const u of ['key', 'key/revoke', 'reset']) bad(await C[p].post(`${A}/members/${ID.nurse}/${u}`, u === 'reset' ? { reason: 'Потерян' } : {}), 403, 'missing_permission');
  bad(await C.owner.post(`${A}/members/${ID.owner}/key`), 403, 'owner_by_healkap'); bad(await C.owner.post(`${A}/members/${ID.owner}/reset`, { reason: 'Потерян' }), 403, 'owner_by_healkap');
  const code = await key(ID.head2); assert.match(code, /^(\w{4} ){4}\w{4}$/); assert.equal((await last('member.key')).target, 'Зав Хирургией'); assert.ok((await card(C.owner, ID.head2)).keyUntil);
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM clinic_keys')).rows).includes(code.replace(/ /g, '')) && !JSON.stringify((await db.query('SELECT * FROM clinic_audit')).rows).includes(code), 'сам ключ нигде не хранится');
  good(await C.owner.post(`${A}/members/${ID.head2}/key/revoke`)); bad(await new Client(app).post(A + '/activate', { key: code }), 400, 'bad_key'); bad(await C.owner.post(`${A}/members/${ID.head2}/key/revoke`), 409, 'bad_state');
  bad(await C.owner.post(`${A}/members/${ID.head2}/reset`, { reason: 'Потерян' }), 409, 'bad_state'); bad(await C.owner.post(`${A}/members/${ID.nurse}/reset`, { reason: ' ' }), 400, 'reason_required');
  const old = C.nurse; good(await C.owner.post(`${A}/members/${ID.nurse}/reset`, { reason: 'Потерян телефон' }));
  bad(await old.get(A + '/me'), 401); assert.deepEqual([(await row(ID.nurse)).status, (await row(ID.nurse)).post, (await last('member.reset')).after], ['invited', 'nurse', { reason: 'Потерян телефон' }]);
  const o = good(await old.post(A + '/login/options')); bad(await old.post(A + '/login', { challengeId: o.challengeId, response: old.k.get(o.options) }), 401, 'passkey_failed');
  C.nurse = await enter(await key(ID.nurse), 'Новый'); assert.equal(good(await C.nurse.get(A + '/me')).member.post, 'nurse');
  await db.query(`UPDATE sessions SET stepup_until = NULL WHERE kind = 'clinic'`); bad(await C.owner.post(`${A}/members/${ID.nurse}/key`), 403, 'stepup_required'); bad(await C.owner.post(`${A}/members/${ID.nurse}/reset`, { reason: 'Потерян' }), 403, 'stepup_required');
  for (const p of ['owner', 'chief', 'head', 'admin']) await unlock(C[p]);
});

test('приостановить может руководитель, вернуть не ниже того, кто приостановил, уволить главврач и владелец', async () => {
  bad(await C.head.post(`${A}/members/${ID.nurse}/dismiss`), 403, 'dismiss_by_chief'); bad(await C.admin.post(`${A}/members/${ID.reception}/dismiss`), 403, 'dismiss_by_chief');
  good(await C.chief.post(`${A}/members/${ID.nurse}/suspend`)); bad(await C.nurse.get(A + '/me'), 401); bad(await C.head.post(`${A}/members/${ID.nurse}/restore`), 403, 'suspended_above'); assert.deepEqual((await card(C.head, ID.nurse)).can, ['edit']);
  good(await C.chief.post(`${A}/members/${ID.nurse}/restore`)); good(await C.head.post(`${A}/members/${ID.nurse}/suspend`)); good(await C.head.post(`${A}/members/${ID.nurse}/restore`));
  // Приостановленного главврача можно временно заменить, вернуть его тогда нельзя.
  good(await C.owner.post(`${A}/members/${ID.chief}/suspend`)); assert.equal((await card(C.owner, ID.head)).boss, 'Хозяин Альфа'); const id = good(await add(C.owner, { name: 'Замена', post: 'chief' })).id;
  bad(await C.owner.post(`${A}/members/${ID.chief}/restore`), 409, 'chief_exists'); good(await C.owner.post(`${A}/members/${id}/dismiss`)); good(await C.owner.post(`${A}/members/${ID.chief}/restore`));
  C.chief = await enter(await key(ID.chief), 'Главврач');
});

test('увольнение главврачом: доступ закрыт сразу, ключ переписки пора сменить, меняет его владелец', async () => {
  const id = good(await C.owner.patch(`${A}/members/${ID.reception}`, { permissions: [...POST_RIGHTS.reception, 'chats'] })) && ID.head2;
  await db.query(`INSERT INTO e2ee_keys(user_id, enc_pub, sig_pub) VALUES($1,'a','b')`, [clinic]);
  const due = async () => (await db.query('SELECT rotate_at FROM e2ee_keys WHERE user_id = $1', [clinic])).rows[0].rotate_at;
  const n = await enter(await key(id), 'Хирургия'), tok = (await db.query('SELECT token_hash FROM clinic_devices WHERE member_id = $1', [id])).rows[0].token_hash;
  await db.query(`INSERT INTO e2ee_devices(id, user_id, ik, cert, place) VALUES(gen_random_uuid(),$1,'i','c',$2)`, [clinic, 'c:' + tok]); assert.equal(await due(), null);
  good(await C.chief.post(`${A}/members/${id}/dismiss`)); bad(await n.get(A + '/me'), 401); assert.ok(await due()); bad(await C.chief.get('/clinic/api/app/e2ee/rotate'), 403); good(await C.owner.get('/clinic/api/app/e2ee/rotate'));
  assert.equal((await names(C.head)).includes('Медсестра Х'), false); assert.equal((await card(C.chief, ID.nurse2)).boss, 'Главврач', 'без заведующего руководит главврач');
});

test('граница руководителя: филиал и отделения администратора, медсестра двух отделений, врач ушёл', async () => {
  good(await C.owner.patch(`${A}/members/${ID.admin}`, { branchIds: [north] })); assert.deepEqual(await names(C.admin), [], 'регистратор всех филиалов ему уже не подчиняется');
  const id = good(await add(C.admin, { name: 'Север Р', post: 'reception' })).id; assert.deepEqual((await row(id)).branch_ids, [north]); bad(await add(C.admin, { post: 'reception', branchIds: [main] }), 403, 'not_subordinate'); bad(await C.admin.patch(`${A}/members/${id}`, { branchIds: [] }), 403, 'not_subordinate');
  good(await C.owner.patch(`${A}/members/${ID.admin}`, { branchIds: [], reach: 'departments', departmentIds: [heart] })); bad(await add(C.admin, { post: 'reception' }), 403, 'not_subordinate'); good(await add(C.admin, { name: 'Р К', post: 'reception', reach: 'departments', departmentIds: [heart] }));
  good(await C.chief.patch(`${A}/members/${ID.nurse}`, { departmentIds: [heart, surg] })); const m = await card(C.head, ID.nurse); assert.deepEqual([m.name, m.can], ['Медсестра К', []]); bad(await C.head.patch(`${A}/members/${ID.nurse}`, { name: 'Другой' }), 403, 'not_subordinate');
  bad(await add(C.owner, { post: 'doctor' }), 400, 'doctor_account_required'); bad(await add(C.owner, { post: 'doctor', doctorId: dH }), 409, 'doctor_taken'); bad(await add(C.owner, { post: 'doctor', doctorId: clinic }), 404, 'doctor_not_found');
  await db.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, dH]); assert.ok(!(await names(C.head)).includes('Врач К')); assert.ok((await names(C.chief)).includes('Врач К'));
});

test('прежняя программа без должностей: роль «Администратор» и «Свои права» работают, должность не теряется', async () => {
  const id = good(await C.owner.post(A + '/members', { name: 'Старый', role: 'custom', permissions: ['appts.view'] })).id; assert.deepEqual([(await row(id)).post, (await row(id)).permissions], ['other', ['appts.view']]);
  good(await C.owner.patch(`${A}/members/${id}`, { role: 'admin' })); assert.equal((await row(id)).post, 'admin'); good(await C.owner.patch(`${A}/members/${ID.chief}`, { role: 'custom', roleId: null, name: 'Главврач' })); assert.equal((await row(ID.chief)).post, 'chief');
  const c = good(await hk.get('/api/panel/clinics/' + clinic)).members.find((m) => m.id === ID.head); assert.deepEqual([c.post, c.departments, c.boss], ['head', ['Кардиология'], 'Главврач']);
});
