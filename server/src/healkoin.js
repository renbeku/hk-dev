// HealKoin: внутренние бонусные монеты. Баланс считается только по журналу healkoin_ledger, который нельзя изменить или удалить.
// Пока функция выключена, сервер ничего не начисляет и не записывает приглашения, а страница HealPay в приложении и кабинете медцентра только рассказывает о монетах.
// Вывода в деньги, переводов между людьми и покупки монет нет.
import { randomInt } from 'node:crypto';
import { tx, HttpError } from './lib.js';
import { notify } from './notify.js';

// Правил о монетах в legal.js ещё нет: без них сервер не даёт включить HealKoin. Когда раздел появится на ru, en и hy, поставить true
// (test/healkoin.test.js проверяет, что значение совпадает с документами).
export const LEGAL_READY = false;
export const gate = { legal: LEGAL_READY };   // меняют только тесты
export const DEFAULTS = { enabled: false, inviter: 100, invitee: 50, holdHours: 72, perDay: 10, perMonth: 50 };
export const coinRules = async (q) => ({ ...DEFAULTS, ...(await q.query(`SELECT value FROM platform_settings WHERE key = 'healkoin'`)).rows[0]?.value });

// PostgreSQL суммирует integer в bigint. Не сужаем до int32 и не округляем большие целые в JSON.
export function coinNumber(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new HttpError(409, 'coin_balance_range');
  return n;
}
export const balanceOf = async (q, userId) => coinNumber((await q.query('SELECT coalesce(sum(amount), 0)::text AS n FROM healkoin_ledger WHERE user_id = $1', [userId])).rows[0].n);

/** Запись в журнал. Возвращает false, если операция с таким номером уже есть. */
export async function addCoins(q, { op, userId, amount, kind, reason = null, actorId = null }) {
  if (!amount) return false;
  // Serialize retries by operation ID before the ledger's BEFORE INSERT balance check.
  // Otherwise retrying a successful full debit incorrectly fails when balance is already zero.
  await q.query("SELECT pg_advisory_xact_lock(hashtextextended('healkoin-op:' || $1, 0))", [op]);
  const prior = (await q.query('SELECT user_id, amount, kind, reason, actor_id FROM healkoin_ledger WHERE op_id=$1', [op])).rows[0];
  if (prior) {
    if (prior.user_id !== userId || prior.amount !== amount || prior.kind !== kind || prior.reason !== reason || prior.actor_id !== actorId) throw new HttpError(409, 'coin_op_conflict');
    return false;
  }
  return (await q.query(`INSERT INTO healkoin_ledger(op_id, user_id, amount, kind, reason, actor_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (op_id) DO NOTHING`,
    [op, userId, amount, kind, reason, actorId])).rowCount === 1;
}

const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // без похожих знаков: I, L, O, 0, 1
/** Код приглашения человека: создаётся, когда он первый раз открыл HealKoin. */
export async function codeOf(q, userId) {
  for (let i = 0; i < 5; i++) {
    const have = (await q.query('SELECT code FROM healkoin_codes WHERE user_id = $1', [userId])).rows[0];
    if (have) return have.code;
    await q.query('INSERT INTO healkoin_codes(user_id, code) VALUES($1,$2) ON CONFLICT DO NOTHING', [userId, Array.from({ length: 8 }, () => ABC[randomInt(ABC.length)]).join('')]);
  }
  throw new Error('healkoin code');
}

