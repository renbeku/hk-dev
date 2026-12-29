// Статистика: блок «Товары HealMarket» со своей выгрузкой в Excel. Считает сервер (server/src/routes/clinic-stats-goods.js), имён покупателей здесь нет.
import { draw, empty, errText, get, html, inPlace, loading, money, run } from '../core.mjs';
import { tr } from '../i18n.mjs';
import { saveXlsx } from './stats.mjs';

const NAME = { orders: tr('Заказы'), done: tr('Выполнены'), cancelled: tr('Отменены') }, KEYS = Object.keys(NAME), SHOWN = 10;
const dots = (day) => day.split('-').reverse().join('.');

/** Нарисовать блок в box за тот же период, что и статистика учреждения. alive: страница и период ещё те же. */
export async function goodsStats(box, { alive, can, from, to }) {
  draw(box, html`<h2>Товары HealMarket</h2>${loading}`);
  let d; try { d = await get(inPlace(`/app/clinic/stats/goods?from=${from}&to=${to}`)); } catch (e) { if (alive()) draw(box, html`<h2>Товары HealMarket</h2><p class="error" role="alert">${errText(e)}</p>`); return; }
  if (!alive()) return;
  const was = (a, b) => (a === b ? tr('как в прошлом периоде') : tr`в прошлом периоде ${b}`);
  const tile = (n, label, sub) => html`<div class="card tile"><b>${n}</b><span>${label}</span><small>${sub}</small></div>`;
  const more = d.top.length > SHOWN;
  draw(box, html`<div class="bar"><h2>Товары HealMarket</h2><div class="tools"><button class="btn" data-goods-file>Скачать в Excel</button></div></div>
    <div class="tiles-box"><div class="tiles">${d.sums.map((s) => tile(money(s.amount, s.currency), tr('Продано на сумму'), was(...[s.amount, s.before].map((n) => money(n, s.currency).replace(/ /g, '\u00a0')))))}
      ${KEYS.map((k) => tile(d.total[k], NAME[k], was(d.total[k], d.before[k])))}${tile(d.onSale, tr('Товаров в продаже'), d.outOfStock ? tr`нет в наличии: ${d.outOfStock}` : tr('все в наличии'))}</div></div>
    ${d.top.length ? html`<div class="stat-table"><table class="list money"><thead><tr><th>Что покупают</th><th>Штук</th><th>Заказы</th><th>Сумма</th></tr></thead><tbody>${d.top.slice(0, SHOWN).map((x) => html`<tr><td>${x.title}</td><td>${x.qty}</td><td>${x.orders}</td><td>${money(x.amount, x.currency)}</td></tr>`)}</tbody></table></div>` : empty(tr('Выполненных заказов за этот период нет'))}
    ${more && html`<p class="muted small">Здесь первые 10 товаров, остальные в файле Excel.</p>`}
    ${!d.whole && html`<p class="muted small">${can('owner') ? tr('Здесь заказы с самовывозом из выбранного филиала. Доставка видна в «Все филиалы».') : tr('Здесь заказы с самовывозом из вашего филиала. Доставку всех филиалов видит владелец.')}</p>`}
    <p class="muted small">Сумма и список считаются по выполненным заказам.</p>`);
  const file = () => {
    const rows = [[tr('Товары HealMarket')], [tr('Период'), dots(d.from), dots(d.to)], [], [tr('Показатель'), tr('Этот период'), tr('Прошлый период')],
      ...KEYS.map((k) => [NAME[k], d.total[k], d.before[k]]), ...d.sums.map((s) => [`${tr('Продано на сумму')}, ${s.currency}`, s.amount, s.before]), [tr('Товаров в продаже'), d.onSale], [tr('Нет в наличии'), d.outOfStock], []];
    if (d.top.length) rows.push([tr('Товар'), tr('Штук'), tr('Заказы'), tr('Сумма'), tr('Валюта')], ...d.top.map((x) => [x.title, x.qty, x.orders, x.amount, x.currency]), []);
    rows.push([tr('День'), ...KEYS.map((k) => NAME[k])], ...d.days.map((x) => [dots(x.day), ...KEYS.map((k) => x[k])]));
    saveXlsx(rows, `healkap-goods-${d.from}-${d.to}.xlsx`, tr('Товары'), [40, 18, 18, 18, 12]);
  };
  box.onclick = (e) => { const b = e.target.closest('[data-goods-file]'); if (b) run(b, async () => file()); };
}
