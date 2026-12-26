// Запись к врачу: подписи статусов и источников, карточка, создание, правка, перенос. Правила проверяет сервер (routes/clinic-appts.js).
import { $, api, confirmDialog, dayLong, dayShort, dialog, draw, get, html, post, run, tag, timeField, timeOf, toast } from './core.mjs';
import { hm, local, min, moment } from './day.mjs';
import { serviceText, tr } from './i18n.mjs';

export const ST = { new: tr('Новая'), pending: tr('Ожидает подтверждения'), confirmed: tr('Подтверждена'), arrived: tr('Пациент прибыл'), started: tr('Приём начат'), done: tr('Приём завершён'), cancelled: tr('Отменена'), no_show: tr('Пациент не явился') };
export const SRC = { phone: tr('Телефонный звонок'), visit: tr('Личное обращение'), referral: tr('Направление врача'), site: tr('Сайт'), other: tr('Другой источник'), app: tr('Приложение HealKap') };
export const OPEN = ['new', 'pending', 'confirmed', 'arrived', 'started'];
const NEXT = { new: ['confirmed', tr('Подтвердить')], pending: ['confirmed', tr('Подтвердить')], confirmed: ['arrived', tr('Пациент прибыл')], arrived: ['started', tr('Начать приём')], started: ['done', tr('Завершить приём')], no_show: ['arrived', tr('Пациент всё же прибыл')] };
const LENGTHS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
export const statusTag = (s) => tag(ST[s], 'st st-' + s);
export const money = (v, cur) => (v / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ' + cur;
const at = (iso, tz) => { const l = local(iso, tz); return { ...l, text: `${dayShort(l.day)}, ${hm(l.min)}` }; };
const options = (list, on, none) => html`${none && html`<option value="">${none}</option>`}${list.map((o) => html`<option value="${o.id}" ${o.id === on ? 'selected' : ''}>${o.name}</option>`)}`;

const roomField = (br, v, edit) => html`<label>Кабинет<select name="room" ${br.rooms.length ? 'required' : ''}>${!edit && html`<option value="shift">${tr('Как в смене врача')}</option>`}${options(br.rooms, v.roomId, br.rooms.length ? edit && !v.roomId && tr('Выберите кабинет') : tr('Без кабинета'))}</select></label>`;
/** ctx: { branches, doctors, can, done }. done(day) перечитывает раздел после изменения. */
const slotFields = (ctx, br, v, edit) => html`<div class="two"><label>Врач<select name="doctor">${options(ctx.doctors, v.doctorId)}</select></label>${roomField(br, v, edit)}</div>
  <div class="two"><label>День<input type="date" name="day" value="${v.day}" required></label><label>${tr('Начало')}${timeField(v.time, tr('Начало'), 'time')}</label></div>
  <div class="two"><label>Длительность, минут<input type="number" name="minutes" min="5" max="240" step="5" value="${v.minutes}" list="lengths" required></label><datalist id="lengths">${LENGTHS.map((n) => html`<option value="${n}"></option>`)}</datalist><label>Источник записи<select name="source">${options(Object.entries(SRC).filter(([id]) => id !== 'app' || v.source === 'app').map(([id, name]) => ({ id, name })), v.source || 'phone')}</select></label></div>
  <label>Услуга<input name="service" maxlength="120" value="${serviceText(v.service)}" data-raw="${v.service || ''}" list="svc-list" autocomplete="off"></label><datalist id="svc-list">${(ctx.services || []).map((s) => html`<option value="${s.name}">${s.category}</option>`)}</datalist>
  <div class="two"><label>Стоимость<input type="number" name="price" min="0" step="0.01" value="${v.price ? v.price / 100 : ''}"></label><label>Скидка<input type="number" name="discount" min="0" step="0.01" value="${v.discount ? v.discount / 100 : ''}"></label></div>
  <label>Комментарий<textarea name="comment" rows="2" maxlength="1000">${v.comment || ''}</textarea></label>`;
/** Сколько стоит услуга у этого врача в этом филиале: сначала самая точная своя цена, затем общая со скидкой. */
const costOf = (s, doctorId, branchId) => { const p = (d, b) => s.prices.find((x) => (x.doctorId || null) === d && (x.branchId || null) === b), own = p(doctorId, branchId) || p(doctorId, null) || p(null, branchId); return own ? { price: own.price, discount: 0 } : { price: s.price, discount: s.sale == null ? 0 : s.price - s.sale }; };
/** Услуга из каталога по названию: сначала та, которую оказывает этот врач в этом филиале. */
/** Услуга из поля: перевод названия, которое подставило приложение, не сохраняем. */
const rawService = (f) => { const e = f.elements.service, v = e.value.trim(); return v === serviceText(e.dataset.raw) ? e.dataset.raw : v; };
const serviceOf = (ctx, f, br) => { const n = rawService(f), all = (ctx.services || []).filter((s) => s.name === n), doc = f.elements.doctor.value; return all.find((s) => (!s.doctors.length || s.doctors.includes(doc)) && (!s.branches.length || s.branches.includes(br.id))) || all[0]; };
/** Выбрали услугу: длительность и цена ставятся из каталога, их можно поправить. */
function onService(ctx, f, br, target) {
  if (!['service', 'doctor'].includes(target.name)) return;
  const s = serviceOf(ctx, f, br); if (!s) return;
  const c = costOf(s, f.elements.doctor.value, br.id);
  if (target.name === 'service') f.elements.minutes.value = s.minutes;
  f.elements.price.value = c.price / 100; f.elements.discount.value = c.discount ? c.discount / 100 : '';
}
function slotBody(ctx, f, br) {
  const v = Object.fromEntries(new FormData(f));
  return { doctorId: v.doctor, branchId: br.id, ...(v.room === 'shift' ? {} : { roomId: v.room || null }), at: moment(v.day, min(timeOf(f.elements.time)), br.tz), minutes: +v.minutes,
    source: v.source, service: rawService(f), serviceId: serviceOf(ctx, f, br)?.id || null, price: Math.round(v.price * 100), discount: Math.round(v.discount * 100), comment: v.comment };
}

export const patientFields = (v = {}) => html`<label>ФИО пациента<input name="name" minlength="2" maxlength="120" value="${v.name || ''}" required></label>
  <div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+374 77 123456" value="${v.phone || ''}"></label><label>Дата рождения<input name="birth" type="date" value="${v.birth || ''}"></label></div>
  ${v.nick ? html`<p class="muted small">${tr`Аккаунт HealKap: @${v.nick}`}</p>` : html`<label>Имя пациента в HealKap, если есть аккаунт<input name="nick" maxlength="40" placeholder="@imya"></label>`}`;
/** Поля пациента. all: пустые значения тоже отправляются, чтобы их можно было стереть. */
export function patientBody(f, all = false) {
  const e = f.elements, v = { name: e.name.value.trim(), phone: e.phone.value.replace(/[\s()-]/g, ''), birth: e.birth.value, nick: e.nick?.value.trim() };
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => x || (all && k !== 'nick')));
}

