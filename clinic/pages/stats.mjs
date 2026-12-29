// Статистика за период: блок учреждения и блок товаров, у каждого своя выгрузка в Excel. Считает сервер (server/src/routes/clinic-stats.js), имён здесь нет.
import { $, draw, empty, get, html, inPlace, loading, run } from '../core.mjs';
import { tr, word } from '../i18n.mjs';
import { writeXlsx } from '../xlsx.mjs';
import { goodsStats } from './stats-goods.mjs';

/** Что считаем: код с сервера и название. Чего у учреждения нет, того сервер не присылает. */
const NAME = {
  appts: tr('Записи'), done: tr('Состоялись'), cancelled: tr('Отменены'), missed: tr('Не пришли'), app: tr('Записались сами'), patients: tr('Новые пациенты'),
  orders: tr('Заказы'), ordersDone: tr('Заказы выданы'), ordersCancelled: tr('Заказы отменены'), reviews: tr('Отзывы'), chats: tr('Новые переписки'),
};
const PERIODS = [[7, tr('7 дней')], [30, tr('30 дней')], [90, tr('90 дней')], [365, tr('Год')]];
const back = (day, n) => new Date(Date.parse(day) - n * 864e5).toISOString().slice(0, 10);
const dots = (day) => day.split('-').reverse().join('.');
const rating = (x) => (x.reviews ? Math.round((x.stars / x.reviews) * 10) / 10 : '');

/** Сохранить таблицу файлом Excel. rows: первая строка заголовок. */
export function saveXlsx(rows, name, sheet, widths) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(writeXlsx(rows, { sheet, widths })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}

export default async function (el, { me, can, alive }) {
  draw(el, loading);
  let d = null, turn = 0;
  const keys = () => Object.keys(NAME).filter((k) => k in d.total), days = () => Math.round((Date.parse(d.to) - Date.parse(d.from)) / 864e5) + 1;
  async function load(from, to) {
    const my = ++turn, x = await get(inPlace('/app/clinic/stats' + (from ? `?from=${from}&to=${to}` : ''))); if (!alive() || my !== turn) return;
    d = x; render();
  }
  const was = (k) => (d.before[k] === d.total[k] ? tr('как в прошлом периоде') : tr`в прошлом периоде ${d.before[k]}`);
  const tile = (k, sub) => html`<div class="card tile"><b>${d.total[k]}</b><span>${NAME[k]}</span><small>${sub || was(k)}</small></div>`;
  function render() {
    const main = ['appts', 'patients', 'orders', 'reviews', 'chats'].filter((k) => k in d.total), parts = keys().filter((k) => d.branches[0] && k in d.branches[0]);
    const lines = keys().filter((k) => !main.includes(k)), mark = rating(d.total), quick = d.to === d.today && days();
    draw(el, html`<header class="head"><div><h1>Статистика</h1><p class="muted">${tr`С ${dots(d.from)} по ${dots(d.to)}`}</p></div></header>
      <div class="bar"><div class="chips">${PERIODS.map(([n, t]) => html`<button class="chip ${quick === n ? 'on' : ''}" data-days="${n}" aria-pressed="${quick === n}">${t}</button>`)}</div>
        <input type="date" name="from" value="${d.from}" max="${d.to}" aria-label="С какого дня"><input type="date" name="to" value="${d.to}" min="${d.from}" max="${d.today}" aria-label="По какой день"></div>
      <section class="card stat" id="own"><div class="bar"><h2>${me.name}</h2>${keys().length > 0 && html`<div class="tools"><button class="btn" data-file>Скачать в Excel</button></div>`}</div>
        ${main.length > 0 && html`<div class="tiles-box"><div class="tiles">${main.map((k) => tile(k, k === 'reviews' && mark !== '' && tr`средняя оценка ${mark}`))}</div></div>`}
        ${lines.length > 0 && html`<div class="stat-table"><table class="list money"><thead><tr><th>Подробнее</th><th>Этот период</th><th>Прошлый период</th></tr></thead><tbody>${lines.map((k) => html`<tr><td>${NAME[k]}</td><td>${d.total[k]}</td><td>${d.before[k]}</td></tr>`)}</tbody></table></div>`}
        ${d.branches.length > 1 && html`<div class="stat-table"><table class="list money"><thead><tr><th>Филиал</th>${parts.map((k) => html`<th>${NAME[k]}</th>`)}</tr></thead><tbody>${d.branches.map((b) => html`<tr><td>${place(b)}</td>${parts.map((k) => html`<td>${b[k]}</td>`)}</tr>`)}</tbody></table></div>`}
        ${d.branches.length > 1 && d.branches.some((b) => !b.id && b.orders) && html`<p class="muted small">Заказы с доставкой к филиалу не относятся, они в строке «Без филиала».</p>`}
        ${!d.shared && (keys().length ? html`<p class="muted small">${shared()}</p>` : empty(shared()))}
        <p class="muted small">Прошлый период такой же длины и идёт сразу перед выбранным. Имён в статистике и в файле нет.</p></section><section class="card stat" id="goods"></section>`);
    const my = turn; goodsStats($('#goods', el), { can, from: d.from, to: d.to, alive: () => alive() && my === turn });
  }
  const place = (b) => [b.id ? word(b.name) : tr('Без филиала'), b.closed && tr('закрыт')].filter(Boolean).join(', ');
  const shared = () => (can('owner') ? tr('Отзывы и переписка общие для всех филиалов. Чтобы их увидеть, выберите «Все филиалы».') : tr('Отзывы и переписка общие для всех филиалов, их статистику видит владелец.'));
  function file() {
    const ks = keys(), cell = (x, k) => x[k], withMark = (x) => ('reviews' in d.total ? [rating(x)] : []), mark = 'reviews' in d.total ? [tr('Средняя оценка')] : [];
    const rows = [[tr('Статистика'), me.name], [tr('Период'), dots(d.from), dots(d.to)], [], [tr('Показатель'), tr('Этот период'), tr('Прошлый период')], ...ks.map((k) => [NAME[k], d.total[k], d.before[k]]), ...(mark.length ? [[mark[0], rating(d.total), rating(d.before)]] : []), []];
    if (d.branches.length) { const ps = ks.filter((k) => k in d.branches[0]); rows.push([tr('Филиал'), ...ps.map((k) => NAME[k])], ...d.branches.map((b) => [place(b), ...ps.map((k) => cell(b, k))]), []); }
    rows.push([tr('День'), ...ks.map((k) => NAME[k]), ...mark], ...d.days.map((x) => [dots(x.day), ...ks.map((k) => cell(x, k)), ...withMark(x)]));
    saveXlsx(rows, `healkap-stats-${d.from}-${d.to}.xlsx`, tr('Статистика'), [28, ...Array(Math.max(ks.length + 1, 2)).fill(18)]);
  }
  el.onchange = (e) => {
    if (!['from', 'to'].includes(e.target.name) || !e.target.value) return;
    let from = $('[name=from]', el).value, to = $('[name=to]', el).value;
    if (to > d.today) to = d.today; if (from > to) [from, to] = e.target.name === 'from' ? [from > d.today ? d.today : from, from > d.today ? d.today : from] : [to, to];
    if (from < back(to, 365)) { if (e.target.name === 'from') to = back(from, -365); else from = back(to, 365); }   // больше года сервер не считает
    run(null, () => load(from, to));
  };
  el.onclick = (e) => {
    const n = e.target.closest('[data-days]'), f = e.target.closest('[data-file]');
    if (n) run(n, () => load(back(d.today, n.dataset.days - 1), d.today));
    if (f) run(f, async () => file());
  };
  await load();
}
