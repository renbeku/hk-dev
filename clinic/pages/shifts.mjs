// Смены врачей: кто, где и когда принимает. День со шкалой времени или неделя по врачам и кабинетам.
// Время показано в поясе выбранного филиала. Пересечения проверяет сервер, здесь только вид.
import { $, addDays, api, avatar, confirmDialog, dayLong, dayShort, dialog, draw, empty, get, getBranches, html, icon, loading, monday, place as here, plural, post, run, timeField, timeOf, toast, weekday, tzText } from '../core.mjs';
import { hm, local, min, place as styled } from '../day.mjs';
import { watch } from '../appts.mjs';
import { roomSelect } from '../doctor-hours.mjs';
import { deptLine } from '../perms.mjs';
import { tr, word } from '../i18n.mjs';

const KIND = { off: tr('Выходной'), vacation: tr('Отпуск'), sick: tr('Больничный') };
const WD = [[1, tr('Пн')], [2, tr('Вт')], [3, tr('Ср')], [4, tr('Чт')], [5, tr('Пт')], [6, tr('Сб')], [0, tr('Вс')]];
const HOUR = 52, MEMO = 'hk_clinic_shifts';   // высота часа в точках; выбранный вид помнит этот компьютер
const hours = (a, b) => tr`${a} до ${b}`;
const memo = () => { try { return JSON.parse(localStorage.getItem(MEMO)) || {}; } catch { return {}; } };

