// Валюта маркетплейса и зарплат: выбор в панели, перевод по курсу, отмена, прежние заказы и начисления не меняются.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV, Authenticator, cli, tokenFrom } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { convert, roundTo } from '../src/currency.js';

let app, db, owner, k1, admin, adminId;
const U = {}, S = '/api/panel/settings/currency';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const add = async (title, price, extra = {}) => (await db.query(`INSERT INTO products(seller_id, title, category, price, old_price, currency, draft, status, published_at) VALUES($1,$2,'Приборы',$3,$4,$5,$6,'published',now()) RETURNING id`,
  [U.D.id, title, price, extra.old || null, extra.cur || 'RUB', extra.draft ? JSON.stringify(extra.draft) : null])).rows[0].id;
const get = async (id) => { const r = (await db.query('SELECT price::float8, old_price::float8, currency, draft FROM products WHERE id = $1', [id])).rows[0]; return r; };
const preview = async (b) => (await owner.post(S + '/preview', b)).json;
const apply = async (b) => { await owner.stepup(k1); return owner.put(S, { ...b, check: b.check ?? (await preview(b)).check, reason: 'Переходим на доллары' }); };

before(async () => {
  ({ app, db } = await setup());
  for (const [k, phone, role] of [['P', '+37499810001'], ['D', '+37499810002', 'doctor']]) {
    const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    U[k] = { c, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id };
  }
  await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,'pro', now() - interval '1 minute')`, [U.D.id]);
  const token = tokenFrom(cli('owner-init', 'Gor')); k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k1); await owner.stepup(k1);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Admin', permissions: ['moderate'] }), k = new Authenticator();
  admin = new Client(app); await admin.enroll(tokenFrom(inv.json.inviteLink), k); await admin.login(k);
  adminId = (await db.query(`SELECT id FROM users WHERE role = 'admin'`)).rows[0].id;
});
after(async () => { await app.close(); await db.end(); });

test('новые товары в валюте платформы, центы только у доллара и евро', async () => {
  const D = U.D.c, item = async (over) => ({ title: 'Тонометр', category: 'Приборы', price: 14.99, photos: [(await D.upload('/api/app/market/photos', PNG)).json.id], ...over });
  assert.equal((await D.get('/api/app/market/my')).json.currency, 'USD');
  const r = await D.post('/api/app/market/products', await item({ currency: 'USD' })); assert.equal(r.status, 200);
  assert.deepEqual(await get(r.json.id), { price: 14.99, old_price: null, currency: 'USD', draft: null });
  assert.equal((await D.post('/api/app/market/products', await item({ currency: 'USD', price: 1.999 }))).json.error, 'bad_price');
  assert.equal((await D.post('/api/app/market/products', await item({ currency: 'RUB', price: 100 }))).json.error, 'currency_changed');
  // прежняя версия приложения валюту не присылает: у неё на экране рубли
  const old = await D.post('/api/app/market/products', await item({ price: 1500 })); assert.equal((await get(old.json.id)).currency, 'RUB');
  assert.equal((await D.post('/api/app/market/products', await item({ price: 15.5 }))).json.error, 'bad_price');
  await db.query('DELETE FROM products');
});

test('заказ: разные валюты оформляются отдельно, цена в другой валюте считается изменённой', async () => {
  const a = await add('Рублёвый', 1000), b = await add('Долларовый', 9.99, { cur: 'USD' }), P = U.P.c;
  const o = (items) => P.post('/api/app/orders', { items, ship: 'pickup' });
  assert.equal((await o([{ id: b, qty: 1, price: 9.99 }])).json.error, 'price_changed', 'покупатель видел 9,99 ₽');
  const r = (await o([{ id: a, qty: 1, price: 1000 }, { id: b, qty: 3, price: 9.99, currency: 'USD' }])).json.orders;
  assert.deepEqual(r.map((x) => [x.total, x.currency]).sort(), [[1000, 'RUB'], [29.97, 'USD']]);
  assert.deepEqual((await U.D.c.get('/api/app/sales')).json.orders.map((x) => [x.total, x.currency]).sort(), [[1000, 'RUB'], [29.97, 'USD']]);
  await db.query('DELETE FROM products');
});

test('перевод по курсу: предпросмотр, подтверждение, повтор, отмена', async () => {
  const a = await add('Ирригатор', 5000, { old: 6000 }), cheap = await add('Маска', 1), kept = await add('Уже в долларах', 20, { cur: 'USD' });
  const dr = await add('С изменениями', 7850, { draft: { title: 'С изменениями', price: 15700, old_price: null, currency: 'RUB' } });
  await U.P.c.post('/api/app/market/saved', { items: [{ id: a, qty: 2 }] });
  await db.query('UPDATE admin_profiles SET salary_minor = 7850000 WHERE user_id = $1', [adminId]);
  await db.query(`INSERT INTO staff_ledger(user_id, kind, amount_minor, note) VALUES($1,'bonus',100000,'Премия')`, [adminId]);
  const b = { to: 'USD', rates: { RUB: 78.5 }, salaries: true };
  assert.equal((await admin.get(S)).status, 403); assert.equal((await admin.post(S + '/preview', b)).status, 403);
  const p = await preview(b);
  assert.equal(p.count, 4); assert.deepEqual(p.items.find((x) => x.name === 'Ирригатор'), { kind: 'product', name: 'Ирригатор', before: '5 000 ₽', after: '63,69 $' });
  assert.equal(p.items.find((x) => x.kind === 'salary').after, '1 000 $');
  // без причины и по устаревшему списку не сохраняется
  await owner.stepup(k1);
  assert.equal((await owner.put(S, { ...b, check: p.check, reason: '' })).status, 400);
  await db.query('UPDATE products SET price = 5100 WHERE id = $1', [a]);
  assert.equal((await apply({ ...b, check: p.check })).json.error, 'preview_stale');
  await db.query('UPDATE products SET price = 5000 WHERE id = $1', [a]);
  assert.deepEqual((await apply(b)).json, { ok: true, currency: 'USD', items: 4 });
  assert.deepEqual(await get(a), { price: 63.69, old_price: 76.43, currency: 'USD', draft: null });
  assert.equal((await get(cheap)).price, 0.01); assert.equal((await get(kept)).price, 20);
  const d = await get(dr); assert.equal(d.price, 100); assert.equal(d.draft.price, 200); assert.equal(d.draft.currency, 'USD'); assert.equal(d.draft.title, 'С изменениями');
  // повторный запуск ничего не пересчитывает
  assert.equal((await preview(b)).count, 0); assert.equal((await apply(b)).json.error, 'nothing_to_change'); assert.equal((await get(a)).price, 63.69);
  // начисленное и оформленное осталось в рублях
  const me = (await admin.get('/api/panel/staff/me')).json;
  assert.deepEqual([me.salary_minor, me.salary_currency], [100000, 'USD']); assert.deepEqual(me.balance, [{ currency: 'RUB', amount: 100000 }]);
  assert.ok((await db.query(`SELECT 1 FROM orders WHERE currency = 'RUB' AND total = 1000`)).rowCount);
  // продавцу одно уведомление с ценами, у покупателя в корзине прежняя цена
  const n = (await U.D.c.get('/api/app/notifications')).json.items[0]; assert.equal(n.kind, 'product_currency'); assert.match(n.body, /«Ирригатор»: 5 000 ₽ → 63,69 \$/);
  assert.deepEqual((await U.P.c.get('/api/app/market/saved')).json.cart, [{ id: a, qty: 2, price: 5000, currency: 'RUB' }]);
  const log = (await db.query(`SELECT reason, after FROM audit_log WHERE action = 'settings.currency'`)).rows; assert.equal(log.length, 1); assert.equal(log[0].after.rates.RUB, 78.5);
  // отмена: исправленное продавцом не трогаем
  await db.query('UPDATE products SET price = 60 WHERE id = $1', [a]);
  const run = (await owner.get(S)).json.runs[0].id; await owner.stepup(k1);
  assert.deepEqual((await owner.post(S + '/revert', { id: run, reason: 'Ошибка в курсе' })).json, { ok: true, currency: 'USD', items: 3, skipped: 1 });
  assert.equal((await get(a)).price, 60); assert.deepEqual([(await get(cheap)).price, (await get(cheap)).currency], [1, 'RUB']); assert.equal((await get(dr)).draft.price, 15700);
  await owner.stepup(k1); assert.equal((await owner.post(S + '/revert', { id: run, reason: 'Ещё раз' })).json.error, 'not_last_run');
});

test('смена валюты без курса: прежние суммы остаются в прежней валюте', async () => {
  const id = await add('Без курса', 300);
  assert.equal((await apply({ to: 'AMD' })).json.items, 0);
  assert.equal((await get(id)).currency, 'RUB'); assert.equal((await U.D.c.get('/api/app/market/my')).json.currency, 'AMD');
  const e = (await owner.post(`/api/panel/staff/${adminId}/entry`, { kind: 'payout', amountMinor: 40000, currency: 'RUB', reason: 'Остаток в рублях' })); assert.equal(e.status, 200);
  await owner.post(`/api/panel/staff/${adminId}/entry`, { kind: 'bonus', amountMinor: 500000, reason: 'Премия' });
  assert.deepEqual((await admin.get('/api/panel/staff/me')).json.balance, [{ currency: 'AMD', amount: 500000 }, { currency: 'RUB', amount: 60000 }]);
  assert.equal((await owner.post(`/api/panel/staff/${adminId}/entry`, { kind: 'bonus', amountMinor: 550, reason: 'Доли драма' })).json.error, 'bad_amount');
  assert.equal((await preview({ to: 'AMD', rates: { RUB: 0.0000001 } })).error, 'bad_rate');
});

test('округление: ровно половина всегда идёт вверх', () => {
  for (const [cents, rate, cur, want] of [[8700, 40, 'USD', 2.18], [8900, 40, 'USD', 2.23], [17400, 80, 'USD', 2.18], [100, 78.5, 'USD', 0.01], [1500000, 78.5, 'USD', 191.08], [218, 0.0026, 'AMD', 838], [250, 1, 'RUB', 3], [249, 1, 'RUB', 2], [100, 0.0000002, 'AMD', 5000000]])
    assert.equal(convert(cents, rate, cur), want, `${cents} по ${rate}`);
  // Все цены от 1 до 2000 по ровным курсам, где половина цента встречается часто.
  for (const rate of [16, 40, 80, 125]) for (let p = 1; p <= 2000; p++) assert.equal(convert(p * 100, rate, 'USD'), Math.floor((p * 200 + rate) / (2 * rate)) / 100, `${p} по ${rate}`);
  for (const [n, cur, want] of [[2.175, 'USD', 2.18], [1.005, 'USD', 1.01], [8.29, 'EUR', 8.29], [99999999.99, 'USD', 99999999.99], [100000000, 'AMD', 100000000]]) assert.equal(roundTo(n, cur), want, `${n} ${cur}`);
});

test('87 ₽ по курсу 40: в списке «было и станет» и после перевода одна и та же цена 2,18 $', async () => {
  const id = await add('Половина цента', 87), b = { to: 'USD', rates: { RUB: 40 } };
  const p = await preview(b); assert.equal(p.items.find((i) => i.name === 'Половина цента').after, '2,18 $');
  await owner.stepup(k1); const r = await apply({ ...b, check: p.check }); assert.equal(r.status, 200, JSON.stringify(r.json));
  const now = (await db.query('SELECT price::float8, currency FROM products WHERE id = $1', [id])).rows[0]; assert.deepEqual(now, { price: 2.18, currency: 'USD' });
});