/** Выбор пациента в окне: поиск по базе или новый пациент. Место в окне: #who. fresh: можно ли заводить нового. */
export function patientPicker(d, patient = null, fresh = true) {
  let who = patient, turn = 0, wait = 0;
  let found = [];
  function pick() {
    const el = $('#who', d);
    if (who?.fresh) return draw(el, html`<fieldset class="fold"><div class="split"><b>Новый пациент</b><button type="button" class="link" data-k="again">Выбрать из базы</button></div>${patientFields({ name: /\d/.test(who.name) ? '' : who.name, phone: /^[+\d][\d\s()-]+$/.test(who.name) ? who.name : '' })}</fieldset>`);
    if (who) return draw(el, html`<div class="split picked"><div><b>${who.name}</b><small class="muted">${[who.phone, who.nick && '@' + who.nick].filter(Boolean).join(', ')}</small></div><button type="button" class="link" data-k="again">Другой пациент</button></div>`);
    draw(el, html`<label>Пациент<input name="q" type="search" maxlength="80" autocomplete="off" placeholder="ФИО, телефон или имя в HealKap"></label><div class="hits" id="hits"></div>${fresh && html`<button type="button" class="link" data-k="fresh">Новый пациент</button>`}`);
    const q = $('[name=q]', el); q.focus();
    q.oninput = () => { clearTimeout(wait); wait = setTimeout(async () => {
      const my = ++turn, s = q.value.trim(), list = s.length < 2 ? [] : await get('/app/clinic/patients?book=true&q=' + encodeURIComponent(s)).catch(() => []);
      if (my !== turn || !q.isConnected) return;
      found = list; draw($('#hits', el), s.length < 2 ? '' : list.length ? html`${list.slice(0, 6).map((p) => html`<button type="button" data-k="pick" data-id="${p.id}"><b>${p.name}</b><small>${[p.phone, p.nick && '@' + p.nick].filter(Boolean).join(', ')}</small></button>`)}` : html`<p class="muted small">Такого пациента в базе нет</p>`);
    }, 250); };
  }
  pick();
  const body = (f) => (who.fresh ? { patient: patientBody(f) } : { patientId: who.id });
  return {
    body,
    /** Номер пациента: нового сначала добавляем в базу. */
    id: async (f) => { if (who.fresh) who = { ...(await post('/app/clinic/patients', patientBody(f))), name: f.elements.name.value.trim() }; return who.id; },
    ready: () => { if (who) return true; toast(tr('Сначала выберите пациента')); $('[name=q]', d).focus(); return false; },
    /** true, если нажата кнопка выбора пациента. */
    click: (b) => {
      const k = b.dataset.k; if (!['pick', 'fresh', 'again'].includes(k)) return false;
      who = k === 'pick' ? found.find((p) => p.id === b.dataset.id) : k === 'fresh' ? { fresh: true, name: $('[name=q]', d).value } : null;
      pick(); return true;
    } };
}

