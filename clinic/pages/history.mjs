// История действий сотрудников: только чтение, изменить или удалить записи не может никто.
import { $, draw, empty, get, html, loading, run, tag, when } from '../core.mjs';
import { PERM, ROLE } from '../perms.mjs';

export const ACT = {
  login: 'Вход', logout: 'Выход', unlock: 'Подтверждение личности', 'key.wrong': 'Неверный ключ подключения', 'member.activate': 'Сотрудник подключился', 'member.create': 'Создан сотрудник', 'member.edit': 'Данные и права сотрудника изменены',
  'member.suspend': 'Доступ сотрудника приостановлен', 'member.restore': 'Доступ сотрудника возвращён', 'member.dismiss': 'Сотрудник уволен', 'member.backup': 'Новые резервные коды', 'device.add': 'Подключено устройство', 'device.request': 'Устройство просит подключение',
  'device.approve': 'Устройство подтверждено', 'device.end': 'Сеанс устройства завершён', 'device.block': 'Устройство заблокировано', 'device.unblock': 'Устройство разблокировано', 'device.remove': 'Устройство удалено', 'device.rename': 'Устройство переименовано', 'device.end_all': 'Завершены все сеансы',
  'role.create': 'Создан набор прав', 'role.edit': 'Набор прав изменён', 'role.delete': 'Набор прав удалён', 'org.security': 'Настройки безопасности изменены', 'access.denied': 'Отказ в доступе',
  'appt.cancel': 'Запись отменена', 'schedule.rules': 'График изменён', 'schedule.day': 'День в графике изменён', 'schedule.block': 'Окно для записи изменено', 'doctor.invite': 'Приглашён врач', 'doctor.accept': 'Врач принят', 'doctor.decline': 'Врачу отказано', 'doctor.cancel': 'Приглашение врача отменено', 'doctor.remove': 'Врач исключён',
  'profile.change': 'Изменения страницы отправлены на проверку', 'profile.cancel': 'Заявка на изменения отменена', 'product.hide': 'Продажа товара изменена', 'order.status': 'Статус заказа изменён', 'chat.block': 'Собеседник заблокирован', 'chat.unblock': 'Собеседник разблокирован',
  'e2ee.key': 'Создан ключ переписки', 'e2ee.backup': 'Создан код восстановления переписки', 'e2ee.link': 'Переписка открыта на устройстве', 'e2ee.device': 'Устройство отключено от переписки',
  'healkap.create': 'Медцентр создан', 'healkap.connect': 'Кабинет подключён', 'healkap.edit': 'Данные организации изменены', 'healkap.status': 'Статус медцентра изменён', 'healkap.owner': 'Назначен владелец', 'healkap.key': 'Выдан ключ подключения', 'healkap.key_revoke': 'Ключ подключения отозван', 'healkap.reset': 'Вход сотрудника сброшен',
};
const RES = { denied: ['Отказ', 'red'], failed: ['Неудачно', 'red'] };
const FIELD = { role: ['Роль', (v) => ROLE[v] || v], permissions: ['Права', (v) => v.map((p) => PERM[p] || p).join(', ') || 'нет'], position: ['Должность', (v) => v || 'нет'], name: ['Название', (v) => v], lockMinutes: ['Блокировка, минут', (v) => v], sharedLogin: ['Общий вход', (v) => (v ? 'включён' : 'выключен')] };
/** Что изменилось: только поля, у которых старое и новое значение разные. */
const changes = (e) => Object.keys(FIELD).filter((k) => e.after?.[k] !== undefined && JSON.stringify(e.before?.[k]) !== JSON.stringify(e.after[k])).map((k) => { const [t, f] = FIELD[k]; return `${t}: ${e.before?.[k] !== undefined ? f(e.before[k]) + ' → ' : ''}${f(e.after[k])}`; });

export default async function (el, { me, arg, alive }) {
  draw(el, loading);
  const owner = me.member.role === 'owner', people = owner ? await get('/app/clinic/members') : [];
  let member = arg || '', items = [], end = false;
  const load = async (more) => {
    const q = new URLSearchParams({ ...(member ? { member } : {}), ...(more ? { before: items.at(-1).id } : {}) });
    const r = await get('/app/clinic/audit?' + q); if (!alive()) return;
    items = more ? [...items, ...r] : r; end = r.length < 50; render();
  };
  const render = () => draw($('#log', el), items.length ? html`<ul class="rows">${items.map((e) => html`<li><div><b>${ACT[e.action] || e.action}</b>${changes(e).map((t) => html`<small>${t}</small>`)}<small>${[e.name, ROLE[e.role] !== e.name && ROLE[e.role], e.device, e.ip].filter(Boolean).join(', ')}</small></div>${e.result !== 'ok' && tag(...RES[e.result])}${e.target && !/^[0-9a-f-]{36}$/.test(e.target) && html`<small>${e.target}</small>`}<small>${when(e.ts)}</small></li>`)}</ul>${!end && html`<button class="btn" data-more>Показать ещё</button>`}` : empty('Действий пока нет'));
  draw(el, html`<header class="head"><div><h1>История действий</h1><p class="muted">Записи нельзя изменить или удалить</p></div>${owner && html`<select aria-label="Сотрудник"><option value="">Все сотрудники</option>${people.map((p) => html`<option value="${p.id}" ${p.id === member ? 'selected' : ''}>${p.name}</option>`)}</select>`}</header><section class="card" id="log">${loading}</section>`);
  el.onchange = (e) => { if (e.target.matches('.head select')) { member = e.target.value; run(null, () => load()); } };
  el.onclick = (e) => { const b = e.target.closest('[data-more]'); if (b) run(b, () => load(true)); };
  await load();
}
