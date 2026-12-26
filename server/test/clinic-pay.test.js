// Кабинет медцентра: персонал без входа, оклады, начисления, расходы. Кто какие суммы видит, расчёт неполного месяца, журнал без правки.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
import { addDays, localDay } from '../src/zone.js';
import { lastDay, salary, shift } from '../src/clinic-pay.js';
import { purgeUser } from '../src/purge.js';

let app, db, hk, clinic, dMain, main, north, dept;
const C = {}, ID = {}, P = {};
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', today = localDay(new Date(), T), now = today.slice(0, 7), last = shift(now, -1), old = shift(now, -2);
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  c.k = k; await unlock(c); return c;
}
const add = async (name, by, body) => { ID[name] = good(await by.post(A + '/members', { name, ...body })).id; C[name] = await enter(good(await C.owner.post(`${A}/members/${ID[name]}/key`)).code, name); };
const people = async (c) => good(await c.get(A + '/people'));
const pay = async (c, month = now, branch = '') => good(await c.get(`${A}/pay?month=${month}${branch && '&branch=' + branch}`));
const row = (r, name) => r.people.find((p) => p.name === name);
const rate = (c, key, branchId, amount, from) => c.post(A + '/pay/rates', { key, branchId, amount, from });
const entry = (c, key, kind, amount, more = {}) => c.post(A + '/pay/entries', { op: randomUUID(), key, branchId: main, kind, month: last, amount, ...more });
const accrue = (c, month, amount, more = {}) => c.post(A + '/pay/accrue', { month, expect: [{ currency: 'AMD', amount }], ...more });
const audit = async (action) => (await db.query('SELECT * FROM clinic_audit WHERE action = $1 ORDER BY id DESC LIMIT 1', [action])).rows[0];

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  clinic = good(await hk.post('/api/panel/clinics', { legalName: 'Альфа', name: 'Альфа', city: 'Ереван', email: 'a@clinic.am', timezone: T, currency: 'AMD', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  ID.owner = good(await hk.get('/api/panel/clinics/' + clinic)).members[0].id;
  C.owner = await enter(good(await hk.post(`/api/panel/clinics/${clinic}/members/${ID.owner}/key`, { identity: 'document' })).code, 'Главный');
  dMain = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active','Кардиолог Анна','anna','Ереван') RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [dMain]);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, dMain]);
  main = good(await C.owner.get(A + '/branches'))[0].id; north = good(await C.owner.post(A + '/branches', { name: 'Север', tz: T })).id;
  dept = good(await C.owner.post(A + '/departments', { name: 'Кардиология', doctorIds: [dMain], branchId: main })).id;
  await add('manager', C.owner, { post: 'manager', branchIds: [main] }); await add('managerN', C.owner, { post: 'manager', branchIds: [north] });
  await add('chief', C.manager, { post: 'chief', branchIds: [main] }); await add('admin', C.manager, { post: 'admin', branchIds: [main] }); await add('reception', C.manager, { post: 'reception', branchIds: [main] });
  await add('head', C.manager, { post: 'head', departmentIds: [dept] }); await add('nurse', C.owner, { post: 'other', position: 'Медсестра', branchIds: [main] });
});
after(async () => { await app.close(); await db.end(); });

test('оклад за неполный месяц считается по дням, смена ставки и нулевая ставка учитываются', () => {
  const r = (from, amount, currency = 'AMD') => ({ from, amount, currency });
  assert.deepEqual(salary([r('2026-01-01', 30000000)], '2026-06', null, null), { AMD: 30000000 });
  assert.deepEqual(salary([r('2026-06-16', 30000000)], '2026-06', null, null), { AMD: 15000000 });
  assert.deepEqual(salary([r('2026-01-01', 30000000)], '2026-06', '2026-06-21', null), { AMD: 10000000 });
  assert.deepEqual(salary([r('2026-01-01', 30000000)], '2026-06', null, '2026-06-01'), { AMD: 1000000 });
  assert.deepEqual(salary([r('2026-01-01', 30000000), r('2026-06-16', 60000000)], '2026-06', null, null), { AMD: 45000000 });
  assert.deepEqual(salary([r('2026-01-01', 30000000), r('2026-06-16', 0)], '2026-06', null, null), { AMD: 15000000 });
  assert.deepEqual(salary([r('2026-01-01', 30000000), r('2026-06-16', 3000, 'USD')], '2026-06', null, null), { AMD: 15000000, USD: 1500 });
  assert.deepEqual(salary([r('2026-07-01', 100)], '2026-06', null, null), {}); assert.deepEqual(salary([r('2026-01-01', 100)], '2026-06', null, '2026-05-31'), {});
  assert.equal(lastDay('2028-02'), '2028-02-29'); assert.equal(shift('2026-01', -1), '2025-12');
});

test('людей без входа ведут владелец, управляющий и главврач, каждый в своих филиалах; остальные видят персонал без контактов', async () => {
  const body = { name: 'Санитарка Ольга', position: 'Санитарка', phone: '+37477000001', email: 'o@x.am', departmentIds: [dept], startedOn: old + '-01' };
  bad(await C.admin.post(A + '/people', { ...body, branchIds: [main] }), 403, 'hire_by_manager');
  bad(await C.head.post(A + '/people', { ...body, branchIds: [main] }), 403); bad(await C.reception.get(A + '/people'), 403);
  bad(await C.manager.post(A + '/people', { ...body, branchIds: [north], departmentIds: [] }), 404, 'branch_not_found');
  bad(await C.owner.post(A + '/people', { ...body, branchIds: [north] }), 404, 'department_not_found'); bad(await C.owner.post(A + '/people', { ...body, departmentIds: [] }), 400, 'branch_required');
  P.olga = good(await C.manager.post(A + '/people', body)).key;   // филиал у управляющего один
  P.guard = good(await C.owner.post(A + '/people', { name: 'Охранник Пётр', position: 'Охрана', branchIds: [main, north] })).key;
  P.north = good(await C.managerN.post(A + '/people', { name: 'Уборщик Север', position: 'Уборщик' })).key;
  const raw = JSON.stringify((await db.query('SELECT * FROM clinic_people')).rows); assert.ok(!raw.includes('77000001') && !raw.includes('o@x.am'));
  const names = async (c) => (await people(c)).map((p) => p.name).sort();
  assert.deepEqual(await names(C.owner), ['chief', 'admin', 'head', 'manager', 'managerN', 'nurse', 'reception', 'Dr Анна Кардиолог', 'Охранник Пётр', 'Санитарка Ольга', 'Уборщик Север', 'Хозяин'].sort());
  assert.deepEqual(await names(C.head), ['head', 'Dr Анна Кардиолог', 'Санитарка Ольга'].sort());
  assert.ok((await names(C.managerN)).includes('Уборщик Север') && !(await names(C.managerN)).includes('Санитарка Ольга') && !(await names(C.managerN)).includes('Хозяин'));
  const seen = (await people(C.admin)).find((p) => p.key === P.olga); assert.equal(seen.edit, false); assert.equal(seen.phone, undefined); assert.equal(seen.position, 'Санитарка');
  const mine = (await people(C.manager)).find((p) => p.key === P.olga); assert.equal(mine.edit, true); assert.equal(mine.phone, '+37477000001');
  // Человек двух филиалов: управляющий его видит, а карточку меняет владелец.
  assert.equal((await people(C.manager)).find((p) => p.key === P.guard).edit, false); bad(await C.manager.patch(`${A}/people/${P.guard.slice(2)}`, { position: 'x1' }), 404);
  good(await C.manager.patch(`${A}/people/${P.olga.slice(2)}`, { position: 'Старшая санитарка', phone: '' })); assert.equal((await people(C.manager)).find((p) => p.key === P.olga).phone, '');
  assert.deepEqual((await audit('person.edit')).after, { position: 'Старшая санитарка' });
  bad(await C.managerN.patch(`${A}/people/${P.olga.slice(2)}`, { position: 'x1' }), 404);
  // Главврач вносит и увольняет людей своего филиала, но сумм не видит.
  const t = good(await C.chief.post(A + '/people', { name: 'Временный', position: 'Санитар' })).key.slice(2); good(await C.chief.post(`${A}/people/${t}/dismiss`, {})); bad(await C.chief.patch(`${A}/people/${P.guard.slice(2)}`, { position: 'x1' }), 404); bad(await C.chief.get(A + '/pay'), 403);
  await db.query('DELETE FROM clinic_people WHERE id = $1', [t]);
});

test('зарплаты открыты владельцу и управляющему: он не видит своего оклада, владельца, других управляющих и чужой филиал', async () => {
  for (const c of ['chief', 'admin', 'head', 'reception', 'nurse']) { bad(await C[c].get(A + '/pay'), 403); bad(await C[c].get(A + '/pay/report'), 403); bad(await rate(C[c], P.olga, main, 1, today), 403); }
  await db.query(`UPDATE clinic_members SET permissions = array_append(permissions, 'pay') WHERE id = $1`, [ID.chief]); bad(await C.chief.get(A + '/pay'), 403);   // записанное в базе право без должности не действует
  for (const n of ['manager', 'managerN', 'owner']) P[n] = good(await rate(C.owner, 'm:' + ID[n], n === 'managerN' ? north : main, 90000000, old + '-01')).key;
  P.chief = good(await rate(C.manager, 'm:' + ID.chief, main, 50000000, old + '-01')).key; P.anna = good(await rate(C.manager, 'd:' + dMain, main, 40000000, old + '-01')).key;
  good(await rate(C.manager, P.olga, main, 10000000, old + '-01')); good(await rate(C.owner, P.guard, main, 6000000, old + '-01')); good(await rate(C.owner, P.guard, north, 7000000, old + '-01'));
  good(await rate(C.managerN, P.north, north, 8000000, old + '-01'));
  const m = await pay(C.manager); assert.equal(m.whole, false);
  for (const n of ['manager', 'managerN', 'Хозяин', 'Уборщик Север']) assert.equal(row(m, n), undefined, n);
  assert.deepEqual(row(m, 'Охранник Пётр').rates, [{ branchId: main, amount: 6000000, currency: 'AMD' }]);
  assert.equal(row(await pay(C.owner), 'Охранник Пётр').rates.length, 2); assert.ok(row(await pay(C.owner), 'manager'));
  for (const k of [P.manager, 'm:' + ID.manager, P.managerN, P.owner, P.north]) { bad(await C.manager.get(`${A}/pay/person/${k}`), 404); bad(await rate(C.manager, k, main, 1, today), 404); bad(await entry(C.manager, k, 'bonus', 5), 404); }
  bad(await rate(C.manager, P.guard, north, 1, today), 404, 'branch_not_found'); bad(await C.manager.get(`${A}/pay?branch=${north}`), 404, 'branch_not_found');
  assert.equal(good(await C.manager.get(`${A}/pay/person/${P.guard}`)).log.length, 1);
  // Замещение зарплат не открывает.
  good(await C.owner.post(`${A}/members/${ID.manager}/acting`, { memberId: ID.chief, until: addDays(today, 3) })); bad(await C.chief.get(A + '/pay'), 403);
  good(await C.owner.post(`${A}/members/${ID.manager}/acting/end`));
  good(await C.owner.post(`${A}/members/${ID.manager}/acting`, { memberId: ID.managerN, until: addDays(today, 3) })); assert.equal(row(await pay(C.managerN), 'Санитарка Ольга'), undefined); bad(await C.managerN.get(`${A}/pay?branch=${main}`), 404);
  good(await C.owner.post(`${A}/members/${ID.manager}/acting/end`));
});

test('начисление одной кнопкой: только тому, кому ещё не начислено, с проверкой итога; повтор ничего не добавляет', async () => {
  const m = await pay(C.manager, last), all = m.due[0].amount; assert.equal(all, 50000000 + 40000000 + 10000000 + 6000000); assert.equal(m.count, 4);
  bad(await accrue(C.manager, last, all - 1), 409, 'pay_changed'); bad(await accrue(C.manager, shift(now, 1), all), 400, 'bad_month'); bad(await accrue(C.manager, shift(now, -13), all), 400, 'bad_month');
  assert.equal(good(await accrue(C.manager, last, all)).count, 4); bad(await accrue(C.manager, last, all), 409, 'nothing_due');
  const o = await pay(C.owner, last); assert.equal(o.due[0].amount, 3 * 90000000 + 7000000 + 8000000);
  assert.equal(good(await accrue(C.owner, last, 7000000 + 8000000 + 90000000, { branch: north })).count, 3); assert.equal(good(await accrue(C.owner, last, 90000000, { key: P.manager })).count, 1);
  // Оклад сменился после начисления: кабинет показывает это, сам ничего не меняет.
  good(await rate(C.manager, P.olga, main, 12000000, last + '-01')); assert.deepEqual(row(await pay(C.manager, last), 'Санитарка Ольга').stale, [main]);
  const e = good(await C.manager.get(`${A}/pay/person/${P.olga}`)).entries[0]; bad(await C.manager.post(`${A}/pay/entries/${e.id}/reverse`, { reason: ' ' }), 400, 'reason_required');
  good(await C.manager.post(`${A}/pay/entries/${e.id}/reverse`, { reason: 'Старый оклад' })); bad(await C.manager.post(`${A}/pay/entries/${e.id}/reverse`, { reason: 'Ещё раз' }), 409, 'bad_state');
  good(await accrue(C.manager, last, 12000000, { key: P.olga })); const p = good(await C.manager.get(`${A}/pay/person/${P.olga}`)); assert.equal(p.sums[0].accrued, 12000000);
  assert.deepEqual(p.entries.map((x) => x.kind), ['accrual', 'reversal', 'accrual']); assert.equal(p.entries[1].note, 'Старый оклад'); assert.equal(p.entries[2].reversed, true);
  bad(await C.manager.post(`${A}/pay/entries/${p.entries[1].id}/reverse`, { reason: 'Отмена отмены' }), 409, 'bad_state');
  const own = good(await C.owner.get(`${A}/pay/person/${P.manager}`)).entries[0]; bad(await C.manager.post(`${A}/pay/entries/${own.id}/reverse`, { reason: 'Чужое' }), 404);
});

test('премия, удержание, выплата и аванс: остаток, долг прошлых месяцев, повтор нажатия, валюта', async () => {
  good(await entry(C.manager, P.olga, 'bonus', 1000000, { note: 'За праздники' })); good(await entry(C.manager, P.olga, 'deduction', 500000)); good(await entry(C.manager, P.olga, 'payout', 10000000));
  assert.deepEqual(row(await pay(C.manager, last), 'Санитарка Ольга').sums, [{ currency: 'AMD', base: 12000000, bonus: 1000000, deduction: 500000, paid: 10000000, before: 0, accrued: 12500000, left: 2500000 }]);
  assert.equal(row(await pay(C.manager, now), 'Санитарка Ольга').sums[0].before, 2500000);
  const op = randomUUID(); for (let i = 0; i < 2; i++) good(await entry(C.manager, P.olga, 'payout', 700000, { month: now, op }));
  assert.equal(row(await pay(C.manager, now), 'Санитарка Ольга').sums[0].left, 1800000);
  bad(await entry(C.manager, P.olga, 'payout', 5, { month: shift(now, 1) }), 400, 'bad_month'); bad(await entry(C.manager, P.olga, 'payout', 5, { currency: 'USD' }), 400, 'bad_currency'); bad(await entry(C.manager, P.olga, 'payout', 0), 400);
  // Медцентр сменил валюту: прежние суммы остаются в своей, долг можно выплатить в ней же.
  await db.query(`UPDATE clinics SET currency = 'USD' WHERE user_id = $1`, [clinic]);
  assert.equal(row(await pay(C.manager, now), 'Санитарка Ольга').sums[0].currency, 'AMD'); good(await entry(C.manager, P.olga, 'payout', 100000, { month: now, currency: 'AMD' })); good(await entry(C.manager, P.olga, 'bonus', 900, { month: now }));
  assert.deepEqual(row(await pay(C.manager, now), 'Санитарка Ольга').sums.map((s) => [s.currency, s.left]), [['AMD', 1700000], ['USD', 900]]);
  await db.query(`UPDATE clinics SET currency = 'AMD' WHERE user_id = $1`, [clinic]);
});

test('расходы по филиалам, отделениям и должностям; у управляющего без окладов управляющих', async () => {
  const o = good(await C.owner.get(`${A}/pay/report?month=${last}`)), m = good(await C.manager.get(`${A}/pay/report?month=${last}`)), of = (l, id) => l.find((x) => x.id === id)?.amount;
  assert.equal(of(o.branches, main), 50000000 + 40000000 + 12500000 + 6000000 + 90000000); assert.equal(of(o.branches, north), 105000000);
  assert.equal(o.total[0].amount, of(o.branches, main) + of(o.branches, north)); assert.equal(o.paid[0].amount, 10000000);
  assert.equal(of(o.positions, '#chief'), 50000000); assert.equal(of(o.positions, '#doctor'), 40000000); assert.equal(of(o.positions, 'Старшая санитарка'), 12500000); assert.equal(of(o.departments, dept), 52500000);
  assert.deepEqual(m.branches.map((b) => b.id), [main]); assert.equal(m.total[0].amount, 108500000); assert.equal(of(m.positions, '#manager'), undefined);
  assert.equal(good(await C.manager.get(`${A}/pay/report?month=${now}`)).total.find((x) => x.currency === 'AMD').before, 108500000);
});

test('суммы зашифрованы, записи нельзя изменить или удалить, нужен Passkey, в истории нет сумм', async () => {
  const raw = JSON.stringify((await db.query('SELECT * FROM clinic_rates')).rows) + JSON.stringify((await db.query('SELECT * FROM clinic_pay')).rows) + JSON.stringify((await db.query(`SELECT * FROM clinic_audit WHERE action LIKE 'pay.%'`)).rows);
  for (const s of ['12000000', '50000000', '10000000', 'праздники', 'Старый оклад']) assert.ok(!raw.includes(s), s);
  for (const t of ['clinic_pay', 'clinic_rates']) { await assert.rejects(db.query(`UPDATE ${t} SET member_name = 'x'`)); await assert.rejects(db.query(`DELETE FROM ${t}`)); await assert.rejects(db.query(`TRUNCATE ${t} CASCADE`)); }
  const actions = async (c) => good(await c.get(A + '/audit')).filter((a) => a.action.startsWith('pay.'));
  assert.ok((await actions(C.owner)).some((a) => a.target === 'manager')); const seen = await actions(C.manager); assert.ok(seen.length && !seen.some((a) => ['manager', 'managerN', 'Хозяин'].includes(a.target)));
  assert.equal((await actions(C.chief)).length, 0); assert.equal(seen.some((a) => a.after && 'lead' in a.after), false);
  assert.ok(!good(await hk.get(`/api/panel/clinics/${clinic}/audit`)).some((a) => a.action.startsWith('pay.')));
  await db.query('UPDATE sessions SET stepup_until = NULL WHERE member_id = $1', [ID.manager]);
  for (const r of [await rate(C.manager, P.olga, main, 5, today), await accrue(C.manager, now, 5), await entry(C.manager, P.olga, 'payout', 5)]) bad(r, 403, 'stepup_required');
  await unlock(C.manager);
});

test('увольнение: карточка в архиве, оклад по последний день, контакты стирает владелец, начисления остаются', async () => {
  const id = P.olga.slice(2), day = addDays(lastDay(last), 0);
  bad(await C.owner.post(A + '/people/erase', { key: P.olga }), 409, 'bad_state'); bad(await C.manager.post(`${A}/people/${id}/dismiss`, { day: addDays(today, 1) }), 400, 'bad_date');
  good(await C.manager.patch(`${A}/people/${id}`, { phone: '+37477000002' })); good(await C.manager.post(`${A}/people/${id}/dismiss`, { day })); bad(await C.manager.post(`${A}/people/${id}/dismiss`, {}), 409, 'bad_state');
  const p = (await people(C.owner)).find((x) => x.key === P.olga); assert.equal(p.over, true); assert.equal(p.endedOn, day); assert.equal(row(await pay(C.manager, now), 'Санитарка Ольга').due.length, 0);
  bad(await rate(C.manager, P.olga, main, 5, today), 409, 'bad_state'); good(await entry(C.manager, P.olga, 'payout', 100000, { month: now }));
  bad(await C.manager.post(A + '/people/erase', { key: P.olga }), 403); good(await C.owner.post(A + '/people/erase', { key: P.olga }));
  assert.equal((await db.query('SELECT phone_enc FROM clinic_people WHERE id = $1', [id])).rows[0].phone_enc, null); assert.ok(good(await C.owner.get(`${A}/pay/person/${P.olga}`)).entries.length > 3);
  // Сотрудник с входом: день увольнения ставит база, его контакты тоже можно стереть.
  good(await C.owner.post(`${A}/members/${ID.chief}/dismiss`)); const c = (await people(C.owner)).find((x) => x.name === 'chief'); assert.equal(c.key, P.chief); assert.equal(c.endedOn, today);
  good(await C.owner.post(A + '/people/erase', { key: 'm:' + ID.chief })); assert.equal((await db.query('SELECT phone_enc FROM clinic_members WHERE id = $1', [ID.chief])).rows[0].phone_enc, null);
  // Врач ушёл и вернулся.
  await db.query('DELETE FROM clinic_staff WHERE doctor_id = $1', [dMain]); let a = (await people(C.owner)).find((x) => x.key === P.anna); assert.deepEqual([a.over, a.endedOn], [true, today]);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, dMain]); a = (await people(C.owner)).find((x) => x.key === P.anna); assert.deepEqual([a.over, a.startedOn], [false, today]);
});

