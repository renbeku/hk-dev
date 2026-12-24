// Каталог услуг и цен. Рабочие цены меняются сразу, на странице медцентра они появляются после проверки модератором.
import { $, $$, confirmDialog, dayShort, dialog, draw, empty, get, html, icon, loading, post, putJson, run, toast, when } from '../core.mjs';
import { money } from '../appts.mjs';
import { tr } from '../i18n.mjs';

const U = '/app/clinic/services';
const major = (v) => (v == null ? '' : v / 100), minor = (v) => Math.round(v * 100);
const field = (f, n) => f.elements[n].value.trim();

export default async function (el, { alive }) {
  draw(el, loading);
  let d, branches = [], old = false, q = '';
  const cur = (v) => money(v, d.currency), name = (list, id) => list.find((x) => x.id === id)?.name || tr('Уже не работает');
  const load = async () => { const [s, b] = await Promise.all([get(U), get('/app/clinic/branches')]); if (!alive()) return; d = s; branches = b; render(); };
  const live = () => d.items.filter((s) => !s.archived), found = () => d.items.filter((s) => s.archived === old && (!q || [s.name, s.category, s.subcategory].join(' ').toLowerCase().includes(q)));
  const ruleText = (r) => (r.percent != null ? `${r.percent > 0 ? '+' : ''}${r.percent}%` : `${r.amount > 0 ? '+' : ''}${cur(r.amount)}`);

  function state() {
    const p = d.page;
    if (p.old) return html`<div class="card banner"><span>${tr`На странице медцентра уже есть услуги: ${p.old}. Перенесите их в каталог, чтобы вести цены здесь.`}</span><button class="btn small primary" data-import>Перенести</button></div>`;
    if (!d.items.length) return '';
    if (p.differs) return html`<div class="card banner"><span>${p.rejected != null ? tr`Модератор отклонил изменения: ${p.rejected || tr('причина не указана')}` : tr('Каталог отличается от страницы медцентра. Пациенты пока видят прежние услуги и цены.')}</span><button class="btn small primary" data-publish>Отправить на проверку</button></div>`;
    return p.waiting ? html`<div class="card banner"><span>Услуги и цены на проверке у модератора. До решения пациенты видят прежние.</span></div>` : '';
  }
  function rows() {
    const list = found(); if (!list.length) return empty(q ? tr('Ничего не найдено') : old ? tr('В архиве пусто') : tr('Добавьте первую услугу'));
    const groups = [...new Set(list.map((s) => [s.category, s.subcategory].filter(Boolean).join(': ')))];
    return groups.map((g) => html`<section class="card"><h2>${g}</h2><ul class="rows">${list.filter((s) => [s.category, s.subcategory].filter(Boolean).join(': ') === g).map((s) => html`<li><button type="button" data-open="${s.id}"><div><b>${s.name}</b><small>${[tr`${s.minutes} мин`, s.parts.length && tr('Комплекс'), s.prices.length && tr('Есть свои цены'), !s.public && tr('Не на странице')].filter(Boolean).join(', ')}</small></div><span class="cost">${s.sale != null && html`<s class="muted">${cur(s.price)}</s> `}<b>${cur(s.sale ?? s.price)}</b></span></button></li>`)}</ul></section>`);
  }
  function render() {
    draw(el, html`<header class="head"><div><h1>Услуги и цены</h1><p class="muted">Из каталога услуга выбирается в записи к врачу</p></div><div class="tools">${live().length > 0 && html`<button class="btn" data-mass>Изменить цены</button>`}<button class="btn primary" data-new>Добавить услугу</button></div></header>
      ${state()}${d.plans.map((p) => html`<div class="card banner"><span>${tr`${dayShort(p.day)}: ${ruleText(p.rule)}, услуг: ${p.rule.ids.length}. Назначил ${p.who}`}</span><button class="btn small" data-unplan="${p.id}">Отменить</button></div>`)}
      <div class="tools svc-tools"><input class="search" type="search" maxlength="80" placeholder="Название или категория" aria-label="Поиск услуги" value="${q}"><button class="chip ${old ? 'on' : ''}" data-old aria-pressed="${old}">${tr`Архив ${d.items.length - live().length}`}</button></div><div id="svcs">${rows()}</div>`);
    $('.search', el).oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw($('#svcs', el), rows()); };
  }

  const pick = (n, list, on) => html`<div class="picks">${list.map((x) => html`<label class="check"><input type="checkbox" name="${n}" value="${x.id}" ${on.includes(x.id) ? 'checked' : ''}><span>${x.name}</span></label>`)}</div>`;
  const opts = (list, on, none) => html`<option value="">${none}</option>${list.map((x) => html`<option value="${x.id}" ${x.id === on ? 'selected' : ''}>${x.name}</option>`)}`;
  const own = (p = {}) => html`<div class="own"><select aria-label="Врач">${opts(d.doctors, p.doctorId, tr('Любой врач'))}</select><select aria-label="Филиал">${opts(branches, p.branchId, tr('Любой филиал'))}</select><input type="number" min="0" step="0.01" value="${major(p.price)}" placeholder="Цена" aria-label="Цена"><button type="button" class="round" data-k="drop" aria-label="Убрать">${icon('x')}</button></div>`;
  function form(s) {
    const v = s || { minutes: 30, doctors: [], branches: [], parts: [], prices: [], public: true }, cats = (k) => [...new Set(d.items.map((x) => x[k]).filter(Boolean))], simple = live().filter((x) => !x.parts.length && x.id !== s?.id);
    const list = (id, items) => html`<datalist id="${id}">${items.map((x) => html`<option value="${x}"></option>`)}</datalist>`;
    dialog(s ? s.name : tr('Новая услуга'), html`<label>Название<input name="name" maxlength="120" value="${v.name || ''}" required></label>
      <div class="two"><label>Категория<input name="category" maxlength="120" value="${v.category || ''}" list="cats" required></label><label>Подкатегория<input name="subcategory" maxlength="120" value="${v.subcategory || ''}" list="subs"></label></div>${list('cats', cats('category'))}${list('subs', cats('subcategory'))}
      <label>Описание<input name="descr" maxlength="200" value="${v.descr || ''}"></label>
      <div class="two"><label>${tr`Цена, ${d.currency}`}<input name="price" type="number" min="0" step="0.01" value="${major(v.price)}" required></label><label>Цена со скидкой<input name="sale" type="number" min="0" step="0.01" value="${major(v.sale)}"></label></div>
      <label>Длительность, минут<input type="number" name="minutes" min="5" max="240" step="5" value="${v.minutes}" required></label>
      <details class="log" ${v.prices.length ? 'open' : ''}><summary>Свои цены врачей и филиалов</summary><div id="own">${v.prices.map(own)}</div><button type="button" class="btn small" data-k="own">Добавить цену</button></details>
      ${d.doctors.length > 0 && html`<details class="log"><summary>Кто оказывает</summary><p class="muted small">Если никто не отмечен, услугу оказывают все врачи</p>${pick('doctors', d.doctors, v.doctors)}</details>`}
      ${branches.length > 1 && html`<details class="log"><summary>Где оказывают</summary><p class="muted small">Если ничего не отмечено, услуга есть во всех филиалах</p>${pick('branches', branches, v.branches)}</details>`}
      ${simple.length > 0 && html`<details class="log" ${v.parts.length ? 'open' : ''}><summary>Комплексная услуга</summary><p class="muted small">Отметьте, что в неё входит. Цена комплекса своя</p>${pick('parts', simple, v.parts)}</details>`}
      <label class="check"><input type="checkbox" name="public" ${v.public ? 'checked' : ''}><span>Показывать на странице медцентра</span></label>
      <div class="actions wrap">${s && html`<button type="button" class="btn" data-k="history">История цены</button><button type="button" class="btn" data-k="arch">${s.archived ? tr('Вернуть из архива') : tr('В архив')}</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (b, close, dl) => {
        const k = b.dataset.k, f = $('form', dl);
        if (k === 'drop') return b.closest('.own').remove();
        if (k === 'own') { const t = document.createElement('template'); draw(t, own()); return $('#own', dl).append(t.content); }
        if (k === 'history') return history(s);
        if (k === 'arch') return run(b, async () => { await post(`${U}/${s.id}/archive`, { on: !s.archived }); close(); toast(s.archived ? tr('Услуга возвращена') : tr('Услуга в архиве')); await load(); });
        run(b, async () => {
          if (!f.reportValidity()) return;
          const on = (n) => $$(`[name=${n}]:checked`, f).map((i) => i.value);
          const prices = $$('.own', f).map((r) => { const [doc, br] = $$('select', r), p = $('input', r).value; return { doctorId: doc.value || null, branchId: br.value || null, price: p === '' ? null : minor(p) }; });
          if (prices.some((p) => p.price == null || (!p.doctorId && !p.branchId))) return toast(tr('В своей цене выберите врача или филиал и укажите сумму'));
          const body = { name: field(f, 'name'), category: field(f, 'category'), subcategory: field(f, 'subcategory'), descr: field(f, 'descr'), minutes: +field(f, 'minutes'), price: minor(field(f, 'price')), sale: field(f, 'sale') === '' ? null : minor(field(f, 'sale')),
            doctors: on('doctors'), branches: on('branches'), parts: on('parts'), public: f.elements.public.checked, prices };
          await (s ? putJson(`${U}/${s.id}`, body) : post(U, body)); close(); toast(tr('Сохранено')); await load();
        });
      } });
  }
  async function history(s) {
    const list = await get(`${U}/${s.id}/history`), own = (c) => c.prices.map((p) => `${[p.doctorId && name(d.doctors, p.doctorId), p.branchId && name(branches, p.branchId)].filter(Boolean).join(', ')}: ${cur(p.price)}`);
    const text = (c) => [cur(c.price), c.sale != null && tr`со скидкой ${cur(c.sale)}`, ...own(c)].filter(Boolean).join(', ');
    dialog(tr('История цены'), html`<p class="muted">${s.name}</p><ul class="rows">${list.map((l) => html`<li><div><b>${text(l.after)}</b>${l.before && html`<small>${tr`Было: ${text(l.before)}`}</small>`}<small>${l.who}</small></div><small>${when(l.ts)}</small></li>`)}</ul>`);
  }
  function mass() {
    const cats = [...new Set(live().map((s) => s.category))];
    dialog(tr('Изменить цены'), html`<label>Какие услуги<select name="cat">${opts(cats.map((c) => ({ id: c, name: c })), '', tr('Все услуги'))}</select></label>
      <div class="two"><label>Как изменить<select name="how"><option value="percent">${tr('На процент')}</option><option value="amount">${tr`На сумму, ${d.currency}`}</option></select></label><label>Насколько<input name="value" type="number" step="0.01" placeholder="10" required></label></div>
      <div class="two"><label>Округлить до<select name="round">${[1, 10, 100, 500, 1000].map((n) => html`<option value="${n * 100}" ${n === 1 ? 'selected' : ''}>${n}</option>`)}</select></label><label>С какого дня<input name="day" type="date"></label></div>
      <p class="muted">Чтобы снизить цены, поставьте минус. Без даты цены меняются сразу. Прежние записи пациентов не меняются.</p><p id="sum"></p>
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Изменить</button></div>`, {
      onClick: (b, close, dl) => run(b, async () => {
        const f = $('form', dl); if (!f.reportValidity()) return;
        const v = +field(f, 'value'), day = field(f, 'day'), ids = live().filter((s) => !field(f, 'cat') || s.category === field(f, 'cat')).map((s) => s.id);
        const r = await post(U + '/prices', { ids, ...(field(f, 'how') === 'percent' ? { percent: v } : { amount: minor(v) }), round: +field(f, 'round'), ...(day ? { day } : {}) });
        close(); toast(r.planned ? tr('Изменение назначено') : tr`Изменено услуг: ${r.changed}`); await load();
      }) });
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const { open, unplan } = b.dataset;
    if (open) form(d.items.find((s) => s.id === open));
    if ('new' in b.dataset) form();
    if ('mass' in b.dataset) mass();
    if ('old' in b.dataset) { old = !old; render(); }
    if ('import' in b.dataset) run(b, async () => { await post(U + '/from-page'); toast(tr('Услуги перенесены. Проверьте длительность')); await load(); });
    if ('publish' in b.dataset) run(b, async () => { await post(U + '/publish'); toast(tr('Отправлено на проверку')); await load(); });
    if (unplan) confirmDialog(tr('Отменить изменение цен?'), tr('Цены останутся прежними.'), tr('Отменить изменение'), async () => { await post(`${U}/plans/${unplan}/cancel`); await load(); });
  };
  await load();
}
