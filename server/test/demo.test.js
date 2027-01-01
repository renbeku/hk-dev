// Демо данные: состав, метка, запреты записи, переписки, отзывов и покупки, список и удаление только демо.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { setup, Authenticator, Client, cli, ENV, tokenFrom } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { checkKey, issueKey } from '../src/clinic-keys.js';
import { createDemo, countDemo, deleteDemo, listDemo } from '../src/demo.js';
import { DEMO, drName, firstName } from '../src/names.js';
import { build, CLINICS, COVERS, PEOPLE, PRODUCTS } from '../demo/data.mjs';
import * as TEXTS from '../demo/texts.mjs';

let app, db, before0, admin;
const U = {}, actor = { role: 'superadmin', id: null };
const one = async (sql, a) => (await db.query(sql, a)).rows[0];
/** Число строк во всех таблицах: после удаления демо всё должно вернуться как было. */
const sizes = async () => {
  const o = {};
  const names = (await db.query(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => r.t).filter((t) => !['audit_log', 'sessions', 'schema_migrations', 'captchas'].includes(t));
  for (const t of names) o[t] = (await one(`SELECT count(*)::int n FROM "${t}"`)).n;
  return o;
};
before(async () => {
  process.env.HK_SMTP_URL = 'smtp://u:p@127.0.0.1:9';   // коды на почту включены, но письмам уходить некуда
  ({ app, db } = await setup());
  for (const [name, phone, role] of [['Пациент', '+37499820001'], ['Врач', '+37499820002', 'doctor']]) {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    U[name] = { c, id: (await one('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).id };
  }
  // Настоящий человек уже занял ник, который хотел бы демо врач: он остаётся у человека.
  await db.query('UPDATE users SET login = $2 WHERE id = $1', [U['Пациент'].id, PEOPLE[0].login]);
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(), c = new Client(app);
  await c.enroll(token, k); await c.enroll(token, new Authenticator());
  admin = new Client(app); await admin.login(k); await admin.stepup(k);
  before0 = await sizes();
});
after(async () => { delete process.env.HK_SMTP_URL; await app.close(); });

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
  assert.deepEqual([n.clinics, n.doctors, n.patients, n.products], [16, 160, 600, 248]);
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
  assert.equal(goods.length, 248); assert.ok(goods.every((p) => p.demo && !p.inStock && !p.promo && p.title.endsWith(DEMO)));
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

test('панель: демо пациента не записать к настоящему врачу, демо медцентру не дать кабинет, ключ и почту', async () => {
  const reason = 'Проверка демо', d = await one(`SELECT id FROM users WHERE demo AND role = 'clinic' LIMIT 1`), p = await one(`SELECT id FROM users WHERE demo AND role = 'patient' LIMIT 1`);
  const at = new Date(Date.now() + 5 * 86400000).toISOString();
  assert.equal((await admin.post('/api/panel/records', { doctorId: U['Врач'].id, patientId: p.id, startsAt: at, kind: 'offline', reason })).json.error, 'demo_account');
  const org = { legalName: 'ООО Проверка', timezone: 'Asia/Yerevan', currency: 'USD' };
  assert.equal((await admin.req('PUT', '/api/panel/clinics/' + d.id, org)).json.error, 'demo_account');
  assert.equal((await one('SELECT count(*)::int n FROM clinics')).n, 0);
  assert.equal((await admin.get('/api/panel/clinics/' + d.id)).json.demo, true);
  assert.equal((await admin.post(`/api/panel/accounts/${d.id}/edit`, { email: 'demo@example.com', reason })).json.error, 'demo_account');
  // Кабинет успели подключить раньше, и у владельца уже есть ключ: войти по нему нельзя, новый не выдаётся.
  await db.query(`INSERT INTO clinics(user_id, legal_name, status) VALUES($1, 'Демо', 'active')`, [d.id]);
  const m = (await db.query(`INSERT INTO clinic_members(clinic_id, role, full_name, position) VALUES($1, 'owner', 'Владелец', 'Владелец') RETURNING *`, [d.id])).rows[0];
  assert.equal((await admin.post(`/api/panel/clinics/${d.id}/members/${m.id}/key`, { identity: 'meeting' })).json.error, 'demo_account');
  assert.equal((await admin.post(`/api/panel/clinics/${d.id}/owner`, { name: 'Другой Владелец', phone: '+37499123456', reason })).json.error, 'demo_account');
  const { code } = await issueKey(db, app.cfg, m, null), enter = () => checkKey(app, { headers: {}, ip: '127.0.0.1' }, code);
  await assert.rejects(enter(), /bad_key/);
  await db.query('UPDATE users SET demo = false WHERE id = $1', [d.id]); assert.equal((await enter()).id, m.id, 'ключ верный, вход закрывает именно метка демо'); await db.query('UPDATE users SET demo = true WHERE id = $1', [d.id]);
  await db.query('DELETE FROM clinic_keys WHERE clinic_id = $1', [d.id]);
});

test('настоящие впереди демо: лента до конца без пропусков и повторов, капсулы', async () => {
  const c = U['Пациент'].c, author = U['Врач'].id, real = [];
  // Три настоящих поста старше всех демо постов, один HealKap и один новее.
  for (const [days, by] of [[900, author], [901, author], [902, null], [0, author]]) real.push((await one(`INSERT INTO hk_posts(channels, body, audience, recipients, author_id, created_at) VALUES('{feed}', 'Настоящий', '{"type":"all"}', 0, $1, now() - make_interval(days => $2)) RETURNING id`, [by, days])).id);
  const all = []; let page, before = '';
  do { page = (await c.get('/api/app/hk/feed?limit=50' + before)).json; all.push(...page); before = '&before=' + encodeURIComponent(page.at(-1)?.created_at); } while (page.length === 50);
  assert.deepEqual(all.slice(0, 4).map((p) => p.id), [real[3], real[0], real[1], real[2]]);
  assert.ok(all.slice(4).every((p) => p.author.name.endsWith(DEMO)));
  assert.equal(new Set(all.map((p) => p.id)).size, all.length); assert.equal(all.length, 4 + (await countDemo(db)).posts);
  const exact = []; let cursor = '';
  for (let guard = 0; guard < 50; guard++) {
    const current = (await c.get('/api/app/hk/feed?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''))).json;
    assert.ok(Array.isArray(current)); exact.push(...current);
    if (current.length < 50) break;
    cursor = current.at(-1).feedCursor; assert.ok(cursor);
  }
  assert.deepEqual(exact.map(p => p.id), all.map(p => p.id), 'new cursor traverses real then DB demos');

  const mine = (await c.get('/api/app/hk/feed?author=' + author)).json; assert.equal(mine.length, 3);
  const small = (await c.get('/api/app/hk/feed?limit=2')).json, next = (await c.get('/api/app/hk/feed?limit=4&before=' + encodeURIComponent(small[1].created_at))).json;
  assert.deepEqual([...small, ...next].map((p) => p.id), all.slice(0, 6).map((p) => p.id), 'страница, где настоящие кончаются и начинаются демо');
  // Пост не для ленты с тем же временем, что у последнего показанного демо, границу не сбивает.
  const last = all[10], chat = (await one(`INSERT INTO hk_posts(channels, body, audience, recipients, created_at) VALUES('{chat}', 'Письмо', '{"type":"all"}', 0, $1) RETURNING id`, [last.created_at])).id; real.push(chat);
  assert.deepEqual((await c.get('/api/app/hk/feed?limit=5&before=' + encodeURIComponent(last.created_at))).json.map((p) => p.id), all.slice(11, 16).map((p) => p.id));
  const caps = (await c.get('/api/public/capsules')).json; assert.equal(caps[0].id, author); assert.equal(caps.length, 100); assert.ok(caps.slice(1).every((x) => x.display_name.endsWith(DEMO)));
  for (const id of real) await db.query('SELECT hk_delete_post($1)', [id]);
});

test('в демо аккаунт не войти, даже если у него есть почта, телефон или сеанс', async () => {
  const p = await one(`SELECT id FROM users WHERE demo AND role = 'patient' LIMIT 1`), phone = '+37499820009', email = 'demo.person@example.com';
  await db.query('UPDATE users SET phone_hash = $2, email_hash = $3 WHERE id = $1', [p.id, hmac(ENV.HK_HMAC_KEY, phone), hmac(ENV.HK_HMAC_KEY, 'email:' + email)]);
  assert.equal((await new Client(app).post('/api/app/auth/sms/verify', { phone, code: '123456', role: 'patient' })).json.error, 'demo_account');
  // Ответ обычный, но кода нет и письмо не уходит.
  assert.equal((await new Client(app).post('/api/app/auth/code/request', { id: email, role: 'patient' })).status, 200);
  assert.deepEqual(await one('SELECT user_id, code_hash FROM email_codes'), { user_id: p.id, code_hash: null });
  const c = new Client(app); await c.post('/api/app/auth/sms/verify', { phone: '+37499820001', code: '123456', role: 'patient' });
  assert.equal((await c.get('/api/app/me')).status, 200);
  const s = await one(`UPDATE sessions SET user_id = $1 WHERE id = (SELECT id FROM sessions WHERE kind = 'app' ORDER BY created_at DESC LIMIT 1) RETURNING id`, [p.id]);
  assert.equal((await c.get('/api/app/me')).status, 401);
  await db.query('DELETE FROM sessions WHERE id = $1', [s.id]); await db.query('DELETE FROM email_codes');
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
  // Жалобы: на демо врача, демо пост и демо товар закроются, на настоящего врача останется, решённая не меняется.
  const doc = await one(`SELECT id FROM users WHERE demo AND role = 'doctor' LIMIT 1`), item = await one('SELECT id FROM products LIMIT 1');
  const say = async (targetType, targetId) => (await c.post('/api/app/complaints', { targetType, targetId, text: 'Жалоба' })).json.id;
  const on = [await say('profile', doc.id), await say('content', post.id), await say('product', item.id)], keep = await say('profile', U['Врач'].id), done = await say('user', doc.id);
  await db.query(`UPDATE complaints SET status = 'appeal' WHERE id = $1`, [on[1]]); await db.query(`UPDATE complaints SET status = 'resolved', resolution = 'Решено' WHERE id = $1`, [done]);
  const n = await deleteDemo(db, { actor });
  for (const id of on) assert.deepEqual(await one('SELECT status, resolution FROM complaints WHERE id = $1', [id]), { status: 'resolved', resolution: 'Демо данные стёрты, жалоба закрыта' });
  assert.equal((await one('SELECT status FROM complaints WHERE id = $1', [keep])).status, 'open'); assert.equal((await one('SELECT resolution FROM complaints WHERE id = $1', [done])).resolution, 'Решено');
  await db.query('DELETE FROM complaints');
  assert.equal(n.patients, 600);
  assert.deepEqual(await sizes(), before0);
  assert.equal(await deleteDemo(db, { actor }), null);
  assert.equal((await one(`SELECT count(*)::int n FROM audit_log WHERE action IN ('demo.create','demo.delete')`)).n, 2);
});
