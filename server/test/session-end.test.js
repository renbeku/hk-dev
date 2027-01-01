// Конец сеанса на общем телефоне (auth.js) без браузера: после любого выхода страница закрывается и загружается заново,
// от прошлого аккаунта на устройстве остаются только ключи переписки.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../auth.js', import.meta.url), 'utf8');
const cut = (from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return src.slice(i, j); };
const tick = (n = 20) => new Promise((r) => setTimeout(r, n));
const A = { phone: '@maria', first: 'Maria', uid: 'A', server: true }, B = { phone: '@john', first: 'John', uid: 'B', server: true };
const PINS = 'hk_e2ee_pins:@maria';

/** Одна загрузка страницы. Хранилище телефона переживает перезагрузку, память страницы нет. */
function page(store, { me = 200, reply = () => 200, photos = null } = {}) {
  const on = {}, log = { reload: 0, sent: [], cover: false, toast: [], closed: 0 }, session = {};
  const box = (s) => ({ getItem: (k) => s[k] ?? null, setItem: (k, v) => { s[k] = String(v); }, removeItem: (k) => { delete s[k]; } });
  const background = { inert: false }, alreadyInert = { inert: true }, layer = { hidden: true, classList: { remove() {}, contains() { return false; } } };
  layer.parentElement = { children: [background, alreadyInert, layer] };
  const w = { log, setTimeout, clearTimeout, console, Promise, layer, background, alreadyInert, applyAcct: (a) => { w.HK_UID = a.uid; }, toast: (t) => log.toast.push(t),
    localStorage: box(store), sessionStorage: box(session),
    location: { origin: 'https://x', pathname: '/', replace: () => { log.reload++; }, reload: () => { log.reload++; } },
    navigator: { serviceWorker: { getRegistration: async () => ({ getNotifications: async () => [{ close: () => { log.closed++; } }] }) } },
    // Хранилище «Недавних» фото; photos = null: его на телефоне ещё нет.
    indexedDB: { open: () => { const r = { transaction: { abort: () => setTimeout(() => r.onerror(), 1) } }; setTimeout(() => (photos ? r.onsuccess() : r.onupgradeneeded()), 1);
      r.result = { transaction: () => { const t = { objectStore: () => ({ openCursor: () => { const c = {}, list = [...(photos || [])]; let i = 0;
        const next = () => setTimeout(() => { const value = list[i++]; c.result = value ? { value, delete: () => photos.splice(photos.indexOf(value), 1), continue: next } : null; c.onsuccess(); if (!value) t.oncomplete(); }, 0); next(); return c; } }) }; return t; } };
      return r; } },
    document: { hidden: false, documentElement: { classList: { add: () => { log.cover = true; } } }, addEventListener: (t, f) => { (on[t] ||= []).push(f); } },
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    fetch: async (url, o = {}) => { log.sent.push(url); const status = url.endsWith('/app/me') ? me : reply(url, o); return { url: 'https://x' + url, status, ok: status === 200, json: async () => ({}) }; } };
  w.window = w; vm.createContext(w);
  vm.runInContext(`const LS = { get: (k) => JSON.parse(localStorage.getItem(k)), set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) }; const accts = () => LS.get('hk_accts') || {}; const roleAt = () => ''; const lk = { hidden: true }, knowNp = async () => {}, mustLock = () => false, keepCode = () => {};
    ${cut('  // Невидимые шаги и приложение под входом', '  let sw0 = null;')}\n${cut('  let own = LS.get', '  function open() {')}\n${cut('  window.hkLogout = ', "  document.addEventListener('submit'")}\nwindow.login = login; window.authShow = authShow; window.authHide = authHide;`, w);
  return { w, log, fire: (t, e) => (on[t] || []).forEach((f) => f(e)) };
}
const signedIn = (a) => ({ hk_session: JSON.stringify(a.phone), hk_accts: JSON.stringify({ [a.phone]: a }), hk_lock: '{}', hk_lang: 'ru', [PINS]: '{}' });
const left = (store) => { assert.equal(store.hk_session, undefined); assert.equal(store.hk_accts, '{}', 'копия профиля стёрта'); assert.equal(store.hk_lock, undefined, 'код экрана прошлого человека стёрт'); assert.equal(store[PINS], '{}', 'проверенные ключи собеседников остались'); };

