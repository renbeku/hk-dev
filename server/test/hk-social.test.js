// Посты HealKap в ленте: лайки, комментарии, просмотры; страница HealKap; модерация комментариев в панели.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db, owner;
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(); const c0 = new Client(app); await c0.enroll(token, k); await c0.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k); await owner.stepup(k);
});
after(async () => { await app.close(); await db.end(); });

let n = 0;
async function user(name = 'Soc User') {
  const c = new Client(app), login = 'soc_user' + ++n, [last, first] = name.split(' ');
  assert.equal((await c.post('/api/app/auth/register', { login, password: 'Secret12', last, first, mid: '', birth: '1990-01-01', sex: 'Женский', city: 'Ереван', email: `soc${n}@example.com`, phone: '+37477300' + String(n).padStart(3, '0') })).status, 200);
  return c;
}
async function send(channels, audience, body) {
  const msg = { channels, body, mediaIds: [], location: null, audience };
  const pv = await owner.post('/api/panel/hk/messages/preview', msg);
  return (await owner.post('/api/panel/hk/messages', { ...msg, confirm: true, confirmToken: pv.json.confirmToken })).json.id;
}

test('лайки, просмотры и комментарии к посту HealKap', async () => {
  const a = await user('Ivanova Anna');
  const postId = await send(['feed'], { type: 'all' }, 'Новости платформы');
  const b = await user('Petrov Boris'); // зарегистрировался после публикации — пост всё равно виден
  const feed = (await b.get('/api/app/hk/feed')).json;
  assert.equal(feed.length, 1); assert.equal(feed[0].id, postId);
  assert.deepEqual([feed[0].likes, feed[0].liked, feed[0].comments, feed[0].views], [0, false, 0, 0]);

  assert.deepEqual((await a.post(`/api/app/hk/posts/${postId}/like`, { on: true })).json, { likes: 1, liked: true });
  assert.deepEqual((await a.post(`/api/app/hk/posts/${postId}/like`, { on: true })).json, { likes: 1, liked: true }, 'повторный лайк не считается');
  assert.deepEqual((await b.post(`/api/app/hk/posts/${postId}/like`, { on: true })).json, { likes: 2, liked: true });
  assert.deepEqual((await b.post(`/api/app/hk/posts/${postId}/like`, { on: false })).json, { likes: 1, liked: false });

  await a.post('/api/app/hk/posts/views', { ids: [postId] }); await a.post('/api/app/hk/posts/views', { ids: [postId] }); await b.post('/api/app/hk/posts/views', { ids: [postId] });
  const f2 = (await a.get('/api/app/hk/feed')).json[0];
  assert.deepEqual([f2.likes, f2.liked, f2.views], [1, true, 2]);

  assert.equal((await a.post(`/api/app/hk/posts/${postId}/comments`, { body: '   ' })).status, 400);
  const c1 = await a.post(`/api/app/hk/posts/${postId}/comments`, { body: 'Отличная новость!' });
  assert.equal(c1.status, 200); assert.equal(c1.json.comments, 1);
  await b.post(`/api/app/hk/posts/${postId}/comments`, { body: 'Спасибо' });
  assert.equal((await owner.post(`/api/panel/hk/posts/${postId}/comments`, { body: 'Рады, что вам нравится!' })).status, 200);
  const list = (await a.get(`/api/app/hk/posts/${postId}/comments`)).json;
  assert.deepEqual(list.map((c) => [c.author.name, c.body, c.mine]), [['Anna', 'Отличная новость!', true], ['Boris', 'Спасибо', false], ['HealKap', 'Рады, что вам нравится!', false]]);
  assert.equal(list[2].author.hk, true);
  assert.equal((await b.post(`/api/app/hk/comments/${list[0].id}/delete`)).status, 404, 'чужой комментарий удалить нельзя');

  // владелец скрывает комментарий — участники его больше не видят
  assert.equal((await owner.post(`/api/panel/hk/comments/${list[1].id}/hide`, { reason: 'Спам' })).status, 200);
  assert.equal((await a.get(`/api/app/hk/posts/${postId}/comments`)).json.length, 2);
  assert.equal((await owner.get(`/api/panel/hk/posts/${postId}/comments`)).json.find((c) => c.id === list[1].id).hidden, true);
  assert.equal((await a.post(`/api/app/hk/comments/${list[0].id}/delete`)).json.comments, 1);
  const hist = (await owner.get('/api/panel/hk/messages')).json.find((r) => r.id === postId);
  assert.deepEqual([hist.likes, hist.views], [1, 2]);
});

