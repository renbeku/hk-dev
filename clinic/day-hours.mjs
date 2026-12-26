// День медцентра: список записей с печатью, выходной и часы в отдельный день. Общее для раздела «Запись» у сотрудника и общего входа.
import { $, confirmDialog, dayLong, dayShort, dialog, empty, html, icon, plural, post, putJson, run, timeField, timeOf, toast } from './core.mjs';
import { warnOutside } from './doctor-hours.mjs';
import { serviceText, tr } from './i18n.mjs';

/** d: день из /app/schedule/calendar или { day }, если часы медцентра сотруднику закрыты. list: [{ t, patient, service, doctor, place }]. edit: можно ли менять часы. note: пояснение к часам. count: сколько записей в этот день во всём медцентре, если список показывает не все. */
export function openDay(d, list, { edit, go, load, note, count = list.length }) {
  const docs = list.some((x) => x.doctor), save = (b, close, fn, text) => run(b, async () => { const r = await fn(); await load(); close(); toast(text); warnOutside(r, go); });
  dialog(dayLong(d.day), html`<div id="print"><img class="print-only print-logo" src="/assets/icons/logo-dark.svg" alt="HealKap"><h2 class="print-only">${dayLong(d.day)}</h2>${list.length ? html`<table class="list"><thead><tr><th>Время</th>${docs && html`<th>Врач</th>`}<th>Пациент</th><th>Услуга</th></tr></thead><tbody>${list.map((x) => html`<tr><td>${x.t}</td>${docs && html`<td>${x.doctor}${x.place && html`<small>${x.place}</small>`}</td>`}<td>${x.patient}</td><td>${serviceText(x.service) || tr('Приём')}</td></tr>`)}</tbody></table>` : empty(d.off ? tr('Выходной') : tr('Записей нет'))}</div>
    ${edit && html`<fieldset class="hours"><legend>Часы в этот день</legend><label>С${timeField(d.special?.ranges?.[0]?.[0] || '09:00', tr('Начало'), 'a')}</label><label>До${timeField(d.special?.ranges?.at(-1)?.[1] || '18:00', tr('Конец'), 'b')}</label><button type="button" class="btn" data-k="hours">Задать часы</button></fieldset>${note && html`<p class="muted small">${note}</p>`}`}
    <div class="actions">${list.length > 0 && html`<button type="button" class="btn" data-k="print">${icon('print')}Печать</button>`}${edit && d.special && html`<button type="button" class="btn" data-k="reset">Как обычно</button>`}${edit && !d.off && html`<button type="button" class="btn" data-k="off">Сделать выходным</button>`}</div>`,
  { onClick: (b, close, dlg) => {
    const k = b.dataset.k;
    if (k === 'print') return window.print();
    if (k === 'reset') return save(b, close, () => post(`/app/schedule/days/${d.day}/reset`), tr('День снова по обычному графику'));
    if (k === 'hours') return save(b, close, () => putJson(`/app/schedule/days/${d.day}`, { off: false, ranges: [[timeOf($('[name=a]', dlg)), timeOf($('[name=b]', dlg))]] }), tr('Часы на этот день сохранены'));
    const off = () => putJson(`/app/schedule/days/${d.day}`, { off: true });
    confirmDialog(tr('Сделать день выходным?'), [count ? tr`На этот день уже есть ${plural(count, tr('запись'), tr('записи'), tr('записей'))}. Они останутся, отменить их нужно отдельно. Новых записей не будет.` : tr('Новых записей на этот день не будет.'), note && note + '.'].filter(Boolean).join(' '), tr('Сделать выходным'), async () => { const r = await off(); await load(); toast(tr('День стал выходным')); setTimeout(() => warnOutside(r, go)); }, { danger: false });
  }, wide: true });
}

/** Запись в сам медцентр, без врача. Новых таких нет, пациент выбирает врача, но прежние нужно видеть и уметь отменить. */
export function openOwn(day, x, { manage, load }) {
  dialog(tr('Запись на приём'), html`<dl><dt>Пациент</dt><dd>${x.appt.patient}</dd><dt>Когда</dt><dd class="cap">${dayLong(day)}, ${x.t}</dd><dt>Длительность</dt><dd>${x.appt.minutes} мин</dd><dt>Услуга</dt><dd>${serviceText(x.appt.service) || tr('Приём')}</dd></dl>
    <div class="actions"><button type="button" class="btn" data-k="close">Закрыть</button>${+new Date(x.at) >= Date.now() && manage && html`<button type="button" class="btn danger" data-k="cancel">Отменить запись</button>`}</div>`,
  { onClick: () => confirmDialog(tr('Отменить запись?'), tr`${x.appt.patient}, ${dayShort(day)}, ${x.t}. Пациент получит уведомление. Вернуть запись сможет только он сам.`, tr('Отменить запись'),
    async () => { await post(`/app/appointments/${x.appt.id}/cancel`); toast(tr('Запись отменена')); await load(); }) });
}
