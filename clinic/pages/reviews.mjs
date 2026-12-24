import { avatar, draw, empty, get, html, loading, when } from '../core.mjs';
import { tr } from '../i18n.mjs';

const KIND = { visit: tr('После визита'), order: tr('После заказа'), appointment: tr('После приёма'), other: '' };
export default async function (el, { me, alive }) {
  draw(el, loading);
  const list = await get(`/public/profiles/${me.id}/reviews`);
  if (!alive()) return;
  const avg = list.length ? (list.reduce((s, r) => s + r.rating, 0) / list.length).toFixed(1).replace('.', ',') : null;
  draw(el, html`<header class="head"><div><h1>Отзывы</h1><p class="muted">Опубликованные отзывы пациентов${list.length === 100 ? tr(', последние 100') : ''}</p></div></header>
    ${avg && html`<div class="cols"><section class="card score"><b>${avg}</b><span>Отзывов: ${list.length}</span></section><section class="card bars">${[5, 4, 3, 2, 1].map((n) => { const c = list.filter((r) => r.rating === n).length; return html`<div><span>${n}</span><progress max="${list.length}" value="${c}"></progress><span>${c}</span></div>`; })}</section></div>`}
    <section class="card">${list.length ? html`<ul class="rows reviews">${list.map((r) => html`<li>${avatar(r.author, r.photo)}<div><b>${r.author} <span class="stars" aria-label="Оценка ${r.rating} из 5">${'★'.repeat(r.rating)}<i>${'★'.repeat(5 - r.rating)}</i></span></b><p>${r.body}</p><small>${[KIND[r.kind], when(r.created_at)].filter(Boolean).join(', ')}</small></div></li>`)}</ul>` : empty(tr('Отзывов пока нет'))}</section>`);
}
