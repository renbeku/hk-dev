// Замещение в кабинете медцентра: когда оно заканчивается и что с ним при переносе отделения. Кто кого может заменить, решает stands в clinic-posts.js.
import { clinicAudit, endSessions } from './clinic.js';
import { DEPTS, WIDE, acting, stands } from './clinic-posts.js';
import { revokeKeys } from './clinic-keys.js';

/** Сотрудник id с филиалами, отделениями и должностью, которую он сейчас замещает. */
export const staffOf = async (q, id) => (await q.query(`SELECT m.*, a.post AS act_post, ${WIDE} AS wide, ${DEPTS} AS dept_ids FROM clinic_members m ${acting('member_id', 'a')} WHERE m.id = $1`, [id])).rows[0];

/** Закончить замещения, где сотрудник id участвует с любой стороны. Временный вход врача закрывается вместе с замещением. */
export async function endActing(q, id) {
  const list = (await q.query('UPDATE clinic_acting SET ended_at = now() WHERE ended_at IS NULL AND until > now() AND (member_id = $1 OR for_id = $1) RETURNING member_id, temp', [id])).rows;
  for (const a of list) if (a.temp) { await q.query('UPDATE clinic_members SET access_until = now(), updated_at = now() WHERE id = $1', [a.member_id]); await endSessions(q, 'member_id', a.member_id); await revokeKeys(q, a.member_id); }
  return list.length;
}

/** Должность, филиал или отделение одного из двоих сменились: если замещать по-прежнему нельзя, замещение заканчивается. Возвращает имена тех, у кого закончилось. */
export async function keepActing(q, req, id) {
  const list = (await q.query('SELECT member_id, for_id FROM clinic_acting WHERE ended_at IS NULL AND until > now() AND (member_id = $1 OR for_id = $1)', [id])).rows, ended = [];
  for (const a of list) {
    const who = await staffOf(q, a.member_id), instead = await staffOf(q, a.for_id);
    if (stands(who, instead) || !(await endActing(q, who.id))) continue;
    await clinicAudit(q, { req, action: 'member.acting_end', target: who.full_name, after: { instead: instead.full_name } }); ended.push(who.full_name);
  }
  return ended;
}

/** Кого из замещающих коснётся перенос отделения d в филиал branch: замещение хранит свою копию границы того, кого замещают. Новый филиал добавляется, прежний остаётся, только если там есть другое отделение из этой копии. */
export const movedActing = async (q, d, branch) => (await q.query(`SELECT a.id AS "actingId", m.id, m.full_name AS name, m.post, ARRAY(SELECT DISTINCT x FROM unnest(a.branch_ids || $3::uuid) x WHERE x = $3 OR x <> $4
      OR EXISTS (SELECT 1 FROM clinic_departments o WHERE o.clinic_id = a.clinic_id AND o.archived_at IS NULL AND o.id <> $1 AND o.branch_id = $4 AND o.id = ANY(a.department_ids))) AS now
    FROM clinic_acting a JOIN clinic_members m ON m.id = a.member_id WHERE a.clinic_id = $2 AND a.ended_at IS NULL AND a.until > now() AND a.reach = 'departments' AND a.branch_ids <> '{}' AND $1 = ANY(a.department_ids)`, [d.id, d.clinic_id, branch, d.branch_id])).rows;
