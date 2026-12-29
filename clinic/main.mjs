// Вход, боковое меню, переключение разделов и опрос новых событий.
import { $, $$, api, avatar, clock, confirmDialog, dayLong, dialog, draw, errText, fileUrl, get, getBranches, html, icon, loadPlace, localDay, phImg, place, post, run, setPlace, setHooks, setStaff, setTz, toast } from './core.mjs';
import { confirmIdentity, lockScreen, welcome } from './access.mjs';
import { jobOf } from './perms.mjs';
import home from './pages/home.mjs';
import calendar from './pages/calendar.mjs';
import hours from './pages/hours.mjs';
import chats from './pages/chats.mjs';
import crew from './pages/crew.mjs';
import doctors from './pages/doctors.mjs';
import shifts from './pages/shifts.mjs';
import rooms from './pages/rooms.mjs';
import board from './pages/board.mjs';
import patients from './pages/patients.mjs';
import branches from './pages/branches.mjs';
import page from './pages/page.mjs';
import orders from './pages/orders.mjs';
import goods from './pages/goods.mjs';
import posts from './pages/posts.mjs';
import services from './pages/services.mjs';
import waits from './pages/waits.mjs';
import greetings from './pages/greetings.mjs';
import reviews from './pages/reviews.mjs';
import notices from './pages/notices.mjs';
import healpay from './pages/healpay.mjs';
import settings from './pages/settings.mjs';
import staff from './pages/staff.mjs';
import stats from './pages/stats.mjs';
import devices from './pages/devices.mjs';
import history from './pages/history.mjs';
import { PAGE_NEEDS } from './kinds.mjs';
import { LAB, LANG, center, has, setKind, tr } from './i18n.mjs';
import { langLine, setSlim, slim } from './look.mjs';
import { search } from './search.mjs';
import './update.mjs';
import { offerPin } from './pin.mjs';
import { askAccess, hangUp, listen, talking } from './calls.mjs';
import { Crew } from './crew-keys.mjs';
import { keepResults } from './results.mjs';
import { linkResume, lostBackup, showAsks } from './secure.mjs';

// «Запись» у сотрудника это записи по врачам; у общего входа, которому они закрыты, общий график медцентра.
const PAGES = { home, rooms, board: (el, ctx) => (me.member ? board : calendar)(el, ctx), patients, hours, shifts, chats, crew, doctors, branches, page, services, waits, greetings, posts, orders, goods, reviews, notices, stats, staff, devices, history, healpay, settings };
// Раздел, значок, название, право, нужен ли вход сотрудника. staff и owner: раздел только для входа сотрудника или владельца.
const NAV = [['home', 'home', tr('Главная')], ['board', 'board', tr('Запись'), 'appts.view'], ['rooms', 'door', tr('Кабинеты'), 'appts.view', true], ['patients', 'user', tr('Пациенты'), 'patients', true], ['waits', 'queue', tr('Лист ожидания'), 'appts.view', true], ['greetings', 'gift', tr('Поздравления'), 'greet', true], ['hours', 'clock', tr('График'), 'branch.hours'], ['shifts', 'plan', tr('Смены'), 'appts.view', true], ['chats', 'chat', tr('Сообщения'), 'chats'], ['crew', 'chat', tr('Сотрудники'), 'staff'], ['doctors', 'doc', tr('Врачи'), 'doctors'], ['branches', 'pin', tr('Филиалы'), 'staff'], ['page', 'page', tr('Страница'), 'profile.edit'], ['services', 'price', tr('Услуги и цены'), 'profile.edit', true], ['posts', 'post', tr('Посты'), 'posts'], ['orders', 'bag', tr('Заказы'), 'orders'], ['goods', 'bag', tr('Мои товары'), 'market'], ['reviews', 'star', tr('Отзывы')], ['notices', 'bell', tr('Уведомления'), 'notices'],
  ['stats', 'chart', tr('Статистика'), 'stats', true], ['staff', 'team', tr('Персонал'), 'staff.view'], ['devices', 'screen', tr('Устройства'), 'staff'], ['history', 'log', tr('История'), 'audit.view'], ['healpay', 'coin', 'HealPay'], ['settings', 'gear', tr('Настройки')]];
