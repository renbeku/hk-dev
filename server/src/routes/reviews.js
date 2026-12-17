// Отзывы.
// Приложение: по окончании приёма (время приёма прошло или он отмечен «состоялся») или выполненного заказа человек обязан
// поставить звёзды и написать отзыв. Отзыв уходит на модерацию; автор не может его удалить или изменить.
// Панель: модератор (право «moderate») публикует или отклоняет с причиной (тогда человека снова попросят написать отзыв).
// Удалить отзыв может только супер админ — с повторной проверкой ключом, подтверждением и причиной.
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { requireConfirm } from '../guards.js';
import { notify } from '../notify.js';
import { AVATAR_URL } from './app-avatar.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { type: 'object', properties: { id: uuid } };
const DAYS = 60;   // просим отзыв за приёмы и заказы, завершённые за последние 60 дней

/** Короткое имя автора для публичного списка: «Aram P.». */
const shortName = (n) => { const w = String(n || '').trim().split(/\s+/).filter(Boolean); if (!w.length) return 'Пациент'; return w.length > 1 ? `${w[1]} ${w[0][0]}.` : w[0]; };

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const mod = (o = {}) => app.panel({ perm: 'moderate', noCooldown: true, ...o });

  const dueSql = `
    SELECT 'appointment' AS type, a.id, a.doctor_id AS profile_id, u.display_name AS name, ${AVATAR_URL('u')} AS avatar, u.role,
           a.starts_at AS at, a.service AS what, NULL::int AS no
      FROM appointments a JOIN users u ON u.id = a.doctor_id JOIN profiles p ON p.user_id = a.doctor_id
     WHERE a.patient_id = $1 AND u.status = 'active'
       AND (a.status = 'done' OR (a.status = 'confirmed' AND a.starts_at + make_interval(mins => a.minutes) < now()))
       AND a.starts_at > now() - interval '${DAYS} days'
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.appointment_id = a.id AND r.status <> 'rejected')
    UNION ALL
    SELECT 'order', o.id, o.seller_id, u.display_name, ${AVATAR_URL('u')}, u.role,
           o.updated_at, (SELECT string_agg(i->>'title', ', ') FROM jsonb_array_elements(o.items) i), o.no
      FROM orders o JOIN users u ON u.id = o.seller_id JOIN profiles p ON p.user_id = o.seller_id
     WHERE o.buyer_id = $1 AND o.status = 'done' AND u.status = 'active' AND o.updated_at > now() - interval '${DAYS} days'
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.order_id = o.id AND r.status <> 'rejected')
    ORDER BY at`;
  const dueOut = (r) => ({ type: r.type, id: r.id, profileId: r.profile_id, name: r.name, avatar: r.avatar || null, clinic: r.role === 'clinic', at: r.at, what: r.what || '', no: r.no });

  // ---- Приложение ----
  app.get('/app/reviews/due', { preHandler: auth() }, async (req) => ({ items: (await db.query(dueSql, [req.auth.user.id])).rows.map(dueOut) }));

  app.post('/app/reviews', {
    preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['rating', 'body'], additionalProperties: false, properties: {
      appointmentId: uuid, orderId: uuid, rating: { type: 'integer', minimum: 1, maximum: 5 }, body: { type: 'string', minLength: 1, maxLength: 3000 } } } },
  }, async (req) => {
    const { appointmentId, orderId, rating } = req.body, me = req.auth.user.id, body = req.body.body.trim();
    if (!!appointmentId === !!orderId) throw new HttpError(400, 'target_required');
    if (body.length < 10) throw new HttpError(400, 'review_too_short');
    return tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['review:' + (appointmentId || orderId)]);
      const due = (await q.query(dueSql, [me])).rows.find((x) => x.id === (appointmentId || orderId) && x.type === (appointmentId ? 'appointment' : 'order'));
      if (!due) {
        const done = (await q.query(`SELECT 1 FROM reviews WHERE (appointment_id = $1 OR order_id = $1) AND author_id = $2 AND status <> 'rejected'`, [appointmentId || orderId, me])).rows[0];
        throw new HttpError(done ? 409 : 400, done ? 'already_reviewed' : 'not_finished');
      }
      const r = (await q.query(`INSERT INTO reviews(profile_id, author_id, rating, body, status, appointment_id, order_id) VALUES($1,$2,$3,$4,'pending',$5,$6) RETURNING id`,
        [due.profile_id, me, rating, body, appointmentId || null, orderId || null])).rows[0];
      await audit(q, { req, action: 'review.create', targetType: 'review', targetId: r.id, after: { rating, kind: due.type } });
      return { id: r.id, status: 'pending' };
    });
  });

  // Опубликованные отзывы о враче, медцентре или продавце (для вкладки «Отзывы»).
  app.get('/public/profiles/:id/reviews', { schema: { params: idParams } }, async (req) =>
    (await db.query(`SELECT r.id, r.rating, r.body, r.created_at, CASE WHEN r.order_id IS NOT NULL THEN 'order' WHEN r.appointment_id IS NOT NULL THEN 'appointment' ELSE 'other' END AS kind,
        u.display_name AS author FROM reviews r LEFT JOIN users u ON u.id = r.author_id
       WHERE r.profile_id = $1 AND r.status = 'published' ORDER BY r.created_at DESC LIMIT 100`, [req.params.id])).rows
      .map(({ author, ...r }) => ({ ...r, author: shortName(author) })));

  // ---- Панель ----
  app.get('/panel/reviews', { preHandler: mod(), schema: { querystring: { type: 'object', properties: { status: { enum: ['pending', 'published', 'rejected'] } } } } }, async (req) =>
    (await db.query(`SELECT r.id, r.profile_id, r.rating, r.body, r.status, r.hidden_reason, r.created_at, r.appointment_id, r.order_id, o.no AS order_no,
        p.display_name AS profile_name, a.display_name AS author_name
       FROM reviews r LEFT JOIN users p ON p.id = r.profile_id LEFT JOIN users a ON a.id = r.author_id LEFT JOIN orders o ON o.id = r.order_id
      WHERE r.status = $1 ORDER BY r.created_at ${req.query.status && req.query.status !== 'pending' ? 'DESC' : 'ASC'} LIMIT 200`, [req.query.status || 'pending'])).rows);

  const decide = (status) => async (req) => {
    const reason = status === 'rejected' ? validateReason(req.body?.reason) : null;
    return tx(db, async (q) => {
      const r = (await q.query(`UPDATE reviews SET status = $2, hidden_reason = $3, hidden_by = $4, hidden_at = now() WHERE id = $1 AND status = 'pending' RETURNING author_id, profile_id, rating`,
        [req.params.id, status, reason, req.auth.user.id])).rows[0];
      if (!r) throw new HttpError(409, 'not_pending');
      await audit(q, { req, action: status === 'published' ? 'review.publish' : 'review.reject', targetType: 'review', targetId: req.params.id, before: { status: 'pending' }, after: { status }, reason });
      if (status === 'published') {
        await notify(q, app, r.author_id, { kind: 'review_published', title: 'Отзыв опубликован', body: 'Спасибо! Ваш отзыв прошёл проверку и виден всем.' });
        await notify(q, app, r.profile_id, { kind: 'review_new', title: 'Новый отзыв', body: '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating), open: 'profile' });
      } else {
        await notify(q, app, r.author_id, { kind: 'review_rejected', title: 'Отзыв не прошёл проверку', body: 'Причина: ' + reason + '. Напишите отзыв заново.' });
      }
      return { ok: true };
    });
  };
  const decSchema = { params: idParams, body: { type: 'object', properties: { reason: { type: 'string', maxLength: 1000 } } } };
  app.post('/panel/reviews/:id/publish', { preHandler: mod(), schema: decSchema }, decide('published'));
  app.post('/panel/reviews/:id/reject', { preHandler: mod(), schema: decSchema }, decide('rejected'));

  // Удалить отзыв навсегда — только супер админ.
  app.post('/panel/reviews/:id/delete', { preHandler: app.panel({ owner: true, stepup: true }), schema: { params: idParams, body: { type: 'object', properties: { confirm: { type: 'boolean' }, reason: { type: 'string', maxLength: 1000 } } } } }, async (req) => {
    const reason = requireConfirm(req.body);
    return tx(db, async (q) => {
      const r = (await q.query('DELETE FROM reviews WHERE id = $1 RETURNING profile_id, author_id, rating, status, left(body, 300) AS body', [req.params.id])).rows[0];
      if (!r) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'review.delete', targetType: 'review', targetId: req.params.id, before: r, reason });
      return { ok: true };
    });
  });
}
