// Дипломы и сертификаты с фото документа.
// Врач или медцентр загружает фото диплома (или PDF) с названием, местом и годом — заявка уходит на проверку.
// Модератор с правом «verify_review» одобряет (диплом появляется на странице) или отклоняет с причиной.
// Одобренные дипломы показываются вместе с записями «Образование и сертификаты», которые заполняет HealKap.
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { sniff } from './hk-messages.js';
import { notify } from '../notify.js';
import { isPro } from './profile-changes.js';
import { PANEL_PHOTO } from './app-avatar.js';
import { ORG } from '../org.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { params: { type: 'object', required: ['id'], properties: { id: uuid } } };
const MAX_MB = 10, MAX_COUNT = 30;
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const sendFile = (reply, d, cache) => reply.header('Content-Type', d.mime).header('X-Content-Type-Options', 'nosniff')
  .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', cache).header('Content-Disposition', 'inline').send(d.data);

/** Одобренные дипломы как записи «Образование и сертификаты» (с фото). base — путь к фото: для приложения или для сайта. */
export const diplomaEdu = (alias, base) => `coalesce((SELECT jsonb_agg(jsonb_build_object('title', d.title, 'place', d.place, 'year', d.year, 'photo', '${base}' || d.id, 'pdf', d.mime = 'application/pdf') ORDER BY d.created_at)
  FROM diplomas d WHERE d.user_id = ${alias}.user_id AND d.status = 'approved'), '[]'::jsonb)`;

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const panel = () => app.panel({ perm: 'verify_review' });
  if (!app.hasContentTypeParser('application/octet-stream'))
    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 16 * 1024 * 1024 }, (req, body, done) => done(null, body));
  const row = (d) => ({ id: d.id, title: d.title, place: d.place, year: d.year, mime: d.mime, status: d.status, note: d.note || '', createdAt: d.created_at, url: `/api/app/me/diplomas/${d.id}` });

  // ---- Приложение: мои дипломы ----
  app.get('/app/me/diplomas', { preHandler: auth() }, async (req, reply) => {
    if (!isPro(req.auth.user)) throw new HttpError(403, 'pro_only');
    reply.header('Cache-Control', 'no-store');
    return { items: (await db.query('SELECT id, title, place, year, mime, status, note, created_at FROM diplomas WHERE user_id = $1 ORDER BY created_at DESC', [req.auth.user.id])).rows.map(row) };
  });
  app.post('/app/me/diplomas', {
    onRequest: auth(), bodyLimit: 16 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', required: ['title'], properties: { title: { type: 'string', minLength: 1, maxLength: 300 }, place: { type: 'string', maxLength: 300 }, year: { type: 'string', pattern: '^(\\d{4})?$' } } } },
  }, async (req) => {
    const me = req.auth.user;
    if (!isPro(me)) throw new HttpError(403, 'pro_only');
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_media');
    const title = clean(req.query.title, 160), place = clean(req.query.place, 160), year = req.query.year ? Number(req.query.year) : null;
    if (!title) throw new HttpError(400, 'bad_title');
    if (year != null && (year < 1950 || year > new Date().getFullYear() + 1)) throw new HttpError(400, 'bad_year');
    const t = sniff(req.body, 'diploma');
    if (!t || !(t.kind === 'image' || t.mime === 'application/pdf') || req.body.length > MAX_MB * 1024 * 1024) throw new HttpError(400, 'bad_media');
    return tx(db, async (q) => {
      // Лимит относится ко всему аккаунту: параллельные загрузки сверяют число после общего замка.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['diplomas:' + me.id]);
      if ((await q.query(`SELECT count(*)::int n FROM diplomas WHERE user_id = $1 AND status <> 'rejected'`, [me.id])).rows[0].n >= MAX_COUNT) throw new HttpError(400, 'too_many_diplomas');
      const d = (await q.query('INSERT INTO diplomas(user_id, title, place, year, mime, size, data) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id, title, place, year, mime, status, note, created_at',
        [me.id, title, place, year, t.mime, req.body.length, req.body])).rows[0];
      await audit(q, { req, action: 'diploma.submit', targetType: 'user', targetId: me.id, after: { title, place, year } });
      return row(d);
    });
  });
  app.get('/app/me/diplomas/:id', { preHandler: auth(), schema: idParams }, async (req, reply) => {
    const d = (await db.query('SELECT mime, data FROM diplomas WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.user.id])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    return sendFile(reply, d, 'private, max-age=3600');
  });
  app.delete('/app/me/diplomas/:id', { preHandler: auth(), schema: idParams }, async (req) => tx(db, async (q) => {
    const d = (await q.query('DELETE FROM diplomas WHERE id = $1 AND user_id = $2 RETURNING title, status', [req.params.id, req.auth.user.id])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    await audit(q, { req, action: 'diploma.delete', targetType: 'user', targetId: req.auth.user.id, before: { title: d.title, status: d.status } });
    return { ok: true };
  }));

  // ---- Фото одобренного диплома: в приложении (любой вошедший) и на сайте (только у опубликованной страницы) ----
  app.get('/app/diplomas/:id', { preHandler: auth(), schema: idParams }, async (req, reply) => {
    const d = (await db.query(`SELECT d.mime, d.data FROM diplomas d JOIN users u ON u.id = d.user_id WHERE d.id = $1 AND d.status = 'approved' AND u.status = 'active'`, [req.params.id])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    return sendFile(reply, d, 'private, max-age=3600');
  });
  app.get('/public/diplomas/:id', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } }, schema: idParams }, async (req, reply) => {
    const d = (await db.query(`SELECT d.mime, d.data FROM diplomas d JOIN profiles p ON p.user_id = d.user_id JOIN users u ON u.id = d.user_id
      WHERE d.id = $1 AND d.status = 'approved' AND p.published AND u.status = 'active'`, [req.params.id])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    return sendFile(reply, d, 'public, max-age=3600');
  });

  // ---- Панель: проверка ----
  app.get('/panel/diplomas', { preHandler: panel() }, async () => (await db.query(
    `SELECT d.id, d.user_id, d.title, d.place, d.year, d.mime, d.size, d.created_at, u.display_name, u.role, ${ORG('u')} AS org, u.login, ${PANEL_PHOTO('u')} AS avatar, p.specialty
       FROM diplomas d JOIN users u ON u.id = d.user_id LEFT JOIN profiles p ON p.user_id = d.user_id
      WHERE d.status = 'pending' ORDER BY d.created_at LIMIT 200`)).rows);
  app.get('/panel/diplomas/:id/file', { preHandler: panel(), schema: idParams }, async (req, reply) => {
    const d = (await db.query('SELECT mime, data FROM diplomas WHERE id = $1', [req.params.id])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    return sendFile(reply, d, 'private, no-store');
  });
  app.post('/panel/diplomas/:id/approve', { preHandler: panel(), schema: idParams }, async (req) => tx(db, async (q) => {
    const d = (await q.query(`UPDATE diplomas SET status = 'approved', decided_at = now(), decided_by = $2, note = NULL WHERE id = $1 AND status = 'pending' RETURNING user_id, title`, [req.params.id, req.auth.user.id])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    await audit(q, { req, action: 'diploma.approve', targetType: 'user', targetId: d.user_id, after: { title: d.title } });
    await notify(q, app, d.user_id, { kind: 'diploma_approved', title: 'Диплом одобрен', body: `«${d.title}» теперь виден пациентам на вашей странице.`, open: 'diplomas' });
    return { ok: true };
  }));
  app.post('/panel/diplomas/:id/reject', { preHandler: panel(), schema: { ...idParams, body: { type: 'object', properties: { reason: { type: 'string', maxLength: 1000 } } } } }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const d = (await q.query(`UPDATE diplomas SET status = 'rejected', note = $2, decided_at = now(), decided_by = $3 WHERE id = $1 AND status = 'pending' RETURNING user_id, title`, [req.params.id, reason, req.auth.user.id])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'diploma.reject', targetType: 'user', targetId: d.user_id, reason });
      await notify(q, app, d.user_id, { kind: 'diploma_rejected', title: 'Диплом отклонён', body: `«${d.title}». Причина: ${reason}`, open: 'diplomas' });
      return { ok: true };
    });
  });
}
