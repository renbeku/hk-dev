// Персонал медцентра одним списком: сотрудники с входом, врачи и люди без входа. Здесь же решается, чьи оклады кому видны.
import { HttpError } from './lib.js';
import { secret } from './clinic-book.js';
import { doctorScope } from './clinic.js';
import { hires } from './clinic-posts.js';
import { MEMBERS } from './routes/clinic.js';

export const KEY = { type: 'string', pattern: '^[mdp]:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' };
export const contactAad = (id, f) => `clinic_person|${id}|${f}`;

/**
 * Все, кто работает или работал в медцентре. key: «p:» строка clinic_people, «m:» сотрудник или «d:» врач, у которых её ещё нет.
 * branchIds null: филиал не выбран, человек относится ко всем. job: должность для отчёта, «#код» у должностей из списка.
 */
export async function loadPeople(q, clinic) {
  const [members, rows, staff, temps, depts] = (await Promise.all([
    q.query(`${MEMBERS} WHERE m.clinic_id = $1 ORDER BY m.created_at DESC`, [clinic]),
    q.query(`SELECT *, to_char(started_on, 'YYYY-MM-DD') AS started, to_char(ended_on, 'YYYY-MM-DD') AS ended FROM clinic_people WHERE clinic_id = $1`, [clinic]),
    q.query(`SELECT s.doctor_id AS id, hk_pub_name(u.display_name, u.role) AS name, coalesce(p.specialty, '') AS specialty,
        ARRAY(SELECT e.department_id FROM clinic_staff_departments e WHERE e.clinic_id = s.clinic_id AND e.doctor_id = s.doctor_id) AS depts,
        ARRAY(SELECT e.branch_id FROM clinic_staff_departments e WHERE e.clinic_id = s.clinic_id AND e.doctor_id = s.doctor_id
          UNION SELECT h.branch_id FROM clinic_doctor_hours h WHERE h.clinic_id = s.clinic_id AND h.doctor_id = s.doctor_id
          UNION SELECT x.branch_id FROM clinic_shifts x WHERE x.clinic_id = s.clinic_id AND x.doctor_id = s.doctor_id AND x.day > current_date - 60) AS branches
      FROM clinic_staff s JOIN users u ON u.id = s.doctor_id LEFT JOIN profiles p ON p.user_id = u.id WHERE s.clinic_id = $1`, [clinic]),
    q.query('SELECT DISTINCT member_id FROM clinic_acting WHERE clinic_id = $1 AND temp', [clinic]),
    q.query('SELECT id, name, branch_id FROM clinic_departments WHERE clinic_id = $1 AND archived_at IS NULL', [clinic]),
  ])).map((r) => r.rows);
  const temp = new Set(temps.map((t) => t.member_id)), doctors = new Map(staff.map((d) => [d.id, d])), dept = new Map(depts.map((d) => [d.id, d])), left = new Set(rows), out = [];
  const some = (l) => (l.length ? l : null);
  function add({ row = null, member = null, doctor = null, ...x }) {
    if (row) left.delete(row);
    const departmentIds = (x.departmentIds || []).filter((d) => dept.has(d));
    out.push({ key: row ? 'p:' + row.id : member ? 'm:' + member.id : 'd:' + doctor.id, row, member, doctor, lead: !!member && (member.role === 'owner' || member.post === 'manager'), post: null, position: '', specialty: doctor?.specialty || '', ...x,
      departmentIds, departments: departmentIds.map((d) => dept.get(d).name), deptBranch: new Map(departmentIds.map((d) => [dept.get(d).branch_id, d])) });
  }
  const live = (m) => m.status !== 'dismissed', seen = new Set();
  const ofMember = (m, row, doctor) => add({ row, member: m, doctor, name: m.full_name, kind: 'login', post: m.role === 'owner' ? 'owner' : m.post, position: m.position, job: m.role === 'owner' ? '#owner' : m.post === 'other' ? m.position || '#other' : '#' + m.post,
    branchIds: some(m.branch_ids), departmentIds: [...new Set([...m.dept_ids, ...(doctor?.depts || [])])], startedOn: m.started, endedOn: live(m) ? null : m.ended || row?.ended || null, over: !live(m) });
  for (const m of members) {
    if (!live(m) || temp.has(m.id)) continue;
    const row = rows.find((r) => !r.plain && r.member_id === m.id) || (m.doctor_id && rows.find((r) => r.doctor_id === m.doctor_id)) || null;
    if (m.doctor_id) seen.add(m.doctor_id);
    ofMember(m, row, doctors.get(m.doctor_id));
  }
  for (const d of staff) if (!seen.has(d.id)) add({ row: rows.find((r) => left.has(r) && r.doctor_id === d.id), doctor: d, name: d.name, kind: 'doctor', job: '#doctor', branchIds: some(d.branches), departmentIds: d.depts, startedOn: rows.find((r) => r.doctor_id === d.id)?.started ?? null, endedOn: null, over: false });
  for (const m of members) if (!live(m) && !temp.has(m.id) && !rows.some((r) => r.member_id === m.id && (r.plain || !left.has(r)))) ofMember(m, rows.find((r) => r.member_id === m.id) || null, null);
  for (const r of rows) if (left.has(r)) add({ row: r, name: r.full_name, kind: r.plain ? 'plain' : 'doctor', position: r.plain ? r.position : '', job: r.plain ? r.position : '#doctor', branchIds: some(r.branch_ids), departmentIds: r.department_ids, startedOn: r.started, endedOn: r.ended, over: !r.plain || !!r.ended });
  return out;
}

