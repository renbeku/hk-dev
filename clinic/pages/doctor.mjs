// Страница врача: обычные часы по дням недели с кабинетом, правила записи и календарь, где меняется отдельный день.
// Часы врача всегда внутри графика медцентра. Границы и занятость проверяет сервер (routes/clinic-doctor-hours.js).
import { $, $$, addDays, avatar, confirmDialog, dayLong, dayShort, dialog, draw, errText, get, getBranches, html, icon, loading, monday, place as here, plural, post, putJson, run, tag, timeField, timeOf, toast, weekday } from '../core.mjs';
import { roomSelect } from '../doctor-hours.mjs';
import { tr, word } from '../i18n.mjs';

const WD = [[1, tr('Понедельник')], [2, tr('Вторник')], [3, tr('Среда')], [4, tr('Четверг')], [5, tr('Пятница')], [6, tr('Суббота')], [0, tr('Воскресенье')]];
const WEEKS = 5;
const AWAY = { off: tr('Выходной'), vacation: tr('Отпуск'), sick: tr('Больничный') };
const hours = (a, b) => tr`${a} до ${b}`;
const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3);

export default async function (el, { arg, can, go, alive }) {
  draw(el, loading);
  const id = arg.doctor, edit = can('schedule.edit'), url = '/app/clinic/doctors/' + id, branches = await getBranches();
  let br = branches.find((b) => b.id === (arg.branch || here())) || branches[0], d = null, from = null, day = arg.day || null, turn = 0;
  const load = async () => {
    const my = ++turn, x = await get(`${url}/hours?branch=${br.id}${from ? '&from=' + from : ''}&days=${WEEKS * 7}`);
    if (!alive() || my !== turn) return false;
    // Первая загрузка узнаёт сегодняшний день филиала, дальше календарь всегда начинается с понедельника.
    if (!from) { from = monday(x.today); day = day || x.today; if (from !== x.today) return load(); }
    d = x; return true;
  };
  const room = (r) => (r ? br.rooms.find((x) => x.id === r)?.name || tr('Кабинет убран') : '');
  const line = (r) => [hours(r.from, r.to), room(r.roomId)].filter(Boolean).join(', ');
  const range = (r) => html`<span class="range">${timeField(r.from, tr('Начало'))}<i>до</i>${timeField(r.to, tr('Конец'))}${br.rooms.length > 0 && roomSelect(br, r.roomId)}<button type="button" class="round" data-del aria-label="Убрать промежуток">${icon('x')}</button></span>`;
  const read = (box) => $$('.range', box).map((r) => { const [a, b] = $$('input', r).map(timeOf); return { from: a, to: b, roomId: $('select', r)?.value || null }; });
  const clinicLine = (list) => (list.length ? tr`Медцентр: ${list.map((r) => hours(...r)).join(', ')}` : tr('Медцентр закрыт'));
  /** Следующий промежуток: сначала все часы медцентра, потом то, что осталось после уже поставленных. */
  function next(box, open) {
    const was = read(box), last = was.at(-1), end = open.at(-1)?.[1] || '18:00', only = br.rooms.length === 1 ? br.rooms[0].id : null;
    const start = last ? (minutes(last.to) < minutes(end) ? last.to : last.from) : open[0]?.[0] || '09:00';
    return { from: start, to: end, roomId: last?.roomId || $('#week select', el)?.value || only };
  }
  const append = (box, r) => { const t = document.createElement('template'); draw(t, range(r)); box.append(t.content); };

  function render() {
    const p = d.doctor, r = d.rules, num = (name, label, v, min, max) => html`<label>${label}<input type="number" name="${name}" value="${v}" min="${min}" max="${max}" required></label>`;
    const week = html`<section class="card"><div class="split"><h2>Обычные часы</h2>${edit && html`<button type="button" class="btn small" data-same>Как у медцентра</button>`}</div>
        ${!d.set && html`<p class="muted small">${edit ? tr('Часы ещё не заданы, поэтому пациенты не могут записаться. Поставьте их и нажмите «Сохранить».') : tr('Часы ещё не заданы, поэтому пациенты не могут записаться.')}</p>`}
        ${WD.map(([k, t]) => { const open = d.clinic.week[k], list = d.week[k]; return html`<div class="wd"><div><b>${t}</b><small>${clinicLine(open)}</small></div><div data-wd="${k}">${edit ? list.map(range) : list.length ? list.map((x) => html`<p>${line(x)}</p>`) : html`<p class="muted">Нет приёма</p>`}</div>${edit && html`<button type="button" class="btn small" data-add="${k}" ${open.length ? '' : 'disabled'}>Добавить часы</button>`}</div>`; })}
        ${d.clinic.breaks.length > 0 && html`<p class="muted small">${tr`Перерыв медцентра ${d.clinic.breaks.map((x) => hours(...x)).join(', ')} вычитается сам.`}</p>`}
        ${edit && !br.rooms.length && html`<p class="muted small">В филиале нет кабинетов. Добавьте их в разделе «Филиалы», и программа не даст двум врачам занять один кабинет.</p>`}</section>`;
    const rules = html`<section class="card form"><h2>Правила записи</h2>${edit ? html`<p class="muted small">Пациент записывается на консультацию, это всегда 30 минут. Длительность можно изменить в самой записи.</p>
        ${num('horizon', tr('На сколько дней вперёд открыта запись'), r.horizon, 1, 90)}${num('notice', tr('За сколько часов до приёма закрывается запись'), r.notice, 0, 72)}${num('maxPerDay', tr('Предел записей в день (0: без предела)'), r.maxPerDay, 0, 100)}`
      : html`<dl><dt>Консультация</dt><dd>${tr`${r.slot} мин`}</dd><dt>На сколько дней вперёд открыта запись</dt><dd>${r.horizon}</dd><dt>За сколько часов до приёма закрывается запись</dt><dd>${r.notice}</dd></dl>`}</section>`;
    draw(el, html`<header class="head"><div class="doc-head"><button class="round" data-back aria-label="Назад к врачам">${icon('left')}</button>${avatar(p.name, p.avatar)}<div><h2>${p.name}</h2><p class="muted small">${[word(p.specialty), p.nick && '@' + p.nick].filter(Boolean).join(', ')}</p></div></div>
      <div class="tools">${branches.length > 1 && !here() && html`<select name="branch" aria-label="Филиал">${branches.map((b) => html`<option value="${b.id}" ${b.id === br.id ? 'selected' : ''}>${b.name}</option>`)}</select>`}${edit && html`<button class="btn primary" form="week">Сохранить</button>`}</div></header>
      <div class="cols">${edit ? html`<form id="week">${week}${rules}</form>` : html`<div id="week">${week}${rules}</div>`}<div><section class="card" id="cal"></section><form class="card" id="day"></form></div></div>`);
    calendar(); dayCard();
  }
  function calendar() {
    const last = d.days.at(-1).day, cell = (x) => {
      const text = x.away ? AWAY[x.away] : x.ranges.length ? x.ranges.map((r) => hours(r.from, r.to)) : x.open.length ? tr('Нет приёма') : tr('Закрыто');
      const sign = x.missing ? tr('Занят кабинет или врач') : x.ranges.some((r) => r.outside) ? tr('Вне графика') : x.appts ? plural(x.appts, tr('запись'), tr('записи'), tr('записей')) : '';
      return html`<button type="button" class="${x.day === day ? 'on' : ''} ${x.ranges.length && !x.away ? 'work' : ''} ${x.missing || x.ranges.some((r) => r.outside) ? 'warn' : ''}" data-day="${x.day}" aria-pressed="${x.day === day}" ${x.day < d.today ? 'disabled' : ''}><b>${dayShort(x.day)}</b>${[text].flat().map((t) => html`<span>${t}</span>`)}${sign && html`<small>${sign}</small>`}</button>`;
    };
    draw($('#cal', el), html`<div class="split"><h2>${tr`${dayShort(from)} по ${dayShort(last)}`}</h2><div class="tools"><button type="button" class="round" data-nav="-1" aria-label="Раньше" ${from <= d.today ? 'disabled' : ''}>${icon('left')}</button><button type="button" class="round" data-nav="1" aria-label="Позже">${icon('right')}</button></div></div>
      <div class="month">${d.days.slice(0, 7).map((x) => html`<i>${weekday(x.day)}</i>`)}${d.days.map(cell)}</div>`);
  }
  function dayCard() {
    const x = d.days.find((y) => y.day === day), box = $('#day', el);
    box.hidden = !x || x.day < d.today; if (box.hidden) return;
    const note = [x.away && tr`${AWAY[x.away]}: записаться в этот день нельзя. Отсутствие отменяется на вкладке «Смены».`, x.missing && tr('По обычным часам врач принимает, но в этот день он или кабинет были заняты. Поставьте другое время или кабинет.'), x.ranges.some((r) => r.outside) && tr('Часть часов вне графика медцентра. Записаться на них можно, пока вы их не измените.'), x.other && tr('В этот день врач принимает и в другом филиале.')].filter(Boolean);
    draw(box, html`<div class="split"><h2 class="cap">${dayLong(day)}</h2>${x.own && tag(tr('Свои часы'), 'blue')}</div><p class="muted small">${clinicLine(x.open)}</p>${note.map((t) => html`<p class="note">${t}</p>`)}
      <div id="ranges">${edit ? x.ranges.map(range) : x.ranges.map((r) => html`<p>${line(r)}</p>`)}</div>${!x.ranges.length && html`<p class="muted" id="none">В этот день приёма нет</p>`}
      ${x.appts > 0 && html`<p class="muted small">${tr`Записано пациентов: ${x.appts}`} <button type="button" class="link" data-board>Открыть записи</button></p>`}
      ${edit && html`<div class="actions wrap"><button type="button" class="btn" data-add="day" ${x.open.length ? '' : 'disabled'}>Добавить часы</button>${x.own && d.set && html`<button type="button" class="btn" data-usual>Как обычно</button>`}${x.ranges.length > 0 && html`<button type="button" class="btn" data-none>Убрать приём</button>`}<button class="btn primary">Сохранить день</button></div>`}`);
  }
  const refresh = async () => { if (await load()) { calendar(); dayCard(); } };

  // ---- Обычные часы ----
  const why = (e) => {
    if (e.code !== 'outside_hours' || e.data.dow === undefined) return errText(e);
    const k = e.data.dow, open = d.clinic.week[k];
    return `${WD.find((x) => x[0] === k)[1]}. ${open.length ? tr`Медцентр работает ${open.map((r) => hours(...r)).join(', ')}. Часы врача должны быть внутри этого времени` : tr('В этот день медцентр закрыт')}`;
  };
  async function saveWeek(skip = false) {
    const f = $('#week', el), v = Object.fromEntries(new FormData(f));
    let r;
    try {
      r = await putJson(url + '/hours', { branchId: br.id, week: Object.fromEntries(WD.map(([k]) => [k, read($(`[data-wd="${k}"]`, f))])), rules: { horizon: +v.horizon, notice: +v.notice, maxPerDay: +v.maxPerDay }, ...(skip ? { skip } : {}) });
    } catch (e) {
      if (skip || !e.data.skippable) return toast(why(e));
      return confirmDialog(errText(e), tr`Дней, когда это мешает: ${e.data.count}. Сохранить часы без этих дней? Их можно поставить отдельно в календаре.`, tr('Сохранить без этих дней'), () => saveWeek(true), { danger: false });
    }
    toast(tr('График врача сохранён'));
    if (await load()) render();
    const list = (days) => days.slice(0, 12).map(dayShort).join(', ') + (days.length > 12 ? ` (${tr`ещё ${days.length - 12}`})` : '');
    if (r.kept.length || r.skipped.length) setTimeout(() => dialog(tr('График врача сохранён'), html`${r.kept.length > 0 && html`<p class="muted">${tr`Есть записи пациентов вне новых часов, эти дни остались прежними: ${list(r.kept)}. Перенесите записи, затем измените день в календаре.`}</p>`}
      ${r.skipped.length > 0 && html`<p class="muted">${tr`Приём не поставлен, занят врач или кабинет: ${list(r.skipped)}.`}</p>`}<div class="actions"><button type="button" class="btn primary" data-k="ok">Понятно</button></div>`, { onClick: (b, close) => close() }));
  }
  const saveDay = (b, ranges, text) => run(b, async () => {
    await putJson(`${url}/days/${day}`, { branchId: br.id, ranges });
    toast(text); await refresh();
  });
  el.onsubmit = (e) => {
    e.preventDefault();
    if (e.target.id === 'week') run($('.head .primary', el), () => saveWeek());
    if (e.target.id === 'day') { const list = read($('#ranges', el)); saveDay($('.primary', e.target), list, list.length ? tr('Часы на этот день сохранены') : tr('В этот день приёма нет')); }
  };
  el.onchange = (e) => {
    // Кабинет выбрали в одном дне: в остальные дни, где он ещё не выбран, ставим его же.
    if (e.target.name === 'room' && e.target.value) for (const x of e.target.form.querySelectorAll('[name=room]')) if (!x.value) x.value = e.target.value;
    if (e.target.name === 'branch') { br = branches.find((b) => b.id === e.target.value); from = day = null; run(null, async () => { if (await load()) render(); }); }
  };
  el.onclick = (e) => {
    const b = e.target.closest('button'), x = b?.dataset; if (!b) return;
    if ('back' in x) go('doctors');
    if ('del' in x) b.closest('.range').remove();
    if (x.add === 'day') { const box = $('#ranges', el); $('#none', el)?.remove(); append(box, next(box, d.days.find((y) => y.day === day).open)); }
    else if (x.add) { const box = $(`[data-wd="${x.add}"]`, el); append(box, next(box, d.clinic.week[x.add])); }
    if ('same' in x) for (const [k] of WD) { const box = $(`[data-wd="${k}"]`, el), on = next(box, []).roomId; draw(box, ''); for (const [a, c] of d.clinic.week[k]) append(box, { from: a, to: c, roomId: on }); }
    if (x.day) { day = x.day; calendar(); dayCard(); }
    if (x.nav) { from = addDays(from, x.nav * WEEKS * 7); day = x.nav < 0 && from <= d.today ? d.today : from; run(null, refresh); }
    if ('board' in x) go('board', { branch: br.id, day });
    if ('none' in x) saveDay(b, [], tr('В этот день приёма нет'));
    if ('usual' in x) run(b, async () => { await post(`${url}/days/${day}/reset`, { branchId: br.id }); toast(tr('День снова по обычным часам')); await refresh(); });
  };
  if (await load()) render();
}
