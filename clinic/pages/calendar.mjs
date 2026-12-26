// Записи: неделя сеткой. Строки это время, столбцы дни.
import { $, addDays, confirmDialog, dayLong, dayShort, dialog, draw, empty, get, html, icon, loading, monday, plural, post, putJson, run, setTz, timeField, timeOf, toast, weekday } from '../core.mjs';
import { warnOutside } from '../doctor-hours.mjs';
import { serviceText, tr } from '../i18n.mjs';

const ST = { free: tr('Свободно'), closed: tr('Закрыто'), past: '', busy: tr('Занято'), full: tr('Лимит дня'), later: tr('Ещё не открыто') };

export default async function (el, { me, arg, can, alive, go }) {
  draw(el, loading);
  const s = await get('/app/schedule'); setTz(s.tz);
  let from = monday(arg || s.today), data = null, turn = 0;

  async function load() {
    const my = ++turn, d = await get(`/app/schedule/calendar?from=${from}&days=7`);
    if (!alive() || my !== turn) return;
    data = d; render();
  }
  function cell(d, t) {
    const x = d.slots.find((y) => y.t === t);
    if (!x) return html`<td></td>`;
    if (x.status === 'booked') return html`<td><button class="slot booked" data-at="${x.at}"><b>${x.appt.patient}</b><small>${serviceText(x.appt.service) || tr('Приём')}</small></button></td>`;
    const open = can('schedule.edit') && (x.status === 'free' || x.status === 'closed');
    return html`<td><button class="slot ${x.status}" data-at="${x.at}" ${open ? '' : 'disabled'} aria-label="${t}, ${ST[x.status] || tr('Прошло')}">${ST[x.status]}</button></td>`;
  }
  function render() {
    const times = [...new Set(data.days.flatMap((d) => d.slots.map((x) => x.t)))].sort();
    const n = data.days.reduce((a, d) => a + d.slots.filter((x) => x.status === 'booked').length, 0);
    const scroll = $('.grid-wrap', el)?.scrollTop || 0;
    draw(el, html`<header class="head"><div><h1>Записи</h1><p class="muted">${dayShort(from)} по ${dayShort(addDays(from, 6))}. ${plural(n, tr('запись'), tr('записи'), tr('записей'))}</p></div>
      <div class="tools"><button class="round" data-nav="-7" aria-label="Прошлая неделя">${icon('left')}</button><button class="btn" data-nav="0">Сегодня</button><button class="round" data-nav="7" aria-label="Следующая неделя">${icon('right')}</button></div></header>
      ${me.member && html`<p class="muted">${tr('Общий график медцентра. Записи к врачам находятся в разделе «Расписание врачей».')}</p>`}
      ${data.booking === false && html`<p class="muted">${tr('Пациенты сейчас не могут записаться: запись на приём недоступна на вашем тарифе или отключена HealKap.')}</p>`}
      <div class="card grid-wrap">${times.length ? html`<table class="grid"><thead><tr><th></th>${data.days.map((d) => html`<th class="${d.day === s.today ? 'today' : ''}"><button data-day="${d.day}"><span>${weekday(d.day)}</span><b>${dayShort(d.day)}</b><small>${d.off ? tr('Выходной') : d.special ? tr('Особые часы') : ''}</small></button></th>`)}</tr></thead>
      <tbody>${times.map((t) => html`<tr><th>${t}</th>${data.days.map((d) => cell(d, t))}</tr>`)}</tbody></table>` : empty(tr('На этой неделе приёма нет. Часы работы задаются в разделе «График»'))}</div>
      <p class="muted small">${can('schedule.edit') ? tr('Нажмите на свободное окно, чтобы закрыть его для записи. Нажмите на день, чтобы напечатать список или сделать выходной.') : tr('Нажмите на день, чтобы напечатать список.')}</p>`);
    const w = $('.grid-wrap', el); if (w) w.scrollTop = scroll;
  }

  function openSlot(day, x) {
    if (x.status !== 'booked') {
      const close = x.status === 'free';
      return run(null, async () => { await post('/app/schedule/blocks', { at: x.at, on: close }); await load(); toast(close ? tr`Окно ${x.t} закрыто для записи` : tr`Окно ${x.t} снова открыто`); });
    }
    const past = +new Date(x.at) < Date.now();
    dialog(tr('Запись на приём'), html`<dl><dt>Пациент</dt><dd>${x.appt.patient}</dd><dt>Когда</dt><dd class="cap">${dayLong(day)}, ${x.t}</dd><dt>Длительность</dt><dd>${x.appt.minutes} мин</dd><dt>Услуга</dt><dd>${serviceText(x.appt.service) || tr('Приём')}</dd></dl>
      <div class="actions"><button type="button" class="btn" data-k="close">Закрыть</button>${!past && can('appts.manage') && html`<button type="button" class="btn danger" data-k="cancel">Отменить запись</button>`}</div>`,
    { onClick: () => confirmDialog(tr('Отменить запись?'), tr`${x.appt.patient}, ${dayShort(day)}, ${x.t}. Пациент получит уведомление. Вернуть запись сможет только он сам.`, tr('Отменить запись'),
      async () => { await post(`/app/appointments/${x.appt.id}/cancel`); toast(tr('Запись отменена')); await load(); }) });
  }
  function openDay(d) {
    const list = d.slots.filter((x) => x.status === 'booked'), past = d.day < s.today || !can('schedule.edit');
    dialog(dayLong(d.day), html`<div id="print"><img class="print-only print-logo" src="/assets/icons/logo-dark.svg" alt="HealKap"><h2 class="print-only">${dayLong(d.day)}</h2>${list.length ? html`<table class="list"><thead><tr><th>Время</th><th>Пациент</th><th>Услуга</th></tr></thead><tbody>${list.map((x) => html`<tr><td>${x.t}</td><td>${x.appt.patient}</td><td>${serviceText(x.appt.service) || tr('Приём')}</td></tr>`)}</tbody></table>` : empty(d.off ? tr('Выходной') : tr('Записей нет'))}</div>
      ${!past && html`<fieldset class="hours"><legend>Часы в этот день</legend><label>С${timeField(d.special?.ranges?.[0]?.[0] || '09:00', tr('Начало'), 'a')}</label><label>До${timeField(d.special?.ranges?.at(-1)?.[1] || '18:00', tr('Конец'), 'b')}</label><button type="button" class="btn" data-k="hours">Задать часы</button></fieldset>`}
      <div class="actions">${list.length > 0 && html`<button type="button" class="btn" data-k="print">${icon('print')}Печать</button>`}${!past && d.special && html`<button type="button" class="btn" data-k="reset">Как обычно</button>`}${!past && !d.off && html`<button type="button" class="btn primary" data-k="off">Сделать выходным</button>`}</div>`,
    { onClick: (b, close, dlg) => {
      const k = b.dataset.k;
      if (k === 'print') return window.print();
      const save = (fn, text) => run(b, async () => { const r = await fn(); await load(); close(); toast(text); warnOutside(r, can('staff') && go); });
      if (k === 'reset') return save(() => post(`/app/schedule/days/${d.day}/reset`), tr('День снова по обычному графику'));
      if (k === 'hours') return save(() => putJson(`/app/schedule/days/${d.day}`, { off: false, ranges: [[timeOf($('[name=a]', dlg)), timeOf($('[name=b]', dlg))]] }), tr('Часы на этот день сохранены'));
      const off = () => putJson(`/app/schedule/days/${d.day}`, { off: true });
      if (!list.length) return save(off, tr('День стал выходным'));
      confirmDialog(tr('Сделать день выходным?'), tr`На этот день уже есть ${plural(list.length, tr('запись'), tr('записи'), tr('записей'))}. Они останутся, отменить их нужно отдельно. Новых записей не будет.`, tr('Сделать выходным'), async () => { const r = await off(); await load(); toast(tr('День стал выходным')); setTimeout(() => warnOutside(r, can('staff') && go)); }, { danger: false });
    } });
  }
  el.onclick = (e) => {
    const nav = e.target.closest('[data-nav]'), day = e.target.closest('[data-day]'), slot = e.target.closest('[data-at]');
    if (nav) { const n = +nav.dataset.nav; const old = from; from = n ? addDays(from, n) : monday(s.today); run(null, load).then((ok) => { if (!ok) from = old; }); }
    else if (day) openDay(data.days.find((d) => d.day === day.dataset.day));
    else if (slot) for (const d of data.days) { const x = d.slots.find((y) => y.at === slot.dataset.at); if (x) return openSlot(d.day, x); }
  };
  await load();
  const t = setInterval(() => { if (!$('#dlg').open && !document.hidden) load().catch(() => {}); }, 30000);
  return () => clearInterval(t);
}
