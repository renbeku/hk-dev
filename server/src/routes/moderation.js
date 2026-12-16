import { audit, tx, HttpError, validateReason, personSearch } from '../lib.js';
import { requireConfirm } from '../guards.js';
import { notify } from '../notify.js';

const uuid = { type: 'string', format: 'uuid' };

export default async function (app) {
  const { db } = app;

  // ---- Отзывы ----
  app.get('/reviews', { preHandler: app.panel({ perm: 'moderate' }) }, async (req) =>
    (await db.query(
      `SELECT id, profile_id, rating, left(body, 500) AS body, status, hidden_reason, hidden_at, created_at
         FROM reviews WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT 100`, [req.query.status || null])).rows);

  async function setReview(req, status) {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const cur = await q.query('SELECT status FROM reviews WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!cur.rows[0]) throw new HttpError(404, 'not_found');
      await q.query(
        `UPDATE reviews SET status = $2, hidden_reason = CASE WHEN $2 = 'hidden' THEN $3 ELSE NULL END,
                hidden_by = CASE WHEN $2 = 'hidden' THEN $4::uuid ELSE NULL END, hidden_at = CASE WHEN $2 = 'hidden' THEN now() ELSE NULL END WHERE id = $1`,
        [req.params.id, status, reason, req.auth.user.id]);
      await audit(q, { req, action: status === 'hidden' ? 'review.hide' : 'review.restore', targetType: 'review', targetId: req.params.id, before: { status: cur.rows[0].status }, after: { status }, reason });
      return { ok: true };
    });
  }
  const modSchema = { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', maxLength: 1000 } } } };
  app.post('/reviews/:id/hide', { preHandler: app.panel({ perm: 'moderate' }), schema: modSchema }, (req) => setReview(req, 'hidden'));
  app.post('/reviews/:id/restore', { preHandler: app.panel({ perm: 'moderate' }), schema: modSchema }, (req) => setReview(req, 'published'));

  // ---- Жалобы: видны только материалы, которые пользователь сам передал ----
  const complaintCols = 'id, target_type, target_id, severity, text, submitted_materials, status, resolution, created_at';
  app.get('/complaints', { preHandler: app.panel({ perm: 'complaints' }) }, async (req) =>
    (await db.query(`SELECT ${complaintCols} FROM complaints WHERE ($1::text IS NULL OR status = $1) ORDER BY (severity='serious') DESC, created_at DESC LIMIT 100`, [req.query.status || null])).rows);
  app.get('/complaints/:id', { preHandler: app.panel({ perm: 'complaints' }), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    const r = await db.query(`SELECT ${complaintCols} FROM complaints WHERE id = $1`, [req.params.id]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    return r.rows[0];
  });
  app.post('/complaints/:id/resolve', { preHandler: app.panel({ perm: 'complaints' }), schema: { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', required: ['resolution'], properties: { resolution: { type: 'string', maxLength: 1000 } } } } }, async (req) => {
    const reason = validateReason(req.body.resolution);
    const r = await db.query(`UPDATE complaints SET status='resolved', resolution=$2 WHERE id=$1 AND status='open' RETURNING id`, [req.params.id, reason]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'complaint.resolve', targetType: 'complaint', targetId: req.params.id, after: { status: 'resolved' }, reason });
    return { ok: true };
  });
  app.post('/complaints/:id/escalate', { preHandler: app.panel({ perm: 'complaints' }), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    const r = await db.query(`UPDATE complaints SET status='appeal' WHERE id=$1 AND status='open' RETURNING id`, [req.params.id]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'complaint.escalate', targetType: 'complaint', targetId: req.params.id });
    return { ok: true };
  });
  // Спорные решения — только владелец.
  app.post('/complaints/:id/decide', { preHandler: app.panel({ owner: true }), schema: { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', required: ['resolution'], properties: { resolution: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.resolution);
    const r = await db.query(`UPDATE complaints SET status='resolved', resolution=$2 WHERE id=$1 AND status IN ('open','appeal') RETURNING id`, [req.params.id, reason]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'complaint.decide', targetType: 'complaint', targetId: req.params.id, reason });
    return { ok: true };
  });

  // ---- Проверка профилей ----
  app.get('/profiles', { preHandler: app.panel({ perm: 'verify_review' }) }, async (req) => {
    const ps = personSearch(app.cfg.hmacKey, req.query.q, 'u', 2);
    return (await db.query(
      `SELECT p.user_id, p.kind, u.display_name, p.verified, p.verify_status, p.verify_note,
              coalesce((SELECT plan_id FROM subscriptions s WHERE s.user_id = p.user_id AND s.effective_at <= now() ORDER BY effective_at DESC LIMIT 1), 'free') AS plan
         FROM profiles p JOIN users u ON u.id = p.user_id
        WHERE ($1::text IS NULL OR p.verify_status = $1) AND ${ps.sql} ORDER BY p.created_at DESC LIMIT 100`,
      [req.query.verify_status || null, ...ps.args])).rows;
  });

  app.post('/profiles/:id/recommend', { preHandler: app.panel({ perm: 'verify_review' }), schema: { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', required: ['note'], properties: { note: { type: 'string', maxLength: 1000 }, reject: { type: 'boolean' } } } } }, async (req) => {
    const note = validateReason(req.body.note);
    const st = req.body.reject ? 'rejected' : 'recommended';
    const r = await db.query(`UPDATE profiles SET verify_status=$2, verify_note=$3 WHERE user_id=$1 AND verified = false RETURNING user_id`, [req.params.id, st, note]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'profile.recommend', targetType: 'profile', targetId: req.params.id, after: { verify_status: st }, reason: note });
    return { ok: true };
  });

  // Отметка «Проверено HealKap»: только владелец; от тарифа не зависит.
  async function setVerified(req, value) {
    const reason = requireConfirm(req.body);
    return tx(db, async (q) => {
      const cur = await q.query('SELECT verified FROM profiles WHERE user_id = $1 FOR UPDATE', [req.params.id]);
      if (!cur.rows[0]) throw new HttpError(404, 'not_found');
      await q.query(
        `UPDATE profiles SET verified=$2, verified_at = CASE WHEN $2 THEN now() END, verified_by = CASE WHEN $2 THEN $3::uuid END, verify_status = CASE WHEN $2 THEN 'none' ELSE verify_status END WHERE user_id=$1`,
        [req.params.id, value, req.auth.user.id]);
      await audit(q, { req, action: value ? 'verify.set' : 'verify.unset', targetType: 'profile', targetId: req.params.id, before: { verified: cur.rows[0].verified }, after: { verified: value }, reason });
      if (value !== cur.rows[0].verified) await notify(q, app, req.params.id, value
        ? { kind: 'verified', title: 'Профиль проверен HealKap', body: 'Рядом с вашим именем теперь стоит отметка «Проверено».' }
        : { kind: 'unverified', title: 'Отметка «Проверено» снята', body: 'Если есть вопросы, напишите в поддержку HealKap.' });
      return { ok: true };
    });
  }
  const vs = { params: { type: 'object', properties: { id: uuid } } };
  app.post('/profiles/:id/verify', { preHandler: app.panel({ owner: true, stepup: true }), schema: vs }, (req) => setVerified(req, true));
  app.post('/profiles/:id/unverify', { preHandler: app.panel({ owner: true, stepup: true }), schema: vs }, (req) => setVerified(req, false));

  // ---- Граница доступа: клиническая переписка и медфайлы недоступны панели ни при каких правах ----
  app.all('/chats/*', clinicalDeny);
  app.all('/messages/*', clinicalDeny);
  app.all('/files/*', clinicalDeny);
  app.all('/medical/*', clinicalDeny);
  async function clinicalDeny(req) {
    if (req.cookies?.hk_panel) {
      await app.panel()(req).catch(() => {});
    }
    await audit(db, { req, action: 'clinical.access_denied', targetType: 'route', targetId: req.url.split('?')[0], reason: 'clinical data is not available to the panel', result: 'denied' });
    throw new HttpError(403, 'clinical_data_forbidden');
  }

  // ---- Регистрации врачей и медцентров: заявка ждёт проверки, войти можно после одобрения ----
  app.get('/registrations', { preHandler: app.panel({ perm: 'verify_review' }), schema: { querystring: { type: 'object', properties: { status: { enum: ['pending', 'approved', 'rejected'] } } } } }, async (req) =>
    (await db.query(`SELECT r.user_id AS id, r.role, r.data, r.status, r.note, r.created_at, r.decided_at, u.login, u.status AS user_status
      FROM registration_requests r JOIN users u ON u.id = r.user_id WHERE r.status = $1 ORDER BY r.created_at ${req.query.status === 'pending' || !req.query.status ? 'ASC' : 'DESC'} LIMIT 200`,
      [req.query.status || 'pending'])).rows);
  const decide = (approve) => async (req) => {
    const note = approve ? (req.body?.reason || '').trim().slice(0, 1000) || null : validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const r = (await q.query(`UPDATE registration_requests SET status = $2, note = $3, decided_by = $4, decided_at = now()
        WHERE user_id = $1 AND status = ANY($5) RETURNING role`, [req.params.id, approve ? 'approved' : 'rejected', note, req.auth.user.id, approve ? ['pending', 'rejected'] : ['pending']])).rows[0];
      if (!r) throw new HttpError(404, 'not_found');
      await q.query(`UPDATE users SET status = $2 WHERE id = $1 AND status IN ('pending','rejected')`, [req.params.id, approve ? 'active' : 'rejected']);
      await audit(q, { req, action: approve ? 'registration.approve' : 'registration.reject', targetType: 'user', targetId: req.params.id, after: { role: r.role }, reason: note || undefined });
      await notify(q, app, req.params.id, approve
        ? { kind: 'registration_approved', title: 'Регистрация одобрена', body: 'Добро пожаловать в HealKap! Ваш профиль проверен и виден пациентам.' }
        : { kind: 'registration_rejected', title: 'Регистрация отклонена', body: 'Причина: ' + note });
      return { ok: true };
    });
  };
  const decSchema = { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', properties: { reason: { type: 'string', maxLength: 1000 } } } };
  app.post('/registrations/:id/approve', { preHandler: app.panel({ perm: 'verify_review' }), schema: decSchema }, decide(true));
  app.post('/registrations/:id/reject', { preHandler: app.panel({ perm: 'verify_review' }), schema: decSchema }, decide(false));
}
