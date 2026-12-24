import { $, dialog, draw, empty, fileUrl, get, html, loading, money, post, run, tag, toast, when } from '../core.mjs';
import { tr } from '../i18n.mjs';

const ST = { new: [tr('Новый'), 'blue'], accepted: [tr('Принят'), 'blue'], sent: [tr('Отправлен'), 'blue'], ready: [tr('Готов к получению'), 'blue'], done: [tr('Выполнен'), 'green'], cancelled: [tr('Отменён'), 'red'] };
const PST = { pending: [tr('На проверке'), 'blue'], published: [tr('В продаже'), 'green'], rejected: [tr('Отклонён'), 'red'], blocked: [tr('Заблокирован'), 'red'] };

export default async function (el, { alive }) {
  draw(el, loading);
  let tab = 'open', orders = [], my = null;
  const load = async () => { const [a, b] = await Promise.all([get('/app/sales'), get('/app/market/my')]); if (!alive()) return; orders = a.orders; my = b; render(); };
  const next = (o) => ({ new: ['accepted', tr('Принять')], accepted: o.ship === 'delivery' ? ['sent', tr('Отправлен')] : ['ready', tr('Готов к получению')], sent: ['done', tr('Выполнен')], ready: ['done', tr('Выполнен')] })[o.status];
  const isOpen = (o) => !['done', 'cancelled'].includes(o.status);
  const order = (o) => { const n = next(o); return html`<article class="card order"><header><div><b>HK ${o.no}</b><small>${when(o.createdAt)}</small></div>${tag(...ST[o.status])}</header>
    <p><b>${o.peer?.name || tr('Покупатель')}</b></p><ul>${o.items.map((i) => html`<li>${i.title}${i.qty > 1 ? ' × ' + i.qty : ''}<span>${money(i.price * i.qty, o.currency)}</span></li>`)}</ul>
    <p class="muted">${o.ship === 'delivery' ? tr('Доставка: ') + (o.addr || '') : tr('Самовывоз')}${o.comment ? '. ' + o.comment : ''}${o.cancelReason ? tr('. Причина отмены: ') + o.cancelReason : ''}</p>
    <footer><b>${money(o.total, o.currency)}</b>${isOpen(o) && html`<button class="btn small" data-cancel="${o.id}">Отменить</button>`}${n && html`<button class="btn small primary" data-to="${n[0]}" data-id="${o.id}">${n[1]}</button>`}</footer></article>`; };
  const product = (p) => html`<li>${p.photos[0] ? html`<img class="thumb" src="${fileUrl('/api/app/market/photo/' + p.photos[0])}" alt="">` : html`<span class="thumb"></span>`}<div><b>${p.title}</b><small>${p.category}, ${money(p.price, p.currency)}${p.note ? '. ' + p.note : ''}</small></div>${p.overLimit && tag(tr('Сверх лимита тарифа'), 'red')}${p.hidden ? tag(tr('Снят с продажи')) : tag(...(PST[p.status] || [p.status]))}${p.status === 'published' && html`<button class="btn small" data-hide="${p.id}" data-on="${p.hidden ? '' : '1'}">${p.hidden ? tr('Вернуть') : tr('Снять')}</button>`}</li>`;
  function render() {
    const open = orders.filter(isOpen), done = orders.filter((o) => !isOpen(o));
    const t = (k, label, n) => html`<button class="chip ${tab === k ? 'on' : ''}" data-tab="${k}" aria-pressed="${tab === k}">${label} ${n}</button>`;
    const list = tab === 'open' ? open : done;
    draw(el, html`<header class="head"><div><h1>Заказы</h1><p class="muted">Заказы товаров и чекапов из маркетплейса HealKap</p></div></header><div class="chips">${t('open', tr('В работе'), open.length)}${t('done', tr('Завершённые'), done.length)}${t('goods', tr('Товары'), my.products.length)}</div>
      ${tab === 'goods' ? html`<section class="card">${my.products.length ? html`<ul class="rows">${my.products.map(product)}</ul>` : empty(tr('Товаров пока нет'))}<p class="muted small">Добавить или изменить товар можно в приложении HealKap на телефоне</p></section>` : list.length ? html`<div class="orders">${list.map(order)}</div>` : html`<section class="card">${empty(tab === 'open' ? tr('Заказов в работе нет') : tr('Завершённых заказов нет'))}</section>`}`);
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const { tab: to, to: st, id, cancel, hide } = b.dataset;
    if (to) { tab = to; render(); }
    if (st) run(b, async () => { try { await post(`/app/sales/${id}/status`, { status: st }); toast(tr('Статус обновлён')); } finally { await load(); } });
    if (hide) run(b, async () => { await post(`/app/market/products/${hide}/hide`, { hidden: !!b.dataset.on }); await load(); });
    if (cancel) dialog(tr('Отменить заказ'), html`<label>Причина отмены<textarea name="reason" rows="3" maxlength="500" autofocus></textarea></label><p class="muted">Покупатель увидит причину</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn danger" data-k="ok">Отменить заказ</button></div>`,
      { onClick: async (x, close, d) => { if (await run(x, async () => { await post(`/app/sales/${cancel}/status`, { status: 'cancelled', reason: $('textarea', d).value.trim() }); await load(); })) { close(); toast(tr('Заказ отменён')); } } });
  };
  await load();
  const t = setInterval(() => { if (!$('#dlg').open && !document.hidden) load().catch(() => {}); }, 60000);
  return () => clearInterval(t);
}
