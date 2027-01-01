// Запись на анализы в лабораторию: врача нет, время даёт график филиала, одновременно принимают столько человек, сколько задал филиал.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, decide } from './helpers.js';
import { peak, labSlots } from '../src/lab-book.js';
import { localDay, localTime } from '../src/zone.js';
import { purgeUser, softDeleteUser } from '../src/purge.js';
import { tx } from '../src/lib.js';

let app, db, hk, lab, c, main, north, S = {};
const P = [], A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const DAY = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), at = (hm, day = DAY) => new Date(`${day}T${hm}:00+04:00`).toISOString();
const week = (r) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, r]));
async function enter(key, device) {
  const x = new Client(app), k = new Authenticator(), s = good(await x.post(A + '/activate', { key }));
  good(await x.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  const o = good(await x.post(A + '/unlock/options')); good(await x.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) }));
  return x;
}
const service = async (name, extra = {}) => good(await c.post(A + '/services', { category: 'Кровь', name, minutes: 10, price: 100000, ...extra })).id;
const book = (p, tests, t, branchId = main, extra = {}) => p.post(`/api/app/labs/${lab}/appointments`, { branchId, tests, at: t, ...extra });
const slots = (p, tests, branchId = main) => p.post(`/api/app/labs/${lab}/slots`, { branchId, tests });
const publish = async () => { good(await c.post(A + '/services/publish')); const id = (await db.query(`SELECT id FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [lab])).rows[0].id; good(await decide(hk, 'profile-changes', id, 'approve')); };
const notes = async (id) => (await db.query('SELECT kind, title, body FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC', [id])).rows;

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  lab = good(await hk.post('/api/panel/clinics', { kind: 'lab', legalName: 'Лаб', name: 'Labora', city: 'Ереван', email: 'lab@org.am', timezone: T, currency: 'AMD', licenseNo: 'L1', licenseUntil: '2030-01-01', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + lab)).members[0].id;
  c = await enter(good(await hk.post(`/api/panel/clinics/${lab}/members/${mid}/key`, { identity: 'document' })).code, 'Главный');
  good(await hk.post(`/api/panel/clinics/${lab}/status`, { status: 'active', reason: 'документы проверены' }));
  await db.query('UPDATE profiles SET nick = $2, published = true WHERE user_id = $1', [lab, 'labora']);
  main = good(await c.get(A + '/branches'))[0].id;
  north = good(await c.post(A + '/branches', { name: 'Север', address: 'ул. Туманяна 1', phone: '', tz: T, capacity: 2 })).id;
  for (const id of [main, north]) good(await c.put(`${A}/branch-hours/${id}`, { week: week([['09:00', '12:00']]), breaks: [['10:00', '10:30']] }));
  S.glu = await service('Глюкоза', { prep: 'Натощак, 8 часов', readyDays: 1, prices: [{ doctorId: null, branchId: north, price: 90000 }] });
  S.iron = await service('Ферритин', { minutes: 20, price: 300000, sale: 250000, readyDays: 0 });
  S.walk = await service('Общий анализ', { walkIn: true });
  S.far = await service('ПЦР', { branches: [north] });
  S.phone = await service('Биопсия', { online: false });
  await publish();
  for (let i = 1; i < 6; i++) { const p = new Client(app); good(await p.post('/api/app/auth/sms/verify', { phone: '+3749920000' + i, code: '123456' })); p.id = good(await p.get('/api/app/me')).id; P.push(p); }
});
after(async () => { await app.close(); await db.end(); });

test('сколько человек одновременно: считаем пик, а не все пересечения', () => {
  assert.equal(peak([[0, 10], [10, 20]], 0, 20), 1); assert.equal(peak([[0, 15], [10, 20], [12, 13]], 0, 20), 3); assert.equal(peak([[0, 10]], 10, 20), 0); assert.equal(peak([], 0, 5), 0);
});

test('лаборатория не предлагает несуществующие часы при переводе времени', async (t) => {
  const tz = 'Europe/Berlin', day = '2027-03-28';
  await db.query('UPDATE clinic_branches SET timezone = $2 WHERE id = $1', [north, tz]);
  good(await c.put(`${A}/branch-hours/${north}`, { week: week([['01:00', '04:00']]), breaks: [] }));
  try {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-03-20T12:00:00Z') });
    const result = await labSlots(db, lab, { branch: north, tests: [S.glu] });
    const slots = result.days.find(x => x.day === day).slots;
    assert.deepEqual(slots.map(s => s.t), ['01:00','01:15','01:30','01:45','03:00','03:15','03:30','03:45']);
    assert.equal(new Set(slots.map(s => s.at)).size, slots.length);
    for (const s of slots) { assert.equal(localDay(new Date(s.at), tz), day); assert.equal(localTime(s.at, tz), s.t); }
  } finally {
    t.mock.timers.reset();
    await db.query('UPDATE clinic_branches SET timezone = $2 WHERE id = $1', [north, T]);
    good(await c.put(`${A}/branch-hours/${north}`, { week: week([['09:00','12:00']]), breaks: [['10:00','10:30']] }));
  }
});

test('пациент видит проверенные анализы с подготовкой, сроком и отметкой «без записи»', async () => {
  const m = good(await P[0].get('/api/app/labs/' + lab)), by = (id) => m.tests.find((t) => t.id === id);
  assert.equal(m.booking, true); assert.deepEqual(m.branches.map((b) => b.name), ['Основной филиал', 'Север']);
  assert.equal(by(S.glu).prep, 'Натощак, 8 часов'); assert.equal(by(S.glu).ready, 1); assert.equal(by(S.iron).ready, 0); assert.equal(by(S.walk).walkIn, true); assert.deepEqual(by(S.far).branches, [north]);
  assert.equal(by(S.phone), undefined, 'этот анализ в приложении не выбрать');
  // Новый анализ и новая подготовка до проверки пациенту не видны и записать на них нельзя.
  const fresh = await service('Новый'); good(await c.put(`${A}/services/${S.glu}`, { category: 'Кровь', name: 'Глюкоза', minutes: 10, price: 100000, prep: 'Непроверенный текст', readyDays: 1, prices: [{ doctorId: null, branchId: north, price: 90000 }] }));
  const n = good(await P[0].get('/api/app/labs/' + lab)); assert.ok(!n.tests.some((t) => t.id === fresh)); assert.equal(n.tests.find((t) => t.id === S.glu).prep, 'Натощак, 8 часов');
  bad(await book(P[0], [fresh], at('09:00')), 409, 'test_gone');
  assert.equal(good(await c.get(A + '/services')).page.differs, true, 'подготовка тоже часть проверки');
  assert.equal(good(await P[0].get(`/api/app/profiles/${lab}/page`)).services[0].items.find((i) => i.id === S.glu).prep, 'Натощак, 8 часов');
});

test('свободное время: часы филиала без перерыва, длительность по самому долгому анализу', async () => {
  const d = good(await slots(P[0], [S.glu, S.iron])), t = d.days.find((x) => x.day === DAY).slots.map((s) => s.t);
  assert.equal(d.minutes, 20); assert.deepEqual(t, ['09:00', '09:15', '09:30', '10:30', '10:45', '11:00', '11:15', '11:30']);
  bad(await slots(P[0], [S.far]), 409, 'test_elsewhere'); bad(await slots(P[0], []), 400); bad(await slots(P[0], [S.phone]), 409, 'test_gone');
  bad(await P[0].get('/api/app/labs/' + P[1].id), 404);
});

test('запись: несколько анализов, места кончаются, подтверждение с кабинетом', async () => {
  const [a, b, d] = P;
  for (const t of [at('10:00'), at('09:05'), at('08:00'), new Date(Date.now() - 864e5).toISOString()]) bad(await book(a, [S.glu], t), 409, 'slot_unavailable');
  // Двое сразу на одно место: принимают только одного.
  const two = await Promise.all([book(a, [S.glu, S.iron], at('09:00')), book(b, [S.glu, S.iron], at('09:00'))]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]); const win = two[0].status === 200 ? a : b, los = win === a ? b : a, id = two.find((r) => r.status === 200).json.id;
  bad(await book(win, [S.walk], at('11:00')), 409, 'already_booked');
  assert.ok(!good(await slots(los, [S.glu])).days.find((x) => x.day === DAY).slots.some((s) => s.t === '09:15')); good(await book(los, [S.glu], at('09:30')));
  // В филиале на двоих помещаются двое, третий уже нет. Цена своя у филиала.
  good(await book(d, [S.glu, S.far], at('09:00'), north)); good(await book(P[3], [S.glu], at('09:00'), north)); bad(await book(P[4], [S.glu], at('09:00'), north), 409, 'slot_unavailable');
  const mine = good(await win.get('/api/app/appointments'))[0]; assert.equal(mine.lab, true); assert.equal(mine.wait, true); assert.equal(mine.movable, false); assert.deepEqual(mine.tests[0], { name: 'Глюкоза', prep: 'Натощак, 8 часов', ready: 1 });
  const wait = good(await c.get(A + '/appts/waiting')); assert.equal(wait.length, 4);
  const card = good(await c.get(A + '/appts/' + id)); assert.deepEqual(card.tests.map((t) => t.name), ['Глюкоза', 'Ферритин']); assert.equal(card.price, 400000); assert.equal(card.discount, 50000); assert.equal(card.service, 'Глюкоза, Ферритин'); assert.equal(card.unconfirmed, true);
  const other = good(await c.get(A + '/appts/' + good(await d.get('/api/app/appointments'))[0].id)); assert.equal(other.price, 190000);
  // Мест стало меньше, чем ждёт людей: подтвердить можно одного на выбор, второго уже нет.
  good(await c.patch(`${A}/branches/${north}`, { capacity: 1 })); const [x, y] = [d, P[3]].map(async (p) => good(await c.get(A + '/appts/' + good(await p.get('/api/app/appointments'))[0].id))), X = await x, Y = await y;
  assert.equal(good(await c.get(`${A}/appts/${X.id}/rooms`)).stop, undefined); good(await c.post(`${A}/appts/${X.id}/status`, { v: X.v, status: 'confirmed' }));
  assert.equal(good(await c.get(`${A}/appts/${Y.id}/rooms`)).stop, 'lab_full'); bad(await c.post(`${A}/appts/${Y.id}/status`, { v: Y.v, status: 'confirmed' }), 409, 'lab_full'); good(await c.patch(`${A}/branches/${north}`, { capacity: 2 }));
  const room = good(await c.post(`${A}/branches/${main}/rooms`, { name: 'Процедурный' })).id;
  bad(await c.post(`${A}/appts/${id}/status`, { v: card.v, status: 'confirmed' }), 400, 'room_required');
  const free = good(await c.get(`${A}/appts/${id}/rooms`)); assert.equal(free.stop, undefined); assert.equal(free.rooms[0].busy, undefined);
  good(await c.post(`${A}/appts/${id}/status`, { v: card.v, status: 'confirmed', roomId: room }));
  assert.equal((await notes(win.id))[0].title, 'Запись подтверждена');
  assert.equal((await notes(lab)).filter((n) => n.kind === 'appt_new').length, 4, 'сама лаборатория вместо врача второго уведомления не получает');
  const day = good(await c.get(`${A}/rooms?day=${DAY}`)); assert.equal(day.rooms[0].appts.length, 1);
  assert.equal(good(await c.get(A + '/appts/lost')).length, 0);
  // Пациент отменил подтверждённую запись: лаборатория узнаёт один раз, время снова свободно.
  const n0 = (await notes(lab)).length; good(await win.post(`/api/app/appointments/${id}/cancel`)); assert.equal((await notes(lab)).length, n0 + 1);
  assert.ok(good(await slots(win, [S.glu])).days.find((x) => x.day === DAY).slots.some((s) => s.t === '09:00'));
});

test('сотрудник записывает сам: анализы из каталога, места, правка и перенос', async () => {
  const R = good(await c.get(A + '/branches'))[0].rooms[0].id, base = { branchId: main, minutes: 15, roomId: R };
  bad(await c.post(A + '/appts', { ...base, at: at('11:00'), patient: { name: 'Анна Тест' } }), 400, 'tests_required');
  const id = good(await c.post(A + '/appts', { ...base, at: at('11:00'), patient: { name: 'Анна Тест' }, tests: [S.phone, S.glu], status: 'confirmed' })).id;
  bad(await c.post(A + '/appts', { ...base, at: at('11:05'), patient: { name: 'Борис Тест' }, tests: [S.glu] }), 409, 'lab_full');
  bad(await c.post(A + '/appts', { ...base, at: at('13:00'), patient: { name: 'Борис Тест' }, tests: [S.glu] }), 409, 'outside_hours');
  bad(await c.post(A + '/appts', { ...base, at: at('11:30'), patient: { name: 'Борис Тест' }, tests: [S.far] }), 409, 'test_elsewhere');
  bad(await c.post(A + '/appts', { ...base, doctorId: P[0].id, at: at('11:30'), patient: { name: 'Борис Тест' }, tests: [S.glu] }), 404, 'doctor_not_found');
  let a = good(await c.get(A + '/appts/' + id)); assert.equal(a.price, 200000);
  good(await c.patch(A + '/appts/' + id, { v: a.v, tests: [S.glu, S.phone], comment: 'позвонить' })); a = good(await c.get(A + '/appts/' + id)); assert.equal(a.service, 'Биопсия, Глюкоза', 'состав тот же: ничего не пересчитано');
  good(await c.patch(A + '/appts/' + id, { v: a.v, tests: [S.iron] })); a = good(await c.get(A + '/appts/' + id)); assert.equal(a.price, 300000); assert.equal(a.discount, 50000);
  bad(await c.patch(A + '/appts/' + id, { v: a.v, at: at('11:30') }), 400, 'reason_required'); good(await c.patch(A + '/appts/' + id, { v: a.v, at: at('11:30'), reason: 'просьба пациента' }));
  const st = good(await c.get(A + '/stats?from=' + new Date().toISOString().slice(0, 10))); assert.equal(typeof st.total.appts, 'number');
  bad(await c.patch(`${A}/branches/${main}`, { capacity: 0 }), 400); good(await c.patch(`${A}/branches/${main}`, { capacity: 3 })); good(await c.post(A + '/appts', { ...base, at: at('11:30'), patient: { name: 'Борис Тест' }, tests: [S.glu] }));
  assert.equal(good(await c.patch(`${A}/branches/${main}`, { name: 'Главный' })).ok, true); assert.equal(good(await c.get(A + '/branches'))[0].capacity, 3, 'другая правка число мест не сбрасывает');
});

test('администратор филиала: видит часы и ведёт запись, график и чужой филиал ему закрыты', async () => {
  const id = good(await c.post(A + '/members', { name: 'Администратор', post: 'admin', branchIds: [main] })).id, ac = await enter(good(await c.post(`${A}/members/${id}/key`, { identity: 'known' })).code, 'Стойка');
  for (const url of [`/branch-hours?from=${DAY}&days=1`, '/branches', '/services', `/appts?from=${DAY}&days=1`]) good(await ac.get(A + url));
  bad(await ac.put(`${A}/branch-hours/${main}`, { week: week([['09:00', '12:00']]), breaks: [] }), 403);
  const base = { minutes: 15, at: at('09:30', new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)), patient: { name: 'Вера Тест' }, tests: [S.glu] };
  good(await ac.post(A + '/appts', { ...base, branchId: main })); assert.ok((await ac.post(A + '/appts', { ...base, branchId: north })).status >= 403);
});

test('филиал с будущей записью не архивируется', async () => {
  const p = new Client(app); good(await p.post('/api/app/auth/sms/verify', { phone: '+37499200009', code: '123456' }));
  const extra = good(await c.post(A + '/branches', { name: 'Тест закрытия', tz: T, capacity: 1 })).id;
  good(await c.put(`${A}/branch-hours/${extra}`, { week: week([['09:00','12:00']]), breaks: [] }));
  const id = good(await book(p, [S.glu], at('09:00'), extra)).id;
  bad(await c.post(`${A}/branches/${extra}/archive`), 409, 'branch_has_appointments');
  good(await p.post(`/api/app/appointments/${id}/cancel`));
  good(await c.post(`${A}/branches/${extra}/archive`));
});

test('перенос сохраняет доступность анализов в филиале', async () => {
  const p = new Client(app); good(await p.post('/api/app/auth/sms/verify', { phone: '+37499200010', code: '123456' }));
  const day = new Date(Date.now()+8*864e5).toISOString().slice(0,10);
  const a = good(await book(p, [S.far], at('09:00',day), north)).id;
  const card = good(await c.get(`${A}/appts/${a}`));
  for (const tests of [undefined, [S.far]]) {
    bad(await c.patch(`${A}/appts/${a}`, { v:card.v, branchId:main, reason:'Проверка', ...(tests ? { tests } : {}) }), 409, 'test_elsewhere');
    const row=(await db.query('SELECT branch_id, ver FROM appointments WHERE id=$1',[a])).rows[0]; assert.equal(row.branch_id,north); assert.equal(row.ver,card.v);
  }
  good(await p.post(`/api/app/appointments/${a}/cancel`));
});

test('закрытая функция, снятая со страницы лаборатория и удаление аккаунта', async () => {
  await db.query('UPDATE profiles SET published = false WHERE user_id = $1', [lab]); bad(await P[4].get('/api/app/labs/' + lab), 409, 'no_booking'); await db.query('UPDATE profiles SET published = true WHERE user_id = $1', [lab]);
  const soon = (await db.query(`SELECT patient_id FROM appointments WHERE clinic_id = $1 AND status IN ('new','confirmed') AND patient_id IS NOT NULL`, [lab])).rows.map((r) => r.patient_id); assert.ok(soon.length);
  await tx(db, (q) => softDeleteUser(q, app, null, lab, 'проверка'));
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM appointments WHERE clinic_id = $1 AND status IN ('new','confirmed') AND starts_at > now()`, [lab])).rows[0].n, 0);
  for (const id of soon) { const n = (await notes(id)).filter((x) => x.title === 'Лаборатория больше не принимает в HealKap, запись отменена'); assert.equal(n.length, 1); }
  await tx(db, (q) => purgeUser(q, lab, app, null)); assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE id = $1', [lab])).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM clinic_ex_doctors')).rows[0].n, 0);
});
