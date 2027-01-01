// HealMarket в кабинете учреждения: права на товары и заказы, филиал самовывоза, наличие, статистика товаров.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
import { addDays, localDay, momentOf } from '../src/zone.js';

let app, db, hk, buyer;
const A = '/clinic/api/app/clinic', M = '/clinic/api/app/market', S = '/clinic/api/app/sales', T = 'Asia/Yerevan', today = localDay(new Date(), T), X = {}, G = {};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); };
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) }));
  return c;
}
async function make(kind) {
  const id = good(await hk.post('/api/panel/clinics', { kind, legalName: kind, name: 'Org ' + kind, city: 'Yerevan', email: kind + '@org.am', timezone: T, currency: 'AMD', licenseNo: 'L1', licenseUntil: '2030-01-01', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + id)).members[0].id;
  const c = await enter(good(await hk.post(`/api/panel/clinics/${id}/members/${mid}/key`, { identity: 'document' })).code, 'Главный');
  good(await hk.post(`/api/panel/clinics/${id}/status`, { status: 'active', reason: 'документы проверены' }));
  await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,'pro', now() - interval '1 minute')`, [id]);
  return { id, c, main: good(await c.get(A + '/branches'))[0].id };
}
const hire = async (x, post, branchIds, more = {}) => { const id = good(await x.c.post(A + '/members', { name: post, post, branchIds, ...more })).id; return Object.assign(await enter(good(await x.c.post(`${A}/members/${id}/key`)).code, post), { mid: id }); };
const photo = async (c) => good(await c.upload(M + '/photos', PNG)).id;
const item = (photos, over = {}) => ({ title: 'Тонометр на плечо', category: 'Приборы', price: 45, descr: '', specs: [], photos, ...over });
const publish = async (x, over) => { const id = good(await x.c.post(M + '/products', item([await photo(x.c)], over))).id; await db.query(`UPDATE products SET status = 'published', published_at = now() WHERE id = $1`, [id]); return id; };
const order = (id, more = {}) => buyer.post('/api/app/orders', { items: [{ id, qty: 1 }], ship: 'pickup', ...more });
const nos = async (c, branch) => good(await c.get(S + (branch ? '?branch=' + branch : ''))).orders.map((o) => o.id);

before(async () => {
  ({ app, db } = await setup());
  const k = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k); await hk.enroll(token, new Authenticator()); await hk.login(k); await hk.stepup(k);
  for (const kind of ['clinic', 'pharmacy']) X[kind] = await make(kind);
  buyer = new Client(app); good(await buyer.post('/api/app/auth/sms/verify', { phone: '+37499200001', code: '123456' })); buyer.id = good(await buyer.get('/api/app/me')).id;
  const c = X.clinic; c.north = good(await c.c.post(A + '/branches', { name: 'Север', address: 'Ереван, Комитаса 1', tz: T })).id;
  c.manager = await hire(c, 'manager', [c.north]); c.admin = await hire(c, 'admin', [c.north]); c.desk = await hire(c, 'admin', [c.main]);
});
after(async () => { await app.close(); await db.end(); });

test('права: товары ведут владелец и управляющий, заказы и администратор; в одном из филиалов общие товары открывает владелец', async () => {
  const perms = async (c) => good(await c.get(A + '/me')).member.permissions, c = X.clinic, p = X.pharmacy;
  assert.ok((await perms(c.c)).includes('goods'));
  let m = await perms(c.manager); assert.ok(m.includes('orders') && !m.includes('goods'), 'товары общие для всех филиалов');
  p.manager = await hire(p, 'manager', [p.main]); p.admin = await hire(p, 'admin', [p.main]);
  m = await perms(p.manager); assert.ok(m.includes('orders') && m.includes('goods'), 'филиал единственный');
  m = await perms(p.admin); assert.ok(m.includes('orders') && !m.includes('goods'));
  G.pill = await publish(p, { title: 'Таблетница на неделю', category: 'Другое' });
  // Администратор видит товары и отмечает наличие, но цену, продажу и сам товар не меняет.
  const ad = p.admin, url = `${M}/products/${G.pill}`;
  assert.equal(good(await ad.get(M + '/my')).products.length, 1);
  bad(await ad.upload(M + '/photos', PNG), 403, 'missing_permission'); bad(await ad.post(M + '/products', item(['00000000-0000-4000-8000-000000000000'])), 403, 'missing_permission');
  bad(await ad.put(url, item(['00000000-0000-4000-8000-000000000000'], { price: 1 })), 403, 'missing_permission'); bad(await ad.post(url + '/hide', { hidden: true }), 403, 'missing_permission'); bad(await ad.post(url + '/delete'), 403, 'missing_permission');
  good(await p.manager.post(url + '/hide', { hidden: true })); good(await p.manager.post(url + '/hide', { hidden: false }));
  // Без обоих прав закрыто всё.
  good(await p.c.patch(`${A}/members/${ad.mid}`, { permissions: ['chats'] })); bad(await ad.get(M + '/my'), 403); bad(await ad.get(S), 403); bad(await ad.post(url + '/stock', { inStock: false }), 403);
  good(await p.c.patch(`${A}/members/${ad.mid}`, { permissions: ['chats', 'orders'] })); good(await ad.get(S));
});

test('наличие меняется сразу, без новой проверки, и не теряется в изменениях на проверке', async () => {
  const p = X.pharmacy, url = `${M}/products/${G.pill}`, row = async () => (await db.query('SELECT in_stock, draft, status FROM products WHERE id = $1', [G.pill])).rows[0];
  good(await p.admin.post(url + '/stock', { inStock: false })); assert.deepEqual(await row(), { in_stock: false, draft: null, status: 'published' });
  bad(await order(G.pill), 409, 'out_of_stock');
  const ph = good(await p.c.get(M + '/my')).products[0].photos;
  good(await p.manager.put(url, item(ph, { title: 'Таблетница новая', category: 'Другое', inStock: false }))); good(await p.admin.post(url + '/stock', { inStock: true }));
  const r = await row(); assert.equal(r.in_stock, true); assert.equal(r.draft.in_stock, true); assert.equal(r.draft.title, 'Таблетница новая');
  bad(await X.clinic.c.post(url + '/stock', { inStock: false }), 404); good(await p.manager.post(url + '/draft/cancel'));
  const log = good(await p.c.get(A + '/audit')); assert.ok(JSON.stringify(log).includes('product.stock'));
});

test('самовывоз: покупатель выбирает филиал, заказ видит он; доставку и заказ без филиала видят все', async () => {
  const c = X.clinic; G.bp = await publish(c);
  const pub = (await new Client(app).get('/api/public/market')).json;
  assert.deepEqual(pub.places[c.id].map((b) => b.id), [c.main, c.north]); assert.equal(pub.places[c.id][1].address, 'Ереван, Комитаса 1'); assert.equal(pub.places[X.pharmacy.id], undefined, 'филиал один, выбирать нечего');
  const places={}, products=[], pageClient=new Client(app); let cursor=null;
  do { const page=good(await pageClient.get('/api/public/market?paged=true&limit=1'+(cursor?'&cursor='+encodeURIComponent(cursor):''))); Object.assign(places,page.places);products.push(...page.products);cursor=page.next; } while(cursor);
  assert.deepEqual(places,pub.places); assert.deepEqual(new Set(products.map(x=>x.id)),new Set(pub.products.map(x=>x.id)));

  const one = async (r) => good(r).orders[0].id, at = (branch) => ({ places: [{ seller: c.id, branch }] });
  G.north = await one(await order(G.bp, at(c.north))); G.main = await one(await order(G.bp, at(c.main))); G.old = await one(await order(G.bp)); G.del = await one(await order(G.bp, { ship: 'delivery', addr: 'Ереван, Абовяна 10', ...at(c.north) }));
  bad(await order(G.bp, at(X.pharmacy.main)), 409, 'place_closed');
  const has = async (who, ids, branch) => assert.deepEqual((await nos(who, branch)).sort(), [...ids].sort());
  await has(c.c, [G.north, G.main, G.old, G.del]); await has(c.c, [G.north, G.old, G.del], c.north);
  await has(c.manager, [G.north, G.old, G.del]); await has(c.admin, [G.north, G.old, G.del]); await has(c.desk, [G.main, G.old, G.del]);
  bad(await c.admin.get(S + '?branch=' + c.main), 404, 'branch_not_found');
  // Чужой заказ не меняет и тот, кто знает его номер.
  bad(await c.admin.post(`${S}/${G.main}/status`, { status: 'accepted' }), 404); good(await c.desk.post(`${S}/${G.main}/status`, { status: 'accepted' })); good(await c.admin.post(`${S}/${G.del}/status`, { status: 'accepted' }));
  const mine = good(await buyer.get('/api/app/orders')).orders, place = (id) => mine.find((o) => o.id === id).place;
  assert.deepEqual(place(G.north), { id: c.north, name: 'Север', address: 'Ереван, Комитаса 1', only: false }); assert.equal(place(G.old), null); assert.equal(place(G.del), null);
  // Единственный филиал ставится сам.
  const p = await one(await order(G.pill)); assert.equal(good(await buyer.get('/api/app/orders')).orders.find((o) => o.id === p).place.only, true); G.pillOrder = p;
  // Закрытый филиал выбрать нельзя.
  const west = good(await c.c.post(A + '/branches', { name: 'Запад', tz: T })).id; good(await c.c.post(`${A}/branches/${west}/archive`)); bad(await order(G.bp, at(west)), 409, 'place_closed');
});

test('статистика товаров: суммы по валютам, что покупают, свои филиалы, без имён покупателей', async () => {
  const c = X.clinic, U = A + '/stats/goods', step = async (id, ...st) => { for (const status of st) good(await c.c.post(`${S}/${id}/status`, { status, ...(status === 'cancelled' ? { reason: 'нет на складе' } : {}) })); };
  await step(G.north, 'accepted', 'ready', 'done'); await step(G.main, 'cancelled');
  await db.query(`INSERT INTO orders(buyer_id, seller_id, items, total, ship, status, currency, created_at, branch_id) VALUES($1,$2,$3,5000,'pickup','done','AMD',$4,$5), ($1,$2,$3,700,'pickup','done','AMD',$6,$5)`,
    [buyer.id, c.id, JSON.stringify([{ id: G.bp, title: 'Тонометр', price: 2500, qty: 2, kind: 'product' }]), momentOf(addDays(today, -1), 0, T), c.main, momentOf(addDays(today, -40), 0, T)]);
  const d = good(await c.c.get(U)); assert.deepEqual(d.total, { orders: 5, done: 2, cancelled: 1 }); assert.deepEqual(d.before, { orders: 1, done: 1, cancelled: 0 }); assert.equal(d.onSale, 1); assert.equal(d.outOfStock, 0); assert.equal(d.whole, true);
  const cur = d.sums.find((s) => s.currency !== 'AMD'); assert.equal(cur.amount, 45); assert.deepEqual(d.sums.find((s) => s.currency === 'AMD'), { currency: 'AMD', amount: 5000, before: 700 });
  assert.equal(d.top[0].qty, 2); assert.equal(d.top[0].amount, 5000); assert.equal(d.top.length, 2); assert.equal(d.days.length, 30); assert.equal(d.days.at(-1).orders, 4);
  const m = good(await c.manager.get(U)); assert.deepEqual(m.total, { orders: 1, done: 1, cancelled: 0 }); assert.equal(m.whole, false); assert.equal(m.sums.length, 1);
  assert.deepEqual(good(await c.c.get(`${U}?branch=${c.north}`)).total, m.total); bad(await c.manager.get(`${U}?branch=${c.main}`), 404); bad(await c.admin.get(U), 403, 'missing_permission'); bad(await c.c.get(U + '?from=2020-01-01'), 400, 'bad_period');
  assert.ok(!/peer|addr|phone|buyer/i.test(JSON.stringify(d)));
  assert.equal(good(await X.pharmacy.manager.get(U)).total.orders, 1); assert.deepEqual(good(await X.pharmacy.c.get(`${U}?from=${today}&to=${today}`)).top, []);
});
