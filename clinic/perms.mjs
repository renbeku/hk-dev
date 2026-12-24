// Названия ролей и прав. Сами права проверяет сервер (server/src/clinic.js), здесь только подписи и скрытие лишнего.
import { html } from './core.mjs';

export const PERM = { 'appts.view': 'Видеть записи пациентов', 'appts.manage': 'Отменять записи', 'schedule.edit': 'Менять график и окна', chats: 'Переписка с пациентами и врачами', notices: 'Уведомления медцентра', 'doctors.manage': 'Добавлять и исключать врачей', 'profile.edit': 'Страница, услуги и цены', orders: 'Заказы и товары', 'audit.view': 'История действий' };
export const ROLE = { owner: 'Владелец', admin: 'Администратор', custom: 'Свои права', healkap: 'HealKap' };
/** Статус медцентра и тариф: те же слова, что в панели HealKap (сверяет desktop/check.mjs). */
export const CLINIC = { created: 'Создан', pending: 'Ожидает подтверждения', review: 'На проверке', active: 'Активен', suspended: 'Приостановлен', blocked: 'Заблокирован', archived: 'В архиве' };
export const PLAN = { free: 'Бронза', light: 'Серебро', pro: 'Золото', premium: 'Платина' };
export const ADMIN_DEFAULT = ['appts.view', 'appts.manage', 'schedule.edit', 'chats', 'notices'];
export const permBoxes = (on) => html`<fieldset class="perms"><legend>Права</legend>${Object.entries(PERM).map(([k, t]) => html`<label class="check"><input type="checkbox" name="perm" value="${k}" ${on.includes(k) ? 'checked' : ''}><span>${t}</span></label>`)}</fieldset>`;
export const readPerms = (root) => [...root.querySelectorAll('[name=perm]:checked')].map((i) => i.value);