test('пост только в чат или лично другому человеку недоступен для лайков и комментариев', async () => {
  const a = await user(), b = await user();
  const bid = (await db.query(`SELECT id FROM users WHERE login = $1`, ['soc_user' + n])).rows[0].id;
  const chatOnly = await send(['chat'], { type: 'all' }, 'Только в чат');
  assert.equal((await a.post(`/api/app/hk/posts/${chatOnly}/like`, { on: true })).status, 404);
  const personal = await send(['chat'], { type: 'users', ids: [bid] }, 'Лично');
  assert.equal((await a.post(`/api/app/hk/posts/${personal}/comments`, { body: 'x' })).status, 404);
  assert.equal((await a.get(`/api/app/hk/posts/${personal}/comments`)).status, 404);
  assert.equal((await new Client(app).post(`/api/app/hk/posts/${chatOnly}/like`, { on: true })).status, 401);
  void b;
});

test('страница HealKap: видна всем, меняет только владелец', async () => {
  const empty = (await new Client(app).get('/api/public/hk-page')).json;
  assert.equal(empty.about, ''); assert.deepEqual(empty.photos, []);
  assert.equal((await owner.put('/api/panel/hk/page', { about: 'О платформе', website: 'javascript:alert(1)', reason: 'Тест' })).json.error, 'bad_website');
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const up = await owner.upload('/api/panel/hk/media?name=a.png', png);
  assert.equal(up.status, 200);
  assert.equal((await owner.put('/api/panel/hk/page', { about: 'HealKap — медицинская платформа', address: 'Ереван, Абовяна 1', phone: '+37410000000', email: 'info@healk.site', website: 'https://healk.site', hours: 'Круглосуточно', photos: [up.json.id], reason: 'Тест' })).status, 200);
  const p = (await new Client(app).get('/api/public/hk-page')).json;
  assert.equal(p.about, 'HealKap — медицинская платформа'); assert.equal(p.address, 'Ереван, Абовяна 1'); assert.equal(p.photos.length, 1);
  assert.equal((await new Client(app).get(p.photos[0])).status, 200);
  assert.equal((await new Client(app).put('/api/panel/hk/page', { about: 'x', reason: 'Тест' })).status, 401);
  // убранное со страницы фото удаляется из базы
  assert.equal((await owner.put('/api/panel/hk/page', { photos: [], reason: 'Тест' })).status, 200);
  assert.equal((await db.query('SELECT 1 FROM hk_media WHERE id = $1', [up.json.id])).rowCount, 0);
  assert.equal((await new Client(app).get(p.photos[0])).status, 404);
});

test('аватарка HealKap: стандартная, своя, смена удаляет прежнюю', async () => {
  const anon = new Client(app);
  const def = await app.inject({ method: 'GET', url: '/api/public/hk-avatar' });
  assert.equal(def.statusCode, 302); assert.equal(def.headers.location, '/assets/icons/healkap-ava.jpg?v=3');
  const jpg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
  const a1 = (await owner.upload('/api/panel/hk/media?name=a.jpg', jpg)).json.id;
  assert.equal((await owner.put('/api/panel/hk/page', { avatar: a1, reason: 'Тест' })).status, 200);
  const r = await app.inject({ method: 'GET', url: '/api/public/hk-avatar' });
  assert.equal(r.statusCode, 200); assert.equal(r.headers['content-type'], 'image/jpeg'); assert.equal(r.headers.etag, `"${a1}"`);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/hk-avatar', headers: { 'if-none-match': `"${a1}"` } })).statusCode, 304);
  assert.equal((await owner.get('/api/panel/hk/page')).json.avatar, a1);
  const a2 = (await owner.upload('/api/panel/hk/media?name=b.jpg', jpg)).json.id;
  assert.equal((await owner.put('/api/panel/hk/page', { avatar: a2, reason: 'Тест' })).status, 200);
  assert.equal((await db.query('SELECT 1 FROM hk_media WHERE id = $1', [a1])).rowCount, 0, 'прежняя аватарка удалена из базы');
  assert.equal((await anon.put('/api/panel/hk/page', { avatar: a1, reason: 'Тест' })).status, 401);
});

