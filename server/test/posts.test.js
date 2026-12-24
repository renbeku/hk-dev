// Посты врачей и медцентров в ленте: право по подписке, проверка модератором, видимость, удаление, права сотрудников и панель.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV, Authenticator, cli, tokenFrom } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { tx } from '../src/lib.js';
import { purgeUser } from '../src/purge.js';

let app, db;
const U = {}, S = {};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const plan = (name, p) => db.query('INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,$2, now())', [U[name].id, p]);
const photo = async (c) => (await c.upload('/api/app/posts/photos', PNG)).json.id;
const feed = async (c, q = '') => (await c.get('/api/app/hk/feed' + q)).json;
const send = (name, body, photos = []) => U[name].c.post('/api/app/posts', { body, photos });
before(async () => {
  ({ app, db } = await setup());
  for (const [name, phone, role] of [['Пациент', '+37499810001'], ['Врач', '+37499810002', 'doctor'], ['Медцентр', '+37499810003', 'clinic'], ['Зелёная', '+37499810004', 'doctor']]) {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]);
    U[name] = { c, id };
  }
  const token = tokenFrom(cli('owner-init', 'Gor')), k1 = new Authenticator(), c = new Client(app);
  await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(k1); await S.owner.stepup(k1);
  for (const [name, permissions] of [['mod', ['moderate']], ['other', ['records']]]) {
    const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin ' + name, permissions }), k = new Authenticator();
    S[name] = new Client(app); await S[name].enroll(tokenFrom(inv.json.inviteLink), k); await S[name].login(k);
  }
  await plan('Врач', 'pro'); await plan('Медцентр', 'light');
});
after(async () => { await app.close(); });

test('публиковать можно, если это позволяет подписка', async () => {
  assert.equal((await send('Пациент', 'Привет')).json.error, 'not_pro');
  assert.equal((await send('Зелёная', 'Привет')).json.error, 'not_in_plan');
  assert.deepEqual((({ can, reason }) => ({ can, reason }))((await U['Зелёная'].c.get('/api/app/posts/my')).json), { can: false, reason: 'not_in_plan' });
  assert.equal((await send('Врач', '   ')).json.error, 'empty_post');
  assert.equal((await U['Врач'].c.get('/api/app/posts/my')).json.can, true);
});

test('пост виден в ленте только после проверки, с автором и фото', async () => {
  const ph = await photo(U['Врач'].c), r = await send('Врач', 'Как беречь сердце', [ph]);
  assert.equal(r.status, 200, JSON.stringify([ph, r.json]));
  assert.equal((await feed(U['Пациент'].c)).length, 0);
  assert.equal((await U['Пациент'].c.get('/api/app/posts/photo/' + ph)).status, 404);
  assert.equal((await S.other.get('/api/panel/posts')).status, 403);
  const q = (await S.mod.get('/api/panel/posts')).json;
  assert.equal(q.length, 1); assert.equal(q[0].plan, true);
  assert.equal((await S.mod.get('/api/panel/posts/photo/' + ph)).status, 200);
  assert.equal((await S.mod.post(`/api/panel/posts/${r.json.id}/approve`, {})).status, 200);
  assert.equal((await S.mod.post(`/api/panel/posts/${r.json.id}/approve`, {})).json.error, 'already_decided');
  const [p] = await feed(U['Пациент'].c);
  assert.equal(p.body, 'Как беречь сердце'); assert.equal(p.author.id, U['Врач'].id); assert.equal(p.sender, undefined); assert.equal(p.media.length, 1);
  assert.equal((await U['Пациент'].c.get('/api/app/hk/media/' + p.media[0].id)).status, 200);
  assert.equal((await S.mod.get('/api/panel/posts/photo/' + p.media[0].id)).status, 200);
  assert.equal((await U['Пациент'].c.post(`/api/app/hk/posts/${p.id}/like`, { on: true })).json.likes, 1);
  assert.equal((await feed(U['Пациент'].c, '?author=' + U['Врач'].id)).length, 1);
  assert.equal((await feed(U['Пациент'].c, '?author=' + U['Медцентр'].id)).length, 0);
  assert.equal((await U['Врач'].c.get('/api/app/posts/my')).json.items[0].likes, 1);
  assert.equal((await U['Врач'].c.put('/api/app/posts/' + r.json.id, { body: 'Другое', photos: [] })).json.error, 'already_published');
  U.post = { own: r.json.id, feed: p.id };
});

test('в списках сообщений HealKap чужих постов нет, и оттуда их не удалить', async () => {
  assert.equal((await S.owner.get('/api/panel/hk/messages')).json.length, 0);
  assert.equal((await S.owner.post(`/api/panel/hk/messages/${U.post.feed}/delete`, { reason: 'Проверка удаления', confirm: true })).status, 404);
  assert.equal((await S.owner.post(`/api/panel/hk/messages/${U.post.feed}/hide`, { reason: 'Проверка скрытия', confirm: true })).status, 404);
  const f = (await S.owner.get('/api/panel/hk/feed')).json;
  assert.equal(f[0].author.id, U['Врач'].id);
});

