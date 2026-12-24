import { $, dayLong, draw, empty, get, html, loading, plural, setTz, when } from '../core.mjs';

export default async function (el, { me, go, alive, openNotice }) {
  draw(el, loading);
  const s = await get('/app/schedule'); setTz(s.tz);
  const [cal, chats, sales, links, notes] = await Promise.all([get(`/app/schedule/calendar?from=${s.today}&days=7`), get('/app/chats'), get('/app/sales'), get('/app/workplaces'), get('/app/notifications')]);
  if (!alive()) return;
  const today = cal.days[0], appts = (d) => d.slots.filter((x) => x.status === 'booked');
  const now = Date.now(), list = appts(today), next = list.find((x) => +new Date(x.at) + x.appt.minutes * 60000 > now);
  const week = cal.days.reduce((n, d) => n + appts(d).length, 0), free = today.slots.filter((x) => x.status === 'free').length;
  const unread = chats.reduce((n, c) => n + c.unread, 0), fresh = sales.orders.filter((o) => o.status === 'new').length;
  const asks = links.links.filter((l) => l.status === 'awaiting' && !l.mine).length;
  const tile = (n, t, sub, to) => html`<button class="card tile" data-go="${to}"><b>${n}</b><span>${t}</span><small>${sub}</small></button>`;
  draw(el, html`<header class="head"><div><h1>${me.name}</h1><p class="muted cap">${dayLong(s.today)}</p></div></header>
    <div class="tiles">${tile(list.length, 'Записей сегодня', plural(free, 'свободное окно', 'свободных окна', 'свободных окон'), 'calendar')}${tile(week, 'Записей за 7 дней', 'считая сегодня', 'calendar')}${tile(unread, 'Новых сообщений', plural(chats.length, 'переписка', 'переписки', 'переписок'), 'chats')}${tile(fresh, 'Новых заказов', 'ждут подтверждения', 'orders')}</div>
    ${asks > 0 && html`<button class="card banner" data-go="doctors">${plural(asks, 'врач указал', 'врача указали', 'врачей указали')} ваш медцентр местом работы. Подтвердите или отклоните</button>`}
    <div class="cols"><section class="card"><h2>Сегодня на приёме</h2>${list.length ? html`<ul class="rows">${list.map((x) => html`<li class="${x === next ? 'now' : ''}"><b class="time">${x.t}</b><div><b>${x.appt.patient}</b><small>${x.appt.service || 'Приём'}, ${x.appt.minutes} мин</small></div></li>`)}</ul>` : empty(today.off ? 'Сегодня выходной' : 'На сегодня записей нет')}</section>
    <section class="card"><h2>Последние события</h2>${notes.items.length ? html`<ul class="rows">${notes.items.slice(0, 7).map((n) => html`<li><button data-open="${n.open || ''}"><div><b>${n.title}</b><small>${n.body}</small></div><small>${when(n.at)}</small></button></li>`)}</ul>` : empty('Событий пока нет')}</section></div>`);
  el.onclick = (e) => {
    const b = e.target.closest('[data-go]'), o = e.target.closest('[data-open]');
    if (b) go(b.dataset.go); else if (o) openNotice(o.dataset.open);
  };
  // После полуночи и при новых записях главная обновляется сама.
  const t = setInterval(() => { if (!$('#dlg').open) go('home'); }, 120000);
  return () => clearInterval(t);
}
