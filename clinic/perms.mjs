// Названия ролей и прав. Сами права проверяет сервер (server/src/clinic.js), здесь только подписи и скрытие лишнего.
import { html } from './core.mjs';
import { KIND_RIGHTS, POSTS_OF, fitKind } from './kinds.mjs';
import { KIND, center, tr, word } from './i18n.mjs';

export const PERM = { 'appts.view': tr('Видеть записи пациентов'), 'appts.manage': tr('Записывать, переносить и отменять'), patients: tr('База пациентов и телефоны'), greet: tr('Поздравлять пациентов'), 'schedule.edit': tr('Менять график и окна'), chats: tr('Звонки и сообщения от пациентов'), results: tr('Результаты анализов'), notices: tr('Уведомления медцентра'), 'doctors.manage': tr('Добавлять и исключать врачей'), 'profile.edit': tr('Страница, услуги и цены'), posts: tr('Посты в ленте'), goods: tr('Товары и цены'), orders: tr('Заказы'), 'audit.view': tr('История действий'), 'staff.view': tr('Видеть своих сотрудников'), 'staff.manage': tr('Добавлять и менять своих сотрудников'), 'departments.manage': tr('Создавать и менять отделения'), pay: tr('Зарплаты и расходы') };
export const ROLE = { owner: tr('Владелец'), admin: tr('Администратор'), custom: tr('Свои права'), healkap: 'HealKap' };
// Должности, их права и подчинение: то же, что в server/src/clinic-posts.js (сверяет desktop/check.mjs).
export const POST = { manager: tr('Управляющий филиалом'), chief: tr('Главврач'), head: tr('Заведующий отделением'), admin: tr('Администратор'), reception: tr('Регистратор'), other: tr('Другая должность') };
export const POST_RIGHTS = {
  manager: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'notices', 'profile.edit', 'goods', 'orders', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage', 'pay'],
  chief: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'notices', 'doctors.manage', 'profile.edit', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage'],
  head: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'audit.view', 'staff.view'],
  admin: ['appts.view', 'appts.manage', 'patients', 'greet', 'notices', 'orders', 'staff.view', 'staff.manage'],
  reception: ['appts.view', 'appts.manage', 'patients', 'notices'],
  other: [],
};
export const POST_REACH = { manager: 'clinic', chief: 'clinic', head: 'departments' };
export const LEAD_ONLY = { greet: ['admin'], 'doctors.manage': ['chief'], 'schedule.edit': ['manager', 'chief', 'head'], 'staff.view': ['manager', 'chief', 'head', 'admin'], 'staff.manage': ['manager', 'chief', 'admin'], 'departments.manage': ['manager', 'chief'], pay: ['manager'] };
/** Общее для всех филиалов: тому, кому открыты не все филиалы, эти права даёт только владелец. */
export const SHARED = ['notices', 'profile.edit', 'goods'];
export const BY_POST = ['doctors.manage', 'greet'];
export const HIRES = { manager: ['chief', 'head', 'admin', 'reception'] };
export const UNDER = { manager: ['chief', 'head', 'admin', 'reception'], chief: ['head'], admin: ['reception'] };
/** Что человек сможет на этой должности: строка под выбором должности. */
export const POST_ABOUT = {
  manager: tr('Руководит филиалом: ведёт записи и график врачей, принимает главврача, заведующих, администраторов и регистраторов. Управляющий в филиале один.'),
  chief: tr('Видит весь филиал, принимает врачей, ведёт записи и график, управляет отделениями и заведующими. Главврач в филиале один.'),
  head: tr('Видит записи, пациентов и историю только своего отделения, меняет график его врачей.'),
  admin: tr('Ведёт записи филиала, подтверждает их и управляет регистраторами. График врачей не меняет.'),
  reception: tr('Подтверждает, переносит и отменяет записи, видит пациентов. График врачей не меняет.'),
  other: tr('Для бухгалтера, маркетолога и других. Права выбираете вы.'),
};
/** Должности этого учреждения. */
export const POSTS = POSTS_OF[KIND];
if (!center) Object.assign(POST_ABOUT, { manager: tr('Руководит филиалом: ведёт часы работы, товары и заказы, принимает администратора. Управляющий в филиале один.'),
  admin: KIND === 'lab' ? tr('Ведёт запись, базу пациентов и заказы. Остальное открывает владелец. Администратор в филиале один.') : tr('Ведёт заказы. Звонки, сообщения и остальное открывает владелец. Администратор в филиале один.') });
