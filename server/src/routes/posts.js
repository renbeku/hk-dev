import { readMirroredBlob, copyBlobIfEnabled, hkMediaClass, mirrorPublishedFeed } from '../blob-storage.js';
// Посты врачей и медцентров в ленте. Публиковать можно, если это позволяет подписка (возможность «feed.publish»).
// Пост сначала проверяет модератор. После одобрения он становится публикацией ленты (hk_posts с author_id): лайки, комментарии и просмотры общие.
import { SEEN, checkSeen, versionField } from '../seen.js';
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { ORG } from '../org.js';
import { notify } from '../notify.js';
import { sniff } from './hk-messages.js';

const uuid = { type: 'string', format: 'uuid' };
const byId = { params: { type: 'object', properties: { id: uuid } } };
const PHOTO_MAX = 2 * 1024 * 1024, PHOTOS = 10, WAITING = 5;

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const mod = () => app.panel({ perm: 'moderate' });

  /** Может ли аккаунт публиковать посты: { can, reason }. */
  async function state(q, id) {
    const u = (await q.query(`SELECT u.role, u.status, c.status AS clinic, hk_feature(u.id, 'feed.publish') = 'true'::jsonb AS plan FROM users u LEFT JOIN clinics c ON c.user_id = u.id WHERE u.id = $1`, [id])).rows[0];
    const reason = !u || !['doctor', 'clinic'].includes(u.role) ? 'not_pro' : u.status !== 'active' || (u.clinic && u.clinic !== 'active') ? 'account_inactive' : !u.plan ? 'not_in_plan' : null;
    return { can: !reason, reason };
  }
  const allow = async (q, id) => { const s = await state(q, id); if (!s.can) throw new HttpError(403, s.reason); };
  const sendPhoto = (reply, r) => reply.header('Content-Type', r.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, no-store').send(r.data);
  const PICS = `coalesce((SELECT json_agg(f.id ORDER BY f.pos) FROM user_post_photos f WHERE f.post_id = p.id), '[]') AS photos,
    coalesce((SELECT json_agg(m.media_id ORDER BY m.pos) FROM hk_post_media m WHERE m.post_id = p.post_id), '[]') AS media`;

  // ---- Автор: врач или медцентр ----
  app.get('/app/posts/my', { preHandler: auth() }, async (req) => {
    const id = req.auth.user.id, s = await state(db, id);
    if (s.reason === 'not_pro') throw new HttpError(403, 'not_pro');
    const items = (await db.query(`SELECT p.id, p.body, p.status, p.note, p.submitted_at AS "submittedAt", p.published_at AS "publishedAt", p.post_id AS "postId", ${PICS},
        (SELECT count(*)::int FROM hk_post_likes l WHERE l.post_id = p.post_id) + (SELECT count(*)::int FROM hk_post_admin_likes l WHERE l.post_id = p.post_id) AS likes,
        (SELECT count(*)::int FROM hk_post_comments c WHERE c.post_id = p.post_id AND NOT c.hidden) AS comments,
        (SELECT count(*)::int FROM hk_post_views v WHERE v.post_id = p.post_id) AS views
      FROM user_posts p WHERE p.author_id = $1 ORDER BY coalesce(p.published_at, p.submitted_at) DESC LIMIT 200`, [id])).rows;
    return { ...s, maxPhotos: PHOTOS, items };
  });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: PHOTO_MAX + 1024 }, (req, body, done) => done(null, body));
  app.post('/app/posts/photos', { onRequest: auth(), bodyLimit: PHOTO_MAX + 1024, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req) => {
    const id = req.auth.user.id; await allow(db, id);
    const t = Buffer.isBuffer(req.body) && req.body.length <= PHOTO_MAX ? sniff(req.body, 'x.jpg') : null;
    if (!t || t.kind !== 'image' || t.mime === 'image/gif') throw new HttpError(400, 'bad_media');
    await db.query(`DELETE FROM user_post_photos WHERE post_id IS NULL AND created_at < now() - interval '1 day'`);
    const result = await tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['posts:' + id]);
      if ((await q.query('SELECT count(*)::int n FROM user_post_photos WHERE owner_id = $1 AND post_id IS NULL', [id])).rows[0].n >= 30) throw new HttpError(429, 'too_many_photos');
      return { id: (await q.query('INSERT INTO user_post_photos(owner_id, mime, data) VALUES($1,$2,$3) RETURNING id', [id, t.mime, req.body])).rows[0].id };
    });
    await copyBlobIfEnabled(app,req,'user_post_photos',result.id);
    return result;
  });
  app.get('/app/posts/photo/:id', { preHandler: auth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: byId }, async (req, reply) => {
    const r = await readMirroredBlob(db,app.objectStorage,'user_post_photos',async () => (await db.query('SELECT id,mime,data,storage_object_id FROM user_post_photos WHERE id = $1 AND owner_id = $2', [req.params.id, req.auth.user.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    return sendPhoto(reply, r);
  });
  const body = { type: 'object', additionalProperties: false, required: ['body', 'photos'], properties: { body: { type: 'string', maxLength: 2000 }, photos: { type: 'array', maxItems: PHOTOS, uniqueItems: true, items: uuid } } };
  const clean = (b) => { const text = b.body.replace(/\u0000/g, '').trim(); if (!text && !b.photos.length) throw new HttpError(400, 'empty_post'); return text; };
  /** Фото поста: свои, ещё не занятые другим постом. Убранные стираются. */
  async function setPhotos(q, id, me, photos) {
    const ok = (await q.query('SELECT count(*)::int n FROM user_post_photos WHERE id = ANY($1) AND owner_id = $2 AND (post_id IS NULL OR post_id = $3)', [photos, me, id])).rows[0].n;
    if (ok !== photos.length) throw new HttpError(400, 'bad_media');
    await q.query('DELETE FROM user_post_photos WHERE post_id = $1 AND NOT id = ANY($2)', [id, photos]);
    await q.query('UPDATE user_post_photos f SET post_id = $1, pos = x.pos FROM unnest($2::uuid[]) WITH ORDINALITY AS x(id, pos) WHERE f.id = x.id', [id, photos]);
  }
  const own = async (q, req) => {
    const p = (await q.query('SELECT * FROM user_posts WHERE id = $1 AND author_id = $2 FOR UPDATE', [req.params.id, req.auth.user.id])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    return p;
  };
  app.post('/app/posts', { preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body } }, (req) => tx(db, async (q) => {
    const me = req.auth.user.id, text = clean(req.body);
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['posts:' + me]);
    await allow(q, me);
    if ((await q.query(`SELECT count(*)::int n FROM user_posts WHERE author_id = $1 AND status = 'pending'`, [me])).rows[0].n >= WAITING) throw new HttpError(429, 'too_many_waiting');
    const id = (await q.query('INSERT INTO user_posts(author_id, body) VALUES($1,$2) RETURNING id', [me, text])).rows[0].id;
    await setPhotos(q, id, me, req.body.photos);
    return { id };
  }));
  // Править можно, пока пост не опубликован: у вышедшего поста уже есть лайки и комментарии к прежнему тексту.
  app.put('/app/posts/:id', { preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { ...byId, body } }, (req) => tx(db, async (q) => {
    const text = clean(req.body), me = req.auth.user.id;
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['posts:' + me]);
    const p = await own(q, req);
    await allow(q, me);
    if (!['pending', 'rejected'].includes(p.status)) throw new HttpError(409, 'already_published');
    if (p.status === 'rejected' && (await q.query("SELECT count(*)::int n FROM user_posts WHERE author_id = $1 AND status = 'pending'", [me])).rows[0].n >= WAITING) throw new HttpError(429, 'too_many_waiting');
    await q.query(`UPDATE user_posts SET body = $2, status = 'pending', note = NULL, submitted_at = now() WHERE id = $1`, [p.id, text]);
    await setPhotos(q, p.id, req.auth.user.id, req.body.photos);
    return { ok: true };
  }));
  // Удалить свой пост можно всегда, даже если подписка кончилась. Из ленты он пропадает вместе с лайками и комментариями.
  app.post('/app/posts/:id/delete', { preHandler: auth(), schema: byId }, (req) => tx(db, async (q) => {
    const p = await own(q, req);
    if (p.post_id) await q.query('SELECT hk_delete_post($1)', [p.post_id]);
    await q.query('DELETE FROM user_posts WHERE id = $1', [p.id]);
    return { ok: true };
  }));

  // ---- Панель: проверка постов (право «moderate») ----
  app.get('/panel/posts', { preHandler: mod(), schema: { querystring: { type: 'object', properties: { status: { enum: ['pending', 'published', 'rejected', 'blocked'] } } } } }, async (req) => {
    const st = req.query.status || 'pending';
    return (await db.query(`SELECT p.id, p.body, p.status, p.note, p.submitted_at AS "submittedAt", p.published_at AS "publishedAt", ${PICS}, ${SEEN.user_posts('p')} AS version, u.role, ${ORG('u')} AS org, u.login, u.display_name AS name,
        u.status = 'active' AND (c.user_id IS NULL OR c.status = 'active') AS active, hk_feature(u.id, 'feed.publish') = 'true'::jsonb AS plan
      FROM user_posts p JOIN users u ON u.id = p.author_id LEFT JOIN clinics c ON c.user_id = u.id WHERE p.status = $1 ORDER BY ${st === 'pending' ? 'p.submitted_at' : 'p.decided_at DESC'} LIMIT 200`, [st])).rows;
  });
  app.get('/panel/posts/photo/:id', { preHandler: mod(), schema: byId }, async (req, reply) => {
    const draft = await readMirroredBlob(db,app.objectStorage,'user_post_photos',async () => (await db.query('SELECT id,mime,data,storage_object_id FROM user_post_photos WHERE id = $1 AND post_id IS NOT NULL',[req.params.id])).rows[0]);
    const r = draft || await readMirroredBlob(db,app.objectStorage,'hk_media',async () => (await db.query(`SELECT m.id,m.mime,m.data,m.storage_object_id,${hkMediaClass('m')} AS storage_class FROM hk_media m JOIN hk_post_media pm ON pm.media_id=m.id JOIN hk_posts p ON p.id=pm.post_id WHERE m.id=$1 AND p.author_id IS NOT NULL LIMIT 1`,[req.params.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    return sendPhoto(reply, r);
  });
  const dec = { ...byId, body: { type: 'object', additionalProperties: false, properties: { version: versionField, reason: { type: 'string', maxLength: 1000 } } } };
  const NEED = { approve: 'pending', reject: 'pending', block: 'published', unblock: 'blocked' };
  const TELL = { approve: 'Пост опубликован в ленте', reject: 'Пост не прошёл проверку', block: 'HealKap снял пост', unblock: 'Пост снова в ленте' };
  for (const act of Object.keys(NEED)) app.post(`/panel/posts/:id/${act}`, { preHandler: mod(), schema: dec }, async (req) => {
    const reason = act === 'approve' ? null : validateReason(req.body?.reason), by = req.auth.user.id;
    const publishedMedia=[];
    const result=await tx(db, async (q) => {
      let post = null;
      const p = (await q.query('SELECT * FROM user_posts WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!p) throw new HttpError(404, 'not_found');
      if (p.status !== NEED[act]) throw new HttpError(409, 'already_decided');
      if (p.status === 'pending') await checkSeen(q, 'user_posts', p.id, req.body?.version);   // вышедший пост автор изменить не может
      if (act === 'approve') {
        await allow(q, p.author_id);
        post = (await q.query(`INSERT INTO hk_posts(channels, body, audience, recipients, author_id) VALUES('{feed}', $1, '{"type":"all"}', 0, $2) RETURNING id`, [p.body, p.author_id])).rows[0].id;
        for (const f of (await q.query('SELECT id FROM user_post_photos WHERE post_id = $1 ORDER BY pos', [p.id])).rows) {
          const copied=await q.query(`WITH m AS (INSERT INTO hk_media(kind, mime, name, size, data) SELECT 'image', mime, 'photo', octet_length(data), data FROM user_post_photos WHERE id = $1 RETURNING id)
            INSERT INTO hk_post_media(post_id, media_id, pos) SELECT $2, m.id, (SELECT count(*) FROM hk_post_media WHERE post_id = $2) FROM m RETURNING media_id`, [f.id, post]);
          publishedMedia.push(copied.rows[0].media_id);
        }
        await q.query('DELETE FROM user_post_photos WHERE post_id = $1', [p.id]);
        await q.query(`UPDATE user_posts SET status = 'published', note = NULL, post_id = $2, published_at = now(), decided_at = now(), decided_by = $3 WHERE id = $1`, [p.id, post, by]);
      } else {
        await q.query('UPDATE user_posts SET status = $2, note = $3, decided_at = now(), decided_by = $4 WHERE id = $1', [p.id, { reject: 'rejected', block: 'blocked', unblock: 'published' }[act], act === 'unblock' ? null : reason, by]);
        if (act === 'block') await q.query('INSERT INTO hk_post_hidden(post_id, hidden_by, reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [p.post_id, by, reason]);
        if (act === 'unblock') await q.query('DELETE FROM hk_post_hidden WHERE post_id = $1', [p.post_id]);
      }
      await notify(q, app, p.author_id, { kind: act === 'approve' || act === 'unblock' ? 'post_approved' : 'post_rejected', title: TELL[act], body: act === 'reject' || act === 'block' ? 'Причина: ' + reason : p.body.slice(0, 120), open: 'myposts', post: post || p.post_id });
      await audit(q, { req, action: 'post.' + act, targetType: 'user_post', targetId: p.id, reason: reason || undefined });
      return { ok: true };
    });
    for(const id of publishedMedia)await mirrorPublishedFeed(app,req,id);
    return result;
  });
}
