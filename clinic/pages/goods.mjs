// «Мои товары» в HealMarket: список и отдельная страница товара. Правила те же, что в приложении (seller.js) и на сервере:
// новый товар и каждое изменение проверяет HealKap, пока изменения на проверке, покупатели видят прежнюю версию.
import { $, $$, confirmDialog, crop, draw, empty, errText, fileUrl, get, html, icon, loading, money, post, putJson, run, tag, toast } from '../core.mjs';
import { tr, word } from '../i18n.mjs';

const own = (id) => fileUrl('/api/app/market/photo/' + id), MAX = 6;
const WHY = { not_in_plan: tr('Товары не входят в подписку медцентра. Подписку выбирает владелец в «Настройках».'), account_inactive: tr('Медцентр не активен, поэтому публиковать товары нельзя.') };

/** Что видят покупатели и почему: [подпись, цвет, пояснение]. */
function state(p, my) {
  const why = p.note ? tr`Причина: ${p.note}. Исправьте товар, и он снова уйдёт на проверку.` : '';
  if (p.status === 'rejected') return [tr('Отклонён'), 'red', why];
  if (p.status === 'blocked') return [tr('Снят HealKap'), 'red', why];
  if (p.policyBlocked) return [tr('Не виден покупателям'), 'red', tr('Тип товара запрещён правилами HealMarket')];
  if (!my.can) return [tr('Не виден покупателям'), '', ''];
  if (p.status === 'pending') return [tr('На проверке'), 'blue', tr('HealKap проверит товар. О решении придёт уведомление.')];
  if (p.hidden) return [tr('Снят с продажи'), '', p.draft ? tr('Изменения на проверке') : ''];
  if (p.overLimit) return [tr('Сверх лимита тарифа'), 'red', tr('Покупатели его не видят: в подписке меньше товаров, чем у вас в продаже.')];
  if (p.draft) return [tr('В продаже'), 'green', tr('Изменения на проверке, пока покупатели видят прежнюю версию.')];
  return [tr('В продаже'), 'green', p.note ? tr`Изменения отклонены: ${p.note}` : ''];
}

function goodsList(my, edits) {
  const left = my.limit - my.used;
  const item = (p) => {
    const d = p.draft || p, [st, color, note] = state(p, my), ph = d.photos?.[0] || p.photos[0], cur = d.currency || p.currency;
    const stock = p.in_stock ?? p.inStock, live = p.status === 'published' && !p.hidden;
    return html`<article class="card order goods"><header>${ph ? html`<img class="thumb" src="${own(ph)}" alt="">` : html`<span class="thumb"></span>`}<div><b>${d.title}</b><small>${word(d.category)}, ${money(d.price, cur)}</small></div>${tag(st, color)}</header>
      ${!stock && html`<p class="muted">Нет в наличии: товар виден, но заказать его нельзя</p>`}
      ${note && html`<p class="muted">${note}</p>`}${edits && my.can && cur !== my.currency && html`<p class="muted">Укажите цену в новой валюте</p>`}
      <footer>${edits && my.can && html`<button class="btn small primary" data-edit="${p.id}">Изменить</button>`}${live && html`<button class="btn small" data-stock="${p.id}" data-on="${stock ? '' : '1'}">${stock ? tr('Товар закончился') : tr('Снова в наличии')}</button>`}${edits && p.draft && html`<button class="btn small" data-undraft="${p.id}">Отменить изменения</button>`}${edits && p.status === 'published' && html`<button class="btn small" data-hide="${p.id}" data-on="${p.hidden ? '' : '1'}">${p.hidden ? tr('Вернуть в продажу') : tr('Снять с продажи')}</button>`}${edits && html`<button class="btn small" data-del="${p.id}">Удалить</button>`}</footer></article>`;
  };
  return html`<header class="head"><div><h1>Мои товары</h1><p class="muted">${edits ? tr('Товары и чекапы, которые медцентр продаёт в HealMarket') : tr('Вы отмечаете наличие. Менять товары и цены может владелец и те, кому он это разрешил.')}</p></div>${edits && my.can && html`<button class="btn primary" data-add ${left > 0 ? '' : 'disabled'}>Добавить товар</button>`}</header>
    <section class="card banner-row"><div><b>${tr`Занято ${my.used} из ${my.limit}`}</b><small class="muted">${my.can ? left > 0 ? tr('Столько товаров и чекапов входит в подписку медцентра') : tr('Лимит исчерпан. Удалите лишний товар или смените подписку.') : WHY[my.reason] || ''}</small></div></section>
    ${my.products.length ? html`<div class="orders">${my.products.map(item)}</div>` : html`<section class="card">${empty(tr('Товаров пока нет'))}</section>`}`;
}

