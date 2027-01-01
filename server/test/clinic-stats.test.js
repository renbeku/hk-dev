// Статистика кабинета: числа за период, филиалы, прошлый период, права и отсутствие имён.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
import { addDays, localDay, momentOf } from '../src/zone.js';
import { periodOf } from '../src/routes/clinic-stats.js';

let app, db, hk, doctor, buyer;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', today = localDay(new Date(), T), X = {};
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); };
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) }));
  return c;
}
async function make(kind) {
  const id = good(await hk.post('/api/panel/clinics', { kind, legalName: kind, name: 'Org ' + kind, city: 'Yerevan', email: kind + '@org.am', timezone: T, currency: 'AMD', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + id)).members[0].id;
  const c = await enter(good(await hk.post(`/api/panel/clinics/${id}/members/${mid}/key`, { identity: 'document' })).code, 'Главный');
  return { id, c, main: good(await c.get(A + '/branches'))[0].id };
}
const hire = async (x, post, branchIds) => { const id = good(await x.c.post(A + '/members', { name: post, post, branchIds })).id; return enter(good(await x.c.post(`${A}/members/${id}/key`)).code, post); };
const at = (day, h = 12) => momentOf(day, h * 60, T);
const user = async (role, name) => (await db.query(`INSERT INTO users(role, login, display_name, status) VALUES($1,$2,$2,'active') RETURNING id`, [role, name])).rows[0].id;

before(async () => {
  ({ app, db } = await setup());
  const k = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k); await hk.enroll(token, new Authenticator()); await hk.login(k); await hk.stepup(k);
  for (const kind of ['clinic', 'pharmacy', 'lab']) X[kind] = await make(kind);
  doctor = await user('doctor', 'statdoc'); buyer = await user('patient', 'secretname');
  const c = X.clinic; c.north = good(await c.c.post(A + '/branches', { name: 'Север', tz: T })).id;
  const patient = async (branch, day) => (await db.query('INSERT INTO clinic_patients(clinic_id, name, branch_id, created_at) VALUES($1,$2,$3,$4) RETURNING id', [c.id, 'Тайное Имя', branch, at(day)])).rows[0].id;
  const p1 = await patient(c.main, today), p2 = await patient(c.north, addDays(today, -40));
  const appt = (branch, p, day, status, source = 'phone', h = 12) => db.query(`INSERT INTO appointments(doctor_id, starts_at, minutes, kind, status, clinic_id, clinic_patient_id, branch_id, source) VALUES($1,$2,30,'offline',$3,$4,$5,$6,$7)`, [doctor, at(day, h), status, c.id, p, branch, source]);
  await appt(c.main, p1, today, 'done', 'app', 0); await appt(c.main, p1, addDays(today, -29), 'cancelled'); await appt(c.north, p2, addDays(today, -3), 'no_show');
  await appt(c.main, p1, addDays(today, -30), 'done'); await appt(c.main, p1, addDays(today, -59), 'done'); await appt(c.main, p1, addDays(today, -60), 'done'); await appt(c.main, p1, addDays(today, 1), 'confirmed');
  for (const kind of ['clinic', 'pharmacy', 'lab']) {
    for (const [status, day] of [['done', 0], ['cancelled', -1], ['new', -2], ['done', -31]]) await db.query(`INSERT INTO orders(buyer_id, seller_id, items, total, ship, status, currency, created_at) VALUES($1,$2,'[]',10,'pickup',$3,'AMD',$4)`, [buyer, X[kind].id, status, at(addDays(today, day))]);
    await db.query(`INSERT INTO chats(starter_id, pro_id, kind, created_at) VALUES($1,$2,'care',$3)`, [buyer, X[kind].id, at(today)]);
    await db.query(`INSERT INTO reviews(profile_id, author_id, rating, body, status, created_at) VALUES($1,$2,4,'Хорошо','published',$3)`, [X[kind].id, buyer, at(today)]);
  }
  await db.query(`INSERT INTO reviews(profile_id, author_id, rating, body, status, created_at) VALUES($1,$2,1,'Ждёт','pending',$3)`, [X.clinic.id, doctor, at(today)]);
});
after(async () => { await app.close(); await db.end(); });

test('период: дни включительно, прошлый той же длины, не больше года и не дальше сегодня', () => {
  assert.deepEqual(periodOf({ from: '2026-03-01', to: '2026-03-31' }, '2026-04-10'), { from: '2026-03-01', to: '2026-03-31', days: 31, before: { from: '2026-01-29', to: '2026-02-28' } });
  assert.equal(periodOf({}, '2026-04-10').from, '2026-03-12');
  for (const q of [{ from: '2026-04-11' }, { to: '2026-04-11' }, { from: '2026-02-30', to: '2026-03-01' }, { from: '2025-01-01', to: '2026-04-01' }]) assert.throws(() => periodOf(q, '2026-04-10'), /bad_period/);
});