/** Новая запись. at: { doctorId, day, time }, patient: уже выбранный пациент. ctx.where(врач, день, минуты): филиал, где врач тогда принимает; есть, только когда открыты все филиалы, тогда филиал можно выбрать и здесь. */
export function newAppt(ctx, br, start, patient = null) {
  const d = dialog(tr('Новая запись'), html`${ctx.where ? html`<label>Филиал<select name="branch">${options(ctx.branches, br.id)}</select></label>` : ctx.branches.length > 1 && html`<p class="muted">Филиал: ${br.name}</p>`}<div id="who"></div>${slotFields(ctx, br, { minutes: 30, ...start })}
    <label>Статус<select name="status">${options(['new', 'pending', 'confirmed'].map((id) => ({ id, name: ST[id] })), 'new')}</select></label>
    <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Записать</button></div>`, {
    onClick: (b, close) => {
      if (who.click(b)) return;
      run(b, async () => {
        const f = $('form', d);
        if (!who.ready() || !f.reportValidity()) return;
        const body = { ...slotBody(ctx, f, br), status: f.elements.status.value, ...who.body(f) };
        await post('/app/clinic/appts', body); close(); toast(tr('Пациент записан')); await ctx.done(f.elements.day.value);
      });
    }, onClose: () => { $('#dlg').onchange = null; } });
  d.onchange = (e) => {
    const f = $('form', d), n = e.target.name, el = f.elements;
    // Сменили врача или день: филиал тот, где врач в это время принимает. Кабинеты у филиала свои.
    const to = n === 'branch' ? e.target.value : ctx.where && (n === 'doctor' || n === 'day') ? ctx.where(el.doctor.value, el.day.value, min(timeOf(el.time)))?.id : null, b = to && ctx.branches.find((x) => x.id === to);
    if (b && b !== br) { br = b; el.branch.value = b.id; const t = document.createElement('template'); draw(t, roomField(br, {})); el.room.closest('label').replaceWith(t.content); }
    onService(ctx, f, br, n === 'branch' ? el.doctor : e.target);
  };
  const who = patientPicker(d, patient), f = $('form', d);
  if (start.service) { onService(ctx, f, br, f.elements.service); if (start.minutes) f.elements.minutes.value = start.minutes; }
}

