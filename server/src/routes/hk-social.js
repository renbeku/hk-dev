// Публикации HealKap в ленте как обычные посты: лайки, комментарии, просмотры. И страница HealKap (о платформе, контакты, фото).
// Пишут и лайкают участники приложения; владелец в панели видит комментарии, скрывает их и отвечает от имени HealKap.
import { hkMediaClass, readMirroredBlob, copyBlobIfEnabled, rehydrateBlob } from '../blob-storage.js';
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { AVATAR_URL, PANEL_PHOTO } from './app-avatar.js';
import { ORG } from '../org.js';
import { notify } from '../notify.js';
import { withRatio } from '../image-ratio.js';
import { DEMO, pubName } from '../names.js';
import { demoLike, demoOnly, demoPost, demoViews } from '../demo-content.js';
import { historyQuery, historyStamp, historyPage, historyResult } from '../history-page.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { schema: { params: { type: 'object', properties: { id: uuid } } } };
const PAGE_KEYS = ['about', 'address', 'phone', 'email', 'website', 'hours'];
const MAX_PHOTOS = 12;
export const HK_AVATAR = '/api/public/hk-avatar';

/** Пост виден человеку в ленте: он в ленте, не скрыт и адресован всем (или лично ему). Пост врача или медцентра виден, пока автор активен и никто из двоих не заблокировал другого. */
export const VISIBLE = (p, uid) => `'feed' = ANY(${p}.channels) AND NOT EXISTS (SELECT 1 FROM hk_post_hidden h WHERE h.post_id = ${p}.id)
  AND (${p}.audience->>'type' = 'all' OR EXISTS (SELECT 1 FROM hk_deliveries d WHERE d.post_id = ${p}.id AND d.user_id = ${uid}))
  AND (${p}.author_id IS NULL OR (EXISTS (SELECT 1 FROM users au WHERE au.id = ${p}.author_id AND au.status = 'active' AND au.is_open) AND NOT EXISTS (SELECT 1 FROM clinics ac WHERE ac.user_id = ${p}.author_id AND ac.status <> 'active')
    AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_id = ${p}.author_id AND ub.blocked_id = ${uid}) OR (ub.blocker_id = ${uid} AND ub.blocked_id = ${p}.author_id))))`;
