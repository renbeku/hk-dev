// День медцентра: список записей с печатью, выходной и часы в отдельный день. Общее для раздела «Запись» у сотрудника и общего входа.
import { $, $$, confirmDialog, dayLong, dayShort, dialog, empty, html, icon, plural, post, putJson, run, timeField, timeOf, toast } from './core.mjs';
import { warnOutside } from './doctor-hours.mjs';
import { serviceText, tr } from './i18n.mjs';

/** Часы филиалов на этот день: { id, name, off, special, ranges }. list: ответ /app/clinic/branch-hours. */
export const dayIn = (list, day) => list.map((b) => { const s = b.special.find((x) => x.day === day), ranges = s ? s.ranges : b.week[new Date(day + 'T12:00:00Z').getUTCDay()] || []; return { id: b.id, name: b.name, special: s || null, ranges, off: !ranges.length }; });
export const dayText = (x) => (x.off ? tr('Выходной') : x.ranges.map((r) => tr`${r[0]} до ${r[1]}`).join(', '));
/** В каких филиалах меняем день. Если филиал один, спрашивать нечего; если их несколько, человек отмечает сам, чтобы не закрыть лишний. */
export const branchPicks = (list, on = []) => list.length > 1 && html`<fieldset class="where"><legend>В каких филиалах</legend>${list.map((b) => html`<label class="check"><input type="checkbox" name="where" value="${b.id}" ${on.includes(b.id) ? 'checked' : ''}><span>${b.name}, ${dayText(b).toLowerCase()}</span></label>`)}</fieldset>`;
export function pickedBranches(dlg, list) {
  const ids = list.length > 1 ? $$('[name=where]:checked', dlg).map((i) => i.value) : list.map((b) => b.id);
  if (!ids.length) toast(tr('Отметьте, в каких филиалах'));
  return ids;
}
/** Поля часов в отдельный день. special: { ranges }, если они уже стоят. */
export const dayFields = (special) => html`<fieldset class="hours"><legend>Часы в этот день</legend><label>С${timeField(special?.ranges?.[0]?.[0] || '09:00', tr('Начало'), 'a')}</label><label>До${timeField(special?.ranges?.at(-1)?.[1] || '18:00', tr('Конец'), 'b')}</label><button type="button" class="btn" data-k="hours">Задать часы</button></fieldset>`;
/** Изменить день в филиалах. x: { off: true }, { ranges } или { usual: true }. */
export const saveDay = (day, branchIds, x) => putJson('/app/clinic/branch-days/' + day, { branchIds, ...x });

/** d: день из /app/schedule/calendar или { day, off, special }. list: [{ t, patient, service, doctor, place }]. edit: можно ли менять часы. branches: чьи это часы (dayIn); у общего входа выбора филиала нет. count: сколько записей в этот день во всём медцентре, если список показывает не все. */
export function openDay(d, list, { edit, go, load, branches, count = list.length }) {
  const docs = list.some((x) => x.doctor);
  const put = (ids, x) => (branches ? saveDay(d.day, ids, x) : x.usual ? post(`/app/schedule/days/${d.day}/reset`) : putJson(`/app/schedule/days/${d.day}`, { off: !!x.off, ranges: x.ranges || [] }));
  const picked = (dlg) => (branches ? pickedBranches(dlg, branches) : ['']);
  const save = (b, close, dlg, x, text) => { const ids = picked(dlg); if (ids.length) return run(b, async () => { const r = await put(ids, x); await load(); close(); toast(text); warnOutside(r, go); }); };
  dialog(dayLong(d.day), html`<div id="print"><img class="print-only print-logo" src="/assets/icons/logo-dark.svg" alt="HealKap"><h2 class="print-only">${dayLong(d.day)}</h2>${list.length ? html`<table class="list"><thead><tr><th>Время</th>${docs && html`<th>Врач</th>`}<th>Пациент</th><th>Услуга</th></tr></thead><tbody>${list.map((x) => html`<tr><td>${x.t}</td>${docs && html`<td>${x.doctor}${x.place && html`<small>${x.place}</small>`}</td>`}<td>${x.patient}</td><td>${serviceText(x.service) || tr('Приём')}</td></tr>`)}</tbody></table>` : empty(d.off ? tr('Выходной') : tr('Записей нет'))}</div>
    ${edit && [dayFields(d.special), branches && branchPicks(branches)]}
    <div class="actions">${list.length > 0 && html`<button type="button" class="btn" data-k="print">${icon('print')}Печать</button>`}${edit && d.special && html`<button type="button" class="btn" data-k="reset">Как обычно</button>`}${edit && !d.off && html`<button type="button" class="btn" data-k="off">Сделать выходным</button>`}</div>`,
  { onClick: (b, close, dlg) => {
    const k = b.dataset.k;
    if (k === 'print') return window.print();
    if (k === 'reset') return save(b, close, dlg, { usual: true }, tr('День снова по обычному графику'));
    if (k === 'hours') return save(b, close, dlg, { ranges: [[timeOf($('[name=a]', dlg)), timeOf($('[name=b]', dlg))]] }, tr('Часы на этот день сохранены'));
    const ids = picked(dlg); if (!ids.length) return;
    confirmDialog(tr('Сделать день выходным?'), [branches?.length > 1 && branches.filter((x) => ids.includes(x.id)).map((x) => x.name).join(', ') + '.', count ? tr`На этот день уже есть ${plural(count, tr('запись'), tr('записи'), tr('записей'))}. Они останутся, отменить их нужно отдельно. Новых записей не будет.` : tr('Новых записей на этот день не будет.')].filter(Boolean).join(' '), tr('Сделать выходным'), async () => { const r = await put(ids, { off: true }); await load(); toast(tr('День стал выходным')); setTimeout(() => warnOutside(r, go)); }, { danger: false });
  }, wide: true });
}

/** Запись в сам медцентр, без врача. Новых таких нет, пациент выбирает врача, но прежние нужно видеть и уметь отменить. */
export function openOwn(day, x, { manage, load }) {
  dialog(tr('Запись на приём'), html`<dl><dt>Пациент</dt><dd>${x.appt.patient}</dd><dt>Когда</dt><dd class="cap">${dayLong(day)}, ${x.t}</dd><dt>Длительность</dt><dd>${x.appt.minutes} мин</dd><dt>Услуга</dt><dd>${serviceText(x.appt.service) || tr('Приём')}</dd></dl>
    <div class="actions"><button type="button" class="btn" data-k="close">Закрыть</button>${+new Date(x.at) >= Date.now() && manage && html`<button type="button" class="btn danger" data-k="cancel">Отменить запись</button>`}</div>`,
  { onClick: () => confirmDialog(tr('Отменить запись?'), tr`${x.appt.patient}, ${dayShort(day)}, ${x.t}. Пациент получит уведомление. Вернуть запись сможет только он сам.`, tr('Отменить запись'),
    async () => { await post(`/app/appointments/${x.appt.id}/cancel`); toast(tr('Запись отменена')); await load(); }) });
}
