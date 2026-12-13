import { audit, tx, HttpError, validateReason, personSearch } from '../lib.js';

const uuid = { type: 'string', format: 'uuid' };
const VERIFY_SQL = `
  SELECT id FROM (
    SELECT id, prev_hash, hash, lag(hash) OVER (ORDER BY id) AS ph,
      encode(sha256(convert_to(prev_hash || '|' || extract(epoch from ts)::text || '|' || coalesce(actor_id::text,'') || '|' ||
        coalesce(actor_role,'') || '|' || action || '|' || coalesce(target_type,'') || '|' || coalesce(target_id,'') || '|' ||
        coalesce(before::text,'') || '|' || coalesce(after::text,'') || '|' || coalesce(reason,'') || '|' || result, 'UTF8')), 'hex') AS calc
    FROM audit_log) t
  WHERE prev_hash <> coalesce(ph, repeat('0', 64)) OR hash <> calc LIMIT 1`;

export default async function (app) {
  const { db, cfg } = app;

  // Главная: статус, жалобы, заявки, последние важные изменения; аналитика сводная, без личных данных.
  app.get('/dashboard', { preHandler: app.panel() }, async (req) => {
    const owner = req.auth.user.role === 'superadmin';
    const one = async (sql) => (await db.query(sql)).rows[0].n;
    const out = {
      maintenance: (await db.query(`SELECT value FROM platform_settings WHERE key='maintenance'`)).rows[0].value,
      platform: (await db.query(`SELECT value FROM platform_settings WHERE key='platform'`)).rows[0]?.value ?? { enabled: true, message: '' },
      stats: {
        newProfiles7d: await one(`SELECT count(*)::int n FROM profiles WHERE created_at > now() - interval '7 days'`),
        publishedReviews: await one(`SELECT count(*)::int n FROM reviews WHERE status = 'published'`),
        openComplaints: await one(`SELECT count(*)::int n FROM complaints WHERE status IN ('open','appeal')`),
      },
      seriousComplaints: (await db.query(`SELECT id, target_type, left(text, 200) AS text, created_at FROM complaints WHERE severity='serious' AND status IN ('open','appeal') ORDER BY created_at DESC LIMIT 10`)).rows,
      verificationRequests: await one(`SELECT count(*)::int n FROM profiles WHERE verify_status IN ('requested','recommended')`),
    };
    // Графики работы платформы за 14 дней: только счётчики по дням, без личных данных.
    const day = async (tbl, col, where = 'true') => (await db.query(
      `SELECT to_char(d::date, 'YYYY-MM-DD') AS d, coalesce(c.n, 0)::int AS n
         FROM generate_series(current_date - 13, current_date, interval '1 day') d
         LEFT JOIN (SELECT ${col}::date AS dd, count(*) n FROM ${tbl} WHERE ${where} AND ${col} >= current_date - 13 GROUP BY 1) c ON c.dd = d::date ORDER BY d`)).rows;
    out.charts = {
      profiles: await day('profiles', 'created_at'),
      appointments: await day('appointments', 'starts_at', `status <> 'cancelled'`),
      reviews: await day('reviews', 'created_at'),
    };
    if (owner) {
      out.recent = (await db.query(
        `SELECT id, ts, actor_role, action, target_type, target_id, result FROM audit_log
          WHERE action NOT IN ('panel.stepup') AND (result <> 'ok' OR action ~ '^(admin|maintenance|broadcast|settings|plan|verify|recovery|subscription|review|complaint|account|role|tariff|promo|license|emergency|record)') ORDER BY id DESC LIMIT 10`)).rows;
      out.pendingRecovery = await one(`SELECT count(*)::int n FROM recovery_requests WHERE status = 'pending'`);
    }
    if (!owner) {
      // Рабочая очередь админа: только то, что разрешено его правами.
      const perms = req.auth.perms || [];
      out.queue = {};
      if (perms.includes('complaints')) out.queue.complaints = await one(`SELECT count(*)::int n FROM complaints WHERE status IN ('open','appeal')`);
      if (perms.includes('verify_review')) out.queue.verification = await one(`SELECT count(*)::int n FROM profiles WHERE verify_status = 'requested'`);
      if (perms.includes('moderate')) out.queue.hiddenReviews = await one(`SELECT count(*)::int n FROM reviews WHERE status = 'hidden'`);
      if (perms.includes('records')) out.queue.pendingRecords = await one(`SELECT count(*)::int n FROM appointments WHERE status = 'pending' AND starts_at >= now()`);
      out.mine = (await db.query(
        `SELECT id, ts, action, result FROM audit_log WHERE actor_id = $1 AND action NOT IN ('panel.stepup') ORDER BY id DESC LIMIT 8`, [req.auth.user.id])).rows;
    }
    return out;
  });

  // Журнал: владелец видит всё, админ — только свои записи. Редактирования и удаления через панель нет.
  const GROUPS = {
    logins: '^(panel\.login|app\.login|key\.|session\.|recovery\.)',
    changes: '^(settings|plan|subscription|admin|role|tariff|promo|account|record|license|maintenance|broadcast|announcement|emergency)',
    deletion: '^deletion',
    moderation: '^(review|complaint|profile|verify)',
  };
  const auditQuery = { type: 'object', properties: { before: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 200 }, action: { type: 'string', maxLength: 60 }, result: { enum: ['ok', 'denied', 'failed'] }, group: { enum: [...Object.keys(GROUPS), 'errors'] }, q: { type: 'string', maxLength: 80 } } };
  const PS = personSearch('-', '', 'u', 10);
  const auditSql = `SELECT id, ts, actor_id, actor_role, action, target_type, target_id, before, after, reason, result, ip FROM audit_log
        WHERE ($1 OR actor_id = $2) AND ($3::bigint IS NULL OR id < $3) AND ($4::text IS NULL OR action LIKE $4 || '%') AND ($5::text IS NULL OR result = $5)
          AND ($7::text IS NULL OR action ~ $7) AND ($8::boolean IS NOT TRUE OR result <> 'ok')
          AND ($9::text IS NULL OR action ILIKE $9 ESCAPE '\\' OR coalesce(target_id,'') ILIKE $9 ESCAPE '\\' OR coalesce(reason,'') ILIKE $9 ESCAPE '\\' OR coalesce(actor_role,'') ILIKE $9 ESCAPE '\\'
               OR actor_id IN (SELECT u.id FROM users u WHERE ${PS.sql}) OR target_id IN (SELECT u.id::text FROM users u WHERE ${PS.sql}))
        ORDER BY id DESC LIMIT $6`;
  const auditArgs = (req, limit) => [req.auth.user.role === 'superadmin', req.auth.user.id, req.query.before ?? null, req.query.action ?? null, req.query.result ?? null, limit,
    GROUPS[req.query.group] ?? null, req.query.group === 'errors' ? true : null, req.query.q ? `%${req.query.q.replace(/[\\%_]/g, '\\$&')}%` : null, ...personSearch(cfg.hmacKey, req.query.q, 'u', 10).args];
  // Журнал: владелец видит всё, админ — только свои записи. Редактирования и удаления через панель нет.
  app.get('/audit', { preHandler: app.panel(), schema: { querystring: auditQuery } }, async (req) => (await db.query(auditSql, auditArgs(req, req.query.limit ?? 50))).rows);
  // Выгрузка журнала (для хранения копии вне сервера). Ячейки защищены от инъекции формул.
  app.get('/audit/export', { preHandler: app.panel({ owner: true }), schema: { querystring: auditQuery } }, async (req, reply) => {
    const rows = (await db.query(auditSql, auditArgs(req, 5000))).rows;
    await audit(db, { req, action: 'audit.export', reason: 'export', after: { rows: rows.length } });
    const cell = (v) => { const t = String(v ?? '').replace(/[\r\n;]+/g, ' '); return /^[=+\-@\t]/.test(t) ? `'${t}` : t; };
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="healkap-audit.csv"');
    return ['id;время;роль;действие;объект;причина;результат;ip', ...rows.map((r) => [r.id, new Date(r.ts).toISOString(), r.actor_role, r.action, `${r.target_type || ''} ${r.target_id || ''}`, r.reason, r.result, r.ip].map(cell).join(';'))].join('\n');
  });
  app.get('/audit/verify', { preHandler: app.panel({ owner: true }) }, async () => {
    const bad = await db.query(VERIFY_SQL);
    return { intact: bad.rowCount === 0, firstBrokenId: bad.rows[0]?.id ?? null };
  });

  // Запросы на удаление данных по закону: учёт и сроки. Стирание в панели не выполняется.
  app.get('/deletion-requests', { preHandler: app.panel({ owner: true }) }, async () =>
    (await db.query(`SELECT d.id, d.user_id, u.display_name, d.status, d.received_at, d.due_at, d.decision_note, (d.due_at < now() AND d.status IN ('received','verifying','approved')) AS overdue FROM deletion_requests d JOIN users u ON u.id = d.user_id ORDER BY d.received_at DESC LIMIT 100`)).rows);
  const NEXT = { received: ['verifying', 'rejected'], verifying: ['approved', 'rejected'], approved: ['executed'] };
  app.post('/deletion-requests/:id/transition', { preHandler: app.panel({ owner: true, stepup: true }), schema: { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', required: ['status', 'note'], properties: { status: { enum: ['verifying', 'approved', 'rejected', 'executed'] }, note: { type: 'string' } } } } }, async (req) => {
    const note = validateReason(req.body.note);
    return tx(db, async (q) => {
      const cur = (await q.query('SELECT status FROM deletion_requests WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) throw new HttpError(404, 'not_found');
      if (!(NEXT[cur.status] || []).includes(req.body.status)) throw new HttpError(409, 'bad_transition');
      await q.query('UPDATE deletion_requests SET status = $2, decision_note = $3 WHERE id = $1', [req.params.id, req.body.status, note]);
      await audit(q, { req, action: 'deletion.transition', targetType: 'deletion_request', targetId: req.params.id, before: { status: cur.status }, after: { status: req.body.status }, reason: note });
      return { ok: true, note: 'Статус только записан. Само удаление выполняется отдельной процедурой вне панели (docs/DELETION.md).' };
    });
  });
}