test('медсестра со своими правами переходит в персонал без входа, ставка и начисления остаются', async () => {
  const key = good(await rate(C.owner, 'm:' + ID.nurse, main, 9000000, old + '-01')).key;
  bad(await C.manager.post(A + '/people/from-member', { memberId: ID.nurse }), 403); bad(await C.owner.post(A + '/people/from-member', { memberId: ID.admin }), 409, 'bad_state');
  assert.equal(good(await C.owner.post(A + '/people/from-member', { memberId: ID.nurse })).key, key); bad(await C.nurse.get(A + '/me'), 401);
  const list = (await people(C.owner)).filter((p) => p.name === 'nurse'); assert.equal(list.length, 1); assert.deepEqual([list[0].kind, list[0].position, list[0].over, list[0].phone], ['plain', 'Медсестра', false, '+37477123456']);
  assert.equal(row(await pay(C.owner), 'nurse').rates[0].amount, 9000000);
});

test('врач, которого сделали главврачом, остаётся одним человеком со своими записями', async () => {
  const id = good(await C.manager.post(A + '/members', { name: 'Кардиолог Анна', post: 'chief', branchIds: [main], doctorId: dMain })).id, list = (await people(C.owner)).filter((p) => p.name === 'Кардиолог Анна');
  assert.deepEqual(list.map((p) => [p.key, p.kind, p.memberId]), [[P.anna, 'login', id]]); good(await entry(C.manager, P.anna, 'bonus', 100, { month: now }));
  assert.equal((await db.query('SELECT member_id FROM clinic_people WHERE id = $1', [P.anna.slice(2)])).rows[0].member_id, id);
});

test('вместе с аккаунтом медцентра стираются и люди, и суммы', async () => {
  const c = await db.connect(); try { await c.query('BEGIN'); assert.equal(await purgeUser(c, clinic, app), true); await c.query('COMMIT'); } finally { c.release(); }
  for (const t of ['clinic_people', 'clinic_rates', 'clinic_pay']) assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, t);
});
