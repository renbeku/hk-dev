// Кабинет медцентра: что закрыто и что видно сотруднику, которому открыт один из двух филиалов.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';

let app, db, hk, clinic, solo, dA, dN, dBoth, dNone, main, north, heart, eye;
const C = {}, ID = {}, A = '/clinic/api/app/clinic', P = '/clinic/api/app', T = 'Asia/Yerevan';
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); };
const branches = async (id) => (await db.query('SELECT branch_ids FROM clinic_members WHERE id = $1', [id])).rows[0].branch_ids;
const log = async (c, action) => good(await c.get(A + '/audit')).filter((e) => e.action === action);
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  c.k = k; await unlock(c); return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
async function clinicOf(name, email) {
  const id = good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email, timezone: T, currency: 'AMD', owner: { name: 'Хозяин ' + name, phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + id)).members[0].id;
  return { id, mid, c: await enter(good(await hk.post(`/api/panel/clinics/${id}/members/${mid}/key`, { identity: 'document' })).code, 'Главный') };
}
const doctor = async (cl, name) => { const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'u' + Math.random().toString(36).slice(2, 10)])).rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [id]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [cl, id]); return id; };
const person = async (by, body, login) => { const id = good(await by.post(A + '/members', { name: login, ...body })).id; ID[login] = id; return id; };
const signIn = async (owner, login) => { C[login] = await enter(good(await owner.post(`${A}/members/${ID[login]}/key`)).code, login); };

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  const x = await clinicOf('Альфа', 'a@clinic.am'); clinic = x.id; C.owner = x.c; solo = await clinicOf('Бета', 'b@clinic.am');
  dA = await doctor(clinic, 'Врач Главного'); dN = await doctor(clinic, 'Врач Севера'); dBoth = await doctor(clinic, 'Врач Обоих'); dNone = await doctor(clinic, 'Врач Новый'); solo.doctor = await doctor(solo.id, 'Врач Беты');
  main = good(await C.owner.get(A + '/branches'))[0].id; north = good(await C.owner.post(A + '/branches', { name: 'Север', tz: T })).id;
  await openAlways(db, clinic, solo.id);   // смены ставятся через несколько дней: выходной по графику не должен мешать
  heart = good(await C.owner.post(A + '/departments', { name: 'Кардиология', doctorIds: [dA, dBoth] })).id; eye = good(await C.owner.post(A + '/departments', { name: 'Глазное', doctorIds: [] })).id;
  good(await C.owner.post(A + '/departments', { name: 'Лор', branchId: north, doctorIds: [dN] })); good(await C.owner.post(A + '/shifts', { doctorId: dBoth, branchId: north, from: day(5), start: '09:00', end: '12:00' }));
  await person(C.owner, { post: 'manager', branchIds: [main] }, 'manager'); await person(C.owner, { post: 'manager', branchIds: [north] }, 'managerN');
  await person(C.owner, { post: 'chief', branchIds: [main] }, 'chief'); await person(C.owner, { post: 'admin', branchIds: [main] }, 'admin'); await person(solo.c, { post: 'manager' }, 'soloManager');
  for (const p of ['manager', 'managerN', 'chief', 'admin']) await signIn(C.owner, p);
  await signIn(solo.c, 'soloManager');
});
after(async () => { await app.close(); await db.end(); });

const CALLS = [['PUT', '/schedule/rules', { rules: { slot: 30, week: {}, breaks: [], horizon: 30, notice: 0, maxPerDay: 0 } }], ['PUT', `/schedule/days/${day(6)}`, { off: true }], ['POST', `/schedule/days/${day(6)}/reset`, {}], ['POST', '/schedule/blocks', { at: day(6) + 'T08:00:00.000Z', on: true }]];
test('общий график меняет только тот, кому открыты все филиалы', async () => {
  for (const [m, u, b] of CALLS) {
    for (const p of ['manager', 'managerN', 'chief', 'admin']) assert.equal((await C[p].req(m, P + u, b)).status, 403, `${p} ${m} ${u}`);
    assert.equal((await C.owner.req(m, P + u, b)).status, 200, `владелец ${m} ${u}`);
    assert.equal((await C.soloManager.req(m, P + u, b)).status, 200, `один филиал ${m} ${u}`);
  }
  assert.deepEqual([good(await C.manager.get(A + '/me')).member.bounded, good(await C.soloManager.get(A + '/me')).member.bounded], [true, false]);
});

