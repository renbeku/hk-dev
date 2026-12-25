// История действий сотрудников: только чтение, изменить или удалить записи не может никто.
import { $, draw, empty, get, getBranches, html, loading, run, tag, when } from '../core.mjs';
import { PERM, POST, ROLE, whoOf } from '../perms.mjs';
import { tr, word } from '../i18n.mjs';

export const ACT = {
  login: tr('Вход'), logout: tr('Выход'), unlock: tr('Подтверждение личности'), 'key.wrong': tr('Неверный ключ подключения'), 'member.activate': tr('Сотрудник подключился'), 'member.create': tr('Создан сотрудник'), 'member.edit': tr('Данные и права сотрудника изменены'),
  'member.pin': tr('Задан код экрана'), 'member.pin_off': tr('Код экрана убран'),
  'member.suspend': tr('Доступ сотрудника приостановлен'), 'member.restore': tr('Доступ сотрудника возвращён'), 'member.dismiss': tr('Сотрудник уволен'), 'member.backup': tr('Новые запасные коды'), 'member.key': tr('Сотруднику выдан ключ'), 'member.key_revoke': tr('Ключ сотрудника отозван'), 'member.reset': tr('Вход сотрудника сброшен владельцем'), 'device.add': tr('Подключено устройство'), 'device.request': tr('Устройство просит подключение'),
  'device.approve': tr('Устройство подтверждено'), 'device.end': tr('Сеанс устройства завершён'), 'device.block': tr('Устройство заблокировано'), 'device.unblock': tr('Устройство разблокировано'), 'device.remove': tr('Устройство удалено'), 'device.rename': tr('Устройство переименовано'), 'device.end_all': tr('Завершены все сеансы'),
  'role.create': tr('Создан набор прав'), 'role.edit': tr('Набор прав изменён'), 'role.delete': tr('Набор прав удалён'), 'org.security': tr('Настройки безопасности изменены'), 'access.denied': tr('Отказ в доступе'),
  'appt.create': tr('Пациент записан к врачу'), 'appt.edit': tr('Запись изменена'), 'appt.move': tr('Запись перенесена'), 'appt.status': tr('Статус записи изменён'), 'patient.create': tr('Добавлен пациент'), 'patient.edit': tr('Данные пациента изменены'), 'appt.cancel': tr('Запись отменена'), 'schedule.rules': tr('График изменён'), 'schedule.day': tr('День в графике изменён'), 'schedule.block': tr('Окно для записи изменено'), 'doctor.invite': tr('Приглашён врач'), 'doctor.accept': tr('Врач принят'), 'doctor.decline': tr('Врачу отказано'), 'doctor.cancel': tr('Приглашение врача отменено'), 'doctor.remove': tr('Врач исключён'),
  'plan.trial': tr('Подписка в пробном периоде выбрана'), 'plan.trial_end': tr('Пробный период завершён'),
  'profile.change': tr('Изменения страницы отправлены на проверку'), 'profile.cancel': tr('Заявка на изменения отменена'), 'product.hide': tr('Продажа товара изменена'), 'product.create': tr('Товар отправлен на проверку'), 'product.edit': tr('Товар изменён'), 'product.undo': tr('Изменения товара отменены'), 'product.delete': tr('Товар удалён'), 'order.status': tr('Статус заказа изменён'), 'service.create': tr('Добавлена услуга'), 'service.edit': tr('Услуга изменена'), 'service.archive': tr('Услуга в архиве'), 'service.restore': tr('Услуга возвращена'), 'service.prices': tr('Цены услуг изменены'), 'service.plan': tr('Назначено изменение цен'), 'service.plan_cancel': tr('Изменение цен отменено'), 'service.publish': tr('Каталог услуг отправлен на проверку'), 'service.import': tr('Услуги перенесены со страницы'), 'service.file': tr('Услуги загружены из Excel'), 'wait.create': tr('Пациент добавлен в лист ожидания'), 'wait.remove': tr('Пациент убран из листа ожидания'), 'post.create': tr('Пост отправлен на проверку'), 'post.edit': tr('Пост изменён'), 'post.delete': tr('Пост удалён'), 'chat.block': tr('Собеседник заблокирован'), 'chat.unblock': tr('Собеседник разблокирован'),
  'department.create': tr('Создано отделение'), 'department.edit': tr('Отделение изменено'), 'department.archive': tr('Отделение в архиве'),
  'branch.create': tr('Создан филиал'), 'branch.edit': tr('Филиал изменён'), 'branch.archive': tr('Филиал закрыт'), 'room.create': tr('Добавлен кабинет'), 'room.edit': tr('Кабинет переименован'), 'room.archive': tr('Кабинет убран'),
  'shift.create': tr('Добавлены смены врача'), 'shift.edit': tr('Смена врача изменена'), 'shift.delete': tr('Смена врача удалена'), 'shift.copy': tr('Неделя смен повторена'), 'absence.create': tr('Добавлено отсутствие врача'), 'absence.delete': tr('Отсутствие врача отменено'),
  'e2ee.key': tr('Создан ключ переписки'), 'e2ee.reset': tr('Создан новый ключ переписки, прежняя закрыта'), 'e2ee.rotate': tr('Ключ переписки сменён, рабочие места остались подключены'), 'e2ee.backup': tr('Создан код восстановления переписки'), 'e2ee.link': tr('Переписка открыта на устройстве'), 'e2ee.device': tr('Устройство отключено от переписки'),
  'healkap.create': tr('Медцентр создан'), 'healkap.connect': tr('Кабинет подключён'), 'healkap.edit': tr('Данные организации изменены'), 'healkap.status': tr('Статус медцентра изменён'), 'healkap.owner': tr('Назначен владелец'), 'healkap.key': tr('Выдан ключ подключения'), 'healkap.key_revoke': tr('Ключ подключения отозван'), 'healkap.reset': tr('Вход сотрудника сброшен'),
};
const RES = { denied: [tr('Отказ'), 'red'], failed: [tr('Неудачно'), 'red'] };
const REACH = { clinic: tr('Весь медцентр'), departments: tr('Только отделения'), own: tr('Только свои записи') };
const FIELD = { post: [tr('Должность'), (v) => POST[v] || tr('нет')], role: [tr('Роль'), (v) => ROLE[v] || v], permissions: [tr('Права'), (v) => v.map((p) => PERM[p] || p).join(', ') || tr('нет')], position: [tr('Название должности'), (v) => v || tr('нет')], reason: [tr('Причина'), (v) => v], reach: [tr('Доступ'), (v) => REACH[v] || v], name: [tr('Название'), (v) => v], branch: [tr('Филиал'), word], people: [tr('Сменился филиал у сотрудников'), (v) => v.join(', ')], doctors: [tr('Врачи'), (v) => [v.added.length && tr`пришли: ${v.added.join(', ')}`, v.removed.length && tr`ушли: ${v.removed.join(', ')}`].filter(Boolean).join('; ')], lockMinutes: [tr('Блокировка, минут'), (v) => v], sharedLogin: [tr('Общий вход'), (v) => (v ? tr('включён') : tr('выключен'))] };
/** Что изменилось: только поля, у которых старое и новое значение разные. */
const changes = (e) => Object.keys(FIELD).filter((k) => e.after?.[k] !== undefined && JSON.stringify(e.before?.[k]) !== JSON.stringify(e.after[k])).map((k) => { const [t, f] = FIELD[k]; return `${t}: ${e.before?.[k] !== undefined ? f(e.before[k]) + ' → ' : ''}${f(e.after[k])}`; });

