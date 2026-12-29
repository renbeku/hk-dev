// «Кабинеты»: день по кабинетам. Видно часы врачей, записи и закрытое время. Тот, кто ведёт записи, закрывает кабинет на время и открывает обратно.
// Кого можно показать сотруднику, решает сервер (routes/clinic-rooms.js).
import { $, $$, addDays, confirmDialog, dayLong, dayShort, dialog, draw, empty, errText, get, getBranches, html, icon, inPlace, loading, localDay, place as here, plural, post, run, timeField, timeOf, toast } from '../core.mjs';
import { ST, nameIn, watch } from '../appts.mjs';
import { hm, lanes, local, min, place } from '../day.mjs';
import { LAB, tr, word } from '../i18n.mjs';

const HOUR = 96;

export default async function (el, { can, go, arg, alive }) {
  draw(el, loading);
  const edit = can('appts.manage'), many = (await getBranches()).length > 1 && !here();
  if (!alive()) return;
  let day = arg?.day || localDay(), rooms = [], turn = 0, shown = '';
  const load = async () => {
    const my = ++turn, r = (await get(inPlace('/app/clinic/rooms?day=' + day))).rooms;
    if (!alive() || my !== turn) return;
    rooms = r.map((x) => ({ ...x, appts: x.appts.map(nameIn) })); render();
  };
  const today = () => rooms[0]?.today || localDay();
  const title = (r) => (many ? `${r.name}, ${word(r.branch)}` : r.name);

  function render() {
    const w = $('.day-wrap', el), pos = w && [w.scrollTop, w.scrollLeft], all = rooms.flatMap((r) => [...r.shifts, ...r.appts, ...r.blocks.filter((b) => b.from > 0 && b.to < 1440)]);
    const lo = Math.floor(Math.min(540, ...all.map((x) => x.from)) / 60), hi = Math.min(24, Math.ceil(Math.max(1080, ...all.map((x) => x.to)) / 60));
    const top = (m) => ((Math.min(Math.max(m, lo * 60), hi * 60) - lo * 60) / 60) * HOUR, size = (x) => `top:${top(x.from)}px;height:${Math.max(top(x.to) - top(x.from), 20)}px`;
    const n = rooms.reduce((k, r) => k + r.appts.length, 0), now = rooms.length && local(new Date(), rooms[0].tz), same = rooms.every((r) => r.tz === rooms[0].tz);
    const doctors = (r) => [...new Set(r.shifts.map((s) => s.doctor || tr('другой врач')))].join(', ') || (LAB ? '' : tr('Врачей нет'));
    draw(el, html`<header class="head"><div><h1>Кабинеты</h1><b class="cap">${dayLong(day)}</b><p class="muted small">${plural(rooms.length, tr('кабинет'), tr('кабинета'), tr('кабинетов'))}, ${plural(n, tr('запись'), tr('записи'), tr('записей'))}</p></div>
      <div class="tools"><button class="round" data-nav="-1" aria-label="Прошлый день">${icon('left')}</button><button class="btn" data-nav="0">Сегодня</button><button class="round" data-nav="1" aria-label="Следующий день">${icon('right')}</button></div></header>
      <div class="bar"><input type="date" name="date" value="${day}" aria-label="Выбрать день">${edit && rooms.length > 0 && html`<div class="tools"><button class="btn primary" data-new>Закрыть кабинет</button></div>`}</div>
      ${rooms.length ? html`<div class="card day-wrap"><div class="day board rooms-day" data-css="--h:${(hi - lo) * HOUR}px;--hour:${HOUR}px"><div class="hours-col"><div class="who"></div><div class="col">${Array.from({ length: hi - lo }, (_, i) => html`<span data-css="top:${i * HOUR}px">${hm((lo + i) * 60)}</span>`)}</div></div>
        ${rooms.map((r) => { const side = lanes(r.appts.map((a) => ({ id: a.id, a: a.from, b: a.to }))); return html`<div class="doc"><div class="who"><div><b title="${title(r)}">${title(r)}</b><small title="${doctors(r)}">${doctors(r)}</small></div></div><div class="col" data-room="${r.id}" data-lo="${lo}">
          ${r.shifts.map((s) => html`<i class="rota" data-css="${size(s)}" title="${[s.doctor, tr`${hm(s.from)} до ${hm(s.to)}`].filter(Boolean).join(', ')}"></i>`)}
          ${r.appts.map((a) => (a.id ? html`<button class="appt st-${a.status} ${a.to - a.from < 20 ? 'tiny' : ''}" data-css="${size(a)}${side.get(a.id) || ''}" data-appt="${a.id}" data-branch="${r.branchId}" title="${[hm(a.from), a.patient, !LAB && a.doctor, ST[a.status]].filter(Boolean).join(', ')}"><b>${hm(a.from)} ${LAB ? a.patient : a.doctor}</b><small>${LAB ? '' : a.patient + ', '}${ST[a.status]}</small></button>` : html`<div class="appt busy" data-css="${size(a)}">${tr('Занят')}</div>`))}
          ${r.blocks.map((b) => html`<button class="appt shut" data-css="${size(b)}" data-block="${b.id}" title="${tr('Закрыт')}: ${b.reason}"><b>${tr('Закрыт')}</b><small>${b.reason}</small></button>`)}</div></div>`; })}
        ${same && now.day === day && now.min >= lo * 60 && now.min <= hi * 60 && html`<i class="now-line" data-css="top:calc(var(--who) + ${top(now.min)}px)"></i>`}</div></div>
      <p class="muted small">${!LAB && tr('Синяя полоса: часы врача в этом кабинете.')} ${edit && tr('Нажмите на свободное время, чтобы закрыть кабинет. В закрытый кабинет не записать.')}</p>`
      : html`<section class="card">${empty(tr('Кабинетов пока нет. Их добавляют в разделе «Филиалы»'))}</section>`}`);
    place(el);
    // Обновление того же дня место не меняет. Сегодня открываем у текущего времени, другой день с первой записи или часов врача.
    const x = $('.day-wrap', el), mark = day, line = x && $('.now-line', x);
    if (!x) return;
    if (pos && mark === shown) [x.scrollTop, x.scrollLeft] = pos;
    else { const from = $$('.appt,.rota', x).map((e) => e.offsetTop); x.scrollTop = line ? Math.max(0, line.offsetTop - x.clientHeight / 3) : from.length ? Math.max(0, Math.min(...from) - 24) : 0; }
    shown = mark;
  }

  /** Окно «Закрыть кабинет». start: { room, from }. */
  function shut(start = {}) {
    const from = Math.min(start.from ?? 540, 1380), first = day < today() ? today() : day;
    const d = dialog(tr('Закрыть кабинет'), html`<label>Кабинет<select name="room">${rooms.map((r) => html`<option value="${r.id}" ${r.id === start.room ? 'selected' : ''}>${title(r)}</option>`)}</select></label>
      <div class="two"><label>Закрыть с<input type="date" name="day" value="${first}" min="${today()}" required></label><label><span>Время</span>${timeField(hm(from), tr('Время'), 'from')}</label></div>
      <div class="two"><label>Открыть<input type="date" name="till" value="${first}" min="${today()}" required></label><label><span>Время</span>${timeField(hm(from + 60), tr('Время'), 'to')}</label></div>
      <button type="button" class="btn small" data-k="all">Весь день</button>
      <label>Причина<input name="reason" maxlength="200" required placeholder="Например: занят, уборка, ремонт"></label><div id="left"></div>
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Закрыть кабинет</button></div>`, {
      onClick: (b, close) => {
        const f = $('form', d), e = f.elements;
        if (b.dataset.k === 'all') { e.from.value = '00:00'; e.to.value = '24:00'; return forget(); }
        run(b, async () => {
          if (!f.reportValidity()) return;
          try { await post(`/app/clinic/rooms/${e.room.value}/blocks`, { day: e.day.value, from: timeOf(e.from), till: e.till.value, to: timeOf(e.to), reason: e.reason.value.trim(), ...(b.dataset.k === 'keep' ? { keep: true } : {}) }); }
          catch (x) { if (x.code !== 'room_has_appts') throw x; return left(x.data); }
          close(); toast(tr('Кабинет закрыт')); await load();
        });
      }, onClose: () => { $('#dlg').onchange = null; } });
    /** На это время уже записаны: показываем, кого придётся перенести. */
    function left(x) {
      draw($('#left', d), html`<p class="note">${tr`В этом кабинете уже есть записи: ${x.count}. Кабинет можно закрыть, но записи останутся, выберите им другой кабинет.`}</p><ul class="rows">${x.appts.map((a) => html`<li><div><b>${dayShort(a.day)}, ${a.t}</b><small>${[a.patient, !LAB && a.doctor].filter(Boolean).join(', ') || tr('Запись к другому врачу')}</small></div></li>`)}</ul>`);
      const b = $('.actions .primary', d); b.dataset.k = 'keep'; b.textContent = tr('Закрыть, записи останутся');
    }
    function forget() { draw($('#left', d), ''); const b = $('.actions .primary', d); b.dataset.k = 'save'; b.textContent = tr('Закрыть кабинет'); }
    d.onchange = (e) => { if (e.target.name === 'day' && $('form', d).elements.till.value < e.target.value) $('form', d).elements.till.value = e.target.value; if (e.target.name !== 'reason') forget(); };
  }
  function openBlock(id) {
    const r = rooms.find((x) => x.blocks.some((b) => b.id === id)), b = r.blocks.find((x) => x.id === id), at = (iso, end) => { const l = local(iso, r.tz), night = end && !l.min; return `${dayShort(night ? addDays(l.day, -1) : l.day)}, ${hm(night ? 1440 : l.min)}`; };
    dialog(title(r), html`<dl><dt>Закрыт с</dt><dd>${at(b.at)}</dd><dt>До</dt><dd>${at(b.till, true)}</dd><dt>Причина</dt><dd>${b.reason}</dd><dt>Закрыл</dt><dd>${b.who}</dd></dl>${edit && html`<div class="actions"><button type="button" class="btn primary" data-k="open">Открыть кабинет</button></div>`}`, {
      onClick: () => confirmDialog(tr('Открыть кабинет?'), tr`${title(r)}: в него снова можно будет записывать.`, tr('Открыть'), async () => {
        try { await post(`/app/clinic/rooms/blocks/${id}/remove`); toast(tr('Кабинет открыт')); } catch (e) { if (e.code !== 'block_not_found') throw e; toast(errText(e)); } await load(); }, { danger: false }) });
  }

  el.onchange = (e) => { if (e.target.name === 'date' && e.target.value) { day = e.target.value; run(null, load); } };
  el.onclick = (e) => {
    const b = e.target.closest('button'), d = b?.dataset;
    if (!b) {
      const col = e.target.closest('.col[data-room]'); if (!col || !edit || day < today() || e.target.closest('.busy')) return;
      return shut({ room: col.dataset.room, from: Math.floor(((e.clientY - col.getBoundingClientRect().top) / HOUR) * 4) * 15 + col.dataset.lo * 60 });
    }
    if (d.nav) { day = +d.nav ? addDays(day, +d.nav) : today(); run(null, load); }
    if ('new' in d) shut();
    if (d.block) openBlock(d.block);
    if (d.appt) go('board', { branch: d.branch, day, appt: d.appt });
  };
  await load();
  return watch(alive, load);
}