test('модератор снимает и возвращает пост, заблокированный автор и чёрный список скрывают его', async () => {
  const see = async () => (await feed(U['Пациент'].c)).length;
  assert.equal((await S.mod.post(`/api/panel/posts/${U.post.own}/block`, {})).status, 400);
  assert.equal((await S.mod.post(`/api/panel/posts/${U.post.own}/block`, { reason: 'Реклама лекарств' })).status, 200);
  assert.equal(await see(), 0);
  const mine = (await U['Врач'].c.get('/api/app/posts/my')).json.items[0];
  assert.equal(mine.status, 'blocked'); assert.equal(mine.note, 'Реклама лекарств');
  assert.equal((await U['Врач'].c.get('/api/app/hk/media/' + mine.media[0])).status, 200);
  assert.equal((await U['Пациент'].c.get('/api/app/hk/media/' + mine.media[0])).status, 404);
  assert.equal((await S.mod.post(`/api/panel/posts/${U.post.own}/unblock`, { reason: 'Вернули после правок' })).status, 200);
  assert.equal(await see(), 1);
  await db.query('INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)', [U['Пациент'].id, U['Врач'].id]);
  assert.equal(await see(), 0);
  await db.query('DELETE FROM user_blocks');
  await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [U['Врач'].id]); assert.equal(await see(), 0);
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [U['Врач'].id]); assert.equal(await see(), 1);
});