/** Кем управляет этот человек и кого он может принять. */
export const appoints = (me) => (me.role === 'owner' ? POSTS : (UNDER[me.post] || []).filter((p) => POSTS.includes(p)));
export const hires = (me) => (me.role === 'owner' ? POSTS : (HIRES[me.post] || []).filter((p) => POSTS.includes(p)));
/** Должность словами. У «другой должности» своё название, у владельца должности нет. */
export const postOf = (m) => (m.role === 'owner' ? ROLE.owner : m.post === 'other' ? word(m.position) || m.roleName || POST.other : POST[m.post] || ROLE[m.role]);
/** Уточнение к должности, если оно есть и не повторяет её. */
export const positionOf = (m) => (m.role !== 'owner' && m.post !== 'other' && m.position && m.position !== postOf(m) ? m.position : '');
export const jobOf = (m) => positionOf(m) || postOf(m);
/** Кем был человек в строке истории: должность, а в прежних строках роль. */
export const whoOf = (r) => POST[r] || ROLE[r] || '';
/** Права, которые не разделить по отделениям: сервер закрывает их сотруднику отделения (WHOLE_ONLY в server/src/clinic.js). */
export const WHOLE_ONLY = ['notices'];
/** Чьи записи перед сотрудником: строка в шапке раздела. Без границы по отделению пусто. */
export const deptLine = (me) => me.member?.reach === 'departments' && html`<p class="muted small">${me.member.departments.length ? tr`Отделение: ${me.member.departments.join(', ')}` : tr('Отделение вам пока не назначено')}</p>`;
/** Статус медцентра и тариф: те же слова, что в панели HealKap (сверяет desktop/check.mjs). */
export const CLINIC = { created: tr('Создан'), pending: tr('Ожидает подтверждения'), review: tr('На проверке'), active: tr('Активен'), suspended: tr('Приостановлен'), blocked: tr('Заблокирован'), archived: tr('В архиве') };
export const PLAN = { free: 'Free', light: 'Light', pro: 'Pro' };
export const OWN = ['chats', 'results'];
/** Права, которые возможны при этой должности и границе: остальные сервер не даст. Звонков, сообщений (chats) и результатов анализов (results) здесь нет: их включает владелец отдельными переключателями. */
export const fits = (post, whole) => fitKind(Object.keys(PERM), KIND).filter((k) => !OWN.includes(k) && (center || !k.startsWith('staff.') || post === 'manager') && (whole || !WHOLE_ONLY.includes(k)) && (!LEAD_ONLY[k] || LEAD_ONLY[k].includes(post)));
/** Права должности. wide: открыты все филиалы. */
export const rightsOf = (post, wide) => (center ? POST_RIGHTS : KIND_RIGHTS[KIND])[post].filter((k) => wide || !SHARED.includes(k));
/** Должность человека из персонала (/app/clinic/people): у сотрудника с входом из списка, у врача специальность, у остальных как записали. */
export const workOf = (p) => (p.kind === 'login' ? jobOf(p) : p.kind === 'doctor' ? word(p.specialty) || tr('Врач') : word(p.position));
/** Галочки прав. mine: права, которые может дать тот, кто назначает; остальных он не даёт и не забирает, поэтому такие галочки только показаны. */
export const permBoxes = (on, { post = 'other', whole = true, mine = null } = {}) => html`<fieldset class="perms"><legend>Права</legend>${fits(post, whole).map((k) => html`<label class="check"><input type="checkbox" name="perm" value="${k}" ${on.includes(k) ? 'checked' : ''} ${mine && !mine.includes(k) ? 'disabled' : ''}><span>${PERM[k]}</span></label>`)}</fieldset>`;
export const readPerms = (root) => [...root.querySelectorAll('[name=perm]:checked')].map((i) => i.value);
