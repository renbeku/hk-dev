// Доступ сотрудников медцентра: права, сеанс, журнал. Сотрудник работает от имени аккаунта медцентра (req.auth.user),
// но каждый адрес /api/app/… для него закрыт, пока он не назван в ROUTES: новый маршрут сам по себе не откроется.
import { sha256, newToken } from './crypto.js';
import { HttpError } from './lib.js';
import { CURRENT, DEPTS, ENTRY, LEAD_ONLY, SHARED, WIDE, isClinic, postNow, postRights } from './clinic-posts.js';
import { fitKind, has } from '../../clinic/kinds.mjs';

export const CLINIC_COOKIE = 'hk_clinic', DEVICE_COOKIE = 'hk_clinic_dev';
// Статусы медцентра, при которых сотрудники могут работать.
export const OPEN_STATUS = ['created', 'pending', 'review', 'active'];
export const CLINIC_PERMISSIONS = ['appts.view', 'appts.manage', 'patients', 'greet', 'schedule.edit', 'chats', 'results', 'notices', 'doctors.manage', 'profile.edit', 'posts', 'goods', 'orders', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage', 'pay'];
// «Звонки и сообщения от пациентов» (chats) владелец включает отдельно, любому сотруднику: ни должность, ни набор прав, ни замещение их не дают.
export const BY_OWNER = ['chats', 'results'];
export const withoutOwn = (perms) => perms.filter((p) => !BY_OWNER.includes(p));
// Уведомления у медцентра общие, по отделениям их не разделить: сотруднику с границей они закрыты.
export const WHOLE_ONLY = ['notices'];
export const fitReach = (perms, reach) => (reach === 'clinic' ? perms : perms.filter((p) => !WHOLE_ONLY.includes(p)));
/** Права, которые возможны при этой должности и границе. kind: вид учреждения, чужих ему прав нет ни у кого; персонал в аптеке и лаборатории ведёт только управляющий. */
export const fitPost = (perms, post, reach, kind) => fitKind(fitReach(perms, reach), kind).filter((p) => (!LEAD_ONLY[p] || LEAD_ONLY[p].includes(post)) && (isClinic(kind) || !p.startsWith('staff.') || post === 'manager'));
/** Права должности. wide: открыты все филиалы; иначе общее для всех филиалов по должности не достаётся. */
export const rightsOf = (post, reach, wide, kind) => fitPost(postRights(post, kind).filter((p) => wide || !SHARED.includes(p)), post, reach, kind);
const known = (perms) => perms.filter((p) => CLINIC_PERMISSIONS.includes(p));
export const permsOf = (m) => (m.role === 'owner' ? fitKind(CLINIC_PERMISSIONS, m.kind) : fitPost(known(m.permissions), m.post, m.reach, m.kind));
/** Список кабинетов ведут владелец, управляющий и главврач, в том числе замещающие: каждый в своих филиалах. */
export const keepsRooms = (m) => m.role === 'owner' || ['manager', 'chief'].includes(postNow(m));
/** Статистику видят владелец и управляющий, в том числе замещающий: каждый по своим филиалам. */
const seesStats = (m) => m.role === 'owner' || postNow(m) === 'manager';
/** Список товаров открыт и тому, кто их ведёт, и тому, кто ведёт заказы: ему нужно отмечать, чего нет в наличии. */
const seesGoods = (m) => m.permissions.includes('goods') || m.permissions.includes('orders');
const BY_JOB = { rooms: keepsRooms, stats: seesStats, market: seesGoods };   // галочки у такого права нет: rooms и stats даёт должность, market складывается из двух прав
/** Права сотрудника сегодня. На время замещения их два набора, у каждого своя граница: свои права действуют в своих филиалах и отделениях, временные в границах того, кого он замещает. m: строка CURRENT. */
const ownPerms = (m) => permsOf({ ...m, reach: m.own_reach ?? m.reach });
const actPerms = (m) => (m.act_post ? fitPost(known(m.act_permissions), m.act_post, m.act_reach, m.kind) : []);

/**
 * Граница доступа. Филиалы и врачи, которых видит сотрудник: null означает всех, пустой список никого.
 * Каждый адрес, который отдаёт записи, пациентов, смены или историю, обязан учитывать обе. Они складываются: видно то, что разрешено обеими.
 */
export const branchScope = (req) => (req.auth.member.wide ? null : req.auth.member.branch_ids);
/** Филиал, выбранный сверху в кабинете. Сужает список, открыть чужой филиал не может. */
export const viewScope = (req) => {
  const b = req.query.branch, all = branchScope(req);
  if (b && all && !all.includes(b)) {
    if (req.auth.member.every === true || req.auth.member.every?.includes(b)) return [];   // филиал сотруднику открыт, но право, которое нужно этому адресу, там не действует: показывать нечего
    throw new HttpError(404, 'branch_not_found');
  }
  return b ? [b] : all;
};
export const doctorScope = (req) => req.auth.member.doctors;
export const seesDoctor = (req, id) => { const d = doctorScope(req); return !d || d.includes(id); };
/** Сотрудник с границей видит пациентов своих врачей и филиалов: тех, кто к ним записан или ждёт времени, чью карточку завели в его филиале, и тех, кого только что добавил сам. Закрытых по просьбе пациента не видит никто.
 * sql: условие для clinic_patients p, его значения args занимают номера с n. */
export const patientScope = (req, n, branches = branchScope(req)) => ({ args: [doctorScope(req), branches, req.auth.member.id], sql: `(p.closed_at IS NULL AND (($${n}::uuid[] IS NULL AND $${n + 1}::uuid[] IS NULL)
    OR EXISTS (SELECT 1 FROM appointments x WHERE x.clinic_patient_id = p.id AND x.clinic_id = p.clinic_id AND ($${n}::uuid[] IS NULL OR x.doctor_id = ANY($${n})) AND ($${n + 1}::uuid[] IS NULL OR x.branch_id = ANY($${n + 1})))
    OR EXISTS (SELECT 1 FROM clinic_waits x WHERE x.clinic_patient_id = p.id AND x.status = 'waiting' AND ($${n}::uuid[] IS NULL OR x.doctor_id = ANY($${n})) AND ($${n + 1}::uuid[] IS NULL OR x.branch_id IS NULL OR x.branch_id = ANY($${n + 1})))
    OR ($${n}::uuid[] IS NULL AND p.branch_id = ANY($${n + 1}))
    OR (p.member_id = $${n + 2} AND ($${n + 1}::uuid[] IS NULL OR p.branch_id = ANY($${n + 1})) AND NOT EXISTS (SELECT 1 FROM appointments x WHERE x.clinic_patient_id = p.id))))` });
/** Имя в прошлом приёме закрытой карточки видит только владелец: ему открыты «Закрытые карточки». Остальным приём виден без имени. */
export const closedName = (req, name) => (req.auth.member.role === 'owner' ? name : '');
/** Карточка пациента одна на все филиалы: сотрудник филиала записывает и того, кто раньше был в другом, если назвал его телефон или ник целиком. Заведующему чужие закрыты. */
export const booksAny = (req) => !doctorScope(req);
/** Врачи сотрудника m. Считается при каждом запросе: перевели врача в другое отделение, и доступ сменился сразу. */
const DOCTORS = `CASE WHEN m.role = 'owner' OR m.reach = 'clinic' THEN NULL ELSE ARRAY(SELECT DISTINCT x.doctor_id FROM clinic_staff_departments x JOIN clinic_departments d ON d.id = x.department_id AND d.archived_at IS NULL
    WHERE x.clinic_id = m.clinic_id AND (d.id = ANY(m.department_ids) OR d.head_id = m.id)) END`;

/** Граница одной строкой: открыты ли все филиалы, отделения и врачи. from: откуда взять строку m. */
const BOUNDS = (from) => `(SELECT json_build_object('wide', ${WIDE}, 'branch_ids', m.branch_ids, 'reach', m.reach, 'dept_ids', ${DEPTS}, 'doctors', ${DOCTORS}) FROM (SELECT ${from}) m)`;
const OWN_BOUNDS = BOUNDS('m.id, m.clinic_id, m.role, m.own_branch_ids AS branch_ids, m.own_reach AS reach, m.own_department_ids AS department_ids');
const ACT_BOUNDS = BOUNDS('NULL::uuid AS id, m.clinic_id, m.role, m.act_branch_ids AS branch_ids, m.act_reach AS reach, m.act_department_ids AS department_ids');
const within = (a, b) => (b.wide || (!a.wide && a.branch_ids.every((x) => b.branch_ids.includes(x)))) && (b.reach === 'clinic' || (a.reach === 'departments' && a.dept_ids.every((x) => b.dept_ids.includes(x))));
/** Сотрудник на время одного запроса, которому нужно право perm. Замещающий действует либо по своей должности в своих границах, либо по временной в границах того, кого замещает.
 * Если право есть в обоих наборах, границы складываются, но остальные права остаются только те, что действуют в обеих. */
export function forRight(m, perm) {
  if (!m.act || !perm || perm === 'owner') return m;
  const has = (x) => (BY_JOB[perm] ? BY_JOB[perm](x) : x.permissions.includes(perm)), as = (x) => ({ ...m, ...x, every: m.wide || m.branch_ids });
  const own = has(m.own) && as(m.own), act = has(m.act) && as(m.act);
  if (!own || !act) return own || act || m;
  // Людьми и кабинетами по старшей должности управляют только в её границах и только с её правами.
  if (m.post !== m.act_post && ['staff.manage', 'rooms', 'stats'].includes(perm)) return act;
  if (within(own, act)) return within(act, own) ? { ...act, permissions: m.permissions } : act;   // границы одинаковые: права просто складываются
  if (within(act, own)) return own;
  return { ...m, permissions: own.permissions.filter((p) => act.permissions.includes(p)) };
}

// Адрес → [право, действие для журнала]. Право null: любой сотрудник; 'owner': только владелец; 'rooms': кто ведёт кабинеты филиала; 'stats': владелец и управляющий; 'market': у кого есть товары или заказы.
const ROUTES = new Map(Object.entries({
  'GET /app/me': [null], 'POST /app/me/lang': ['owner'],
  'GET /app/me/page': [null], 'GET /app/me/profile-change': [null], 'GET /app/me/entitlements': [null],
  'GET /app/user-avatar/:id': [null], 'GET /app/profile-media/:id': [null], 'GET /app/directory': [null], 'GET /app/demo776/:id/avatar': [null], 'POST /app/demo776/goods/:id/view': [null],
  'GET /app/schedule': [null], 'GET /app/doctors/:id/slots': [null], 'GET /app/workplaces': [null],
  'GET /app/market/photo/:id': [null],

  'GET /app/schedule/calendar': ['appts.view'], 'GET /app/appointments': ['appts.view'],
  'POST /app/appointments/:id/cancel': ['appts.manage', 'appt.cancel'],
  'PUT /app/schedule/rules': ['schedule.edit', 'schedule.rules'], 'PUT /app/schedule/days/:day': ['schedule.edit', 'schedule.day'],
  'POST /app/schedule/days/:day/reset': ['schedule.edit', 'schedule.day'], 'POST /app/schedule/blocks': ['schedule.edit', 'schedule.block'],

  'GET /app/notifications': ['notices'], 'GET /app/notifications/count': ['notices'],
  'POST /app/notifications/read': ['notices'], 'POST /app/notifications/delete': ['notices'],

  'GET /app/workplaces/search': ['doctors.manage'], 'POST /app/workplaces': ['doctors.manage', 'doctor.invite'],
  'POST /app/workplaces/:id/accept': ['doctors.manage', 'doctor.accept'], 'POST /app/workplaces/:id/decline': ['doctors.manage', 'doctor.decline'],
  'POST /app/workplaces/:id/cancel': ['doctors.manage', 'doctor.cancel'], 'POST /app/workplaces/remove': ['doctors.manage', 'doctor.remove'],

  'POST /app/me/profile-change': ['profile.edit', 'profile.change'], 'POST /app/me/avatar': ['profile.edit', 'profile.change'], 'POST /app/me/profile-change/cancel': ['profile.edit', 'profile.cancel'],

  'GET /app/market/my': ['market'], 'POST /app/market/products/:id/stock': ['market', 'product.stock'], 'GET /app/sales': ['orders'],
  'POST /app/market/photos': ['goods'], 'POST /app/market/products': ['goods', 'product.create'], 'PUT /app/market/products/:id': ['goods', 'product.edit'], 'POST /app/market/products/:id/draft/cancel': ['goods', 'product.undo'], 'POST /app/market/products/:id/delete': ['goods', 'product.delete'],
  'POST /app/market/products/:id/hide': ['goods', 'product.hide'], 'POST /app/sales/:id/status': ['orders', 'order.status'],

  'GET /app/subscription': ['owner'], 'POST /app/subscription/trial': ['owner', 'plan.trial'], 'POST /app/subscription/trial/end': ['owner', 'plan.trial_end'],

  'GET /app/posts/my': ['posts'], 'GET /app/posts/photo/:id': ['posts'], 'POST /app/posts/photos': ['posts'], 'GET /app/hk/media/:id': [null],
  'POST /app/posts': ['posts', 'post.create'], 'PUT /app/posts/:id': ['posts', 'post.edit'], 'POST /app/posts/:id/delete': ['posts', 'post.delete'],

  // Переписка. Текст и вложения в журнал не попадают.
  'GET /app/chats': ['chats'], 'POST /app/chats': ['chats'], 'POST /app/chats/delivered': ['chats'], 'GET /app/users/by-nick': ['chats'],
  'GET /app/chats/:id/messages': ['chats'], 'POST /app/chats/:id/messages': ['chats'], 'POST /app/chats/:id/media': ['chats'], 'GET /app/chats/media/:id': ['chats'],
  'POST /app/chats/:id/messages/:mid/seal': ['chats'], 'POST /app/chats/:id/messages/:mid/heart': ['chats'], 'POST /app/chats/:id/messages/:mid/listened': ['chats'],
  'POST /app/chats/:id/typing': ['chats'], 'POST /app/chats/:id/read': ['chats'],
  // Звонки пациентов и звонок пациенту.
  'POST /app/chats/:id/calls': ['chats'],
  'GET /app/ice': ['chats'], 'GET /app/calls/incoming': ['chats'], 'GET /app/calls/:id': ['chats'], 'POST /app/calls/:id/answer': ['chats'], 'POST /app/calls/:id/end': ['chats'],
  'GET /app/blocks': ['chats'], 'POST /app/blocks': ['chats', 'chat.block'], 'DELETE /app/blocks/:id': ['chats', 'chat.unblock'],
  'GET /app/e2ee/me': ['chats'], 'PUT /app/e2ee/key': ['chats', 'e2ee.key'], 'GET /app/e2ee/rotate': ['owner'], 'POST /app/e2ee/rotate': ['owner', 'e2ee.rotate'], 'GET /app/e2ee/rekey/:id': ['chats'], 'GET /app/e2ee/backup': ['chats'], 'PUT /app/e2ee/backup': ['owner', 'e2ee.backup'],
  'GET /app/e2ee/keys/:id': ['chats'], 'POST /app/e2ee/link': ['chats'], 'GET /app/e2ee/link': ['chats'], 'POST /app/e2ee/link/:id': ['chats', 'e2ee.link'],
  'GET /app/e2ee/link/:id': ['chats'], 'DELETE /app/e2ee/link/:id': ['chats'], 'PUT /app/e2ee/link/:id/part/:seq': ['chats'], 'GET /app/e2ee/link/:id/part/:seq': ['chats'],
  'POST /app/e2ee/devices': ['chats'], 'GET /app/e2ee/devices/:uid': ['chats'], 'PUT /app/e2ee/devices/:id/prekeys': ['chats'], 'POST /app/e2ee/devices/:id/claim': ['chats'],
  'DELETE /app/e2ee/devices/:id': ['owner', 'e2ee.device'], 'PUT /app/e2ee/history': ['chats'], 'GET /app/e2ee/history': ['chats'], 'GET /app/e2ee/unread': ['chats'], 'POST /app/e2ee/unread': ['chats'],

  'GET /app/clinic/me': [null], 'POST /app/clinic/logout': [null], 'PUT /app/clinic/pin': [null, 'member.pin'], 'POST /app/clinic/pin/off': [null, 'member.pin_off'],
  'POST /app/clinic/passkey/options': [null], 'POST /app/clinic/passkey': [null], 'POST /app/clinic/code/off': [null],
  'GET /app/clinic/photo/:id': [null], 'POST /app/clinic/me/photo': [null], 'DELETE /app/clinic/me/photo': [null], 'POST /app/clinic/members/:id/photo': ['owner'], 'DELETE /app/clinic/members/:id/photo': ['owner'],
  'GET /app/clinic/devices': [null], 'PATCH /app/clinic/devices/:id': ['owner'], 'POST /app/clinic/devices/:id/:act': ['owner'], 'POST /app/clinic/devices/end-all': ['owner'],
  'GET /app/clinic/members': ['staff.view'], 'POST /app/clinic/members': ['staff.manage'], 'PATCH /app/clinic/members/:id': ['staff.manage'], 'POST /app/clinic/members/:id/:act': ['staff.manage'],
  'POST /app/clinic/members/:id/acting': ['staff.manage'], 'POST /app/clinic/members/:id/acting/end': ['staff.manage'],
  'POST /app/clinic/members/:id/key': ['owner'], 'POST /app/clinic/members/:id/key/revoke': ['owner'], 'POST /app/clinic/members/:id/reset': ['owner'],
  'GET /app/clinic/roles': ['owner'], 'POST /app/clinic/roles': ['owner'], 'PUT /app/clinic/roles/:id': ['owner'], 'DELETE /app/clinic/roles/:id': ['owner'],
  'GET /app/clinic/departments': ['staff.view'], 'POST /app/clinic/departments': ['departments.manage'], 'PATCH /app/clinic/departments/:id': ['departments.manage'], 'POST /app/clinic/departments/:id/archive': ['departments.manage'],
  'GET /app/clinic/stats': ['stats'], 'GET /app/clinic/stats/goods': ['stats'],
  'GET /app/clinic/branches': [null], 'POST /app/clinic/branches': ['owner'], 'PATCH /app/clinic/branches/:id': ['owner'], 'POST /app/clinic/branches/:id/archive': ['owner'],
  'POST /app/clinic/branches/:id/rooms': ['rooms'], 'PATCH /app/clinic/rooms/:id': ['rooms'], 'POST /app/clinic/rooms/:id/archive': ['rooms'],
  'GET /app/clinic/branch-hours': ['appts.view'], 'PUT /app/clinic/branch-hours/:id': ['schedule.edit'], 'PUT /app/clinic/branch-days/:day': ['schedule.edit'],
  'GET /app/clinic/shifts': ['appts.view'], 'POST /app/clinic/shifts': ['schedule.edit'], 'PATCH /app/clinic/shifts/:id': ['schedule.edit'], 'DELETE /app/clinic/shifts/:id': ['schedule.edit'], 'POST /app/clinic/shifts/copy': ['schedule.edit'],
  'GET /app/clinic/doctors': ['appts.view'], 'GET /app/clinic/doctors/:id/hours': ['appts.view'], 'PUT /app/clinic/doctors/:id/hours': ['schedule.edit'], 'PUT /app/clinic/doctors/:id/days/:day': ['schedule.edit'], 'POST /app/clinic/doctors/:id/days/:day/reset': ['schedule.edit'],
  'POST /app/clinic/absences': ['schedule.edit'], 'DELETE /app/clinic/absences/:id': ['schedule.edit'],
  'GET /app/clinic/rooms': ['appts.view'], 'POST /app/clinic/rooms/:id/blocks': ['appts.manage'], 'POST /app/clinic/rooms/blocks/:id/remove': ['appts.manage'],
  'GET /app/clinic/rev': [null], 'GET /app/clinic/appts': ['appts.view'], 'GET /app/clinic/appts/lost': ['appts.view'], 'GET /app/clinic/appts/waiting': ['appts.view'], 'GET /app/clinic/appts/:id': ['appts.view'], 'GET /app/clinic/appts/:id/rooms': ['appts.manage'], 'GET /app/clinic/appts/peer/:id': ['appts.view'], 'POST /app/clinic/appts': ['appts.manage'], 'PATCH /app/clinic/appts/:id': ['appts.manage'], 'POST /app/clinic/appts/:id/status': ['appts.manage'],
  'GET /app/clinic/patients': ['appts.view'], 'GET /app/clinic/patients/cities': ['patients'], 'POST /app/clinic/patients/search': ['patients'], 'POST /app/clinic/patients': ['patients'], 'GET /app/clinic/patients/:id': ['patients'], 'PATCH /app/clinic/patients/:id': ['patients'],
  'GET /app/clinic/patients/closed': ['owner'], 'POST /app/clinic/patients/:id/remove': ['owner'], 'POST /app/clinic/patients/:id/erase': ['owner'],
  'GET /app/clinic/greetings': ['greet'], 'GET /app/clinic/greetings/:id': ['greet'], 'POST /app/clinic/greetings': ['greet'],
  'GET /app/clinic/asks': ['appts.view'], 'POST /app/clinic/asks/:id/close': ['appts.manage'],
  'GET /app/clinic/waits': ['appts.view'], 'POST /app/clinic/waits': ['appts.manage'], 'POST /app/clinic/waits/:id/remove': ['appts.manage'],
  'GET /app/clinic/services': [null], 'POST /app/clinic/services': ['profile.edit'], 'PUT /app/clinic/services/:id': ['profile.edit'], 'POST /app/clinic/services/:id/archive': ['profile.edit'], 'GET /app/clinic/services/:id/history': ['profile.edit'],
  'POST /app/clinic/services/import': ['profile.edit'], 'POST /app/clinic/services/prices': ['profile.edit'], 'POST /app/clinic/services/plans/:id/cancel': ['profile.edit'], 'POST /app/clinic/services/publish': ['profile.edit'], 'POST /app/clinic/services/from-page': ['profile.edit'],
  // Персонал и расходы. Суммы видят владелец и управляющий, остальным эти адреса закрыты.
  'GET /app/clinic/people': ['staff.view'], 'POST /app/clinic/people': ['staff.manage'], 'PATCH /app/clinic/people/:id': ['staff.manage'], 'POST /app/clinic/people/:id/:act': ['staff.manage'], 'POST /app/clinic/people/from-member': ['owner'], 'POST /app/clinic/people/erase': ['owner'],
  'GET /app/clinic/pay': ['pay'], 'GET /app/clinic/pay/report': ['pay'], 'GET /app/clinic/pay/person/:key': ['pay'],
  'POST /app/clinic/pay/rates': ['pay'], 'POST /app/clinic/pay/accrue': ['pay'], 'POST /app/clinic/pay/entries': ['pay'], 'POST /app/clinic/pay/entries/:id/reverse': ['pay'],
  // Результаты анализов: файлы шифрует компьютер лаборатории, действия пишет сам маршрут (routes/clinic-results.js).
  'GET /app/clinic/results/keys': ['results'], 'POST /app/clinic/results/keys': ['owner'], 'GET /app/clinic/results/gaps': ['results'], 'POST /app/clinic/results/wraps': ['results'],
  'GET /app/clinic/results/appt/:id': ['results'], 'POST /app/clinic/results': ['results'], 'POST /app/clinic/results/:id/again': ['results'], 'POST /app/clinic/results/:id/stop': ['results'], 'GET /app/clinic/results/:id/file': ['results'],
  // Чат сотрудников открыт всем, у кого есть свой вход: личный видят только двое, это проверяет routes/clinic-chat.js.
  'GET /app/clinic/chat': [null], 'GET /app/clinic/chat/unread': [null], 'POST /app/clinic/chat/with': [null], 'GET /app/clinic/chat/device': [null], 'POST /app/clinic/chat/device': [null], 'POST /app/clinic/chat/vouch': [null],
  'GET /app/clinic/chat/gaps': [null], 'POST /app/clinic/chat/wraps': [null], 'GET /app/clinic/chat/:id/keys': [null], 'POST /app/clinic/chat/:id/key': [null], 'GET /app/clinic/chat/:id/messages': [null], 'POST /app/clinic/chat/:id/messages': [null],
  'POST /app/clinic/chat/:id/read': [null], 'POST /app/clinic/chat/:id/messages/:mid/delete': [null], 'POST /app/clinic/chat/:id/files': [null], 'GET /app/clinic/chat/file/:id': [null],
  'GET /app/clinic/audit': ['audit.view'], 'GET /app/clinic/settings': ['owner'], 'PUT /app/clinic/settings': ['owner'],
}));
// Чего нет в аптеке и лаборатории: адреса закрыты для всех, и для владельца тоже, даже если их зовёт старая программа.
const CLOSED = [
  ['doctors', /^\/app\/(workplaces(\/|$)|doctors\/|appointments|schedule\/|clinic\/(doctors|shifts|absences|departments|roles|asks|waits)(\/|$))/],
  ['booking', /^\/app\/clinic\/(appts|rooms|branches\/:id\/rooms)(\/|$)/],
  ['patients', /^\/app\/clinic\/(patients|greetings)(\/|$)/],
  ['services', /^\/app\/clinic\/services(\/|$)/],
  ['results', /^\/app\/clinic\/results(\/|$)/],
];
const closedFor = (kind, key) => { const url = key.split(' ')[1]; return CLOSED.some(([what, re]) => !has(kind, what) && re.test(url)); };
/** Все закрытые адреса вида: ими пользуется проверка. */
export const closedRoutes = (kind) => [...ROUTES.keys()].filter((key) => closedFor(kind, key));
// Общий график медцентра: в нём записи не к врачам, а к самому медцентру, без филиала и отделения. Он один на все филиалы.
const NO_BOUNDS = new Set(['GET /app/schedule/calendar', 'POST /app/appointments/:id/cancel', 'PUT /app/schedule/rules', 'PUT /app/schedule/days/:day', 'POST /app/schedule/days/:day/reset', 'POST /app/schedule/blocks']);
const RING = 'GET /app/calls/incoming';
// Что доступно с закрытого экрана.
const WHEN_LOCKED = new Set(['POST /app/clinic/lock', 'POST /app/clinic/unlock', 'POST /app/clinic/unlock/options', 'POST /app/clinic/logout', 'GET /app/clinic/state']);

/** Запись в историю действий медцентра. m: { clinic_id, id, full_name, role, post }, d: { id, name }. doctor и branch: о каком враче и филиале запись, по ним её видит сотрудник с границей. */
export async function clinicAudit(q, { req, clinicId, member, device, action, target, doctor, branch, branches, before, after, result = 'ok' }) {
  if (branches?.length === 1) [branch] = branches; else if (branches?.length) after = { ...after, branches };   // касается нескольких филиалов: историю видят все они
  const a = req?.auth?.member ? req.auth : null, m = member || a?.member || null, d = device || a?.device || null;
  await q.query(
    `INSERT INTO clinic_audit(clinic_id, member_id, member_name, role, device_id, device_name, ip, action, target, before, after, result, doctor_id, branch_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [clinicId || m.clinic_id, m?.id ?? null, m?.full_name ?? 'HealKap', (m && postNow(m)) ?? m?.role ?? 'healkap', d?.id ?? null, d?.name ?? '', req?.ip ?? null, action, target == null ? null : String(target).slice(0, 200),
      before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), result, doctor ?? null, branch ?? null]);
}

export async function createClinicSession(q, cfg, req, member, device) {
  const token = newToken();
  await q.query(
    `INSERT INTO sessions(user_id, kind, member_id, device_id, token_hash, expires_at, ip, user_agent) VALUES($1,'clinic',$2,$3,$4, now() + make_interval(hours => $5), $6, $7)`,
    [member.clinic_id, member.id, device.id, sha256(token), cfg.clinicSessionHours, req.ip, String(req.headers['user-agent'] || '').slice(0, 200)]);
  await q.query('UPDATE clinic_devices SET last_seen_at = now(), ip = $2, user_agent = $3 WHERE id = $1', [device.id, req.ip, String(req.headers['user-agent'] || '').slice(0, 200)]);
  return token;
}

/** Завершает сеансы сотрудника или устройства. */
export const endSessions = (q, col, id) => {
  if (!['member_id', 'device_id'].includes(col)) throw new Error('bad column');
  return q.query(`UPDATE sessions SET revoked_at = now() WHERE ${col} = $1 AND revoked_at IS NULL`, [id]);
};

async function loadClinic(app, req) {
  const r = (await app.db.query(
    `SELECT s.id sid, s.stepup_until, s.locked_at, m.pin_hash IS NOT NULL AS pin, s.pin_tries, s.last_seen_at < now() - make_interval(mins => c.lock_minutes) AS idle,
            u.id uid, u.role urole, u.display_name, c.lock_minutes, d.id did, d.name dname,
            m.id, m.clinic_id, m.role, m.permissions, m.full_name, m.position, m.post, m.kind, m.act_post, m.act_reach, m.act_permissions, m.own_reach, CASE WHEN m.act_post IS NOT NULL THEN ${OWN_BOUNDS} END AS own_bounds, CASE WHEN m.act_post IS NOT NULL THEN ${ACT_BOUNDS} END AS act_bounds, m.doctor_id, m.branch_ids, m.reach, ${WIDE} AS wide, ${DEPTS} AS dept_ids, ${DOCTORS} AS doctors
       FROM sessions s JOIN ${CURRENT} m ON m.id = s.member_id JOIN clinic_devices d ON d.id = s.device_id
       JOIN clinics c ON c.user_id = m.clinic_id JOIN users u ON u.id = c.user_id
      WHERE s.token_hash = $1 AND s.kind = 'clinic' AND s.revoked_at IS NULL AND s.expires_at > now()
        AND m.status = 'active' AND ${ENTRY} AND d.status = 'active'
        AND c.status = ANY($2) AND u.status = 'active' AND NOT u.demo`, [sha256(req.cookies[CLINIC_COOKIE]), OPEN_STATUS])).rows[0];
  if (!r) return null;
  const own = ownPerms(r), act = actPerms(r);
  return {
    user: { id: r.uid, role: r.urole, display_name: r.display_name }, perms: [],
    session: { id: r.sid, stepup_until: r.stepup_until, locked: !!r.locked_at || r.idle, lockMinutes: r.lock_minutes, pin: r.pin, pinTries: r.pin_tries },
    member: { id: r.id, clinic_id: r.clinic_id, kind: r.kind, role: r.role, full_name: r.full_name, position: r.position, permissions: [...new Set([...own, ...act])], branch_ids: r.branch_ids, wide: r.wide, post: r.post, act_post: r.act_post, doctor_id: r.doctor_id, reach: r.reach, dept_ids: r.dept_ids, doctors: r.doctors,
      own: r.act_post && { ...r.own_bounds, permissions: own, post: r.post, act_post: null }, act: r.act_post && { ...r.act_bounds, permissions: act, post: r.post, act_post: r.act_post } }, device: { id: r.did, name: r.dname },
  };
}

/** Проверка запроса сотрудника; вызывается из appAuth, если пришла cookie кабинета. */
export async function clinicGuard(app, req) {
  const auth = await loadClinic(app, req);
  if (!auth) throw new HttpError(401, 'unauthorized');
  req.auth = auth;
  const key = `${req.method === 'HEAD' ? 'GET' : req.method} ${req.routeOptions.url.replace(/^\/api/, '')}`;
  if (auth.session.locked) {
    // Рабочее место простояло без дела (или страница была закрыта): до подтверждения личности данных не отдаём.
    await app.db.query('UPDATE sessions SET locked_at = coalesce(locked_at, now()) WHERE id = $1', [auth.session.id]);
    if (key === RING && auth.member.permissions.includes('chats')) return;   // звонок слышен и с закрытым экраном, без имени (routes/chat-calls.js)
    if (!WHEN_LOCKED.has(key)) throw new HttpError(423, 'locked');
    return;
  }
  if (WHEN_LOCKED.has(key)) return;
  const { kind } = auth.member;
  if (closedFor(kind, key)) { req.clinicAction = 'access.denied'; throw new HttpError(403, 'section_closed'); }
  const [asked, action] = ROUTES.get(key) || ['closed'], perm = key === 'GET /app/clinic/branch-hours' && !has(kind, 'booking') ? 'schedule.edit' : asked;   // в аптеке записей нет, часы филиала открыты тому, кто их меняет
  if (action) req.clinicAction = action;
  auth.member = forRight(auth.member, perm);
  const outside = NO_BOUNDS.has(key) && (branchScope(req) || doctorScope(req));
  const allowed = !outside && (perm === null || (perm === 'owner' ? auth.member.role === 'owner' : BY_JOB[perm] ? BY_JOB[perm](auth.member) : auth.member.permissions.includes(perm)));
  if (!allowed) { req.clinicAction = action || 'access.denied'; throw new HttpError(403, 'missing_permission'); }
  // Новый ключ переписки отключает все рабочие места, поэтому заменить действующий может только владелец.
  if (key === 'PUT /app/e2ee/key' && req.body?.replace && auth.member.role !== 'owner') { req.clinicAction = 'e2ee.reset'; throw new HttpError(403, 'missing_permission'); }
  // Фоновый запрос, пока за компьютером никого (x-hk-idle), время до блокировки не продлевает.
  if (!req.headers['x-hk-idle']) await app.db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [auth.session.id]);
  app.db.query(`UPDATE clinic_devices SET last_seen_at = now(), ip = $2 WHERE id = $1 AND last_seen_at < now() - interval '20 seconds'`, [auth.device.id, req.ip]).catch(() => {});
}

/** Перед важным действием личность должна быть подтверждена в последние минуты. */
export function needStepup(req) {
  const t = req.auth.session.stepup_until;
  if (!t || new Date(t) <= new Date()) throw new HttpError(403, 'stepup_required');
}

/** Действия на обычных маршрутах приложения пишутся в историю здесь: маршруты о сотрудниках не знают. req.clinicTarget: понятное название вместо номера. */
export function registerClinicAudit(app) {
  app.addHook('onSend', async (req, reply, payload) => {
    const action = req.clinicAction;
    if (!action) return payload;
    req.clinicAction = null;
    const ok = reply.statusCode < 400, p = req.params || {};
    await clinicAudit(app.db, { req, action, target: action === 'access.denied' ? `${req.method} ${req.routeOptions.url}` : req.clinicTarget || p.id || p.day || req.body?.day || null, after: ok && action === 'order.status' ? { status: req.body?.status } : undefined, result: ok ? 'ok' : reply.statusCode === 403 ? 'denied' : 'failed' })
      .catch((e) => req.log.error({ err: e.message }, 'clinic audit'));
    return payload;
  });
}
