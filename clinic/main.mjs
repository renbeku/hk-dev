// Вход, боковое меню, переключение разделов и опрос новых событий.
import { $, $$, api, avatar, draw, errText, get, html, icon, post, run, setHooks, setStaff, setTz, toast } from './core.mjs';
import { confirmIdentity, lockScreen, welcome } from './access.mjs';
import { ROLE } from './perms.mjs';
import home from './pages/home.mjs';
import calendar from './pages/calendar.mjs';
import hours from './pages/hours.mjs';
import chats from './pages/chats.mjs';
import doctors from './pages/doctors.mjs';
import page from './pages/page.mjs';
import orders from './pages/orders.mjs';
import reviews from './pages/reviews.mjs';
import notices from './pages/notices.mjs';
import settings from './pages/settings.mjs';
import staff from './pages/staff.mjs';
import devices from './pages/devices.mjs';
import history from './pages/history.mjs';

const PAGES = { home, calendar, hours, chats, doctors, page, orders, reviews, notices, staff, devices, history, settings };
// Раздел, значок, название, право. staff и owner: раздел только для входа сотрудника или владельца.
const NAV = [['home', 'home', 'Главная'], ['calendar', 'cal', 'Записи', 'appts.view'], ['hours', 'clock', 'График', 'schedule.edit'], ['chats', 'chat', 'Сообщения', 'chats'], ['doctors', 'doc', 'Врачи', 'doctors.manage'], ['page', 'page', 'Страница', 'profile.edit'], ['orders', 'bag', 'Заказы', 'orders'], ['reviews', 'star', 'Отзывы'], ['notices', 'bell', 'Уведомления', 'notices'],
  ['staff', 'team', 'Сотрудники', 'owner'], ['devices', 'screen', 'Устройства', 'staff'], ['history', 'log', 'История', 'audit.view'], ['settings', 'gear', 'Настройки']];
/** Есть ли право. Общий вход медцентра может всё, кроме разделов о сотрудниках. */
const can = (p) => !p || (p === 'staff' ? !!me.member : p === 'owner' ? me.member?.role === 'owner' : p === 'audit.view' && !me.member ? false : !me.member || me.member.permissions.includes(p));
const visible = (name) => { const n = NAV.find((x) => x[0] === name); return !!n && can(n[3]); };
// Разделы, на которые ссылаются уведомления сервера.
const OPEN = { schedule: 'calendar', appointments: 'calendar', sales: 'orders', myproducts: 'orders', mypage: 'page', chats: 'chats', profile: 'page', reviews: 'reviews', devices: 'devices' };

const root = $('#root');
let me = null, cur = null, leave = null, turn = 0, timer = 0, seen = null;
const counts = { chats: 0, notices: 0 };

/** Открыть раздел. arg передаётся разделу (например, день календаря). */
async function go(name, arg) {
  if (!me || locked) return;
  if (!visible(name)) name = 'home';
  if (leave) { const f = leave; leave = null; f(); }
  cur = name;
  const my = ++turn, view = $('#view');
  $$('#nav button').forEach((b) => { const on = b.dataset.go === name; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  const el = document.createElement('section');
  el.className = 'page page-' + name;
  view.replaceChildren(el); view.scrollTop = 0;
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
  if (o.startsWith('chat:')) return go('chats', o.slice(5));
  go(OPEN[o] || 'notices');
}

function shell() {
  draw(root, html`<div class="shell"><aside><div class="brand"><img src="/assets/icons/icon-192.png" alt=""><div><b>HealKap</b><small>${me.member ? me.name : 'Медцентр'}</small></div></div>
    <nav id="nav" aria-label="Разделы">${NAV.filter(([k]) => visible(k)).map(([k, i, t]) => html`<button data-go="${k}">${icon(i)}<span>${t}</span><i class="cnt" data-cnt="${k}" hidden></i></button>`)}</nav>
    <div class="who">${me.member ? html`${avatar(me.member.name)}<div><b>${me.member.name}</b><small>${me.member.roleName || ROLE[me.member.role]}, ${me.device.name}</small></div><button class="round" data-lock aria-label="Закрыть экран" title="Закрыть экран">${icon('lock')}</button>` : html`${avatar(me.name, me.photo)}<div><b>${me.name}</b><small>@${me.login}</small></div>`}</div></aside>
    <main id="view" tabindex="-1"></main></div>`);
  $('#nav').onclick = (e) => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); };
  if (me.member) $('[data-lock]').onclick = (e) => run(e.currentTarget, lock);
}

// ---- Закрытый экран: после простоя или по кнопке. Данные убираем со страницы, сервер их тоже не отдаёт. ----
let locked = false, active = Date.now();
for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(ev, () => { active = Date.now(); }, { passive: true, capture: true });
setInterval(() => { if (me?.member && !locked && Date.now() - active > me.lockMinutes * 60000) lock().catch(() => {}); }, 5000);
async function lock() { showLock(); await post('/app/clinic/lock'); }
function showLock(name = me?.member?.name) {
  if (locked || !name) return;
  locked = true; turn++;
  if (leave) { const f = leave; leave = null; f(); }
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  lockScreen(root, { name, done: async () => { locked = false; active = Date.now(); if (!me) return enter(); shell(); go(cur); poll(); }, out: logout });
}

