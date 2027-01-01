import { readMirroredBlob,copyBlobIfEnabled,reserveExternalBlob,confirmExternalBlob } from '../blob-storage.js';
// Отзывы.
// Приложение: по окончании приёма (время приёма прошло или он отмечен «состоялся») или выполненного заказа человек обязан
// поставить звёзды и написать отзыв. Отзыв уходит на модерацию; автор не может его удалить или изменить.
// Панель: модератор (право «moderate») публикует или отклоняет с причиной (тогда человека снова попросят написать отзыв).
// Удалить отзыв может только супер админ — с повторной проверкой ключом, подтверждением и причиной.
// Отзыв о приёме ВНЕ платформы: к нему прикладывают консультативный лист или другие документы, подтверждающие приём.
// Документы видят только супер админ и модераторы (право «moderate») при проверке; публично они не показываются.
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { requireConfirm } from '../guards.js';
import { notify } from '../notify.js';
import { addDays, localDay, localTime, TZ, zoneOf, validDay } from '../zone.js';
import { ORG } from '../org.js';
import { AVATAR_URL } from './app-avatar.js';
import { sniff } from './hk-messages.js';
import { randomUUID } from 'node:crypto';
import { sealBuf, openBuf, sealStr, openStr } from '../filekey.js';
import { firstName } from '../names.js';
import { notDemo } from '../demo.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { type: 'object', properties: { id: uuid } };
const DAYS = 60;
const DOC_MAX = 10 * 1024 * 1024, DOCS_MAX = 5;   // документ до 10 МБ, до 5 документов к отзыву
const DOC_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const cleanName = (n) => String(n || 'document').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '').trim().slice(0, 120) || 'document';   // просим отзыв за приёмы и заказы, завершённые за последние 60 дней

// Публично автор отзыва — только по имени.
const shortName = (n) => firstName(n) || 'Пациент';

/** Зашифровать документы к отзывам, загруженные до шифрования. Возвращает, сколько зашифровано. */
export async function encryptOldReviewDocs(db, k) {
  if (!k) return 0;
  let n = 0;
  for (let i = 0; i < 1000; i++) {
    const rows = (await db.query('SELECT id, name, data FROM review_docs WHERE enc IS NULL LIMIT 20')).rows;
    if (!rows.length) break;
    for (const d of rows) {
      n += (await db.query('UPDATE review_docs SET data = $2, name = $3, enc = 1 WHERE id = $1 AND enc IS NULL',
        [d.id, sealBuf(k, d.data, 'review_doc|' + d.id), sealStr(k, d.name, 'review_doc_name|' + d.id)])).rowCount;
    }
  }
  return n;
}

/** Документы к отзывам вне платформы хранятся 24 месяца после отправки, затем стираются полностью (строка удаляется). */
export async function purgeOldReviewDocs(db) {
  const n = (await db.query(`DELETE FROM review_docs WHERE created_at < now() - interval '24 months'`)).rowCount;
  if (n) await audit(db, { action: 'review.docs_purge_auto', targetType: 'review', after: { count: n }, reason: 'Истёк срок хранения 24 месяца' });
  return n;
}

