// Пациенты этого медцентра. Посещений в других местах здесь нет и быть не может: сервер отдаёт только свои записи.
import { $, api, dayShort, dialog, draw, empty, get, html, inPlace, loading, post, run, toast } from '../core.mjs';
import { patientBody, patientFields, statusTag, watch } from '../appts.mjs';
import { hm, local } from '../day.mjs';
import { deptLine } from '../perms.mjs';
import { serviceText, tr } from '../i18n.mjs';

const PAGE = 50;
export default async function (el, { me, can, go, arg, alive }) {
  draw(el, html`<header class="head"><div><h1>Пациенты</h1><p class="muted">Только этот медцентр. Телефоны и заметки на сервере зашифрованы</p>${deptLine(me)}</div><div class="tools"><button class="btn primary" data-new>Добавить пациента</button></div></header>
    <input class="search" type="search" maxlength="80" placeholder="ФИО, телефон, номер или имя в HealKap" aria-label="Поиск пациента"><section class="card table-wrap" id="base">${loading}</section>`);
  const input = $('.search', el), box = $('#base', el), tz = (await get('/app/schedule')).tz;
  let list = [], end = false, turn = 0, wait = 0;
  const day = (d) => (d ? dayShort(local(d, tz).day) : '');
  async function load(more) {
    const my = ++turn, q = new URLSearchParams({ q: input.value.trim(), ...(more ? { before: list.at(-1).number } : {}) }), r = await get(inPlace('/app/clinic/patients?' + q));
    if (!alive() || my !== turn) return;
    list = more ? [...list, ...r] : r; end = r.length < PAGE;
    draw(box, list.length ? html`<table class="list people"><thead><tr><th>№</th><th>ФИО</th><th>Телефон</th><th>Был</th><th>Записан</th><th>Посещений</th></tr></thead><tbody>${list.map((p) => html`<tr data-id="${p.id}"><td>${p.number}</td><td><button class="link" data-id="${p.id}">${p.name}</button>${p.nick && html`<small class="muted">@${p.nick}</small>`}</td><td>${p.phone}</td><td data-t="${tr('Был')}">${day(p.last)}</td><td data-t="${tr('Записан')}">${day(p.next)}</td><td data-t="${tr('Посещений')}">${p.visits}</td></tr>`)}</tbody></table>${!end && html`<button class="btn" data-more>Показать ещё</button>`}` : empty(input.value.trim() ? tr('Никого не нашли') : tr('Пациентов пока нет. Они появятся после первой записи')));
  }
  function add() {
    dialog(tr('Новый пациент'), html`${patientFields()}<p class="muted small">Аккаунт HealKap пациенту не создаётся.</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Добавить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; await post('/app/clinic/patients', patientBody(f)); close(); toast(tr('Пациент добавлен')); await load(); }) });
  }
  async function open(id) {
    const p = await get('/app/clinic/patients/' + id);
    dialog(tr`Пациент № ${p.number}`, html`${patientFields(p)}<label>Заметка администратора<textarea name="note" rows="2" maxlength="2000">${p.note}</textarea></label>
      <div class="actions">${can('appts.manage') && html`<button type="button" class="btn" data-k="book">Записать к врачу</button><button type="button" class="btn" data-k="wait">В лист ожидания</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>
      <h3>Записи</h3>${p.appts.length ? html`<ul class="rows">${p.appts.map((a) => { const t = local(a.at, a.tz); return html`<li><button type="button" data-k="appt" data-id="${a.id}" data-day="${a.day}"><div><b>${dayShort(t.day)}, ${hm(t.min)}</b><small>${[a.doctor, serviceText(a.service)].filter(Boolean).join(', ')}</small></div>${statusTag(a.status)}</button></li>`; })}</ul>` : empty(tr('Записей нет'))}`, {
      onClick: (b, close, d) => {
        const k = b.dataset.k;
        if (k === 'book') { close(); return go('board', { patient: p }); }
        if (k === 'wait') { close(); return go('waits', { patient: p }); }
        if (k === 'appt') { close(); return go('board', { day: b.dataset.day, appt: b.dataset.id }); }
        run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; await api('PATCH', '/app/clinic/patients/' + id, { ...patientBody(f, true), note: f.elements.note.value.trim() }); close(); toast(tr('Сохранено')); await load(); });
      } });
  }
  input.oninput = () => { clearTimeout(wait); wait = setTimeout(() => run(null, () => load()), 250); };
  el.onclick = (e) => {
    const b = e.target.closest('button,tr[data-id]'); if (!b) return;
    if ('new' in b.dataset) add(); else if ('more' in b.dataset) run(b, () => load(true)); else if (b.dataset.id) run(null, () => open(b.dataset.id));
  };
  await load();
  if (arg) run(null, () => open(arg));
  // Если список долистали или что-то ищут, не сбрасываем его под рукой.
  const stop = watch(alive, () => (list.length <= PAGE ? load() : null));
  return () => { stop(); clearTimeout(wait); };
}