/** Счётчики поста; $2 — id человека (или NULL для панели). */
export const COUNTS = (p) => `
  ((SELECT count(*)::int FROM hk_post_likes l WHERE l.post_id = ${p}.id) + (SELECT count(*)::int FROM hk_post_admin_likes a WHERE a.post_id = ${p}.id)) AS likes,
  EXISTS (SELECT 1 FROM hk_post_likes l WHERE l.post_id = ${p}.id AND l.user_id = $2) AS liked,
  (SELECT count(*)::int FROM hk_post_comments c LEFT JOIN users cu ON cu.id = c.user_id WHERE c.post_id = ${p}.id AND NOT c.hidden AND (c.from_hk OR cu.status = 'active')) AS comments,
  (SELECT count(*)::int FROM hk_post_views v WHERE v.post_id = ${p}.id) AS views`;

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const owner = (o = {}) => app.panel({ owner: true, ...o });
  const visible = async (q, postId, uid) => (await q.query(`SELECT 1 FROM hk_posts p WHERE p.id = $1 AND ${VISIBLE('p', '$2')}`, [postId, uid])).rowCount > 0;
  const counts = async (q, postId, uid) => (await q.query(`SELECT ${COUNTS('p')} FROM hk_posts p WHERE p.id = $1`, [postId, uid])).rows[0];
  const ini = (n) => String(n || '?').replace(DEMO, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  // Комментарии поста. $3 — кто смотрит (для отметки «я лайкнул»): участник приложения или администратор панели.
  // Автор-врач или медцентр — публичная страница: отдаём его id, чтобы по аве и имени открывалась страница.
  // Пациенты и администраторы публичных страниц не имеют: их id в приложение не уходит.
  const commentsOf = async (q, postId, uid, withHidden = false, viewer = uid, query = {}) => {
    const paged = query.paged === true, page = paged ? historyPage(query, 100) : null;
    const params = [postId, withHidden, viewer || null];
    if (paged) params.push(page.at, page.id, page.limit + 1);
    const rows = (await q.query(
    `SELECT c.id, c.body, c.created_at, c.from_hk, c.hidden, c.user_id, c.reply_to, u.display_name, u.role, ${AVATAR_URL('u')} AS avatar_url,
            (SELECT count(*)::int FROM hk_comment_likes l WHERE l.comment_id = c.id) AS likes,
            EXISTS (SELECT 1 FROM hk_comment_likes l WHERE l.comment_id = c.id AND l.user_id = $3) AS liked,
            EXISTS (SELECT 1 FROM hk_comment_likes l WHERE l.comment_id = c.id AND l.from_hk) AS liked_hk,
            r.from_hk AS r_hk, ru.display_name AS r_name, ru.role AS r_role, ${historyStamp('c')} AS history_at
       FROM hk_post_comments c LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN hk_post_comments r ON r.id = c.reply_to LEFT JOIN users ru ON ru.id = r.user_id
      WHERE c.post_id = $1 AND ($2 OR NOT c.hidden) AND (c.from_hk OR u.status = 'active')
       ${paged ? 'AND ($4::timestamptz IS NULL OR (c.created_at,c.id) < ($4::timestamptz,$5::uuid)) ORDER BY c.created_at DESC,c.id DESC LIMIT $6' : 'ORDER BY c.created_at,c.id LIMIT 500'}`, params)).rows;
    const slice = paged ? historyResult(rows, page.limit) : {items: rows};
    const items = (paged ? slice.items.reverse() : slice.items).map((c) => {
      const pub = c.role === 'doctor' || c.role === 'clinic';
      // В приложении: врач — «Dr Имя Фамилия», пациент — только имя. Панель видит полное имя.
      const nm = withHidden ? c.display_name : pubName(c.display_name, c.role), rn = withHidden ? c.r_name : pubName(c.r_name, c.r_role);
      return { id: c.id, body: c.body, createdAt: c.created_at, hidden: withHidden ? c.hidden : undefined, mine: !!uid && c.user_id === uid,
        likes: c.likes, liked: c.liked, likedHk: c.liked_hk, replyTo: c.reply_to || null, replyName: c.reply_to ? (c.r_hk ? 'HealKap' : rn || 'Участник') : null,
        author: c.from_hk ? { hk: true, name: 'HealKap' } : { name: nm || 'Участник', initials: ini(nm), role: c.role, avatar: c.avatar_url || null, id: withHidden || pub ? c.user_id : undefined, page: pub } };
    });
    if (!paged) return items;
    const total = (await q.query(`SELECT count(*)::int AS n FROM hk_post_comments c LEFT JOIN users u ON u.id=c.user_id
      WHERE c.post_id=$1 AND ($2 OR NOT c.hidden) AND (c.from_hk OR u.status='active')`, [postId, withHidden])).rows[0].n;
    return { items, total, next: slice.next };
  };
  // Ответ возможен только на видимый комментарий того же поста.
  const replyTarget = async (q, postId, replyTo) => {
    if (!replyTo) return null;
    if (!(await q.query('SELECT 1 FROM hk_post_comments WHERE id = $1 AND post_id = $2 AND NOT hidden', [replyTo, postId])).rowCount) throw new HttpError(400, 'bad_reply');
    return replyTo;
  };
  const likeComment = async (q, cid, uid, on, fromHk) => {
    if (on) await q.query('INSERT INTO hk_comment_likes(comment_id, user_id, from_hk) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [cid, uid, fromHk]);
    else await q.query('DELETE FROM hk_comment_likes WHERE comment_id = $1 AND user_id = $2', [cid, uid]);
    const r = (await q.query('SELECT count(*)::int AS likes, bool_or(user_id = $2) AS liked FROM hk_comment_likes WHERE comment_id = $1', [cid, uid])).rows[0];
    return { likes: r.likes, liked: !!r.liked };
  };

  // ---- Уведомления автору поста ----
  // Автор поста (врач или медцентр), пока пост виден ему самому. У постов HealKap автора нет.
  const authorOf = async (q, postId) => (await q.query(`SELECT p.author_id FROM hk_posts p WHERE p.id = $1 AND p.author_id IS NOT NULL AND ${VISIBLE('p', 'p.author_id')}`, [postId])).rows[0]?.author_id;
  // Лайки поста собираются в одно уведомление «Анна и ещё 4». Пока оно не прочитано, меняется текст без нового push.
  // Каждый человек попадает сюда один раз: снял лайк и поставил снова, автора это не беспокоит.
  const likeNotice = (postId, uid, name) => tx(db, async (q) => {
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['post_like:' + postId]);
    const to = await authorOf(q, postId);
    if (!to || to === uid) return;
    if (!(await q.query('INSERT INTO hk_post_like_notices(post_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [postId, uid])).rowCount) return;
    const more = (await q.query(`SELECT (SELECT count(*)::int FROM hk_post_likes WHERE post_id = $1 AND user_id NOT IN ($2, $3)) + (SELECT count(*)::int FROM hk_post_admin_likes WHERE post_id = $1 AND admin_id <> $2) AS n`, [postId, uid, to])).rows[0].n;
    const body = more ? `${name} и ещё ${more}` : name, open = 'post:' + postId;
    if ((await q.query(`UPDATE notifications SET body = $3, who = $3, actor_id = $4, created_at = now() WHERE user_id = $1 AND kind = 'post_like' AND open = $2 AND read_at IS NULL`, [to, open, body, name === 'HealKap' ? null : uid])).rowCount) return;
    await q.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'post_like' AND open = $2`, [to, open]);   // прочитанное прежнее заменяет новое
    await notify(q, app, to, { kind: 'post_like', title: 'Ваш пост понравился', body, open, actor: name === 'HealKap' ? null : uid, who: body, post: postId });
  });
  // Новый комментарий: тому, кому ответили, и автору поста. Один человек получает одно уведомление, о своих действиях никто не получает.
  const commentNotice = async (q, { postId, id, uid, name, body, replyTo }) => {
    const text = `${name}: ${body.slice(0, 140)}`, open = `post:${postId}:${id}`;
    const to = replyTo && (await q.query('SELECT user_id FROM hk_post_comments WHERE id = $1 AND NOT from_hk', [replyTo])).rows[0]?.user_id;
    if (to && to !== uid) await notify(q, app, to, { kind: 'comment_reply', title: 'Ответ на ваш комментарий', body: text, open, actor: uid, who: name, post: postId });
    const author = await authorOf(q, postId);
    if (author && author !== uid && author !== to) await notify(q, app, author, { kind: 'post_comment', title: 'Новый комментарий к вашему посту', body: text, open, actor: uid, who: name, post: postId });
  };
  const nameOf = (u) => pubName(u.display_name, u.role) || 'Пользователь';

  // ---- Приложение ----
  app.post('/app/hk/posts/:id/like', { preHandler: auth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { ...idParams.schema, body: { type: 'object', required: ['on'], properties: { on: { type: 'boolean' } } } } }, async (req) => {
    const uid = req.auth.user.id, own = await demoLike(db, req.params.id, uid, req.body.on);
    if (own) return own;
    if (!(await visible(db, req.params.id, uid))) throw new HttpError(404, 'not_found');
    if (req.body.on) {
      if ((await db.query('INSERT INTO hk_post_likes(post_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.params.id, uid])).rowCount) await likeNotice(req.params.id, uid, nameOf(req.auth.user));
    }
    else await db.query('DELETE FROM hk_post_likes WHERE post_id = $1 AND user_id = $2', [req.params.id, uid]);
    const c = await counts(db, req.params.id, uid);
    return { likes: c.likes, liked: c.liked };
  });
  // Просмотр засчитывается один раз от человека, когда пост показался на экране.
  app.post('/app/hk/posts/views', { preHandler: auth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', maxItems: 50, uniqueItems: true, items: uuid } } } } }, async (req) => {
    const uid = req.auth.user.id;
    await db.query(`INSERT INTO hk_post_views(post_id, user_id) SELECT p.id, $2 FROM hk_posts p WHERE p.id = ANY($1::uuid[]) AND ${VISIBLE('p', '$2')} ON CONFLICT DO NOTHING`, [req.body.ids, uid]);
    await demoViews(db, req.body.ids, uid);
    return { ok: true };
  });
  app.get('/app/hk/posts/:id/comments', { preHandler: auth(), schema: { ...idParams.schema, querystring: historyQuery } }, async (req) => {
    const uid = req.auth.user.id;
    if (await demoPost(db, req.params.id, uid)) return req.query.paged ? { items: [], total: 0, next: null } : [];
    if (!(await visible(db, req.params.id, uid))) throw new HttpError(404, 'not_found');
    return commentsOf(db, req.params.id, uid, false, uid, req.query);
  });
  app.post('/app/hk/posts/:id/comments', { preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { ...idParams.schema, body: { type: 'object', required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 1000 }, replyTo: { ...uuid, nullable: true } } } } }, async (req) => {
    const uid = req.auth.user.id, body = req.body.body.replace(/\u0000/g, '').trim();
    if (!body) throw new HttpError(400, 'empty_comment');
    demoOnly(req.params.id);
    if (!(await visible(db, req.params.id, uid))) throw new HttpError(404, 'not_found');
    const replyTo = await replyTarget(db, req.params.id, req.body.replyTo);
    const r = await tx(db, async (q) => {
      const c = (await q.query('INSERT INTO hk_post_comments(post_id, user_id, body, reply_to) VALUES($1,$2,$3,$4) RETURNING id', [req.params.id, uid, body, replyTo])).rows[0];
      await commentNotice(q, { postId: req.params.id, id: c.id, uid, name: nameOf(req.auth.user), body, replyTo });
      return c;
    });
    return { id: r.id, comments: (await counts(db, req.params.id, uid)).comments };
  });
  app.post('/app/hk/comments/:id/like', { preHandler: auth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { ...idParams.schema, body: { type: 'object', required: ['on'], properties: { on: { type: 'boolean' } } } } }, async (req) => {
    const uid = req.auth.user.id;
    const c = (await db.query('SELECT post_id FROM hk_post_comments WHERE id = $1 AND NOT hidden', [req.params.id])).rows[0];
    if (!c || !(await visible(db, c.post_id, uid))) throw new HttpError(404, 'not_found');
    return likeComment(db, req.params.id, uid, req.body.on, false);
  });
  // Свой комментарий человек удаляет сам — из базы полностью.
  app.post('/app/hk/comments/:id/delete', { preHandler: auth(), ...idParams }, async (req) => {
    const r = (await db.query('DELETE FROM hk_post_comments WHERE id = $1 AND user_id = $2 RETURNING post_id', [req.params.id, req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return { ok: true, comments: (await counts(db, r.post_id, req.auth.user.id)).comments };
  });

  // ---- Страница HealKap: видна всем, редактирует владелец ----
  const page = async (q) => (await q.query(`SELECT value FROM platform_settings WHERE key = 'hk_page'`)).rows[0]?.value || {};
  app.get('/public/hk-page', async (req, reply) => {
    const p = await page(db);
    const posts = (await db.query(`SELECT count(*)::int n FROM hk_posts p WHERE 'feed' = ANY(p.channels) AND p.author_id IS NULL AND p.audience->>'type' = 'all' AND NOT EXISTS (SELECT 1 FROM hk_post_hidden h WHERE h.post_id = p.id)`)).rows[0].n;
    reply.header('Cache-Control', 'no-cache');
    return { ...Object.fromEntries(PAGE_KEYS.map((k) => [k, p[k] || ''])), avatar: HK_AVATAR, photos: (p.photos || []).map((id) => `/api/public/hk-page/photo/${id}`), posts };
  });
  // Аватарка HealKap: своя (загружена владельцем) или стандартная. Один адрес для всех мест приложения;
  // ETag = id фото, поэтому после смены аватарки телефоны сразу получают новую.
  app.get('/public/hk-avatar', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
    const load = async () => {const id=(await page(db)).avatar;return id?(await db.query(`SELECT t.id,t.mime,t.data,t.storage_object_id,${hkMediaClass('t')} AS storage_class FROM hk_media t WHERE t.id = $1 AND t.kind = 'image'`,[id])).rows[0]:null;};
    const m=await readMirroredBlob(db,app.objectStorage,'hk_media',load);
    if (!m) return reply.header('Cache-Control', 'no-cache').redirect('/assets/icons/healkap-ava.jpg?v=3');
    const etag = `"${m.id}"`;
    reply.header('ETag', etag).header('Cache-Control', 'no-cache').header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox");
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.header('Content-Type', m.mime).send(m.data);
  });
  app.get('/public/hk-page/photo/:id', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } }, ...idParams }, async (req, reply) => {
    const load=async()=>{if(!((await page(db)).photos || []).includes(req.params.id))return null;return (await db.query(`SELECT t.id,t.mime,t.data,t.storage_object_id,${hkMediaClass('t')} AS storage_class FROM hk_media t WHERE t.id = $1 AND t.kind = 'image'`,[req.params.id])).rows[0];};
    const m=await readMirroredBlob(db,app.objectStorage,'hk_media',load);
    if (!m) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', m.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'public, max-age=3600').send(m.data);
  });
  app.get('/panel/hk/page', { preHandler: owner() }, async () => {
    const p = await page(db);
    return { ...Object.fromEntries(PAGE_KEYS.map((k) => [k, p[k] || ''])), avatar: p.avatar || null, photos: p.photos || [] };
  });
  const s = (max) => ({ type: 'string', maxLength: max });
  app.put('/panel/hk/page', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['reason'], additionalProperties: false, properties: {
    about: s(3000), address: s(200), phone: s(40), email: s(120), website: s(200), hours: s(200), reason: s(500),
    avatar: { anyOf: [uuid, { type: 'null' }] },
    photos: { type: 'array', maxItems: MAX_PHOTOS, uniqueItems: true, items: uuid } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    const site = (req.body.website || '').trim();
    if (site && !/^https?:\/\/[^\s<>"]+$/i.test(site)) throw new HttpError(400, 'bad_website');
    // A feed-only picture reused as a platform photo must be rehydrated before
    // adding a cross-class reference. The old immutable object is retained.
    const beforeOutside=await page(db);
    const chosen=[...new Set([...(req.body.photos??beforeOutside.photos??[]),...(req.body.avatar===undefined?(beforeOutside.avatar?[beforeOutside.avatar]:[]):req.body.avatar?[req.body.avatar]:[])])];
    if(chosen.length){
      const {rows}=await db.query('SELECT id FROM hk_media WHERE id=ANY($1::uuid[]) AND data IS NULL',[chosen]);
      for(const {id} of rows)await rehydrateBlob(db,app.objectStorage,'hk_media',id);
    }
    const mediaIds=[];
    const result=await tx(db, async (q) => {
      const before = await page(q);
      const photos = req.body.photos ?? before.photos ?? [];
      const avatar = req.body.avatar !== undefined ? req.body.avatar : (before.avatar || null);
      const media = [...photos, ...(avatar ? [avatar] : [])];
      mediaIds.push(...new Set(media));
      if (media.length) {
        const locked=(await q.query(`SELECT id,data IS NULL AS external_only FROM hk_media WHERE id=ANY($1::uuid[]) AND kind='image' ORDER BY id FOR UPDATE`,[media])).rows;
        if(locked.length!==new Set(media).size)throw new HttpError(400,'bad_media');
        if(locked.some(r=>r.external_only))throw new HttpError(409,'content_changed');
      }
      const value = { ...Object.fromEntries(PAGE_KEYS.map((k) => [k, (req.body[k] ?? before[k] ?? '').replace(/\u0000/g, '').trim()])), avatar, photos };
      await q.query(`INSERT INTO platform_settings(key, value, updated_by, updated_at) VALUES('hk_page', $1, $2, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [value, req.auth.user.id]);
      // Убранные со страницы фото удаляем из базы (если они больше нигде не используются).
      const gone = [...(before.photos || []), ...(before.avatar ? [before.avatar] : [])].filter((id) => !media.includes(id));
      if (gone.length) await q.query(`DELETE FROM hk_media m WHERE id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM hk_post_media pm WHERE pm.media_id = m.id)`, [gone]);
      await audit(q, { req, action: 'hk.page.update', targetType: 'setting', targetId: 'hk_page', after: { ...value, about: value.about.slice(0, 300) }, reason });
      return { ok: true };
    });
    for(const id of mediaIds)await copyBlobIfEnabled(app,req,'hk_media',id);
    return result;
  });

  // ---- Комментарии в панели: все (и скрытые), скрыть/вернуть, ответить от имени HealKap ----
  app.get('/panel/hk/posts/:id/comments', { preHandler: owner(), schema: { ...idParams.schema, querystring: historyQuery } }, async (req) => commentsOf(db, req.params.id, null, true, req.auth.user.id, req.query));
  app.post('/panel/hk/posts/:id/comments', { preHandler: owner(), schema: { ...idParams.schema, body: { type: 'object', required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 1000 }, replyTo: { ...uuid, nullable: true } } } } }, async (req) => {
    const body = req.body.body.replace(/\u0000/g, '').trim();
    if (!body) throw new HttpError(400, 'empty_comment');
    return tx(db, async (q) => {
      if (!(await q.query(`SELECT 1 FROM hk_posts WHERE id = $1 AND 'feed' = ANY(channels)`, [req.params.id])).rowCount) throw new HttpError(404, 'not_found');
      const replyTo = await replyTarget(q, req.params.id, req.body.replyTo);
      const r = (await q.query('INSERT INTO hk_post_comments(post_id, from_hk, body, reply_to) VALUES($1,true,$2,$3) RETURNING id', [req.params.id, body, replyTo])).rows[0];
      await audit(q, { req, action: 'hk.comment.reply', targetType: 'hk_post', targetId: req.params.id, after: { comment: r.id, text: body.slice(0, 300) }, reason: 'hk_comment' });
      await commentNotice(q, { postId: req.params.id, id: r.id, uid: null, name: 'HealKap', body, replyTo });
      return { id: r.id };
    });
  });
  for (const [name, hidden] of [['hide', true], ['restore', false]]) {
    app.post(`/panel/hk/comments/:id/${name}`, { preHandler: owner(), schema: { ...idParams.schema, body: { type: 'object', required: ['reason'], properties: { reason: s(500) } } } }, async (req) => {
      const reason = validateReason(req.body.reason);
      return tx(db, async (q) => {
        const r = (await q.query('UPDATE hk_post_comments SET hidden = $2 WHERE id = $1 RETURNING post_id, user_id, from_hk', [req.params.id, hidden])).rows[0];
        if (!r) throw new HttpError(404, 'not_found');
        if (hidden && r.user_id && !r.from_hk) await notify(q, app, r.user_id, { kind: 'comment_hidden', title: 'HealKap скрыл комментарий', body: 'Причина: ' + reason, open: 'feed' });
        await audit(q, { req, action: `hk.comment.${name}`, targetType: 'hk_comment', targetId: req.params.id, reason });
        return { ok: true };
      });
    });
  }
  // ---- Лента в панели: как её видят участники (без скрытых публикаций), с лайком от имени HealKap ----
  const adminCounts = async (q, postId, adminId) => (await q.query(
    `SELECT ${COUNTS('p').replace('AND l.user_id = $2', 'AND false')}, EXISTS (SELECT 1 FROM hk_post_admin_likes a WHERE a.post_id = p.id AND a.admin_id = $2) AS liked_hk
       FROM hk_posts p WHERE p.id = $1`, [postId, adminId])).rows[0];
  app.get('/panel/hk/feed', { preHandler: owner() }, async (req) => (await withRatio(db, (await db.query(
    `SELECT p.id, p.body, p.location, p.created_at, p.audience->>'type' AS audience, (SELECT json_build_object('id', a.id, 'name', a.display_name, 'role', a.role, 'org', ${ORG('a')}, 'avatar', ${PANEL_PHOTO('a')}) FROM users a WHERE a.id = p.author_id) AS author, ${COUNTS('p').replace('AND l.user_id = $2', 'AND false')},
            EXISTS (SELECT 1 FROM hk_post_admin_likes a WHERE a.post_id = p.id AND a.admin_id = $1) AS liked_hk,
            coalesce((SELECT json_agg(json_build_object('id', m.id, 'kind', m.kind, 'mime', m.mime, 'name', m.name, 'size', m.size) ORDER BY pm.pos)
                        FROM hk_post_media pm JOIN hk_media m ON m.id = pm.media_id WHERE pm.post_id = p.id), '[]') AS media
       FROM hk_posts p WHERE 'feed' = ANY(p.channels) AND NOT EXISTS (SELECT 1 FROM hk_post_hidden h WHERE h.post_id = p.id) 
      ORDER BY p.created_at DESC LIMIT 50`, [req.auth.user.id])).rows)).map(({ liked, ...r }) => r));
  app.post('/panel/hk/posts/:id/like', { preHandler: owner(), schema: { ...idParams.schema, body: { type: 'object', required: ['on'], properties: { on: { type: 'boolean' } } } } }, async (req) => {
    const aid = req.auth.user.id;
    if (!(await db.query(`SELECT 1 FROM hk_posts WHERE id = $1 AND 'feed' = ANY(channels)`, [req.params.id])).rowCount) throw new HttpError(404, 'not_found');
    if (req.body.on) {
      if ((await db.query('INSERT INTO hk_post_admin_likes(post_id, admin_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.params.id, aid])).rowCount) await likeNotice(req.params.id, aid, 'HealKap');
    }
    else await db.query('DELETE FROM hk_post_admin_likes WHERE post_id = $1 AND admin_id = $2', [req.params.id, aid]);
    const c = await adminCounts(db, req.params.id, aid);
    return { likes: c.likes, liked: c.liked_hk };
  });
  // Лайк комментария от имени HealKap.
  app.post('/panel/hk/comments/:id/like', { preHandler: owner(), schema: { ...idParams.schema, body: { type: 'object', required: ['on'], properties: { on: { type: 'boolean' } } } } }, async (req) => {
    if (!(await db.query('SELECT 1 FROM hk_post_comments WHERE id = $1', [req.params.id])).rowCount) throw new HttpError(404, 'not_found');
    return likeComment(db, req.params.id, req.auth.user.id, req.body.on, true);
  });
  // Свой ответ HealKap владелец удаляет полностью.
  app.post('/panel/hk/comments/:id/delete', { preHandler: owner(), ...idParams }, async (req) => {
    const r = (await db.query('DELETE FROM hk_post_comments WHERE id = $1 AND from_hk RETURNING post_id', [req.params.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'hk.comment.delete', targetType: 'hk_comment', targetId: req.params.id, reason: 'hk_comment' });
    return { ok: true };
  });
}
