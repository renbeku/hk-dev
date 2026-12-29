// Одобряется только то, что видел проверяющий: решение принимается на версию из списка, а не на то, что лежит в базе сейчас.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV, Authenticator, cli, tokenFrom, decide } from './helpers.js';
import { hmac } from '../src/crypto.js';

let app, db, owner;
const U = {};
const PNG = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, n)]);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const find = async (kind, id) => { const j = (await owner.get('/api/panel/' + kind)).json; return (j.items || j).find((x) => x.id === id); };
const send = (kind, id, act, version, reason) => owner.post(`/api/panel/${kind}/${id}/${act}`, { ...(version ? { version } : {}), ...(reason ? { reason } : {}) });
const changed = (r, why) => { assert.equal(r.status, 409, why); assert.equal(r.json.error, 'content_changed', why); };
/** Увидеть заявку, изменить её от имени автора и убедиться, что прежнее решение больше не принимается. */
async function stale(kind, id, edit, why) {
  const was = await find(kind, id);
  await edit();
  changed(await send(kind, id, 'approve', was.version), why); changed(await send(kind, id, 'reject', was.version, 'Причина отказа'), why);
  changed(await send(kind, id, 'approve'), 'без версии одобрить нельзя'); changed(await send(kind, id, 'reject', null, 'Причина отказа'), 'без версии отказать нельзя');
  assert.notEqual((await find(kind, id)).version, was.version, why);
}
/** Автор меняет заявку в то же мгновение: его правка ещё не сохранена, когда приходит решение. */
async function race(kind, table, id, edit) {
  const seen = await find(kind, id), c = await db.connect();
  try {
    await c.query('BEGIN'); await c.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
    const answer = send(kind, id, 'approve', seen.version); await sleep(200);
    await edit(c); await c.query('COMMIT');
    changed(await answer, 'правка сохранилась раньше решения');
  } finally { c.release(); }
}
before(async () => {
  ({ app, db } = await setup());
  for (const [name, phone, role] of [['Врач', '+37499830002', 'doctor'], ['Медцентр', '+37499830003', 'clinic']]) {
    const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]);
    await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,'pro', now() - interval '1 minute')`, [id]);
    U[name] = { c, id };
  }
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(), c = new Client(app);
  await c.enroll(token, k); await c.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k); await owner.stepup(k);
});
after(async () => { await app.close(); await db.end(); });

const pic = async (path, n, who = 'Врач') => (await U[who].c.upload(path, PNG(n))).json.id;
const goods = (photos, o = {}) => ({ title: 'Ирригатор для зубов', category: 'Приборы', price: 15000, descr: 'Хороший прибор', specs: [], photos, ...o });

test('товар: новый, изменения опубликованного и снятая блокировка', async () => {
  const D = U['Медцентр'].c, P = '/api/app/market/photos', a = await pic(P, 1, 'Медцентр'), b = await pic(P, 2, 'Медцентр');
  const id = (await D.post('/api/app/market/products', goods([a]))).json.id, put = (body) => async () => assert.equal((await D.put('/api/app/market/products/' + id, body)).status, 200);
  await stale('market', id, put(goods([a], { descr: 'Другое описание' })), 'изменён текст');
  await stale('market', id, put(goods([b], { descr: 'Другое описание' })), 'изменено только фото');
  const first = await find('market', id);
  await put(goods([b], { descr: 'Третье описание' }))(); await put(goods([b], { descr: 'Другое описание' }))();
  changed(await send('market', id, 'approve', first.version), 'вернули прежнее содержимое: всё равно новая версия');
  await race('market', 'products', id, (c) => c.query(`UPDATE product_photos SET product_id = NULL WHERE product_id = $1`, [id]).then(() => c.query('UPDATE product_photos SET product_id = $1, live = true WHERE id = $2', [id, b])).then(() => c.query('UPDATE products SET submitted_at = now() WHERE id = $1', [id])));
  assert.equal((await decide(owner, 'market', id, 'approve')).status, 200);
  // изменения опубликованного товара
  const c = await pic(P, 3, 'Медцентр'); await put(goods([b], { price: 16000 }))();
  await stale('market', id, put(goods([b, c], { price: 16000 })), 'к изменениям добавили фото');
  const v = (await find('market', id)).version;
  assert.equal((await D.post(`/api/app/market/products/${id}/hide`, { hidden: true })).status, 200);
  assert.equal((await find('market', id)).version, v, 'снятие с продажи содержимого не меняет');
  assert.equal((await send('market', id, 'approve', v)).status, 200);
  // блокировка снимается с той версии, что была в списке; заблокировать можно сразу, без сверки
  assert.equal((await owner.post(`/api/panel/market/${id}/block`, { reason: 'Жалоба покупателя' })).status, 200);
  changed(await send('market', id, 'unblock', v, 'Проверили документы'));
  assert.equal((await decide(owner, 'market', id, 'unblock', { reason: 'Проверили документы' })).status, 200);
});

test('пост: текст, фото и одновременная правка', async () => {
  const D = U['Врач'].c, P = '/api/app/posts/photos', a = await pic(P, 1), b = await pic(P, 2);
  const id = (await D.post('/api/app/posts', { body: 'Как беречь сердце', photos: [a] })).json.id, put = (body, photos) => async () => assert.equal((await D.put('/api/app/posts/' + id, { body, photos })).status, 200);
  await stale('posts', id, put('Совсем другой текст', [a]), 'изменён текст');
  await stale('posts', id, put('Совсем другой текст', [b]), 'изменено только фото');
  await race('posts', 'user_posts', id, (c) => c.query('DELETE FROM user_post_photos WHERE post_id = $1', [id]));   // сама строка поста прежняя, меняются только фото
  assert.equal((await decide(owner, 'posts', id, 'approve')).status, 200);
  assert.equal((await db.query('SELECT body FROM hk_posts WHERE author_id = $1', [U['Врач'].id])).rows[0].body, 'Совсем другой текст');
});

test('страница и данные: новые поля и фото в той же заявке', async () => {
  const D = U['Врач'].c, ask = (b) => async () => assert.equal((await D.post('/api/app/me/profile-change', b)).status, 200), photo = (n) => async () => assert.equal((await D.upload('/api/app/me/avatar', PNG(n))).status, 200);
  await ask({ page: { bio: 'Врач с опытом' } })();
  const id = (await owner.get('/api/panel/profile-changes')).json[0].id;
  await stale('profile-changes', id, ask({ page: { address: 'Новый адрес 5' } }), 'добавили поле страницы');
  await stale('profile-changes', id, ask({ city: 'Гюмри' }), 'добавили город');
  await stale('profile-changes', id, photo(1), 'добавили фото');
  const was = await find('profile-changes', id), url = (v) => `/api/panel/profile-changes/${id}/photo?v=${v}`;
  assert.equal((await owner.get(url(was.version))).status, 200);
  await stale('profile-changes', id, photo(2), 'сменили только фото');
  assert.equal((await owner.get(url(was.version))).status, 409, 'фото другой версии рядом с прежней не показывается');
  await race('profile-changes', 'profile_change_requests', id, (c) => c.query('UPDATE profile_change_requests SET photo = $2 WHERE id = $1', [id, PNG(3)]));
  assert.equal((await db.query('SELECT city FROM users WHERE id = $1', [U['Врач'].id])).rows[0].city, '', 'до одобрения ничего не применилось');
  assert.equal((await decide(owner, 'profile-changes', id, 'approve')).status, 200);
  assert.deepEqual((await db.query('SELECT data FROM user_avatars WHERE user_id = $1', [U['Врач'].id])).rows[0].data, PNG(3));
});

test('дипломы, места работы, отзывы и анкеты изменить на проверке нельзя: новая отправка идёт отдельной заявкой', async () => {
  const D = U['Врач'].c, add = async (t, n) => (await D.upload('/api/app/me/diplomas?title=' + encodeURIComponent(t), PNG(n))).json.id, a = await add('Диплом', 1);
  assert.equal((await D.req('DELETE', '/api/app/me/diplomas/' + a)).status, 200); const b = await add('Диплом', 2);
  assert.notEqual(a, b); assert.equal((await owner.post(`/api/panel/diplomas/${a}/approve`)).status, 404); assert.equal((await owner.post(`/api/panel/diplomas/${b}/approve`)).status, 200);
  const link = async () => { const id = (await D.post('/api/app/workplaces', { peerId: U['Медцентр'].id })).json.id; assert.equal((await U['Медцентр'].c.post(`/api/app/workplaces/${id}/accept`)).status, 200); return id; };
  const l = await link(); assert.equal((await D.post(`/api/app/workplaces/${l}/cancel`)).status, 200); const m = await link();
  assert.notEqual(l, m); assert.equal((await owner.post(`/api/panel/workplaces/${l}/approve`, {})).status, 409); assert.equal((await owner.post(`/api/panel/workplaces/${m}/approve`, {})).status, 200);
  // У отзыва и анкеты маршрута для правки автором нет.
  for (const url of ['/api/app/reviews/' + a, '/api/app/auth/registration']) assert.equal((await D.put(url, { body: 'Другой текст' })).status, 404);
});
