// Персонал: зарплаты и бухгалтерия, штрафы и премии, общий чат админов.
// Ведут супер админ (всем) и главный админ (обычным админам и модераторам; себе и другим главным — нет).
// Каждый админ видит свою зарплату, начисления и штрафы («Моя зарплата»).
// Чаты: общий чат команды и чат супер админа с главными админами.
import { TZ_SQL, localDay } from '../zone.js';
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { manageable } from './admins.js';
import { byCur, CURRENCIES, platformCurrency } from '../currency.js';

const MONTH = '^\\d{4}-(0[1-9]|1[0-2])$';
const money = { type: 'integer', minimum: 1, maximum: 100000000000 };
const idParams = { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } };
const cur = { enum: CURRENCIES };
/** Сумма в минимальных единицах подходит валюте: у рубля и доллара есть сотые, у драма только целые. */
const fits = (minor, c) => { if (c === 'AMD' && minor % 100) throw new HttpError(400, 'bad_amount'); };
const thisMonth = () => localDay().slice(0, 7);   // по поясу платформы
const monthStart = (m) => (m || thisMonth()) + '-01';
const IN_MONTH = `date_trunc('month', l.created_at AT TIME ZONE ${TZ_SQL}) = $1::date`;

export default async function (app) {
  const { db } = app;
  const staff = (extra = {}) => app.panel({ staff: true, ...extra });
  const owner = (extra = {}) => app.panel({ owner: true, ...extra });
  const panel = () => app.panel();
  const isOwner = (req) => req.auth.user.role === 'superadmin';
  // Только админы (не супер админ): чат команды и «моя зарплата».
  const adminOnly = (req) => { if (req.auth.user.role !== 'admin') throw new HttpError(403, 'admins_only'); };

  // ================= Бухгалтерия =================
  // Сводка за месяц: оклад, премии, штрафы, выплаты за месяц и общий остаток к выплате.
  app.get('/pay', { preHandler: staff(), schema: { querystring: { type: 'object', properties: { month: { type: 'string', pattern: MONTH } } } } }, async (req) => {
    const p = monthStart(req.query.month);
    // Суммы считаются отдельно по каждой валюте и между собой не складываются.
    const rows = (await db.query(
      `SELECT u.id, u.display_name AS name, u.status, a.head, a.title, a.salary_minor, a.salary_currency,
              (SELECT extract(epoch FROM updated_at)::bigint FROM admin_avatars av WHERE av.user_id = u.id) AS avatar_v,
              ($1 OR (NOT a.head AND u.id <> $2)) AS can_manage
         FROM users u JOIN admin_profiles a ON a.user_id = u.id
        WHERE u.role = 'admin' AND a.deleted_at IS NULL AND u.status <> 'revoked' ORDER BY a.head DESC, u.display_name`, [isOwner(req), req.auth.user.id])).rows;
    const sums = (await db.query(
      `SELECT l.user_id, l.currency,
              coalesce(sum(l.amount_minor) FILTER (WHERE l.kind = 'salary' AND l.period = $1::date), 0)::float8 AS salary,
              coalesce(sum(l.amount_minor) FILTER (WHERE l.kind = 'bonus' AND ${IN_MONTH}), 0)::float8 AS bonus,
              coalesce(-sum(l.amount_minor) FILTER (WHERE l.kind = 'fine' AND ${IN_MONTH}), 0)::float8 AS fine,
              coalesce(-sum(l.amount_minor) FILTER (WHERE l.kind = 'payout' AND ${IN_MONTH}), 0)::float8 AS payout,
              sum(l.amount_minor)::float8 AS balance
         FROM staff_ledger l WHERE l.cancelled_at IS NULL AND l.user_id = ANY($2) GROUP BY 1, 2`, [p, rows.map((r) => r.id)])).rows;
    const currency = await platformCurrency(db), KEYS = ['salary', 'bonus', 'fine', 'payout', 'balance'];
    const list = rows.map((r) => ({ ...r, salary_minor: +r.salary_minor,
      money: sums.filter((x) => x.user_id === r.id && KEYS.some((k) => x[k])).map(({ user_id, ...x }) => x).sort(byCur(currency)) }));
    const T = new Map(), t = (c) => T.get(c) || T.set(c, { currency: c, payroll: 0, ...Object.fromEntries(KEYS.map((k) => [k, 0])) }).get(c);
    t(currency);
    for (const r of list) { if (r.salary_minor) t(r.salary_currency).payroll += r.salary_minor; for (const m of r.money) for (const k of KEYS) t(m.currency)[k] += m[k]; }
    return { month: p.slice(0, 7), thisMonth: thisMonth(), currency, staff: list, totals: [...T.values()].sort(byCur(currency)) };
  });

  // Оклад в месяц.
  app.put('/:id/salary', { preHandler: staff({ noCooldown: true }), schema: { ...idParams, body: { type: 'object', required: ['salaryMinor', 'reason'], additionalProperties: false, properties: { salaryMinor: { type: 'integer', minimum: 0, maximum: 100000000000 }, currency: cur, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const t = await manageable(q, req, req.params.id), currency = await platformCurrency(q);   // новый оклад всегда в валюте платформы
      if (req.body.currency && req.body.currency !== currency) throw new HttpError(409, 'currency_changed');
      fits(req.body.salaryMinor, currency);
      await q.query('UPDATE admin_profiles SET salary_minor = $2, salary_currency = $3, updated_at = now() WHERE user_id = $1', [t.id, req.body.salaryMinor, currency]);
      await audit(q, { req, action: 'staff.salary', targetType: 'user', targetId: t.id, before: { salary: +t.salary_minor, currency: t.salary_currency }, after: { salary: req.body.salaryMinor, currency }, reason });
      return { ok: true };
    });
  });

  // Премия, штраф или выплата. Сумма всегда положительная, знак ставит сервер.
  app.post('/:id/entry', { preHandler: staff({ noCooldown: true }), schema: { ...idParams, body: { type: 'object', required: ['kind', 'amountMinor', 'reason'], additionalProperties: false, properties: { kind: { type: 'string', enum: ['bonus', 'fine', 'payout'] }, amountMinor: money, currency: cur, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const t = await manageable(q, req, req.params.id);
      const currency = req.body.currency || await platformCurrency(q); fits(req.body.amountMinor, currency);
      const amount = req.body.kind === 'bonus' ? req.body.amountMinor : -req.body.amountMinor;
      const e = (await q.query('INSERT INTO staff_ledger(user_id, kind, amount_minor, note, created_by, currency) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [t.id, req.body.kind, amount, reason.slice(0, 500), req.auth.user.id, currency])).rows[0];
      await audit(q, { req, action: 'staff.' + req.body.kind, targetType: 'user', targetId: t.id, after: { entry: e.id, amount, currency }, reason });
      return { id: e.id };
    });
  });

  // Начислить оклад за месяц всем, кем руководит текущий пользователь (повторно за тот же месяц не начисляется).
  app.post('/payroll', { preHandler: staff({ noCooldown: true }), schema: { body: { type: 'object', required: ['month', 'reason'], additionalProperties: false, properties: { month: { type: 'string', pattern: MONTH }, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    if (req.body.month > thisMonth()) throw new HttpError(400, 'future_month');
    const p = monthStart(req.body.month);
    return tx(db, async (q) => {
      const r = await q.query(
        `INSERT INTO staff_ledger(user_id, kind, amount_minor, period, note, created_by, currency)
         SELECT u.id, 'salary', a.salary_minor, $1::date, 'Оклад за ' || to_char($1::date, 'MM.YYYY'), $2, a.salary_currency
           FROM users u JOIN admin_profiles a ON a.user_id = u.id
          WHERE u.role = 'admin' AND u.status = 'active' AND a.deleted_at IS NULL AND a.salary_minor > 0
            AND ($3 OR (NOT a.head AND u.id <> $2))
            AND NOT EXISTS (SELECT 1 FROM staff_ledger l WHERE l.user_id = u.id AND l.kind = 'salary' AND l.period = $1::date AND l.cancelled_at IS NULL)
         ORDER BY u.id
         ON CONFLICT (user_id, period) WHERE kind = 'salary' AND cancelled_at IS NULL DO NOTHING
         RETURNING user_id, amount_minor, currency`, [p, req.auth.user.id, isOwner(req)]);
      const by = {}; for (const x of r.rows) by[x.currency] = (by[x.currency] || 0) + +x.amount_minor;
      const total = Object.entries(by).map(([currency, amount]) => ({ currency, amount }));
      await audit(q, { req, action: 'staff.payroll', targetType: 'month', targetId: p.slice(0, 7), after: { people: r.rowCount, total }, reason });
      return { people: r.rowCount, total };
    });
  });

  // Начисления и удержания сотрудника.
  app.get('/:id/entries', { preHandler: staff(), schema: idParams }, async (req) => tx(db, async (q) => {
    const t = await manageable(q, req, req.params.id);
    return { id: t.id, name: t.display_name, entries: await entries(q, t.id) };
  }));
  const entries = async (q, uid) => (await q.query(
    `SELECT l.id, l.kind, l.amount_minor::bigint AS amount, l.currency, to_char(l.period, 'YYYY-MM') AS period, l.note, l.created_at, l.cancelled_at,
            CASE WHEN b.role = 'superadmin' THEN 'Супер админ' ELSE b.display_name END AS by_name
       FROM staff_ledger l LEFT JOIN users b ON b.id = l.created_by WHERE l.user_id = $1 ORDER BY l.created_at DESC LIMIT 200`, [uid])).rows.map((e) => ({ ...e, amount: +e.amount }));

  // Отменить ошибочную строку (она остаётся в истории зачёркнутой).
  app.post('/entries/:eid/cancel', { preHandler: staff({ noCooldown: true }), schema: { params: { type: 'object', properties: { eid: { type: 'integer', minimum: 1 } } }, body: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const e = (await q.query('SELECT id, user_id, kind, amount_minor, currency FROM staff_ledger WHERE id = $1 AND cancelled_at IS NULL FOR UPDATE', [req.params.eid])).rows[0];
      if (!e) throw new HttpError(404, 'not_found');
      await manageable(q, req, e.user_id);
      await q.query('UPDATE staff_ledger SET cancelled_at = now(), cancelled_by = $2 WHERE id = $1', [e.id, req.auth.user.id]);
      await audit(q, { req, action: 'staff.entry_cancel', targetType: 'user', targetId: e.user_id, before: { entry: e.id, kind: e.kind, amount: +e.amount_minor, currency: e.currency }, reason });
      return { ok: true };
    });
  });

  // Моя зарплата: оклад, остаток к выплате и все начисления и удержания.
  app.get('/me', { preHandler: panel() }, async (req) => {
    adminOnly(req);
    const a = (await db.query('SELECT title, salary_minor, salary_currency, head FROM admin_profiles WHERE user_id = $1', [req.auth.user.id])).rows[0] || {};
    const currency = await platformCurrency(db);
    const bal = (await db.query('SELECT currency, sum(amount_minor)::float8 AS amount FROM staff_ledger WHERE user_id = $1 AND cancelled_at IS NULL GROUP BY 1 HAVING sum(amount_minor) <> 0', [req.auth.user.id])).rows.sort(byCur(currency));
    return { title: a.title || '', head: !!a.head, salary_minor: +(a.salary_minor || 0), salary_currency: a.salary_currency || currency, balance: bal.length ? bal : [{ currency, amount: 0 }], entries: await entries(db, req.auth.user.id) };
  });

  // ================= Общий чат админов =================
  const chatOn = async () => (await db.query(`SELECT value FROM platform_settings WHERE key = 'staff_chat'`)).rows[0]?.value?.enabled !== false;
  const banOf = async (uid) => (await db.query('SELECT until, reason FROM staff_chat_bans WHERE user_id = $1 AND (until IS NULL OR until > now())', [uid])).rows[0] || null;

  // Каналы: team — общий чат команды (все админы и супер админ), heads — супер админ и главные админы.
  // Супер админ видит и пишет во все чаты. Выключатель (только супер админ) закрывает общий чат для админов.
  const chanSchema = { type: 'string', enum: ['team', 'heads'] };
  const canChannel = (req, ch) => req.auth.user.role === 'superadmin' || (ch === 'team' ? req.auth.user.role === 'admin' : !!req.auth.head);
  app.get('/chat', { preHandler: panel(), schema: { querystring: { type: 'object', properties: { after: { type: 'integer', minimum: 0 }, channel: chanSchema } } } }, async (req) => {
    const ch = req.query.channel || 'team';
    if (!canChannel(req, ch)) throw new HttpError(403, 'chat_forbidden');
    const on = ch === 'heads' || await chatOn();
    if (!on && !isOwner(req)) return { enabled: false, messages: [] };
    const after = req.query.after || 0;
    const rows = (await db.query(
      `SELECT * FROM (SELECT m.id, m.user_id, m.body, m.created_at, CASE WHEN u.role = 'superadmin' THEN 'Супер админ' ELSE u.display_name END AS name,
              a.title, coalesce(a.head, false) AS head, (u.role = 'superadmin') AS owner,
              (SELECT extract(epoch FROM updated_at)::bigint FROM admin_avatars av WHERE av.user_id = m.user_id) AS avatar_v
         FROM staff_chat m LEFT JOIN users u ON u.id = m.user_id LEFT JOIN admin_profiles a ON a.user_id = m.user_id
        WHERE m.channel = $2 AND m.id > $1 ORDER BY m.id ${req.query.after !== undefined ? 'ASC' : 'DESC'} LIMIT 300) t ORDER BY id`, [after, ch])).rows;
    return { enabled: on, channel: ch, me: req.auth.user.id, canModerate: isOwner(req) || !!req.auth.head, ban: isOwner(req) ? null : await banOf(req.auth.user.id),
      messages: rows.map((m) => ({ ...m, id: +m.id, mine: m.user_id === req.auth.user.id })) };
  });

  app.post('/chat', { preHandler: panel(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['body'], additionalProperties: false, properties: { body: { type: 'string', minLength: 1, maxLength: 2000 }, channel: chanSchema } } } }, async (req) => {
    const ch = req.body.channel || 'team';
    if (!canChannel(req, ch)) throw new HttpError(403, 'chat_forbidden');
    if (ch === 'team' && !isOwner(req) && !(await chatOn())) throw new HttpError(403, 'chat_disabled');
    if (!isOwner(req)) { const ban = await banOf(req.auth.user.id); if (ban) throw new HttpError(403, 'chat_banned', { until: ban.until }); }
    const body = req.body.body.trim();
    if (!body) throw new HttpError(400, 'empty');
    const m = await tx(db, async (q) => {
      // ID должен становиться виден по порядку внутри канала, даже при одновременных отправках.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['staff-chat:' + ch]);
      return (await q.query('INSERT INTO staff_chat(user_id, body, channel) VALUES($1,$2,$3) RETURNING id, created_at', [req.auth.user.id, body, ch])).rows[0];
    });
    return { id: +m.id, created_at: m.created_at };
  });

  // Участники чата и запреты писать — для супер админа и главных админов.
  app.get('/chat/members', { preHandler: staff() }, async (req) => ({
    enabled: await chatOn(),
    members: (await db.query(
      `SELECT u.id, u.display_name AS name, a.title, a.head, b.until, b.reason, (b.user_id IS NOT NULL AND (b.until IS NULL OR b.until > now())) AS banned,
              ($1 OR (NOT a.head AND u.id <> $2)) AS can_manage
         FROM users u JOIN admin_profiles a ON a.user_id = u.id LEFT JOIN staff_chat_bans b ON b.user_id = u.id
        WHERE u.role = 'admin' AND u.status = 'active' AND a.deleted_at IS NULL ORDER BY a.head DESC, u.display_name`, [isOwner(req), req.auth.user.id])).rows,
  }));

  // Запретить писать: на minutes минут или навсегда (minutes не указан).
  app.post('/chat/:id/ban', { preHandler: staff({ noCooldown: true }), schema: { ...idParams, body: { type: 'object', required: ['reason'], additionalProperties: false, properties: { minutes: { type: 'integer', minimum: 1, maximum: 525600 }, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const t = await manageable(q, req, req.params.id);
      const until = req.body.minutes ? new Date(Date.now() + req.body.minutes * 60000) : null;
      await q.query(`INSERT INTO staff_chat_bans(user_id, until, reason, by_id) VALUES($1,$2,$3,$4)
                     ON CONFLICT (user_id) DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason, by_id = EXCLUDED.by_id, created_at = now()`, [t.id, until, reason, req.auth.user.id]);
      await audit(q, { req, action: 'staff.chat_ban', targetType: 'user', targetId: t.id, after: { until }, reason });
      return { ok: true, until };
    });
  });
  app.post('/chat/:id/unban', { preHandler: staff({ noCooldown: true }), schema: { ...idParams, body: { type: 'object', additionalProperties: false, properties: { reason: { type: 'string' } } } } }, async (req) => tx(db, async (q) => {
    const t = await manageable(q, req, req.params.id);
    const r = await q.query('DELETE FROM staff_chat_bans WHERE user_id = $1', [t.id]);
    if (r.rowCount) await audit(q, { req, action: 'staff.chat_unban', targetType: 'user', targetId: t.id, reason: req.body?.reason || null });
    return { ok: true };
  }));

  // Включить или выключить чат — только супер админ.
  app.put('/chat/settings', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['enabled'], additionalProperties: false, properties: { enabled: { type: 'boolean' }, reason: { type: 'string' } } } } }, async (req) => tx(db, async (q) => {
    await q.query(`INSERT INTO platform_settings(key, value) VALUES('staff_chat', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [{ enabled: req.body.enabled }]);
    await audit(q, { req, action: req.body.enabled ? 'staff.chat_on' : 'staff.chat_off', targetType: 'setting', targetId: 'staff_chat', reason: req.body.reason || null });
    return { ok: true };
  }));
}
