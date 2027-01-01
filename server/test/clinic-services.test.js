// Каталог услуг медцентра: цены, свои цены врача и филиала, история, массовое и отложенное изменение, страница медцентра через проверку.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways, decide } from './helpers.js';
import { publicServices } from '../src/catalog.js';
import { applyRule, pricePlansTick } from '../src/routes/clinic-services.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, R, P, clinic, other, d1, d2, main, north, room, room2, pat, ecg, visit;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7));
const at = (hm, day = mon) => momentOf(day, toMin(hm), T).toISOString();
const book = (c, hm, x = {}) => c.post(A + '/appts', { doctorId: d1, branchId: main.id, at: at(hm), minutes: 30, patientId: pat, ...x });
const card = async (id, c = O) => good(await c.get(`${A}/appts/${id}`));
async function join(cid, mid, device, by) {   // by: владелец медцентра, он выдаёт ключ сотруднику; самому владельцу его выдаёт HealKap
  const key = good(by ? await by.post(`${A}/members/${mid}/key`) : await hk.post(`/api/panel/clinics/${cid}/members/${mid}/key`, { identity: 'document' })).code, c = new Client(app), k = new Authenticator();
  const s = (await c.post(A + '/activate', { key })).json;
  const f = await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' });
  assert.equal(f.status, 200, JSON.stringify(f.json));
  c.k = k; return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  const mk = async (name, email) => good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email, timezone: T, currency: 'AMD', owner: { name: 'Владелец ' + name, phone: '+37499111111' } })).id;
  clinic = await mk('Альфа', 'a@clinic.am'); other = await mk('Бета', 'b@clinic.am');
  const own = async (cid) => join(cid, good(await hk.get('/api/panel/clinics/' + cid)).members[0].id, 'Главный');
  O = await own(clinic); P = await own(other);
  const user = async (name) => { const id = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active',$1,$2,'Ереван') RETURNING id`, [name, 'u' + Math.random().toString(36).slice(2, 10)])).rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true)`, [id]); return id; };
  d1 = await user('Анна'); d2 = await user('Борис');
  for (const d of [d1, d2]) await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, d]);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [other, d1]);
  main = good(await O.get(A + '/branches'))[0];
  await unlock(O);
  north = good(await O.post(A + '/branches', { name: 'Север', tz: T })).id;
  room = good(await O.post(`${A}/branches/${main.id}/rooms`, { name: '101' })).id; room2 = good(await O.post(`${A}/branches/${main.id}/rooms`, { name: '102' })).id;
  for (const [doctorId, r] of [[d1, room], [d2, room2]]) good(await O.post(A + '/shifts', { doctorId, branchId: main.id, roomId: r, from: mon, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00' }));
  await unlock(O);
  const m = await O.post(A + '/members', { name: 'Регистратор', position: '', role: 'custom', permissions: ['appts.view', 'appts.manage'], branchIds: [north] });
  R = await join(clinic, good(m).id, 'Стойка', O);
});
after(async () => { await app.close(); await db.end(); });

const S = A + '/services', list = async (c = O) => good(await c.get(S)), of = async (id) => (await list()).items.find((s) => s.id === id);
const base = { category: 'Кардиология', name: 'ЭКГ', minutes: 20, price: 1000000 };

test('правило цены: проценты, сумма, округление', () => {
  assert.equal(applyRule({ percent: 10 }, 1000), 1100); assert.equal(applyRule({ percent: 7, round: 10000 }, 1000000), 1070000);
  assert.equal(applyRule({ amount: -5000 }, 1000), 0); assert.equal(applyRule({ percent: 10 }, null), null);
});

test('услуга: свои цены, проверка врачей и филиалов, чужой медцентр и право', async () => {
  ecg = good(await O.post(S, { ...base, sale: 800000, doctors: [d1], prices: [{ doctorId: d1, branchId: main.id, price: 1200000 }] })).id;
  visit = good(await O.post(S, { category: 'Кардиология', subcategory: 'Приём', name: 'Консультация', minutes: 40, price: 1500000 })).id;
  const s = await of(ecg); assert.deepEqual([s.price, s.sale, s.minutes, s.doctors, s.prices.length], [1000000, 800000, 20, [d1], 1]);
  const plain = good(await O.post(S, { ...base, name: 'Без скидки', sale: null, prices: [{ doctorId: null, branchId: main.id, price: 1 }] })).id, p = await of(plain);
  assert.equal(p.sale, null, 'пустая скидка не ноль'); assert.equal(p.prices[0].doctorId, null); good(await O.post(`${S}/${plain}/archive`, { on: true }));
  bad(await O.post(S, { ...base, sale: 1000000 }), 400, 'bad_sale'); bad(await O.post(S, { ...base, doctors: [clinic] }), 400, 'doctor_not_found');
  bad(await O.post(S, { ...base, prices: [{ price: 1 }] }), 400, 'bad_prices'); bad(await O.post(S, { ...base, branches: [other] }), 400, 'branch_not_found');
  bad(await P.put(S + '/' + ecg, base), 404, 'service_not_found'); assert.equal((await list(P)).items.length, 0);
  assert.equal((await list(R)).items.length, 3, 'регистратор видит цены'); bad(await R.post(S, base), 403); bad(await R.post(S + '/publish'), 403);
});

test('комплексная услуга и архив', async () => {
  const id = good(await O.post(S, { category: 'Комплексы', name: 'Проверка сердца', minutes: 60, price: 2200000, parts: [ecg, visit] })).id;
  bad(await O.put(`${S}/${id}`, { category: 'Комплексы', name: 'x', minutes: 60, price: 1, parts: [id] }), 400, 'bad_parts');
  bad(await O.post(S, { ...base, parts: [id] }), 400, 'bad_parts'); bad(await O.post(`${S}/${ecg}/archive`, { on: true }), 409, 'service_in_complex');
  good(await O.post(`${S}/${id}/archive`, { on: true })); assert.equal((await of(id)).archived, true);
});

test('новая цена не меняет прежнюю запись', async () => {
  pat = good(await O.post(A + '/patients', { name: 'Иван Петров' })).id;
  const a = good(await book(O, '10:00', { service: 'ЭКГ', serviceId: ecg, price: 1200000, minutes: 20 })).id;
  bad(await book(P, '12:00', { serviceId: ecg }), 404);
  assert.equal(good(await O.post(S + '/prices', { ids: [ecg, visit], percent: 10, round: 10000 })).changed, 2);
  const c = await card(a); assert.deepEqual([c.serviceId, c.price], [ecg, 1200000]);
  const s = await of(ecg); assert.deepEqual([s.price, s.sale, s.prices[0].price], [1100000, 880000, 1320000]);
  const h = good(await O.get(`${S}/${ecg}/history`)); assert.equal(h.length, 2); assert.equal(h[0].before.price, 1000000); assert.equal(h[0].who, 'Владелец Альфа');
  good(await O.put(`${S}/${ecg}`, { ...base, price: 1100000, sale: 880000, doctors: [d1], prices: [{ doctorId: d1, branchId: main.id, price: 1320000 }] }));
  assert.equal(good(await O.get(`${S}/${ecg}/history`)).length, 2, 'цена та же, записи в истории нет');
  bad(await O.post(S + '/prices', { ids: [ecg], percent: 5, amount: 5 }), 400, 'bad_rule'); bad(await O.post(S + '/prices', { ids: [ecg], percent: 0 }), 400, 'bad_rule');
});

test('страница медцентра меняется только после проверки', async () => {
  assert.equal((await list()).page.differs, true);
  good(await O.post(S + '/publish')); bad(await O.post(S + '/publish'), 400, 'nothing_to_change');
  assert.deepEqual((({ waiting, differs }) => [waiting, differs])((await list()).page), [true, false]);
  const page = async () => (await db.query('SELECT services FROM profiles WHERE user_id = $1', [clinic])).rows[0].services;
  assert.deepEqual(await page(), []);
  const r = (await db.query(`SELECT id FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [clinic])).rows[0].id;
  good(await decide(hk, 'profile-changes', r, 'approve'));
  const p = await page(); assert.deepEqual(p.map((g) => g.title), ['Кардиология', 'Кардиология: Приём']);
  assert.deepEqual([p[0].items[0].price, p[0].items[0].from, p[0].items[0].cur, p[1].items[0].price], [8800, true, 'AMD', 16500]);
  assert.equal((await list()).page.differs, false);
  // Через общую форму страницы каталог не обойти, а остальные поля менять можно.
  bad(await O.post('/clinic/api/app/me/profile-change', { page: { services: [] } }), 409, 'services_in_catalog');
  good(await O.post('/clinic/api/app/me/profile-change', { page: { bio: 'О нас', services: p.map((g) => ({ title: g.title, items: g.items.map((i) => ({ name: i.name, note: i.note, price: i.price })) })) } }));
});

test('отложенная цена применяется в свой день и уходит на проверку', async () => {
  bad(await O.post(S + '/prices', { ids: [visit], amount: 100000, day: today }), 400, 'bad_day');
  good(await O.post(S + '/prices', { ids: [visit], amount: 100000, day: addDays(today, 3) })); good(await O.post(S + '/prices', { ids: [visit], amount: 5, day: addDays(today, 5) }));
  const plans = (await list()).plans; assert.equal(plans.length, 2); good(await O.post(`${S}/plans/${plans[1].id}/cancel`));
  assert.equal(await pricePlansTick(app), 0); assert.equal((await of(visit)).price, 1650000);
  assert.equal(await pricePlansTick(app, momentOf(addDays(today, 3), 5, T)), 1); assert.equal(await pricePlansTick(app, momentOf(addDays(today, 3), 5, T)), 0);
  assert.equal((await of(visit)).price, 1750000); const l = await list(); assert.equal(l.plans.length, 0); assert.equal(l.page.waiting, true);
  const d = (await db.query(`SELECT data FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [clinic])).rows[0].data.page; assert.equal(d.bio, 'О нас', 'другие правки страницы не потерялись'); assert.equal(d.services[1].items[0].price, 17500);
});

test('прежние услуги со страницы переносятся в пустой каталог', async () => {
  await db.query('UPDATE profiles SET services = $2 WHERE user_id = $1', [other, JSON.stringify([{ title: 'Анализы', items: [{ name: 'Кровь', note: 'натощак', price: 5000 }, { name: 'Консультация', note: '', price: null }] }])]);
  assert.equal((await list(P)).page.old, 2); assert.equal(good(await P.post(S + '/from-page')).added, 2); bad(await P.post(S + '/from-page'), 409, 'catalog_not_empty');
  assert.equal((await list(P)).items.find((s) => s.name === 'Кровь').price, 500000);
});

test('загрузка из Excel: известная услуга обновляется, новая добавляется, врачи и свои цены остаются', async () => {
  const U = S + '/import', was = await of(ecg), row = { category: was.category, subcategory: was.subcategory, name: ' ' + was.name.toUpperCase(), price: 1500000 };
  const r = good(await O.post(U, { items: [row, { category: 'Файл', name: 'Новая из файла', price: 700000, sale: null, minutes: 45, public: false }] })); assert.deepEqual(r, { added: 1, changed: 1 });
  const now = await of(ecg); assert.equal(now.price, 1500000); assert.deepEqual([now.prices, now.doctors, now.sale, now.minutes], [was.prices, was.doctors, was.sale, was.minutes]);
  const n = (await list()).items.find((s) => s.name === 'Новая из файла'); assert.deepEqual([n.price, n.sale, n.minutes, n.public], [700000, null, 45, false]);
  assert.deepEqual(good(await O.post(U, { items: [{ category: 'Файл', name: 'Новая из файла', price: 700000 }] })), { added: 0, changed: 0 }, 'то же самое ничего не меняет');
  assert.ok((await db.query('SELECT 1 FROM clinic_service_log WHERE service_id = $1', [ecg])).rowCount > 1);
  const count = (await list()).items.length, dup = { category: 'Дубль', name: 'Одна', price: 1 };
  bad(await O.post(U, { items: [dup, dup] }), 400, 'bad_file'); bad(await O.post(U, { items: [dup, { ...dup, name: 'Две', sale: 5 }] }), 400, 'bad_sale'); assert.equal((await list()).items.length, count, 'всё или ничего');
  bad(await R.post(U, { items: [dup] }), 403);
});

test('пациент записывается только на консультацию в полчаса, даже если приложение прислало услугу', async () => {
  await db.query(`UPDATE clinics SET status = 'active' WHERE user_id = $1`, [clinic]); await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) SELECT x, 'pro', now() FROM unnest($1::uuid[]) x`, [[clinic, d1]]);
  const M = new Client(app); assert.equal((await M.post('/api/app/auth/sms/verify', { phone: '+37499700077', code: '123456' })).status, 200);
  const day = addDays(mon, 14); good(await O.post(A + '/shifts', { doctorId: d1, branchId: main.id, roomId: room, from: day, start: '09:00', end: '11:00' }));
  await db.query('INSERT INTO clinic_doctor_hours(clinic_id, doctor_id, branch_id, week, slot, notice, horizon, max_per_day) VALUES($1,$2,$3,$4,60,0,60,0) ON CONFLICT (clinic_id, doctor_id, branch_id) DO UPDATE SET slot = 60', [clinic, d1, main.id, '{}']);
  const id = good(await O.post(S, { category: 'Онлайн', name: 'Долгий приём', minutes: 60, price: 2000000 })).id;
  const slots = async () => good(await M.get(`/api/app/doctors/${d1}/slots?clinic=${clinic}&from=${day}&days=1&service=${id}`)).days.flatMap((d) => d.day === day ? d.slots : []).map((x) => x.t);
  assert.deepEqual(await slots(), ['09:00', '09:30', '10:00', '10:30'], 'прежняя длительность приёма врача и услуга окна не меняют');
  const b = good(await M.post('/api/app/appointments', { doctorId: d1, clinicId: clinic, at: at('09:30', day), serviceId: id, service: 'Операция' })), c = await card(b.id);
  assert.deepEqual([c.status, c.service, c.serviceId, c.minutes, c.price, c.discount], ['new', 'Консультация', null, 30, 0, 0]);
  assert.deepEqual(await slots(), ['09:00', '10:00', '10:30']);
  // Услугу и длительность ставит медцентр: окно следующих пациентов сразу меняется.
  good(await O.patch(`${A}/appts/${b.id}`, { v: c.v, minutes: 60, serviceId: id, service: 'Долгий приём' })); assert.deepEqual(await slots(), ['09:00', '10:30']);
});

test('exact decimal percentage uses correct half-step rounding', () => {
  assert.equal(applyRule({ percent: 15, round: 100 }, 101000), 116200);
  assert.equal(applyRule({ percent: -15, round: 100 }, 101000), 85900);
  assert.equal(applyRule({ percent: 0.125, round: 1 }, 400), 401);
  assert.equal(applyRule({ percent: 1e-7, round: 1 }, 10000000000), 10000000010);
  assert.equal(applyRule({ amount: 50, round: 100 }, 1000), 1100);
});

test('restore of a complex requires all component services active', async () => {
  const p = good(await O.post(S, { ...base, name: 'Синтетическая часть' })).id;
  const b = { ...base, name: 'Синтетический комплекс', parts: [p] };
  const id = good(await O.post(S, b)).id;
  good(await O.post(S + '/' + id + '/archive', { on: true }));
  good(await O.post(S + '/' + p + '/archive', { on: true }));
  bad(await O.post(S + '/' + id + '/archive', { on: false }), 409, 'bad_parts');
  assert.ok((await of(id)).archived);
  bad(await O.post(S, { ...b, name: 'Второй комплекс' }), 400, 'bad_parts');
  good(await O.post(S + '/' + p + '/archive', { on: false }));
  good(await O.post(S + '/' + id + '/archive', { on: false }));
  assert.equal((await of(id)).archived, false);
});
