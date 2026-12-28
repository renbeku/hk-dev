// Демо данные: состав, метка, запреты записи, переписки, отзывов и покупки, список и удаление только демо.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { createDemo, countDemo, deleteDemo, listDemo } from '../src/demo.js';
import { DEMO, drName, firstName } from '../src/names.js';
import { build, CLINICS, COVERS, PEOPLE, PRODUCTS } from '../demo/data.mjs';
import * as TEXTS from '../demo/texts.mjs';

let app, db, before0;
const U = {}, actor = { role: 'superadmin', id: null };
const one = async (sql, a) => (await db.query(sql, a)).rows[0];
/** Число строк во всех таблицах: после удаления демо всё должно вернуться как было. */
const sizes = async () => {
  const o = {};
  const names = (await db.query(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => r.t).filter((t) => !['audit_log', 'sessions', 'schema_migrations'].includes(t));
  for (const t of names) o[t] = (await one(`SELECT count(*)::int n FROM "${t}"`)).n;
  return o;
};
before(async () => {
  ({ app, db } = await setup());
  for (const [name, phone, role] of [['Пациент', '+37499820001'], ['Врач', '+37499820002', 'doctor']]) {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    U[name] = { c, id: (await one('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).id };
  }
  // Настоящий человек уже занял ник, который хотел бы демо врач: он остаётся у человека.
  await db.query('UPDATE users SET login = $2 WHERE id = $1', [U['Пациент'].id, PEOPLE[0].login]);
  before0 = await sizes();
});
after(async () => { await app.close(); });

test('набор всегда одинаковый, у каждой картинки есть файл, в текстах нет тире и дефисов', () => {
  const now = new Date(), a = build({ now }), b = build({ now });
  assert.deepEqual(a, b);
  for (const pic of [...PEOPLE, ...PRODUCTS].map((x) => x.pic).concat(CLINICS.flatMap((c) => [c.pic, ...[0, 1, 2].map((k) => `${c.login}_${k}`)]), COVERS.map((c) => c.key))) if (pic) assert.ok(existsSync(new URL(`../demo/media/${pic}.webp`, import.meta.url)), pic);
  const walk = (v) => typeof v === 'string' ? [v] : v && typeof v === 'object' ? [...Object.keys(v), ...Object.values(v)].flatMap(walk) : [];
  for (const s of walk({ ...TEXTS }).concat(walk(CLINICS), a.products.map((p) => p.title), a.profiles.flatMap((p) => walk([p.bio, p.hours, p.address, p.education, p.services])))) if (/[А-Яа-я]/.test(s)) assert.doesNotMatch(s, /[-–—]/, s);
  assert.ok(a.users.every((u) => u.display_name.endsWith(DEMO)) && a.products.every((p) => p.title.endsWith(DEMO) && p.title.length <= 120));
  assert.ok([...a.likes, ...a.views, ...a.comments, ...a.reviews].every((x) => Date.parse(x.created_at) <= now.getTime()));
});

test('метка остаётся в коротких именах', async () => {
  assert.equal(drName('Arevashenyan Anna · Демо'), 'Dr Anna Arevashenyan · Демо');
  assert.equal(firstName('Arevashenyan Anna · Демо'), 'Anna · Демо');
  assert.deepEqual(await one(`SELECT hk_dr_name('Arevashenyan Anna · Демо') AS d, hk_first_name('Arevashenyan Anna · Демо') AS f, hk_dr_name('Arevashenyan Anna') AS r`), { d: 'Dr Anna Arevashenyan · Демо', f: 'Anna · Демо', r: 'Dr Anna Arevashenyan' });
});

test('создаётся один раз, числа как заказаны, ник человека не занят', async () => {
  const n = await createDemo(db, { actor });
  assert.deepEqual([n.clinics, n.doctors, n.patients, n.products], [16, 160, 600, 290]);
  assert.ok(n.posts > 250 && n.likes > 10000 && n.views > n.likes && n.comments > 500 && n.reviews > 1000);
  assert.equal(await createDemo(db, { actor }), null);
  assert.equal((await one('SELECT login FROM users WHERE id = $1', [U['Пациент'].id])).login, PEOPLE[0].login);
  assert.equal((await one(`SELECT count(*)::int n FROM users WHERE demo AND (pw_hash IS NOT NULL OR email_hash IS NOT NULL OR phone_hash IS NOT NULL)`)).n, 0);
  await assert.rejects(db.query(`UPDATE users SET display_name = 'Без метки' WHERE demo`), /users_demo_mark/);
});

test('демо видны с меткой: справочник, лента, товары, публичная страница', async () => {
  const c = U['Пациент'].c, dir = (await c.get('/api/app/directory')).json, list = Array.isArray(dir) ? dir : dir.items;
  const demo = list.filter((x) => x.demo);
  assert.equal(demo.length, 176); assert.ok(demo.every((x) => x.name.endsWith(DEMO)));
  const feed = (await c.get('/api/app/hk/feed')).json, posts = feed.posts || feed.items || feed;
  assert.ok(posts.length && posts.every((p) => JSON.stringify(p).includes('· Демо')));
  const items = (await c.get('/api/public/market')).json, goods = Array.isArray(items) ? items : items.items || items.products;
  assert.equal(goods.length, 290); assert.ok(goods.every((p) => p.demo && !p.inStock && !p.promo && p.title.endsWith(DEMO)));
  const page = await c.get('/api/public/profile/' + demo[0].nick);
  assert.equal(page.json.demo, true); assert.equal(page.headers['x-robots-tag'], 'noindex');
});

test('записаться, написать, оставить отзыв, позвать на работу и купить нельзя', async () => {
  const c = U['Пациент'].c, d = await one(`SELECT id FROM users WHERE demo AND role = 'doctor' LIMIT 1`), p = await one('SELECT p.id, p.seller_id FROM products p LIMIT 1');
  const slots = (await c.get(`/api/app/doctors/${d.id}/slots`)).json;
  assert.equal(slots.booking, false); assert.equal(slots.reason, 'demo_account');
  const at = new Date(Date.now() + 5 * 86400000).toISOString();
  assert.equal((await c.post('/api/app/appointments', { doctorId: d.id, at })).json.error, 'demo_account');
  assert.equal((await c.post('/api/app/chats', { to: d.id })).json.error, 'demo_account');
  assert.equal((await c.post('/api/app/reviews', { profileId: d.id, visitDate: '2026-12-01', rating: 5, body: 'Очень хороший приём' })).json.error, 'demo_account');
  const buy = await c.post('/api/app/orders', { items: [{ id: p.id, qty: 1 }], ship: 'pickup' });
  assert.equal(buy.json.error, 'demo_product', JSON.stringify(buy.json));
  assert.equal((await one(`SELECT (SELECT count(*) FROM appointments)::int + (SELECT count(*) FROM orders)::int + (SELECT count(*) FROM chats)::int AS n`)).n, 0);
});

test('полный список: каждая строка из базы, ссылки на страницы', async () => {
  const csv = await listDemo(db, 'https://healk.site'), n = await countDemo(db);
  assert.equal(csv.split('\r\n').length, 2 + n.clinics + n.doctors + n.patients + n.products + n.posts + n.comments + n.reviews);
  assert.match(csv, /https:\/\/healk\.site\/arevashen_clinic/); assert.ok(!csv.includes(U['Пациент'].id));
});

test('удаление стирает только демо, настоящие аккаунты целы', async () => {
  const c = U['Пациент'].c, post = await one('SELECT id FROM hk_posts LIMIT 1');
  assert.equal((await c.post(`/api/app/hk/posts/${post.id}/like`, { on: true })).status, 200);
  assert.ok((await c.post(`/api/app/hk/posts/${post.id}/comments`, { body: 'Настоящий комментарий' })).status === 200);
  const n = await deleteDemo(db, { actor });
  assert.equal(n.patients, 600);
  assert.deepEqual(await sizes(), before0);
  assert.equal(await deleteDemo(db, { actor }), null);
  assert.equal((await one(`SELECT count(*)::int n FROM audit_log WHERE action IN ('demo.create','demo.delete')`)).n, 2);
});