export default async function (el, { me, can, go, alive }) {
  draw(el, loading);
  const edit = can('schedule.edit'), keep = memo();
  let branches = await getBranches(), data = null, turn = 0;
  if (!alive()) return;
  let view = keep.view === 'week' ? 'week' : 'day', by = keep.by === 'rooms' ? 'rooms' : 'doctors';
  let br = branches.find((b) => b.id === (here() || keep.branch)) || branches[0];
  const today = () => local(new Date(), br.tz).day;
  let day = today();
  const save = () => localStorage.setItem(MEMO, JSON.stringify({ view, by, branch: br.id }));
  const first = () => (view === 'day' ? day : monday(day)), span = () => (view === 'day' ? 1 : 7);

  async function load() {
    // Сутки запаса с обеих сторон: в филиале другого пояса смена может попасть на соседний день.
    const my = ++turn, d = await get(`/app/clinic/shifts?from=${addDays(first(), -1)}&days=${span() + 2}`); d.doctors = d.doctors.filter((x) => x.off !== 'left');
    if (!alive() || my !== turn) return;
    data = d;
    for (const s of data.shifts) {
      s.own = s.branchId === br.id;
      if (s.own) { s.a = min(s.from); s.b = min(s.to); } else { const l = local(s.at, br.tz); s.day = l.day; s.a = l.min; s.b = l.min + (new Date(s.till) - new Date(s.at)) / 60000; }
    }
    render();
  }
  const roomName = (id) => (id ? br.rooms.find((r) => r.id === id)?.name || tr('Кабинет убран') : '');
  const place = (s) => (s.own ? roomName(s.roomId) : branches.find((b) => b.id === s.branchId)?.name || tr('Другой филиал'));
  const worksHere = (id) => data.doctors.find((d) => d.id === id)?.here !== false;   // отсутствие отмечает тот, в чьём филиале врач работает
  const away = (id, d) => data.absences.find((a) => a.doctorId === id && a.from <= d && a.to >= d);
  const of = (id, d) => data.shifts.filter((s) => s.doctorId === id && s.day === d);

  // ---- День: столбец на врача, строки это часы ----
  function dayView() {
    const list = data.shifts.filter((s) => s.day === day);
    const lo = Math.floor(Math.min(480, ...list.map((s) => s.a)) / 60), hi = Math.min(24, Math.ceil(Math.max(1200, ...list.map((s) => s.b)) / 60));
    const top = (m) => ((Math.max(m, lo * 60) - lo * 60) / 60) * HOUR, now = local(new Date(), br.tz);
    const block = (s) => { const b = Math.min(s.b, hi * 60); return html`<button class="shift ${s.own ? '' : 'other'} ${s.outside ? 'out' : ''}" data-css="top:${top(s.a)}px;height:${Math.max(top(b) - top(s.a), 16)}px" ${s.own ? '' : 'disabled'} data-s="${s.own ? s.id : ''}"><b>${hours(hm(s.a), hm(s.b % 1440 || 1440))}</b><small>${place(s)}${s.outside && ', ' + tr('вне графика')}</small></button>`; };
    return html`<div class="card day-wrap"><div class="day" data-css="--h:${(hi - lo) * HOUR}px;--hour:${HOUR}px"><div class="hours-col"><div class="who"></div><div class="col">${Array.from({ length: hi - lo }, (_, i) => html`<span data-css="top:${i * HOUR}px">${hm((lo + i) * 60)}</span>`)}</div></div>
      ${data.doctors.map((d) => { const a = away(d.id, day); return html`<div class="doc"><div class="who">${avatar(d.name, d.avatar)}<div><b title="${d.name}">${d.name}</b><small>${a ? KIND[a.kind] : word(d.specialty)}</small></div></div><div class="col ${a ? 'away' : ''}" data-doc="${d.id}" data-lo="${lo}">${of(d.id, day).map(block)}</div></div>`; })}
      ${now.day === day && now.min >= lo * 60 && now.min <= hi * 60 && html`<i class="now-line" data-css="top:calc(var(--who) + ${top(now.min)}px)"></i>`}</div></div>`;
  }
  // ---- Неделя: строки врачи или кабинеты, столбцы дни ----
  function weekView() {
    const days = Array.from({ length: 7 }, (_, i) => addDays(first(), i)), t = today();
    const chip = (s, sub) => html`<button class="pill ${s.id && s.own ? '' : 'other'} ${away(s.doctorId, s.day) ? 'idle' : ''} ${s.outside ? 'out' : ''}" ${s.id && s.own ? '' : 'disabled'} data-s="${s.own ? s.id : ''}"><b>${hours(hm(s.a), hm(s.b % 1440 || 1440))}</b>${sub && html`<small>${sub}</small>`}${s.outside && html`<small>${tr('Вне графика')}</small>`}</button>`;
    const add = (d, doctor, room) => edit && d >= t && html`<button class="plus" data-new data-day="${d}" data-doctor="${doctor}" data-room="${room}" aria-label="Добавить смену, ${dayShort(d)}">+</button>`;
    const rows = by === 'doctors'
      ? data.doctors.map((d) => html`<tr><th><div class="who">${avatar(d.name, d.avatar)}<div><b>${d.name}</b><small>${word(d.specialty)}</small></div></div></th>${days.map((x) => { const a = away(d.id, x); return html`<td class="${x === t ? 'today' : ''}">${a && html`<button class="pill away" data-a="${a.id}" ${edit && worksHere(d.id) ? '' : 'disabled'}>${KIND[a.kind]}</button>`}${of(d.id, x).map((s) => chip(s, place(s)))}${add(x, d.id, '')}</td>`; })}</tr>`)
      : [...br.rooms, ...(!br.rooms.length || data.shifts.some((s) => s.own && !s.roomId) ? [{ id: null, name: tr('Без кабинета') }] : [])].map((r) => html`<tr><th><b>${r.name}</b></th>${days.map((x) => html`<td class="${x === t ? 'today' : ''}">${data.shifts.filter((s) => s.own && s.day === x && s.roomId === r.id).map((s) => chip(s, s.id ? [data.doctors.find((d) => d.id === s.doctorId)?.name, KIND[away(s.doctorId, x)?.kind]].filter(Boolean).join(', ') : tr('Занято')))}${add(x, '', r.id || '')}</td>`)}</tr>`);
    return html`<div class="card grid-wrap"><table class="grid week"><thead><tr><th>${by === 'doctors' ? tr('Врач') : tr('Кабинет')}</th>${days.map((d) => html`<th class="${d === t ? 'today' : ''}"><button data-day-open="${d}"><span>${weekday(d)}</span><b>${dayShort(d)}</b></button></th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  function render() {
    const w = $('.grid-wrap,.day-wrap', el), at = w && [w.scrollTop, w.scrollLeft], title = view === 'day' ? dayLong(day) : tr`${dayShort(first())} по ${dayShort(addDays(first(), 6))}`;
    const seg = (name, list, on) => html`<div class="chips">${list.map(([k, t]) => html`<button class="chip ${k === on ? 'on' : ''}" data-${name}="${k}" aria-pressed="${k === on}">${t}</button>`)}</div>`;
    draw(el, html`<header class="head"><div><h1>Смены врачей</h1><b class="cap">${title}</b><p class="muted small">${branches.length > 1 ? br.name + ', ' : ''}${tr`время ${tzText(br.tz)}`}</p>${deptLine(me)}</div>
      <div class="tools"><button class="round" data-nav="-1" aria-label="${view === 'day' ? tr('Прошлый день') : tr('Прошлая неделя')}">${icon('left')}</button><button class="btn" data-nav="0">Сегодня</button><button class="round" data-nav="1" aria-label="${view === 'day' ? tr('Следующий день') : tr('Следующая неделя')}">${icon('right')}</button></div></header>
      <div class="bar">${branches.length > 1 && !here() && html`<select name="branch" aria-label="Филиал">${branches.map((b) => html`<option value="${b.id}" ${b.id === br.id ? 'selected' : ''}>${b.name}</option>`)}</select>`}${seg('view', [['day', tr('День')], ['week', tr('Неделя')]], view)}${view === 'week' && seg('by', [['doctors', tr('Врачи')], ['rooms', tr('Кабинеты')]], by)}
        ${edit && data.doctors.length > 0 && html`<div class="tools">${view === 'week' && html`<button class="btn" data-copy>Повторить неделю</button>`}${data.doctors.some((d) => worksHere(d.id)) && html`<button class="btn" data-away>Отметить отсутствие</button>`}<button class="btn primary" data-new>Добавить смену</button></div>`}</div>
      ${data.doctors.length ? (view === 'day' ? dayView() : weekView()) : html`<section class="card">${empty(me.member?.reach === 'clinic' ? tr('В медцентре пока нет врачей. Сначала пригласите их') : tr('Здесь пока нет ваших врачей. Врачей принимает управляющий, главврач или владелец медцентра'))}${can('doctors.manage') && html`<div class="actions"><button class="btn" data-doctors>Открыть «Врачи»</button></div>`}</section>`}
      ${data.doctors.length > 0 && html`<p class="muted small">В эти часы пациенты могут записаться к врачу. Обычные часы на каждую неделю задаются в разделе «Врачи».</p>`}`);
    styled(el);
    const x = $('.grid-wrap,.day-wrap', el); if (x && at) [x.scrollTop, x.scrollLeft] = at;
  }

  // ---- Окна ----
  const options = (list, on, none) => html`${none && html`<option value="">${none}</option>`}${list.map((o) => html`<option value="${o.id}" ${o.id === on ? 'selected' : ''}>${o.name}</option>`)}`;
  const rooms = (on) => html`<label>${tr('Кабинет')}${roomSelect(br, on)}</label>`;
  const times = (a, b, x, y) => html`<label>С${timeField(a, tr('Начало'), x)}</label><label>До${timeField(b, tr('Конец'), y)}</label>`;
  const done = async (text) => { toast(text); await load(); };
  // Поля внутри выключенного блока не проверяются и не отправляются.
  const fold = (d) => { d.onchange = (e) => { const box = e.target.dataset.fold && $('#' + e.target.dataset.fold, d); if (box) box.disabled = box.hidden = !e.target.checked; }; };
  function add({ doctor, room, on = day, start = '09:00' } = {}) {
    const from = on < today() ? today() : on, wd = new Date(from + 'T12:00:00Z').getUTCDay();
    const d = dialog(tr('Новая смена'), html`${branches.length > 1 && html`<p class="muted">Филиал: ${br.name}</p>`}<div class="two"><label>Врач<select name="doctor">${options(data.doctors, doctor)}</select></label>${rooms(room)}</div>
      <label>День<input type="date" name="from" value="${from}" min="${today()}" required></label><div class="two">${times(start, hm(Math.min(min(start) + 540, 1440)), 'start', 'end')}</div>
      <label class="check"><input type="checkbox" data-fold="brk"><span>Перерыв</span></label><fieldset class="two fold" id="brk" disabled hidden>${times('13:00', '14:00', 'bs', 'be')}</fieldset>
      <label class="check"><input type="checkbox" data-fold="rep"><span>Повторять каждую неделю</span></label><fieldset class="fold" id="rep" disabled hidden><div class="dows">${WD.map(([k, t]) => html`<label class="check"><input type="checkbox" name="dow" value="${k}" ${k === wd ? 'checked' : ''}><span>${t}</span></label>`)}</div><label>Повторять до<input type="date" name="until" value="${addDays(from, 27)}" min="${from}" max="${addDays(from, 366)}" required></label></fieldset>
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Добавить</button></div>`, {
      onClick: (b, close) => run(b, async () => {
        const f = $('form', d); if (!f.reportValidity()) return;
        const v = new FormData(f), t = (n) => timeOf(f.elements[n]), body = { doctorId: v.get('doctor'), branchId: br.id, roomId: v.get('room') || null, from: v.get('from'), start: t('start'), end: t('end') };
        if (v.has('bs')) { body.breakStart = t('bs'); body.breakEnd = t('be'); }
        if (v.has('until')) { body.until = v.get('until'); body.dows = v.getAll('dow').map(Number); }
        const r = await post('/app/clinic/shifts', body); close();
        if (view === 'day') day = body.from;
        await done(tr('Добавлено смен: ') + r.created);
      }) });
    fold(d);
  }
  function open(s) {
    const doc = data.doctors.find((x) => x.id === s.doctorId), past = s.day < today() || !edit;
    dialog(doc?.name || tr('Смена'), html`<p class="muted cap">${dayLong(s.day)}</p>${s.outside && html`<p class="muted">Эти часы вне графика медцентра. Записаться на них можно, пока вы их не измените.</p>`}${past ? html`<dl><dt>Время</dt><dd>${hours(s.from, s.to)}</dd><dt>Кабинет</dt><dd>${roomName(s.roomId) || tr('Без кабинета')}</dd></dl>` : html`<div class="two">${times(s.from, s.to, 'start', 'end')}</div>${rooms(s.roomId)}
      <div class="actions"><button type="button" class="btn danger" data-k="del">Удалить смену</button><button type="button" class="btn primary" data-k="save">Сохранить</button></div>`}`, {
      onClick: (b, close, d) => {
        if (b.dataset.k === 'del') return confirmDialog(tr('Удалить смену?'), `${doc?.name || ''}, ${dayShort(s.day)}, ${s.from}`, tr('Удалить смену'), async () => { await api('DELETE', '/app/clinic/shifts/' + s.id); await done(tr('Смена удалена')); });
        run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; await api('PATCH', '/app/clinic/shifts/' + s.id, { start: timeOf(f.elements.start), end: timeOf(f.elements.end), roomId: f.elements.room.value || null }); close(); await done(tr('Сохранено')); });
      } });
  }
  function absent() {
    const from = day < today() ? today() : day;
    dialog(tr('Отсутствие врача'), html`<div class="two"><label>Врач<select name="doctor">${options(data.doctors.filter((d) => worksHere(d.id)))}</select></label><label>Причина<select name="kind">${Object.entries(KIND).map(([k, t]) => html`<option value="${k}">${t}</option>`)}</select></label>
      <label>С какого дня<input type="date" name="from" value="${from}" required></label><label>По какой день<input type="date" name="to" value="${from}" required></label></div><p class="muted small">Смены в эти дни не удаляются. Если отменить отсутствие, они снова будут рабочими.</p>
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Отметить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; const v = Object.fromEntries(new FormData(f)); const r = await post('/app/clinic/absences', { doctorId: v.doctor, kind: v.kind, from: v.from, to: v.to }); close(); await done(r.appts ? tr`Отсутствие отмечено. Записей, которые нужно перенести: ${r.appts}` : tr('Отсутствие отмечено')); }) });
  }
  function unabsent(a) {
    const doc = data.doctors.find((x) => x.id === a.doctorId);
    confirmDialog(tr('Отменить отсутствие?'), `${doc?.name || ''}: ${KIND[a.kind]}, ${a.from === a.to ? dayShort(a.from) : tr`${dayShort(a.from)} по ${dayShort(a.to)}`}`, tr('Отменить отсутствие'), async () => { await api('DELETE', '/app/clinic/absences/' + a.id); await done(tr('Отсутствие отменено')); });
  }
  function copy() {
    dialog(tr('Повторить неделю'), html`<p class="muted">${tr`Смены филиала «${br.name}» с ${dayShort(first())} по ${dayShort(addDays(first(), 6))} появятся и на следующих неделях. Занятое время пропустим.`}</p>
      <label>На сколько недель<input type="number" name="weeks" min="1" max="12" value="4" required></label><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="ok">Повторить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; const r = await post('/app/clinic/shifts/copy', { branchId: br.id, from: first(), weeks: +f.elements.weeks.value }); close(); await done(tr('Добавлено смен: ') + r.created + (r.skipped ? tr`, пропущено: ${r.skipped}` : '')); }) });
  }

  el.onchange = (e) => { if (e.target.name === 'branch') { br = branches.find((b) => b.id === e.target.value); save(); run(null, load); } };
  el.onclick = (e) => {
    const b = e.target.closest('button'), d = b?.dataset;
    if (!b) {   // пустое место в столбце врача: новая смена с этого часа
      const col = e.target.closest('.col[data-doc]'); if (!col || !edit || day < today()) return;
      const m = Math.floor((e.clientY - col.getBoundingClientRect().top) / (HOUR / 2)) * 30 + col.dataset.lo * 60;
      return add({ doctor: col.dataset.doc, start: hm(Math.max(0, Math.min(m, 1410))) });
    }
    if (d.nav) { day = +d.nav ? addDays(day, d.nav * span()) : today(); run(null, load); }
    if (d.view) { view = d.view; save(); run(null, load); }
    if (d.by) { by = d.by; save(); render(); }
    if (d.dayOpen) { day = d.dayOpen; view = 'day'; save(); run(null, load); }
    if ('new' in d) add({ doctor: d.doctor, room: d.room, on: d.day });
    if ('copy' in d) copy();
    if ('away' in d) absent();
    if ('doctors' in d) go('doctors');
    if (d.a) unabsent(data.absences.find((a) => a.id === d.a));
    if (d.s) open(data.shifts.find((s) => s.id === d.s));
  };
  await load();
  const timer = setInterval(() => { if (alive() && data && view === 'day' && day === today() && !$('#dlg').open) render(); }, 60000);
  const stop = watch(alive, load);
  return () => { clearInterval(timer); stop(); };
}