test('медцентр: записи, филиалы, прошлый период, заказы и отзывы, без имён', async () => {
  const { c, main, north } = X.clinic, s = good(await c.get(A + '/stats'));
  assert.deepEqual(s.total, { appts: 3, done: 1, cancelled: 1, missed: 1, app: 1, patients: 1, orders: 3, ordersDone: 1, ordersCancelled: 1, reviews: 1, stars: 4, chats: 1 });
  assert.equal(s.before.appts, 2); assert.equal(s.before.done, 2); assert.equal(s.before.patients, 1); assert.equal(s.before.orders, 1); assert.equal(s.before.to, addDays(s.from, -1));
  assert.equal(s.days.length, 30); assert.equal(s.days.at(-1).done, 1); assert.equal(s.days[0].cancelled, 1);
  assert.equal(s.branches.find((b) => b.id === main).appts, 2); assert.equal(s.branches.find((b) => b.id === north).missed, 1);
  assert.ok(!/Тайное|secretname|statdoc/.test(JSON.stringify(s)));
  const one = good(await c.get(`${A}/stats?branch=${north}`)); assert.equal(one.shared, false); assert.deepEqual(one.total, { appts: 1, done: 0, cancelled: 0, missed: 1, app: 0, patients: 0, orders: 0, ordersDone: 0, ordersCancelled: 0 }); assert.equal(one.branches.length, 1);
  bad(await c.get(`${A}/stats?branch=${X.lab.main}`), 404, 'branch_not_found'); bad(await c.get(`${A}/stats?from=2020-13-01`), 400); bad(await c.get(`${A}/stats?to=${addDays(today, 1)}`), 400, 'bad_period');
});

test('права: управляющий видит только свой филиал, остальные ничего', async () => {
  const { c, main, north } = X.clinic, m = await hire(X.clinic, 'manager', [north]), s = good(await m.get(A + '/stats'));
  assert.equal(s.total.appts, 1); assert.equal(s.total.orders, 0); assert.ok(!('reviews' in s.total)); assert.deepEqual(s.branches.map((b) => b.id), [north]); bad(await m.get(`${A}/stats?branch=${main}`), 404, 'branch_not_found');
  for (const post of ['chief', 'admin']) bad(await (await hire(X.clinic, post, [north])).get(A + '/stats'), 403, 'missing_permission');
  // Пока администратор замещает управляющего, статистика его филиала открыта.
  const people = good(await c.get(A + '/members')), id = (post) => people.find((x) => x.post === post).id, stand = `${A}/members/${id('manager')}/acting`;
  const a = X.clinic.adm = await hire(X.clinic, 'reception', [north]), rid = good(await c.get(A + '/members')).find((x) => x.post === 'reception').id;
  bad(await a.get(A + '/stats'), 403); good(await c.post(stand, { memberId: rid, until: addDays(today, 2) })); assert.equal(good(await a.get(A + '/stats')).total.missed, 1);
  good(await c.post(stand + '/end')); bad(await a.get(A + '/stats'), 403);
});

test('аптека и лаборатория: записи и пациенты только в лаборатории, у единственного филиала общее видно управляющему', async () => {
  const ph = good(await X.pharmacy.c.get(A + '/stats')); assert.deepEqual(Object.keys(ph.total), ['orders', 'ordersDone', 'ordersCancelled', 'reviews', 'stars', 'chats']); assert.equal(ph.total.orders, 3);
  assert.deepEqual(ph.branches.map((b) => [b.id, b.orders]), [[X.pharmacy.main, 0], [null, 3]], 'доставка и старые заказы без филиала');
  const lab = good(await X.lab.c.get(A + '/stats')); assert.ok('patients' in lab.total); assert.ok('appts' in lab.total);
  const m = await hire(X.pharmacy, 'manager', [X.pharmacy.main]); assert.equal(good(await m.get(A + '/stats')).total.orders, 3);
  bad(await (await hire(X.pharmacy, 'admin', [X.pharmacy.main])).get(A + '/stats'), 403, 'missing_permission');
});

test('заказы по филиалам: самовывоз у своего филиала, доставка только в общем итоге', async () => {
  const { id, c, main } = X.pharmacy, north = good(await c.post(A + '/branches', { name: 'Север', address: 'ул. Туманяна 1', phone: '', tz: T })).id, m = await hire(X.pharmacy, 'manager', [north]);
  await db.query(`UPDATE orders SET branch_id = CASE status WHEN 'new' THEN $2::uuid WHEN 'cancelled' THEN $3::uuid END WHERE seller_id = $1`, [id, north, main]);
  const all = good(await c.get(A + '/stats')), own = good(await m.get(A + '/stats'));
  assert.equal(all.total.orders, 3); assert.deepEqual(all.branches.map((b) => [b.id, b.orders]), [[main, 1], [north, 1], [null, 1]]);
  assert.equal(own.shared, false); assert.deepEqual(own.total, { orders: 1, ordersDone: 0, ordersCancelled: 0 }); assert.deepEqual(own.branches.map((b) => b.id), [north]);
  assert.equal(good(await c.get(`${A}/stats?branch=${main}`)).total.ordersCancelled, 1);
});

test('invalid end date without start rejects before date arithmetic for both stats routes', async () => {
  for (const route of ['/stats', '/stats/goods']) {
    bad(await X.clinic.c.get(A + route + '?to=2026-99-99'), 400, 'bad_period');
    bad(await X.clinic.c.get(A + route + '?to=2026-02-30'), 400, 'bad_period');
  }
});