test('лента в панели владельца: как у участников, лайк от HealKap, удаление поста из ленты', async () => {
  const a = await user('Feed Viewer');
  const p1 = await send(['feed'], { type: 'all' }, 'Пост для панели');
  const p2 = await send(['chat'], { type: 'all' }, 'Только в чат');
  let feed = (await owner.get('/api/panel/hk/feed')).json;
  assert.ok(feed.some((p) => p.id === p1)); assert.ok(!feed.some((p) => p.id === p2), 'в ленте только публикации для ленты');
  const before = feed.find((p) => p.id === p1);
  assert.equal(before.liked_hk, false);

  assert.deepEqual((await owner.post(`/api/panel/hk/posts/${p1}/like`, { on: true })).json, { likes: before.likes + 1, liked: true });
  assert.deepEqual((await owner.post(`/api/panel/hk/posts/${p1}/like`, { on: true })).json, { likes: before.likes + 1, liked: true }, 'повторный лайк не считается');
  assert.equal((await a.get('/api/app/hk/feed')).json.find((p) => p.id === p1).likes, before.likes + 1, 'участники видят лайк HealKap в счётчике');
  assert.equal((await owner.post(`/api/panel/hk/posts/${p2}/like`, { on: true })).status, 404);
  assert.equal((await a.post(`/api/panel/hk/posts/${p1}/like`, { on: true })).status, 401, 'участник приложения не может лайкать от HealKap');

  // удаление из ленты — у всех
  assert.equal((await owner.post(`/api/panel/hk/messages/${p1}/hide`, { reason: 'Удалено из ленты' })).status, 200);
  assert.ok(!(await owner.get('/api/panel/hk/feed')).json.some((p) => p.id === p1));
  assert.ok(!(await a.get('/api/app/hk/feed')).json.some((p) => p.id === p1));
  assert.deepEqual((await owner.post(`/api/panel/hk/posts/${p1}/like`, { on: false })).json.liked, false);
});