export default async function (el, { can, arg, alive }) {
  draw(el, loading);
  const lead = can('staff.view'), people = lead ? await get('/app/clinic/members') : [], many = (await getBranches()).length > 1;
  let member = arg || '', items = [], end = false;
  const load = async (more) => {
    const q = new URLSearchParams({ ...(member ? { member } : {}), ...(more ? { before: items.at(-1).id } : {}) });
    const r = await get('/app/clinic/audit?' + q); if (!alive()) return;
    items = more ? [...items, ...r] : r; end = r.length < 50; render();
  };
  const render = () => draw($('#log', el), items.length ? html`<ul class="rows">${items.map((e) => html`<li><div><b>${ACT[e.action] || e.action}</b>${changes(e).map((t) => html`<small>${t}</small>`)}<small>${[e.name, whoOf(e.role) !== e.name && whoOf(e.role), e.device, e.ip].filter(Boolean).join(', ')}</small></div>${e.result !== 'ok' && tag(...RES[e.result])}${e.target && !/^[0-9a-f-]{36}$/.test(e.target) && html`<small>${e.target}</small>`}${many && e.branches && html`<small>${tr`Филиал: ${e.branches.map(word).join(', ')}`}</small>`}<small>${when(e.ts)}</small></li>`)}</ul>${!end && html`<button class="btn" data-more>Показать ещё</button>`}` : empty(tr('Действий пока нет')));
  draw(el, html`<header class="head"><div><h1>История действий</h1><p class="muted">Записи нельзя изменить или удалить</p></div>${lead && html`<select aria-label="Сотрудник"><option value="">Все сотрудники</option>${people.map((p) => html`<option value="${p.id}" ${p.id === member ? 'selected' : ''}>${p.name}</option>`)}</select>`}</header><section class="card" id="log">${loading}</section>`);
  el.onchange = (e) => { if (e.target.matches('.head select')) { member = e.target.value; run(null, () => load()); } };
  el.onclick = (e) => { const b = e.target.closest('[data-more]'); if (b) run(b, () => load(true)); };
  await load();
}
