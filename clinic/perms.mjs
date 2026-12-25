// Названия ролей и прав. Сами права проверяет сервер (server/src/clinic.js), здесь только подписи и скрытие лишнего.
import { html } from './core.mjs';
import { tr } from './i18n.mjs';

export const PERM = { 'appts.view': tr('Видеть записи пациентов'), 'appts.manage': tr('Записывать, переносить и отменять'), patients: tr('База пациентов и телефоны'), 'schedule.edit': tr('Менять график и окна'), chats: tr('Переписка с пациентами и врачами'), notices: tr('Уведомления медцентра'), 'doctors.manage': tr('Добавлять и исключать врачей'), 'profile.edit': tr('Страница, услуги и цены'), posts: tr('Посты в ленте'), orders: tr('Заказы и товары'), 'audit.view': tr('История действий'), 'staff.view': tr('Видеть своих сотрудников'), 'staff.manage': tr('Добавлять и менять своих сотрудников'), 'departments.manage': tr('Создавать и менять отделения') };
export const ROLE = { owner: tr('Владелец'), admin: tr('Администратор'), custom: tr('Свои права'), healkap: 'HealKap' };
// Должности, их права и подчинение: то же, что в server/src/clinic-posts.js (сверяет desktop/check.mjs).
export const POST = { chief: tr('Главврач'), head: tr('Заведующий отделением'), admin: tr('Администратор'), reception: tr('Регистратор'), nurse: tr('Медсестра'), doctor: tr('Врач'), other: tr('Другая должность') };
export const POST_RIGHTS = {
  chief: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'doctors.manage', 'profile.edit', 'audit.view', 'staff.view', 'staff.manage', 'departments.manage'],
  head: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'audit.view', 'staff.view', 'staff.manage'],
  admin: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices', 'staff.view', 'staff.manage'],
  reception: ['appts.view', 'appts.manage', 'patients', 'notices'],
  nurse: ['appts.view'],
  doctor: ['appts.view'],
  other: [],
};
export const POST_REACH = { chief: 'clinic', head: 'departments', nurse: 'departments', doctor: 'own' };
export const LEAD_ONLY = { 'staff.view': ['chief', 'head', 'admin'], 'staff.manage': ['chief', 'head', 'admin'], 'departments.manage': ['chief'] };
export const UNDER = { chief: ['head', 'nurse', 'doctor'], head: ['nurse', 'doctor'], admin: ['reception'] };
/** Что человек сможет на этой должности: строка под выбором должности. */
export const POST_ABOUT = {
  chief: tr('Видит весь медцентр, ведёт записи и переписку, управляет отделениями, заведующими, врачами и медсёстрами. Главврач в медцентре один.'),
  head: tr('Видит записи, пациентов и историю только своего отделения, меняет смены его врачей, добавляет в отделение врачей и медсестёр.'),
  admin: tr('Ведёт записи, расписание и переписку всего медцентра, добавляет регистраторов.'),
  reception: tr('Записывает, переносит и отменяет, видит пациентов и уведомления. Расписание врачей не меняет, переписку не видит.'),
  nurse: tr('Видит записи врачей своего отделения. Ничего не меняет.'),
  doctor: tr('Видит только записи к себе. Чужих записей и пациентов не видит.'),
  other: tr('Для бухгалтера, маркетолога и других. Права выбираете вы.'),
};
/** Кого может назначать этот человек. */
export const appoints = (me) => (me.role === 'owner' ? Object.keys(POST) : UNDER[me.post] || []);
/** Должность словами. У «другой должности» своё название, у владельца должности нет. */
export const postOf = (m) => (m.role === 'owner' ? ROLE.owner : m.post === 'other' ? m.position || m.roleName || POST.other : POST[m.post] || ROLE[m.role]);
/** Уточнение к должности, если оно есть и не повторяет её. */
export const positionOf = (m) => (m.role !== 'owner' && m.post !== 'other' && m.position && m.position !== postOf(m) ? m.position : '');
export const jobOf = (m) => positionOf(m) || postOf(m);
/** Кем был человек в строке истории: должность, а в прежних строках роль. */
export const whoOf = (r) => POST[r] || ROLE[r] || '';
/** Права, которые не разделить по отделениям: сервер закрывает их сотруднику отделения (WHOLE_ONLY в server/src/clinic.js). */
export const WHOLE_ONLY = ['chats', 'notices'];
/** Чьи записи перед сотрудником: строка в шапке раздела. Без границы по отделению пусто. */
export const deptLine = (me) => me.member?.reach === 'own' ? html`<p class="muted small">Здесь только записи к вам</p>` : me.member?.reach === 'departments' && html`<p class="muted small">${me.member.departments.length ? tr`Отделение: ${me.member.departments.join(', ')}` : tr('Отделение вам пока не назначено')}</p>`;
/** Статус медцентра и тариф: те же слова, что в панели HealKap (сверяет desktop/check.mjs). */
export const CLINIC = { created: tr('Создан'), pending: tr('Ожидает подтверждения'), review: tr('На проверке'), active: tr('Активен'), suspended: tr('Приостановлен'), blocked: tr('Заблокирован'), archived: tr('В архиве') };
export const PLAN = { free: 'Free', light: 'Light', pro: 'Pro' };
/** Права, которые возможны при этой должности и границе: остальные сервер не даст. */
export const fits = (post, whole) => Object.keys(PERM).filter((k) => (whole || !WHOLE_ONLY.includes(k)) && (!LEAD_ONLY[k] || LEAD_ONLY[k].includes(post)));
/** Галочки прав. mine: права того, кто назначает; чужих он не даёт и не забирает, поэтому такие галочки только показаны. */
export const permBoxes = (on, { post = 'other', whole = true, mine = null } = {}) => html`<fieldset class="perms"><legend>Права</legend>${fits(post, whole).map((k) => html`<label class="check"><input type="checkbox" name="perm" value="${k}" ${on.includes(k) ? 'checked' : ''} ${mine && !mine.includes(k) ? 'disabled' : ''}><span>${PERM[k]}</span></label>`)}</fieldset>`;
export const readPerms = (root) => [...root.querySelectorAll('[name=perm]:checked')].map((i) => i.value);