// ---- Новые события ----
function showCounts() {
  for (const k of Object.keys(counts)) { const el = $(`[data-cnt="${k}"]`); if (el) { el.hidden = !counts[k]; el.textContent = counts[k] > 99 ? '99+' : counts[k]; } }
  window.hkDesktop?.badge(counts.chats + counts.notices);
}
async function poll() {
  if (!me || locked) return;
  const who = me;
  const [n, list] = await Promise.all([can('notices') ? get('/app/notifications').catch(() => null) : null, can('chats') ? get('/app/chats').catch(() => null) : null]);
  if (me !== who) return;
  if (n) counts.notices = n.unread;
  if (list) counts.chats = list.reduce((s, c) => s + c.unread, 0);
  showCounts();
  if (me.member && !n && !list) await get('/app/clinic/me').catch(() => {});   // сеанс живёт, пока кабинет открыт
  if ((!n && can('notices')) || (!list && can('chats'))) return;
  // О том, что было до запуска, не напоминаем. Текста переписки в уведомлении компьютера нет: он медицинский.
  const fresh = new Map([...(n?.items || []).filter((x) => !x.read).map((x) => ['n' + x.id, { title: x.title, body: x.body, page: x.open }]),
    ...(list || []).filter((c) => c.unread && !c.last.me).map((c) => ['m' + c.last.id, { title: c.peer.name, body: 'Новое сообщение', page: 'chat:' + c.id }])]);
  if (seen) for (const [k, v] of fresh) if (!seen.has(k)) window.hkDesktop?.notify(v.title, v.body, v.page);
  seen = new Set([...(seen || []), ...fresh.keys()].slice(-500));
}
window.hkDesktop?.onOpen(openNotice);

// ---- Вход ----
function start(user) {
  me = user; seen = null; locked = false; active = Date.now();
  localStorage.setItem('hk_session', JSON.stringify('@' + (me.login || me.id)));   // по этому имени e2ee.js хранит ключи переписки
  shell(); go('home'); poll();
  clearInterval(timer); timer = setInterval(poll, 20000);
  if (can('chats')) window.HKE2EE?.init();
}
function stop() {
  if (!me && !locked) return;
  me = null; locked = false; turn++; clearInterval(timer);
  if (leave) { const f = leave; leave = null; f(); }
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  counts.chats = counts.notices = 0; showCounts();
  localStorage.removeItem('hk_session');
  const wasStaff = staffMode; useStaff(false);
  if (wasStaff) first(); else login();
}
setHooks({ logout: stop, lock: () => showLock(), confirm: confirmIdentity });
export async function logout() { await post(staffMode ? '/app/clinic/logout' : '/app/auth/logout'); stop(); }

// ---- Сотрудник ----
let staffMode = false;
const useStaff = (on) => { staffMode = on; setStaff(on); };
/** Открыть кабинет сотрудника, если его сеанс действует. */
async function enter() {
  const s = await get('/app/clinic/state');
  if (s.locked) return showLock(s.name);
  const [user, info] = await Promise.all([get('/app/me'), get('/app/clinic/me')]);
  start({ ...user, ...info });
}
function first(note = '') {
  useStaff(true);
  welcome(root, { note, done: enter, shared: () => { useStaff(false); login(); } });
}

async function accept(user) {
  if (user.role === 'clinic') return start(user);
  await post('/app/auth/logout').catch(() => {});
  login('Этот кабинет для медцентров. Врачи и пациенты пользуются приложением HealKap на телефоне.');
}

function login(note = '', captcha = null, name = '') {
  draw(root, html`<div class="login"><form class="card"><img src="/assets/icons/icon-192.png" alt=""><h1>HealKap Медцентр</h1><p class="muted">Общий вход с логином и паролем медцентра</p>
    <label>Логин<input name="login" autocomplete="username" maxlength="40" value="${name}" required></label>
    <label>Пароль<input name="password" type="password" autocomplete="current-password" maxlength="128" required></label>
    ${captcha && html`<img class="captcha" src="${captcha.image}" alt="Код с картинки"><label>Код с картинки<input name="captcha" autocomplete="off" maxlength="12" required></label>`}
    <p class="error" role="alert">${note}</p><button class="btn primary">Войти</button><p class="muted small">Восстановление пароля: в приложении на healk.site</p><button type="button" class="link" data-staff>Войти как сотрудник</button></form></div>`);
  const form = $('form'), btn = $('.primary', form), err = $('.error', form);
  $(name ? '[name=password]' : '[name=login]', form).focus();
  $('[data-staff]', form).onclick = () => first();
  form.onsubmit = async (e) => {
    e.preventDefault(); if (btn.disabled) return;
    btn.disabled = true; err.textContent = '';
    const v = Object.fromEntries(new FormData(form));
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
  draw(root, html`<div class="login"><form class="card"><img src="/assets/icons/icon-192.png" alt=""><h1>Подтвердите вход</h1><p class="muted">Введите код из приложения аутентификатора или резервный код</p>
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
  // Сначала сеанс сотрудника, затем общий вход медцентра.
  useStaff(true);
  try { return await enter(); } catch (e) { if (e.status !== 401) return broken(e); }
  useStaff(false);
  try {
    const user = await api('GET', '/app/me');
    // В браузере сеанс общий с приложением HealKap: чужой сеанс не трогаем, пока человек сам не войдёт как медцентр.
    if (user.role === 'clinic') start(user); else first();
  }
  catch (e) {
    if (e.status === 401) return first();
    broken(e);
  }
}
function broken(e) {
  draw(root, html`<div class="login"><div class="card"><h1>HealKap Медцентр</h1><p>${errText(e)}</p><button class="btn primary">Повторить</button></div></div>`);
  $('button').onclick = (x) => run(x.target, boot);
}
// Файл, брошенный мимо переписки, не должен открываться вместо программы.
for (const ev of ['dragover', 'drop']) addEventListener(ev, (e) => e.preventDefault());
addEventListener('unhandledrejection', (e) => { if (me) toast(errText(e.reason)); });
boot();