test('автор поста узнаёт о лайках и комментариях, о своих действиях нет', async () => {
  const id = U.post.feed, doc = U['Врач'], pat = U['Пациент'], cl = U['Медцентр'], gr = U['Зелёная'];
  const list = async (u, kind) => (await u.c.get('/api/app/notifications?lang=ru')).json.items.filter((n) => n.kind === kind).map((n) => [n.title, n.body, n.open, n.read]);
  const like = (u, on, post = id) => u.c.post(`/api/app/hk/posts/${post}/like`, { on });
  const say = async (u, body, replyTo) => { const r = await u.c.post(`/api/app/hk/posts/${id}/comments`, { body, replyTo }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.id; };
  await db.query('DELETE FROM notifications'); await db.query('DELETE FROM hk_post_likes'); await db.query('DELETE FROM hk_post_like_notices');

  // Лайки: одно уведомление, пока его не прочитали.
  await like(doc, true); assert.deepEqual(await list(doc, 'post_like'), [], 'свой лайк');
  await like(pat, true); await like(pat, false); await like(pat, true); await like(pat, true);
  assert.deepEqual(await list(doc, 'post_like'), [['Ваш пост понравился', 'Пациент', 'post:' + id, false]]);
  await like(cl, true); assert.deepEqual((await list(doc, 'post_like')).map((x) => x[1]), ['Медцентр и ещё 1']);
  await doc.c.post('/api/app/notifications/read', {});
  await like(pat, false); await like(pat, true);
  assert.deepEqual((await list(doc, 'post_like')).map((x) => [x[1], x[3]]), [['Медцентр и ещё 1', true]], 'повторный лайк не беспокоит');
  await S.owner.post(`/api/panel/hk/posts/${id}/like`, { on: true });
  assert.deepEqual((await list(doc, 'post_like')).map((x) => [x[1], x[3]]), [['HealKap и ещё 2', false]], 'после прочтения новое вместо прежнего');
  assert.equal((await doc.c.get('/api/app/notifications?lang=en')).json.items[0].body, 'HealKap and 2 more');

  // Комментарии и ответы: одному человеку одно уведомление.
  const c1 = await say(pat, 'Спасибо, доктор');
  assert.deepEqual(await list(doc, 'post_comment'), [['Новый комментарий к вашему посту', 'Пациент: Спасибо, доктор', `post:${id}:${c1}`, false]]);
  const c2 = await say(doc, 'Будьте здоровы', c1);
  assert.deepEqual(await list(pat, 'comment_reply'), [['Ответ на ваш комментарий', 'Dr Врач: Будьте здоровы', `post:${id}:${c2}`, false]]);
  assert.equal((await list(doc, 'post_comment')).length, 1, 'свой комментарий');
  const c3 = await say(gr, 'А детям можно?', c2);
  assert.equal((await list(doc, 'comment_reply')).length, 1); assert.equal((await list(doc, 'post_comment')).length, 1, 'ответ автору приходит один раз');
  const c4 = await say(cl, 'Можно', c3);
  assert.equal((await list(gr, 'comment_reply')).length, 1); assert.equal((await list(doc, 'post_comment')).length, 2, 'ответ другому виден и автору поста');
  await S.owner.post(`/api/panel/hk/posts/${id}/comments`, { body: 'Хороший вопрос', replyTo: c3 });
  assert.deepEqual((await list(gr, 'comment_reply'))[0].slice(0, 2), ['Ответ на ваш комментарий', 'HealKap: Хороший вопрос']);
  assert.equal((await list(doc, 'post_comment')).length, 3);

  // Удалённый или скрытый комментарий исчезает и из уведомлений.
  await cl.c.post(`/api/app/hk/comments/${c4}/delete`); assert.equal((await list(gr, 'comment_reply')).length, 1); assert.equal((await list(doc, 'post_comment')).length, 2);
  await S.owner.post(`/api/panel/hk/comments/${c1}/hide`, { reason: 'Проверка скрытия' });
  assert.equal((await list(doc, 'post_comment')).length, 1); assert.equal((await list(pat, 'comment_hidden')).length, 1);

  // Один пост по адресу из уведомления; скрытый недоступен, и о нём не сообщаем.
  const one = (await doc.c.get('/api/app/hk/posts/' + id)).json;
  assert.deepEqual([one.id, one.author.id, one.likes, one.liked], [id, doc.id, 4, true]);
  assert.equal((await new Client(app).get('/api/app/hk/posts/' + id)).status, 401);
  await S.mod.post(`/api/panel/posts/${U.post.own}/block`, { reason: 'Проверка скрытия' });
  assert.equal((await pat.c.get('/api/app/hk/posts/' + id)).status, 404);
  const before = (await list(doc, 'post_comment')).length;
  await S.owner.post(`/api/panel/hk/posts/${id}/comments`, { body: 'К скрытому' }); assert.equal((await list(doc, 'post_comment')).length, before);
  await S.mod.post(`/api/panel/posts/${U.post.own}/unblock`, { reason: 'Вернули после правок' });

  // Лайки и комментарии автор может выключить, пациенту лайки не предлагаются.
  const keys = async (u) => (await u.c.get('/api/app/push/prefs')).json.groups[0].items.map((i) => i.key);
  assert.ok((await keys(doc)).includes('likes')); assert.ok(!(await keys(pat)).includes('likes'));
  assert.equal((await doc.c.put('/api/app/push/prefs', { off: ['likes', 'comments'] })).status, 200);
});

test('пост удалён: уведомления о нём исчезают', async () => {
  const c = U['Врач'].c, r = await send('Врач', 'Ненадолго');
  await S.mod.post(`/api/panel/posts/${r.json.id}/approve`, {});
  const id = (await c.get('/api/app/posts/my')).json.items.find((p) => p.id === r.json.id).postId;
  await U['Пациент'].c.post(`/api/app/hk/posts/${id}/like`, { on: true }); await U['Пациент'].c.post(`/api/app/hk/posts/${id}/comments`, { body: 'Привет' });
  const n = async () => (await db.query(`SELECT count(*)::int n FROM notifications WHERE open LIKE 'post:' || $1 || '%'`, [id])).rows[0].n;
  assert.equal(await n(), 2);
  assert.equal((await c.post(`/api/app/posts/${r.json.id}/delete`)).status, 200);
  assert.equal(await n(), 0);
});

test('отклонённый пост можно исправить, свой пост удалить, чужие фото взять нельзя', async () => {
  const c = U['Медцентр'].c, r = await send('Медцентр', 'Акция');
  assert.equal((await S.mod.post(`/api/panel/posts/${r.json.id}/reject`, { reason: 'Уточните условия' })).status, 200);
  assert.equal((await c.put('/api/app/posts/' + r.json.id, { body: 'Акция до 1 мая', photos: [await photo(U['Врач'].c)] })).json.error, 'bad_media');
  assert.equal((await c.put('/api/app/posts/' + r.json.id, { body: 'Акция до 1 мая', photos: [await photo(c)] })).status, 200);
  assert.equal((await U['Врач'].c.post(`/api/app/posts/${r.json.id}/delete`)).status, 404);
  await plan('Медцентр', 'free');
  assert.equal((await S.mod.post(`/api/panel/posts/${r.json.id}/approve`, {})).json.error, 'not_in_plan');
  await plan('Медцентр', 'light');
  assert.equal((await S.mod.post(`/api/panel/posts/${r.json.id}/approve`, {})).status, 200);
  assert.equal((await feed(U['Пациент'].c)).length, 2);
  await plan('Медцентр', 'free');   // подписка кончилась: вышедшие посты остаются, удалить можно, новый нельзя
  assert.equal((await feed(U['Пациент'].c)).length, 2);
  assert.equal((await send('Медцентр', 'Ещё')).json.error, 'not_in_plan');
  assert.equal((await c.post(`/api/app/posts/${r.json.id}/delete`)).status, 200);
  assert.equal((await feed(U['Пациент'].c)).length, 1);
});

test('на проверке не больше пяти постов; полное удаление аккаунта стирает его посты', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await send('Врач', 'Пост ' + i)).status, 200);
  assert.equal((await send('Врач', 'Лишний')).json.error, 'too_many_waiting');
  await tx(db, (q) => purgeUser(q, U['Врач'].id));
  assert.equal((await db.query('SELECT count(*)::int n FROM hk_posts')).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*)::int n FROM user_posts')).rows[0].n, 0);
});
