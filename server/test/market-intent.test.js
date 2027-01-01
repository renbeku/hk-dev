import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, Client } from './helpers.js';

let app, db, patient, another, products = [];
const good = r => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const buyer = async (n) => {
  const c = new Client(app); c.ip = '192.0.2.' + n;
  good(await c.post('/api/app/auth/sms/verify', { phone: '+374997000' + String(n).padStart(2, '0'), code: '123456' }));
  c.id = good(await c.get('/api/app/me')).id;
  return c;
};
before(async () => {
  ({ app, db } = await setup());
  patient = await buyer(11); another = await buyer(12);
  for (const n of [21, 22]) {
    const s = new Client(app); s.ip = '192.0.2.' + n;
    good(await s.post('/api/app/auth/sms/verify', { phone: '+374997000' + n, code: '123456', role: 'clinic' }));
    const id = good(await s.get('/api/app/me')).id;
    await db.query("INSERT INTO subscriptions(user_id,plan_id,effective_at) VALUES($1,'pro',now()-interval '1 minute')", [id]);
    products.push((await db.query("INSERT INTO products(seller_id,title,category,price,status,published_at) VALUES($1,'Ортопедическая подушка','Ортопедия',45,'published',now()) RETURNING id", [id])).rows[0].id);
  }
});
after(async () => { await app.close(); await db.end(); });

test('same intent concurrently and after response loss returns the same multi-seller orders; changed intent stays distinct', async () => {
  const intent = randomUUID(), items = products.map(id => ({ id, qty: 1, price: 45, currency: 'RUB' }));
  const payload = { intent, items, ship: 'pickup' }, send = (b, c = patient) => c.post('/api/app/orders', b);
  const [a, b] = (await Promise.all([send(payload), send(payload)])).map(good);
  assert.deepEqual(a, b);
  const replay = good(await send({ ...payload, items: [...items].reverse() }));
  assert.deepEqual(replay, a);
  assert.equal(a.orders.length, 2);
  assert.equal((await db.query('SELECT count(*)::int n FROM orders WHERE buyer_id=$1', [patient.id])).rows[0].n, 2);
  assert.equal((await db.query("SELECT count(*)::int n FROM notifications WHERE actor_id=$1 AND kind='order_new'", [patient.id])).rows[0].n, 2);
  const conflict = await send({ ...payload, items: [{ ...items[0], qty: 2 }] });
  assert.equal(conflict.status, 409); assert.equal(conflict.json.error, 'order_intent_conflict'); assert.deepEqual(conflict.json.orders, a.orders);
  const later = good(await send({ ...payload, intent: randomUUID() }));
  assert.notDeepEqual(later.orders.map(o => o.id), a.orders.map(o => o.id));
  assert.deepEqual(good(await patient.get('/api/app/orders/intents/' + intent)), a);
  assert.deepEqual(good(await another.get('/api/app/orders/intents/' + intent)), { orders: [] });
  const other = good(await send(payload, another));
  assert.notDeepEqual(other.orders.map(o => o.id), a.orders.map(o => o.id));
});

test('failed transaction does not consume intent; retry after success still works even if product is unavailable', async () => {
  const intent = randomUUID(), product = products[0], payload = { intent, items: [{ id: product, qty: 1 }], ship: 'pickup' };
  const send = () => another.post('/api/app/orders', payload);
  await db.query('UPDATE products SET in_stock=false WHERE id=$1', [product]);
  const fail = await send(); assert.equal(fail.status, 409); assert.equal(fail.json.error, 'out_of_stock');
  assert.equal((await db.query('SELECT count(*)::int n FROM market_order_intents WHERE buyer_id=$1 AND intent_id=$2', [another.id, intent])).rows[0].n, 0);
  await db.query('UPDATE products SET in_stock=true WHERE id=$1', [product]);
  const original = good(await send());
  await db.query('UPDATE products SET in_stock=false WHERE id=$1', [product]);
  assert.deepEqual(good(await send()), original);
  await db.query('UPDATE products SET in_stock=true WHERE id=$1', [product]);
});
