// «Запись»: записи пациентов по врачам. День со шкалой времени и переносом мышью или неделя. Отсюда же выходной и часы медцентра в отдельный день и печать.
// Время показано в поясе выбранного филиала. Пересечения и смены проверяет сервер.
import { $, $$, addDays, avatar, dayLong, dayShort, draw, empty, get, getBranches, html, icon, loading, monday, place as here, plural, run, weekday, tzText } from '../core.mjs';
import { OPEN, ST, confirmAppt, moveAppt, newAppt, openAppt, watch, nameIn } from '../appts.mjs';
import { asksCard, loadAsks, loadWaiting, onAsk, waitingCard } from '../asks.mjs';
import { hm, lanes, local, min, place } from '../day.mjs';
import { dayIn, openDay, openOwn } from '../day-hours.mjs';
import { deptLine } from '../perms.mjs';
import { LAB, serviceText, tr, word } from '../i18n.mjs';

const HOUR = 96, STEP = 5, MEMO = 'hk_clinic_board';
const memo = () => { try { return JSON.parse(localStorage.getItem(MEMO)) || {}; } catch { return {}; } };

export default async function (el, { me, can, go, arg, alive, refreshCounts }) {
  draw(el, loading);
  const edit = can('appts.manage'), keep = memo();
  const [branches, cat] = await Promise.all([getBranches(), edit ? get('/app/clinic/services') : null]);
  if (!alive()) return;
  let view = keep.view === 'week' ? 'week' : 'day', br = branches.find((b) => b.id === (arg?.branch || here() || keep.branch)) || branches[0], off = false, data = null, turn = 0, shown = '', drag = null, skip = false;
  // Сверху «Все филиалы»: показываем их вместе. Если пояса у филиалов разные, общей шкалы времени нет, и филиал выбирают здесь.
  const all = branches.length > 1 && !here() && branches.every((b) => b.tz === br.tz), pick = branches.length > 1 && !here() && !all;
  const nameOf = (id) => (all && branches.find((b) => b.id === id)?.name) || '';
  const roomOf = (a) => branches.find((b) => b.id === a.branchId)?.rooms.find((r) => r.id === a.roomId)?.name || '';
  /** Филиал, где врач в это время принимает: точно в это время или хотя бы в этот день. */
  const where = (doctorId, d, m) => { if (LAB) return branches.find((b) => b.id === doctorId); const list = data.shifts.filter((x) => x.doctorId === doctorId && x.day === d), s = list.find((x) => x.a <= m && m < x.b) || list[0]; return s && branches.find((b) => b.id === s.branchId); };
  const today = () => local(new Date(), br.tz).day;
  let day = arg?.day || today();
  if (arg?.day) view = 'day';
  const save = () => localStorage.setItem(MEMO, JSON.stringify({ view, branch: br.id }));
  const first = () => (view === 'day' ? day : monday(day)), span = () => (view === 'day' ? 1 : 7);

  async function load() {
    const my = ++turn, q = `from=${addDays(first(), -1)}&days=${span() + 2}`;
    const [s, a, lost, asks, waiting, cal, open] = await Promise.all([LAB ? null : get('/app/clinic/shifts?' + q), get('/app/clinic/appts?' + q), LAB ? [] : get('/app/clinic/appts/lost'), LAB ? [] : loadAsks(), loadWaiting(), can('general') ? get(`/app/schedule/calendar?from=${first()}&days=${span()}`) : null, get(`/app/clinic/branch-hours?from=${first()}&days=${span()}`)]);
    if (!alive() || my !== turn || drag) return;
    const spot = (x) => { const l = local(x.at, br.tz); return { ...nameIn(x), day: l.day, a: l.min, b: l.min + x.minutes }; };
    // Лаборатория: врачей нет, столбцы это филиалы, а рабочее время их часы.
    const appts = a.appts.map(spot).map((x) => (LAB ? { ...x, doctorId: x.branchId } : x)), seen = LAB && branches.filter((b) => all || b.id === br.id);
    const week = LAB && dayRange(first(), span()).flatMap((d) => dayIn(open, d).filter((b) => seen.some((x) => x.id === b.id)).flatMap((b) => b.ranges.map((r) => ({ doctorId: b.id, branchId: b.id, day: d, from: r[0], to: r[1] }))));
    const crew = LAB ? { doctors: seen.map((b) => ({ id: b.id, name: b.name, specialty: tr`Принимают сразу: ${b.capacity}` })), absences: [], shifts: week } : s;
    const days = cal?.days || [];
    // own: записи в сам медцентр, без врача; open: часы филиалов, которые сейчас на экране.
    data = { total: appts, shut: cal?.booking === false, open: open.filter((b) => all || b.id === br.id).map((b) => ({ ...b, name: branches.find((x) => x.id === b.id)?.name || b.name })), own: days.flatMap((d) => d.slots.filter((x) => x.status === 'booked').map((x) => ({ ...x, day: d.day }))), asks, waiting, lost: here() ? lost.filter((x) => x.branchId === here()) : lost, doctors: crew.doctors, absences: crew.absences, shifts: crew.shifts.filter((x) => all || x.branchId === br.id).map((x) => ({ ...x, a: min(x.from), b: min(x.to) })),
      appts: appts.filter((x) => (all || x.branchId === br.id) && (off || OPEN.includes(x.status) || x.status === 'done')),
      busy: [...a.busy.map(spot), ...appts.filter((x) => !all && x.branchId !== br.id && OPEN.includes(x.status))] };
    render();
  }
  const ctx = { me, branches, can, ...(all && { where }), services: (cat?.items || []).filter((s) => !s.archived && !s.noDoctors), get doctors() { return data.doctors.filter((d) => !d.off); }, done: async (d) => { if (d) day = d; await load(); }, counts: refreshCounts };
  const dayRange = (d, n) => Array.from({ length: n }, (_, i) => addDays(d, i));
  const away = (id, d) => data.absences.find((a) => a.doctorId === id && a.from <= d && a.to >= d);
  const on = (list, id, d) => list.filter((x) => x.doctorId === id && x.day === d);
  // Врач ушёл из медцентра или его аккаунт не работает: новых записей к нему нет, а прежние видны, пока их не перенесут.
  const OFF = { left: tr('Больше не работает в медцентре'), away: tr('Временно недоступен') };
  const dayTag = (d) => { const x = dayIn(data.open, d), off = x.filter((b) => b.off).length; return !x.length ? '' : off === x.length ? tr('Выходной') : x.some((b) => b.off && b.special) ? tr('Выходной не везде') : x.some((b) => b.special) ? tr('Особые часы') : ''; };
  const label = (a) => [hm(a.a), a.patient, ST[a.status], roomOf(a), nameOf(a.branchId)].filter(Boolean).join(', ');

  function dayView() {
    const all = [...data.shifts, ...data.appts].filter((x) => x.day === day), docs = data.doctors;
    const lo = Math.floor(Math.min(540, ...all.map((x) => x.a)) / 60), hi = Math.min(24, Math.ceil(Math.max(1080, ...all.map((x) => x.b)) / 60));
    const top = (m) => ((Math.min(Math.max(m, lo * 60), hi * 60) - lo * 60) / 60) * HOUR, size = (x) => `top:${top(x.a)}px;height:${Math.max(top(x.b) - top(x.a), 20)}px`, now = local(new Date(), br.tz);
    const closed = (a) => !OPEN.includes(a.status) && a.status !== 'done';
    return html`<div class="card day-wrap"><div class="day board" data-css="--h:${(hi - lo) * HOUR}px;--hour:${HOUR}px"><div class="hours-col"><div class="who"></div><div class="col">${Array.from({ length: hi - lo }, (_, i) => html`<span data-css="top:${i * HOUR}px">${hm((lo + i) * 60)}</span>`)}</div></div>
      ${docs.map((d) => { const out = away(d.id, day), side = LAB ? lanes(on(data.appts, d.id, day)) : new Map(); return html`<div class="doc"><div class="who">${!LAB && avatar(d.name, d.avatar)}<div><b title="${d.name}">${d.name}</b><small>${d.off ? OFF[d.off] : out ? tr('Отсутствует') : word(d.specialty)}</small></div></div><div class="col" data-doc="${d.id}" data-lo="${lo}" data-hi="${hi}">
        ${!out && on(data.shifts, d.id, day).map((s) => html`<i class="open" data-css="${size(s)}"></i>`)}
        ${on(data.busy, d.id, day).map((x) => html`<div class="appt busy" data-css="${size(x)}">${tr('Занят в другом месте')}</div>`)}
        ${on(data.appts, d.id, day).map((a) => html`<button class="appt st-${a.status} ${closed(a) ? 'gone' : ''} ${a.minutes < 20 ? 'tiny' : ''}" data-css="${size(a)}${side.get(a.id) || ''}" data-id="${a.id}" title="${label(a)}"><b>${hm(a.a)} ${a.patient}</b><small>${[ST[a.status], roomOf(a), serviceText(a.service), nameOf(a.branchId)].filter(Boolean).join(', ')}</small></button>`)}</div></div>`; })}
      ${now.day === day && now.min >= lo * 60 && now.min <= hi * 60 && html`<i class="now-line" data-css="top:calc(var(--who) + ${top(now.min)}px)"></i>`}</div></div>`;
  }
  function weekView() {
    const days = Array.from({ length: 7 }, (_, i) => addDays(first(), i)), t = today();
    return html`<div class="card grid-wrap"><table class="grid week"><thead><tr><th>${LAB ? tr('Филиал') : tr('Врач')}</th>${days.map((d) => html`<th class="${d === t ? 'today' : ''}"><button data-day="${d}"><span>${weekday(d)}</span><b>${dayShort(d)}</b><small>${dayTag(d)}</small></button></th>`)}</tr></thead><tbody>
      ${data.doctors.map((d) => html`<tr><th><div class="who">${!LAB && avatar(d.name, d.avatar)}<div><b>${d.name}</b><small>${d.off ? OFF[d.off] : word(d.specialty)}</small></div></div></th>${days.map((x) => html`<td class="${x === t ? 'today' : ''}">${away(d.id, x) ? html`<p class="muted small">${tr('Отсутствует')}</p>` : !on(data.shifts, d.id, x).length && html`<p class="muted small">${LAB ? tr('Выходной') : tr('Нет смены')}</p>`}${on(data.appts, d.id, x).map((a) => html`<button class="pill appt st-${a.status}" data-id="${a.id}" title="${label(a)}"><b>${hm(a.a)} ${a.patient}</b><small>${ST[a.status]}</small></button>`)}</td>`)}</tr>`)}</tbody></table></div>`;
  }
  const dayEdit = () => can('branch.hours') && data.open.length > 0 && day >= today();
  /** Список дня: печать, а тем, кто ведёт график медцентра, ещё выходной и часы. */
  function dayList() {
    const list = [...data.appts.filter((a) => a.day === day && (OPEN.includes(a.status) || a.status === 'done')).map((a) => ({ m: a.a, t: hm(a.a), patient: a.patient, service: a.service, doctor: LAB ? '' : data.doctors.find((d) => d.id === a.doctorId)?.name || a.doctor || '', place: nameOf(a.branchId) })),
      ...data.own.filter((x) => x.day === day).map((x) => ({ m: min(x.t), t: x.t, patient: x.appt.patient, service: x.appt.service, doctor: tr('Медцентр') }))].sort((x, y) => x.m - y.m);
    const open = dayIn(data.open, day);
    openDay({ day, special: open.find((b) => b.special)?.special, off: open.length > 0 && open.every((b) => b.off) }, list, { edit: dayEdit(), go, load, count: data.own.filter((x) => x.day === day).length + data.total.filter((a) => a.day === day && (OPEN.includes(a.status) || a.status === 'done')).length, branches: open });
  }
  function render() {
    const w = $('.grid-wrap,.day-wrap', el), pos = w && [w.scrollTop, w.scrollLeft], n = data.appts.filter((a) => a.day >= first() && a.day < addDays(first(), span()) && (OPEN.includes(a.status) || a.status === 'done')).length + data.own.length, mark = view === 'day' && dayTag(day);
    draw(el, html`<header class="head"><div><h1>Запись</h1><b class="cap">${view === 'day' ? dayLong(day) : tr`${dayShort(first())} по ${dayShort(addDays(first(), 6))}`}</b><p class="muted small">${all ? tr('Все филиалы') + ', ' : branches.length > 1 ? br.name + ', ' : ''}${plural(n, tr('запись'), tr('записи'), tr('записей'))}, ${tr`время ${tzText(br.tz)}`}${mark && ', ' + mark.toLowerCase()}</p>${deptLine(me)}</div>
      <div class="tools">${view === 'day' && html`<button class="btn" data-list>${dayEdit() ? tr('Часы дня и печать') : tr('Печать списка')}</button>`}<button class="round" data-nav="-1" aria-label="${view === 'day' ? tr('Прошлый день') : tr('Прошлая неделя')}">${icon('left')}</button><button class="btn" data-nav="0">Сегодня</button><button class="round" data-nav="1" aria-label="${view === 'day' ? tr('Следующий день') : tr('Следующая неделя')}">${icon('right')}</button></div></header>
      <div class="bar">${pick && html`<select name="branch" aria-label="Филиал">${branches.map((b) => html`<option value="${b.id}" ${b.id === br.id ? 'selected' : ''}>${b.name}</option>`)}</select>`}<div class="chips">${[['day', tr('День')], ['week', tr('Неделя')]].map(([k, t]) => html`<button class="chip ${k === view ? 'on' : ''}" data-view="${k}" aria-pressed="${k === view}">${t}</button>`)}</div><input type="date" name="date" value="${day}" aria-label="Выбрать день"><button class="chip ${off ? 'on' : ''}" data-off aria-pressed="${off}">Показать отменённые</button>
        ${edit && ctx.doctors.length > 0 && html`<div class="tools"><button class="btn primary" data-new>Записать пациента</button></div>`}</div>
      ${data.shut && html`<p class="muted">${tr('Пациенты сейчас не могут записаться: запись на приём недоступна на вашем тарифе или отключена HealKap.')}</p>`}
      ${waitingCard(data.waiting, branches, edit)}
      ${asksCard(data.asks, branches, edit)}
      ${data.lost.length > 0 && html`<section class="card lost"><h2>${tr('Записи без врача')}</h2><p class="muted small">${edit ? tr('Врач не сможет принять этих пациентов. Откройте запись, чтобы перенести её к другому врачу или отменить. Пациент получит уведомление.') : tr('Врач не сможет принять этих пациентов. Попросите администратора перенести или отменить записи.')}</p><ul class="rows">${data.lost.map((x) => { const l = local(x.at, x.tz); return html`<li><button data-id="${x.id}"><div><b>${dayShort(l.day)}, ${hm(l.min)}, ${x.patient}</b><small>${x.doctor}: ${OFF[x.off].toLowerCase()}</small></div></button></li>`; })}</ul></section>`}
      ${data.own.length > 0 && html`<section class="card"><h2>${tr('Записи в медцентр, не к врачу')}</h2><ul class="rows">${data.own.map((x, i) => html`<li><button data-own="${i}"><div><b>${dayShort(x.day)}, ${x.t}, ${x.appt.patient}</b><small>${serviceText(x.appt.service) || tr('Приём')}</small></div></button></li>`)}</ul></section>`}
      ${data.doctors.length ? (view === 'day' ? dayView() : weekView()) : html`<section class="card">${empty(me.member?.reach === 'clinic' ? tr('В медцентре пока нет врачей. Сначала пригласите их') : tr('Здесь пока нет ваших врачей. Врачей принимает главврач или владелец медцентра'))}</section>`}
      ${view === 'day' && data.doctors.length > 0 && html`<p class="muted small">${data.shifts.some((s) => s.day === day) ? edit && (LAB ? tr('Нажмите на свободное время, чтобы записать пациента. Запись можно перетащить мышью на другое время.') : tr('Нажмите на свободное время, чтобы записать пациента. Запись можно перетащить мышью на другое время или к другому врачу.')) : html`${LAB ? tr('В этот день филиал не работает, поэтому записать никого нельзя.') : tr('На этот день смен нет, поэтому записать никого нельзя.')} ${can('schedule.edit') && html`<button class="link" data-shifts>${LAB ? tr('Открыть график') : tr('Задать часы врачей')}</button>`}`}</p>`}`);
    place(el);
    // Обновление того же дня место не меняет. Сегодня открываем у текущего времени, другой день с первой записи или начала работы.
    const x = $('.grid-wrap,.day-wrap', el), now = [view, day, br.id].join(), same = now === shown;
    if (x) shown = now;
    if (x && pos && same) [x.scrollTop, x.scrollLeft] = pos;
    else if (x && view === 'day') {
      const line = $('.now-line', x), appts = $$('.board .appt[data-id]', x), from = appts.length ? appts : $$('.board .open', x);
      if (line) x.scrollTop = Math.max(0, line.offsetTop - x.clientHeight / 3);
      else x.scrollTop = from.length ? Math.max(0, Math.min(...from.map((n) => n.offsetTop)) - 24) : 0;
    }
  }

  // ---- Перенос мышью. На телефоне запись переносят в карточке: пальцем здесь листают расписание. ----
  const spotOf = (e) => {
    const col = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.matches?.('.board .col[data-doc]')); if (!col) return null;
    const m = ((e.clientY - drag.grip - col.getBoundingClientRect().top) / HOUR) * 60 + col.dataset.lo * 60;
    return { col, min: Math.max(col.dataset.lo * 60, Math.min(Math.round(m / STEP) * STEP, col.dataset.hi * 60 - drag.a.minutes)) };
  };
  const drop = () => { drag?.box?.remove(); drag?.node.classList.remove('lifted'); drag = null; };
  el.onpointerdown = (e) => {
    skip = false;
    const n = e.target.closest('.board .appt[data-id]'), a = n && data.appts.find((x) => x.id === n.dataset.id);
    if (!a || !edit || e.button || e.pointerType === 'touch' || !OPEN.includes(a.status)) return;
    drag = { a, node: n, x: e.clientX, y: e.clientY, grip: e.clientY - n.getBoundingClientRect().top };
  };
  const move = (e) => {
    if (!drag) return;
    if (!drag.box) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.box = document.createElement('div'); drag.box.className = 'appt ghost'; drag.node.classList.add('lifted');
    }
    const s = spotOf(e); drag.to = s;
    if (!s) return drag.box.remove();
    if (drag.box.parentNode !== s.col) s.col.append(drag.box);
    drag.box.style.cssText = `top:${((s.min - s.col.dataset.lo * 60) / 60) * HOUR}px;height:${(drag.a.minutes / 60) * HOUR}px`;
    drag.box.textContent = `${hm(s.min)} ${drag.a.patient}`;
  };
  const up = () => {
    if (!drag) return;
    const { a, to, box } = drag; drop();
    if (!box) return;
    skip = true;   // после переноса браузер пришлёт ещё и нажатие
    if (to && (to.min !== a.a || to.col.dataset.doc !== a.doctorId)) moveAppt(ctx, br, a, { doctorId: LAB ? a.doctorId : to.col.dataset.doc, day, min: to.min, ...(all && { branchId: where(to.col.dataset.doc, day, to.min)?.id }) });
  };
  const esc = (e) => { if (e.key === 'Escape' && drag) { drop(); skip = true; } };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', drop); addEventListener('keydown', esc);

  const start = (x = {}, at = null) => { const v = { doctorId: ctx.doctors[0]?.id, day: day < today() ? today() : day, time: '09:00', ...x }; newAppt(ctx, (all && (at || where(v.doctorId, v.day, min(v.time)))) || br, v, arg?.patient); };
  el.onchange = (e) => {
    if (e.target.name === 'branch') { br = branches.find((b) => b.id === e.target.value); save(); run(null, load); }
    if (e.target.name === 'date' && e.target.value) { day = e.target.value; run(null, load); }
  };
  el.onclick = (e) => {
    if (skip) { skip = false; return; }
    const b = e.target.closest('button'), d = b?.dataset;
    if (!b) {
      const col = e.target.closest('.board .col[data-doc]'); if (!col || !edit || day < today() || e.target.closest('.busy') || !ctx.doctors.some((d) => d.id === col.dataset.doc)) return;
      const m = Math.floor(((e.clientY - col.getBoundingClientRect().top) / HOUR) * 4) * 15 + col.dataset.lo * 60;
      return start({ doctorId: col.dataset.doc, time: hm(m) });
    }
    if (d.ask) return onAsk(data.asks, d, { show: (x, id) => { br = branches.find((y) => y.id === id) || br; day = x; view = 'day'; save(); run(null, load); }, done: async () => { await load(); refreshCounts(); } });
    if (d.yes) return run(b, () => confirmAppt(ctx, d.yes));
    if (d.nav) { day = +d.nav ? addDays(day, d.nav * span()) : today(); run(null, load); }
    if (d.view) { view = d.view; save(); run(null, load); }
    if (d.day) { day = d.day; view = 'day'; save(); run(null, load); }
    if ('off' in d) { off = !off; run(null, load); }
    if ('new' in d) start();
    if ('list' in d) dayList();
    if (d.own) { const x = data.own[d.own]; openOwn(x.day, x, { manage: edit, load }); }
    if ('shifts' in d) go(LAB ? 'hours' : 'doctors');
    if (d.id) run(null, () => openAppt(ctx, d.id));
  };
  await load();
  if (arg?.appt) run(null, () => openAppt(ctx, arg.appt));
  if (arg?.patient && data && ctx.doctors.length) start(arg.slot, branches.find((b) => b.id === arg.branch));
  const stop = watch(alive, load);
  return () => { stop(); drop(); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', drop); removeEventListener('keydown', esc); };
}
