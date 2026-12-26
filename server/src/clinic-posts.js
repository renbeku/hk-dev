// Должности медцентра: права по должности и кто кем управляет (docs/CLINIC_PLAN.md, «Должности»). Владелец стоит над всеми, у него должности нет.
// Врачи работают в приложении на телефоне, у медсестёр входа нет: здесь только те, кто входит в кабинет.
export const POSTS = ['manager', 'chief', 'head', 'admin', 'reception', 'other'];
export const POST_RIGHTS = {
  manager: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'doctors.manage', 'profile.edit', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage', 'pay'],
  chief: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'doctors.manage', 'profile.edit', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage'],
  head: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'audit.view', 'staff.view'],
  admin: ['appts.view', 'appts.manage', 'patients', 'greet', 'chats', 'notices', 'staff.view', 'staff.manage'],
  reception: ['appts.view', 'appts.manage', 'patients', 'notices'],
  other: [],
};
/** Чьи записи видит должность. Остальным границу выбирает тот, кто ими управляет. */
export const POST_REACH = { manager: 'clinic', chief: 'clinic', head: 'departments' };
/** Права, которые имеют смысл только у руководителей: остальным сервер их не даёт, даже если они записаны в базе. */
export const LEAD_ONLY = { greet: ['admin'], 'doctors.manage': ['manager', 'chief'], 'schedule.edit': ['manager', 'chief', 'head'], 'staff.view': ['manager', 'chief', 'head', 'admin'], 'staff.manage': ['manager', 'chief', 'admin'], 'departments.manage': ['manager', 'chief'], pay: ['manager'] };
/** Общее для всех филиалов, по филиалам его не разделить. Тому, кому открыты не все филиалы, эти права даёт только владелец. */
export const SHARED = ['chats', 'notices', 'profile.edit'];
/** Права, которые даёт сама должность: врачей принимают управляющий и главврач, пациентов поздравляет администратор. Назначить на неё может и тот, у кого этого права нет. */
export const BY_POST = ['doctors.manage', 'greet'];
/** Кого принимает на работу каждая должность. Весь персонал филиала, вместе с врачами (doctors.manage), вносят и удаляют только управляющий, главврач и владелец. */
export const HIRES = { manager: ['chief', 'head', 'admin', 'reception'], chief: ['head', 'admin', 'reception'] };
/** Кого меняет и приостанавливает каждая должность. Управляющего и «другую должность» назначает только владелец. */
export const UNDER = { manager: ['chief', 'head', 'admin', 'reception'], chief: ['head', 'admin', 'reception'], admin: ['reception'] };
/** В филиале такой сотрудник один. Приостановленный место не занимает: на время его отсутствия можно назначить другого. */
export const SINGLE = ['manager', 'chief'];

/** Отделения сотрудника m: у заведующего те, что он ведёт, у остальных выбранные в карточке. */
export const DEPTS = `ARRAY(SELECT d.id FROM clinic_departments d WHERE d.clinic_id = m.clinic_id AND d.archived_at IS NULL AND (d.id = ANY(m.department_ids) OR d.head_id = m.id) ORDER BY lower(d.name), d.id)`;
/** Открыты ли сотруднику m все филиалы: список пуст или в нём каждый действующий. */
export const WIDE = `(m.role = 'owner' OR m.branch_ids = '{}' OR NOT EXISTS (SELECT 1 FROM clinic_branches b WHERE b.clinic_id = m.clinic_id AND b.archived_at IS NULL AND b.id <> ALL(m.branch_ids)))`;

/** Кого можно замещать на время. */
export const ACTS = ['manager', 'chief', 'head', 'admin'];
/** Действующее замещение: m замещает кого-то (member_id) или замещают его (for_id). */
export const acting = (col, as) => `LEFT JOIN LATERAL (SELECT * FROM clinic_acting x WHERE x.${col} = m.id AND x.ended_at IS NULL AND x.until > now() ORDER BY x.until DESC LIMIT 1) ${as} ON true`;
/** Временный вход врача m уже закончился. Запись остаётся, чтобы в следующий раз не выдавать новый ключ, но сотрудником отделения такой врач не считается. */
export const TEMP_OVER = `(m.access_until <= now() AND EXISTS (SELECT 1 FROM clinic_acting x WHERE x.member_id = m.id AND x.temp))`;
/** Сотрудник m с учётом замещения: филиалы, отделения и граница своей должности и временной вместе. Лишнего не открывается: за этим следит stands. */
export const CURRENT = `(SELECT m.id, m.clinic_id, m.role, m.status, m.access_until, m.pin_hash, m.permissions, m.full_name, m.position, m.post, m.doctor_id, m.reach AS own_reach,
    a.post AS act_post, a.reach AS act_reach, a.permissions AS act_permissions,
    CASE WHEN a.id IS NULL THEN m.branch_ids WHEN m.branch_ids = '{}' OR a.branch_ids = '{}' THEN '{}' ELSE ARRAY(SELECT DISTINCT unnest(m.branch_ids || a.branch_ids)) END AS branch_ids,
    CASE WHEN a.reach = 'clinic' THEN a.reach ELSE m.reach END AS reach, m.department_ids || coalesce(a.department_ids, '{}') AS department_ids
  FROM clinic_members m ${acting('member_id', 'a')})`;