const crosses = (a, b) => !a || !b || a.some((x) => b.includes(x));
/** Видит ли сотрудник человека в списке персонала: владелец всех, остальные людей своих филиалов, заведующий людей своих отделений. */
export function seesPerson(req, p) {
  const a = req.auth.member;
  if (a.role === 'owner') return true;
  if (p.member?.role === 'owner' || !crosses(p.branchIds, a.wide ? null : a.branch_ids)) return false;
  return !doctorScope(req) || p.departmentIds.some((d) => a.dept_ids.includes(d));
}
/** Человека без входа ведут владелец, управляющий и главврач: последние двое, если тот работает только в их филиалах. */
export function runsPerson(req, p) {
  const a = req.auth.member;
  if (p.kind !== 'plain') return false;
  return a.role === 'owner' || (hires(a).length > 0 && a.permissions.includes('staff.manage') && (a.wide || (!!p.branchIds && p.branchIds.every((b) => a.branch_ids.includes(b)))));
}

/** Филиалы, в которых сотруднику видны оклады: null значит все. У замещающего управляющего считаются только свои: чужие оклады замещение не открывает. */
export async function payScope(q, req) {
  const a = req.auth.member;
  if (a.role === 'owner') return null;
  const m = (await q.query(`SELECT branch_ids, NOT EXISTS (SELECT 1 FROM clinic_branches b WHERE b.clinic_id = m.clinic_id AND b.archived_at IS NULL AND b.id <> ALL(m.branch_ids)) AS every FROM clinic_members m WHERE id = $1 AND post = 'manager'`, [a.id])).rows[0];
  if (!m) throw new HttpError(403, 'forbidden');
  return !m.branch_ids.length || m.every ? null : m.branch_ids;
}
/** Чьи оклады видны: владельцу все, управляющему люди его филиалов, кроме него самого, владельца и других управляющих. paid: у кого в этих филиалах уже есть ставка или записи. */
export const paysPerson = (req, p, scope, paid) => req.auth.member.role === 'owner' || (!p.lead && p.member?.id !== req.auth.member.id && (crosses(p.branchIds, scope) || paid.has(p.row?.id)));

/** Строка clinic_people человека p; у сотрудника и врача она появляется при первой ставке или выплате. */
export async function keepPerson(q, clinic, p) {
  const place = [p.name, p.position || '', p.branchIds || [], p.departmentIds, p.member?.id ?? null, p.doctor?.id ?? null];
  if (p.row) {
    if (p.kind === 'plain' || p.over) return p.row.id;
    await q.query('UPDATE clinic_people SET full_name = $2, position = $3, branch_ids = $4, department_ids = $5, member_id = $6, doctor_id = CASE WHEN $7::uuid IS NULL OR EXISTS (SELECT 1 FROM clinic_people x WHERE x.clinic_id = clinic_people.clinic_id AND x.doctor_id = $7 AND x.id <> $1) THEN doctor_id ELSE $7 END, updated_at = now() WHERE id = $1', [p.row.id, ...place]);
    return p.row.id;
  }
  return (await q.query('INSERT INTO clinic_people(clinic_id, full_name, position, branch_ids, department_ids, member_id, doctor_id, ended_on) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [clinic, ...place, p.endedOn])).rows[0].id;
}
export const contacts = (cfg, r) => { const s = secret(cfg); return { phone: s.open(r.phone_enc, contactAad(r.id, 'phone')), email: s.open(r.email_enc, contactAad(r.id, 'email')) }; };