/** Есть ли право. Общий вход медцентра может всё, кроме сотрудников, отделений и истории. general: записи в сам медцентр, у них нет ни филиала, ни отделения. branch.hours: часы своего филиала, заведующему они закрыты. market: товары видят и те, кто ведёт только заказы, менять их может право goods. */
const can = (p) => !p || (p === 'general' ? has('doctors') && can('appts.view') && !me.member?.bounded : p === 'branch.hours' ? can('schedule.edit') && me.member?.reach !== 'departments' : p === 'doctors' ? has('doctors') && ((!!me.member && can('appts.view')) || can('doctors.manage')) : p === 'market' ? can('goods') || can('orders') : p === 'staff' ? !!me.member : p === 'owner' ? me.member?.role === 'owner' : p === 'stats' ? me.member?.role === 'owner' || me.member?.post === 'manager' : p === 'rooms' ? has('booking') && (me.member?.role === 'owner' || ['manager', 'chief'].includes(me.member?.post)) : !me.member && /^(audit|staff|departments)\.|^pay$/.test(p) ? false : !me.member || me.member.permissions.includes(p));
const visible = (name) => { const n = NAV.find((x) => x[0] === name); return !!n && (!PAGE_NEEDS[name] || has(PAGE_NEEDS[name])) && can(n[3]) && (!n[4] || !!me.member); };
// Разделы с вкладками: в меню один пункт, у каждой вкладки своё право.
const TABS = { chats: ['chats', 'crew'], patients: ['patients', 'waits', 'greetings'], doctors: ['doctors', 'shifts'], branches: ['branches', 'hours'], page: ['page', 'posts', 'reviews'], orders: ['orders', 'goods'] };
const GROUP = { orders: 'HealMarket', chats: tr('Сообщения') }, TAB = { chats: tr('Пациенты') };   // у раздела своё название, даже если открыта одна вкладка
const titleOf = (name) => NAV.find((x) => x[0] === name)[2];
const groupOf = (name) => Object.keys(TABS).find((g) => TABS[g].includes(name)) || name;
/** Вкладки раздела, открытые этому человеку. У раздела без вкладок он сам. */
const tabsOf = (name) => (TABS[groupOf(name)] || [name]).filter(visible);
/** Чей пункт меню: если открыта одна вкладка, пункт называется как она. */
const itemOf = (name) => (tabsOf(name).length > 1 ? groupOf(name) : name);
const itemTitle = (name) => GROUP[groupOf(name)] || titleOf(itemOf(name));
/** Меню: [первая открытая вкладка, значок, название]. */
const menuOf = () => NAV.filter(([k]) => tabsOf(k)[0] === k).map(([k]) => [k, NAV.find((x) => x[0] === itemOf(k))[1], itemTitle(k)]);
// Разделы, на которые ссылаются уведомления сервера.
const OPEN = { board: 'board', schedule: 'board', appointments: 'board', sales: 'orders', myproducts: 'goods', myposts: 'posts', services: 'services', waits: 'waits', mypage: 'page', chats: 'chats', profile: 'page', reviews: 'reviews', devices: 'devices', staff: 'staff' };

const root = $('#root');
let me = null, cur = null, leave = null, turn = 0, timer = 0, seen = null;
const counts = { chats: 0, crew: 0, notices: 0, board: 0 };   // board: просьбы врачей и записи, которые ждут подтверждения
let beat = 0;   // события спрашиваем раз в 20 секунд, а пока связи нет, раз в 5

/** Филиал слева вверху. Выбирает только владелец, у остальных там их филиалы. */
const picks = () => can('owner') && me.branches?.length > 1;
const placeName = () => (!picks() ? me.branches?.map((b) => b.name).join(', ') : me.branches.find((b) => b.id === place())?.name || tr('Все филиалы'));
function drawPlace() { const b = $('#place b'); if (b) { b.textContent = placeName(); $('#place').title = `${tr('Филиал')}: ${placeName()}`; } }
function choosePlace() {
  const item = (id, name, note) => html`<li><button type="button" data-k="pick" data-id="${id}" aria-pressed="${id === place()}"><div><b>${name}</b>${note && html`<small>${note}</small>`}</div>${id === place() && icon('ok')}</button></li>`;
  dialog(tr('Выберите филиал'), html`<ul class="rows places">${me.branches.map((b) => item(b.id, b.name, b.address))}${item('', tr('Все филиалы'), center ? tr('Записи, врачи и кабинеты всех филиалов вместе') : tr('Все филиалы вместе'))}</ul>`, {
    onClick: (b, close) => { setPlace(b.dataset.id); close(); drawPlace(); go(cur); } });
}

