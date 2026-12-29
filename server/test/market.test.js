// HealMarket: кто публикует, модерация новых товаров и изменений, видимость по тарифу, заказы и их статусы.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV, Authenticator, cli, tokenFrom } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { tx } from '../src/lib.js';
import { purgeUser } from '../src/purge.js';

let app, db;
const U = {}, S = {};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
before(async () => {
  ({ app, db } = await setup());
  const mk = async (name, phone, role) => {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]);
    U[name] = { c, id };
  };
  await mk('Пациент', '+37499800001');
  await mk('Клиника', '+37499800002', 'clinic');
  await mk('Медцентр', '+37499800003', 'clinic');
  await mk('ВрачFree', '+37499800004', 'doctor');
  await mk('КлиникаFree', '+37499800005', 'clinic');
  await mk('ВрачPro', '+37499800006', 'doctor');
  const token = tokenFrom(cli('owner-init', 'Gor'));
  const k1 = S.key = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(k1); await S.owner.stepup(k1);
  for (const [name, perms] of [['mod', ['moderate']], ['other', ['records']]]) {
    const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin ' + name, permissions: perms });
    const k = new Authenticator(); S[name] = new Client(app);
    await S[name].enroll(tokenFrom(inv.json.inviteLink), k); await S[name].login(k);
  }
  const plan = (id, p) => db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,$2, now() - interval '1 minute')`, [id, p]);
  await plan(U['Клиника'].id, 'light'); await plan(U['Медцентр'].id, 'pro'); await plan(U['ВрачPro'].id, 'pro');
});
after(async () => { await app.close(); await db.end(); });

const photo = async (c) => (await c.upload('/api/app/market/photos', PNG)).json.id;
const item = (photos, over = {}) => ({ title: 'Ирригатор для зубов', category: 'Приборы', price: 15000, oldPrice: 18000, descr: 'Хороший прибор', specs: [['Режимы', '3']], photos, ...over });

test('публикует только медцентр с возможностью тарифа; лимит товаров по тарифу', async () => {
  const P = U['Пациент'].c, F = U['КлиникаFree'].c, D = U['Клиника'].c;
  assert.equal((await P.upload('/api/app/market/photos', PNG)).json.error, 'not_pro');
  assert.equal((await F.upload('/api/app/market/photos', PNG)).json.error, 'not_in_plan', 'на бесплатном тарифе публикации нет');
  const my = (await D.get('/api/app/market/my')).json;
  assert.equal(my.can, true); assert.equal(my.limit, 10); assert.equal(my.used, 0); assert.ok(my.rules.length > 3);
  assert.equal((await D.upload('/api/app/market/photos', Buffer.from('GIF89a-not-allowed'))).status, 400);
  // контакты, неверная старая цена, чужое фото — не принимаются
  const ph = await photo(D);
  assert.equal((await D.post('/api/app/market/products', item([ph], { descr: 'Пишите в telegram' }))).json.error, 'contacts_not_allowed');
  assert.equal((await D.post('/api/app/market/products', item([ph], { descr: 'Звоните +374 99 123456' }))).json.error, 'contacts_not_allowed');
  assert.equal((await D.post('/api/app/market/products', item([ph], { oldPrice: 100 }))).json.error, 'bad_old_price');
  const alien = await photo(U['Медцентр'].c);
  assert.equal((await D.post('/api/app/market/products', item([alien]))).json.error, 'bad_photos');
  assert.equal((await D.post('/api/app/market/products', item([]))).status, 400, 'без фото нельзя');
  const r = await D.post('/api/app/market/products', item([ph]));
  assert.equal(r.status, 200); assert.equal(r.json.status, 'pending');
  U.p1 = r.json.id;
  assert.deepEqual((await new Client(app).get('/api/public/market')).json.products, [], 'на проверке — в витрине не видно');
  // лимит: Light — 10 товаров
  await db.query(`INSERT INTO account_feature_overrides(user_id, feature_key, value) VALUES($1,'marketplace.items','1')`, [U['Клиника'].id]);
  assert.equal((await D.post('/api/app/market/products', item([await photo(D)]))).json.error, 'items_limit');
  await db.query(`DELETE FROM account_feature_overrides WHERE user_id = $1`, [U['Клиника'].id]);
});

test('врач не продаёт ни на какой подписке: ни добавить, ни изменить, ни вернуть; в подписке товаров нет, прежний заказ он завершает', async () => {
  const { c: V, id } = U['ВрачPro'], C = U['Медцентр'].c, P = U['Пациент'];
  assert.equal((await V.upload('/api/app/market/photos', PNG)).json.error, 'not_pro');
  assert.equal((await V.post('/api/app/market/products', item(['00000000-0000-4000-8000-000000000000']))).json.error, 'not_pro');
  const my = (await V.get('/api/app/market/my')).json; assert.equal(my.can, false); assert.equal(my.reason, 'not_pro');
  // товар, который остался у врача мимо миграции: не виден, не продаётся, не возвращается
  const p = (await db.query(`INSERT INTO products(seller_id, title, category, price, status, published_at, hidden) VALUES($1,'Маска','Приборы',10,'published',now(),true) RETURNING id`, [id])).rows[0].id;
  assert.equal((await V.post(`/api/app/market/products/${p}/hide`, { hidden: false })).json.error, 'not_pro');
  assert.equal((await V.put(`/api/app/market/products/${p}`, item(['00000000-0000-4000-8000-000000000000']))).json.error, 'not_pro');
  await db.query('UPDATE products SET hidden = false WHERE id = $1', [p]);
  assert.deepEqual((await new Client(app).get('/api/public/market')).json.products, []);
  assert.equal((await P.c.post('/api/app/orders', { items: [{ id: p, qty: 1 }], ship: 'pickup' })).json.error, 'product_unavailable');
  assert.equal((await S.mod.get('/api/panel/market?status=published')).json.items[0].sellerCan, false);
  await db.query('DELETE FROM products WHERE id = $1', [p]);
  const feats = async (c) => Object.keys((await c.get('/api/app/subscription')).json.plans.find((x) => x.id === 'pro').features);
  assert.ok(!(await feats(V)).some((k) => k.startsWith('marketplace.'))); assert.ok((await feats(C)).includes('marketplace.items'));
  const o = (await db.query(`INSERT INTO orders(buyer_id, seller_id, items, total, ship) VALUES($1,$2,'[{"id":"x","title":"Маска","price":10,"qty":1}]',10,'pickup') RETURNING id`, [P.id, id])).rows[0].id;
  for (const status of ['accepted', 'ready', 'done']) assert.equal((await V.post(`/api/app/sales/${o}/status`, { status })).status, 200);
  assert.equal((await V.get('/api/app/sales')).json.orders[0].items[0].title, 'Маска');
  await db.query('DELETE FROM orders WHERE id = $1', [o]); await db.query('DELETE FROM notifications WHERE user_id = $1', [P.id]);
});

test('модерация: только право «moderate»; одобрение публикует, отказ — с причиной и уведомлением', async () => {
  const D = U['Клиника'].c, M = S.mod;
  assert.equal((await S.other.get('/api/panel/market')).status, 403, 'без права moderate — нельзя');
  const q = (await M.get('/api/panel/market')).json.items;
  assert.equal(q.length, 1); assert.equal(q[0].title, 'Ирригатор для зубов'); assert.equal(q[0].photos.length, 1);
  assert.equal((await M.get(`/api/panel/market/photo/${q[0].photos[0]}`)).status, 200);
  const inbox = (await M.get('/api/panel/inbox')).json.items;
  assert.ok(inbox.some((x) => x.sub === 'market' && x.n === 1));
  assert.equal((await M.post(`/api/panel/market/${U.p1}/reject`, {})).status, 400, 'отказ без причины нельзя');
  assert.equal((await M.post(`/api/panel/market/${U.p1}/reject`, { reason: 'Нет фото товара' })).status, 200);
  const my = (await D.get('/api/app/market/my')).json.products[0];
  assert.equal(my.status, 'rejected'); assert.equal(my.note, 'Нет фото товара');
  const n = (await D.get('/api/app/notifications')).json.items[0];
  assert.equal(n.kind, 'product_rejected'); assert.equal(n.open, 'myproducts');
  // исправил — снова на проверку, одобрили — в витрине
  const ph = await photo(D);
  assert.equal((await D.put(`/api/app/market/products/${U.p1}`, item([ph]))).json.status, 'pending');
  assert.equal((await M.post(`/api/panel/market/${U.p1}/approve`)).status, 200);
  const pub = (await new Client(app).get('/api/public/market')).json.products;
  assert.equal(pub.length, 1); assert.equal(pub[0].seller.uid, U['Клиника'].id); assert.equal(pub[0].promo, false, 'Light — не в бегущей строке');
  assert.equal((await app.inject({ method: 'GET', url: `/api/public/market/photo/${pub[0].photos[0]}` })).statusCode, 200);
  const audit = (await db.query(`SELECT action FROM audit_log WHERE action LIKE 'market.%' ORDER BY id`)).rows.map((r) => r.action);
  assert.deepEqual(audit, ['market.reject', 'market.approve']);
});

test('изменения опубликованного товара: в витрине прежняя версия, пока модератор не одобрит', async () => {
  const D = U['Клиника'].c, M = S.mod, G = new Client(app);
  const ph2 = await photo(D);
  const old = (await G.get('/api/public/market')).json.products[0];
  const r = await D.put(`/api/app/market/products/${U.p1}`, item([old.photos[0], ph2], { title: 'Ирригатор Pro', price: 14000 }));
  assert.equal(r.json.draft, true);
  let pub = (await G.get('/api/public/market')).json.products[0];
  assert.equal(pub.title, 'Ирригатор для зубов'); assert.equal(pub.price, 15000); assert.equal(pub.photos.length, 1);
  assert.equal((await app.inject({ method: 'GET', url: `/api/public/market/photo/${ph2}` })).statusCode, 404, 'новое фото до проверки не видно');
  const my = (await D.get('/api/app/market/my')).json.products[0];
  assert.equal(my.draft.title, 'Ирригатор Pro');
  // отказ изменений — остаётся прежняя версия
  await M.post(`/api/panel/market/${U.p1}/reject`, { reason: 'Цена без обоснования' });
  pub = (await G.get('/api/public/market')).json.products[0];
  assert.equal(pub.title, 'Ирригатор для зубов');
  assert.equal((await D.get('/api/app/market/my')).json.products[0].draft, null);
  // снова изменения — одобрение применяет
  const ph3 = await photo(D);
  await D.put(`/api/app/market/products/${U.p1}`, item([ph3, old.photos[0]], { title: 'Ирригатор Pro', price: 14000 }));
  assert.equal((await M.post(`/api/panel/market/${U.p1}/approve`)).status, 200);
  pub = (await G.get('/api/public/market')).json.products[0];
  assert.equal(pub.title, 'Ирригатор Pro'); assert.equal(pub.price, 14000); assert.deepEqual(pub.photos, [ph3, old.photos[0]]);
});

test('видимость следует за правами продавца: тариф, блокировка аккаунта, снятие с продажи, блокировка модератором', async () => {
  const D = U['Клиника'].c, M = S.mod, G = new Client(app);
  const count = async () => (await G.get('/api/public/market')).json.products.length;
  assert.equal(await count(), 1);
  await D.post(`/api/app/market/products/${U.p1}/hide`, { hidden: true });
  assert.equal(await count(), 0, 'снят продавцом');
  await D.post(`/api/app/market/products/${U.p1}/hide`, { hidden: false });
  await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,'free', now())`, [U['Клиника'].id]);
  assert.equal(await count(), 0, 'тариф без публикации — товары скрыты, но не удалены');
  assert.equal((await D.get('/api/app/market/my')).json.products.length, 1);
  await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,'light', now())`, [U['Клиника'].id]);
  assert.equal(await count(), 1, 'вернул тариф — товар снова виден');
  await db.query(`UPDATE platform_settings SET value = '["marketplace.publish"]' WHERE key = 'disabled_features'`);
  assert.equal(await count(), 0, 'возможность выключена на платформе');
  await db.query(`UPDATE platform_settings SET value = '[]' WHERE key = 'disabled_features'`);
  // Настройки может не быть вовсе (старая или восстановленная база): лента капсул не падает с 500.
  await db.query(`DELETE FROM platform_settings WHERE key = 'disabled_features'`);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/capsules' })).statusCode, 200);
  await db.query(`INSERT INTO platform_settings(key, value) VALUES('disabled_features', '[]')`);
  await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [U['Клиника'].id]);
  assert.equal(await count(), 0, 'аккаунт заблокирован');
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [U['Клиника'].id]);
  // жалоба → блокировка модератором с причиной → продавец исправляет → снова проверка
  assert.equal((await U['Пациент'].c.post('/api/app/complaints', { targetType: 'product', targetId: U.p1, text: 'Подделка' })).status, 200);
  assert.equal((await M.get('/api/panel/market?status=published')).json.items[0].complaints, 1);
  assert.equal((await M.post(`/api/panel/market/${U.p1}/block`, { reason: 'Жалоба: подделка' })).status, 200);
  assert.equal(await count(), 0);
  assert.equal((await D.get('/api/app/notifications')).json.items[0].kind, 'product_blocked');
  assert.equal((await M.post(`/api/panel/market/${U.p1}/unblock`, { reason: 'Проверили документы' })).status, 200);
  assert.equal(await count(), 1);
});

test('лимит после смены тарифа: видны только первые товары в пределах лимита', async () => {
  const C = U['Медцентр'].c, M = S.mod, G = new Client(app);
  const ids = [];
  for (const t of ['Чекап «Сердце»', 'Витамин D', 'Зубная паста']) {
    const kind = t.startsWith('Чекап') ? 'checkup' : 'product';
    ids.push((await C.post('/api/app/market/products', item([await photo(C)], { title: t, kind, category: 'Витамины', oldPrice: null }))).json.id);
  }
  for (const id of ids) await M.post(`/api/panel/market/${id}/approve`);
  const mine = () => G.get('/api/public/market').then((r) => r.json.products.filter((p) => p.seller.uid === U['Медцентр'].id));
  const all = await mine();
  assert.equal(all.length, 3); assert.ok(all.every((p) => p.promo), 'Pro — в бегущей строке');
  const ch = all.find((p) => p.kind === 'checkup');
  assert.equal(ch.category, 'Чекапы'); assert.equal(ch.delivery, false); assert.equal(ch.pickup, true);
  await db.query(`INSERT INTO account_feature_overrides(user_id, feature_key, value) VALUES($1,'marketplace.items','2')`, [U['Медцентр'].id]);
  assert.equal((await mine()).length, 2);
  const my = (await C.get('/api/app/market/my')).json.products;
  assert.equal(my.filter((p) => p.overLimit).length, 1, 'продавец видит, какой товар сверх лимита');
  await db.query(`DELETE FROM account_feature_overrides WHERE user_id = $1`, [U['Медцентр'].id]);
  U.clinicItems = ids;
});

test('заказ: по продавцам, снимок цены, способ получения, статусы и уведомления', async () => {
  const P = U['Пациент'].c, D = U['Клиника'].c, C = U['Медцентр'].c;
  const [checkup, vit] = U.clinicItems;
  assert.equal((await new Client(app).post('/api/app/orders', { items: [{ id: U.p1, qty: 1 }], ship: 'pickup' })).status, 401, 'без входа заказать нельзя');
  assert.equal((await P.post('/api/app/orders', { items: [{ id: U.p1, qty: 1 }], ship: 'delivery' })).json.error, 'addr_required');
  assert.equal((await P.post('/api/app/orders', { items: [{ id: checkup, qty: 1 }], ship: 'delivery', addr: 'Ереван, Абовяна 10' })).json.error, 'no_delivery', 'чекап не доставляется');
  assert.equal((await D.post('/api/app/orders', { items: [{ id: U.p1, qty: 1 }], ship: 'pickup' })).json.error, 'own_product');
  const r = await P.post('/api/app/orders', { items: [{ id: U.p1, qty: 2 }, { id: vit, qty: 1 }], ship: 'pickup', comment: 'Заберу вечером' });
  assert.equal(r.status, 200); assert.equal(r.json.orders.length, 2, 'два продавца — два заказа');
  const mineD = r.json.orders.find((o) => o.total === 28000);
  assert.ok(mineD);
  // цена изменилась позже — в заказе снимок
  await db.query('UPDATE products SET price = 99999, old_price = NULL WHERE id = $1', [U.p1]);
  const sales = (await D.get('/api/app/sales')).json.orders;
  assert.equal(sales.length, 1); assert.equal(sales[0].items[0].price, 14000); assert.equal(sales[0].comment, 'Заберу вечером');
  assert.equal(sales[0].peer.uid, U['Пациент'].id);
  assert.equal((await D.get('/api/app/notifications')).json.items[0].kind, 'order_new');
  // переходы статусов
  const id = sales[0].id;
  assert.equal((await D.post(`/api/app/sales/${id}/status`, { status: 'sent' })).json.error, 'bad_transition');
  assert.equal((await D.post(`/api/app/sales/${id}/status`, { status: 'accepted' })).status, 200);
  assert.equal((await P.post(`/api/app/orders/${id}/cancel`)).json.error, 'cannot_cancel', 'принятый заказ покупатель не отменяет');
  assert.equal((await D.post(`/api/app/sales/${id}/status`, { status: 'sent' })).json.error, 'bad_transition', 'самовывоз не «отправляют»');
  assert.equal((await D.post(`/api/app/sales/${id}/status`, { status: 'ready' })).status, 200);
  assert.equal((await D.post(`/api/app/sales/${id}/status`, { status: 'done' })).status, 200);
  const mine = (await P.get('/api/app/orders')).json.orders;
  assert.equal(mine.find((o) => o.id === id).status, 'done');
  assert.equal((await P.get('/api/app/notifications')).json.items[0].title, `Заказ HK-${mine.find((o) => o.id === id).no} выполнен`);
  // второй заказ: покупатель отменяет, пока не принят; продавец — только с причиной
  const other = mine.find((o) => o.id !== id);
  assert.equal((await C.post(`/api/app/sales/${other.id}/status`, { status: 'cancelled' })).status, 400, 'отмена продавцом — с причиной');
  assert.equal((await P.post(`/api/app/orders/${other.id}/cancel`)).status, 200);
  assert.equal((await C.get('/api/app/notifications')).json.items[0].kind, 'order_cancelled');
  // товар удалён — заказ остаётся
  assert.equal((await D.post(`/api/app/market/products/${U.p1}/delete`)).status, 200);
  assert.equal((await D.get('/api/app/sales')).json.orders[0].items[0].title, 'Ирригатор Pro');
  assert.equal((await P.post('/api/app/orders', { items: [{ id: U.p1, qty: 1 }], ship: 'pickup' })).json.error, 'product_unavailable');
});

test('корзина и избранное: в аккаунте, одинаковы на всех устройствах, чужие не видны', async () => {
  const P = U['Пациент'].c, F = U['ВрачFree'].c, url = '/api/app/market/saved';
  const mk = async (title, price) => (await db.query(`INSERT INTO products(seller_id, title, category, price, status, published_at) VALUES($1,$2,'Приборы',$3,'published',now()) RETURNING id`, [U['Клиника'].id, title, price])).rows[0].id;
  const a = await mk('Товар А', 100), b = await mk('Товар Б', 200), c = await mk('Товар В', 300), ghost = '00000000-0000-4000-8000-000000000000';
  assert.equal((await new Client(app).get(url)).status, 401); assert.equal((await new Client(app).post(url, { items: [] })).status, 401);
  await P.post(url, { items: [{ id: a, qty: 2 }, { id: b, fav: true }] });
  // второе устройство меняет своё и не затирает чужое изменение
  let r = (await P.post(url, { items: [{ id: b, qty: 1 }, { id: ghost, qty: 3 }] })).json;
  assert.deepEqual(r, { cart: [{ id: a, qty: 2, price: 100, currency: 'RUB' }, { id: b, qty: 1, price: 200, currency: 'RUB' }], fav: [b] }, 'несуществующий товар пропущен');
  assert.deepEqual((await P.get(url)).json, r);
  assert.deepEqual((await F.get(url)).json, { cart: [], fav: [] }, 'у другого аккаунта своя корзина');
  // старый список с устройства: объединение, ничего не теряется
  r = (await P.post(url, { merge: true, items: [{ id: a, qty: 1 }, { id: b, qty: 4 }, { id: c, fav: true }, { id: b, fav: false, qty: 4 }] })).json;
  assert.deepEqual(r.cart.map((x) => [x.id, x.qty]), [[a, 2], [b, 4]]); assert.deepEqual(r.fav, [b, c]);
  // убрать; пустая строка не остаётся
  r = (await P.post(url, { items: [{ id: c, fav: false }, { id: b, fav: false }] })).json;
  assert.deepEqual(r.fav, []); assert.equal((await db.query('SELECT 1 FROM market_saved WHERE product_id = $1', [c])).rowCount, 0);
  for (const bad of [{ id: a, qty: 10 }, { id: a, qty: -1 }, { id: 'x', qty: 1 }]) assert.equal((await P.post(url, { items: [bad] })).status, 400);
  // снятый с продажи товар остаётся в списке и возвращается вместе с продавцом
  await db.query('UPDATE products SET hidden = true WHERE id = $1', [b]);
  assert.equal((await P.get(url)).json.cart.length, 2);
  // цена изменилась: заказ по старой цене не оформится, корзина цела
  await db.query('UPDATE products SET price = 150 WHERE id = $1', [a]);
  const o = (price) => P.post('/api/app/orders', { items: [{ id: a, qty: 2, price }], ship: 'pickup' });
  assert.equal((await o(100)).json.error, 'price_changed');
  assert.equal((await P.get(url)).json.cart.find((x) => x.id === a).price, 100, 'прежняя цена видна в корзине');
  // заказанное уходит из корзины, остальное остаётся
  assert.equal((await o(150)).json.orders[0].total, 300);
  assert.deepEqual((await P.get(url)).json.cart.map((x) => x.id), [b]);
  // товар удалён продавцом совсем
  await db.query('DELETE FROM products WHERE id = $1', [b]);
  assert.deepEqual((await P.get(url)).json, { cart: [], fav: [] });
});

test('цена в корзине: та, что видел покупатель; сумму заказа считает сервер', async () => {
  const { c } = U['Пациент'], url = '/api/app/market/saved';
  const id = (await db.query(`INSERT INTO products(seller_id, title, category, price, status, published_at) VALUES($1,'Весы','Приборы',16000,'published',now()) RETURNING id`, [U['Клиника'].id])).rows[0].id;
  // витрина на телефоне открыта с прежней ценой 15 000
  assert.equal((await c.post(url, { items: [{ id, qty: 1, price: 15000 }] })).json.cart[0].price, 15000);
  assert.equal((await c.post('/api/app/orders', { items: [{ id, qty: 1, price: 15000 }], ship: 'pickup' })).json.error, 'price_changed');
  assert.equal((await c.get(url)).json.cart[0].price, 15000, 'после отказа прежняя цена видна');
  assert.equal((await c.post(url, { items: [{ id, qty: 1, price: 1 }] })).json.cart[0].price, 1);
  assert.equal((await c.post('/api/app/orders', { items: [{ id, qty: 1, price: 16000 }], ship: 'pickup' })).json.orders[0].total, 16000);
  assert.equal((await c.post(url, { items: [{ id, qty: 1, price: 0 }] })).status, 400);
});

test('выход: закрывает только свой сеанс, изменения корзины и отвязка уведомлений приходят с ним', async () => {
  const P = U['Пациент'], id = (await db.query('SELECT id FROM products WHERE title = $1', ['Весы'])).rows[0].id, url = '/api/app/market/saved';
  const login = async () => { const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone: '+37499800001', code: '123456' })).status, 200); return c; };
  const one = await login(), two = await login(), oldJar = { ...one.jar };
  await db.query(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth) VALUES($1,'https://push.example/1','a','b'),($1,'https://push.example/2','a','b')`, [P.id]);
  const r = await one.post('/api/app/auth/logout', { push: 'https://push.example/1', saved: [{ merge: true, items: [{ id, fav: true }] }, { items: [{ id, qty: 3 }] }] });
  assert.deepEqual(r.json, { ok: true, saved: true });
  assert.equal(r.headers['set-cookie'], undefined, 'опоздавший ответ не стирает куку нового входа');
  const old = new Client(app); old.jar = oldJar; assert.equal((await old.get('/api/app/me')).status, 401);
  assert.equal((await two.get('/api/app/me')).status, 200, 'другой сеанс работает');
  const s = (await two.get(url)).json; assert.equal(s.cart.find((x) => x.id === id).qty, 3); assert.deepEqual(s.fav, [id]);
  assert.deepEqual((await db.query('SELECT endpoint FROM push_subscriptions WHERE user_id = $1', [P.id])).rows.map((x) => x.endpoint), ['https://push.example/2']);
  // неверные изменения выходу не мешают, прежние версии приложения выходят без тела
  assert.deepEqual((await two.post('/api/app/auth/logout', { saved: 'x'.repeat(5) })).json, { ok: true, saved: false }); assert.equal((await two.get('/api/app/me')).status, 401);
  const three = await login(); assert.equal((await three.req('POST', '/api/app/auth/logout')).status, 200); assert.equal((await three.get('/api/app/me')).status, 401);
});

