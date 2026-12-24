import { confirmDialog, draw, empty, get, html, loading, post, when } from '../core.mjs';
import { LANG, tr } from '../i18n.mjs';

export default async function (el, { alive, openNotice, refreshCounts, go }) {
  draw(el, loading);
  const { items, unread } = await get('/app/notifications?lang=' + LANG);
  if (!alive()) return;
  draw(el, html`<header class="head"><div><h1>Уведомления</h1></div>${items.length > 0 && html`<button class="btn" data-clear>Очистить</button>`}</header><section class="card">${items.length ? html`<ul class="rows">${items.map((n) => html`<li class="${n.read ? '' : 'new'}"><button data-open="${n.open || ''}"><div><b>${n.title}</b><small>${n.body}</small></div><small>${when(n.at)}</small></button></li>`)}</ul>` : empty(tr('Уведомлений нет'))}</section>`);
  el.onclick = (e) => {
    const o = e.target.closest('[data-open]');
    if (o?.dataset.open) openNotice(o.dataset.open);
    if (e.target.closest('[data-clear]')) confirmDialog(tr('Очистить уведомления?'), tr('Они исчезнут на всех компьютерах медцентра.'), tr('Очистить'), async () => { await post('/app/notifications/delete'); refreshCounts(); go('notices'); });
  };
  if (unread) { await post('/app/notifications/read'); refreshCounts(); }
}
