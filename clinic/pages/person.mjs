// Страница человека из персонала: карточка, оклады по филиалам, начисления и выплаты. Суммы сервер отдаёт только владельцу и управляющему.
import { $, avatar, confirmDialog, dialog, draw, empty, get, getBranches, html, icon, loading, localDay, money, post, run, tag, toast, when } from '../core.mjs';
import { day } from '../member.mjs';
import { personForm } from '../people.mjs';
import { workOf } from '../perms.mjs';
import { has, monthText, tr, word } from '../i18n.mjs';
import { cap, cash, monthSelect, months } from './pay.mjs';

const U = '/app/clinic/people', PAY = '/app/clinic/pay';
const KIND = { accrual: tr('Оклад'), bonus: tr('Премия'), deduction: tr('Удержание'), payout: tr('Выплата'), reversal: tr('Отмена записи') };
const SUM = '[0-9  ]{1,14}([.,][0-9]{1,2})?', cents = (s) => Math.round(Number(s.replace(/\s/g, '').replace(',', '.')) * 100);

export default async function (el, { arg, can, go, alive, me }) {
  draw(el, loading);
  const branches = await getBranches(); let p = null, pay = null, key = arg.person;
  const back = () => go('staff', { tab: arg.tab || 'list', month: arg.month });
  async function load() {
    const [people, x] = await Promise.all([get(U), can('pay') ? get(`${PAY}/person/${key}`).catch((e) => { if (e.status === 404) return null; throw e; }) : null]);
    if (!alive()) return;
    p = people.find((y) => [y.key, 'm:' + y.memberId, 'd:' + y.doctorId].includes(key)); pay = x;
    if (!p) return back();
    render();
  }
  const done = async (text, k) => { if (k) key = k; toast(text); await load(); };
  const branch = (id) => word(branches.find((b) => b.id === id)?.name) || tr('Закрытый филиал'), many = branches.length > 1;

  function render() {
    const info = [[tr('Должность'), workOf(p)], [tr('Отделение'), [...new Set(p.departments)].join(', ')], many && [tr('Филиалы'), p.branchIds.map(branch).join(', ')], [tr('Телефон'), p.phone], [tr('Почта'), p.email], [tr('Работает с'), p.startedOn && day(p.startedOn)], [tr('Последний день'), p.over && p.endedOn && day(p.endedOn)],
      [tr('Вход'), p.kind === 'login' ? tr('Есть вход в кабинет') : p.kind === 'doctor' ? tr('Видит всё в HealKap на телефоне') : tr('Без входа')]].filter((x) => x && x[1]);
    const left = html`<section class="card"><h2>Карточка</h2><dl>${info.map(([t, v]) => html`<dt>${t}</dt><dd>${v}</dd>`)}</dl>
        <div class="actions wrap">${p.edit && !p.over && html`<button class="btn" data-a="dismiss">Уволить</button>`}${p.edit && p.over && html`<button class="btn" data-a="restore">Вернуть</button>`}${can('owner') && p.over && (p.phone || p.email) && html`<button class="btn danger" data-a="erase">Стереть контакты</button>`}${p.kind === 'login' && !p.over && (pay || can('owner')) && html`<button class="btn" data-a="member">Права и вход</button>`}${p.kind === 'doctor' && !p.over && html`<button class="btn" data-a="doctor">График врача</button>`}</div></section>
      ${pay && html`<section class="card"><div class="split"><h2>Оклад в месяц</h2>${!pay.over && html`<button class="btn small" data-a="rate">${pay.log.length ? tr('Изменить') : tr('Задать')}</button>`}</div>
        ${pay.rates.length ? html`<ul class="rows">${pay.rates.map((r) => html`<li><div><b>${cash(r.amount, r.currency)}</b>${many && html`<small>${branch(r.branchId)}</small>`}</div></li>`)}</ul>` : empty(pay.log.length ? tr('Сейчас оклада нет') : tr('Оклад ещё не задан'))}
        ${pay.rates.some((r) => r.currency !== pay.currency) && html`<p class="muted small">${tr`Валюта медцентра сменилась. Оклад остаётся в прежней, пока вы не зададите новый.`}</p>`}
        ${pay.log.length > 0 && html`<details class="log"><summary>Все оклады</summary><ul class="rows">${pay.log.map((r) => html`<li><div><b>${r.amount ? cash(r.amount, r.currency) : tr('Не платим')}</b><small>${[tr`с ${day(r.from)}`, many && branch(r.branchId), r.who].filter(Boolean).join(', ')}</small></div><small>${when(r.ts)}</small></li>`)}</ul></details>`}</section>`}`;
    draw(el, html`<header class="head"><div class="doc-head"><button class="round" data-a="back" aria-label="Назад к персоналу">${icon('left')}</button>${avatar(p.name, p.photo)}<div><h2>${p.name}</h2><p class="muted small">${workOf(p)}</p></div>${p.over && tag(tr('Уволен'))}</div>
      <div class="tools">${p.edit && html`<button class="btn" data-a="edit">Изменить</button>`}${pay && html`<button class="btn primary" data-a="payout">Записать выплату</button>`}</div></header>
      ${pay ? html`<div class="cols"><div>${left}</div><div>${ledger()}</div></div>` : left}`);
  }
  /** Остаток и записи по месяцам. Отменённые остаются в списке. */
  function ledger() {
    const by = new Map(); for (const e of pay.entries) by.set(e.month, [...(by.get(e.month) || []), e]);
    const sign = (e) => (e.kind === 'deduction' ? tr`удержано ${cash(e.amount, e.currency)}` : cash(e.amount, e.currency)), recent = (e) => e.month >= pay.first;
    return html`<section class="card"><div class="split"><h2>Расчёт</h2><div class="tools"><button class="btn small" data-a="bonus">Премия</button><button class="btn small" data-a="deduction">Удержание</button></div></div>
        ${pay.sums.length ? pay.sums.map((s) => html`<dl><dt>Начислено всего</dt><dd>${cash(s.accrued, s.currency)}</dd><dt>Выплачено всего</dt><dd>${cash(s.paid, s.currency)}</dd><dt>${s.left < 0 ? tr('Выплачено вперёд') : tr('Осталось выплатить')}</dt><dd><b>${cash(Math.abs(s.left), s.currency)}</b></dd></dl>`) : empty(tr('Начислений и выплат пока нет'))}</section>
      ${[...by].sort((a, b) => b[0].localeCompare(a[0])).map(([m, list]) => html`<section class="card"><h2>${cap(monthText(m))}</h2><ul class="rows">${list.map((e) => html`<li class="${e.reversed || e.kind === 'reversal' ? 'gone' : ''}"><div><b>${KIND[e.kind]}: ${sign(e)}</b>${e.note && html`<small>${e.note}</small>`}<small>${[many && branch(e.branchId), e.who, when(e.ts)].filter(Boolean).join(', ')}</small></div>${e.reversed ? tag(tr('Отменено')) : e.kind !== 'reversal' && recent(e) && html`<button class="btn small" data-undo="${e.id}">Отменить</button>`}</li>`)}</ul></section>`)}`;
  }

  const branchField = (value) => { const list = pay.branches; return list.length > 1 ? html`<label>Филиал<select name="branchId">${list.map((b) => html`<option value="${b}" ${b === value ? 'selected' : ''}>${branch(b)}</option>`)}</select></label>` : html`<input type="hidden" name="branchId" value="${list[0]}">`; };
  const amountField = (label, value = '') => html`<label>${label}<input name="amount" inputmode="decimal" pattern="${SUM}" maxlength="18" value="${value}" required></label>`;
  const buttons = (text) => html`<div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">${text}</button></div>`;
  function rateForm() {
    const now = (b) => pay.rates.find((r) => r.branchId === b && r.currency === pay.currency), first = pay.rates[0]?.branchId || pay.branches[0], text = (b) => (now(b) ? String(now(b).amount / 100) : '');
    const dlg = dialog(tr('Оклад в месяц'), html`${branchField(first)}${amountField(tr`Сумма, ${money(0, pay.currency).replace(/^0 /, '')}`, text(first))}<label>С какого дня<input type="date" name="from" value="${pay.log.length ? pay.month + '-01' : pay.startedOn && pay.startedOn > pay.month + '-01' ? pay.startedOn : pay.month + '-01'}" required></label>
      <p class="muted small">Прежний оклад останется в истории. Если платить в этом филиале больше не нужно, поставьте 0. Уже начисленные месяцы сами не изменятся.</p>${buttons(tr('Сохранить'))}`, {
      onClick: (b, close, d) => run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; const v = Object.fromEntries(new FormData(f)); const r = await post(PAY + '/rates', { key, branchId: v.branchId, amount: cents(v.amount), from: v.from }); close(); await done(tr('Оклад сохранён'), r.key); }) });
    $('form', dlg).addEventListener('change', (e) => { if (e.target.name === 'branchId') $('[name=amount]', dlg).value = text(e.target.value); });
  }
  // Только случайный номер незавершённой операции, без суммы/примечания. Ключ отделён по сотруднику и человеку.
  const pendingOps = new Map();
  const opKey = () => 'hk_clinic_pay_op:' + me.member.id + ':' + (p.doctorId || p.memberId || p.key);
  const pending = (k) => { try { return localStorage.getItem(k) || pendingOps.get(k) || null; } catch (_) { return pendingOps.get(k) || null; } };
  const remember = (k, op) => { pendingOps.set(k, op); try { localStorage.setItem(k, op); } catch (_) {} };
  const forget = (k, op) => { if (pending(k) !== op) return; pendingOps.delete(k); try { localStorage.removeItem(k); } catch (_) {} };
  async function entryForm(kind) {
    const storage = opKey(), old = pending(storage);
    // Если ответ потерялся, сначала сверяем журнал. Уже записанное действие не создаём снова.
    if (old) {
      const fresh = await get(`${PAY}/person/${key}`);
      if (!alive()) return;
      if (fresh.entries.some((e) => e.op === old)) { forget(storage, old); await done(tr('Записано')); return; }
    }
    const op = old || crypto.randomUUID(), owed = pay.sums.filter((s) => s.left > 0), cur = [...new Set([...(kind === 'payout' ? owed.map((s) => s.currency) : []), pay.currency, ...pay.sums.map((s) => s.currency)])], left = (c) => (kind === 'payout' && owed.find((s) => s.currency === c)?.left / 100) || '', last = pay.entries.find((e) => e.kind === 'accrual' && !e.reversed);
    const dlg = dialog({ payout: tr('Записать выплату'), bonus: tr('Премия'), deduction: tr('Удержание') }[kind], html`${branchField(last?.branchId || pay.rates[0]?.branchId || pay.branches[0])}
      <label><span>За какой месяц</span>${monthSelect(months(pay.first, pay.month), last && last.month >= pay.first ? last.month : pay.month)}</label>${cur.length > 1 && html`<label>Валюта<select name="currency">${cur.map((c) => html`<option value="${c}">${c}</option>`)}</select></label>`}
      ${amountField(tr`Сумма, ${money(0, cur[0]).replace(/^0 /, '')}`, String(left(cur[0])))}<label>Примечание<input name="note" maxlength="300" placeholder="${kind === 'payout' ? tr('Например: наличными') : tr('Например: за что')}"></label>
      ${kind === 'payout' && html`<p class="muted small">Деньги программа не переводит, она только записывает, что вы их выплатили. Аванс можно записать и до начисления.</p>`}${buttons(tr('Записать'))}`, {
      onClick: (b, close, d) => run(b, async () => { const f = $('form', d); if (!f.reportValidity()) return; const v = Object.fromEntries(new FormData(f)), amount = cents(v.amount); if (!amount) return toast(tr('Введите сумму больше нуля')); remember(storage, op); try { const r = await post(PAY + '/entries', { op, key, branchId: v.branchId, kind, month: v.month, amount, ...(v.currency ? { currency: v.currency } : {}), note: v.note.trim() }); forget(storage, op); close(); await done(tr('Записано'), r.key); } catch (e) { if (e.code === 'pay_changed') { const fresh = await get(`${PAY}/person/${key}`); if (fresh.entries.some((x) => x.op === op)) forget(storage, op); close(); await load(); } throw e; } }) });
    $('form', dlg).addEventListener('change', (e) => { if (e.target.name === 'currency') { const i = $('[name=amount]', dlg); i.value = left(e.target.value); i.previousSibling.textContent = tr`Сумма, ${money(0, e.target.value).replace(/^0 /, '')}`; } });
  }
  function undo(id) {
    const e = pay.entries.find((x) => x.id === id);
    dialog(tr('Отменить запись?'), html`<p>${KIND[e.kind]}: ${cash(e.amount, e.currency)}, ${monthText(e.month)}</p><p class="muted">Она перестанет учитываться, но останется в списке вместе с причиной.</p><label>Причина<input name="reason" minlength="3" maxlength="300" placeholder="Например: ошибка в сумме" required></label><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn danger" data-k="ok">Отменить запись</button></div>`, {
      onClick: (b, close, d) => run(b, async () => { if (!$('form', d).reportValidity()) return; await post(`${PAY}/entries/${id}/reverse`, { reason: $('[name=reason]', d).value.trim() }); close(); await done(tr('Запись отменена')); }) });
  }
  const act = {
    back, rate: rateForm, payout: () => run(null, () => entryForm('payout')), bonus: () => run(null, () => entryForm('bonus')), deduction: () => run(null, () => entryForm('deduction')), member: () => go('staff', p.memberId), doctor: () => go('doctors', { doctor: p.doctorId }),
    edit: () => run(null, async () => { const { departments } = has('doctors') ? await get('/app/clinic/departments') : { departments: [] }; personForm({ branches, depts: departments, done }, p); }),
    dismiss: () => dialog(tr('Уволить?'), html`<p class="muted">Карточка уйдёт в архив, начисления останутся. Оклад считается по последний рабочий день.</p><label>Последний рабочий день<input type="date" name="day" value="${localDay()}" max="${localDay()}" min="${p.startedOn || ''}" required></label><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn danger" data-k="ok">Уволить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => { if (!$('form', d).reportValidity()) return; await post(`${U}/${p.key.slice(2)}/dismiss`, { day: $('[name=day]', d).value }); close(); await done(tr('Человек уволен')); }) }),
    restore: () => run(null, async () => { await post(`${U}/${p.key.slice(2)}/restore`, {}); await done(tr('Человек снова в персонале')); }),
    erase: () => confirmDialog(tr('Стереть телефон и почту?'), tr`${p.name}: контакты удалятся навсегда. Имя, начисления и история действий останутся для учёта.`, tr('Стереть'), async () => { await post(U + '/erase', { key: p.key }); await done(tr('Контакты стёрты')); }),
  };
  el.onclick = (e) => { const b = e.target.closest('[data-a], [data-undo]'); if (!b) return; if (b.dataset.undo) return undo(b.dataset.undo); act[b.dataset.a](); };
  await load();
}
