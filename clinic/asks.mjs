// Что ждёт ответа филиала: записи пациентов из приложения и просьбы врачей (перенести запись; окна и дни, которые врач закрыл раньше).
import { api, confirmDialog, dayShort, get, html, inPlace, plural, post, run, toast } from './core.mjs';
import { hm, local } from './day.mjs';
import { serviceText, tr } from './i18n.mjs';

export const loadAsks = () => get(inPlace('/app/clinic/asks'));
const at = (iso, tz) => { const l = local(iso, tz); return `${dayShort(l.day)}, ${hm(l.min)}`; };
const what = (k) => (k.kind === 'move' ? tr`${k.appt.patient}: ${at(k.appt.at, k.tz)}. Просит перенести на ${at(k.at, k.tz)}` : k.kind === 'window' ? tr`Закрыто время: ${at(k.at, k.tz)}` : tr`Закрыт день: ${dayShort(k.day)}`);
/** Карточка с просьбами. Кнопки только у того, кто ведёт записи. */
export const asksCard = (list, branches, edit) => list.length > 0 && html`<section class="card asks"><h2>Просьбы врачей</h2><p class="muted small">Врач просил не записывать к нему в это время. Часы приёма он сам больше не меняет, поставьте их в разделе «Врачи»</p><ul class="rows waits">${list.map((k) => html`<li><div><b>${k.doctor}</b><small>${what(k)}</small>${branches.length > 1 && html`<small>${branches.find((b) => b.id === k.branchId)?.name}</small>`}${k.left > 0 && html`<span class="tag red">${tr`Осталось записей: ${k.left}`}</span>`}</div>
  ${edit && html`<div class="acts">${k.kind === 'move' ? html`<button class="btn small primary" data-ask="${k.id}" data-do="move">Перенести</button><button class="btn small" data-ask="${k.id}" data-do="keep">Оставить как есть</button>` : html`<button class="btn small" data-ask="${k.id}" data-do="day">Открыть день</button><button class="btn small" data-ask="${k.id}" data-do="seen">Понятно</button>`}</div>`}</li>`)}</ul></section>`;
/** Нажатие в карточке. show(day, branchId) открывает день в расписании, done перечитывает раздел. */
export async function onAsk(list, d, { show, done }) {
  const k = list.find((x) => x.id === d.ask); if (!k) return;
  const close = async (text) => { await post(`/app/clinic/asks/${k.id}/close`); toast(text); await done(); };
  if (d.do === 'day') return show(k.day, k.branchId);
  if (d.do === 'seen') return close(tr('Убрано из списка'));
  if (d.do === 'keep') return confirmDialog(tr('Оставить прежнее время?'), tr`${k.doctor} получит уведомление, что запись не перенесена.`, tr('Оставить'), () => close(tr('Время записи прежнее')), { danger: false });
  confirmDialog(tr('Перенести запись?'), `${k.appt.patient}, ${k.doctor}: ${at(k.appt.at, k.tz)} → ${at(k.at, k.tz)}. ${tr('Пациент с аккаунтом HealKap получит уведомление.')}`, tr('Перенести'), async () => {
    await api('PATCH', '/app/clinic/appts/' + k.appt.id, { v: k.appt.v, at: k.at, ...(k.branchId === k.appt.branchId ? {} : { branchId: k.branchId }), reason: tr('Просьба врача') });
    toast(tr('Запись перенесена')); await done();
  }, { danger: false });
}
export const askCount = (n) => plural(n, tr('просьба врача'), tr('просьбы врачей'), tr('просьб врачей'));

/** Записи из приложения: пока их не подтвердили, время занято, а врач о них не знает. */
export const loadWaiting = () => get(inPlace('/app/clinic/appts/waiting'));
export const waitingCard = (list, branches, edit) => list.length > 0 && html`<section class="card asks"><h2>Ждут подтверждения</h2><p class="muted small">Время уже занято. Врач увидит запись после подтверждения, пациент получит уведомление. Без ответа запись отменится через 15 минут после начала приёма</p><ul class="rows waits">${list.map((a) => html`<li><div><b>${at(a.at, a.tz)}, ${a.patient}</b><small>${[a.doctor, serviceText(a.service)].filter(Boolean).join(', ')}</small>${branches.length > 1 && html`<small>${branches.find((b) => b.id === a.branchId)?.name}</small>`}</div>
  ${edit && html`<div class="acts"><button class="btn small primary" data-yes="${a.id}">Подтвердить</button><button class="btn small" data-id="${a.id}">Открыть</button></div>`}</li>`)}</ul></section>`;
export const confirmWait = (b, list, done) => run(b, async () => {
  const a = list.find((x) => x.id === b.dataset.yes);
  try { await post(`/app/clinic/appts/${a.id}/status`, { v: a.v, status: 'confirmed' }); toast(tr('Запись подтверждена')); } finally { await done(); }
});