/** Причина обязательна для отмены и переноса. */
function askReason(title, text, label, action, danger) {
  dialog(title, html`<p class="muted">${text}</p><label>Причина<input name="reason" maxlength="300" required></label><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-k="ok">${label}</button></div>`, {
    onClick: (b, close, d) => run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; await action(f.elements.reason.value.trim()); close(); }) });
  $('#dlg [name=reason]').focus();
}
/** Перенос мышью: подтверждение и причина. */
export const moveAppt = (ctx, br, a, to) => {
  const place = to.branchId && to.branchId !== a.branchId ? ctx.branches.find((b) => b.id === to.branchId) : null;
  const name = (id) => ctx.doctors.find((d) => d.id === id)?.name || (id === a.doctorId ? a.doctor : '') || '', was = at(a.at, br.tz);
  askReason(tr('Перенести запись?'), `${a.patient}: ${was.text}${to.doctorId !== a.doctorId ? ', ' + name(a.doctorId) : ''} → ${dayShort(to.day)}, ${hm(to.min)}${to.doctorId !== a.doctorId ? ', ' + name(to.doctorId) : ''}${place ? ', ' + place.name : ''}`, tr('Перенести'), async (reason) => {
    await api('PATCH', '/app/clinic/appts/' + a.id, { v: a.v, doctorId: to.doctorId, at: moment(to.day, to.min, br.tz), ...(place ? { branchId: place.id } : {}), reason });
    toast(tr('Запись перенесена')); await ctx.done();
  });
};