test('удаление поста насовсем: пост и всё связанное стирается из базы, в журнале остаётся запись', async () => {
  const a = await user('Del Viewer');
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const mid = (await owner.upload('/api/panel/hk/media?name=d.png', png)).json.id;
  const msg = { channels: ['feed', 'chat'], body: 'Удалю насовсем', mediaIds: [mid], location: null, audience: { type: 'all' } };
  const pv = await owner.post('/api/panel/hk/messages/preview', msg);
  const id = (await owner.post('/api/panel/hk/messages', { ...msg, confirm: true, confirmToken: pv.json.confirmToken })).json.id;
  await a.post(`/api/app/hk/posts/${id}/like`, { on: true }); await owner.post(`/api/panel/hk/posts/${id}/like`, { on: true });
  await a.post(`/api/app/hk/posts/${id}/comments`, { body: 'Комментарий' }); await a.post('/api/app/hk/posts/views', { ids: [id] });
  await owner.post(`/api/panel/hk/messages/${id}/hide`, { reason: 'Сначала скрыт' });

  assert.equal((await owner.post(`/api/panel/hk/messages/${id}/delete`, { reason: '' })).status, 400, 'нужна причина');
  assert.equal((await a.post(`/api/panel/hk/messages/${id}/delete`, { reason: 'Чужой' })).status, 401);
  { const r = await owner.post(`/api/panel/hk/messages/${id}/delete`, { reason: 'Удалить насовсем' }); assert.equal(r.status, 200, JSON.stringify(r.json)); }
  for (const t of ['hk_post_likes', 'hk_post_admin_likes', 'hk_post_views', 'hk_post_comments', 'hk_deliveries', 'hk_post_hidden', 'hk_post_media'])
    assert.equal((await db.query(`SELECT 1 FROM ${t} WHERE post_id = $1`, [id])).rowCount, 0, t);
  assert.equal((await db.query('SELECT 1 FROM hk_posts WHERE id = $1', [id])).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM hk_media WHERE id = $1', [mid])).rowCount, 0, 'вложение стёрто');
  assert.ok(!(await a.get('/api/app/hk/feed')).json.some((p) => p.id === id));
  assert.ok(!(await a.get('/api/app/hk/inbox')).json.some((p) => p.id === id));
  assert.ok(!(await owner.get('/api/panel/hk/messages')).json.some((p) => p.id === id));
  const log = (await db.query(`SELECT reason, before FROM audit_log WHERE action = 'hk.post.delete' AND target_id = $1`, [id])).rows[0];
  assert.equal(log.reason, 'Удалить насовсем'); assert.equal(log.before.text, 'Удалю насовсем');
  assert.equal((await owner.post(`/api/panel/hk/messages/${id}/delete`, { reason: 'Ещё раз' })).status, 404);
});

test('комментарии: ответы и лайки (участники и HealKap), удаление поста стирает и их', async () => {
  const a = await user('Sargsyan Lilit'), b = await user('Hakobyan Aram');
  const id = await send(['feed'], { type: 'all' }, 'Пост для ответов');
  const c1 = (await a.post(`/api/app/hk/posts/${id}/comments`, { body: 'Вопрос' })).json.id;
  const r1 = await b.post(`/api/app/hk/posts/${id}/comments`, { body: 'Ответ', replyTo: c1 });
  assert.equal(r1.status, 200);
  assert.equal((await owner.post(`/api/panel/hk/posts/${id}/comments`, { body: 'Ответ HealKap', replyTo: c1 })).status, 200);
  const other = await send(['feed'], { type: 'all' }, 'Другой пост');
  assert.equal((await a.post(`/api/app/hk/posts/${other}/comments`, { body: 'x', replyTo: c1 })).status, 400, 'ответ только в том же посте');

  assert.deepEqual((await b.post(`/api/app/hk/comments/${c1}/like`, { on: true })).json, { likes: 1, liked: true });
  assert.deepEqual((await b.post(`/api/app/hk/comments/${c1}/like`, { on: true })).json, { likes: 1, liked: true }, 'повторный лайк не считается');
  assert.deepEqual((await owner.post(`/api/panel/hk/comments/${c1}/like`, { on: true })).json, { likes: 2, liked: true });
  const list = (await a.get(`/api/app/hk/posts/${id}/comments`)).json;
  const q = list.find((c) => c.id === c1), ans = list.find((c) => c.body === 'Ответ'), hk = list.find((c) => c.author.hk);
  assert.deepEqual([q.likes, q.liked, q.likedHk], [2, false, true]);
  assert.equal(ans.replyTo, c1); assert.ok(/Lilit/.test(ans.replyName));
  assert.equal(hk.replyTo, c1);
  assert.equal(q.author.id, undefined, 'id пациента в приложение не уходит');
  assert.equal(q.author.page, false);
  assert.deepEqual((await b.post(`/api/app/hk/comments/${c1}/like`, { on: false })).json, { likes: 1, liked: false });

  // Свой комментарий удалён — ответы остаются, лайки стёрты.
  await a.post(`/api/app/hk/comments/${c1}/delete`);
  const after1 = (await b.get(`/api/app/hk/posts/${id}/comments`)).json;
  assert.equal(after1.length, 2); assert.ok(after1.every((c) => c.replyTo === null));
  assert.equal((await db.query('SELECT count(*)::int n FROM hk_comment_likes WHERE comment_id = $1', [c1])).rows[0].n, 0);

  const c2 = (await a.post(`/api/app/hk/posts/${id}/comments`, { body: 'Ещё' })).json.id;
  await b.post(`/api/app/hk/comments/${c2}/like`, { on: true });
  assert.equal((await owner.post(`/api/panel/hk/messages/${id}/delete`, { reason: 'Тест удаления' })).status, 200);
  assert.equal((await db.query('SELECT count(*)::int n FROM hk_comment_likes WHERE comment_id = $1', [c2])).rows[0].n, 0);
});

test('лента за всё время: новый пользователь видит все старые посты, порциями до самого первого', async () => {
  const ids = [];
  for (let i = 1; i <= 5; i++) ids.push(await send(['feed'], { type: 'all' }, 'Старый пост ' + i));
  const late = await user('Late Comer'); // зарегистрировался после всех публикаций
  const seen = [];
  let before = null;
  for (let guard = 0; guard < 20; guard++) {
    const page = (await late.get('/api/app/hk/feed?limit=2' + (before ? '&before=' + encodeURIComponent(before) : ''))).json;
    assert.ok(page.length <= 2);
    seen.push(...page.map((p) => p.id));
    if (page.length < 2) break;
    before = page[page.length - 1].created_at;
  }
  assert.equal(new Set(seen).size, seen.length, 'без повторов');
  for (const id of ids) assert.ok(seen.includes(id), 'старый пост виден новому пользователю');
  assert.equal(seen.at(-1) !== undefined, true);
});

test('неиспользованные вложения HealKap стираются через 7 дней, занятые остаются', async () => {
  const { purgeUnusedHkMedia } = await import('../src/routes/hk-messages.js');
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const up = async () => (await owner.upload('/api/panel/hk/media?name=u.png', png)).json.id;
  const has = async (id) => (await db.query('SELECT 1 FROM hk_media WHERE id = $1', [id])).rowCount === 1;
  const [unused, fresh, inPost, ava, photo] = [await up(), await up(), await up(), await up(), await up()];
  const msg = { channels: ['chat'], body: 'С вложением', mediaIds: [inPost], location: null, audience: { type: 'all' } };
  const pv = await owner.post('/api/panel/hk/messages/preview', msg);
  assert.equal((await owner.post('/api/panel/hk/messages', { ...msg, confirm: true, confirmToken: pv.json.confirmToken })).status, 200);
  assert.equal((await owner.put('/api/panel/hk/page', { avatar: ava, photos: [photo], reason: 'Тест' })).status, 200);
  await db.query(`UPDATE hk_media SET created_at = now() - interval '8 days' WHERE id <> $1`, [fresh]);

  assert.equal(await purgeUnusedHkMedia(db), 1);
  assert.equal(await has(unused), false, 'неотправленное стёрто');
  for (const [id, what] of [[fresh, 'свежее'], [inPost, 'в публикации'], [ava, 'аватарка'], [photo, 'фото страницы']]) assert.equal(await has(id), true, what);
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'hk.media_purge_auto'`)).rows[0].n, 1);
  assert.equal(await purgeUnusedHkMedia(db), 0, 'повторно стирать нечего');
});

test('уведомления строками: имя отдельно от текста, фото автора только тем, кому оно и так видно, картинка поста', async () => {
  const doc = await user('Orlov Petr'), anna = await user('Ivanova Anna');
  const id = async (c) => (await c.get('/api/app/me')).json.id;
  const d = await id(doc), a = await id(anna);
  await db.query(`UPDATE users SET role = 'doctor' WHERE id = $1`, [d]);
  await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1, 'doctor', true) ON CONFLICT (user_id) DO UPDATE SET published = true`, [d]);
  await db.query(`INSERT INTO user_avatars(user_id, mime, data) VALUES($1, 'image/png', $2)`, [a, Buffer.from('x')]);
  const post = (await db.query(`INSERT INTO hk_posts(channels, body, audience, recipients, author_id) VALUES('{feed}', 'Пост', '{"type":"all"}', 0, $1) RETURNING id`, [d])).rows[0].id;
  const media = (await db.query(`INSERT INTO hk_media(kind, mime, name, size, data) VALUES('image', 'image/png', 'p', 1, 'x') RETURNING id`)).rows[0].id;
  await db.query('INSERT INTO hk_post_media(post_id, media_id, pos) VALUES($1,$2,0)', [post, media]);
  assert.equal((await anna.post(`/api/app/hk/posts/${post}/like`, { on: true })).status, 200);
  const list = async (lang = 'ru') => (await doc.get('/api/app/notifications?lang=' + lang)).json.items;
  let n = (await list()).find((x) => x.kind === 'post_like');
  assert.deepEqual([n.who, n.what, n.rest, n.avatar, n.pic], ['Anna', 'нравится ваш пост', '', null, '/api/app/hk/media/' + media], 'у лайка пациента только имя');
  assert.equal((await list('en')).find((x) => x.kind === 'post_like').what, 'liked your post');
  assert.equal((await anna.post(`/api/app/hk/posts/${post}/comments`, { body: 'Спасибо' })).status, 200);
  n = (await list()).find((x) => x.kind === 'post_comment');
  assert.deepEqual([n.who, n.what, n.rest], ['Anna', 'новый комментарий к вашему посту', 'Спасибо']);
  assert.match(n.avatar, /^\/api\/app\/user-avatar\//, 'фото под комментарием видят все');
  // Старое уведомление без автора: заголовок и текст, как раньше.
  await db.query(`INSERT INTO notifications(user_id, kind, title, body) VALUES($1, 'appt_new', 'Новая запись', 'Иван · 24 дек., 14:30')`, [d]);
  n = (await list()).find((x) => x.kind === 'appt_new');
  assert.deepEqual([n.who, n.what, n.rest, n.avatar, n.pic], [null, 'Новая запись', 'Иван · 24 дек., 14:30', null, null]);
});

test('форма фото: лента знает её до загрузки, поворот из камеры учтён', async () => {
  const { ratioOf } = await import('../src/image-ratio.js');
  const sof = (w, h) => Buffer.from([0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const exif = (o) => { const t = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]), n = 8 + t.length; return Buffer.concat([Buffer.from([0xff, 0xe1, n >> 8, n & 255]), Buffer.from('Exif\0\0'), t]); };
  const jpg = (w, h, o) => Buffer.concat([Buffer.from([0xff, 0xd8]), o ? exif(o) : Buffer.alloc(0), sof(w, h)]);
  assert.equal(ratioOf(jpg(1600, 900)), 1.778);
  assert.equal(ratioOf(jpg(1600, 1200, 1)), 1.333);
  assert.equal(ratioOf(jpg(1600, 1200, 6)), 0.75, 'снимок на боку');
  for (const b of [Buffer.alloc(0), Buffer.from('не фото'), jpg(1600, 900).subarray(0, 9), jpg(0, 900)]) assert.equal(ratioOf(b), null);

  const id = await send(['feed'], { type: 'all' }, 'С фото'), c = await user('Photo Viewer');
  const m = (await db.query(`INSERT INTO hk_media(kind, mime, name, size, data) VALUES('image','image/jpeg','f.jpg',1,$1) RETURNING id`, [jpg(1600, 900)])).rows[0].id;
  await db.query('INSERT INTO hk_post_media(post_id, media_id, pos) VALUES($1,$2,0)', [id, m]);
  for (let i = 0; i < 2; i++) assert.equal((await c.get('/api/app/hk/feed')).json.find((p) => p.id === id).media[0].ratio, 1.778);
  assert.equal((await c.get('/api/app/hk/posts/' + id)).json.media[0].ratio, 1.778);
  assert.equal((await owner.get('/api/panel/hk/feed')).json.find((p) => p.id === id).media[0].ratio, 1.778);
});