/** Нажатия в списке. open(товар или null) открывает страницу товара. */
function goodsClick(b, my, load, open) {
  const { edit, undraft, hide, del, stock } = b.dataset, U = '/app/market/products/', find = (id) => my.products.find((p) => p.id === id);
  if ('add' in b.dataset) open(null);
  if (edit) open(find(edit));
  if (hide) run(b, async () => { await post(U + hide + '/hide', { hidden: !!b.dataset.on }); toast(b.dataset.on ? tr('Товар снят с продажи') : tr('Товар снова в продаже')); await load(); });
  if (stock) run(b, async () => { await post(U + stock + '/stock', { inStock: !!b.dataset.on }); toast(b.dataset.on ? tr('Товар есть в наличии') : tr('Товара нет в наличии')); await load(); });
  if (undraft) run(b, async () => { await post(U + undraft + '/draft/cancel'); toast(tr('Изменения отменены')); await load(); });
  if (del) confirmDialog(tr('Удалить товар?'), find(del).openOrders ? tr('Он пропадёт из HealMarket. Заказы, которые уже есть, останутся.') : tr('Он пропадёт из HealMarket. Вернуть его нельзя.'), tr('Удалить'), async () => { await post(U + del + '/delete'); toast(tr('Товар удалён')); await load(); });
}

// Несохранённый товар: если уйти в другой раздел или закроется экран, «Мои товары» откроют его снова. Только в памяти: после выхода страница начинается заново.
let kept = null, shown = null, late = false;   // shown: товар, открытый на экране; late: за это время список изменился
/** Есть что продолжить: { p } (p: null у нового товара) или null. */
function goodsKept(my) {
  const p = kept?.id ? my.products.find((x) => x.id === kept.id) : null;
  if (kept && (!my.can || (kept.id && !p))) kept = null;
  return kept && { p };
}

