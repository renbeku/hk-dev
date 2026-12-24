// Названия ролей и прав. Сами права проверяет сервер (server/src/clinic.js), здесь только подписи и скрытие лишнего.
import { html } from './core.mjs';
import { tr } from './i18n.mjs';

export const PERM = { 'appts.view': tr('Видеть записи пациентов'), 'appts.manage': tr('Записывать, переносить и отменять'), patients: tr('База пациентов и телефоны'), 'schedule.edit': tr('Менять график и окна'), chats: tr('Переписка с пациентами и врачами'), notices: tr('Уведомления медцентра'), 'doctors.manage': tr('Добавлять и исключать врачей'), 'profile.edit': tr('Страница, услуги и цены'), posts: tr('Посты в ленте'), orders: tr('Заказы и товары'), 'audit.view': tr('История действий') };
export const ROLE = { owner: tr('Владелец'), admin: tr('Администратор'), custom: tr('Свои права'), healkap: 'HealKap' };
/** Роль словами и должность, если она говорит больше роли. Владельцу «Владелец» пишет панель, это та же роль. */
export const roleOf = (m) => m.roleName || ROLE[m.role];
export const positionOf = (m) => (m.position && m.position !== roleOf(m) && !(m.role === 'owner' && /^Владелец$/.test(m.position)) ? m.position : '');
export const jobOf = (m) => positionOf(m) || roleOf(m);
/** Статус медцентра и тариф: те же слова, что в панели HealKap (сверяет desktop/check.mjs). */
export const CLINIC = { created: tr('Создан'), pending: tr('Ожидает подтверждения'), review: tr('На проверке'), active: tr('Активен'), suspended: tr('Приостановлен'), blocked: tr('Заблокирован'), archived: tr('В архиве') };
export const PLAN = { free: tr('Зелёная'), light: tr('Серебро'), pro: tr('Золото'), premium: tr('Платина') };
export const ADMIN_DEFAULT = ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'chats', 'notices'];
export const permBoxes = (on) => html`<fieldset class="perms"><legend>Права</legend>${Object.entries(PERM).map(([k, t]) => html`<label class="check"><input type="checkbox" name="perm" value="${k}" ${on.includes(k) ? 'checked' : ''}><span>${t}</span></label>`)}</fieldset>`;
export const readPerms = (root) => [...root.querySelectorAll('[name=perm]:checked')].map((i) => i.value);
