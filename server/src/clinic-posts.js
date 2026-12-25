// Должности медцентра: права по должности и кто кем управляет (docs/CLINIC_PLAN.md, «Должности»). Владелец стоит над всеми, у него должности нет.
export const POSTS = ['chief', 'head', 'admin', 'reception', 'nurse', 'doctor', 'other'];
export const POST_RIGHTS = {
  chief: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'doctors.manage', 'profile.edit', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage'],
  head: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'audit.view', 'staff.view', 'staff.manage'],
  admin: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'staff.view', 'staff.manage'],
  reception: ['appts.view', 'appts.manage', 'patients', 'notices'],
  nurse: ['appts.view'],
  doctor: ['appts.view'],
  other: [],
};
/** Чьи записи видит должность. Остальным границу выбирает тот, кто ими управляет. */
export const POST_REACH = { chief: 'clinic', head: 'departments', nurse: 'departments', doctor: 'own' };
/** Права, которые имеют смысл только у руководителей: остальным сервер их не даёт, даже если они записаны в базе. */
export const LEAD_ONLY = { 'staff.view': ['chief', 'head', 'admin'], 'staff.manage': ['chief', 'head', 'admin'], 'departments.manage': ['chief'] };
/** Кого добавляет, меняет и приостанавливает каждая должность. Главврача, администратора и «другую должность» назначает только владелец. */
export const UNDER = { chief: ['head', 'nurse', 'doctor'], head: ['nurse', 'doctor'], admin: ['reception'] };

/** Отделения сотрудника m: у заведующего те, что он ведёт, у врача отделение его аккаунта, у остальных выбранные в карточке. */
export const DEPTS = `ARRAY(SELECT d.id FROM clinic_departments d WHERE d.clinic_id = m.clinic_id AND d.archived_at IS NULL
    AND CASE WHEN m.post = 'doctor' THEN d.id = (SELECT x.department_id FROM clinic_staff x WHERE x.clinic_id = m.clinic_id AND x.doctor_id = m.doctor_id) ELSE d.id = ANY(m.department_ids) OR d.head_id = m.id END ORDER BY lower(d.name))`;

const inside = (list, all) => list.length > 0 && list.every((x) => all.includes(x));
/** Что сотрудник a может с сотрудником m: 'manage', 'view' или null (не видит). Себя, равных и старших не меняет никто. */
export function over(a, m) {
  if (m.role === 'owner' || m.id === a.id) return null;
  if (a.role === 'owner') return 'manage';
  if (!UNDER[a.post]?.includes(m.post) || (a.branch_ids.length && !inside(m.branch_ids, a.branch_ids))) return null;
  if (a.reach === 'clinic') return 'manage';
  // Медсестрой двух отделений управляет главврач, заведующие её только видят.
  return inside(m.dept_ids, a.dept_ids) ? 'manage' : m.dept_ids.some((d) => a.dept_ids.includes(d)) ? 'view' : null;
}
const RANK = { owner: 3, chief: 2, head: 1, admin: 1 };
const rank = (m) => RANK[m.role === 'owner' ? 'owner' : m.post] || 0;
/** Какие действия с сотрудником m открыты сотруднику a. Ключ и сброс входа только у владельца, увольняют владелец и главврач. */
export function actions(a, m) {
  if (m.status === 'dismissed' || over(a, m) !== 'manage' || !(a.role === 'owner' || a.permissions.includes('staff.manage'))) return [];
  const own = a.role === 'owner';
  return ['edit', m.status === 'suspended' ? rank(a) >= RANK[m.suspended_by || 'owner'] && 'restore' : 'suspend', (own || a.post === 'chief') && 'dismiss',
    own && m.status !== 'suspended' && 'key', own && m.status === 'active' && 'reset'].filter(Boolean);
}
/** Имя руководителя сотрудника m. all: все сотрудники медцентра. Нет заведующего, руководит главврач; нет главврача, владелец. */
export function bossOf(m, all) {
  if (m.role === 'owner') return null;
  const on = all.filter((x) => x.id !== m.id && ['invited', 'active'].includes(x.status)), names = (list) => list.map((x) => x.full_name).join(', ');
  const chain = [];
  if (['nurse', 'doctor'].includes(m.post)) chain.push(on.filter((x) => x.post === 'head' && x.dept_ids.some((d) => m.dept_ids.includes(d))));
  if (['nurse', 'doctor', 'head'].includes(m.post)) chain.push(on.filter((x) => x.post === 'chief'));
  if (m.post === 'reception') chain.push(on.filter((x) => x.post === 'admin' && over(x, m)));
  return names([...chain, all.filter((x) => x.role === 'owner' && x.status !== 'dismissed')].find((l) => l.length) || []) || null;
}
