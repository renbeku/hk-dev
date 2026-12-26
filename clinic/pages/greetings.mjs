// Поздравления пациентов: готовые тексты, сколько человек получат, отправка по кнопке и история.
// Кому можно отправить, решает сервер (server/src/greetings.js). Уходят всегда от имени медцентра.
import { confirmDialog, dayMonth, draw, empty, get, html, icon, loading, plural, post, run, toast, when } from '../core.mjs';
import { LANG, tr } from '../i18n.mjs';

const U = '/app/clinic/greetings';
export const OCCASION = { birthday: tr('День рождения'), new_year: tr('Новый год'), women: tr('8 Марта'), health: tr('День здоровья') };
const WHY = { account: tr('Нет аккаунта или не записывались сами в приложении'), young: tr('Нет 16 лет или не указана дата рождения'), off: tr('Отказались от поздравлений'), sent: tr('Уже получили это поздравление'), today: tr('Сегодня уже получили другое поздравление') };
const people = (n) => plural(n, tr('пациент'), tr('пациента'), tr('пациентов'));

export default async function (el, { can, go, arg, alive }) {
  draw(el, loading);
  let data = null, list = [];
  /** Ближайший день повода «ММ-ДД» с годом, чтобы показать его словами. */
  const near = (md) => { const y = +data.day.slice(0, 4); return dayMonth(`${md >= data.day.slice(5) ? y : y + 1}-${md}`); };
  async function load(more) {
    const r = await get(`${U}?lang=${LANG}${more ? '&before=' + encodeURIComponent(list.at(-1).at) : ''}`);
    if (!alive()) return;
    if (more) data.more = r.more; else data = r;
    list = more ? [...list, ...r.history] : r.history;
    render();
  }
  const occasion = (o) => html`<section class="card greet"><h2>${o.title}</h2><blockquote>${o.text}</blockquote>
    ${o.count.to ? html`<p><b>${tr`Получат: ${people(o.count.to)}`}</b></p>` : html`<p class="muted">${tr('Сегодня отправлять некому')}</p>`}
    ${Object.keys(WHY).some((k) => o.count[k]) && html`<details><summary>Кто не получит</summary><ul class="rows">${Object.keys(WHY).filter((k) => o.count[k]).map((k) => html`<li><div>${WHY[k]}</div><b>${o.count[k]}</b></li>`)}</ul></details>`}
    <div class="actions"><button class="btn primary" data-send="${o.key}" ${o.count.to ? '' : 'disabled'}>Отправить</button></div></section>`;
  function render() {
    const later = data.occasions.filter((o) => !o.open).sort((a, b) => (a.from < data.day.slice(5)) - (b.from < data.day.slice(5)) || a.from.localeCompare(b.from));
    draw(el, html`<header class="head"><div><h1>Поздравления</h1><p class="muted">Приходят пациентам в уведомления HealKap от имени медцентра. Под каждым есть кнопка «Не получать»</p></div></header>
      <div class="greets">${data.occasions.filter((o) => o.open).map(occasion)}</div>
      ${later.length > 0 && html`<section class="card"><h2>Скоро</h2><ul class="rows">${later.map((o) => html`<li><div><b>${o.title}</b><small>${o.from === o.till ? tr`Можно отправить ${near(o.from)}` : tr`Можно отправить с ${near(o.from)} по ${near(o.till)}`}</small></div></li>`)}</ul></section>`}
      <section class="card" id="sent"><h2>История</h2>${list.length ? html`<ul class="rows">${list.map((g) => html`<li><button data-open="${g.id}"><div><b>${g.title}</b><small>${`${when(g.at)}, ${g.by}`}</small></div><span class="tag">${people(g.sent)}</span></button></li>`)}</ul>${data.more && html`<button class="btn" data-more>Показать ещё</button>`}` : empty(tr('Вы ещё никого не поздравляли'))}</section>`);
  }
  /** Одно поздравление отдельной страницей: текст и кому ушло. */
  async function open(id) {
    const g = list.find((x) => x.id === id), r = await get(`${U}/${id}`);
    if (!alive()) return;
    draw(el, html`<header class="head"><div class="doc-head"><button class="round" data-back aria-label="Назад к поздравлениям">${icon('left')}</button><div><h2>${g.title}</h2><p class="muted small">${`${when(g.at)}, ${g.by}`}</p></div></div></header>
      <section class="card greet"><h2>Текст</h2><blockquote>${g.text}</blockquote></section>
      <section class="card"><div class="split"><h2>Кому ушло</h2><span class="muted">${people(g.sent)}</span></div>
        ${r.people.length > 0 && html`<ul class="rows">${r.people.map((p) => html`<li><button data-open data-patient="${p.id}" ${can('patients') ? '' : 'disabled'}><div><b>${p.name}</b><small>№ ${p.number}</small></div>${icon('right')}</button></li>`)}</ul>`}
        ${r.hidden > 0 && html`<p class="muted small">${tr`Без имён: ${r.hidden}. Это пациенты других филиалов, стёртые карточки и те, кто не открывал медцентру дату рождения и пол.`}</p>`}</section>`);
    el.closest('#view')?.scrollTo(0, 0);
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.patient) return go('patients', d.patient);
    if (d.open) return run(b, () => open(d.open));
    if ('back' in d) return render();
    if ('more' in d) return run(b, () => load(true));
    if (!d.send) return;
    const o = data.occasions.find((x) => x.key === d.send);
    confirmDialog(o.title, tr`Поздравление получат: ${people(o.count.to)}. Отменить отправку нельзя.`, tr('Отправить'), async () => {
      let r; try { r = await post(U, { occasion: o.key }); } catch (x) { await load(); throw x; }
      toast(tr`Отправлено: ${people(r.sent)}`); await load();
    }, { danger: false });
  };
  await load();
  if (arg && list.some((g) => g.id === arg)) await open(arg);
}