test('корзина и избранное: не больше 500 товаров, стираются вместе с аккаунтом', async () => {
  const { c, id } = U['ВрачFree'], url = '/api/app/market/saved';
  const ids = (await db.query(`INSERT INTO products(seller_id, title, category, price) SELECT $1, 'Товар ' || n, 'Приборы', 10 FROM generate_series(1,520) n RETURNING id`, [U['Клиника'].id])).rows.map((r) => r.id);
  let r; for (let i = 0; i < 520; i += 200) r = await c.post(url, { items: ids.slice(i, i + 200).map((x) => ({ id: x, fav: true })) });
  assert.equal(r.json.fav.length, 500); assert.equal(r.json.fav.at(-1), ids.at(-1), 'остаются последние');
  await tx(db, (q) => purgeUser(q, id));
  assert.equal((await db.query('SELECT 1 FROM market_saved WHERE user_id = $1', [id])).rowCount, 0);
});

test('удалить товар навсегда могут супер админ и главный админ, обычный админ нет: с причиной и подтверждением, заказы остаются, продавец узнаёт', async () => {
  const { c: C, id: seller } = U['Медцентр'], P = U['Пациент'], O = S.owner;
  const id = (await db.query(`INSERT INTO products(seller_id, title, category, price, status, published_at) VALUES($1,'Лишний товар','Приборы',10,'published',now()) RETURNING id`, [seller])).rows[0].id, url = `/api/panel/market/${id}/delete`;
  await db.query(`INSERT INTO product_photos(owner_id, product_id, mime, data, live) VALUES($1,$2,'image/png','x',true)`, [seller, id]);
  await P.c.post('/api/app/market/saved', { items: [{ id, qty: 1 }] });
  await db.query(`INSERT INTO orders(buyer_id, seller_id, items, total, ship) VALUES($1,$2,$3,10,'pickup')`, [P.id, seller, JSON.stringify([{ id, title: 'Лишний товар', price: 10, qty: 1 }])]);
  await db.query(`INSERT INTO complaints(reporter_id, target_type, target_id, text) VALUES($1,'product',$2,'Плохо')`, [P.id, id]);
  const body = { reason: 'Запрещённый товар', confirm: true };
  assert.equal((await S.mod.post(url, body)).json.error, 'staff_only');
  await db.query(`UPDATE sessions SET stepup_until = NULL WHERE user_id = (SELECT id FROM users WHERE role = 'superadmin')`);
  assert.equal((await O.post(url, body)).json.error, 'stepup_required'); await O.stepup(S.key);
  assert.equal((await O.post(url, { confirm: true })).json.error, 'reason_required'); assert.equal((await O.post(url, { reason: 'Причина' })).json.error, 'confirm_required');
  assert.equal((await O.post(url, body)).status, 200); assert.equal((await O.post(url, body)).status, 404);
  for (const [t, k] of [['products', 'id'], ['product_photos', 'product_id'], ['market_saved', 'product_id']]) assert.equal((await db.query(`SELECT 1 FROM ${t} WHERE ${k} = $1`, [id])).rowCount, 0, t);
  assert.ok((await C.get('/api/app/sales')).json.orders.some((o) => o.items[0].title === 'Лишний товар'));
  const n = (await C.get('/api/app/notifications?lang=en')).json.items[0]; assert.deepEqual([n.kind, n.title, n.body], ['product_deleted', 'Product deleted by HealKap', '“Лишний товар”. Reason: Запрещённый товар']);
  assert.equal((await db.query('SELECT status FROM complaints WHERE target_id = $1', [id])).rows[0].status, 'resolved');
  const a = (await db.query(`SELECT before, reason FROM audit_log WHERE action = 'market.delete'`)).rows; assert.equal(a.length, 1); assert.equal(a[0].before.title, 'Лишний товар'); assert.equal(a[0].before.seller, seller);
  const inv = await O.post('/api/panel/admins/invite', { name: 'Главный', head: true }), hk = new Authenticator(), H = new Client(app);
  await H.enroll(tokenFrom(inv.json.inviteLink), hk); await H.login(hk);
  const id2 = (await db.query(`INSERT INTO products(seller_id, title, category, price, status) VALUES($1,'Второй','Приборы',10,'blocked') RETURNING id`, [seller])).rows[0].id, url2 = `/api/panel/market/${id2}/delete`;
  assert.equal((await H.get('/api/panel/market?status=blocked')).status, 200, 'главный админ видит товары');
  await db.query(`UPDATE sessions SET stepup_until = NULL WHERE user_id = (SELECT id FROM users WHERE display_name = 'Главный')`);
  assert.equal((await H.post(url2, body)).json.error, 'stepup_required'); await H.stepup(hk);
  assert.equal((await H.post(url2, body)).status, 200);
  assert.equal((await db.query('SELECT 1 FROM products WHERE id = $1', [id2])).rowCount, 0);
});
