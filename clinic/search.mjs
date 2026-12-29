// Поиск в верхней панели: разделы, пациенты, записи, переписки, врачи, сотрудники, заказы.
// Данные берутся теми же запросами, что в разделах, поэтому чужого по правам здесь не найти.
import { $, $$, clock, dayShort, draw, get, html, icon, localDay } from './core.mjs';
import { has, serviceText, tr, word } from './i18n.mjs';
import { jobOf, workOf } from './perms.mjs';

const FRESH = 30000, LIMIT = 6;
const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, '\u0435');   // ё ищется и как е

/** box: место в панели. ctx: { can, go, nav }, nav это список доступных разделов [ключ, значок, название]. */
export function search(box, { can, go, nav }) {
  let data = null, people = [], at = 0, wait = null, hits = [], on = 0, turn = 0;
  draw(box, html`${icon('search')}<input type="search" placeholder="Поиск по кабинету" aria-label="Поиск по кабинету" role="combobox" aria-expanded="false" aria-controls="found" maxlength="80" autocomplete="off"><div id="found" class="found" role="listbox" hidden></div>`);
  const input = $('input', box), list = $('#found', box);

  async function load() {
    const ask = (ok, url) => (ok ? get(url).catch(() => null) : null);
    const [cal, chats, work, staff, sales, crew] = await Promise.all([ask(can('general'), `/app/schedule/calendar?from=${localDay()}&days=31`), ask(can('chats'), '/app/chats'), ask(has('doctors'), '/app/workplaces'), ask(can('staff.view'), '/app/clinic/members'), ask(can('orders'), '/app/sales'), ask(can('staff.view'), '/app/clinic/people')]);
    const appts = (cal?.days || []).flatMap((d) => d.slots.filter((x) => x.status === 'booked').map((x) => ({ d, x })));
    data = [
      [tr('Записи'), 'cal', appts.map(({ d, x }) => ({ title: x.appt.patient, sub: `${dayShort(d.day)}, ${clock(x.at)}${x.appt.service ? ', ' + serviceText(x.appt.service) : ''}`, to: ['board', { day: d.day }] }))],
      [tr('Сообщения'), 'chat', (chats || []).map((c) => ({ title: c.peer.name, sub: c.peer.nick ? '@' + c.peer.nick : '', to: ['chats', c.id] }))],
      [tr('Врачи'), 'doc', (work?.current || []).map((p) => ({ title: p.name, sub: word(p.city), to: ['doctors'] }))],
      [tr('Персонал'), 'team', [...(staff || []).map((m) => ({ title: m.name, sub: jobOf(m), to: ['staff', m.id] })), ...(crew || []).filter((p) => p.kind === 'plain').map((p) => ({ title: p.name, sub: workOf(p), to: ['staff', { person: p.key }] }))]],
      [tr('Заказы'), 'bag', (sales?.orders || []).map((o) => ({ title: 'HK ' + o.no, sub: o.peer?.name || '', to: ['orders'] }))],
    ].filter(([, , items]) => items.length && items.some((i) => nav.some((n) => n[0] === i.to[0])));
    at = Date.now();
  }
  const close = () => { turn++; list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  function render(q, ready) {
    const words = norm(q).split(/\s+/).filter(Boolean), fits = (i) => words.every((w) => norm(i.title + ' ' + i.sub).includes(w));
    const groups = [[tr('Разделы'), null, nav.map(([k, ic, title]) => ({ title, sub: '', to: [k], ic })).filter(fits)], ...(ready ? [[tr('Пациенты'), 'user', people]] : []), ...(data || []).map(([t, ic, items]) => [t, ic, items.filter(fits)])].filter(([, , i]) => i.length);
    hits = []; on = 0;
    draw(list, groups.length ? groups.map(([t, ic, items]) => html`<h3>${t}</h3>${items.slice(0, LIMIT).map((i) => { hits.push(i); return html`<button type="button" role="option" data-hit="${hits.length - 1}">${icon(i.ic || ic)}<div><b>${i.title}</b>${i.sub && html`<small>${i.sub}</small>`}</div></button>`; })}`) : ready ? html`<p class="empty">Ничего не нашли</p>` : html`<p class="empty">Ищем…</p>`);
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); mark();
  }
  const mark = () => $$('[data-hit]', list).forEach((b, i) => { b.classList.toggle('on', i === on); b.setAttribute('aria-selected', i === on); if (i === on) b.scrollIntoView({ block: 'nearest' }); });
  const open = (i) => { const h = hits[i]; if (!h) return; close(); input.value = ''; input.blur(); go(...h.to); };
  // Пациентов ищет сервер: телефоны зашифрованы, а база бывает большой.
  const seek = (q) => (q.length > 1 && can('staff') && can('patients') ? get('/app/clinic/patients?q=' + encodeURIComponent(q)).then((l) => l.map((p) => ({ title: p.name, sub: p.phone, to: ['patients', p.id] }))).catch(() => []) : []);
  async function run() {
    const q = input.value.trim(), my = ++turn;
    if (!q) return close();
    const old = !data || Date.now() - at > FRESH, base = can('staff') && can('patients');
    render(q, !old && !base);
    if (!old && !base) return;
    await new Promise((ok) => setTimeout(ok, base ? 200 : 0));
    if (my !== turn) return;
    const [list] = await Promise.all([seek(q), old && (wait ||= load().finally(() => { wait = null; }))]);
    if (my === turn && box.isConnected) { people = list; render(q, true); }
  }
  input.oninput = run; input.onfocus = () => { if (input.value.trim()) run(); };
  input.onkeydown = (e) => {
    if (e.key === 'Escape') { input.value = ''; close(); input.blur(); }
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); mark(); }
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); open(on); }
  };
  // Нажатие по найденному не должно сначала закрыть список потерей фокуса.
  list.onmousedown = (e) => e.preventDefault();
  list.onclick = (e) => { const b = e.target.closest('[data-hit]'); if (b) open(+b.dataset.hit); };
  input.onblur = close;
  return { focus() { input.focus(); input.select(); } };
}
