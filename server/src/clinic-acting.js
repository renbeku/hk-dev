// Замещение в кабинете медцентра: когда оно заканчивается и что с ним при переносе отделения. Кто кого может заменить, решает stands в clinic-posts.js.
import { clinicAudit, endSessions } from './clinic.js';
import { CURRENT, DEPTS, WIDE, acting, stands } from './clinic-posts.js';
import { revokeKeys } from './clinic-keys.js';

/** Сотрудник id с филиалами, отделениями и должностью, которую он сейчас замещает. */
export const staffOf = async (q, id) => (await q.query(`SELECT m.*, (SELECT k.kind FROM clinics k WHERE k.user_id = m.clinic_id) AS kind, a.id AS act_id, a.post AS act_post, ${WIDE} AS wide, ${DEPTS} AS dept_ids FROM clinic_members m ${acting('member_id', 'a')} WHERE m.id = $1`, [id])).rows[0];

/** Закончить замещения, где сотрудник id участвует с любой стороны. Временный вход врача закрывается вместе с замещением. */
export async function endActing(q, id) {
  const list = (await q.query('UPDATE clinic_acting SET ended_at = now() WHERE ended_at IS NULL AND until > now() AND (member_id = $1 OR for_id = $1) RETURNING member_id, temp', [id])).rows;
  for (const a of list) if (a.temp) { await q.query('UPDATE clinic_members SET access_until = now(), updated_at = now() WHERE id = $1', [a.member_id]); await endSessions(q, 'member_id', a.member_id); await revokeKeys(q, a.member_id); }
  return list.length;
}

/** Должность, филиал или отделение одного из двоих сменились: если замещение уже не в силе или заменять по-прежнему нельзя, оно заканчивается. Возвращает имена тех, у кого закончилось. */
export async function keepActing(q, req, id) {
  const list = (await q.query('SELECT id, member_id, for_id, temp FROM clinic_acting WHERE ended_at IS NULL AND until > now() AND (member_id = $1 OR for_id = $1)', [id])).rows, ended = [];
  for (const a of list) {
    // У временного входа карточка повторяет границу того, кого замещают: приводим её к нынешней.
    if (a.temp) await q.query(`UPDATE clinic_members t SET branch_ids = m.branch_ids, reach = m.reach, department_ids = m.department_ids FROM ${CURRENT} m WHERE m.id = t.id AND m.act_post IS NOT NULL AND t.id = $1`, [a.member_id]);
    const who = await staffOf(q, a.member_id), instead = await staffOf(q, a.for_id);
    if ((who.act_id === a.id && stands(who, instead)) || !(await endActing(q, who.id))) continue;
    await clinicAudit(q, { req, action: 'member.acting_end', target: who.full_name, after: { instead: instead.full_name } }); ended.push(who.full_name);
  }
  return ended;
}

/** Врачи ушли из медцентра (clinic) или их аккаунт закрыт (во всех медцентрах): временный вход, сеансы и замещение заканчиваются. who: кого назвать в истории, если действует не сотрудник. */
export async function endDoctors(q, { doctors, clinic = null, req, who = 'HealKap' }) {
  const list = (await q.query(`SELECT DISTINCT m.id, m.clinic_id, m.full_name, f.full_name AS instead FROM clinic_acting a JOIN clinic_members m ON m.id = a.member_id JOIN clinic_members f ON f.id = a.for_id
    WHERE a.temp AND a.ended_at IS NULL AND a.until > now() AND m.doctor_id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR m.clinic_id = $2)`, [doctors, clinic])).rows;
  for (const m of list) {
    await endActing(q, m.id);
    await clinicAudit(q, { req, clinicId: m.clinic_id, member: req?.auth?.member || { full_name: who, role: 'healkap' }, action: 'member.acting_end', target: m.full_name, after: { instead: m.instead } });
  }
}

/** Кого из замещающих коснётся перенос отделения d в филиал branch: замещение хранит свою копию границы того, кого замещают. Новый филиал добавляется, прежний остаётся, только если там есть другое отделение из этой копии. */
export const movedActing = async (q, d, branch) => (await q.query(`SELECT a.id AS "actingId", m.id, m.full_name AS name, m.post, ARRAY(SELECT DISTINCT x FROM unnest(a.branch_ids || $3::uuid) x WHERE x = $3 OR x <> $4
      OR EXISTS (SELECT 1 FROM clinic_departments o WHERE o.clinic_id = a.clinic_id AND o.archived_at IS NULL AND o.id <> $1 AND o.branch_id = $4 AND o.id = ANY(a.department_ids))) AS now
    FROM clinic_acting a JOIN clinic_members m ON m.id = a.member_id WHERE a.clinic_id = $2 AND a.ended_at IS NULL AND a.until > now() AND a.reach = 'departments' AND a.branch_ids <> '{}' AND $1 = ANY(a.department_ids)`, [d.id, d.clinic_id, branch, d.branch_id])).rows;
