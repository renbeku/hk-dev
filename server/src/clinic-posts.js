// Должности медцентра: права по должности и кто кем управляет (docs/CLINIC_PLAN.md, «Должности»). Владелец стоит над всеми, у него должности нет.
// Врачи работают в приложении на телефоне, у медсестёр входа нет: здесь только те, кто входит в кабинет.
export const POSTS = ['manager', 'chief', 'head', 'admin', 'reception', 'other'];
export const POST_RIGHTS = {
  manager: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'doctors.manage', 'profile.edit', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage'],
  chief: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'doctors.manage', 'profile.edit', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage'],
  head: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'audit.view', 'staff.view'],
  admin: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'staff.view', 'staff.manage'],
  reception: ['appts.view', 'appts.manage', 'patients', 'notices'],
  other: [],
};
/** Чьи записи видит должность. Остальным границу выбирает тот, кто ими управляет. */
export const POST_REACH = { manager: 'clinic', chief: 'clinic', head: 'departments' };
/** Права, которые имеют смысл только у руководителей: остальным сервер их не даёт, даже если они записаны в базе. */
export const LEAD_ONLY = { 'staff.view': ['manager', 'chief', 'head', 'admin'], 'staff.manage': ['manager', 'chief', 'admin'], 'departments.manage': ['manager', 'chief'] };
/** Общее для всех филиалов, по филиалам его не разделить. Тому, кому открыты не все филиалы, эти права даёт только владелец. */
export const SHARED = ['chats', 'notices', 'doctors.manage', 'profile.edit'];
/** Кого добавляет, меняет и приостанавливает каждая должность. Управляющего и «другую должность» назначает только владелец. */
export const UNDER = { manager: ['chief', 'head', 'admin', 'reception'], chief: ['head'], admin: ['reception'] };
/** В филиале такой сотрудник один. Приостановленный место не занимает: на время его отсутствия можно назначить другого. */
export const SINGLE = ['manager', 'chief'];

/** Отделения сотрудника m: у заведующего те, что он ведёт, у остальных выбранные в карточке. */
export const DEPTS = `ARRAY(SELECT d.id FROM clinic_departments d WHERE d.clinic_id = m.clinic_id AND d.archived_at IS NULL AND (d.id = ANY(m.department_ids) OR d.head_id = m.id) ORDER BY lower(d.name), d.id)`;
/** Открыты ли сотруднику m все филиалы: список пуст или в нём каждый действующий. */
export const WIDE = `(m.role = 'owner' OR m.branch_ids = '{}' OR NOT EXISTS (SELECT 1 FROM clinic_branches b WHERE b.clinic_id = m.clinic_id AND b.archived_at IS NULL AND b.id <> ALL(m.branch_ids)))`;

const inside = (list, all) => list.length > 0 && list.every((x) => all.includes(x));
/** Управляет ли сотрудник a сотрудником m. Чужих он не видит, себя, равных и старших не меняет никто. У обоих нужны branch_ids, wide и dept_ids. */
export function over(a, m) {
  if (m.role === 'owner' || m.id === a.id) return false;
  if (a.role === 'owner') return true;
  if (!UNDER[a.post]?.includes(m.post) || (!a.wide && !inside(m.branch_ids, a.branch_ids))) return false;
  return a.reach === 'clinic' || inside(m.dept_ids, a.dept_ids);
}
const RANK = { owner: 4, manager: 3, chief: 2, admin: 1 };
const rank = (m) => RANK[m.role === 'owner' ? 'owner' : m.post] || 0;
/** Какие действия с сотрудником m открыты сотруднику a. Ключ и сброс входа только у владельца, увольняют владелец, управляющий и главврач. */
export function actions(a, m) {
  if (m.status === 'dismissed' || !over(a, m) || !(a.role === 'owner' || a.permissions.includes('staff.manage'))) return [];
  const own = a.role === 'owner';
  return ['edit', m.status === 'suspended' ? rank(a) >= RANK[m.suspended_by || 'owner'] && 'restore' : 'suspend', rank(a) >= RANK.chief && 'dismiss',
    own && m.status !== 'suspended' && 'key', own && m.status === 'active' && 'reset'].filter(Boolean);
}
/** Имя руководителя сотрудника m. all: все сотрудники медцентра. Если должность выше свободна, руководит следующий, в конце владелец. */
export function bossOf(m, all) {
  if (m.role === 'owner') return null;
  const on = all.filter((x) => x.id !== m.id && ['invited', 'active'].includes(x.status)), near = (x) => x.wide || m.branch_ids.some((b) => x.branch_ids.includes(b));
  const chain = { head: ['chief', 'manager'], reception: ['admin', 'manager'], chief: ['manager'], admin: ['manager'] }[m.post] || [];
  const list = chain.map((p) => on.filter((x) => x.post === p && (p === 'admin' ? over(x, m) : near(x)))).find((l) => l.length) || all.filter((x) => x.role === 'owner' && x.status !== 'dismissed');
  return list.map((x) => x.full_name).join(', ') || null;
}
