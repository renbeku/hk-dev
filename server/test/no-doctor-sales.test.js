// Миграция 123: товары врачей удаляются, товары медцентров и все заказы остаются, врачу и покупателям приходит уведомление.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { localize } from '../src/lang.js';

let app, db, own; const U = {}, G = {};
const sql = readFileSync(new URL('../migrations/123_no_doctor_sales.sql', import.meta.url), 'utf8');
const migrate = async () => { const c = await own.connect(); try { await c.query('BEGIN'); await c.query(sql); await c.query('COMMIT'); } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); } };
const rows = async (q, a) => (await own.query(q, a)).rows, one = async (q, a) => (await rows(q, a))[0];
const notes = (n) => rows(`SELECT kind, title, body, open FROM notifications WHERE user_id = $1 AND kind LIKE 'product_%'`, [U[n].id]);

before(async () => {
  ({ app, db } = await setup()); own = new pg.Pool({ connectionString: ENV.HK_MIGRATE_DATABASE_URL });
  let i = 0;
  for (const [n, role] of [['врач'], ['врачБезЗаказов'], ['врачСтарый'], ['удалён'], ['демо'], ['медцентр', 'clinic'], ['покупатель', 'patient'], ['много', 'patient'], ['чужой', 'patient']].map(([n, r]) => [n, r || 'doctor'])) {
    const c = new Client(app), phone = `+3749983000${++i}`; assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    U[n] = { c, id: (await one('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).id };
  }
  await own.query(`UPDATE users SET status = 'deleted' WHERE id = $1`, [U['удалён'].id]);
  await own.query(`UPDATE users SET demo = true, display_name = 'Anna · Демо' WHERE id = $1`, [U['демо'].id]);
  await own.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1, $2)', [U['медцентр'].id, U['врач'].id]);   // врач работает в медцентре
  const add = async (n, title, status = 'published') => (G[title] = (await one(`INSERT INTO products(seller_id, title, category, price, status, published_at) VALUES($1,$2,'Приборы',100,$3,now()) RETURNING id`, [U[n].id, title, status])).id);
  for (let k = 1; k <= 7; k++) await add('врач', 'Товар ' + k);
  await add('врач', 'На проверке', 'pending'); await add('врачБезЗаказов', 'Маска'); await add('врачСтарый', 'Бинт'); await add('удалён', 'Крем'); await add('демо', 'Щётка · Демо'); await add('медцентр', 'Тонометр');
  await own.query(`INSERT INTO product_photos(owner_id, product_id, mime, data, live) SELECT seller_id, id, 'image/png', '\\x01', true FROM products`);
  await own.query(`INSERT INTO product_photos(owner_id, mime, data) VALUES($1,'image/png','\\x01'),($2,'image/png','\\x01')`, [U['врач'].id, U['медцентр'].id]);
  const save = (n, t, cart) => own.query(`INSERT INTO market_saved(user_id, product_id, qty, price, currency, cart_at, fav, fav_at) VALUES($1,$2,$3,100,'RUB',now(),true,now())`, [U[n].id, G[t], cart ? 1 : 0]);
  await save('покупатель', 'Маска', true); await save('покупатель', 'Тонометр', true); await save('чужой', 'Тонометр', true); await save('чужой', 'На проверке', false);
  for (let k = 1; k <= 7; k++) await save('много', 'Товар ' + k, false);
  const order = (n, t, status) => own.query(`INSERT INTO orders(buyer_id, seller_id, items, total, ship, status) VALUES($1,$2,$3,100,'pickup',$4)`, [U['покупатель'].id, U[n].id, JSON.stringify([{ id: G[t], title: t, kind: 'product', price: 100, qty: 1 }]), status]);
  await order('врач', 'Товар 1', 'accepted'); await order('врач', 'Товар 2', 'done'); await order('врачСтарый', 'Бинт', 'cancelled'); await order('медцентр', 'Тонометр', 'new');
  for (const t of ['Товар 1', 'Тонометр']) await own.query(`INSERT INTO complaints(reporter_id, target_type, target_id, text) VALUES($1,'product',$2,'Плохо')`, [U['чужой'].id, G[t]]);
  U.orders = await rows('SELECT * FROM orders ORDER BY no');
  await migrate();
});
after(async () => { await own.end(); await app.close(); await db.end(); });

test('удалены только товары врачей, вместе с фото, корзинами и избранным; товар медцентра на месте', async () => {
  assert.deepEqual(await rows('SELECT title FROM products'), [{ title: 'Тонометр' }]);
  assert.deepEqual((await rows('SELECT owner_id FROM product_photos')).map((x) => x.owner_id), [U['медцентр'].id, U['медцентр'].id]);
  assert.deepEqual((await rows('SELECT DISTINCT product_id FROM market_saved')).map((x) => x.product_id), [G['Тонометр']]);
  assert.deepEqual((await rows('SELECT target_id, status FROM complaints ORDER BY status')).map((x) => [x.target_id, x.status]), [[G['Тонометр'], 'open'], [G['Товар 1'], 'resolved']]);
  const a = await one(`SELECT before, after FROM audit_log WHERE action = 'market.doctors_removed'`); assert.deepEqual(a, { before: { products: 12, sellers: 5 }, after: { products: 0 } });
});

test('заказы не изменились и видны обоим; врач завершает открытый', async () => {
  assert.deepEqual(await rows('SELECT * FROM orders ORDER BY no'), U.orders);
  const D = U['врач'].c, open = (await D.get('/api/app/sales')).json.orders.find((o) => o.status === 'accepted');
  assert.deepEqual([open.items[0].title, open.items[0].price], ['Товар 1', 100]);
  for (const status of ['ready', 'done']) assert.equal((await D.post(`/api/app/sales/${open.id}/status`, { status })).status, 200);
  assert.equal((await U['покупатель'].c.get('/api/app/orders')).json.orders.filter((o) => o.status === 'done').length, 2);
});

test('уведомления: врачу сколько удалено и про заказы, покупателю названия, остальным ничего; тексты переводятся', async () => {
  const [d] = await notes('врач'); assert.equal((await notes('врач')).length, 1);
  assert.equal(d.body, 'Теперь там продают только медцентры. Завершите оставшиеся заказы покупателей. Удалено товаров: 8.'); assert.equal(d.open, 'sales');
  assert.deepEqual((await notes('врачБезЗаказов')).map((x) => [x.body, x.open]), [['Теперь там продают только медцентры. Удалено товаров: 1.', null]]);
  assert.deepEqual((await notes('врачСтарый')).map((x) => [x.body, x.open]), [['Теперь там продают только медцентры. Удалено товаров: 1.', 'sales']]);
  const [b] = await notes('покупатель'); assert.equal(b.body, 'Теперь в HealMarket продают только медцентры. Убраны: «Маска».');
  const [m] = await notes('много'); assert.equal(m.body, 'Теперь в HealMarket продают только медцентры. Убраны: «Товар 1», «Товар 2», «Товар 3», «Товар 4», «Товар 5» и ещё 2.');
  for (const n of ['удалён', 'демо', 'медцентр', 'чужой']) assert.deepEqual(await notes(n), [], n);
  for (const n of [d, b, m]) for (const lang of ['en', 'hy']) { const t = localize(n, lang); assert.ok(!/[А-Яа-яЁё]/.test(t.title + t.body.replace(/«[^»]*»/g, '')), t.body); }
});

test('повторный запуск ничего не меняет', async () => {
  const n = await one('SELECT count(*)::int n FROM notifications'), a = await one('SELECT count(*)::int n FROM audit_log');
  await migrate();
  assert.deepEqual(await one('SELECT count(*)::int n FROM notifications'), n); assert.deepEqual(await one('SELECT count(*)::int n FROM audit_log'), a);
});