const inside = (list, all) => list.length > 0 && list.every((x) => all.includes(x));
/** Своя должность и та, которую сотрудник сейчас замещает. */
const postsOf = (m) => [m.post, m.act_post].filter(Boolean);
/** Должность, по которой сотрудник действует сегодня: замещают только равных и старших. */
export const postNow = (m) => m.act_post || m.post;
/** Кого он может принять. */
export const hires = (a) => HIRES[postNow(a)] || [];
/** Кем он управляет. */
export const under = (a) => UNDER[postNow(a)] || [];
/** Кто из младших может заменить должность: новая всегда шире прежней, поэтому своих подчинённых он не теряет. */
const DEPUTY = { manager: ['chief', 'head', 'admin', 'reception', 'other'], chief: ['head', 'reception', 'other'], head: ['reception', 'other'], admin: ['reception', 'other'] };
/** Может ли сотрудник b на время заменить сотрудника m. Права складываются со своими, поэтому свои филиалы и отделения замещающего не должны выходить за границу того, кого он замещает:
 * иначе новые права открылись бы и там. Одинаковым должностям это не мешает: управляющий может вести и второй филиал. */
export function stands(b, m) {
  if (b.id === m.id || b.role === 'owner' || m.role === 'owner' || !ACTS.includes(m.post) || !['invited', 'active'].includes(b.status)) return false;
  if (b.post === m.post) return b.reach === m.reach;
  if (!DEPUTY[m.post].includes(b.post) || !(m.wide || (!b.wide && inside(b.branch_ids, m.branch_ids)))) return false;
  return m.reach === 'clinic' || (b.reach === 'departments' && inside(b.dept_ids, m.dept_ids));
}
/** Управляет ли сотрудник a сотрудником m. Чужих он не видит, себя, равных и старших не меняет никто. У обоих нужны branch_ids, wide и dept_ids. */
export function over(a, m) {
  if (m.role === 'owner' || m.id === a.id) return false;
  if (a.role === 'owner') return true;
  const below = under(a);
  if (!postsOf(m).every((p) => below.includes(p)) || (!a.wide && !inside(m.branch_ids, a.branch_ids))) return false;
  return a.reach === 'clinic' || inside(m.dept_ids, a.dept_ids);
}
const RANK = { owner: 4, manager: 3, chief: 2, admin: 1 };
const rank = (m) => (m.role === 'owner' ? RANK.owner : Math.max(...postsOf(m).map((p) => RANK[p] || 0)));
/** Какие действия с сотрудником m открыты сотруднику a. Ключ и сброс входа только у владельца, увольняют владелец, управляющий и главврач. */
export function actions(a, m) {
  if (m.status === 'dismissed' || !over(a, m) || !(a.role === 'owner' || a.permissions.includes('staff.manage'))) return [];
  const own = a.role === 'owner';
  return ['edit', m.status === 'suspended' ? rank(a) >= RANK[m.suspended_by || 'owner'] && 'restore' : 'suspend', rank(a) >= RANK.chief && 'dismiss',
    ACTS.includes(m.post) && 'acting', own && m.status !== 'suspended' && 'key', own && m.status === 'active' && 'reset'].filter(Boolean);
}
/** Имя руководителя сотрудника m. all: все сотрудники медцентра. Если должность выше свободна, руководит следующий, в конце владелец. */
export function bossOf(m, all) {
  if (m.role === 'owner') return null;
  const on = all.filter((x) => x.id !== m.id && ['invited', 'active'].includes(x.status)), near = (x) => x.wide || m.branch_ids.some((b) => x.branch_ids.includes(b));
  const chain = { head: ['chief', 'manager'], reception: ['admin', 'manager'], chief: ['manager'], admin: ['manager'] }[m.post] || [];
  const list = chain.map((p) => on.filter((x) => x.post === p && (p === 'admin' ? over(x, m) : near(x)))).find((l) => l.length) || all.filter((x) => x.role === 'owner' && x.status !== 'dismissed');
  return list.map((x) => x.full_name).join(', ') || null;
}
