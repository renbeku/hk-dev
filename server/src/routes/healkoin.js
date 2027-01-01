// HealKoin. Приложение: баланс, история и приглашение (пациент и врач). Панель, только супер админ: правила, проверка приглашений, история и исправления.
import { audit, tx, HttpError, validateReason, personSearch } from '../lib.js';
import { notify } from '../notify.js';
import { addCoins, balanceOf, coinNumber, codeOf, coinRules, DEFAULTS, gate } from '../healkoin.js';

const idParams = { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } };
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const RULES = { enabled: { type: 'boolean' }, inviter: int(0, 10000), invitee: int(0, 10000), holdHours: int(1, 720), perDay: int(1, 1000), perMonth: int(1, 10000) };
const LOG = 'SELECT l.id::text, l.amount, l.kind, l.reason, l.created_at AS at';

export async function appHealkoin(app) {
  const { db } = app;
  app.get('/app/coins', { preHandler: app.appAuth() }, async (req) => {
    const r = await coinRules(db), u = req.auth.user;
    if (!r.enabled || !['patient', 'doctor'].includes(u.role)) return { on: false };
    const n = (await db.query(`SELECT count(*) FILTER (WHERE status = 'waiting')::int AS waiting, count(*) FILTER (WHERE status = 'paid')::int AS paid FROM healkoin_invites WHERE inviter_id = $1`, [u.id])).rows[0];
    return { on: true, balance: await balanceOf(db, u.id), code: await codeOf(db, u.id), invites: n,
      rules: { inviter: r.inviter, invitee: r.invitee, holdHours: r.holdHours, perDay: r.perDay, perMonth: r.perMonth },
      history: (await db.query(`${LOG} FROM healkoin_ledger l WHERE l.user_id = $1 ORDER BY l.id DESC LIMIT 100`, [u.id])).rows };
  });
}

export default async function (app) {
  const { db } = app;
  const owner = (o = {}) => app.panel({ owner: true, ...o });
  const change = () => owner({ stepup: true, noCooldown: true });

  app.get('/', { preHandler: owner() }, async () => ({
    rules: await coinRules(db), legalReady: gate.legal,
    totals: (await db.query(`SELECT coalesce(sum(amount), 0)::text AS balance, count(DISTINCT user_id)::int AS people FROM healkoin_ledger`)).rows[0],
    waiting: (await db.query(`SELECT count(*)::int AS n FROM healkoin_invites WHERE status = 'waiting'`)).rows[0].n,
    // same_ip: пригласивший и новый аккаунт входили с одного адреса. Это повод посмотреть, а не доказательство: семья сидит в одной сети.
    invites: (await db.query(`SELECT i.id, i.status, i.created_at AS at, i.due_at AS due, i.reason, i.inviter_amount AS "inviterAmount", i.invitee_amount AS "inviteeAmount",
        r.display_name AS inviter, e.display_name AS invitee, e.status AS "inviteeStatus",
        EXISTS (SELECT 1 FROM sessions a JOIN sessions b ON b.ip = a.ip WHERE a.user_id = i.inviter_id AND b.user_id = i.invitee_id) AS "sameIp"
      FROM healkoin_invites i JOIN users e ON e.id = i.invitee_id LEFT JOIN users r ON r.id = i.inviter_id ORDER BY (i.status = 'waiting') DESC, i.created_at DESC LIMIT 100`)).rows,
    history: (await db.query(`${LOG}, u.display_name AS name FROM healkoin_ledger l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 100`)).rows,
  }));

  app.put('/', { preHandler: change(), schema: { body: { type: 'object', additionalProperties: false, required: [...Object.keys(DEFAULTS), 'reason'], properties: { ...RULES, reason: { type: 'string' } } } } }, async (req) => {
    const { reason: why, ...after } = req.body, reason = validateReason(why);
    if (after.perDay > after.perMonth) throw new HttpError(400, 'coin_limits');
    if (after.enabled && !gate.legal) throw new HttpError(409, 'coin_no_legal');
    return tx(db, async (q) => {
      const before = await coinRules(q);
      await q.query(`INSERT INTO platform_settings(key, value, updated_by) VALUES('healkoin', $1, $2)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(after), req.auth.user.id]);
      await audit(q, { req, action: 'settings.healkoin', targetType: 'setting', targetId: 'healkoin', before, after, reason });
      return { ok: true };
    });
  });

  app.post('/invites/:id/reject', { preHandler: change(), schema: { params: idParams, body: { type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const r = (await q.query(`UPDATE healkoin_invites SET status = 'rejected', reason = $2, decided_at = now(), decided_by = $3 WHERE id = $1 AND status = 'waiting' RETURNING invitee_id`, [req.params.id, reason, req.auth.user.id])).rows[0];
      if (!r) throw new HttpError(409, 'coin_invite_decided');
      await audit(q, { req, action: 'coin.invite_reject', targetType: 'user', targetId: r.invitee_id, reason });
      return { ok: true };
    });
  });

  app.get('/users', { preHandler: owner(), schema: { querystring: { type: 'object', required: ['q'], properties: { q: { type: 'string', minLength: 2, maxLength: 80 } } } } }, async (req) => {
    const s = personSearch(app.cfg.hmacKey, req.query.q);
    return (await db.query(`SELECT u.id, u.display_name AS name, u.role, (SELECT coalesce(sum(amount), 0)::text FROM healkoin_ledger l WHERE l.user_id = u.id) AS balance
      FROM users u WHERE u.role IN ('patient','doctor') AND u.status = 'active' AND NOT u.demo AND ${s.sql} ORDER BY u.display_name, u.id LIMIT 20`, s.args)).rows.map((r) => ({ ...r, balance: coinNumber(r.balance) }));
  });

  // Исправление: новая запись в журнале с причиной. Сам баланс не меняет никто. opId: повтор того же запроса второй раз не запишется.
  app.post('/users/:id/adjust', { preHandler: change(), schema: { params: idParams, body: { type: 'object', additionalProperties: false, required: ['opId', 'amount', 'reason'], properties: { opId: { type: 'string', format: 'uuid' }, amount: int(-10000, 10000), reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason), { amount } = req.body, id = req.params.id;
    if (!amount) throw new HttpError(400, 'bad_request');
    try {
      return await tx(db, async (q) => {
        if (!(await coinRules(q)).enabled) throw new HttpError(409, 'coin_off');
        if (!(await q.query(`SELECT 1 FROM users WHERE id = $1 AND role IN ('patient','doctor') AND status = 'active' FOR SHARE`, [id])).rows[0]) throw new HttpError(404, 'not_found');
        if (await addCoins(q, { op: 'adjust:' + req.body.opId.toLowerCase(), userId: id, amount, kind: 'adjust', reason, actorId: req.auth.user.id })) {
          await audit(q, { req, action: 'coin.adjust', targetType: 'user', targetId: id, after: { amount }, reason });
          await notify(q, app, id, { kind: 'coin_adjust', title: 'Баланс HealKoin изменён', body: `Изменение: ${amount > 0 ? '+' : '−'}${Math.abs(amount)}. Причина: ${reason}`, open: 'coins' });
        }
        return { ok: true, balance: await balanceOf(q, id) };
      });
    } catch (e) { if (e.code === 'HK001') throw new HttpError(409, 'coin_low_balance'); throw e; }
  });
}