/** Новый аккаунт пришёл по приглашению. Вызывается внутри транзакции регистрации (регистрации идут по очереди, лимит не обойти). Неверный код регистрации не мешает. */
export async function recordInvite(q, inviteeId, code) {
  const r = code ? await coinRules(q) : null;
  if (!r?.enabled) return;
  // На одну почту бывает и пациент, и врач: сам себя человек не приглашает.
  const by = (await q.query(`SELECT u.id FROM healkoin_codes c JOIN users u ON u.id = c.user_id WHERE c.code = $1 AND u.status = 'active' AND u.is_open AND u.role IN ('patient','doctor')
    AND NOT EXISTS (SELECT 1 FROM users e WHERE e.id = $2 AND e.email_hash = u.email_hash)`, [code.trim().toUpperCase(), inviteeId])).rows[0]?.id;
  if (!by) return;
  const n = (await q.query(`SELECT count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS day, count(*)::int AS month
    FROM healkoin_invites WHERE inviter_id = $1 AND status <> 'over_limit' AND created_at > now() - interval '30 days'`, [by])).rows[0];
  const over = n.day >= r.perDay || n.month >= r.perMonth;
  await q.query(`INSERT INTO healkoin_invites(inviter_id, invitee_id, inviter_amount, invitee_amount, status, due_at, decided_at)
    VALUES($1,$2,$3,$4,$5, now() + make_interval(hours => $6), CASE WHEN $5 = 'over_limit' THEN now() END)`, [by, inviteeId, r.inviter, r.invitee, over ? 'over_limit' : 'waiting', r.holdHours]);
}

/** Срок проверки вышел: начисляем обоим. Он считается от открытия аккаунта (read-only.js), иначе приглашения можно набрать пустыми аккаунтами. Аккаунт на проверке или заблокирован: ждём, удалён: приглашение отклоняется. */
export async function coinsTick(app) {
  if (!(await coinRules(app.db)).enabled) return 0;
  const ids = (await app.db.query(`SELECT i.id FROM healkoin_invites i JOIN users e ON e.id = i.invitee_id LEFT JOIN users r ON r.id = i.inviter_id
    WHERE i.status = 'waiting' AND i.due_at <= now() AND (e.status IN ('deleted','rejected') OR (e.status = 'active' AND e.is_open AND e.opened_at + (i.due_at - i.created_at) <= now() AND (r.id IS NULL OR r.status IN ('active','deleted'))))
    ORDER BY i.due_at LIMIT 200`)).rows.map((x) => x.id);
  let paid = 0;
  for (const id of ids) {
    try {
      await tx(app.db, async (q) => {
        const i = (await q.query(`SELECT * FROM healkoin_invites WHERE id = $1 AND status = 'waiting' FOR UPDATE SKIP LOCKED`, [id])).rows[0];
        if (!i || !(await coinRules(q)).enabled) return;
        // Аккаунты держим до конца начисления: их не заблокируют и не удалят посередине.
        const st = Object.fromEntries((await q.query('SELECT id, status FROM users WHERE id = ANY($1) ORDER BY id FOR SHARE', [[i.inviter_id, i.invitee_id].filter(Boolean)])).rows.map((u) => [u.id, u.status]));
        const invitee = st[i.invitee_id], inviter = st[i.inviter_id] || 'deleted';
        const end = (status, reason = null) => q.query('UPDATE healkoin_invites SET status = $2, reason = $3, decided_at = now() WHERE id = $1', [id, status, reason]);
        if (['deleted', 'rejected'].includes(invitee)) return void await end('rejected', 'Аккаунт удалён или отклонён');
        if (invitee !== 'active' || !['active', 'deleted'].includes(inviter)) return;
        if (inviter === 'active' && await addCoins(q, { op: `invite:${id}:inviter`, userId: i.inviter_id, amount: i.inviter_amount, kind: 'inviter' }))
          await notify(q, app, i.inviter_id, { kind: 'coin_invite', title: 'Начислены HealKoin', body: `За приглашение: ${i.inviter_amount}`, open: 'coins' });
        if (await addCoins(q, { op: `invite:${id}:invitee`, userId: i.invitee_id, amount: i.invitee_amount, kind: 'invitee' }))
          await notify(q, app, i.invitee_id, { kind: 'coin_welcome', title: 'Начислены HealKoin', body: `За регистрацию по приглашению: ${i.invitee_amount}`, open: 'coins' });
        await end('paid'); paid++;
      });
    } catch (e) { app.log.error({ err: e.message, id }, 'healkoin invite'); }
  }
  return paid;
}
