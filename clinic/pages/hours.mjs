// График: часы работы по дням недели, перерывы и особые дни. У каждого филиала свои.
// Общий вход филиалы не выбирает: он меняет график самого медцентра, то есть часы основного филиала.
import { $, $$, dayLong, dialog, draw, empty, get, getBranches, html, icon, loading, localDay, place as here, putJson, run, timeField, timeOf, toast } from '../core.mjs';
import { branchPicks, dayFields, dayIn, dayText, pickedBranches, saveDay } from '../day-hours.mjs';
import { warnOutside } from '../doctor-hours.mjs';
import { center, tr } from '../i18n.mjs';

const WD = [[1, tr('Понедельник')], [2, tr('Вторник')], [3, tr('Среда')], [4, tr('Четверг')], [5, tr('Пятница')], [6, tr('Суббота')], [0, tr('Воскресенье')]];
const range = (r) => html`<span class="range">${timeField(r[0], tr('Начало'))}<i>до</i>${timeField(r[1], tr('Конец'))}<button type="button" class="round" data-del aria-label="Убрать промежуток">${icon('x')}</button></span>`;
const read = (box) => $$('.range', box).map((r) => $$('input', r).map(timeOf));

export default async function (el, { alive, go, can, me }) {
  draw(el, loading);
  const staff = !!me.member, names = staff ? new Map((await getBranches()).map((b) => [b.id, b.name])) : null;
  let list = [], cur = null, rules = null;
  const load = async () => {
    const r = await get(staff ? '/app/clinic/branch-hours' : '/app/schedule'); if (!alive()) return false;
    if (staff) { list = r.map((b) => ({ ...b, name: names.get(b.id) || b.name })); cur = list.find((b) => b.id === (cur?.id || here())) || list[0]; } else { rules = r.rules; cur = r.rules; }
    return true;
  };
  const num = (name, label, v, min, max) => html`<label>${label}<input type="number" name="${name}" value="${v}" min="${min}" max="${max}" required></label>`;
  const days = () => html`<section class="card"><div class="split"><h2>Особые дни</h2><button type="button" class="btn small" data-day>Добавить день</button></div><p class="muted small">Праздники, выходные и дни с другими часами</p>
    ${cur.special.length ? html`<ul class="rows">${cur.special.map((d) => html`<li><button type="button" data-day="${d.day}"><div><b class="cap">${dayLong(d.day)}</b><small>${dayText({ off: d.off, ranges: d.ranges })}</small></div></button></li>`)}</ul>` : empty(tr('Особых дней нет'))}</section>`;
  function render() {
    draw(el, html`<header class="head"><div><h1>График</h1><p class="muted">${!center ? (list.length > 1 ? tr`${cur.name}. Эти часы видят на вашей странице` : tr('Эти часы видят на вашей странице')) : staff && list.length > 1 ? tr`${cur.name}. Врачи филиала принимают только в эти часы, график каждого врача в разделе «Врачи»` : tr('Врачи принимают только в эти часы, график каждого врача в разделе «Врачи»')}</p></div>
      <div class="tools">${!center && html`<button type="button" class="btn" data-round>Круглосуточно</button>`}${staff && list.length > 1 && !here() && html`<select name="branch" aria-label="Филиал">${list.map((b) => html`<option value="${b.id}" ${b.id === cur.id ? 'selected' : ''}>${b.name}</option>`)}</select>`}<button class="btn primary" form="hours">Сохранить</button></div></header>
    <form id="hours" class="cols"><section class="card"><h2>Часы работы</h2>${WD.map(([d, t]) => html`<div class="wd"><b>${t}</b><div data-wd="${d}">${(cur.week[d] || []).map(range)}</div><button type="button" class="btn small" data-add="${d}">Добавить часы</button></div>`)}
      <div class="wd"><b>Перерывы</b><div data-wd="breaks">${cur.breaks.map(range)}</div><button type="button" class="btn small" data-add="breaks">Добавить перерыв</button></div></section>
    ${staff ? days() : html`<section class="card form"><h2>Правила записи</h2>
      ${num('horizon', tr('На сколько дней вперёд открыта запись'), rules.horizon, 1, 180)}${num('notice', tr('За сколько часов до приёма закрывается запись'), rules.notice, 0, 72)}${num('maxPerDay', tr('Предел записей в день (0: без предела)'), rules.maxPerDay || 0, 0, 100)}
      <p class="muted small">Если филиалов несколько, это часы основного. Часы остальных меняют владелец и управляющий под своим входом.</p></section>`}</form>`);
  }
  /** Особый день: выходной, другие часы или снова как обычно. Можно сразу в нескольких филиалах. */
  function openSpecial(day) {
    const min = localDay(new Date(), cur.tz), was = day && cur.special.find((x) => x.day === day);
    dialog(day ? dayLong(day) : tr('Особый день'), html`${!day && html`<label>День<input type="date" name="day" min="${min}" required></label>`}
      ${dayFields(was)}
      <div id="where">${branchPicks(dayIn(list, day || min), [cur.id])}</div>
      <div class="actions">${was && html`<button type="button" class="btn" data-k="usual">Как обычно</button>`}<button type="button" class="btn primary" data-k="off">Сделать выходным</button></div>`, {
      onClick: (b, close, dlg) => {
        const f = $('form', dlg), k = b.dataset.k; if (!f.reportValidity()) return;
        const ids = pickedBranches(dlg, list), on = day || f.elements.day.value; if (!ids.length) return;
        run(b, async () => {
          const r = await saveDay(on, ids, k === 'off' ? { off: true } : k === 'usual' ? { usual: true } : { ranges: [[timeOf(f.elements.a), timeOf(f.elements.b)]] });
          // Несохранённую неделю не трогаем: меняются только особые дни.
          const edited = week(); close(); await load(); cur = { ...cur, ...edited }; render(); toast(k === 'off' ? tr('День стал выходным') : k === 'usual' ? tr('День снова по обычному графику') : tr('Часы на этот день сохранены')); warnOutside(r, go);
        });
      } });
    const dlg = $('#dlg'), date = $('[name=day]', dlg);
    if (date) date.onchange = () => { if (!date.value) return; const on = $$('[name=where]:checked', dlg).map((i) => i.value); draw($('#where', dlg), branchPicks(dayIn(list, date.value), on)); };
  }
  const week = () => ({ week: Object.fromEntries(WD.map(([d]) => [d, read($(`[data-wd="${d}"]`, el))])), breaks: read($('[data-wd=breaks]', el)) });

  if (!await load()) return;
  render();
  el.onchange = (e) => { if (e.target.name === 'branch') { cur = list.find((b) => b.id === e.target.value); render(); } };
  el.onclick = (e) => {
    const add = e.target.closest('[data-add]'), del = e.target.closest('[data-del]'), day = e.target.closest('[data-day]');
    if (day) return openSpecial(day.dataset.day);
    if (e.target.closest('[data-round]')) { cur = { ...cur, week: Object.fromEntries(WD.map(([d]) => [d, [['00:00', '24:00']]])), breaks: [] }; return render(); }   // сохраняет человек сам
    if (del) del.closest('.range').remove();
    if (add) {
      const box = $(`[data-wd="${add.dataset.add}"]`, el), t = document.createElement('template');
      draw(t, range(add.dataset.add === 'breaks' ? ['13:00', '14:00'] : read(box).length ? ['18:00', '20:00'] : ['09:00', '18:00']));
      box.append(t.content);
    }
  };
  el.onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData($('#hours', el))), next = week();
    run($('.head .primary', el), async () => {
      const r = await (staff ? putJson('/app/clinic/branch-hours/' + cur.id, next) : putJson('/app/schedule/rules', { rules: { slot: rules.slot, horizon: +v.horizon, notice: +v.notice, maxPerDay: +v.maxPerDay, ...next } }));
      if (staff) await load();
      // На странице часы написаны текстом: сами они не меняются.
      toast(center && can('profile.edit') ? tr('График сохранён. Часы работы на странице медцентра меняются отдельно, в разделе «Страница»') : tr('График сохранён')); warnOutside(r, staff && go);
    });
  };
}