test('кнопка «Выйти»: экран закрыт сразу, запрос ушёл, страница загружается заново, следующий человек входит на чистой', async () => {
  const store = signedIn(A), p = page(store);
  p.w.hkLogout('Вы вышли из аккаунта');
  assert.ok(p.log.cover, 'закрыт в тот же миг'); assert.deepEqual(p.log.sent, ['/api/app/auth/logout']); left(store);
  p.w.hkLogout(); await tick();
  assert.equal(p.log.reload, 1); assert.equal(p.log.sent.length, 1, 'второе нажатие ничего не делает'); assert.equal(p.log.closed, 1, 'показанные уведомления убраны');
  const q = page(store); store.hk_accts = JSON.stringify({ '@john': B }); await q.w.login(B, true);
  assert.equal(q.log.reload, 0); assert.equal(store.hk_session, '"@john"'); assert.equal(q.w.HK_UID, 'B');
});

test('«Недавние» фото стираются и под номером аккаунта, и под прежним ником, чужие остаются', async () => {
  const photos = ['#A', '@maria', '#B', '@john'].map((acct) => ({ acct })), p = page(signedIn(A), { photos });
  p.w.hkLogout(); await tick(60);
  assert.deepEqual(photos.map((x) => x.acct), ['#B', '@john']); assert.equal(p.log.reload, 1);
});

test('запрос выхода завис: экран всё равно закрыт, перезагрузка не ждёт дольше двух секунд', async () => {
  const p = page(signedIn(A)), f = p.w.hkLogout; p.w.hkMarketOut = () => new Promise(() => {});
  f(); assert.ok(p.log.cover); await tick(1700); assert.equal(p.log.reload, 1);
});

test('сеанс закрыт сервером посреди работы: любой ответ 401 проверяется и закрывает экран', async () => {
  const store = signedIn(A), p = page(store, { me: 401, reply: () => 401 });
  await p.w.fetch('/api/app/chats'); await tick();
  assert.ok(p.log.cover); assert.equal(p.log.reload, 1); left(store);
});

test('ответ 401 на одно действие при живом сеансе никого не выбрасывает', async () => {
  const store = signedIn(A), p = page(store, { reply: () => 401 });
  await p.w.fetch('/api/app/me/password', { method: 'POST' }); await tick();
  assert.equal(p.log.cover, false); assert.equal(p.log.reload, 0); assert.equal(store.hk_session, '"@maria"');
});

test('вход другим человеком без выхода: страница прошлого аккаунта не используется', () => {
  const store = signedIn(A), p = page(store); store.hk_accts = JSON.stringify({ '@maria': A, '@john': B });
  p.w.login(B); assert.ok(p.log.cover); assert.equal(p.log.reload, 1); assert.notEqual(p.w.HK_UID, 'B');
});

test('другая вкладка и кнопка «Назад»: чужой аккаунт не показывается, смена своего логина ничего не закрывает', () => {
  const store = signedIn(A), p = page(store); p.w.HK_UID = 'A';
  p.fire('storage', { key: 'hk_market' }); p.fire('pageshow', { persisted: true }); assert.equal(p.log.reload, 0);
  store.hk_accts = JSON.stringify({ '@maria2': { ...A, phone: '@maria2' } }); store.hk_session = '"@maria2"'; p.fire('storage', { key: 'hk_session' }); assert.equal(p.log.reload, 0, 'тот же человек');
  store.hk_accts = JSON.stringify({ '@john': B }); store.hk_session = '"@john"'; p.w.document.hidden = true; p.fire('storage', { key: 'hk_session' });
  assert.ok(p.log.cover, 'скрытая вкладка закрыта'); assert.equal(p.log.reload, 0); p.w.document.hidden = false; p.fire('visibilitychange'); assert.equal(p.log.reload, 1);
});

test('код пароль: простые коды не принимаются, обычные проходят', () => {
  const w = {}; vm.createContext(w); vm.runInContext(cut('  const weak = ', '\n') + '\nthis.weak = weak;', w);
  for (const v of ['111111', '000000', '123456', '654321', '890123', '321098', '121212', '123123']) assert.equal(w.weak(v), true, v);
  for (const v of ['482915', '112233', '100000', '135790', '123457']) assert.equal(w.weak(v), false, v);
});

test('экран входа ограничивает фокус, а после закрытия восстанавливает прежнее состояние', () => { const p = page({}); p.w.authShow(); assert.equal(p.w.layer.hidden, false); assert.equal(p.w.background.inert, true); assert.equal(p.w.alreadyInert.inert, true); p.w.authHide(); assert.equal(p.w.layer.hidden, true); assert.equal(p.w.background.inert, false); assert.equal(p.w.alreadyInert.inert, true); });