/** Страница товара. p: товар или null для нового. close(изменилось) возвращает к списку. */
function goodsForm(el, my, p, done) {
  const from = kept, close = (changed) => { if (kept?.f === f) kept = null; if (shown && shown !== f) { late = true; return; } shown = null; done(changed || late); late = false; };   // поздний ответ не закрывает уже открытый другой товар
  const d = p ? p.draft || p : null, was = d && (d.currency || p.currency) !== my.currency ? money(d.price, d.currency || p.currency) : '';
  const text = (n) => (n == null || was ? '' : String(n).replace('.', ','));   // цену в прежней валюте не подставляем
  const f = from?.f || { kind: d?.kind || 'product', photos: [...(d?.photos || [])], specs: (d?.specs || []).map((x) => [...x]) };
  if (my.canCheckups === false && f.kind === 'checkup') f.kind = 'product';
  shown = f;
  let dirty = !!from;   // f.busy: идёт загрузка фото, f.sending: ждём ответа. Лежат в f, потому что ответ может прийти, когда страница товара уже открыта заново
  const box = () => html`${f.photos.map((id, i) => html`<span class="shot ${i ? '' : 'cover'}"><button type="button" class="pick" data-cover="${id}" title="Сделать обложкой" aria-label="Сделать обложкой"><img src="${own(id)}" alt=""></button>${!i && html`<em>обложка</em>`}<button type="button" class="round" data-rm="${id}" aria-label="Убрать фото">${icon('x')}</button></span>`)}${f.photos.length < MAX && html`<label class="btn small file">${f.busy ? tr('Загружаем…') : tr('Добавить фото')}<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden></label>`}`;
  const specs = () => html`${f.specs.map(([k, v], i) => html`<div class="spec"><input data-sk="${i}" maxlength="80" placeholder="Параметр" aria-label="Параметр" value="${k}"><input data-sv="${i}" maxlength="80" placeholder="Значение" aria-label="Значение" value="${v}"><button type="button" class="round" data-spec-rm="${i}" aria-label="Убрать">${icon('x')}</button></div>`)}${f.specs.length < 12 && html`<button type="button" class="btn small" data-spec-add>Добавить характеристику</button>`}`;
  const on = (v) => (v === false ? '' : 'checked'), live = p?.status === 'published';
  draw(el, html`<form class="goods-form" novalidate><header class="head"><button type="button" class="btn" data-back>Назад</button><h2>${p ? tr('Изменить товар') : tr('Новый товар')}</h2></header>
    <div class="cols"><section class="card"><div class="chips" role="group" aria-label="Что вы продаёте"><button type="button" class="chip" data-kind="product">Товар</button>${my.canCheckups !== false && html`<button type="button" class="chip" data-kind="checkup">Чекап</button>`}</div>
        <h3>Фото</h3><p class="muted small">До 6 фото, первое станет обложкой. Чтобы сменить обложку, нажмите на другое фото</p><div class="shots" data-shots></div>
        <label>Название<input name="title" maxlength="120" value="${d?.title || ''}"></label>
        <label data-goods>Категория<select name="category"><option value="">Выберите категорию</option>${my.categories.filter((c) => c !== my.checkups).map((c) => html`<option value="${c}" ${d?.category === c ? 'selected' : ''}>${word(c)}</option>`)}</select></label>
        <label>Описание<textarea name="descr" rows="7" maxlength="3000">${d?.descr || ''}</textarea></label></section>
      <div><section class="card"><h3>Цена и наличие</h3>${was && html`<p class="muted">Сейчас ${was}. Укажите цену в новой валюте</p>`}
        <div class="two"><label>${tr('Цена')}, ${money(0, my.currency).replace(/^0 /, '')}<input name="price" inputmode="decimal" maxlength="12" value="${text(d?.price)}"></label><label>Старая цена<input name="old" inputmode="decimal" maxlength="12" placeholder="Можно не указывать" value="${text(d?.old_price ?? d?.oldPrice)}"></label></div>
        <label class="check"><input type="checkbox" name="stock" ${on(d?.in_stock ?? d?.inStock)}><span data-stock></span></label>
        <label class="check" data-goods><input type="checkbox" name="delivery" ${on(d?.delivery)}><span>Доставка<small>Стоимость сообщаете покупателю в чате</small></span></label>
        <label class="check" data-goods><input type="checkbox" name="pickup" ${on(d?.pickup)}><span>Самовывоз<small>Покупатель забирает у вас</small></span></label>
        <p class="muted" data-checkup>Чекап проходят у вас. Время покупатель согласует с вами в чате</p></section>
      <section class="card"><h3>Характеристики</h3><div data-specs></div></section>
      <section class="card"><p class="muted">${live ? tr('Изменения увидят покупатели после проверки HealKap. До этого в витрине остаётся текущая версия.') : tr('После отправки товар проверит HealKap. О решении придёт уведомление.')}</p><p class="error" role="alert"></p><button class="btn primary wide">${live ? tr('Отправить изменения на проверку') : tr('Отправить на проверку')}</button>
        <details><summary>Правила публикации</summary><ol>${my.rules.map((r) => html`<li>${word(r)}</li>`)}</ol></details></section></div></div></form>`);
  const form = $('form', el), shots = $('[data-shots]', el), list = $('[data-specs]', el), err = $('.error', el), e = form.elements;
  const kind = () => {
    const ch = f.kind === 'checkup';
    $$('[data-kind]', el).forEach((b) => { b.classList.toggle('on', b.dataset.kind === f.kind); b.setAttribute('aria-pressed', b.dataset.kind === f.kind); });
    $$('[data-goods]', el).forEach((x) => { x.hidden = ch; }); $('[data-checkup]', el).hidden = !ch;
    draw($('[data-stock]', el), ch ? html`Можно записаться` : html`В наличии<small>Без наличия товар виден, но заказать его нельзя</small>`);
    e.title.placeholder = ch ? tr('Например, Чекап «Здоровое сердце»') : tr('Например, Ирригатор для полости рта');
    e.descr.placeholder = ch ? tr('Что входит в обследование, как подготовиться, сколько длится') : tr('Для чего, как пользоваться, состав');
  };
  const keep = () => { $$('[data-sk]', list).forEach((x) => { f.specs[x.dataset.sk][0] = x.value; }); $$('[data-sv]', list).forEach((x) => { f.specs[x.dataset.sv][1] = x.value; }); };
  const FIELDS = ['title', 'category', 'descr', 'price', 'old', 'stock', 'delivery', 'pickup'], prop = (n) => (e[n].type === 'checkbox' ? 'checked' : 'value');
  const stash = () => { dirty = true; keep(); kept = { id: p?.id, f, v: FIELDS.map((n) => e[n][prop(n)]) }; };
  if (from) FIELDS.forEach((n, i) => { e[n][prop(n)] = from.v[i]; });
  draw(shots, box()); draw(list, specs()); kind();
  form.oninput = () => { stash(); err.textContent = ''; };
  shots.onchange = async (x) => {
    const files = await crop([...x.target.files].slice(0, MAX - f.photos.length), { size: 1200 });
    if (x.target.isConnected) x.target.value = '';   // то же фото можно выбрать ещё раз
    if (!files.length || !shots.isConnected) return;
    f.busy = true; stash(); f.shots();
    for (const pic of files) {
      try { f.photos.push((await post('/app/market/photos', pic)).id); } catch (z) { toast(errText(z)); }
      f.shots();
    }
    f.busy = false; f.shots();
  };
  form.onclick = (x) => {
    const b = x.target.closest('button[type=button]'); if (!b) return;
    const v = b.dataset;
    if ('back' in v) return dirty ? confirmDialog(tr('Выйти без сохранения?'), tr('Изменения в этом товаре пропадут.'), tr('Выйти'), async () => close(false)) : close(false);
    stash();
    if (v.kind) { f.kind = v.kind; kind(); }
    if (v.rm) f.photos = f.photos.filter((id) => id !== v.rm);
    if (v.cover) f.photos = [v.cover, ...f.photos.filter((id) => id !== v.cover)];
    if (v.rm || v.cover) draw(shots, box());
    if (v.specRm) f.specs.splice(+v.specRm, 1);
    if ('specAdd' in v) f.specs.push(['', '']);
    if (v.specRm || 'specAdd' in v) { draw(list, specs()); if ('specAdd' in v) $$('[data-sk]', list).at(-1).focus(); }
  };
  const btn = $('.wide', form); btn.disabled = !!f.sending;
  Object.assign(f, { shots: () => { if (shots.isConnected) draw(shots, box()); }, close, failed: (z) => { btn.disabled = false; err.textContent = errText(z); } });
  form.onsubmit = (x) => {
    x.preventDefault(); keep();
    const ch = f.kind === 'checkup', num = (s) => s.replace(/\s/g, '').replace(',', '.'), price = num(e.price.value), old = num(e.old.value);
    const NUM = ['USD', 'EUR'].includes(my.currency) ? /^\d{1,9}(\.\d{1,2})?$/ : /^\d{1,9}$/;   // сотые только у доллара и евро
    const bad = (t, at) => { err.textContent = t; at?.focus(); };
    if (f.busy) return bad(tr('Дождитесь загрузки фото'));
    if (!f.photos.length) return bad(tr('Добавьте хотя бы одно фото'));
    if (e.title.value.trim().length < 3) return bad(tr('Название: от 3 символов'), e.title);
    if (!ch && !e.category.value) return bad(tr('Выберите категорию'), e.category);
    if (!NUM.test(price) || !(+price > 0)) return bad(tr('Укажите цену числом'), e.price);
    if (old && (!NUM.test(old) || +old <= +price)) return bad(tr('«Старая цена» должна быть больше цены'), e.old);
    if (!ch && !e.delivery.checked && !e.pickup.checked) return bad(tr('Выберите доставку или самовывоз'), e.delivery);
    const body = { kind: f.kind, title: e.title.value.trim(), category: ch ? my.checkups : e.category.value, currency: my.currency, price: +price, oldPrice: old ? +old : null, descr: e.descr.value.trim(),
      specs: f.specs.map(([a, b]) => [a.trim(), b.trim()]).filter(([a, b]) => a && b), inStock: e.stock.checked, delivery: !ch && e.delivery.checked, pickup: ch || e.pickup.checked, photos: f.photos };
    if (f.sending) return; f.sending = btn.disabled = true; err.textContent = '';
    (p ? putJson('/app/market/products/' + p.id, body) : post('/app/market/products', body))
      .then((r) => { toast(r.draft ? tr('Изменения отправлены на проверку') : tr('Товар отправлен на проверку в HealKap')); f.close(true); })
      .catch((z) => { f.sending = false; f.failed(z); });
  };
}

export default async function (el, { can, alive }) {
  draw(el, loading);
  const edits = can('goods');
  let my = null, form = false;   // form: открыта страница товара, список под ней не перерисовываем
  const render = () => draw(el, goodsList(my, edits));
  const load = async () => { const x = await get('/app/market/my'); if (!alive()) return; my = x; if (!form) render(); };
  const open = (p) => { form = true; goodsForm(el, my, p, (changed) => { form = false; if (!alive()) return; render(); if (changed) load().catch(() => {}); }); $('#view').scrollTop = 0; };
  el.onclick = (e) => { const b = e.target.closest('button'); if (b && !form) goodsClick(b, my, load, open); };
  await load(); if (!alive()) return;
  const back = edits && goodsKept(my); if (back) open(back.p);   // товар, который не успели отправить
}
