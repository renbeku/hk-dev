// «Запись» для общего входа медцентра: неделя сеткой, строки это время, столбцы дни. У сотрудника вместо неё board.mjs.
import { $, addDays, dayShort, draw, empty, get, html, icon, loading, monday, plural, post, run, setTz, toast, weekday } from '../core.mjs';
import { openDay, openOwn } from '../day-hours.mjs';
import { serviceText, tr } from '../i18n.mjs';

const ST = { free: tr('Свободно'), closed: tr('Закрыто'), past: '', busy: tr('Занято'), full: tr('Лимит дня'), later: tr('Ещё не открыто') };

export default async function (el, { arg, can, alive }) {
  draw(el, loading);
  const s = await get('/app/schedule'); setTz(s.tz);
  let from = monday(arg?.day || s.today), data = null, turn = 0;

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
    draw(el, html`<header class="head"><div><h1>Запись</h1><p class="muted">${dayShort(from)} по ${dayShort(addDays(from, 6))}. ${plural(n, tr('запись'), tr('записи'), tr('записей'))}</p></div>
      <div class="tools"><button class="round" data-nav="-7" aria-label="Прошлая неделя">${icon('left')}</button><button class="btn" data-nav="0">Сегодня</button><button class="round" data-nav="7" aria-label="Следующая неделя">${icon('right')}</button></div></header>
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
    openOwn(day, x, { manage: can('appts.manage'), load });
  }
  const showDay = (d) => openDay(d, d.slots.filter((x) => x.status === 'booked').map((x) => ({ t: x.t, patient: x.appt.patient, service: x.appt.service })), { edit: d.day >= s.today && can('schedule.edit'), go: null, load });
  el.onclick = (e) => {
    const nav = e.target.closest('[data-nav]'), day = e.target.closest('[data-day]'), slot = e.target.closest('[data-at]');
    if (nav) { const n = +nav.dataset.nav; const old = from; from = n ? addDays(from, n) : monday(s.today); run(null, load).then((ok) => { if (!ok) from = old; }); }
    else if (day) showDay(data.days.find((d) => d.day === day.dataset.day));
    else if (slot) for (const d of data.days) { const x = d.slots.find((y) => y.at === slot.dataset.at); if (x) return openSlot(d.day, x); }
  };
  await load();
  const t = setInterval(() => { if (!$('#dlg').open && !document.hidden) load().catch(() => {}); }, 30000);
  return () => clearInterval(t);
}
