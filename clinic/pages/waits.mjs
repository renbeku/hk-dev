// Лист ожидания: кому нужно время, которого пока нет. Свободное место ищет сервер, здесь его остаётся занять.
import { $, addDays, confirmDialog, dayShort, dialog, draw, empty, get, getBranches, html, inPlace, loading, place, post, run, timeField, timeOf, toast } from '../core.mjs';
import { patientPicker, watch } from '../appts.mjs';
import { hm, local, min } from '../day.mjs';
import { deptLine } from '../perms.mjs';
import { serviceText, tr } from '../i18n.mjs';

const U = '/app/clinic/waits';
export default async function (el, { me, can, go, arg, alive }) {
  draw(el, loading);
  const edit = can('appts.manage');
  const [branches, cat] = await Promise.all([getBranches(), get('/app/clinic/services')]);
  if (!alive()) return;
  const services = cat.items.filter((s) => !s.archived && !s.noDoctors), today = () => local(new Date(), branches[0].tz).day;
  let list = [];
  const load = async () => { const r = await get(inPlace(U)); if (!alive()) return; list = r; render(); };
  const wish = (w) => [w.doctor || tr('Любой врач'), branches.length > 1 && (branches.find((b) => b.id === w.branchId)?.name || tr('Любой филиал')), serviceText(w.service), tr`${w.minutes} мин`].filter(Boolean).join(', ');
  const dates = (w) => (w.from === w.till ? dayShort(w.from) : tr`${dayShort(w.from)} по ${dayShort(w.till)}`) + (w.fromMin > 0 || w.toMin < 1440 ? ', ' + tr`${hm(w.fromMin)} до ${hm(w.toMin)}` : '');
  const spot = (o) => { const l = local(o.at, o.tz); return { ...l, text: `${dayShort(l.day)}, ${hm(l.min)}, ${o.doctor}` }; };
  function row(w) {
    return html`<li><div><b>${w.patient.name}</b><small>${[w.patient.phone, w.patient.nick && '@' + w.patient.nick].filter(Boolean).join(', ')}</small><small>${wish(w)}</small><small>${dates(w)}</small>
      ${w.offer ? html`<span class="tag green">${tr`Свободно: ${spot(w.offer).text}`}</span>` : w.over ? html`<span class="tag blue">${tr('Срок прошёл')}</span>` : html`<span class="tag">${tr('Подходящего времени пока нет')}</span>`}</div>
      ${edit && html`<div class="acts">${w.offer && html`<button class="btn small primary" data-book="${w.id}">Записать</button>`}<button class="btn small" data-off="${w.id}">Убрать</button></div>`}</li>`;
  }
  function render() {
    const free = list.filter((w) => w.offer).length;
    draw(el, html`<header class="head"><div><h1>Лист ожидания</h1><p class="muted">Когда освободится подходящее время, оно появится здесь. Пациент с аккаунтом HealKap получит уведомление</p>${deptLine(me)}</div>${edit && html`<div class="tools"><button class="btn primary" data-new>Добавить пациента</button></div>`}</header>
      ${free > 0 && html`<p class="muted">${tr`Можно записать сейчас: ${free}`}</p>`}<section class="card">${list.length ? html`<ul class="rows waits">${[...list].sort((a, b) => !!b.offer - !!a.offer).map(row)}</ul>` : empty(tr('Никто не ждёт времени'))}</section>`);
  }
  async function add(patient) {
    const doctors = (await get(`/app/clinic/shifts?from=${today()}&days=1`)).doctors.filter((x) => !x.off);
    const opts = (l, none, on) => html`${none && html`<option value="">${none}</option>`}${l.map((x) => html`<option value="${x.id}" ${x.id === on ? 'selected' : ''}>${x.name}</option>`)}`;
    const d = dialog(tr('В лист ожидания'), html`<div id="who"></div>
      <div class="two"><label>Врач<select name="doctor">${opts(doctors, me.member.reach === 'clinic' && tr('Любой врач'))}</select></label>${branches.length > 1 && html`<label>Филиал<select name="branch">${opts(branches, tr('Любой филиал'), place())}</select></label>`}</div>
      <label>Услуга<input name="service" maxlength="120" list="svc-list" autocomplete="off"></label><datalist id="svc-list">${services.map((s) => html`<option value="${s.name}">${s.category}</option>`)}</datalist>
      <div class="two"><label>С какого дня<input name="from" type="date" min="${today()}" value="${today()}" required></label><label>По какой день<input name="till" type="date" min="${today()}" value="${addDays(today(), 14)}" required></label></div>
      <label class="check"><input type="checkbox" name="hours"><span>Удобны только определённые часы</span></label>
      <div class="two" id="hrs" hidden><label>${tr('Начало')}${timeField('09:00', tr('Начало'), 'a')}</label><label>${tr('Конец')}${timeField('18:00', tr('Конец'), 'b')}</label></div>
      <label>Длительность, минут<input name="minutes" type="number" min="5" max="240" step="5" value="30" required></label>
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Добавить</button></div>`, {
      onClick: (b, close) => {
        if (who.click(b)) return;
        run(b, async () => {
          const f = $('form', d), e = f.elements, on = e.hours.checked; if (!who.ready()) return;
          if (!f.reportValidity()) return;
          await post(U, { patientId: await who.id(f), doctorId: e.doctor.value || null, branchId: e.branch ? e.branch.value || null : branches[0].id, service: e.service.value.trim(), minutes: +e.minutes.value, from: e.from.value, till: e.till.value,
            ...(on ? { fromMin: min(timeOf(e.a)), toMin: min(timeOf(e.b)) } : {}) });
          close(); toast(tr('Пациент добавлен в лист ожидания')); await load();
        });
      }, onClose: () => { $('#dlg').onchange = null; } });
    d.onchange = (e) => {
      if (e.target.name === 'hours') $('#hrs', d).hidden = !e.target.checked;
      if (e.target.name === 'service') { const s = services.find((x) => x.name === e.target.value.trim()); if (s) $('[name=minutes]', d).value = s.minutes; }
    };
    const who = patientPicker(d, patient, can('patients'));
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const w = list.find((x) => x.id === (b.dataset.book || b.dataset.off));
    if ('new' in b.dataset) run(b, () => add());
    if (b.dataset.book) { const s = spot(w.offer); go('board', { branch: w.offer.branchId, day: s.day, patient: w.patient, slot: { doctorId: w.offer.doctorId, roomId: w.offer.roomId, time: hm(s.min), minutes: w.minutes, service: w.service } }); }
    if (b.dataset.off) confirmDialog(tr('Убрать из листа ожидания?'), w.patient.name, tr('Убрать'), async () => { await post(`${U}/${w.id}/remove`); await load(); });
  };
  await load();
  if (arg?.patient && edit) run(null, () => add(arg.patient));
  return watch(alive, load);
}
