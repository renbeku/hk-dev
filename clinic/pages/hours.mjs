// Обычный график: длительность приёма, часы по дням недели, перерывы, правила записи.
import { $, $$, draw, get, html, icon, loading, putJson, run, timeField, timeOf, toast } from '../core.mjs';
import { warnOutside } from '../doctor-hours.mjs';
import { tr } from '../i18n.mjs';

const WD = [[1, tr('Понедельник')], [2, tr('Вторник')], [3, tr('Среда')], [4, tr('Четверг')], [5, tr('Пятница')], [6, tr('Суббота')], [0, tr('Воскресенье')]];
const SLOTS = [5, 10, 15, 20, 30, 40, 45, 60, 90, 120];
const range = (r) => html`<span class="range">${timeField(r[0], tr('Начало'))}<i>до</i>${timeField(r[1], tr('Конец'))}<button type="button" class="round" data-del aria-label="Убрать промежуток">${icon('x')}</button></span>`;
const read = (box) => $$('.range', box).map((r) => $$('input', r).map(timeOf));

export default async function (el, { alive, go, can }) {
  draw(el, loading);
  const { rules } = await get('/app/schedule');
  if (!alive()) return;
  const num = (name, label, v, min, max) => html`<label>${label}<input type="number" name="${name}" value="${v}" min="${min}" max="${max}" required></label>`;
  draw(el, html`<header class="head"><div><h1>График</h1><p class="muted">Часы работы медцентра. Врачи принимают только в эти часы, график каждого врача в разделе «Врачи». Отдельный день меняется в разделе «Записи»</p></div><button class="btn primary" form="hours">Сохранить</button></header>
    <form id="hours" class="cols"><section class="card"><h2>Часы работы</h2>${WD.map(([d, t]) => html`<div class="wd"><b>${t}</b><div data-wd="${d}">${(rules.week[d] || []).map(range)}</div><button type="button" class="btn small" data-add="${d}">Добавить часы</button></div>`)}
      <div class="wd"><b>Перерывы</b><div data-wd="breaks">${rules.breaks.map(range)}</div><button type="button" class="btn small" data-add="breaks">Добавить перерыв</button></div></section>
    <section class="card form"><h2>Правила записи</h2><label>Длительность приёма<select name="slot">${SLOTS.map((n) => html`<option value="${n}" ${n === rules.slot ? 'selected' : ''}>${n} минут</option>`)}</select></label>
      ${num('horizon', tr('На сколько дней вперёд открыта запись'), rules.horizon, 1, 180)}${num('notice', tr('За сколько часов до приёма закрывается запись'), rules.notice, 0, 72)}${num('maxPerDay', tr('Предел записей в день (0: без предела)'), rules.maxPerDay || 0, 0, 100)}</section></form>`);
  const form = $('form', el);
  el.onclick = (e) => {
    const add = e.target.closest('[data-add]'), del = e.target.closest('[data-del]');
    if (del) del.closest('.range').remove();
    if (add) {
      const box = $(`[data-wd="${add.dataset.add}"]`, el), t = document.createElement('template');
      draw(t, range(add.dataset.add === 'breaks' ? ['13:00', '14:00'] : read(box).length ? ['18:00', '20:00'] : ['09:00', '18:00']));
      box.append(t.content);
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    run($('.head .primary', el), async () => {
      const r = await putJson('/app/schedule/rules', { rules: { slot: +v.slot, horizon: +v.horizon, notice: +v.notice, maxPerDay: +v.maxPerDay, breaks: read($('[data-wd=breaks]', el)), week: Object.fromEntries(WD.map(([d]) => [d, read($(`[data-wd="${d}"]`, el))])) } });
      toast(tr('График сохранён')); warnOutside(r, can('staff') && go);
    });
  };
}
