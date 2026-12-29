import { $, clock, dayLong, draw, empty, get, html, inPlace, loading, localDay, place, plural, setTz, when } from '../core.mjs';
import { LAB, LANG, center, has, serviceText, tr } from '../i18n.mjs';
import { nameIn } from '../appts.mjs';
import { askCount, loadAsks, loadWaiting } from '../asks.mjs';
import { day } from '../member.mjs';
import { skipTeam, teamCard, teamSkipped, teamSteps } from '../team.mjs';

export default async function (el, { me, can, go, alive, openNotice }) {
  draw(el, loading);
  const s = await get('/app/schedule'); setTz(s.tz);
  const branches = me.branches || [], one = place();
  const [cal, chats, sales, links, notes] = await Promise.all([can('general') ? get(`/app/schedule/calendar?from=${s.today}&days=7`) : null, can('chats') ? get('/app/chats') : [], can('orders') ? get(inPlace('/app/sales')) : { orders: [] }, has('doctors') ? get('/app/workplaces') : { links: [] }, can('notices') ? get('/app/notifications?lang=' + LANG) : null]);
  // Записи к врачам есть только у сотрудников: у общего входа этого раздела нет.
  const ahead = me.member && has('booking') && can('appts.view') ? (await get(`/app/clinic/appts?from=${s.today}&days=7`)).appts.map(nameIn).filter((a) => a.status !== 'cancelled' && (!one || a.branchId === one)) : null, seen = ahead && ahead.filter((a) => localDay(a.at) === s.today), asked = seen && has('doctors') ? (await loadAsks()).length : 0, waiting = seen && can('appts.manage') ? (await loadWaiting()).length : 0;
  // Владельцу, пока команда не собрана: с чего начать. Отложить можно, те же шаги остаются в «Сотрудниках».
  const team = me.member?.role === 'owner' && !teamSkipped() ? teamSteps(...await Promise.all([get('/app/clinic/members'), center ? get('/app/clinic/departments').then((d) => d.departments) : [], branches])) : [];
  // О сроке лицензии напоминаем за месяц: сервер присылает дату владельцу и управляющему.
  const till = me.clinic?.licenseUntil, days = till ? Math.round((Date.parse(till) - Date.parse(s.today)) / 864e5) : null;
  if (team.length && team.every((x) => x[2])) { skipTeam(); team.length = 0; }
  if (!alive()) return;
  const today = cal?.days[0] || { slots: [] }, appts = (d) => d.slots.filter((x) => x.status === 'booked');
  const now = Date.now(), list = appts(today);
  // На приёме сегодня: и записи к врачам, и записи к самому медцентру из общего графика.
  const visits = [...list.map((x) => ({ at: x.at, t: x.t, patient: x.appt.patient, service: x.appt.service, minutes: x.appt.minutes })), ...(seen || []).filter((a) => a.status !== 'no_show').map((a) => ({ ...a, t: clock(a.at) }))].sort((x, y) => new Date(x.at) - new Date(y.at));
  const next = visits.find((x) => +new Date(x.at) + x.minutes * 60000 > now && x.status !== 'done');
  const week = (cal?.days || []).reduce((n, d) => n + appts(d).length, 0), free = today.slots.filter((x) => x.status === 'free').length;
  const unread = chats.reduce((n, c) => n + c.unread, 0), fresh = sales.orders.filter((o) => o.status === 'new').length;
  const asks = links.links.filter((l) => l.status === 'awaiting' && !l.mine).length;
  const tile = (n, t, sub, to) => html`<button class="card tile" data-go="${to}"><b>${n}</b><span>${t}</span><small>${sub}</small></button>`;
  draw(el, html`<header class="head"><div><h1>${me.name}</h1><p class="muted cap">${dayLong(s.today)}</p>${me.member?.acting && html`<p class="muted small">${tr`Вы замещаете: ${me.member.acting.name}, до ${day(me.member.acting.until)} включительно`}</p>`}</div></header>${team.length > 0 && teamCard(team, true)}
    <div class="tiles-box"><div class="tiles">${(seen || cal) && html`${tile((seen?.length || 0) + list.length, tr('Записей сегодня'), seen ? (LAB ? tr('на анализы') : tr('ко всем врачам')) : plural(free, tr('свободное окно'), tr('свободных окна'), tr('свободных окон')), 'board')}${tile((ahead?.length || 0) + week, tr('Записей за 7 дней'), tr('считая сегодня'), 'board')}`}${can('chats') && tile(unread, tr('Новых сообщений'), plural(chats.length, tr('переписка'), tr('переписки'), tr('переписок')), 'chats')}${can('orders') && tile(fresh, tr('Новых заказов'), tr('ждут подтверждения'), 'orders')}</div></div>
    ${days !== null && days <= 30 && html`<div class="card banner"><span>${days < 0 ? tr`Срок лицензии закончился ${day(till)}. Отправьте в HealKap новую` : tr`Лицензия действует до ${day(till)}. Заранее отправьте в HealKap новую`}</span></div>`}
    ${waiting > 0 && html`<button class="card banner" data-go="board">${plural(waiting, tr('запись ждёт вашего подтверждения'), tr('записи ждут вашего подтверждения'), tr('записей ждут вашего подтверждения'))}</button>`}
    ${asked > 0 && html`<button class="card banner" data-go="board">${askCount(asked)}</button>`}
    ${asks > 0 && can('doctors.manage') && html`<button class="card banner" data-go="doctors">${plural(asks, tr('врач указал'), tr('врача указали'), tr('врачей указали'))} ваш медцентр местом работы. Подтвердите или отклоните</button>`}
    ${seen && branches.length > 1 && !one && html`<section class="card"><h2>Филиалы сегодня</h2><ul class="rows">${branches.map((b) => { const n = seen.filter((a) => a.branchId === b.id); return html`<li><button data-open data-branch="${b.id}"><div><b>${b.name}</b>${!LAB && html`<small>${tr`Врачей с записями: ${new Set(n.map((a) => a.doctorId)).size}`}</small>`}</div><span class="tag">${plural(n.length, tr('запись'), tr('записи'), tr('записей'))}</span></button></li>`; })}</ul></section>`}
    <div class="cols">${(cal || seen) && html`<section class="card"><h2>Сегодня на приёме</h2>${visits.length ? html`<ul class="rows">${visits.map((x) => html`<li class="${x === next ? 'now' : ''}"><b class="time">${x.t}</b><div><b>${x.patient}</b><small>${serviceText(x.service) || tr('Приём')}, ${x.minutes} мин</small>${x.doctor && !LAB && html`<small>${x.doctor}</small>`}</div></li>`)}</ul>` : empty(cal && today.off && !seen ? tr('Сегодня выходной') : tr('На сегодня записей нет'))}</section>`}
    ${notes && html`<section class="card"><h2>Последние события</h2>${notes.items.length ? html`<ul class="rows">${notes.items.slice(0, 7).map((n) => html`<li><button data-open="${n.open || ''}"><div><b>${n.title}</b><small>${n.body}</small></div><small>${when(n.at)}</small></button></li>`)}</ul>` : empty(tr('Событий пока нет'))}</section>`}</div>`);
  el.onclick = (e) => {
    const step = e.target.closest('[data-step]'), later = e.target.closest('[data-later]');
    if (step) return go('staff', step.dataset.step); if (later) { skipTeam(); return later.closest('.team').remove(); }
    const br = e.target.closest('[data-branch]'); if (br) return go('board', { branch: br.dataset.branch, open: true });
    const b = e.target.closest('[data-go]'), o = e.target.closest('[data-open]');
    if (b) go(b.dataset.go); else if (o) openNotice(o.dataset.open);
  };
  // После полуночи и при новых записях главная обновляется сама.
  const t = setInterval(() => { if (!$('#dlg').open) go('home'); }, 120000);
  return () => clearInterval(t);
}
