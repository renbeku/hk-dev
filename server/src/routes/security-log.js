// Журнал безопасности (только владелец): отфильтрованный взгляд на общий журнал действий.
// Данные те же, что в audit_log (только добавление, цепочка хешей); здесь они разложены по видам событий.
import { audit } from '../lib.js';
import { AUDIT_COLS, AUDIT_FROM, describeAudit } from '../audit-view.js';

// Вид события -> условие SQL по действию и результату.
const KINDS = {
  login_failed: `(action IN ('panel.login','app.login') AND result <> 'ok')`,
  stepup_failed: `(action = 'panel.stepup' AND result <> 'ok')`,
  denied: `(action IN ('access.denied','clinical.access_denied') OR result = 'denied')`,
  keys: `(action ~ '^(key\\.|recovery\\.|owner\\.init)')`,
  admins: `(action ~ '^(admin\\.|role\\.|staff\\.)')`,
  sessions: `(action ~ '^session\\.')`,
  platform: `(action ~ '^(maintenance\\.|emergency\\.|platform\\.|settings\\.features|settings\\.theme)')`,
};
const ALL = `(${Object.values(KINDS).join(' OR ')})`;
const kindCase = `CASE ${Object.entries(KINDS).map(([k, c]) => `WHEN ${c} THEN '${k}'`).join(' ')} END`;

export default async function (app) {
  const { db } = app;
  const owner = () => app.panel({ owner: true });
  const query = { type: 'object', properties: {
    kind: { enum: ['all', ...Object.keys(KINDS)] }, before: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 200 },
    ip: { type: 'string', maxLength: 45, pattern: '^[0-9a-fA-F:.]*$' },
  } };
  const cond = (kind) => (kind && kind !== 'all' ? KINDS[kind] : ALL);
  const events = async (kind, args) => describeAudit(db, (await db.query(
    `SELECT ${AUDIT_COLS}, k.kind FROM ${AUDIT_FROM}, LATERAL (SELECT ${kindCase} AS kind) k
      WHERE ($1::bigint IS NULL OR a.id < $1) AND ($2::text IS NULL OR a.ip = $2) AND ${cond(kind)} ORDER BY a.id DESC LIMIT $3`, args)).rows);

  // Сводка за 24 часа: сколько событий каждого вида, какие адреса чаще всего получали отказ, ряд по часам.
  app.get('/panel/security/summary', { preHandler: owner() }, async () => {
    const counts = (await db.query(
      `SELECT ${kindCase} AS kind, count(*)::int n FROM audit_log WHERE ts > now() - interval '24 hours' AND ${ALL} GROUP BY 1`)).rows;
    const byKind = Object.fromEntries(Object.keys(KINDS).map((k) => [k, counts.find((c) => c.kind === k)?.n ?? 0]));
    const topIps = (await db.query(
      `SELECT ip, count(*)::int n, max(ts) AS last_at FROM audit_log
        WHERE ts > now() - interval '24 hours' AND ip IS NOT NULL AND (${KINDS.login_failed} OR ${KINDS.stepup_failed} OR ${KINDS.denied})
        GROUP BY ip ORDER BY n DESC, last_at DESC LIMIT 5`)).rows;
    const hourly = (await db.query(
      `SELECT g AS hour, coalesce(c.n, 0)::int AS n FROM generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') g
         LEFT JOIN (SELECT date_trunc('hour', ts) h, count(*) n FROM audit_log
                     WHERE ts > now() - interval '24 hours' AND (${KINDS.login_failed} OR ${KINDS.stepup_failed} OR ${KINDS.denied}) GROUP BY 1) c ON c.h = g ORDER BY g`)).rows;
    const sessions = (await db.query(`SELECT count(*) FILTER (WHERE kind='panel')::int panel, count(*) FILTER (WHERE kind='app')::int app FROM sessions WHERE revoked_at IS NULL AND expires_at > now()`)).rows[0];
    const pendingRecovery = (await db.query(`SELECT count(*)::int n FROM recovery_requests WHERE status = 'pending'`).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n;
    return { byKind, topIps, hourly, sessions, pendingRecovery };
  });

  app.get('/panel/security/events', { preHandler: owner(), schema: { querystring: query } }, (req) =>
    events(req.query.kind, [req.query.before ?? null, req.query.ip ?? null, req.query.limit ?? 50]));

  // Выгрузка для хранения копии вне сервера. Ячейки защищены от инъекции формул.
  app.get('/panel/security/export', { preHandler: owner(), schema: { querystring: query } }, async (req, reply) => {
    const rows = await events(req.query.kind, [null, req.query.ip ?? null, 5000]);
    await audit(db, { req, action: 'audit.export', reason: 'security export', after: { rows: rows.length, kind: req.query.kind || 'all' } });
    const cell = (v) => { const t = String(v ?? '').replace(/[\r\n;]+/g, ' '); return /^[=+\-@\t]/.test(t) ? `'${t}` : t; };
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    reply.header('cache-control', 'no-store').header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="healkap-security-${stamp}.csv"`);
    // BOM — чтобы Excel сразу открывал кириллицу правильно.
    return '\uFEFF' + ['№;время (UTC);вид;роль;действие;объект;причина;результат;ip', ...rows.map((r) => [r.id, new Date(r.ts).toISOString(), r.kind, r.actor_role, r.action, `${r.target_type || ''} ${r.target_id || ''}`, r.reason, r.result, r.ip].map(cell).join(';'))].join('\r\n');
  });
}
