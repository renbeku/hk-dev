// Пациенты этого медцентра. Посещений в других местах здесь нет и быть не может: сервер отдаёт только свои записи.
import { $, $$, api, dayShort, dialog, draw, empty, get, confirmDialog, getBranches, html, icon, loading, place, plural, post, run, toast, when } from '../core.mjs';
import { patientBody, patientFields, statusTag, watch } from '../appts.mjs';
import { hm, local } from '../day.mjs';
import { deptLine } from '../perms.mjs';
import { OCCASION } from './greetings.mjs';
import { ageText, filterForm, numeric } from '../patient-filters.mjs';
import { LAB, center, has, serviceText, tr, word } from '../i18n.mjs';

const PAGE = 50;
export default async function (el, { me, can, go, arg, alive }) {
  draw(el, html`<header class="head"><div><h1>Пациенты</h1><p class="muted">${(me.member?.somePatients ?? me.member?.bounded) ? center ? tr('Пациенты ваших филиалов и врачей. Телефоны и заметки на сервере зашифрованы') : tr('Пациенты вашего филиала. Телефоны и заметки на сервере зашифрованы') : tr('База всего медцентра. Телефоны и заметки на сервере зашифрованы')}</p>${deptLine(me)}</div><div class="tools">${can('owner') && html`<button class="btn" data-closed>Закрытые карточки</button>`}<button class="btn primary" data-new>Добавить пациента</button></div></header>
    <div class="tools svc-tools"><input class="search" type="search" maxlength="80" placeholder="ФИО, телефон, номер или имя в HealKap" aria-label="Поиск пациента"><button class="chip" data-filters aria-expanded="false">${icon('filter')}<span>Фильтры</span></button></div><form class="card pfilters" id="filters" hidden></form><section class="card table-wrap" id="base">${loading}</section>`);
  const input = $('.search', el), box = $('#base', el), [{ tz, today }, branches] = await Promise.all([get('/app/schedule'), getBranches()]), many = branches.length > 1;
  let list = [], end = false, turn = 0, wait = 0, filters = {}, stop = () => {};
  const names = () => Object.keys(filters).length;
  const day = (d) => (d ? dayShort(local(d, tz).day) : '');
  async function load(more) {
    const my = ++turn, { branch, ...f } = filters, r = await post('/app/clinic/patients/search' + (branch ? '?branch=' + branch : ''), { q: input.value.trim(), ...f, ...(more ? { before: list.at(-1).number } : {}) });
    if (!alive() || my !== turn) return;
    list = more ? [...list, ...r] : r; end = r.length < PAGE;
    draw(box, list.length ? html`<table class="list people"><thead><tr><th>№</th><th>ФИО</th><th>Ник</th><th>Город</th><th>Телефон</th><th>Дата рождения</th><th>Пол</th>${many && html`<th>Филиал</th>`}<th>Посещения</th></tr></thead><tbody>${list.map((p) => html`<tr data-id="${p.id}"><td>${p.number}</td><td><button class="link" data-id="${p.id}">${p.name}</button></td><td>${p.nick && '@' + p.nick}</td><td>${word(p.city)}</td><td class="nowrap">${p.phone}</td><td class="nowrap">${p.birth && html`${numeric(p.birth)}<small>${ageText(p.birth, today)}</small>`}</td><td>${word(p.sex)}</td>${many && html`<td>${p.branches.map(word).join(', ')}</td>`}
      <td class="nowrap">${p.visits > 0 && html`${plural(p.visits, tr('раз'), tr('раза'), tr('раз'))}<small>${tr`Был ${day(p.last)}`}</small>`}${p.next && html`<small>${tr`Записан на ${day(p.next)}`}</small>`}</td></tr>`)}</tbody></table>${!end && html`<button class="btn" data-more>Показать ещё</button>`}` : empty(input.value.trim() || names() ? tr('Никого не нашли') : has('booking') ? tr('Пациентов пока нет. Они появятся после первой записи') : tr('Пациентов пока нет')));
  }
  function add() {
    dialog(tr('Новый пациент'), html`${patientFields()}${many && html`<label>Филиал<select name="branchId" required><option value="">${tr('Выберите филиал')}</option>${branches.map((b) => html`<option value="${b.id}" ${b.id === place() ? 'selected' : ''}>${b.name}</option>`)}</select></label>`}<p class="muted small">Аккаунт HealKap пациенту не создаётся.</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Добавить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; await post('/app/clinic/patients', { ...patientBody(f), ...(many ? { branchId: f.elements.branchId.value } : {}) }); close(); toast(tr('Пациент добавлен')); await load(); }) });
  }
  async function open(id) {
    const p = await get('/app/clinic/patients/' + id);
    dialog(tr`Пациент № ${p.number}`, html`${patientFields(p)}${many && p.branches.length > 0 && html`<p class="muted small">${tr`Филиал: ${p.branches.map(word).join(', ')}`}</p>`}<label>Заметка администратора<textarea name="note" rows="2" maxlength="2000">${p.note}</textarea></label>
      <div class="actions">${can('appts.manage') && html`<button type="button" class="btn" data-k="book">${LAB ? tr('Записать на анализы') : tr('Записать к врачу')}</button>${!LAB && html`<button type="button" class="btn" data-k="wait">В лист ожидания</button>`}`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>
      ${p.greet.length > 0 && html`<div class="actions wrap">${p.greet.map((k) => html`<button type="button" class="btn" data-k="greet" data-id="${k}">${tr`Поздравить: ${OCCASION[k]}`}</button>`)}</div>`}
      ${p.greetings.length > 0 && html`<h3>Поздравления</h3><ul class="rows">${p.greetings.map((g) => html`<li><div><b>${OCCASION[g.occasion] || g.occasion}</b><small>${when(g.at)}</small></div></li>`)}</ul>`}
      ${has('booking') && html`<h3>Записи</h3>${p.appts.length ? html`<ul class="rows">${p.appts.map((a) => { const t = local(a.at, a.tz); return html`<li><button type="button" data-k="appt" data-id="${a.id}" data-day="${a.day}"><div><b>${dayShort(t.day)}, ${hm(t.min)}</b><small>${[!LAB && a.doctor, serviceText(a.service)].filter(Boolean).join(', ')}</small></div>${statusTag(a.status)}</button></li>`; })}</ul>` : empty(tr('Записей нет'))}`}
      ${can('owner') && html`<div class="actions erase"><button type="button" class="btn" data-k="remove">Стереть по просьбе пациента</button></div>`}`, {
      onClick: (b, close, d) => {
        const k = b.dataset.k;
        if (k === 'book') { close(); return go('board', { patient: p }); }
        if (k === 'wait') { close(); return go('waits', { patient: p }); }
        if (k === 'greet') { close(); return confirmDialog(OCCASION[b.dataset.id], tr`Поздравление получит ${p.name}. Отменить отправку нельзя.`, tr('Отправить'), async () => { await post('/app/clinic/greetings', { occasion: b.dataset.id, patientId: id }); toast(tr('Поздравление отправлено')); }, { danger: false }); }
        if (k === 'remove') { close(); return remove(p); }
        if (k === 'appt') { close(); return go('board', { day: b.dataset.day, appt: b.dataset.id }); }
        run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; // Только изменённое: иначе данные из аккаунта, доступ к которым пациент отозвал при открытой карточке, записались бы в учёт медцентра.
          const body = Object.fromEntries(Object.entries({ ...patientBody(f, true), note: f.elements.note.value.trim() }).filter(([k, v]) => v !== (p[k] || '')));
          if (Object.keys(body).length) await api('PATCH', '/app/clinic/patients/' + id, body); close(); toast(tr('Сохранено')); await load(); });
      } });
  }
  /** По просьбе пациента: без приёмов карточка стирается, с приёмами закрывается. */
  function remove(p) {
    const seen = p.appts.some((a) => a.status === 'done');
    confirmDialog(seen ? tr('Закрыть карточку?') : tr('Стереть карточку?'), seen ? tr`${p.name}: приёмы уже были, поэтому карточка закроется. Она исчезнет из списков и поздравлений, а стереть её можно, когда закончится срок хранения по закону.`
      : tr`${p.name}: приёмов не было, карточка сотрётся вместе с отменёнными записями. Вернуть её нельзя.`, seen ? tr('Закрыть карточку') : tr('Стереть'), async () => { const r = await post(`/app/clinic/patients/${p.id}/remove`); toast(r.closed ? tr('Карточка закрыта') : tr('Карточка стёрта')); await load(); });
  }
  /** Закрытые карточки, отдельной страницей: стереть, когда закончился срок хранения. */
  async function closed() {
    const rows = await get('/app/clinic/patients/closed'); if (!alive()) return;
    const back = () => go('patients');
    const page = html`<header class="head"><div class="doc-head"><button class="round" data-back aria-label="Назад к пациентам">${icon('left')}</button><div><h2>Закрытые карточки</h2><p class="muted small">Закрыты по просьбе пациентов. Сами не стираются</p></div></div></header>
      <section class="card">${rows.length ? html`<ul class="rows">${rows.map((p) => html`<li><div><b>${p.name}</b><small>${[`№ ${p.number}`, tr`Закрыта ${day(p.closedAt)}`, p.last && tr`Последний приём ${numeric(local(p.last, tz).day)}`].filter(Boolean).join(' · ')}</small></div><button class="btn small" data-erase="${p.id}">Стереть</button></li>`)}</ul>` : empty(tr('Закрытых карточек нет'))}</section>`;
    stop(); draw(el, page);
    el.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if ('back' in b.dataset) return back();
      const p = rows.find((x) => x.id === b.dataset.erase); if (!p) return;
      dialog(tr('Стереть навсегда?'), html`<p class="muted">${tr`${p.name}: карточка сотрётся вместе с записями и приёмами. Вернуть их нельзя.`}</p><form><label class="check"><input type="checkbox" name="over" required><span>Срок хранения по закону закончился</span></label></form>
        <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn danger" data-k="ok">Стереть</button></div>`, {
        onClick: (x, close, d) => run(x, async () => { if (!$('form', d).reportValidity()) return; await post(`/app/clinic/patients/${p.id}/erase`, { termOver: true }); close(); toast(tr('Карточка стёрта')); await closed(); }) });
    };
  }
  // ---- Фильтры: действуют сразу и все вместе. Выбор нигде не сохраняется. ----
  const panel = $('#filters', el), toggle = $('[data-filters]', el);
  const showCount = () => { toggle.classList.toggle('on', names() > 0); $('span', toggle).textContent = names() ? tr`Фильтры: ${names()}` : tr('Фильтры'); };
  async function openFilters() {
    const on = panel.hidden;
    if (on && !panel.childElementCount) { const [cities, doctors] = await Promise.all([get('/app/clinic/patients/cities'), has('doctors') ? get('/app/clinic/doctors') : []]); draw(panel, filterForm(cities, doctors, branches)); }
    panel.hidden = !on; toggle.setAttribute('aria-expanded', on);
  }
  const apply = () => { filters = Object.fromEntries([...new FormData(panel)].filter(([, v]) => v !== '').map(([k, v]) => [k, k.startsWith('age') ? +v : v])); showCount(); return run(null, () => load()); };
  panel.onsubmit = (e) => e.preventDefault();
  panel.oninput = (e) => { clearTimeout(wait); if (!panel.checkValidity()) return; wait = setTimeout(apply, e.target.type === 'number' ? 400 : 0); };
  input.oninput = () => { clearTimeout(wait); wait = setTimeout(() => run(null, () => load()), 250); };
  el.onclick = (e) => {
    const b = e.target.closest('button,tr[data-id]'); if (!b) return;
    if ('closed' in b.dataset) return run(b, closed);
    if ('filters' in b.dataset) return run(b, openFilters);
    if ('reset' in b.dataset) { $$('select,input', panel).forEach((i) => { i.value = ''; }); return apply(); }
    if ('new' in b.dataset) add(); else if ('more' in b.dataset) run(b, () => load(true)); else if (b.dataset.id) run(null, () => open(b.dataset.id));
  };
  await load();
  if (arg) run(null, () => open(arg));
  // Если список долистали или что-то ищут, не сбрасываем его под рукой.
  stop = watch(alive, () => (list.length <= PAGE ? load() : null));
  return () => { stop(); clearTimeout(wait); };
}