export default async function (app) {
  const { db: pool } = app;
  const docName = (id, name, enc) => (enc && app.cfg.fileKey ? openStr(app.cfg.fileKey, name, 'review_doc_name|' + id) : enc ? 'документ' : name);
  // Документы, загруженные до шифрования: при запуске сервера шифруются ключом HK_FILE_KEY порциями.
  app.addHook('onReady', async () => { await encryptOldReviewDocs(pool, app.cfg.fileKey); });
  const { db } = app;
  const auth = () => app.appAuth();
  const mod = (o = {}) => app.panel({ perm: 'moderate', noCooldown: true, ...o });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: DOC_MAX + 1024 }, (req, body, done) => done(null, body));

  const dueSql = `
    SELECT 'appointment' AS type, a.id, a.doctor_id AS profile_id, hk_pub_name(u.display_name, u.role) AS name, ${AVATAR_URL('u')} AS avatar, u.role,
           a.starts_at AS at, a.service AS what, NULL::int AS no, coalesce((SELECT timezone FROM clinic_branches WHERE id = a.branch_id), (SELECT timezone FROM clinics WHERE user_id = coalesce(a.clinic_id, a.doctor_id))) AS tz
      FROM appointments a JOIN users u ON u.id = a.doctor_id JOIN profiles p ON p.user_id = a.doctor_id
     WHERE a.patient_id = $1 AND u.status = 'active'
       AND (a.status = 'done' OR (a.status = 'confirmed' AND a.clinic_id IS NULL AND a.starts_at + make_interval(mins => a.minutes) < now()))
       AND a.starts_at > now() - interval '${DAYS} days'
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.appointment_id = a.id AND r.status <> 'rejected')
    UNION ALL
    SELECT 'order', o.id, o.seller_id, hk_pub_name(u.display_name, u.role), ${AVATAR_URL('u')}, u.role,
           o.updated_at, (SELECT string_agg(i->>'title', ', ') FROM jsonb_array_elements(o.items) i), o.no, NULL
      FROM orders o JOIN users u ON u.id = o.seller_id JOIN profiles p ON p.user_id = o.seller_id
     WHERE o.buyer_id = $1 AND o.status = 'done' AND u.status = 'active' AND o.updated_at > now() - interval '${DAYS} days'
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.order_id = o.id AND r.status <> 'rejected')
    ORDER BY at`;
  const dueOut = (r) => ({ type: r.type, id: r.id, profileId: r.profile_id, name: r.name, avatar: r.avatar || null, clinic: r.role === 'clinic', at: r.at,
    ...(r.type === 'appointment' ? { day: localDay(r.at, r.tz || TZ), t: localTime(r.at, r.tz || TZ) } : {}), what: r.what || '', no: r.no });   // day и t — время врача

  // ---- Приложение ----
  app.get('/app/reviews/due', { preHandler: auth() }, async (req) => ({ items: (await db.query(dueSql, [req.auth.user.id])).rows.map(dueOut) }));

  // Документ, подтверждающий приём вне платформы («сырое» тело): фото или PDF. Тип определяется по содержимому.
  app.post('/app/reviews/docs', {
    onRequest: auth(), bodyLimit: DOC_MAX + 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', properties: { name: { type: 'string', maxLength: 200 } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_doc');
    const t = sniff(req.body, req.query.name || '');
    if (!t || !DOC_MIME.has(t.mime) || req.body.length > DOC_MAX) throw new HttpError(400, 'bad_doc');
    const name=cleanName(req.query.name),id=randomUUID(),k=app.cfg.fileKey;
    const encrypted=k?sealBuf(k,req.body,'review_doc|'+id):req.body;
    let prepared=null;
    if(k&&app.cfg.medicalS3Only){
      const count=(await db.query("SELECT count(*)::int n FROM review_docs WHERE owner_id=$1 AND review_id IS NULL AND created_at>=now()-interval '1 day'",[me])).rows[0].n;
      if(count>=10)throw new HttpError(429,'too_many_docs');
      prepared=await reserveExternalBlob(db,app.objectStorage,'review_docs','medical',encrypted,id);
    }
    // Неиспользованные загрузки старше суток удаляются; параллельные загрузки сверяют общий лимит под замком.
    const result = await tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['review-docs:' + me]);
      await q.query(`DELETE FROM review_docs WHERE owner_id = $1 AND review_id IS NULL AND created_at < now() - interval '1 day'`, [me]);
      const loose = (await q.query('SELECT count(*)::int AS n FROM review_docs WHERE owner_id = $1 AND review_id IS NULL', [me])).rows[0].n;
      if (loose >= 10) return null;
      // С ключом HK_FILE_KEY файл и имя хранятся зашифрованными; AAD связывает исходный id.
      await q.query('INSERT INTO review_docs(id, owner_id, name, mime, size, data, enc, storage_object_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, me, k ? sealStr(k, name, 'review_doc_name|' + id) : name, t.mime, req.body.length, prepared?null:encrypted, k ? 1 : null,prepared?await confirmExternalBlob(q,prepared):null]);
      return { id, name, size: req.body.length, pdf: t.mime === 'application/pdf' };
    });
    if (!result) throw new HttpError(429, 'too_many_docs');
    if(app.cfg.fileKey&&!prepared) await copyBlobIfEnabled(app,req,'review_docs',result.id);
    return result;
  });

  app.post('/app/reviews', {
    preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['rating', 'body'], additionalProperties: false, properties: {
      appointmentId: uuid, orderId: uuid, profileId: uuid, visitDate: { type: 'string', format: 'date' },
      docIds: { type: 'array', maxItems: DOCS_MAX, uniqueItems: true, items: uuid },
      rating: { type: 'integer', minimum: 1, maximum: 5 }, body: { type: 'string', minLength: 1, maxLength: 3000 } } } },
  }, async (req) => {
    const { appointmentId, orderId, profileId, rating } = req.body, me = req.auth.user.id, body = req.body.body.trim();
    if ([appointmentId, orderId, profileId].filter(Boolean).length !== 1) throw new HttpError(400, 'target_required');
    if (body.length < 10) throw new HttpError(400, 'review_too_short');
    if (profileId) return offlineReview(req, { me, profileId, rating, body });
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

  // Отзыв о приёме вне платформы: врач или медцентр, дата приёма и хотя бы один подтверждающий документ.
  async function offlineReview(req, { me, profileId, rating, body }) {
    const { visitDate } = req.body, docIds = req.body.docIds || [];
    await notDemo(db, profileId);
    if (!docIds.length) throw new HttpError(400, 'docs_required');
    if (profileId === me) throw new HttpError(400, 'bad_target');
    const today = localDay(new Date(), await zoneOf(db, profileId)), min = addDays(today, -3 * 365);   // день у врача, а не по UTC
    if (!visitDate || visitDate > today || visitDate < min) throw new HttpError(400, 'bad_visit_date');
    return tx(db, async (q) => {
      // В аптеке и лаборатории приёма у врача нет: там отзыв оставляют после заказа.
      const pro = (await q.query(`SELECT 1 FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND (u.role = 'doctor' OR ${ORG('u')} = 'clinic') AND u.status = 'active' AND u.is_open`, [profileId])).rows[0];
      if (!pro) throw new HttpError(404, 'not_found');
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['review-off:' + me + ':' + profileId]);
      if ((await q.query(`SELECT 1 FROM reviews WHERE author_id = $1 AND profile_id = $2 AND offline AND status <> 'rejected'`, [me, profileId])).rows[0]) throw new HttpError(409, 'already_reviewed');
      const r = (await q.query(`INSERT INTO reviews(profile_id, author_id, rating, body, status, offline, visit_date) VALUES($1,$2,$3,$4,'pending',true,$5) RETURNING id`,
        [profileId, me, rating, body, visitDate])).rows[0];
      const got = await q.query('UPDATE review_docs SET review_id = $1 WHERE id = ANY($2::uuid[]) AND owner_id = $3 AND review_id IS NULL', [r.id, docIds, me]);
      if (got.rowCount !== docIds.length) throw new HttpError(400, 'bad_docs');
      await audit(q, { req, action: 'review.create', targetType: 'review', targetId: r.id, after: { rating, kind: 'offline', docs: docIds.length } });
      return { id: r.id, status: 'pending' };
    });
  }

  // Опубликованные отзывы о враче, медцентре или продавце (для вкладки «Отзывы»). Автор — имя без фамилии и фото профиля
  // (фото отдаётся только вошедшим в приложение; на открытой странице /ник вместо него первая буква).
  app.get('/public/profiles/:id/reviews', { schema: { params: idParams, querystring: { type: 'object', properties: { paged: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 100 }, cursor: { type: 'string', maxLength: 80, pattern: '^[0-9T:.Z-]+\\|[0-9a-fA-F-]{36}$' } } } } }, async (req) => {
    const paged = req.query.paged === true, limit = paged ? req.query.limit || 100 : 100;
    const [at, id] = paged && req.query.cursor ? req.query.cursor.split('|') : [null, null];
    if (at && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}Z$/.test(at) || !validDay(at.slice(0, 10)) || !Number.isFinite(Date.parse(at)) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) throw new HttpError(400, 'bad_request');
    const rows = (await db.query(`SELECT r.id, r.rating, r.body, r.created_at, to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_cursor,
        CASE WHEN r.offline THEN 'visit' WHEN r.order_id IS NOT NULL THEN 'order' WHEN r.appointment_id IS NOT NULL THEN 'appointment' ELSE 'other' END AS kind,
        u.display_name AS author, CASE WHEN u.status = 'active' THEN ${AVATAR_URL('u')} END AS photo FROM reviews r LEFT JOIN users u ON u.id = r.author_id
       WHERE r.profile_id = $1 AND r.status = 'published' AND ($2::timestamptz IS NULL OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid)) ORDER BY r.created_at DESC, r.id DESC LIMIT $4`, [req.params.id, at, id, paged ? limit + 1 : limit])).rows;
    const items = rows.slice(0, limit).map(({ author, at_cursor, ...r }) => ({ ...r, author: shortName(author) }));
    if (!paged) return items;  // старые выпуски продолжают получать массив
    // Итоговые числа нужны по ВСЕМ опубликованным отзывам, а не только по этой порции.
    const a = (await db.query(`SELECT count(*)::int AS total, coalesce(round(avg(rating)::numeric, 1)::float8, 0) AS rating,
      count(*) FILTER (WHERE rating = 1)::int AS r1, count(*) FILTER (WHERE rating = 2)::int AS r2,
      count(*) FILTER (WHERE rating = 3)::int AS r3, count(*) FILTER (WHERE rating = 4)::int AS r4, count(*) FILTER (WHERE rating = 5)::int AS r5
      FROM reviews WHERE profile_id = $1 AND status = 'published'`, [req.params.id])).rows[0];
    const last = rows[limit - 1];
    return { items, next: rows.length > limit ? `${last.at_cursor}|${last.id}` : null, total: a.total, rating: a.rating, counts: [a.r1, a.r2, a.r3, a.r4, a.r5] };
  });

  // ---- Панель ----
  app.get('/panel/reviews', { preHandler: mod(), schema: { querystring: { type: 'object', properties: { status: { enum: ['pending', 'published', 'rejected'] } } } } }, async (req) =>
    (await db.query(`SELECT r.id, r.profile_id, r.rating, r.body, r.status, r.hidden_reason, r.created_at, r.appointment_id, r.order_id, o.no AS order_no,
        r.offline, r.visit_date, (SELECT count(*)::int FROM review_docs d WHERE d.review_id = r.id) AS doc_count,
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

  // Документы к отзыву вне платформы — только модератору (и супер админу). Каждый просмотр попадает в журнал.
  app.get('/panel/reviews/:id/docs', { preHandler: mod(), schema: { params: idParams } }, async (req) =>
    (await db.query('SELECT id, name, mime, size, created_at, enc FROM review_docs WHERE review_id = $1 ORDER BY created_at', [req.params.id])).rows
      .map(({ enc, ...d }) => ({ ...d, name: docName(d.id, d.name, enc) })));
  app.get('/panel/reviews/docs/:id', { preHandler: mod(), schema: { params: idParams } }, async (req, reply) => {
    const d = await readMirroredBlob(db,app.objectStorage,'review_docs',async () => (await db.query('SELECT id,review_id,name,mime,data,enc,storage_object_id FROM review_docs WHERE id=$1 AND review_id IS NOT NULL',[req.params.id])).rows[0]);
    if (!d) throw new HttpError(404, 'not_found');
    if (d.enc) {
      if (!app.cfg.fileKey) throw new HttpError(503, 'file_key_missing');
      d.data = openBuf(app.cfg.fileKey, d.data, 'review_doc|' + req.params.id); d.name = docName(req.params.id, d.name, d.enc);
    }
    await audit(db, { req, action: 'review.doc_view', targetType: 'review', targetId: d.review_id, after: { doc: req.params.id } });
    return reply.header('Content-Type', d.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'no-store').header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.name)}`).send(d.data);
  });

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
