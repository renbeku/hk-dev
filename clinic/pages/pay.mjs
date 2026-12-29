// Зарплаты и расходы: месяц по людям и отчёт. Считает всё сервер, суммы в сотых долях. Чьи оклады видны, решает он же (server/src/routes/clinic-pay.js).
import { $, dialog, draw, empty, get, getBranches, html, inPlace, loading, money, place, plural, post, run, tag, toast } from '../core.mjs';
import { POST, ROLE, workOf } from '../perms.mjs';
import { center, monthText, tr, word } from '../i18n.mjs';
import { writeXlsx } from '../xlsx.mjs';

export const cash = (amount, currency) => money(amount / 100, currency);
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
/** Месяцы от first до now, новые сверху. */
export function months(first, now) {
  const out = []; for (let m = now; m >= first; ) { out.push(m); const [y, n] = m.split('-').map(Number); m = n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`; }
  return out;
}
export const monthSelect = (list, value, name = 'month') => html`<select name="${name}" aria-label="Месяц">${list.map((m) => html`<option value="${m}" ${m === value ? 'selected' : ''}>${cap(monthText(m))}</option>`)}</select>`;
const lines = (list, f) => list.map((x) => html`<span class="sum">${f(x)}</span>`);
const people = (n) => plural(n, tr('человек'), tr('человека'), tr('человек'));
/** Год назад от месяца now: дальше кабинет не показывает, для старых месяцев есть страница человека. */
const yearAgo = (now) => `${now.slice(0, 4) - 1}${now.slice(4)}`;

export async function salaries(box, { alive, month, setMonth, open }) {
  let d = null;
  async function load() { const x = await get(inPlace('/app/clinic/pay' + (month ? '?month=' + month : ''))); if (alive()) { d = x; month = x.month; setMonth(month); render(); } }
  const note = (p) => (p.stale.length ? tag(tr('Оклад изменился'), 'red') : p.due.length ? tag(tr('Не начислено'), 'blue') : !p.rates.length && !p.over && !p.sums.length ? tag(tr('Оклад не задан')) : null);
  function total(k) { const o = {}; for (const p of d.people) for (const s of p.sums) o[s.currency] = (o[s.currency] || 0) + s[k]; const l = Object.entries(o); return l.length ? lines(l, ([c, v]) => cash(v, c)) : cash(0, d.currency); }
  function render() {
    const tile = (t, k, sub) => html`<div class="card tile"><b>${total(k)}</b><span>${t}</span><small>${sub}</small></div>`;
    draw(box, html`<div class="bar">${monthSelect(months(d.first, d.now), month)}${d.due.length > 0 && html`<div class="tools"><button class="btn primary" data-accrue>Начислить оклады</button></div>`}</div>
      <div class="tiles-box"><div class="tiles">${tile(tr('Начислено'), 'accrued', tr('оклады и премии без удержаний'))}${tile(tr('Выплачено'), 'paid', cap(monthText(month)))}${tile(tr('Осталось выплатить'), 'left', tr('вместе с прошлыми месяцами'))}</div></div>
      ${!d.whole && html`<p class="muted small">Здесь люди ваших филиалов. Оклады владельца, управляющих и ваш собственный видит только владелец.</p>`}
      <section class="card table-wrap">${d.people.length ? html`<table class="list people money"><thead><tr><th>ФИО</th><th>Оклад</th><th>Начислено</th><th>Выплачено</th><th>Осталось</th><th></th></tr></thead><tbody>${d.people.map((p) => html`<tr data-key="${p.key}"><td><button class="link" data-key="${p.key}">${p.name}</button><small>${[workOf(p), p.over && tr('уволен')].filter(Boolean).join(', ')}</small></td>
        <td>${lines(p.rates, (r) => cash(r.amount, r.currency))}</td><td>${lines(p.sums, (s) => cash(s.accrued, s.currency))}</td><td>${lines(p.sums, (s) => cash(s.paid, s.currency))}</td><td>${lines(p.sums, (s) => cash(s.left, s.currency))}</td><td>${note(p)}</td></tr>`)}</tbody></table>` : empty(tr('Здесь пока никого нет'))}</section>`);
  }
  function accrue() {
    const m = month, name = monthText(m);
    dialog(tr('Начислить оклады?'), html`<p>${tr`За ${name}: ${people(d.count)}, всего ${d.due.map((x) => cash(x.amount, x.currency)).join(' + ')}.`}</p><p class="muted">Кого приняли, уволили или кому сменили оклад посреди месяца, тому посчитано по дням. Кому уже начислено, второй раз не начислится.</p>
      ${m === d.now && html`<p class="muted">Месяц ещё идёт. Если до его конца будут изменения, начисление можно отменить и сделать заново.</p>`}<div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="ok">Начислить</button></div>`, {
      onClick: (b, close) => run(b, async () => {
        try { const r = await post('/app/clinic/pay/accrue', { month: m, ...(place() ? { branch: place() } : {}), expect: d.due }); toast(tr`Начислено: ${people(r.count)}`); }
        catch (e) { if (['pay_changed', 'nothing_due'].includes(e.code)) { close(); await load(); } throw e; }
        close(); await load();
      }) });
  }
  box.onchange = (e) => { if (e.target.name === 'month') { month = e.target.value; run(null, load); } };
  box.onclick = (e) => { if (e.target.closest('[data-accrue]')) return accrue(); const r = e.target.closest('[data-key]'); if (r) open(r.dataset.key); };
  await load();
}

/** Должность в отчёте: код из списка или то, что записано у человека. */
const jobName = (id) => (!id ? tr('Без должности') : id === '#doctor' ? tr('Врач') : id === '#owner' ? ROLE.owner : id[0] === '#' ? POST[id.slice(1)] || id.slice(1) : word(id));
export async function costs(box, { alive, month, setMonth }) {
  const branches = await getBranches(); let d = null;
  async function load() { const x = await get(inPlace('/app/clinic/pay/report' + (month ? '?month=' + month : ''))); if (alive()) { d = x; month = x.month; setMonth(month); render(); } }
  const diff = (x) => (x.amount === x.before ? tr('без изменений') : !x.before ? tr('в прошлом месяце не было') : x.amount > x.before ? tr`больше на ${cash(x.amount - x.before, x.currency)}` : tr`меньше на ${cash(x.before - x.amount, x.currency)}`);
  const cuts = () => [branches.length > 1 && [tr('Филиалы'), d.branches, (x) => word(x.name)], center && [tr('Отделения'), d.departments, (x) => (x.name ? [x.name, branches.length > 1 && word(branches.find((b) => b.id === x.branchId)?.name)].filter(Boolean).join(', ') : tr('Без отделения'))], [tr('Должности'), d.positions, (x) => jobName(x.id)]].filter(Boolean);
  function render() {
    const table = ([t, list, name]) => html`<section class="card table-wrap"><h2>${t}</h2><table class="list money"><thead><tr><th>Название</th><th>Этот месяц</th><th>Прошлый месяц</th><th>Разница</th></tr></thead><tbody>${list.map((x) => html`<tr><td>${name(x)}</td><td>${cash(x.amount, x.currency)}</td><td>${cash(x.before, x.currency)}</td><td>${diff(x)}</td></tr>`)}</tbody></table></section>`;
    draw(box, html`<div class="bar">${monthSelect(months(yearAgo(d.now), d.now), month)}${d.total.length > 0 && html`<div class="tools"><button class="btn" data-file>Скачать в Excel</button></div>`}</div>
      ${d.total.length ? html`<div class="tiles-box"><div class="tiles">${d.total.map((x) => html`<div class="card tile"><b>${cash(x.amount, x.currency)}</b><span>Расходы на персонал</span><small>${diff(x)}</small></div>`)}${d.paid.map((x) => html`<div class="card tile"><b>${cash(x.amount, x.currency)}</b><span>Выплачено</span><small>${tr`в прошлом месяце ${cash(x.before, x.currency)}`}</small></div>`)}</div></div>${cuts().map(table)}` : html`<section class="card">${empty(tr('За этот и прошлый месяц начислений нет. Задайте оклады и начислите их на вкладке «Зарплаты»'))}</section>`}
      ${!d.whole && html`<p class="muted small">Без окладов владельца, управляющих и вашего собственного.</p>`}<p class="muted small">Расходы это оклады и премии без удержаний. Налоги программа не считает и бухгалтерию не заменяет.</p>`);
  }
  async function file() {
    const p = await get(inPlace('/app/clinic/pay?month=' + month)), n = (v) => v / 100, rows = [[tr('Расходы на персонал'), cap(monthText(month))], []];
    for (const [t, list, name] of [[tr('Итого'), d.total, () => tr('Все')], ...cuts()]) rows.push([t, tr('Валюта'), tr('Этот месяц'), tr('Прошлый месяц')], ...list.map((x) => [name(x), x.currency, n(x.amount), n(x.before)]), []);
    rows.push([tr('ФИО'), tr('Валюта'), tr('Должность'), tr('Оклад начислен'), tr('Премии'), tr('Удержания'), tr('Выплачено'), tr('Долг прошлых месяцев'), tr('Осталось')], ...p.people.flatMap((x) => x.sums.map((s) => [x.name, s.currency, workOf(x), n(s.base), n(s.bonus), n(s.deduction), n(s.paid), n(s.before), n(s.left)])));
    const a = document.createElement('a'); a.href = URL.createObjectURL(writeXlsx(rows, { sheet: tr('Расходы'), widths: [34, 12, 24, 18, 14, 14, 14, 20, 14] })); a.download = `healkap-staff-${month}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  }
  box.onchange = (e) => { if (e.target.name === 'month') { month = e.target.value; run(null, load); } };
  box.onclick = (e) => { const b = e.target.closest('[data-file]'); if (b) run(b, file); };
  await load();
}