test('отсутствие врача ставит и снимает тот, в чьём филиале врач работает', async () => {
  const ab = (doctorId, n = 10) => ({ doctorId, kind: 'vacation', from: day(n), to: day(n + 2) }), del = (c, id) => c.req('DELETE', `${A}/absences/${id}`);
  for (const id of [dN, dNone]) bad(await C.manager.post(A + '/absences', ab(id)), 409, 'doctor_other_branch');
  const a = good(await C.manager.post(A + '/absences', ab(dA))).id; bad(await del(C.managerN, a), 409, 'doctor_other_branch');
  assert.equal((await db.query('SELECT 1 FROM clinic_absences WHERE id = $1', [a])).rowCount, 1, 'отказ ничего не удаляет'); good(await del(C.chief, a));
  const b = good(await C.manager.post(A + '/absences', ab(dBoth))).id; good(await del(C.managerN, b));   // отделение в одном филиале, смены в другом
  const seen = Object.fromEntries(good(await C.manager.get(`${A}/shifts?from=${day(5)}&days=1`)).doctors.map((d) => [d.id, d.here])); assert.deepEqual(seen, { [dA]: true, [dN]: false, [dBoth]: true, [dNone]: false });
  good(await del(C.owner, good(await C.owner.post(A + '/absences', ab(dNone))).id)); good(await del(C.soloManager, good(await C.soloManager.post(A + '/absences', ab(solo.doctor))).id));
});

test('история: отсутствие и повтор смен видны управляющему филиала, которого они касаются', async () => {
  const absent = async (doctorId, n) => good(await C.owner.post(A + '/absences', { doctorId, kind: 'sick', from: day(n), to: day(n) }));
  await absent(dN, 20); await absent(dBoth, 21); await absent(dNone, 22); good(await C.owner.post(A + '/shifts/copy', { branchId: north, from: day(3), weeks: 1 }));
  const mine = async (c) => (await log(c, 'absence.create')).filter((e) => e.name === 'Хозяин Альфа').map((e) => [e.target, e.branches]), centre = good(await C.owner.get(A + '/branches')).find((b) => b.id === main).name;
  assert.deepEqual(await mine(C.managerN), [['Dr Обоих Врач', ['Север']], ['Dr Севера Врач', ['Север']]]); assert.deepEqual(await mine(C.manager), [['Dr Обоих Врач', [centre]]]);
  assert.deepEqual((await mine(C.owner)).slice(0, 3), [['Dr Новый Врач', null], ['Dr Обоих Врач', [centre, 'Север']], ['Dr Севера Врач', ['Север']]]);
  assert.equal((await log(C.managerN, 'shift.copy')).length, 1); assert.equal((await log(C.manager, 'shift.copy')).length, 0);
  assert.ok(!JSON.stringify(await log(C.manager, 'absence.create')).includes(north), 'номера чужих филиалов не отдаются');
});

test('отделение переходит в другой филиал: граница меняется у всех, кто им ограничен, и это видно заранее', async () => {
  const dep = { reach: 'departments', branchIds: [main] };
  await person(C.owner, { post: 'head', departmentIds: [heart] }, 'head'); await person(C.owner, { post: 'admin', ...dep, departmentIds: [heart] }, 'one'); await person(C.owner, { post: 'reception', ...dep, departmentIds: [heart, eye] }, 'two'); await person(C.owner, { post: 'reception', ...dep, departmentIds: [eye] }, 'eyeOnly'); await person(C.owner, { post: 'reception', ...dep, departmentIds: [heart] }, 'gone');
  good(await C.owner.post(`${A}/members/${ID.gone}/dismiss`));
  const url = `${A}/departments/${heart}`, was = (await db.query('SELECT count(*)::int n FROM clinic_audit')).rows[0].n;
  assert.deepEqual(good(await C.owner.patch(url, { branchId: north, check: true })).people.map((p) => p.name).sort(), ['head', 'one', 'two']); assert.deepEqual(good(await C.owner.patch(url, { branchId: main, check: true })).people, []);
  assert.deepEqual([await branches(ID.one), (await db.query('SELECT branch_id FROM clinic_departments WHERE id = $1', [heart])).rows[0].branch_id, (await db.query('SELECT count(*)::int n FROM clinic_audit')).rows[0].n], [[main], main, was], 'проверка ничего не меняет');
  bad(await C.manager.patch(url, { branchId: north, check: true }), 404, 'branch_not_found');
  good(await C.owner.patch(url, { branchId: north }));
  assert.deepEqual([await branches(ID.head), await branches(ID.one), (await branches(ID.two)).sort(), await branches(ID.eyeOnly), await branches(ID.manager), await branches(ID.gone)], [[north], [north], [main, north].sort(), [main], [main], [main]]);
  for (const c of [C.manager, C.managerN]) { const e = (await log(c, 'department.edit'))[0]; assert.deepEqual([e.target, e.after.branch, [...e.after.people].sort()], ['Кардиология', 'Север', ['head', 'one', 'two']]); }
  good(await C.owner.patch(url, { branchId: main })); assert.deepEqual([await branches(ID.head), await branches(ID.one), await branches(ID.two)], [[main], [main], [main]]);
});
