import { $, avatar, draw, empty, get, html, loading, run, when } from '../core.mjs';
import { tr } from '../i18n.mjs';

const KIND = { visit: tr('После визита'), order: tr('После заказа'), appointment: tr('После приёма'), other: '' };
export default async function (el, { me, alive }) {
  draw(el, loading);
  const list = [], seen = new Set(), cursors = new Set(); let next = null, total = 0, rating = 0, counts = [0, 0, 0, 0, 0], legacy = false;
  async function load() {
    const page = await get(`/public/profiles/${me.id}/reviews?paged=true&limit=100${next ? '&cursor=' + encodeURIComponent(next) : ''}`);
    if (!alive()) return;
    if (Array.isArray(page)) { legacy = true; total = page.length; rating = total ? page.reduce((s, r) => s + r.rating, 0) / total : 0; counts = counts.map((_, i) => page.filter((r) => r.rating === i + 1).length); next = null; }
    else { if (!Array.isArray(page.items) || !Array.isArray(page.counts) || (page.next && cursors.has(page.next))) throw new Error('bad_answer'); legacy = false; total = page.total; rating = page.rating; counts = page.counts; next = page.next || null; if (next) cursors.add(next); }
    for (const r of (legacy ? page : page.items)) if (!seen.has(r.id)) { seen.add(r.id); list.push(r); }
    render();
  }
  function render() {
    const avg = total ? Number(rating).toFixed(1).replace('.', ',') : null;
    draw(el, html`<header class="head"><div><h1>Отзывы</h1><p class="muted">Опубликованные отзывы пациентов${legacy && total === 100 ? tr(', последние 100') : ''}</p></div></header>
      ${avg && html`<div class="cols"><section class="card score"><b>${avg}</b><span>Отзывов: ${total}</span></section><section class="card bars">${[5, 4, 3, 2, 1].map((n) => { const c = counts[n - 1]; return html`<div><span>${n}</span><progress max="${total}" value="${c}"></progress><span>${c}</span></div>`; })}</section></div>`}
      <section class="card">${list.length ? html`<ul class="rows reviews">${list.map((r) => html`<li>${avatar(r.author, r.photo)}<div><b>${r.author} <span class="stars" aria-label="Оценка ${r.rating} из 5">${'★'.repeat(r.rating)}<i>${'★'.repeat(5 - r.rating)}</i></span></b><p>${r.body}</p><small>${[KIND[r.kind], when(r.created_at)].filter(Boolean).join(', ')}</small></div></li>`)}</ul>` : empty(tr('Отзывов пока нет'))}${next && html`<button class="btn wide" data-review-more>Показать ещё</button>`}</section>`);
    const b = $('[data-review-more]', el); if (b) b.onclick = () => run(b, load);
  }
  await load();
}