const NAMES = { at: tr('Время'), minutes: tr('Длительность'), doctor: tr('Врач'), service: tr('Услуга'), price: tr('Стоимость'), discount: tr('Скидка'), status: tr('Статус') };
const DID = { create: tr('Запись создана'), edit: tr('Запись изменена'), move: tr('Запись перенесена'), ask: tr('Врач просит перенести'), ask_no: tr('Запись оставлена на прежнее время'), status: tr('Статус изменён') };
/** Карточка записи. */
export async function openAppt(ctx, id) {
  const a = await get('/app/clinic/appts/' + id), t = at(a.at, a.tz), end = at(new Date(+new Date(a.at) + a.minutes * 60000), a.tz);
  const br = ctx.branches.find((b) => b.id === a.branchId), edit = ctx.can('appts.manage') && !!br, live = OPEN.includes(a.status), next = NEXT[a.status];
  const show = (k, v) => (v === undefined ? '' : k === 'at' ? at(v, a.tz).text : k === 'status' ? ST[v] : k === 'price' || k === 'discount' ? money(v, a.currency) : k === 'minutes' ? tr`${v} мин` : (k === 'service' ? serviceText(v) : v) || tr('нет'));
  const change = (l) => Object.keys({ ...l.before, ...l.after }).filter((k) => NAMES[k]).map((k) => `${NAMES[k]}: ${l.before?.[k] !== undefined ? show(k, l.before[k]) + ' → ' : ''}${show(k, l.after?.[k])}`);
  const row = (k, v) => v && html`<dt>${k}</dt><dd>${v}</dd>`;
  const set = async (status, reason) => { await post(`/app/clinic/appts/${id}/status`, { v: a.v, status, ...(reason ? { reason } : {}) }); toast(ST[status]); await ctx.done(); };
  // До дня приёма отметить приход нельзя: сервер откажет, поэтому и кнопки нет.
  const step = next && (next[0] === 'confirmed' || local(new Date(), a.tz).day >= t.day) ? next : null;
  dialog(tr`Запись № ${a.number}`, html`<div class="split"><div><b>${a.patient.name}</b><small class="muted">${[a.patient.phone, a.patient.nick && '@' + a.patient.nick].filter(Boolean).join(', ')}</small></div>${statusTag(a.status)}</div>
    <dl><dt>Когда</dt><dd class="cap">${dayLong(t.day)}, ${tr`${hm(t.min)} до ${hm(end.min)}`}</dd>${row(tr('Врач'), a.doctor)}${ctx.branches.length > 1 && row(tr('Филиал'), br?.name)}${row(tr('Кабинет'), br?.rooms.find((r) => r.id === a.roomId)?.name)}${row(tr('Услуга'), serviceText(a.service))}
      ${a.price > 0 && row(tr('Стоимость'), money(a.price, a.currency))}${a.discount > 0 && html`${row(tr('Скидка'), money(a.discount, a.currency))}${row(tr('Итого'), money(a.price - a.discount, a.currency))}`}${row(tr('Источник записи'), SRC[a.source])}${row(tr('Записал'), a.member)}${row(tr('Комментарий'), a.comment)}</dl>
    ${edit && html`<div class="actions wrap">${step && html`<button type="button" class="btn primary" data-k="next">${step[1]}</button>`}${live && html`<button type="button" class="btn" data-k="edit">Изменить или перенести</button>`}${live && new Date(a.at) < new Date() && html`<button type="button" class="btn" data-k="noshow">Не явился</button>`}${live && html`<button type="button" class="btn danger" data-k="cancel">Отменить запись</button>`}</div>`}
    <details class="log"><summary>История записи</summary><ul class="rows">${a.log.map((l) => html`<li><div><b>${DID[l.action]}</b>${change(l).map((x) => html`<small>${x}</small>`)}${l.reason && html`<small>${tr('Причина')}: ${l.reason}</small>`}<small>${l.who}</small></div><small>${at(l.ts, a.tz).text}</small></li>`)}</ul></details>`, {
    onClick: (b, close) => {
      const k = b.dataset.k;
      if (k === 'next') run(b, async () => { await set(step[0]); close(); });
      if (k === 'noshow') confirmDialog(tr('Пациент не явился?'), `${a.patient.name}, ${t.text}`, tr('Не явился'), () => set('no_show'));
      if (k === 'cancel') askReason(tr('Отменить запись?'), `${a.patient.name}, ${t.text}. ${tr('Вернуть отменённую запись нельзя, можно создать новую.')}`, tr('Отменить запись'), (r) => set('cancelled', r), true);
      if (k === 'edit') editAppt(ctx, br, a);
    } });
}
function editAppt(ctx, br, a) {
  // Врач этой записи мог уйти: он остаётся в списке, чтобы запись не досталась другому врачу сама собой.
  if (!ctx.doctors.some((d) => d.id === a.doctorId)) ctx = { ...ctx, doctors: [{ id: a.doctorId, name: a.doctor }, ...ctx.doctors] };
  const t = local(a.at, a.tz);
  const d = dialog(tr`Запись № ${a.number}`, html`<p class="muted">${a.patient.name}</p>${slotFields(ctx, br, { ...a, day: t.day, time: hm(t.min) }, true)}<label id="why" hidden>Причина переноса<input name="reason" maxlength="300"></label>
    <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
    onClick: (b, close) => run(b, async () => {
      const f = $('form', d); moved(); if (!f.reportValidity()) return;
      const body = slotBody(ctx, f, br), day = f.elements.day.value;
      if (body.doctorId !== a.doctorId && body.roomId === a.roomId) delete body.roomId;   // у другого врача кабинет его смены
      await api('PATCH', '/app/clinic/appts/' + a.id, { v: a.v, ...body, ...(f.elements.reason.value.trim() ? { reason: f.elements.reason.value.trim() } : {}) });
      close(); toast(tr('Сохранено')); await ctx.done(day);
    }), onClose: () => { $('#dlg').oninput = $('#dlg').onchange = null; } });
  function moved() {
    const e = $('form', d).elements, on = e.day.value !== t.day || timeOf(e.time) !== hm(t.min) || e.doctor.value !== a.doctorId;
    $('#why', d).hidden = !on; e.reason.required = on;
  }
  d.oninput = moved; d.onchange = (e) => onService(ctx, $('form', d), br, e.target);
}
/** Следит за изменениями на других рабочих местах: сервер отдаёт номер последнего изменения. */
export function watch(alive, load) {
  let rev = null, busy = false;
  const t = setInterval(async () => {
    if (busy || document.hidden || !alive()) return;
    busy = true;
    try { const r = (await get('/app/clinic/rev')).rev; if (r !== rev && alive()) await load(); rev = r; } catch { /* связь вернётся: следующая проверка увидит изменения */ } finally { busy = false; }
  }, 4000);
  return () => clearInterval(t);
}
