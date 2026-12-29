// Филиалы и кабинеты. Смотреть может любой сотрудник, филиалы меняет владелец, кабинеты ещё управляющий и главврач филиала.
import { $, api, confirmDialog, dialog, draw, empty, get, html, loading, plural, post, run, tag, toast, tzText } from '../core.mjs';
import { KIND, LAB, center, has, tr, word } from '../i18n.mjs';
import { newBranchNote } from '../subscription.mjs';

export default async function (el, { can, go, alive }) {
  draw(el, loading);
  const own = can('owner'), rooms = can('rooms');
  let list = [];
  const load = async () => { const l = await get('/app/clinic/branches'); if (alive()) { list = l; render(); } };
  const done = async (text) => { toast(text); await load(); };
  function render() {
    draw(el, html`<header class="head"><div><h1>Филиалы</h1><p class="muted">${center ? tr('Адреса медцентра и кабинеты, в которых принимают врачи') : LAB ? tr('Адреса, телефоны и кабинеты, где берут анализы') : tr('Адреса и телефоны, их видят на странице')}</p></div>${own && html`<button class="btn primary" data-new>Добавить филиал</button>`}</header>
      <div class="devs">${list.map((b) => html`<article class="card dev"><header><b>${word(b.name)}</b>${b.main && tag(tr('Основной'), 'blue')}${b.duty && tag(tr('Дежурная'), 'green')}</header>
        <dl><dt>Адрес</dt><dd>${b.address || tr('Не указан')}</dd>${b.phone && html`<dt>Телефон</dt><dd>${b.phone}</dd>`}${b.email && html`<dt>Почта</dt><dd>${b.email}</dd>`}<dt>Часовой пояс</dt><dd>${tzText(b.tz)}</dd>${center && html`<dt>Врачи</dt><dd>${b.doctors ? plural(b.doctors, tr('врач со сменами'), tr('врача со сменами'), tr('врачей со сменами')) : tr('Смен пока нет')}</dd>`}${LAB && html`<dt>${tr('Принимают сразу')}</dt><dd>${plural(b.capacity, tr('человека'), tr('человека'), tr('человек'))}</dd>`}</dl>
        ${has('booking') && html`<h3>Кабинеты</h3><div class="rooms">${b.rooms.length ? b.rooms.map((r) => (rooms ? html`<button class="chip" data-b="${b.id}" data-r="${r.id}">${r.name}</button>` : tag(r.name))) : html`<small>${tr('Пока не добавлены')}</small>`}${rooms && html`<button class="chip" data-b="${b.id}" data-room>Добавить кабинет</button>`}</div>`}
        ${own && html`<footer><button class="btn small" data-b="${b.id}" data-edit>Изменить</button></footer>`}</article>`)}</div>${!list.length && empty(tr('Филиалов пока нет'))}`);
  }
  /** Все пояса, которые знает эта программа, и текущий, даже если его в списке нет. */
  const zones = (on) => [...new Set([on, ...(Intl.supportedValuesOf?.('timeZone') || [])])].sort().map((z) => html`<option value="${z}" ${z === on ? 'selected' : ''}>${z.split('/').pop().replace(/_/g, ' ')}, ${tzText(z)}</option>`);
  function form(b, note) {
    const main = b?.main;
    dialog(b ? word(b.name) : tr('Новый филиал'), html`<label>Название<input name="name" minlength="2" maxlength="80" value="${word(b?.name)}" required></label>
      ${main ? html`<p class="muted small">Адрес и телефон основного филиала меняются в разделе «Страница», часовой пояс меняет HealKap: это данные самого медцентра.</p>` : html`<label>Адрес<input name="address" maxlength="200" value="${b?.address || ''}"></label><div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+37477123456" value="${b?.phone || ''}"></label><label>Часовой пояс<select name="tz">${zones(b?.tz || list.find((x) => x.main)?.tz || 'Asia/Yerevan')}</select></label></div>`}
      <label>Почта<input name="email" type="email" maxlength="120" value="${b?.email || ''}"></label>
      ${KIND === 'pharmacy' && html`<label class="check"><input type="checkbox" name="duty" ${b?.duty ? 'checked' : ''}><span>Дежурная аптека</span></label><p class="muted small">Отметка видна на странице. Часы работы, в том числе круглосуточные, задаются в разделе «График».</p>`}
      ${LAB && html`<label>Сколько человек принимают одновременно<input type="number" name="capacity" min="1" max="50" value="${b?.capacity || 1}" required></label><p class="muted small">На одно время в приложении запишется не больше. Часы работы задаются в разделе «График».</p>`}
      ${!b && html`<p class="muted small">Сотрудникам, у которых выбраны прежние филиалы, новый сам не откроется. Но переписка, уведомления и страница общие: у кого они открыты, те увидят и новый филиал.</p>`}${note && html`<p class="note">${note}</p>`}
      <div class="actions">${b && !main && html`<button type="button" class="btn danger" data-k="end">Закрыть филиал</button>`}${main && html`<button type="button" class="btn" data-k="page">Открыть «Страница»</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (x, close, d) => {
        if (x.dataset.k === 'page') { close(); return go('page'); }
        if (x.dataset.k === 'end') return confirmDialog(tr('Закрыть филиал?'), (center ? tr`${word(b.name)} исчезнет из списков. Прошлые смены и история действий останутся.` : tr`${word(b.name)} исчезнет из списков. История действий останется.`), tr('Закрыть филиал'), async () => { await post(`/app/clinic/branches/${b.id}/archive`); await done(tr('Филиал закрыт')); });
        run(x, async () => {
          const f = $('form', d); if (!f.reportValidity()) return;
          const v = Object.fromEntries([...new FormData(f)].map(([k, t]) => [k, t.trim()])); if (KIND === 'pharmacy') v.duty = f.elements.duty.checked; if (LAB) v.capacity = +v.capacity; if (v.phone) v.phone = v.phone.replace(/[^+\d]/g, '');
          if (b && v.name === word(b.name)) v.name = b.name;   // перевод стандартного названия не сохраняем
          await (b ? api('PATCH', '/app/clinic/branches/' + b.id, v) : post('/app/clinic/branches', v)); close(); await done(b ? tr('Сохранено') : tr('Филиал добавлен'));
        });
      } });
  }
  function room(b, r) {
    dialog(r ? tr('Кабинет') : tr('Новый кабинет'), html`<p class="muted">Филиал: ${word(b.name)}</p><label>Название или номер<input name="name" maxlength="60" value="${r?.name || ''}" placeholder="Например: 101" required></label>
      <div class="actions">${r && html`<button type="button" class="btn danger" data-k="del">Убрать кабинет</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (x, close, d) => run(x, async () => {
        if (x.dataset.k === 'del') { await post(`/app/clinic/rooms/${r.id}/archive`); close(); return done(tr('Кабинет убран')); }
        const f = $('form', d); if (!f.reportValidity()) return; const name = f.elements.name.value.trim(); if (!name) return;
        await (r ? api('PATCH', '/app/clinic/rooms/' + r.id, { name }) : post(`/app/clinic/branches/${b.id}/rooms`, { name })); close(); await done(r ? tr('Сохранено') : tr('Кабинет добавлен'));
      }) });
  }
  el.onclick = (e) => {
    const x = e.target.closest('button'); if (!x) return; const d = x.dataset, b = list.find((y) => y.id === d.b);
    if ('new' in d) run(x, async () => { const note = await get('/app/subscription').then(newBranchNote, () => ''); if (alive()) form(null, note); }); if ('edit' in d) form(b); if ('room' in d) room(b); if (d.r) room(b, b.rooms.find((r) => r.id === d.r));
  };
  await load();
}
