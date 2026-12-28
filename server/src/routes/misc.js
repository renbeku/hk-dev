import { TODAY_SQL, TZ_SQL } from '../zone.js';
import { audit, tx, HttpError, validateReason, personSearch } from '../lib.js';
import { softDeleteUser } from '../purge.js';
import { AUDIT_COLS, AUDIT_FROM, describeAudit } from '../audit-view.js';

/** Графики и счётчики считают только настоящих: демо аккаунты сюда не входят. */
const REAL = (col) => `NOT EXISTS (SELECT 1 FROM users du WHERE du.id = ${col} AND du.demo)`;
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

  // Главная: статус, жалобы, заявки, последние важные изменения; аналитика сводная, без личных данных. Админу уходит только разрешённое.
  app.get('/dashboard', { preHandler: app.panel() }, async (req) => {
    const owner = req.auth.user.role === 'superadmin';
    const one = async (sql, args) => (await db.query(sql, args)).rows[0].n;
    const perms = req.auth.perms || [];
    const setting = async (key) => (await db.query('SELECT value FROM platform_settings WHERE key = $1', [key])).rows[0]?.value;
    const maintenance = await setting('maintenance'), platform = await setting('platform');
    // Общее для всех: только состояние платформы. Всё остальное владельцу целиком, админу по его правам.
    const out = {
      maintenance: { enabled: !!maintenance?.enabled, message: maintenance?.message || '' },
      platform: { enabled: platform?.enabled !== false, message: platform?.message || '' },
    };
    if (owner || perms.includes('complaints')) {
      out.seriousComplaints = (await db.query(`SELECT id, target_type, left(text, 200) AS text, created_at FROM complaints WHERE severity='serious' AND status IN ('open','appeal') ORDER BY created_at DESC LIMIT 10`)).rows;
    }
    if (owner) {
      out.stats = {
        newProfiles7d: await one(`SELECT count(*)::int n FROM profiles WHERE created_at > now() - interval '7 days' AND ${REAL('user_id')}`),
        publishedReviews: await one(`SELECT count(*)::int n FROM reviews WHERE status = 'published' AND ${REAL('author_id')}`),
        openComplaints: await one(`SELECT count(*)::int n FROM complaints WHERE status IN ('open','appeal')`),
      };
      out.verificationRequests = await one(`SELECT count(*)::int n FROM profiles WHERE verify_status IN ('requested','recommended')`);
      out.pendingRegistrations = await one(`SELECT count(*)::int n FROM registration_requests WHERE status = 'pending'`);
      // Графики работы платформы за 14 дней: только счётчики по дням, без личных данных.
      const day = async (tbl, col, where = 'true') => (await db.query(
        `SELECT to_char(d::date, 'YYYY-MM-DD') AS d, coalesce(c.n, 0)::int AS n
           FROM generate_series(${TODAY_SQL} - 13, ${TODAY_SQL}, interval '1 day') d
           LEFT JOIN (SELECT (${col} AT TIME ZONE ${TZ_SQL})::date AS dd, count(*) n FROM ${tbl} WHERE ${where} AND ${col} >= now() - interval '15 days' GROUP BY 1) c ON c.dd = d::date ORDER BY d`)).rows;
      out.charts = {
        profiles: await day('profiles', 'created_at', REAL('user_id')),
        appointments: await day('appointments', 'starts_at', `status <> 'cancelled'`),
        reviews: await day('reviews', 'created_at', REAL('author_id')),
      };
      out.recent = await describeAudit(db, (await db.query(
        `SELECT ${AUDIT_COLS} FROM ${AUDIT_FROM}
          WHERE a.action NOT IN ('panel.stepup') AND (a.result <> 'ok' OR a.action ~ '^(admin|maintenance|broadcast|settings|plan|verify|recovery|subscription|review|complaint|account|role|tariff|promo|license|emergency|record|registration)') ORDER BY a.id DESC LIMIT 10`)).rows);
      out.pendingRecovery = await one(`SELECT count(*)::int n FROM recovery_requests WHERE status = 'pending'`);
      out.staffChanges = await one(`SELECT count(*)::int n FROM staff_changes c JOIN users u ON u.id = c.user_id WHERE c.status = 'pending' AND u.role = 'admin'`);
    }
    if (!owner) {
      // Рабочая очередь админа: только то, что разрешено его правами.
      out.queue = {};
      if (perms.includes('complaints')) out.queue.complaints = await one(`SELECT count(*)::int n FROM complaints WHERE status IN ('open','appeal')`);
      if (perms.includes('verify_review')) out.queue.registrations = await one(`SELECT count(*)::int n FROM registration_requests WHERE status = 'pending'`);
      if (perms.includes('verify_review')) out.queue.verification = await one(`SELECT count(*)::int n FROM profiles WHERE verify_status = 'requested'`);
      if (perms.includes('moderate')) out.queue.hiddenReviews = await one(`SELECT count(*)::int n FROM reviews WHERE status = 'pending'`);
      // Заявки обычных админов на смену своих данных решает главный админ.
      if (req.auth.head) out.queue.staffChanges = await one(`SELECT count(*)::int n FROM staff_changes c JOIN users u ON u.id = c.user_id JOIN admin_profiles a ON a.user_id = c.user_id
         WHERE c.status = 'pending' AND u.role = 'admin' AND NOT a.head AND c.user_id <> $1`, [req.auth.user.id]);
      if (perms.includes('records')) out.queue.pendingRecords = await one(`SELECT count(*)::int n FROM appointments WHERE status IN ('new', 'pending') AND starts_at >= now()`);
    }
    return out;
  });

  // Журнал действий: только владелец. Админы журнал не видят (ни общий, ни свои записи). Изменения и удаления нет.
  const GROUPS = {
    logins: '^(panel\.login|app\.login|key\.|session\.|recovery\.)',
    changes: '^(settings|plan|subscription|admin|role|tariff|promo|account|record|license|maintenance|broadcast|announcement|emergency|platform)',
    deletion: '^deletion',
    moderation: '^(review|complaint|profile|verify|market|hk\.)',
  };
  const WHO = { owner: `a.actor_role = 'superadmin'`, admins: `a.actor_role = 'admin'`, users: `a.actor_role IN ('patient','doctor','clinic')`, system: `a.actor_role IS NULL AND a.result = 'ok'`,
    unknown: `a.actor_id IS NULL AND a.result <> 'ok'` };   // неудачный вход: кто это был, неизвестно
  const auditQuery = { type: 'object', additionalProperties: false, properties: {
    before: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 200 }, action: { type: 'string', maxLength: 60 },
    result: { enum: ['ok', 'denied', 'failed'] }, group: { enum: [...Object.keys(GROUPS), 'errors'] }, who: { enum: Object.keys(WHO) },
    from: { type: 'string', format: 'date-time' }, to: { type: 'string', format: 'date-time' }, q: { type: 'string', maxLength: 80 },
    codes: { type: 'string', maxLength: 6000, pattern: '^[a-z0-9_.,]*$' },   // действия и причины, название которых на экране подходит под поиск
    format: { enum: ['csv', 'json'] },
  } };
  /** Условие WHERE и параметры по фильтрам запроса. Все значения передаются параметрами. */
  function auditFilter(qs) {
    const args = [], where = [];
    const arg = (v) => { args.push(v); return `$${args.length}`; };
    if (qs.before != null) where.push(`a.id < ${arg(qs.before)}`);
    if (qs.action) where.push(`a.action LIKE ${arg(qs.action.replace(/[\\%_]/g, '\\$&'))} || '%'`);
    if (qs.result) where.push(`a.result = ${arg(qs.result)}`);
    if (qs.group === 'errors') where.push(`a.result <> 'ok'`); else if (qs.group) where.push(`a.action ~ ${arg(GROUPS[qs.group])}`);
    if (qs.who) where.push(WHO[qs.who]);
    if (qs.from) where.push(`a.ts >= ${arg(qs.from)}::timestamptz`);
    if (qs.to) where.push(`a.ts < ${arg(qs.to)}::timestamptz`);
    if (qs.q) {
      const like = arg(`%${qs.q.replace(/[\\%_]/g, '\\$&')}%`);
      const ps = personSearch(cfg.hmacKey, qs.q, 'u', args.length + 1); args.push(...ps.args);
      const codes = arg((qs.codes || '').split(',').filter(Boolean));
      where.push(`(a.action = ANY(${codes}::text[]) OR a.reason = ANY(${codes}::text[]) OR a.action ILIKE ${like} ESCAPE '\\' OR coalesce(a.target_id,'') ILIKE ${like} ESCAPE '\\' OR coalesce(a.reason,'') ILIKE ${like} ESCAPE '\\'
        OR coalesce(a.ip,'') ILIKE ${like} ESCAPE '\\' OR a.actor_id IN (SELECT u.id FROM users u WHERE ${ps.sql}) OR a.target_id IN (SELECT u.id::text FROM users u WHERE ${ps.sql}))`);
    }
    return { where: where.length ? where.join(' AND ') : 'true', args };
  }
  const auditRows = async (qs, limit) => {
    const f = auditFilter(qs);
    return describeAudit(db, (await db.query(`SELECT ${AUDIT_COLS} FROM ${AUDIT_FROM} WHERE ${f.where} ORDER BY a.id DESC LIMIT ${Number(limit)}`, f.args)).rows);
  };
  const owner = () => app.panel({ owner: true });

  app.get('/audit', { preHandler: owner(), schema: { querystring: auditQuery } }, (req) => auditRows(req.query, req.query.limit ?? 50));
  // Сколько записей подходит под фильтр (без учёта постраничной подгрузки).
  app.get('/audit/count', { preHandler: owner(), schema: { querystring: auditQuery } }, async (req) => {
    const { before, ...rest } = req.query, f = auditFilter(rest);
    return { total: (await db.query(`SELECT count(*)::int n FROM audit_log a WHERE ${f.where}`, f.args)).rows[0].n };
  });
  // Выгрузка по тем же фильтрам: CSV для Excel (UTF-8 с BOM, разделитель «;») или JSON. Ячейки CSV защищены от инъекции формул.
  const EXPORT_MAX = 50000;
  app.get('/audit/export', { preHandler: owner(), schema: { querystring: auditQuery } }, async (req, reply) => {
    const { before, limit, format = 'csv', ...filters } = req.query;
    const rows = (await auditRows(filters, EXPORT_MAX)).map(({ target, names, actor_erased, ...r }) => r);
    await audit(db, { req, action: 'audit.export', reason: 'export', after: { rows: rows.length, format, filters } });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    reply.header('cache-control', 'no-store').header('x-hk-rows', String(rows.length)).header('x-hk-truncated', rows.length >= EXPORT_MAX ? '1' : '0');
    if (format === 'json') {
      reply.header('content-type', 'application/json; charset=utf-8').header('content-disposition', `attachment; filename="healkap-audit-${stamp}.json"`);
      return JSON.stringify({ exportedAt: new Date().toISOString(), filters, rows: rows.map((r) => ({ ...r, ts: new Date(r.ts).toISOString() })) }, null, 1);
    }
    const cell = (v) => { const t = String(v ?? '').replace(/[\r\n;]+/g, ' '); return /^[=+\-@\t]/.test(t) ? `'${t}` : t; };
    const js = (v) => (v == null ? '' : JSON.stringify(v));
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="healkap-audit-${stamp}.csv"`);
    return '﻿' + ['№;время (UTC);кто;роль;действие;объект;id объекта;причина;результат;ip;было;стало',
      ...rows.map((r) => [r.id, new Date(r.ts).toISOString(), r.actor_name, r.actor_role, r.action, r.target_type, r.target_id, r.reason, r.result, r.ip, js(r.before), js(r.after)].map(cell).join(';'))].join('\r\n');
  });
  app.get('/audit/verify', { preHandler: app.panel({ owner: true }) }, async () => {
    const bad = await db.query(VERIFY_SQL);
    return { intact: bad.rowCount === 0, firstBrokenId: bad.rows[0]?.id ?? null };
  });

  // Запросы на удаление данных по закону: учёт и сроки. Одобрение сразу удаляет аккаунт (30 дней его можно восстановить) и закрывает заявку.
  app.get('/deletion-requests', { preHandler: app.panel({ owner: true }) }, async () =>
    (await db.query(`SELECT d.id, d.user_id, u.display_name, d.status, d.received_at, d.due_at, d.decision_note, (d.due_at < now() AND d.status IN ('received','verifying','approved')) AS overdue FROM deletion_requests d JOIN users u ON u.id = d.user_id ORDER BY d.received_at DESC LIMIT 100`)).rows);
  const NEXT = { received: ['verifying', 'rejected'], verifying: ['approved', 'rejected'], approved: ['executed'] };
  app.post('/deletion-requests/:id/transition', { preHandler: app.panel({ owner: true, stepup: true }), schema: { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', required: ['status', 'note'], properties: { status: { enum: ['verifying', 'approved', 'rejected', 'executed'] }, note: { type: 'string' } } } } }, async (req) => {
    const note = validateReason(req.body.note);
    return tx(db, async (q) => {
      const cur = (await q.query('SELECT status, user_id FROM deletion_requests WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) throw new HttpError(404, 'not_found');
      if (!(NEXT[cur.status] || []).includes(req.body.status)) throw new HttpError(409, 'bad_transition');
      // «Одобрить» — это и есть удаление, поэтому заявка сразу исполнена. Заявки, одобренные раньше, удаляют аккаунт при «executed».
      const approve = ['approved', 'executed'].includes(req.body.status), status = approve ? 'executed' : req.body.status;
      let purgeAt = null;
      if (approve) {
        purgeAt = await softDeleteUser(q, app, req, cur.user_id, note)
          || (await q.query(`SELECT purge_at FROM users WHERE id = $1 AND status = 'deleted'`, [cur.user_id])).rows[0]?.purge_at; // уже удалён в «Аккаунтах»
        if (!purgeAt) throw new HttpError(409, 'account_not_deletable');
      }
      await q.query('UPDATE deletion_requests SET status = $2, decision_note = $3 WHERE id = $1', [req.params.id, status, note]);
      await audit(q, { req, action: 'deletion.transition', targetType: 'deletion_request', targetId: req.params.id, before: { status: cur.status }, after: { status }, reason: note });
      return { ok: true, status, purgeAt };
    });
  });
}
