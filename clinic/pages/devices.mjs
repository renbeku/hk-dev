// Подключённые рабочие места. Владелец видит все, сотрудник только свои.
import { $, api, confirmDialog, dialog, draw, get, html, loading, post, run, systemOf, tag, toast, when } from '../core.mjs';
import { ROLE } from '../perms.mjs';

export const ST = { online: ['Онлайн', 'green'], locked: ['Экран закрыт', 'yellow'], offline: ['Офлайн', ''], ended: ['Сеанс завершён', ''], pending: ['Ждёт подтверждения', 'yellow'], blocked: ['Заблокировано', 'red'] };

export default async function (el, { me, alive }) {
  draw(el, loading);
  const owner = me.member.role === 'owner';
  let list = [];
  const load = async () => {
    const r = await get('/app/clinic/devices'); if (!alive()) return; list = r;
    draw(el, html`<header class="head"><div><h1>Устройства</h1><p class="muted">${owner ? 'Где сотрудники вошли в кабинет' : 'Где вы вошли в кабинет'}</p></div>${owner && html`<button class="btn" data-all>Завершить все сеансы</button>`}</header>
      <div class="devs">${list.map((d) => html`<section class="card dev"><header><b>${d.name}</b>${tag(...ST[d.status])}</header><dl><dt>Сотрудник</dt><dd>${d.member}</dd><dt>Роль</dt><dd>${d.roleName || ROLE[d.role]}</dd><dt>Система</dt><dd>${systemOf(d.userAgent)}</dd><dt>Адрес</dt><dd>${d.ip || 'Неизвестен'}</dd><dt>Подключено</dt><dd>${when(d.createdAt)}</dd><dt>Активность</dt><dd>${when(d.lastSeenAt)}</dd><dt>Номер</dt><dd>${d.id.slice(0, 8)}</dd></dl>
        ${owner && html`<footer>${d.status === 'pending' ? html`<button class="btn small primary" data-a="approve" data-id="${d.id}">Подтвердить</button><button class="btn small" data-a="remove" data-id="${d.id}">Отклонить</button>` : html`<button class="btn small" data-a="menu" data-id="${d.id}">Управлять</button>`}${d.current && tag('Это устройство', 'blue')}</footer>`}</section>`)}</div>`);
  };
  const TEXT = { approve: 'Устройство подключено', end: 'Сеанс завершён', block: 'Устройство заблокировано', unblock: 'Устройство разблокировано', remove: 'Подключение удалено' };
  const act = async (d, a) => { await post(`/app/clinic/devices/${d.id}/${a}`); toast(TEXT[a]); await load(); };
  function menu(d) {
    const live = ['online', 'locked', 'offline'].includes(d.status);
    dialog(d.name, html`<label>Название<input name="name" minlength="2" maxlength="60" value="${d.name}" required></label><div class="actions"><button type="button" class="btn primary" data-k="name">Переименовать</button>${live && !d.current && html`<button type="button" class="btn" data-k="end">Завершить сеанс</button>`}</div>
      ${!d.current && html`<div class="actions"><button type="button" class="btn" data-k="${d.status === 'blocked' ? 'unblock' : 'block'}">${d.status === 'blocked' ? 'Разблокировать' : 'Заблокировать'}</button><button type="button" class="btn danger" data-k="remove">Удалить подключение</button></div>`}`, {
      onClick: (b, close, dlg) => {
        const k = b.dataset.k;
        if (k === 'remove') return confirmDialog('Удалить подключение?', `${d.name}: сотрудник сможет войти оттуда только после нового подтверждения.`, 'Удалить', () => act(d, 'remove'));
        run(b, async () => {
          if (k === 'name') { if (!$('form', dlg).reportValidity()) return; await api('PATCH', '/app/clinic/devices/' + d.id, { name: $('[name=name]', dlg).value.trim() }); toast('Название изменено'); await load(); } else await act(d, k);
          close();
        });
      } });
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if ('all' in b.dataset) return confirmDialog('Завершить все сеансы?', 'Всем, кроме вас на этом устройстве, придётся войти снова.', 'Завершить', async () => { await post('/app/clinic/devices/end-all'); toast('Сеансы завершены'); await load(); });
    const d = list.find((x) => x.id === b.dataset.id); if (!d) return;
    if (b.dataset.a === 'menu') menu(d); else run(b, () => act(d, b.dataset.a));
  };
  await load();
  const t = setInterval(() => { if (!$('#dlg').open && !document.hidden) load().catch(() => {}); }, 20000);
  return () => clearInterval(t);
}
