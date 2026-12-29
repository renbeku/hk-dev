// Каталог услуг и цен. Рабочие цены меняются сразу, на странице медцентра они появляются после проверки модератором.
import { $, $$, confirmDialog, dayShort, dialog, draw, empty, get, getBranches, html, icon, loading, place, post, putJson, run, toast, when } from '../core.mjs';
import { money } from '../appts.mjs';
import { LAB, center, tr } from '../i18n.mjs';
import { readXlsx, writeXlsx } from '../xlsx.mjs';

const U = '/app/clinic/services';
const major = (v) => (v == null ? '' : v / 100), minor = (v) => Math.round(v * 100);
const field = (f, n) => f.elements[n].value.trim();

// Столбцы файла Excel. Заголовки узнаются на любом из трёх языков кабинета.
const COLS = [['category', tr('Категория'), 24], ['subcategory', tr('Подкатегория'), 20], ['name', tr('Название'), 40], ['descr', tr('Описание'), 40], ['minutes', tr('Длительность, минут'), 14], ['price', tr('Цена'), 12], ['sale', tr('Цена со скидкой'), 16], ['public', tr('Показывать на странице медцентра'), 20], ...(LAB ? [['prep', tr('Подготовка'), 40], ['readyDays', tr('Результат, дней'), 14]] : [])];
/** Число из ячейки: в Excel его часто пишут текстом, с пробелами и запятой. */
const num = (v) => (typeof v === 'number' ? v : v.trim() === '' ? null : Number(v.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')));
/** Строки файла → услуги и список ошибок. Ничего не угадываем: непонятную строку называем по номеру. */
async function parseFile(file) {
  if (file.size > 5 * 1024 * 1024) throw new Error(tr('Файл больше 5 МБ'));
  let rows; try { rows = await readXlsx(await file.arrayBuffer()); } catch { throw new Error(tr('Это не файл Excel. Нужен файл .xlsx')); }
  const dict = (await import('../dict.mjs')).default, same = (s) => String(s).trim().toLowerCase(), back = (s) => { const r = dict.find((x) => x.includes(s)); return (r || [s]).map(same); };
  const names = COLS.map(([k, t]) => [k, back(t)]), no = [...back(tr('Нет')), '0'];
  const head = (rows[0] || []).map((h) => names.find(([, all]) => all.includes(same(h)))?.[0]);
  if (!['category', 'name', 'price'].every((k) => head.includes(k))) throw new Error(tr('В первой строке нужны заголовки: Категория, Название, Цена'));
  const items = [], bad = [], seen = new Set();
  rows.slice(1).forEach((r, i) => {
    if (!r.some((v) => String(v).trim())) return;
    const fail = (t) => bad.push(tr`Строка ${i + 2}: ${t}`), v = Object.fromEntries(head.map((k, c) => [k, r[c] ?? '']).filter(([k]) => k)), it = {};
    for (const [k, max] of [['category', 120], ['subcategory', 120], ['name', 120], ['descr', 200], ['prep', 300]]) if (k in v) { it[k] = String(v[k]).trim().replace(/\s+/g, ' '); if (it[k].length > max) return fail(tr('слишком длинный текст')); if (/[<>{}[\]\\]/.test(it[k])) return fail(tr('уберите скобки и косую черту')); }
    if (!it.category || !it.name) return fail(tr('нет категории или названия'));
    const price = num(v.price); if (price == null || !(price >= 0 && price <= 1e8)) return fail(tr('проверьте цену'));
    it.price = minor(price);
    if ('sale' in v) { const s = num(v.sale); if (s != null && !(s >= 0 && s < price)) return fail(tr('цена со скидкой должна быть меньше обычной')); it.sale = s == null ? null : minor(s); }
    if ('minutes' in v) { const m = num(v.minutes); if (m != null) { if (!(Number.isInteger(m) && m >= 5 && m <= 240)) return fail(tr('длительность от 5 до 240 минут')); it.minutes = m; } }
    if ('readyDays' in v) { const n = num(v.readyDays); if (n != null && !(Number.isInteger(n) && n >= 0 && n <= 60)) return fail(tr('результат: от 0 до 60 дней')); it.readyDays = n; }
    if ('public' in v && String(v.public).trim()) it.public = !no.includes(same(v.public));
    const key = same([it.category, it.subcategory || '', it.name].join('\n')); if (seen.has(key)) return fail(tr('такая услуга уже есть выше')); seen.add(key);
    items.push({ ...it, key });
  });
  if (!items.length && !bad.length) throw new Error(tr('В файле нет услуг'));
  if (items.length > 1000) throw new Error(tr('В каталоге не больше 1000 услуг'));
  return { items, bad };
}

export default async function (el, { alive }) {
  draw(el, loading);
  let d, branches = [], old = false, q = '';
  const cur = (v) => money(v, d.currency), name = (list, id) => list.find((x) => x.id === id)?.name || tr('Уже не работает');
  const load = async () => { const [s, b] = await Promise.all([get(U), getBranches()]); if (!alive()) return; d = s; branches = b; render(); };
  // Сверху выбран филиал: показываем его услуги и его цены. Каталог при этом один на весь медцентр.
  const at = () => branches.length > 1 && branches.find((b) => b.id === place()), isOwn = (p, b) => !p.doctorId && p.branchId === b.id;
  const ownAt = (s) => { const b = at(); return b ? s.prices.find((p) => isOwn(p, b)) : null; }, isHere = (s) => { const b = at(); return !b || !s.branches.length || s.branches.includes(b.id); };
  const live = () => d.items.filter((s) => !s.archived), found = () => d.items.filter((s) => s.archived === old && isHere(s) && (!q || [s.name, s.category, s.subcategory].join(' ').toLowerCase().includes(q)));
  const ruleText = (r) => (r.percent != null ? `${r.percent > 0 ? '+' : ''}${r.percent}%` : `${r.amount > 0 ? '+' : ''}${cur(r.amount)}`);

  function state() {
    const p = d.page;
    if (p.old) return html`<div class="card banner"><span>${tr`На странице медцентра уже есть услуги: ${p.old}. Перенесите их в каталог, чтобы вести цены здесь.`}</span><button class="btn small primary" data-import>Перенести</button></div>`;
    if (!d.items.length) return '';
    if (p.differs) return html`<div class="card banner"><span>${p.rejected != null ? tr`HealKap отклонил изменения: ${p.rejected || tr('причина не указана')}` : tr('Каталог отличается от страницы медцентра. Пациенты пока видят прежние услуги и цены.')}</span><button class="btn small primary" data-publish>Отправить на проверку</button></div>`;
    return p.waiting ? html`<div class="card banner"><span>Услуги и цены на проверке у HealKap. До решения пациенты видят прежние.</span></div>` : '';
  }
  function rows() {
    const list = found(); if (!list.length) return empty(q ? tr('Ничего не найдено') : old ? tr('В архиве пусто') : tr('Добавьте первую услугу'));
    const groups = [...new Set(list.map((s) => [s.category, s.subcategory].filter(Boolean).join(': ')))];
    return groups.map((g) => html`<section class="card"><h2>${g}</h2><ul class="rows">${list.filter((s) => [s.category, s.subcategory].filter(Boolean).join(': ') === g).map((s) => html`<li><button type="button" data-open="${s.id}"><div><b>${s.name}</b><small>${[tr`${s.minutes} мин`, s.parts.length && tr('Комплекс'), LAB && s.walkIn && tr('Можно без записи'), LAB && s.public && !s.online && tr('Запись только у вас'), ownAt(s) ? tr('Своя цена филиала') : s.prices.length && tr('Есть свои цены'), s.noDoctors ? tr('Скрыта: нет врача') : !s.public && tr('Не на странице')].filter(Boolean).join(', ')}</small></div><span class="cost">${ownAt(s) ? html`<b>${cur(ownAt(s).price)}</b>` : html`${s.sale != null && html`<s class="muted">${cur(s.price)}</s> `}<b>${cur(s.sale ?? s.price)}</b>`}</span></button></li>`)}</ul></section>`);
  }
  function render() {
    draw(el, html`<header class="head"><div><h1>Услуги и цены</h1><p class="muted">${at() ? tr`${at().name}. Где своя цена не указана, действует общая` : center ? tr('Из каталога услуга выбирается в записи к врачу') : tr('Анализы и цены видят на вашей странице, на них записываются в приложении')}</p></div><div class="tools"><button class="btn" data-excel>Excel</button>${live().length > 0 && html`<button class="btn" data-mass>Изменить цены</button>`}<button class="btn primary" data-new>Добавить услугу</button></div></header>
      ${state()}${d.plans.map((p) => html`<div class="card banner"><span>${tr`${dayShort(p.day)}: ${ruleText(p.rule)}, услуг: ${p.rule.ids.length}. Назначил ${p.who}`}</span><button class="btn small" data-unplan="${p.id}">Отменить</button></div>`)}
      <div class="tools svc-tools"><input class="search" type="search" maxlength="80" placeholder="Название или категория" aria-label="Поиск услуги" value="${q}"><button class="chip ${old ? 'on' : ''}" data-old aria-pressed="${old}">${tr`Архив ${d.items.length - live().length}`}</button></div><div id="svcs">${rows()}</div>`);
    $('.search', el).oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw($('#svcs', el), rows()); };
  }

  const pick = (n, list, on) => html`<div class="picks">${list.map((x) => html`<label class="check"><input type="checkbox" name="${n}" value="${x.id}" ${on.includes(x.id) ? 'checked' : ''}><span>${x.name}</span></label>`)}</div>`;
  const opts = (list, on, none) => html`<option value="">${none}</option>${list.map((x) => html`<option value="${x.id}" ${x.id === on ? 'selected' : ''}>${x.name}</option>`)}`;
  const own = (p = {}) => html`<div class="own"><select aria-label="Врач" ${center ? '' : 'hidden'}>${opts(d.doctors, p.doctorId, tr('Любой врач'))}</select><select aria-label="Филиал">${opts(branches, p.branchId, tr('Любой филиал'))}</select><input type="number" min="0" step="0.01" value="${major(p.price)}" placeholder="Цена" aria-label="Цена"><button type="button" class="round" data-k="drop" aria-label="Убрать">${icon('x')}</button></div>`;
  function form(s) {
    const v = s || { minutes: 30, doctors: [], branches: [], parts: [], prices: [], public: true }, cats = (k) => [...new Set(d.items.map((x) => x[k]).filter(Boolean))], simple = live().filter((x) => !x.parts.length && x.id !== s?.id), here = at(), rest = v.prices.filter((p) => !here || !isOwn(p, here));
    const list = (id, items) => html`<datalist id="${id}">${items.map((x) => html`<option value="${x}"></option>`)}</datalist>`;
    dialog(s ? s.name : tr('Новая услуга'), html`<label>Название<input name="name" maxlength="120" value="${v.name || ''}" required></label>
      <div class="two"><label>Категория<input name="category" maxlength="120" value="${v.category || ''}" list="cats" required></label><label>Подкатегория<input name="subcategory" maxlength="120" value="${v.subcategory || ''}" list="subs"></label></div>${list('cats', cats('category'))}${list('subs', cats('subcategory'))}
      <label>Описание<input name="descr" maxlength="200" value="${v.descr || ''}"></label>
      <div class="two"><label>${tr`Цена, ${d.currency}`}<input name="price" type="number" min="0" step="0.01" value="${major(v.price)}" required></label><label>Цена со скидкой<input name="sale" type="number" min="0" step="0.01" value="${major(v.sale)}"></label></div>
      ${here && html`<label>${tr`Своя цена, ${here.name}, ${d.currency}`}<input name="here" type="number" min="0" step="0.01" value="${major(v.prices.find((p) => isOwn(p, here))?.price)}" placeholder="${tr('Как общая')}"></label>`}
      <label>Длительность, минут<input type="number" name="minutes" min="5" max="240" step="5" value="${v.minutes}" required></label>
      ${LAB && html`<label>Подготовка к анализу<textarea name="prep" rows="2" maxlength="300" placeholder="Например: натощак, 8 часов без еды">${v.prep || ''}</textarea></label>
      <label>Результат готов через, дней<input type="number" name="readyDays" min="0" max="60" value="${v.readyDays ?? ''}" placeholder="0: в тот же день"></label>
      <label class="check"><input type="checkbox" name="walkIn" ${v.walkIn ? 'checked' : ''}><span>Можно прийти без записи</span></label>
      <label class="check"><input type="checkbox" name="online" ${v.online !== false ? 'checked' : ''}><span>Можно выбрать при записи в приложении</span></label>`}
      <details class="log" ${rest.length ? 'open' : ''} ${center || branches.length > 1 ? '' : 'hidden'}><summary>${center ? tr('Свои цены врачей и филиалов') : tr('Свои цены филиалов')}</summary><div id="own">${rest.map(own)}</div><button type="button" class="btn small" data-k="own">Добавить цену</button></details>
      ${s?.noDoctors && html`<p class="note">Врачи, которые оказывали эту услугу, больше не работают в медцентре. Пока не отмечены другие, она скрыта от пациентов и из записи</p>`}
      ${d.doctors.length > 0 && html`<details class="log" ${s?.noDoctors ? 'open' : ''}><summary>Кто оказывает</summary>${!s?.noDoctors && html`<p class="muted small">Если никто не отмечен, услугу оказывают все врачи</p>`}${pick('doctors', d.doctors, v.doctors)}</details>`}
      ${branches.length > 1 && html`<details class="log"><summary>Где оказывают</summary><p class="muted small">Если ничего не отмечено, услуга есть во всех филиалах</p>${pick('branches', branches, v.branches)}</details>`}
      ${simple.length > 0 && html`<details class="log" ${v.parts.length ? 'open' : ''}><summary>Комплексная услуга</summary><p class="muted small">Отметьте, что в неё входит. Цена комплекса своя</p>${pick('parts', simple, v.parts)}</details>`}
      <label class="check"><input type="checkbox" name="public" ${v.public ? 'checked' : ''}><span>Показывать на странице медцентра</span></label>
      <p class="muted small">${center ? tr('На странице услуга появляется после проверки. Пациент записывается на консультацию, услугу в запись ставит медцентр') : tr('На странице анализ, его цена и подготовка появляются после проверки. До неё пациент записаться на него не может.')}</p>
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
          if (prices.some((p) => p.price == null || (!p.doctorId && !p.branchId))) return toast(center ? tr('В своей цене выберите врача или филиал и укажите сумму') : tr('В своей цене выберите филиал и укажите сумму'));
          if (here && field(f, 'here') !== '') prices.push({ doctorId: null, branchId: here.id, price: minor(field(f, 'here')) });
          const body = { name: field(f, 'name'), category: field(f, 'category'), subcategory: field(f, 'subcategory'), descr: field(f, 'descr'), minutes: +field(f, 'minutes'), price: minor(field(f, 'price')), sale: field(f, 'sale') === '' ? null : minor(field(f, 'sale')),
            doctors: on('doctors'), branches: on('branches'), parts: on('parts'), public: f.elements.public.checked, prices, ...(LAB ? { prep: field(f, 'prep').replace(/\s+/g, ' '), readyDays: field(f, 'readyDays') === '' ? null : +field(f, 'readyDays'), walkIn: f.elements.walkIn.checked, online: f.elements.online.checked } : {}) };
          await (s ? putJson(`${U}/${s.id}`, body) : post(U, body)); close(); toast(tr('Сохранено')); await load();
        });
      } });
  }
  async function history(s) {
    const list = await get(`${U}/${s.id}/history`), own = (c) => c.prices.map((p) => `${[p.doctorId && name(d.doctors, p.doctorId), p.branchId && name(branches, p.branchId)].filter(Boolean).join(', ')}: ${cur(p.price)}`);
    const text = (c) => [cur(c.price), c.sale != null && tr`со скидкой ${cur(c.sale)}`, ...own(c)].filter(Boolean).join(', ');
    dialog(tr('История цены'), html`<p class="muted">${s.name}</p><ul class="rows">${list.map((l) => html`<li><div><b>${text(l.after)}</b>${l.before && html`<small>${tr`Было: ${text(l.before)}`}</small>`}<small>${l.who}</small></div><small>${when(l.ts)}</small></li>`)}</ul>`);
  }
  function save() {
    const list = live();
    const rows = [COLS.map((c) => c[1]), ...list.map((s) => [s.category, s.subcategory, s.name, s.descr, s.minutes, s.price / 100, s.sale == null ? '' : s.sale / 100, s.public ? tr('Да') : tr('Нет'), ...(LAB ? [s.prep, s.readyDays ?? ''] : [])])];
    const a = document.createElement('a'); a.href = URL.createObjectURL(writeXlsx(rows, { sheet: tr('Услуги и цены'), widths: COLS.map((c) => c[2]) })); a.download = 'healkap-services.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  }
  function excel() {
    let ready = null;
    const dl = dialog(tr('Услуги в Excel'), html`<p class="muted">Скачайте каталог, поправьте цены или добавьте строки и загрузите файл обратно. Услуги, которых нет в файле, не меняются и не удаляются.</p>
      <div class="actions wrap"><button type="button" class="btn" data-k="down">${live().length ? tr('Скачать каталог') : tr('Скачать пустой образец')}</button><button type="button" class="btn" data-k="pick">Выбрать файл</button></div><input type="file" id="xls" accept=".xlsx" hidden><div id="xres" class="xres"></div>`, {
      onClick: (b, close) => {
        const k = b.dataset.k;
        if (k === 'down') return save();
        if (k === 'pick') return $('#xls', dl).click();
        run(b, async () => { const r = await post(U + '/import', { items: ready.map(({ key, ...x }) => x) }); close(); toast(tr`Добавлено услуг: ${r.added}, изменено: ${r.changed}`); await load(); });
      } });
    $('#xls', dl).onchange = (e) => run(null, async () => {
      const file = e.target.files[0]; e.target.value = ''; if (!file) return;
      const box = $('#xres', dl), r = await parseFile(file).catch((err) => ({ items: [], bad: [err.message] })), known = new Set(live().map((s) => [s.category, s.subcategory, s.name].join('\n').toLowerCase())), old = r.items.filter((x) => known.has(x.key)).length;
      ready = r.bad.length ? null : r.items;
      draw(box, r.bad.length ? html`<p><b>${tr`Ошибок в файле: ${r.bad.length}. Исправьте их и выберите файл снова`}</b></p><ul class="rows">${r.bad.slice(0, 20).map((t) => html`<li>${t}</li>`)}</ul>`
        : html`<p><b>${tr`Новых услуг: ${r.items.length - old}, уже есть в каталоге: ${old}`}</b></p><div class="actions"><button type="button" class="btn primary" data-k="load">Загрузить</button></div>`);
    });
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
    if ('excel' in b.dataset) excel();
    if ('old' in b.dataset) { old = !old; render(); }
    if ('import' in b.dataset) run(b, async () => { await post(U + '/from-page'); toast(tr('Услуги перенесены. Проверьте длительность')); await load(); });
    if ('publish' in b.dataset) run(b, async () => { await post(U + '/publish'); toast(tr('Отправлено на проверку')); await load(); });
    if (unplan) confirmDialog(tr('Отменить изменение цен?'), tr('Цены останутся прежними.'), tr('Отменить изменение'), async () => { await post(`${U}/plans/${unplan}/cancel`); await load(); });
  };
  await load();
}
