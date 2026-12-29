// Полное удаление аккаунта: стираются сам пользователь и все строки, которые на него ссылаются
// (профиль, фото, отзывы, записи, сеансы, доставки сообщений и т.д.). Журнал действий не трогается.
// Приёмы и прошлые смены в медцентре остаются в его учёте без связи с аккаунтом (keepForClinics).
// Связи берутся из самой базы (внешние ключи), поэтому новые таблицы не нужно добавлять сюда вручную.
import { accountKey } from './lab-results.js';
import { audit, tx, revokeUserSessions } from './lib.js';
import { dropAppts, lockUserAppts } from './appt-care.js';
import { withoutDoctors } from './catalog.js';

const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('bad identifier ' + s); return `"${s}"`; };

let FKS = null;
export async function foreignKeys(q) {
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
export async function del(q, fks, table, col, ids, depth = 0) {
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

/** Приёмы и прошлые смены врача остаются у медцентров: вместо аккаунта у них имя и специальность в clinic_ex_doctors, у каждого медцентра своя строка. */
async function keepForClinics(q, app, userId) {
  // Сначала врач уходит из медцентров: база убирает его будущие смены и ставит последний рабочий день в «Персонале», пока связь ещё есть.
  for (const { clinic_id: c } of (await q.query('SELECT clinic_id FROM clinic_staff WHERE doctor_id = $1 ORDER BY clinic_id', [userId])).rows) await withoutDoctors(q, app, c, () => q.query('DELETE FROM clinic_staff WHERE doctor_id = $1 AND clinic_id = $2', [userId, c]));
  const kept = (await q.query(`INSERT INTO clinic_ex_doctors(clinic_id, name, specialty)
    SELECT x.clinic_id, u.display_name, coalesce(p.specialty, '') FROM users u LEFT JOIN profiles p ON p.user_id = u.id
      CROSS JOIN (SELECT clinic_id FROM appointments WHERE doctor_id = $1 AND clinic_id IS NOT NULL AND clinic_id <> $1 UNION SELECT clinic_id FROM clinic_shifts WHERE doctor_id = $1) x
     WHERE u.id = $1 RETURNING id, clinic_id`, [userId])).rows;
  for (const e of kept) for (const table of ['appointments', 'clinic_shifts']) await q.query(`UPDATE ${table} SET ex_doctor_id = $2, doctor_id = NULL WHERE doctor_id = $1 AND clinic_id = $3`, [userId, e.id, e.clinic_id]);
}

/**
 * Стирает аккаунт (только пациент, врач или медцентр) в рамках переданной транзакции. Возвращает true, если было что удалять.
 * expired: стереть, только если аккаунт и сейчас удалён, а его 30 дней вышли. Проверка идёт под замком строки: пока очередь дошла до аккаунта, его могли восстановить.
 */
export async function purgeUser(q, userId, app, req, { expired = false } = {}) {
  await lockUserAppts(q, userId);
  const u = (await q.query(`SELECT id FROM users WHERE id = $1 AND role IN ('patient','doctor','clinic') AND (NOT $2::boolean OR (status = 'deleted' AND purge_at <= now())) FOR UPDATE`, [userId, expired])).rows[0];
  if (!u) return false;
  await dropAppts(q, app, userId, req);   // вторая сторона и медцентр узнают об отмене, время освобождается
  // Записи медцентра остаются в его учёте уже без связи с аккаунтом, личные записи пациента и врача стираются.
  await q.query('DELETE FROM appointments WHERE ($1 IN (patient_id, doctor_id) AND clinic_id IS NULL) OR (doctor_id = $1 AND clinic_id = $1)', [userId]);
  await keepForClinics(q, app, userId);
  if ((await q.query('SELECT 1 FROM lab_result_keys WHERE lab_id = $1', [userId])).rowCount) await q.query('UPDATE lab_result_keys SET chain = $2 WHERE lab_id = $1', [userId, JSON.stringify((await accountKey(q, userId)).chain)]);
  await q.query('UPDATE lab_results SET lk = NULL, ln = NULL WHERE lab_id = $1', [userId]);   // лаборатории больше нет: файлы остаются только у пациентов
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
    WHERE u.id = o.id AND u.role IN ('patient','doctor','clinic') AND u.status IN ('active','suspended','invited','pending','rejected') RETURNING o.old, u.purge_at`, [userId])).rows[0];
  if (!r) return null;
  await dropAppts(q, app, userId, req);
  await revokeUserSessions(q, userId);
  await q.query('DELETE FROM push_subscriptions WHERE user_id = $1', [userId]);
  await q.query(`UPDATE hk_calls SET status = 'ended', end_reason = 'deleted', ended_at = now() WHERE user_id = $1 AND status <> 'ended'`, [userId]);
  await audit(q, { req, action: 'account.delete', targetType: 'user', targetId: userId, before: { status: r.old }, after: { status: 'deleted', purgeAt: r.purge_at }, reason });
  return r.purge_at;
}

/** Фоновая очистка: аккаунты, у которых истёк 30-дневный срок после удаления. Возвращает, сколько стёрто. */
export async function purgeExpired(app) {
  const ids = (await app.db.query(`SELECT id FROM users WHERE status = 'deleted' AND purge_at <= now() LIMIT 50`)).rows.map((r) => r.id);
  let done = 0;
  for (const id of ids) {
    try {
      done += await tx(app.db, async (q) => {
        const role = (await q.query('SELECT role FROM users WHERE id = $1', [id])).rows[0]?.role;   // роль остаётся в журнале, имя нет
        if (!(await purgeUser(q, id, app, undefined, { expired: true }))) return 0;   // за это время восстановили или уже стёрли
        await audit(q, { action: 'account.purge_auto', targetType: 'user', targetId: id, before: { role }, reason: 'Истёк срок 30 дней после удаления' });
        return 1;
      });
    } catch (e) { app.log.error({ err: e.message, id }, 'purge failed'); }
  }
  return done;
}