/** Открыть раздел. arg передаётся разделу (например, день календаря). */
async function go(name, arg) {
  if (!me || locked) return;
  if (!visible(name)) name = 'home';
  if (leave) { const f = leave; leave = null; f(); }
  if ((place() || arg?.open) && arg?.branch && arg.branch !== place() && picks()) { setPlace(arg.branch); drawPlace(); }   // открывают другой филиал или его запись
  cur = name;
  const my = ++turn, view = $('#view'), tabs = tabsOf(name);
  $$('#nav button').forEach((b) => { const on = b.dataset.go === tabs[0]; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  $('#title').textContent = itemTitle(name);
  const el = document.createElement('section');
  el.className = 'page page-' + name;
  const bar = document.createElement('div');
  if (tabs.length > 1) { bar.className = 'chips tabs'; draw(bar, tabs.map((k) => html`<button class="chip ${k === name ? 'on' : ''}" data-go="${k}" aria-pressed="${k === name}">${TAB[k] || titleOf(k)}${k in counts && html`<i class="cnt" data-cnt="${k}" hidden></i>`}</button>`)); }
  view.replaceChildren(...(tabs.length > 1 ? [bar, el] : [el])); view.scrollTop = 0; showCounts();
  // alive: раздел ещё открыт; медленный ответ сервера не рисует поверх другого раздела.
  const ctx = { me, can, go, arg, alive: () => my === turn, refreshCounts: poll, openNotice };
  try { const off = await PAGES[name](el, ctx); if (my === turn) leave = off || null; else off?.(); }
  catch (e) {
    if (my !== turn) return;
    draw(el, html`<div class="fail"><p>${errText(e)}</p><button class="btn primary" data-again>Повторить</button></div>`);
    $('[data-again]', el).onclick = () => go(name, arg);
  }
}
function openNotice(open) {
  const o = String(open || '');
  if (o === 'call') return;   // нажали на уведомление о звонке: окно звонка уже на экране
  if (o.startsWith('chat:')) return go('chats', o.slice(5));
  if (o.startsWith('crew:')) return go('crew', o.slice(5));
  go(OPEN[o] || 'notices');
}

/** Фото в шапке после замены, без перерисовки раздела. */
export function drawMe() { const [a, ...rest] = $$('.top .me .ava'); rest.forEach((x) => x.remove()); if (a) { const t = document.createElement('template'); draw(t, avatar(me.member.name, me.member.photo)); a.replaceWith(t.content); } }

const brandIcon = html`<img src="/assets/icons/clinic-192.png?v=1" alt="">`;
let find = null, online = true;
function shell() {
  const m = me.member, nav = menuOf();
  draw(root, html`<div class="shell ${slim() ? 'slim' : ''}"><aside><div class="brand">${me.photo ? phImg(fileUrl(me.photo), '', brandIcon) : brandIcon}<div><span class="wm" role="img" aria-label="HealKap"></span><small title="${me.name}">${me.name}</small></div></div>
    ${me.branches?.length > 0 && (picks() ? html`<button class="place" id="place" title="${tr('Филиал')}: ${placeName()}">${icon('pin')}<span><small>Филиал</small><b>${placeName()}</b></span>${icon('down')}</button>` : html`<div class="place" id="place" title="${tr('Филиал')}: ${placeName()}">${icon('pin')}<span><small>Филиал</small><b>${placeName()}</b></span></div>`)}
    <nav id="nav" aria-label="Разделы">${nav.map(([k, i, t]) => html`<button data-go="${k}" title="${t}">${icon(i)}<span>${t}</span><i class="cnt" data-sum="${k}" hidden></i></button>`)}</nav>
    <div class="foot"><button data-slim title="Свернуть или развернуть меню">${icon('side')}<span>Свернуть меню</span></button><button data-exit title="Выйти">${icon('out')}<span>Выйти</span></button></div></aside>
    <div class="work"><header class="top"><button class="round" data-menu aria-label="Меню" aria-expanded="false" aria-controls="nav">${icon('menu')}</button><h2 id="title"></h2><div class="find" id="find"></div>
      <div class="now-at" title="Время медцентра"><b id="time"></b><small id="date"></small></div><div class="net" id="net" role="status"></div>
      ${visible('notices') && html`<button class="round" data-go="notices" aria-label="Уведомления" title="Уведомления">${icon('bell')}<i class="cnt" data-cnt="notices" hidden></i></button>`}${tabsOf('chats').length > 0 && html`<button class="round" data-go="${tabsOf('chats')[0]}" aria-label="Непрочитанные сообщения" title="Непрочитанные сообщения">${icon('chat')}<i class="cnt" data-sum="chats" hidden></i></button>`}
      <button class="me" data-go="settings" title="${m ? [m.name, jobOf(m), me.device.name].join(', ') : me.name}">${m ? avatar(m.name, m.photo) : avatar(me.name, me.photo)}<span><b>${m ? m.name : me.name}</b><small>${m ? jobOf(m) : html`Общий вход`}</small><small>${m ? me.device.name : '@' + me.login}</small></span></button>
      ${m && html`<button class="round" data-lock aria-label="Закрыть экран" title="Закрыть экран">${icon('lock')}</button>`}</header><div><div id="asks" role="status"></div><div id="callask"></div></div>
    <main id="view" tabindex="-1"></main></div><button class="shade" tabindex="-1" aria-label="Закрыть меню"></button></div>`);
  // Меню на телефоне: открывается кнопкой, закрывается выбором раздела, нажатием рядом, клавишей Esc или свайпом влево.
  const menu = (on) => { $('.shell').classList.toggle('menu', on); $('[data-menu]').setAttribute('aria-expanded', on); if (on) $('#nav .on')?.scrollIntoView({ block: 'nearest' }); };
  let x0 = null;
  $('.shell').onkeydown = (e) => { if (e.key === 'Escape') menu(false); };
  $('.shell').ontouchstart = (e) => { x0 = $('.shell').classList.contains('menu') ? e.touches[0].clientX : null; };
  $('.shell').ontouchend = (e) => { if (x0 !== null && x0 - e.changedTouches[0].clientX > 60) menu(false); x0 = null; };
  $('.shell').onclick = (e) => {
    if (e.target.closest('[data-menu]')) return menu(true);
    if (e.target.closest('.shade, aside button')) menu(false);
    if (e.target.closest('button#place')) return choosePlace();
    const b = e.target.closest('nav [data-go], .top [data-go], .tabs [data-go], [data-slim], [data-exit], [data-lock]'); if (!b) return;
    if (b.dataset.go) go(b.dataset.go);
    if ('slim' in b.dataset) { setSlim(!slim()); $('.shell').classList.toggle('slim', slim()); }
    if ('exit' in b.dataset) askLogout();
    if ('lock' in b.dataset) run(b, lock);
  };
  find = search($('#find'), { can, go, nav: NAV.filter(([k]) => visible(k)) });
  tick(); showNet(online); showCounts(); asks(); if (can('chats')) askAccess($('#callask')).catch(() => {});
}
const asks = () => { const who = me, el = $('#asks'); if (el && can('chats') && !locked) showAsks(el, () => me === who && !locked); };
// Часы идут в поясе медцентра, как и график.
function tick() { const t = $('#time'); if (t) { t.textContent = clock(new Date()); $('#date').textContent = dayLong(localDay()); } }
setInterval(tick, 5000);
function showNet(ok) {
  const was = online, el = $('#net'); online = ok;
  if (el && (was !== ok || !el.textContent)) { el.classList.toggle('off', !ok); draw(el, ok ? html`<span>На связи</span>` : html`<span>Нет связи</span>`); el.title = ok ? tr('Связь с сервером есть') : tr('Нет связи с сервером'); }
}
addEventListener('offline', () => showNet(false));
addEventListener('online', () => { poll().catch(() => {}); });
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK' && find && $('#find') && !$('#dlg').open) { e.preventDefault(); find.focus(); } });
export const askLogout = () => confirmDialog(tr('Выйти из кабинета?'), tr('Ключ переписки останется на этом компьютере в защищённом виде. После входа она снова откроется.'), tr('Выйти'), logout);

// ---- Закрытый экран: после простоя или по кнопке. Данные убираем со страницы, сервер их тоже не отдаёт. ----
let locked = false, active = Date.now(), marked = 0;
// Последнее действие общее для всех вкладок этого человека: простоявшая вкладка не закрывает ту, где работают.
const ACTIVE = 'hk_clinic_active', whoAmI = () => String(me?.member?.id || me?.login || me?.id);
function touch() { active = Date.now(); if (me && active - marked > 3000) { marked = active; localStorage.setItem(ACTIVE, whoAmI() + '|' + active); } }
function last() { const [who, at] = (localStorage.getItem(ACTIVE) || '').split('|'); return me && who === whoAmI() && +at <= Date.now() ? Math.max(active, +at) : active; }
/** Время без действий вышло: закрываем. Проверяем и по часам, и при первом движении: после сна компьютера часы страницы отстают. */
const idle = () => { if (talking()) { touch(); return false; } if (!me?.lockMinutes || locked || Date.now() - last() <= me.lockMinutes * 60000) return false; (me.member ? lock() : lockShared()).catch(() => {}); return true; };
for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(ev, () => { if (!idle()) touch(); }, { passive: true, capture: true });
for (const ev of ['focus', 'pageshow']) addEventListener(ev, idle);
document.addEventListener('visibilitychange', idle);
setInterval(idle, 5000);
// Отметка значит, что сервер ещё не узнал о блокировке (нет связи): после перезагрузки страница сначала закроет сеанс, а потом спросит данные.
const LOCKED = 'hk_clinic_locked';
const gone = (e) => { if (e.status !== 401) throw e; };
/** Закрыть сеанс на сервере. name: логин общего входа. В браузере на его месте уже может быть сеанс врача или пациента, чужой не трогаем. */
async function cut(name = null) {
  await (name === null ? post('/app/clinic/lock') : api('GET', '/app/me').then((u) => (u.role === 'clinic' && (u.login || '') === name ? post('/app/auth/logout') : null))).catch(gone);
  localStorage.removeItem(LOCKED);
}
let closing = Promise.resolve();   // войти снова можно только после того, как прежний сеанс закрыт
async function lock() { if (locked) return; await hangUp(); localStorage.setItem(LOCKED, '1'); showLock(); await cut(); }

// Начатая форма: если в ней что то ввели, раздел и окно снимаются со страницы как есть и вернутся после входа того же человека.
let typed = null, kept = null;
document.addEventListener('input', (e) => { const f = !locked && e.target.closest('#view form, #dlg form'); if (f) typed = f; }, true);
function hide() {
  const d = $('#dlg'), keep = typed?.isConnected && !locked;
  document.querySelectorAll('dialog[open]').forEach((x) => { if (x !== d || !keep) x.close(); });
  if (!keep) { kept = null; turn++; if (leave) { const f = leave; leave = null; f(); } return root.replaceChildren(); }
  kept = { d: d.open ? d : null, top: [...document.querySelectorAll('#view, #dlg .dlg-body')].map((x) => [x, x.scrollTop]) };
  if (kept.d) { const empty = document.createElement('dialog'); empty.id = 'dlg'; d.replaceWith(empty); empty.dispatchEvent(new Event('toggle')); }   // событие: полоса окна программы больше не затемнена
  kept.nodes = [...root.childNodes]; root.replaceChildren();
}
/** Экран снова открыт: вернуть начатое или открыть тот же раздел заново. */
function reveal() {
  locked = false; touch(); localStorage.removeItem(LOCKED);
  const k = kept; kept = null;
  if (!k) { shell(); go(cur); } else {
    root.replaceChildren(...k.nodes);
    if (k.d) { $('#dlg').replaceWith(k.d); if (k.d.open) { k.d.removeAttribute('open'); k.d.showModal(); } }
    k.top.forEach(([x, y]) => { x.scrollTop = y; });
    tick(); showCounts(); asks();
  }
  poll();
}
/** Общий вход: сеанс на сервере закрываем, дальше снова пароль медцентра. */
async function lockShared() {
  const was = me; hide(); locked = true; localStorage.setItem(LOCKED, '1');
  login(tr('Кабинет закрыт. Введите пароль снова'), null, was.login || '');
  await (closing = cut(was.login || ''));
}
function showLock(name = me?.member?.name, pin = me?.pin, ways = me?.ways) {
  if (locked || !name) return;
  hide(); locked = true;
  lockScreen(root, { name, pin, ways, done: async () => {
    if (!me) { locked = false; localStorage.removeItem(LOCKED); return enter(); }
    // Пока вкладка была закрыта, в соседней мог войти другой сотрудник: начатое прежним ему не показываем.
    if ((await get('/app/clinic/me')).member.id !== me.member.id) return restart();
    reveal();
  }, out: logout });
}

// ---- Новые события ----
function showCounts() {
  for (const k of Object.keys(counts)) { for (const el of $$(`[data-cnt="${k}"]`)) { el.hidden = !counts[k]; el.textContent = counts[k] > 99 ? '99+' : counts[k]; } }
  for (const el of $$('[data-sum]')) { const sum = me ? tabsOf(el.dataset.sum).reduce((s, k) => s + (counts[k] || 0), 0) : 0; el.hidden = !sum; el.textContent = sum > 99 ? '99+' : sum; }
  window.hkDesktop?.badge(counts.chats + counts.crew + counts.notices);
}
async function poll() {
  if (!me || locked) return;
  const who = me;
  const watching = me.member && has('booking') && can('appts.view');
  const [n, list, asked, wait, team] = await Promise.all([can('notices') ? get('/app/notifications?lang=' + LANG).catch(() => null) : null, can('chats') ? get('/app/chats').catch(() => null) : null, watching && has('doctors') ? get('/app/clinic/asks').catch(() => null) : null, watching && can('appts.manage') ? get('/app/clinic/appts/waiting').catch(() => null) : null, me.member ? get('/app/clinic/chat/unread').catch(() => null) : null]);
  if (me !== who) return;
  if (asked || wait) counts.board = (asked || []).length + (wait || []).length;
  if (n) counts.notices = n.unread;
  if (list) counts.chats = list.reduce((s, c) => s + c.unread, 0);
  if (team) { counts.crew = team.unread; pass(team.wait); }
  showCounts();
  if (me.member && !n && !list && !asked && !team) await get('/app/clinic/me').catch(() => {});   // сеанс живёт, пока кабинет открыт
  if ((!n && can('notices')) || (!list && can('chats'))) return;
  // О том, что было до запуска, не напоминаем. Текста переписки в уведомлении компьютера нет: он медицинский.
  const fresh = new Map([...(n?.items || []).filter((x) => !x.read).map((x) => ['n' + x.id, { title: x.title, body: x.body, page: x.open }]),
    ...(list || []).filter((c) => c.unread && !c.last.me).map((c) => ['m' + c.last.id, { title: c.peer.name, body: tr('Новое сообщение'), page: 'chat:' + c.id }]),
    ...(team?.last || []).map((m) => ['t' + m.id, { title: m.name, body: m.all ? tr('Новое сообщение в общем чате') : tr('Новое сообщение от коллеги'), page: 'crew:' + m.chat }]),
    // У кого раздела «Уведомления» нет, тот узнаёт о просьбе врача и о новой записи отсюда.
    ...(can('notices') ? [] : asked || []).map((k) => ['a' + k.id, { title: tr('Просьба врача'), body: k.doctor, page: 'board' }]),
    ...(can('notices') ? [] : wait || []).map((a) => ['w' + a.id, { title: tr('Новая запись ждёт подтверждения'), body: LAB ? a.patient : a.doctor, page: 'board' }])]);
  if (seen) for (const [k, v] of fresh) if (!seen.has(k)) tell(v);
  seen = new Set([...(seen || []), ...fresh.keys()].slice(-500));
}
/** Уведомление компьютера: в программе её средствами, в браузере, если человек разрешил и кабинет сейчас не перед глазами. */
function tell(v) {
  if (window.hkDesktop) return window.hkDesktop.notify(v.title, v.body, v.page);
  if (document.hasFocus() || !('Notification' in window) || Notification.permission !== 'granted') return;
  const note = new Notification(v.title, { body: v.body, tag: v.page }); note.onclick = () => { focus(); note.close(); openNotice(v.page); };
}
/** Новым компьютерам коллег нужны ключи чата сотрудников. Кому этот компьютер не доверяет, тому не передаст, поэтому каждый раз не пробуем. */
let passed = '', passes = 0;
function pass(wait) { const k = wait.join(); if (k && (k !== passed || ++passes % 15 === 0)) { passed = k; Crew.start(me.member.id).then(Crew.share).catch(() => { passed = ''; }); } }
window.hkDesktop?.onOpen(openNotice);

// ---- Вход ----
function start(user) {
  me = user; seen = null; locked = false; marked = 0; touch(); if (me.member) localStorage.setItem(MEMBER, me.member.id); localStorage.removeItem(LOCKED);
  me.member ? localStorage.removeItem(NAME) : localStorage.setItem(NAME, me.login || '');
  localStorage.setItem('hk_session', whoKey(me));   // по этому имени e2ee.js видит, что вошли; ключи лежат под номером аккаунта
  // Язык писем медцентру: какой выбрал владелец (или кто вошёл с общим паролем).
  if (!me.member || me.member.role === 'owner') post('/app/me/lang', { lang: LANG }).catch(() => {});
  listen(can('chats') ? { go } : null);
  shell(); go('home'); poll(); offerPin(user, () => me === user && !locked);
  clearInterval(timer); let n = 0; timer = setInterval(() => { asks(); if (++n % 36 === 0 && !locked) rekey(user); if (online && ++beat % 4) return; poll().catch(() => {}); }, 5000);
  if (me.member) Crew.start(me.member.id).catch(() => {});   // ключи нужны коллегам заранее, даже если чат ещё не открывали
  if (can('chats')) window.HKE2EE?.init().then(() => { if (me === user) linkResume(); return rekey(user); }).catch(() => {});
  else keys(user);
}
/** Ключ результатов анализов: владелец меняет устаревший, остальные передают его новым компьютерам коллег. */
const keys = (user) => (me === user && me.member && me.results && !locked ? keepResults(me) : null);
/** Ключ переписки меняет рабочее место владельца. Уволить сотрудника может и главврач, поэтому проверяем и пока кабинет открыт. */
const rekey = (user) => Promise.resolve(me === user && can('chats') && (!me.member || me.member.role === 'owner') ? window.HKE2EE?.rotateIfDue() : null).catch(() => {}).then(() => { if (me === user && !locked && !$('#dlg').open) lostBackup(); return keys(user); });
function stop() {
  if (!me && !locked) return;
  // Что бы ни случилось по пути, экран с данными пациентов закрывается.
  try { me = null; clearInterval(timer); listen(null); counts.chats = counts.crew = counts.notices = 0; showCounts(); } catch (e) { console.error(e); }
  localStorage.removeItem('hk_session'); localStorage.removeItem(LOCKED); localStorage.removeItem(NAME);
  if (!staffMode) sessionStorage.setItem(SHARED, '1');
  restart();
}
// Переписка, записи и карточки пациентов остаются в памяти страницы, поэтому следующий человек всегда начинает с новой.
const NAME = 'hk_clinic_shared_name';   // последним работал общий вход: программа откроется с его паролем
const MEMBER = 'hk_clinic_member';   // кто из сотрудников вошёл в этом браузере: у всех один логин медцентра
const SHARED = 'hk_clinic_shared';   // вышли из общего входа: после перезагрузки открываем его же
function restart() { root.replaceChildren(); document.querySelectorAll('dialog[open]').forEach((d) => d.close()); location.reload(); }
// Страницу вернула кнопка «Назад» или в другой вкладке вошёл другой человек.
addEventListener('pageshow', (e) => { if (e.persisted) restart(); });
addEventListener('storage', (e) => { if (e.key === 'hk_session' && e.newValue && e.newValue !== 'null' && me && e.newValue !== whoKey(me)) restart();
  if (e.key === MEMBER && e.newValue && me?.member && e.newValue !== String(me.member.id)) restart(); });
const whoKey = (u) => JSON.stringify('@' + (u.login || u.id));
// Сеанс закрыли. Общий вход при этом мог закрыть себя сам: тогда на экране уже стоит вопрос о пароле.
setHooks({ logout: () => { if (!locked || staffMode) stop(); }, lock: () => showLock(), confirm: confirmIdentity, net: showNet, idle: () => locked || (!talking() && Date.now() - last() > 30000) });
export async function logout() { await hangUp(); await post(staffMode ? '/app/clinic/logout' : '/app/auth/logout'); stop(); }

// ---- Сотрудник ----
let staffMode = false;
const useStaff = (on) => { staffMode = on; setStaff(on); };
/** Открыть кабинет сотрудника, если его сеанс действует. */
async function enter() {
  const s = await get('/app/clinic/state');
  if (s.locked) return showLock(s.name, s.pin, s.ways);
  const [user, info, branches] = await Promise.all([get('/app/me'), get('/app/clinic/me'), getBranches()]);
  if (setKind(info.clinic.kind)) return location.reload();   // на этом компьютере был вход другого учреждения: слова и разделы у него свои
  loadPlace(info.member.id, branches, info.member.role === 'owner');
  start({ ...user, ...info, branches });
}
function first(note = '') {
  useStaff(true);
  welcome(root, { note, done: enter, shared: () => { useStaff(false); login(); } });
}

async function accept(user) {
  if (user.role === 'clinic') {
    if (setKind()) return location.reload();
    if (!locked || !me) return start(await api('GET', '/app/me'));   // в ответе на вход нет минут до блокировки
    if (user.id !== me.id) { localStorage.removeItem(LOCKED); localStorage.setItem(NAME, user.login || ''); return restart(); }   // вошёл другой медцентр: начинаем с чистой страницы
    return reveal();
  }
  await post('/app/auth/logout').catch(() => {});
  login(tr('Этот кабинет для медцентров. Врачи и пациенты пользуются приложением HealKap на телефоне.'));
}

function login(note = '', captcha = null, name = '') {
  draw(root, html`<div class="login"><form class="card"><span class="wm" role="img" aria-label="HealKap"></span><h1>Медцентр</h1><p class="muted">Общий вход с логином и паролем медцентра</p>
    <label>Логин<input name="login" autocomplete="username" maxlength="40" value="${name}" required></label>
    <label>Пароль<input name="password" type="password" autocomplete="current-password" maxlength="128" required></label>
    ${captcha && html`<img class="captcha" src="${captcha.image}" alt="Код с картинки"><label>Код с картинки<input name="captcha" autocomplete="off" maxlength="12" required></label>`}
    <p class="error" role="alert">${note}</p><button class="btn primary">Войти</button><p class="muted small">Восстановление пароля: в приложении на healk.site</p><button type="button" class="link" data-staff>Войти как сотрудник</button>${langLine()}</form></div>`);
  const form = $('form'), btn = $('.primary', form), err = $('.error', form);
  $(name ? '[name=password]' : '[name=login]', form).focus();
  $('[data-staff]', form).onclick = () => (locked ? cut(localStorage.getItem(NAME) || '').then(() => { localStorage.removeItem(NAME); restart(); }, (e) => { err.textContent = errText(e); }) : first());
  form.onsubmit = async (e) => {
    e.preventDefault(); if (btn.disabled) return;
    btn.disabled = true; err.textContent = '';
    const v = Object.fromEntries(new FormData(form));
    await closing.catch(() => {});
    try {
      const r = await post('/app/auth/login', { login: v.login.trim(), password: v.password, ...(captcha ? { captchaId: captcha.id, captchaAnswer: v.captcha.trim() } : {}) });
      if (r.twofa) return second(r.ticket, v.login);
      await accept(r.me);
    } catch (x) {
      const text = errText(x) + (x.data?.note ? ': ' + x.data.note : '');
      // Картинка с кодом одноразовая: после любой ошибки нужна новая.
      if (captcha || x.data?.captcha || x.code === 'captcha_required') { const c = await get('/app/auth/captcha').catch(() => null); if (c) return login(text, c, v.login); }
      err.textContent = text; btn.disabled = false;
    }
  };
}
function second(ticket, name) {
  draw(root, html`<div class="login"><form class="card"><span class="wm" role="img" aria-label="HealKap"></span><h1>Подтвердите вход</h1><p class="muted">Введите код из приложения аутентификатора или запасной код</p>
    <label>Код<input name="code" autocomplete="one-time-code" minlength="6" maxlength="20" required></label><p class="error" role="alert"></p>
    <button class="btn primary">Войти</button><button type="button" class="btn" data-back>Назад</button></form></div>`);
  const form = $('form'), btn = $('.primary', form);
  $('input', form).focus(); $('[data-back]', form).onclick = () => login('', null, name);
  form.onsubmit = async (e) => {
    e.preventDefault(); if (btn.disabled) return; btn.disabled = true;
    try { await accept((await post('/app/auth/login/2fa', { ticket, code: $('input', form).value.trim() })).me); }
    catch (x) { if (x.code === 'ticket_expired') return login(errText(x), null, name); $('.error', form).textContent = errText(x); btn.disabled = false; }
  };
}

async function boot() {
  const shared = sessionStorage.getItem(SHARED); sessionStorage.removeItem(SHARED);
  // Сначала сеанс сотрудника, затем общий вход медцентра.
  const mark = !!localStorage.getItem(LOCKED), name = localStorage.getItem(NAME);
  if (mark) { useStaff(name === null); try { await cut(name); } catch (e) { return broken(e); } }
  useStaff(true);
  try { return await enter(); } catch (e) { if (e.status !== 401) return broken(e); }
  useStaff(false);
  try {
    const user = await api('GET', '/app/me');
    // В браузере сеанс общий с приложением HealKap: чужой сеанс не трогаем, пока человек сам не войдёт как медцентр.
    if (user.role === 'clinic') { if (setKind()) return location.reload(); start(user); } else (shared || name !== null ? login() : first());
  }
  catch (e) {
    if (e.status === 401) return name ? login(tr('Кабинет закрыт. Введите пароль снова'), null, name) : shared ? login() : first();
    broken(e);
  }
}
function broken(e) {
  draw(root, html`<div class="login"><div class="card"><span class="wm" role="img" aria-label="HealKap"></span><h1>Медцентр</h1><p>${errText(e)}</p><button class="btn primary">Повторить</button></div></div>`);
  $('button').onclick = (x) => run(x.target, boot);
}
// Файл, брошенный мимо переписки, не должен открываться вместо программы.
for (const ev of ['dragover', 'drop']) addEventListener(ev, (e) => e.preventDefault());
addEventListener('unhandledrejection', (e) => { if (me) toast(errText(e.reason)); });
boot();
