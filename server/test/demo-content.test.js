// Посты и товары демо группы: видны только вместе с группой, идут после настоящих, настоящие просмотры и лайки прибавляются, комментировать, жаловаться и покупать нельзя.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { CATEGORIES } from '../src/routes/market.js';
import { ratioOf } from '../src/image-ratio.js';

const dir = new URL('../src/demo-content/', import.meta.url), read = (f) => readFileSync(new URL(f, dir));
const POSTS = JSON.parse(read('posts.json')), GOODS = JSON.parse(read('goods.json')), people = JSON.parse(readFileSync(new URL('../src/demo776.json', import.meta.url)));
const role = new Map(people.map((p) => [p.id, p.role]));
const P = '/api/panel/demo776', batch = 'HK-20261228-776';
let app, db, a, b, owner, key;
const state = async () => (await owner.get(P)).json;
const act = async (action, over = {}) => { await owner.stepup(key); return owner.post(P, { batch, revision: (await state()).revision, action, confirm: true, reason: 'Проверка демо', ...over }); };
const feed = async (c = a, q = '') => { const r = await c.get('/api/app/hk/feed' + q); assert.equal(r.status, 200); return r.json; };
const market = async () => (await new Client(app).get('/api/public/market')).json.products;
const n = async (t) => (await db.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n;
before(async () => {
  ({ app, db } = await setup());
  [a, b] = [new Client(app), new Client(app)]; b.ip = '10.1.1.2';
  assert.equal((await a.post('/api/app/auth/sms/verify', { phone: '+37499820021', code: '123456', role: 'patient' })).status, 200);
  assert.equal((await b.post('/api/app/auth/sms/verify', { phone: '+37499820022', code: '123456', role: 'patient' })).status, 200);
  const token = tokenFrom(cli('owner-init', 'Gor')); key = new Authenticator();
  const e = new Client(app); await e.enroll(token, key); await e.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(key);
});
after(async () => { await app.close(); });

test('набор: 32 поста от HealKap, 32 от медцентров, 32 от врачей и 60 товаров, у каждого своё фото, источник и свои числа', () => {
  assert.equal(POSTS.length, 96); assert.equal(GOODS.length, 60);
  const by = (r) => POSTS.filter((p) => (p.by ? role.get(p.by) : 'hk') === r).length;
  assert.deepEqual([by('hk'), by('clinic'), by('doctor')], [32, 32, 32]);
  assert.ok(GOODS.every((g) => role.get(g.seller) === 'clinic' && CATEGORIES.includes(g.category) && g.price > 0 && (!g.oldPrice || g.oldPrice > g.price)));
  for (const x of [...POSTS, ...GOODS]) assert.ok(x.likes > 0 && x.likes < x.views && x.views <= 600 && x.ago > 0 && x.ago <= 60 * 1440, x.id);
  for (const list of [POSTS, GOODS]) for (const k of [(x) => x.id, (x) => x.ago, (x) => x.views + '/' + x.likes]) assert.equal(new Set(list.map(k)).size, list.length);
  for (const [kind, ids] of [['posts', POSTS.map((p) => p.media.id)], ['goods', GOODS.map((g) => g.id)]]) {
    assert.deepEqual(readdirSync(new URL(kind + '/', dir)).sort(), ids.map((i) => i + '.webp').sort());
    const src = String(read(`sources-${kind}.csv`)).trim().split(/\r?\n/).slice(1);
    for (const id of ids) {
      const f = read(`${kind}/${id}.webp`); assert.ok(f.length <= 61440 && f.toString('latin1', 8, 12) === 'WEBP', id);
      assert.ok(src.some((l) => l.startsWith(`${kind}/${id}.webp,https://unsplash.com/`) && l.endsWith('Unsplash License')), id);
    }
  }
  for (const p of POSTS) { const f = read(`posts/${p.media.id}.webp`); assert.equal(f.length, p.media.size); assert.ok(Math.abs(ratioOf(f) - p.media.ratio) < 0.01); }
  const ru = [...POSTS.map((p) => p.body.ru), ...GOODS.map((g) => [g.title.ru, g.descr.ru, ...g.specs.ru.flat()].join(' '))];
  for (const t of ru) assert.doesNotMatch(t, /[-–—]/, t);
  for (const x of [...POSTS.map((p) => p.body), ...GOODS.map((g) => g.title), ...GOODS.map((g) => g.descr)]) { assert.match(x.hy, /[\u0531-\u0587]/); assert.doesNotMatch(x.en, /[а-яё\u0531-\u0587]/i); }
});

test('панель: к уже созданной группе посты и товары добавляются отдельной кнопкой, повторно нельзя', async () => {
  assert.equal((await act('content')).json.error, 'demo_changed');   // группы ещё нет
  assert.equal((await act('create')).status, 200);
  assert.ok((await state()).content.addedAt);                         // новая группа сразу с ними
  await db.query('DELETE FROM hk_demo_content'); assert.equal((await act('show')).status, 200);   // группа, созданная раньше
  assert.deepEqual([(await feed()).length, (await market()).length], [0, 0]);
  assert.deepEqual((await state()).content, { posts: 96, goods: 60, addedAt: null });
  assert.equal((await act('content')).status, 200);
  assert.equal((await state()).visible, true);
  assert.equal((await act('content')).json.error, 'demo_changed');
  assert.deepEqual((await db.query(`SELECT after FROM audit_log WHERE action = 'demo.content'`)).rows.map((r) => r.after), [{ count: 776, visible: true, content: true }]);
});

test('лента: сначала настоящие посты, потом все 96 демо по порядку без повторов, у каждого метка', async () => {
  await db.query(`INSERT INTO hk_posts(channels, audience, recipients, body, created_at) SELECT '{feed}', '{"type":"all"}', 0, 'Настоящий ' || i, now() - i * interval '1 day' FROM generate_series(1, 23) i`);
  const all = []; let page, before = '';
  do { page = await feed(a, before && '?before=' + encodeURIComponent(before)); all.push(...page); before = page.at(-1)?.created_at; } while (page.length === 20);
  assert.equal(all.length, 23 + 96); assert.equal(new Set(all.map((p) => p.id)).size, all.length);
  const exact = []; let pos = null;
  for (let guard = 0; guard < 10; guard++) {
    const current = await feed(a, pos ? '?cursor=' + encodeURIComponent(pos) : '');
    exact.push(...current);
    if (current.length < 20) break;
    pos = current.at(-1).feedCursor; assert.ok(pos);
  }
  assert.deepEqual(exact.map(p => p.id), all.map(p => p.id), 'new cursor retains all real and file-backed demo posts');

  assert.ok(all.slice(0, 23).every((p) => !p.demo) && all.slice(23).every((p) => p.demo && / · Демо$/.test((p.author || p.sender).name)));
  const at = all.slice(23).map((p) => +new Date(p.created_at)); assert.deepEqual(at, [...at].sort((x, y) => y - x));
  const doc = POSTS.find((p) => role.get(p.by) === 'doctor'), own = await feed(a, '?author=' + doc.by);
  assert.deepEqual(own.map((p) => p.id), [doc.id]); assert.match(own[0].author.name, /^Dr .+ · Демо$/);
  assert.equal((await a.get('/api/app/directory')).json.find((x) => x.id === doc.by).hasPosts, true);
  assert.equal((await a.get('/api/app/hk/posts/' + doc.id)).json.body, doc.body.ru);
  await db.query(`UPDATE users SET lang = 'hy' `);
  assert.equal((await a.get('/api/app/hk/posts/' + doc.id)).json.body, doc.body.hy);
  await db.query(`UPDATE users SET lang = 'de'`); assert.equal((await a.get('/api/app/hk/posts/' + doc.id)).json.body, doc.body.en);
  await db.query(`UPDATE users SET lang = 'ru'`);
  assert.equal((await a.get('/api/app/hk/media/' + doc.media.id)).headers['content-type'], 'image/webp');
  assert.equal((await a.get('/api/app/hk/media/' + GOODS[0].id)).status, 404);
});

test('пост: настоящие лайки и просмотры прибавляются один раз от человека, комментировать и жаловаться нельзя, уведомлений нет', async () => {
  const p = POSTS[5], url = '/api/app/hk/posts/' + p.id, before = await n('notifications');
  assert.deepEqual((await a.post(url + '/like', { on: true })).json, { likes: p.likes + 1, liked: true });
  assert.deepEqual((await a.post(url + '/like', { on: true })).json, { likes: p.likes + 1, liked: true });
  assert.deepEqual((await b.post(url + '/like', { on: true })).json, { likes: p.likes + 2, liked: true });
  assert.deepEqual((await b.post(url + '/like', { on: false })).json, { likes: p.likes + 1, liked: false });
  for (const c of [a, a, b]) assert.equal((await c.post('/api/app/hk/posts/views', { ids: [p.id] })).status, 200);
  const x = (await b.get(url)).json; assert.deepEqual([x.views, x.likes, x.liked, x.comments], [p.views + 2, p.likes + 1, false, 0]);
  assert.deepEqual((await a.get(url + '/comments')).json, []);
  assert.equal((await a.post(url + '/comments', { body: 'Привет' })).json.error, 'demo_only');
  for (const [t, id] of [['content', p.id], ['product', GOODS[0].id]]) assert.equal((await a.post('/api/app/complaints', { targetType: t, targetId: id, text: 'Жалоба' })).json.error, 'demo_only');
  assert.deepEqual([await n('notifications'), await n('hk_post_likes'), await n('hk_post_views'), await n('hk_post_comments'), await n('complaints')], [before, 0, 0, 0, 0]);
});

test('HealMarket: 60 товаров с фото, просмотрами и лайками, купить и положить в корзину нельзя, избранное сохраняется', async () => {
  const list = await market(), g = GOODS[7], one = async () => (await market()).find((x) => x.id === g.id);
  assert.equal(list.length, 60); assert.ok(list.every((x) => x.demo && !x.inStock && !x.promo && / · Демо$/.test(x.seller.name) && x.tr.hy.title && x.tr.en.specs.length === x.specs.length));
  const paged = [], pageClient = new Client(app); let cursor = null;
  do {
    const page=(await pageClient.get('/api/public/market?paged=true&limit=17'+(cursor?'&cursor='+encodeURIComponent(cursor):''))).json;
    assert.ok(page.products.length <= 17); paged.push(...page.products); cursor=page.next;
  } while (cursor);
  assert.deepEqual(paged.map(x=>x.id),list.map(x=>x.id));

  assert.equal((await new Client(app).get('/api/public/market/photo/' + g.id)).headers['content-type'], 'image/webp');
  const r = (await a.post('/api/app/market/saved', { items: [{ id: g.id, fav: true, qty: 2 }] })).json;
  assert.deepEqual([r.fav, r.cart], [[g.id], []]); assert.equal((await one()).likes, g.likes + 1);
  assert.deepEqual((await a.get('/api/app/market/saved')).json.fav, [g.id]); assert.deepEqual((await b.get('/api/app/market/saved')).json.fav, []);
  for (const c of [a, a]) assert.equal((await c.post(`/api/app/demo776/goods/${g.id}/view`, {})).status, 200);
  assert.equal((await one()).views, g.views + 1);
  assert.deepEqual((await a.post('/api/app/market/saved', { items: [{ id: g.id, fav: false }] })).json.fav, []); assert.equal((await one()).likes, g.likes);
  assert.equal((await a.post('/api/app/orders', { items: [{ id: g.id, qty: 1 }], ship: 'pickup' })).json.error, 'demo_only');
  assert.deepEqual([await n('orders'), await n('products'), await n('market_saved')], [0, 0, 0]);
});

test('скрыли группу: постов, товаров и фото нет даже по ссылке; удалили: следов не осталось, настоящее на месте', async () => {
  const p = POSTS[5];
  assert.equal((await act('hide')).status, 200);
  assert.ok((await feed()).every((x) => !x.demo)); assert.equal((await market()).length, 0);
  for (const u of ['/api/app/hk/posts/' + p.id, '/api/app/hk/media/' + p.media.id, '/api/public/market/photo/' + GOODS[0].id]) assert.equal((await a.get(u)).status, 404, u);
  assert.equal((await a.post(`/api/app/hk/posts/${p.id}/like`, { on: true })).status, 404);
  assert.equal((await act('show')).status, 200);
  assert.equal((await a.get('/api/app/hk/posts/' + p.id)).json.likes, p.likes + 1);   // счёт пережил скрытие
  assert.equal((await act('remove')).status, 200);
  assert.deepEqual([await n('hk_demo_content'), await n('hk_demo_marks'), await n('hk_posts')], [0, 0, 23]);
});
