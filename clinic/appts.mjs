// Запись к врачу: подписи статусов и источников, карточка, создание, правка, перенос. Правила проверяет сервер (routes/clinic-appts.js).
import { accountNote, cityField, cityOf, sexField } from './patient-filters.mjs';
import { $, api, confirmDialog, dayLong, dayShort, dialog, draw, errText, get, html, post, run, tag, timeField, timeOf, toast } from './core.mjs';
import { hm, local, min, moment } from './day.mjs';
import { LAB, serviceText, tr, word } from './i18n.mjs';
import { resultsBlock } from './results.mjs';

export const ST = { new: tr('Новая'), pending: tr('Ожидает подтверждения'), confirmed: tr('Подтверждена'), arrived: tr('Пациент прибыл'), started: tr('Приём начат'), done: tr('Приём завершён'), cancelled: tr('Отменена'), no_show: tr('Пациент не явился') };
export const SRC = { phone: tr('Телефонный звонок'), visit: tr('Личное обращение'), referral: tr('Направление врача'), site: tr('Сайт'), other: tr('Другой источник'), app: tr('Приложение HealKap') };
/** Имя в списке записей. У закрытой карточки сервер его не присылает никому, кроме владельца. */
export const nameIn = (a) => (a.cardClosed && !a.patient ? { ...a, patient: tr('Карточка закрыта') } : a);
export const OPEN = ['new', 'pending', 'confirmed', 'arrived', 'started'];
const NEXT = { new: ['confirmed', tr('Подтвердить')], pending: ['confirmed', tr('Подтвердить')], confirmed: ['arrived', tr('Пациент прибыл')], arrived: ['started', tr('Начать приём')], started: ['done', tr('Завершить приём')], no_show: ['arrived', tr('Пациент всё же прибыл')] };
const LENGTHS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
export const statusTag = (s) => tag(ST[s], 'st st-' + s);
export const money = (v, cur) => (v / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ' + cur;
const at = (iso, tz) => { const l = local(iso, tz); return { ...l, text: `${dayShort(l.day)}, ${hm(l.min)}` }; };
const options = (list, on, none) => html`${none && html`<option value="">${none}</option>`}${list.map((o) => html`<option value="${o.id}" ${o.id === on ? 'selected' : ''}>${o.name}</option>`)}`;

const roomField = (br, v, edit) => {
  if (LAB) { edit = true; if (!v.roomId && br.rooms.length === 1) v = { ...v, roomId: br.rooms[0].id }; }   // в лаборатории смен нет, единственный кабинет выбран сразу
  return html`<label>Кабинет<select name="room" ${br.rooms.length ? 'required' : ''}>${!edit && html`<option value="shift">${tr('Как в смене врача')}</option>`}${options(br.rooms, v.roomId, br.rooms.length ? edit && !v.roomId && tr('Выберите кабинет') : tr('Без кабинета'))}</select></label>`;
};
/** Лаборатория: вместо врача и услуги отмечают анализы. v.tests: что уже выбрано. Анализа из прежней записи в каталоге может уже не быть, он остаётся в списке. */
const testRows = (ctx, br, on) => { const list = ctx.services.filter((s) => !s.branches.length || s.branches.includes(br.id)), old = on.filter((t) => !list.some((s) => s.id === t.id)); return [...old.map((t) => ({ ...t, minutes: 0, was: true })), ...list]; };
const testsField = (ctx, br, on = []) => html`<fieldset class="tests"><legend>Анализы</legend><input type="search" name="find" maxlength="80" placeholder="Название анализа" aria-label="Найти анализ"><div class="picks">${testRows(ctx, br, on).map((s) => html`<label class="check"><input type="checkbox" name="test" value="${s.id}" ${on.some((t) => t.id === s.id) ? 'checked' : ''}><span>${s.name}${s.category && html`<small>${s.category}</small>`}</span></label>`)}</div></fieldset>`;
const chosen = (f) => [...f.querySelectorAll('[name=test]:checked')].map((i) => i.value);
/** Поиск по списку анализов: выбранные видны всегда. */
const findTests = (f) => { const q = f.elements.find.value.trim().toLowerCase(); for (const l of f.querySelectorAll('.tests .check')) l.hidden = !!q && !l.querySelector('input').checked && !l.textContent.toLowerCase().includes(q); };
/** Отметили анализ: сумма складывается, времени нужно столько, сколько на самый долгий. */
function onTests(ctx, f, br) {
  const list = ctx.services.filter((s) => chosen(f).includes(s.id)); if (!list.length) return;
  const c = list.map((s) => costOf(s, null, br.id)), sum = (k) => c.reduce((n, x) => n + x[k], 0);
  f.elements.minutes.value = Math.max(...list.map((s) => s.minutes)); f.elements.price.value = sum('price') / 100; f.elements.discount.value = sum('discount') ? sum('discount') / 100 : '';
}

/** Длительность: число или кнопкой прибавить полчаса и час. Следующих пациентов сервер подвинуть не даст: занятое время он не отдаёт. */
const MAX = 240;
const lengthField = (minutes) => html`<label>Длительность, минут<span class="longer"><input type="number" name="minutes" min="5" max="${MAX}" step="5" value="${minutes}" list="lengths" required><button type="button" class="btn small" data-k="more" data-n="30">${tr('+30 мин')}</button><button type="button" class="btn small" data-k="more" data-n="60">${tr('+1 час')}</button></span></label><datalist id="lengths">${LENGTHS.map((n) => html`<option value="${n}"></option>`)}</datalist>`;
/** true, если нажата кнопка длительности. */
function longer(b) {
  if (b.dataset.k !== 'more') return false;
  const el = b.parentNode.querySelector('input');
  el.value = Math.min(MAX, (+el.value || 0) + +b.dataset.n); el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}
/** ctx: { branches, doctors, can, done }. done(day) перечитывает раздел после изменения. */
const slotFields = (ctx, br, v, edit) => html`${LAB ? html`${testsField(ctx, br, v.tests)}${roomField(br, v, edit)}` : html`<div class="two"><label>Врач<select name="doctor">${options(ctx.doctors, v.doctorId)}</select></label>${roomField(br, v, edit)}</div>`}
  <div class="two"><label>День<input type="date" name="day" value="${v.day}" required></label><label>${tr('Начало')}${timeField(v.time, tr('Начало'), 'time')}</label></div>
  ${lengthField(v.minutes)}
  <div class="two"><label>Источник записи<select name="source">${options(Object.entries(SRC).filter(([id]) => id !== 'app' || v.source === 'app').map(([id, name]) => ({ id, name })), v.source || 'phone')}</select></label>${!LAB && html`<label>Услуга<input name="service" maxlength="120" value="${serviceText(v.service)}" data-raw="${v.service || ''}" list="svc-list" autocomplete="off"></label><datalist id="svc-list">${(ctx.services || []).map((s) => html`<option value="${s.name}">${s.category}</option>`)}</datalist>`}</div>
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
  if (LAB) return target.name === 'test' ? onTests(ctx, f, br) : undefined;
  if (!['service', 'doctor'].includes(target.name)) return;
  const s = serviceOf(ctx, f, br); if (!s) return;
  const c = costOf(s, f.elements.doctor.value, br.id);
  if (target.name === 'service') f.elements.minutes.value = s.minutes;
  f.elements.price.value = c.price / 100; f.elements.discount.value = c.discount ? c.discount / 100 : '';
}
function slotBody(ctx, f, br) {
  const v = Object.fromEntries(new FormData(f));
  if (LAB) return { branchId: br.id, roomId: v.room || null, at: moment(v.day, min(timeOf(f.elements.time)), br.tz), minutes: +v.minutes, source: v.source, tests: chosen(f), price: Math.round(v.price * 100), discount: Math.round(v.discount * 100), comment: v.comment };
  return { doctorId: v.doctor, branchId: br.id, ...(v.room === 'shift' ? {} : { roomId: v.room || null }), at: moment(v.day, min(timeOf(f.elements.time)), br.tz), minutes: +v.minutes,
    source: v.source, service: rawService(f), serviceId: serviceOf(ctx, f, br)?.id || null, price: Math.round(v.price * 100), discount: Math.round(v.discount * 100), comment: v.comment };
}

export const patientFields = (v = {}) => html`<label>ФИО пациента<input name="name" minlength="2" maxlength="120" value="${v.name || ''}" required></label>
  <div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+374 77 123456" value="${v.phone || ''}"></label><label>Дата рождения<input name="birth" type="date" value="${v.birth || ''}"></label></div>
  <div class="two">${sexField(v.sex)}${cityField(v.city)}</div>${accountNote(v)}
  ${v.nick ? html`<p class="muted small">${tr`Аккаунт HealKap: @${v.nick}`}</p>` : html`<label>Имя пациента в HealKap, если есть аккаунт<input name="nick" maxlength="40" placeholder="@imya"></label>`}`;
/** Поля пациента. all: пустые значения тоже отправляются, чтобы их можно было стереть. */
export function patientBody(f, all = false) {
  const e = f.elements, v = { name: e.name.value.trim(), phone: e.phone.value.replace(/[\s()-]/g, ''), birth: e.birth.value, sex: e.sex.value, city: cityOf(e.city), nick: e.nick?.value.trim() };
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
    id: async (f) => { if (who.fresh) who = { ...(await post('/app/clinic/patients', { ...patientBody(f), ...(f.elements.branch?.value ? { branchId: f.elements.branch.value } : {}) })), name: f.elements.name.value.trim() }; return who.id; },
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
      if (longer(b) || who.click(b)) return;
      run(b, async () => {
        const f = $('form', d);
        if (!who.ready() || !f.reportValidity()) return;
        if (LAB && !chosen(f).length) return toast(tr('Выберите хотя бы один анализ'));
        const body = { ...slotBody(ctx, f, br), status: f.elements.status.value, ...who.body(f) };
        await post('/app/clinic/appts', body); close(); toast(tr('Пациент записан')); await ctx.done(f.elements.day.value);
      });
    }, onClose: () => { $('#dlg').onchange = $('#dlg').oninput = null; } });
  if (LAB) d.oninput = (e) => { if (e.target.name === 'find') findTests($('form', d)); };
  d.onchange = (e) => {
    const f = $('form', d), n = e.target.name, el = f.elements;
    // Сменили врача или день: филиал тот, где врач в это время принимает. Кабинеты у филиала свои.
    const to = n === 'branch' ? e.target.value : !LAB && ctx.where && (n === 'doctor' || n === 'day') ? ctx.where(el.doctor.value, el.day.value, min(timeOf(el.time)))?.id : null, b = to && ctx.branches.find((x) => x.id === to);
    if (b && b !== br) { br = b; el.branch.value = b.id; const t = document.createElement('template'); draw(t, roomField(br, {})); el.room.closest('label').replaceWith(t.content);
      if (LAB) { const t2 = document.createElement('template'), on = chosen(f).map((id) => ctx.services.find((s) => s.id === id)); draw(t2, testsField(ctx, br, on.filter((s) => !s.branches.length || s.branches.includes(b.id)))); $('.tests', f).replaceWith(t2.content); onTests(ctx, f, br); } }
    onService(ctx, f, br, n === 'branch' && !LAB ? el.doctor : e.target);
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
// Администратор и регистратор не составляют график: для них запись удаляется, окно снова свободно. На сервере это та же отмена, след остаётся в истории.
const drops = (ctx) => !ctx.can('schedule.edit');
const cancelText = (ctx) => (drops(ctx) ? tr('Удалить запись') : tr('Отменить запись'));
const askCancel = (ctx, a) => askReason(drops(ctx) ? tr('Удалить запись?') : tr('Отменить запись?'), `${a.patient.name}, ${at(a.at, a.tz).text}. ${drops(ctx) ? tr('Окно снова станет свободным, пациент получит уведомление. Причина останется в истории записи.') : tr('Вернуть отменённую запись нельзя, можно создать новую.')}`, cancelText(ctx), async (reason) => {
  await post(`/app/clinic/appts/${a.id}/status`, { v: a.v, status: 'cancelled', reason }); toast(drops(ctx) ? tr('Запись удалена') : ST.cancelled); await ctx.done(); ctx.counts?.();
}, true);
/** Перенос мышью: подтверждение и причина. */
export const moveAppt = (ctx, br, a, to) => {
  const place = to.branchId && to.branchId !== a.branchId ? ctx.branches.find((b) => b.id === to.branchId) : null;
  const name = (id) => ctx.doctors.find((d) => d.id === id)?.name || (id === a.doctorId ? a.doctor : '') || '', was = at(a.at, br.tz);
  askReason(tr('Перенести запись?'), `${a.patient}: ${was.text}${to.doctorId !== a.doctorId ? ', ' + name(a.doctorId) : ''} → ${dayShort(to.day)}, ${hm(to.min)}${to.doctorId !== a.doctorId ? ', ' + name(to.doctorId) : ''}${place ? ', ' + place.name : ''}`, tr('Перенести'), async (reason) => {
    await api('PATCH', '/app/clinic/appts/' + a.id, { v: a.v, ...(LAB ? {} : { doctorId: to.doctorId }), at: moment(to.day, to.min, br.tz), ...(place ? { branchId: place.id } : {}), reason });
    toast(tr('Запись перенесена')); await ctx.done();
  });
};

const NAMES = { at: tr('Время'), minutes: tr('Длительность'), doctor: tr('Врач'), room: tr('Кабинет'), service: tr('Услуга'), price: tr('Стоимость'), discount: tr('Скидка'), status: tr('Статус') };
const DID = { create: tr('Запись создана'), edit: tr('Запись изменена'), move: tr('Запись перенесена'), ask: tr('Врач просит перенести'), ask_no: tr('Запись оставлена на прежнее время'), status: tr('Статус изменён') };
/** Анализы записи: подготовка и когда ждать результат. */
const testList = (tests) => html`<ul class="plain">${tests.map((t) => html`<li>${t.name}${t.prep && html`<small class="muted">${t.prep}</small>`}</li>`)}</ul>`;
/** Карточка записи. */
export async function openAppt(ctx, id) {
  const a = await get('/app/clinic/appts/' + id), t = at(a.at, a.tz), end = at(new Date(+new Date(a.at) + a.minutes * 60000), a.tz);
  const br = ctx.branches.find((b) => b.id === a.branchId), shut = a.patient.closed, edit = ctx.can('appts.manage') && !!br && !shut, live = OPEN.includes(a.status), next = NEXT[a.status];
  const show = (k, v) => (v === undefined ? '' : k === 'at' ? at(v, a.tz).text : k === 'status' ? ST[v] : k === 'price' || k === 'discount' ? money(v, a.currency) : k === 'minutes' ? tr`${v} мин` : (k === 'service' ? serviceText(v) : v) || tr('нет'));
  const change = (l) => Object.keys({ ...l.before, ...l.after }).filter((k) => NAMES[k]).map((k) => `${NAMES[k]}: ${l.before?.[k] !== undefined ? show(k, l.before[k]) + ' → ' : ''}${show(k, l.after?.[k])}`);
  const row = (k, v) => v && html`<dt>${k}</dt><dd>${v}</dd>`;
  const set = async (status, reason) => { await post(`/app/clinic/appts/${id}/status`, { v: a.v, status, ...(reason ? { reason } : {}) }); toast(ST[status]); await ctx.done(); };
  // До дня приёма отметить приход нельзя, а подтвердить можно только будущее время: сервер откажет, поэтому и кнопки нет.
  const step = next && (next[0] === 'confirmed' ? new Date(a.at) > new Date() : local(new Date(), a.tz).day >= t.day) ? next : null;
  const who = shut ? html`<b>${a.patient.name || tr('Карточка закрыта')}</b><small class="muted">${a.patient.name ? tr`Карточка закрыта, пациент № ${a.patient.number}` : tr('По просьбе пациента. Его данные здесь не показываются')}</small>`
    : html`<b>${a.patient.name}</b><small class="muted">${[a.patient.phone, a.patient.nick && '@' + a.patient.nick].filter(Boolean).join(', ')}</small>`;
  const w = dialog(tr`Запись № ${a.number}`, html`<div class="split"><div>${who}</div>${statusTag(a.status)}</div>
    <dl><dt>Когда</dt><dd class="cap">${dayLong(t.day)}, ${tr`${hm(t.min)} до ${hm(end.min)}`}</dd>${!LAB && row(tr('Врач'), a.doctor)}${ctx.branches.length > 1 && row(tr('Филиал'), br?.name)}${row(tr('Кабинет'), br?.rooms.find((r) => r.id === a.roomId)?.name)}${a.tests ? row(tr('Анализы'), testList(a.tests)) : row(tr('Услуга'), serviceText(a.service))}
      ${a.price > 0 && row(tr('Стоимость'), money(a.price, a.currency))}${a.discount > 0 && html`${row(tr('Скидка'), money(a.discount, a.currency))}${row(tr('Итого'), money(a.price - a.discount, a.currency))}`}${row(tr('Источник записи'), SRC[a.source])}${row(tr('Записал'), a.member)}${row(tr('Комментарий'), a.comment)}</dl>
    ${edit && html`<div class="actions wrap">${step && html`<button type="button" class="btn primary" data-k="next">${step[1]}</button>`}${live && html`<button type="button" class="btn" data-k="edit">Изменить или перенести</button>`}${live && !a.unconfirmed && new Date(a.at) < new Date() && html`<button type="button" class="btn" data-k="noshow">Не явился</button>`}${live && html`<button type="button" class="btn danger" data-k="cancel">${cancelText(ctx)}</button>`}</div>`}
    <div id="results"></div>
    <details class="log"><summary>История записи</summary><ul class="rows">${a.log.map((l) => html`<li><div><b>${DID[l.action]}</b>${change(l).map((x) => html`<small>${x}</small>`)}${l.reason && html`<small>${tr('Причина')}: ${l.reason}</small>`}<small>${word(l.who)}</small></div><small>${at(l.ts, a.tz).text}</small></li>`)}</ul></details>`, {
    onClick: (b, close) => {
      const k = b.dataset.k;
      if (k === 'next' && step[0] === 'confirmed') return run(b, () => confirmAppt(ctx, id));
      if (k === 'next') run(b, async () => { await set(step[0]); close(); });
      if (k === 'noshow') confirmDialog(tr('Пациент не явился?'), `${a.patient.name}, ${t.text}`, tr('Не явился'), () => set('no_show'));
      if (k === 'cancel') askCancel(ctx, a);
      if (k === 'edit') editAppt(ctx, br, a);
    } });
  // Если функция выключена и файлов нет, блок не появляется.
  if (LAB && !shut && ctx.can('results')) resultsBlock($('#results', w), ctx, a, () => openAppt(ctx, id)).catch((e) => { if ($('#results', w)) $('#results', w).textContent = errText(e); });
}
/** Подтверждение: сотрудник выбирает кабинет и, если нужно, длительность. С этого времени врач и кабинет заняты, врач видит запись. */
export async function confirmAppt(ctx, id) {
  const a = await get('/app/clinic/appts/' + id), br = ctx.branches.find((b) => b.id === a.branchId), t = at(a.at, a.tz), late = new Date(a.at) <= new Date();
  if (!br || !['new', 'pending'].includes(a.status)) { toast(ST[a.status]); return ctx.done(); }   // уже подтвердили на другом месте
  let turn = 0, wait = 0, room = a.roomId;
  const d = dialog(tr('Подтвердить запись'), html`<div class="split"><div><b>${a.patient.name}</b><small class="muted">${[a.patient.phone, a.patient.nick && '@' + a.patient.nick].filter(Boolean).join(', ')}</small></div>${statusTag(a.status)}</div>
    <dl><dt>Когда</dt><dd class="cap">${dayLong(t.day)}, <span id="when"></span></dd>${!LAB && html`<dt>Врач</dt><dd>${a.doctor}</dd>`}${ctx.branches.length > 1 && html`<dt>Филиал</dt><dd>${br.name}</dd>`}${a.tests ? html`<dt>Анализы</dt><dd>${testList(a.tests)}</dd>` : a.service && html`<dt>Услуга</dt><dd>${serviceText(a.service)}</dd>`}</dl>
    ${lengthField(a.minutes)}<div id="rooms"></div><p class="note" id="stop" hidden></p>
    <div class="actions"><button type="button" class="btn" data-k="edit">Другое время</button>${late ? html`<button type="button" class="btn danger" data-k="cancel">${cancelText(ctx)}</button>` : html`<button type="button" class="btn primary" data-k="ok">Подтвердить</button>`}</div>`, {
    onClick: (b, close) => {
      if (longer(b)) return;
      if (b.dataset.k === 'edit') return editAppt(ctx, br, a);
      if (b.dataset.k === 'cancel') return askCancel(ctx, a);
      run(b, async () => {
        const f = $('form', d); if (!f.reportValidity()) return;
        try { await post(`/app/clinic/appts/${id}/status`, { v: a.v, status: 'confirmed', minutes: +f.elements.minutes.value, ...(f.elements.room?.value ? { roomId: f.elements.room.value } : {}) }); }
        catch (e) { if (e.code === 'changed') { close(); await ctx.done(); } else await rooms(); throw e; }
        close(); toast(tr('Запись подтверждена')); await ctx.done(); ctx.counts?.();
      });
    }, onClose: () => { clearTimeout(wait); $('#dlg').onchange = $('#dlg').oninput = null; } });
  async function rooms() {
    const f = $('form', d), el = f.elements.minutes, my = ++turn; if (!el.checkValidity()) return;
    const n = +el.value, r = await get(`/app/clinic/appts/${id}/rooms?minutes=${n}`); if (my !== turn || !f.isConnected) return;
    $('#when', d).textContent = tr`${hm(t.min)} до ${hm(at(new Date(+new Date(a.at) + n * 60000), a.tz).min)}`;
    const free = r.rooms.some((x) => x.id === room && !x.busy) ? room : LAB && r.rooms.length === 1 && !r.rooms[0].busy ? r.rooms[0].id : null, why = (x) => (x.closed ? tr`закрыт с ${x.from} до ${x.to}` : x.from ? tr`занят с ${x.from} до ${x.to}` + (x.name ? ', ' + x.name : '') : tr('занят'));
    draw($('#rooms', d), r.rooms.length ? html`<label>Кабинет<select name="room" required>${!free && html`<option value="">${tr('Выберите кабинет')}</option>`}${r.rooms.map((x) => html`<option value="${x.id}" ${x.id === free ? 'selected' : ''} ${x.busy ? 'disabled' : ''}>${x.name}${x.busy ? ', ' + why(x.busy) : ''}</option>`)}</select></label>`
      : html`<p class="muted small">${LAB ? tr('В филиале нет кабинетов. Их добавляют в разделе «Филиалы».') : tr('В филиале нет кабинетов. Добавьте их в разделе «Филиалы», и программа не даст двум врачам занять один кабинет.')}</p>`);
    const stop = $('#stop', d); stop.hidden = !r.stop; stop.textContent = r.stop ? errText({ code: r.stop, data: r }) : '';
    if (!late) $('[data-k=ok]', d).disabled = !!r.stop;
  }
  d.onchange = (e) => { if (e.target.name === 'room') room = e.target.value; if (e.target.name === 'minutes') run(null, rooms); };
  d.oninput = (e) => { if (e.target.name !== 'minutes') return; clearTimeout(wait); wait = setTimeout(() => run(null, rooms), 400); };
  await rooms();
}
function editAppt(ctx, br, a) {
  // Врач этой записи мог уйти: он остаётся в списке, чтобы запись не досталась другому врачу сама собой.
  if (!LAB && !ctx.doctors.some((d) => d.id === a.doctorId)) ctx = { ...ctx, doctors: [{ id: a.doctorId, name: a.doctor }, ...ctx.doctors] };
  const t = local(a.at, a.tz);
  const d = dialog(tr`Запись № ${a.number}`, html`<p class="muted">${a.patient.name}</p>${slotFields(ctx, br, { ...a, day: t.day, time: hm(t.min) }, true)}<label id="why" hidden>Причина переноса<input name="reason" maxlength="300"></label>
    <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
    onClick: (b, close) => longer(b) || run(b, async () => {
      const f = $('form', d); moved(); if (!f.reportValidity()) return; if (LAB && !chosen(f).length) return toast(tr('Выберите хотя бы один анализ'));
      const body = slotBody(ctx, f, br), day = f.elements.day.value;
      if (!LAB && body.doctorId !== a.doctorId && body.roomId === a.roomId) delete body.roomId;   // у другого врача кабинет его смены
      await api('PATCH', '/app/clinic/appts/' + a.id, { v: a.v, ...body, ...(f.elements.reason.value.trim() ? { reason: f.elements.reason.value.trim() } : {}) });
      close(); toast(tr('Сохранено')); await ctx.done(day);
    }), onClose: () => { $('#dlg').oninput = $('#dlg').onchange = null; } });
  function moved() {
    const e = $('form', d).elements, on = e.day.value !== t.day || timeOf(e.time) !== hm(t.min) || (!LAB && e.doctor.value !== a.doctorId);
    $('#why', d).hidden = !on; e.reason.required = on;
  }
  d.oninput = (e) => { if (e.target.name === 'find') findTests($('form', d)); moved(); }; d.onchange = (e) => onService(ctx, $('form', d), br, e.target);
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
