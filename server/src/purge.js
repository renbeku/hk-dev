// Полное удаление аккаунта: стираются сам пользователь и все строки, которые на него ссылаются
// (профиль, фото, отзывы, записи, сеансы, доставки сообщений и т.д.). Журнал действий не трогается.
// Связи берутся из самой базы (внешние ключи), поэтому новые таблицы не нужно добавлять сюда вручную.
import { audit, tx, revokeUserSessions } from './lib.js';
import { dropAppts, lockUserAppts } from './appt-care.js';

const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('bad identifier ' + s); return `"${s}"`; };

let FKS = null;
async function foreignKeys(q) {
  if (FKS) return FKS;
  FKS = (await q.query(`
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, c.confrelid::regclass::text AS ref, ra.attname AS refcol,
           a.attnotnull AS notnull, c.confdeltype::text AS deltype
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND cardinality(c.conkey) = 1`)).rows;
  return FKS;
}

/** Удаляет строки table, где col = ANY(ids), предварительно разобравшись со всеми строками, которые на них ссылаются. */
async function del(q, fks, table, col, ids, depth = 0) {
  if (!ids.length) return;
  if (depth > 8) throw new Error('purge: too deep at ' + table);
  for (const fk of fks.filter((f) => f.ref === table)) {
    if (fk.deltype === 'c') continue; // база удалит сама (ON DELETE CASCADE)
    const vals = fk.refcol === col ? ids : (await q.query(`SELECT ${ident(fk.refcol)} AS v FROM ${ident(table)} WHERE ${ident(col)} = ANY($1)`, [ids])).rows.map((r) => r.v);
    if (!vals.length) continue;
    if (fk.notnull) await del(q, fks, fk.tbl, fk.col, vals, depth + 1);
    // Необязательная ссылка (например, «кем создано») просто обнуляется. Сначала проверяем, есть ли такие строки:
    // в таблицы только для добавления (рассылки HealKap) приложение писать не может, и трогать их не нужно.
    else if (fk.deltype !== 'n' && (await q.query(`SELECT 1 FROM ${ident(fk.tbl)} WHERE ${ident(fk.col)} = ANY($1) LIMIT 1`, [vals])).rowCount)
      await q.query(`UPDATE ${ident(fk.tbl)} SET ${ident(fk.col)} = NULL WHERE ${ident(fk.col)} = ANY($1)`, [vals]);
  }
  await q.query(`DELETE FROM ${ident(table)} WHERE ${ident(col)} = ANY($1)`, [ids]);
}

/** Стирает аккаунт (только пациент, врач или медцентр) в рамках переданной транзакции. Возвращает true, если было что удалять. */
export async function purgeUser(q, userId, app, req) {
  await lockUserAppts(q, userId);
  const u = (await q.query(`SELECT id FROM users WHERE id = $1 AND role IN ('patient','doctor','clinic') FOR UPDATE`, [userId])).rows[0];
  if (!u) return false;
  await dropAppts(q, app, userId, req);   // вторая сторона и медцентр узнают об отмене, время освобождается
  // Записи медцентра остаются в его учёте уже без связи с аккаунтом, личные записи пациента стираются.
  await q.query('DELETE FROM appointments WHERE patient_id = $1 AND clinic_id IS NULL', [userId]);
  await q.query('SELECT hk_delete_post(id) FROM hk_posts WHERE author_id = $1', [userId]);   // свои посты в ленте: таблица только для добавления, удаляет функция
  await del(q, await foreignKeys(q), 'users', 'id', [userId]);
  return true;
}

/**
 * Мягкое удаление: аккаунт сразу перестаёт работать, через 30 дней purgeExpired стирает его; до этого его можно восстановить.
 * Будущие записи отменяются сразу, вторая сторона и медцентр получают уведомление. После восстановления записи не возвращаются.
 * Возвращает дату стирания или null, если удалять нечего (нет такого аккаунта, уже удалён, отозван).
 */
export async function softDeleteUser(q, app, req, userId, reason) {
  await lockUserAppts(q, userId);
  const r = (await q.query(`UPDATE users u SET status_before_delete = u.status, status = 'deleted', deleted_at = now(), purge_at = now() + interval '30 days'
    FROM (SELECT id, status AS old FROM users WHERE id = $1 FOR UPDATE) o
    WHERE u.id = o.id AND u.role IN ('patient','doctor','clinic') AND u.status IN ('active','suspended','invited') RETURNING o.old, u.purge_at`, [userId])).rows[0];
  if (!r) return null;
  await dropAppts(q, app, userId, req);
  await revokeUserSessions(q, userId);
  await q.query('DELETE FROM push_subscriptions WHERE user_id = $1', [userId]);
  await q.query(`UPDATE hk_calls SET status = 'ended', end_reason = 'deleted', ended_at = now() WHERE user_id = $1 AND status <> 'ended'`, [userId]);
  await audit(q, { req, action: 'account.delete', targetType: 'user', targetId: userId, before: { status: r.old }, after: { status: 'deleted', purgeAt: r.purge_at }, reason });
  return r.purge_at;
}

/** Фоновая очистка: аккаунты, у которых истёк 30-дневный срок после удаления. */
export async function purgeExpired(app) {
  const ids = (await app.db.query(`SELECT id FROM users WHERE status = 'deleted' AND purge_at <= now() LIMIT 50`)).rows.map((r) => r.id);
  for (const id of ids) {
    try {
      await tx(app.db, async (q) => {
        const role = (await q.query('SELECT role FROM users WHERE id = $1', [id])).rows[0]?.role;   // роль остаётся в журнале, имя нет
        if (await purgeUser(q, id, app)) await audit(q, { action: 'account.purge_auto', targetType: 'user', targetId: id, before: { role }, reason: 'Истёк срок 30 дней после удаления' });
      });
    } catch (e) { app.log.error({ err: e.message, id }, 'purge failed'); }
  }
  return ids.length;
}
