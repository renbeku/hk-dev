// Корзина на телефоне (объект SAVED и загрузка витрины из app.js) без браузера: выход, повторный вход, цена, которую видел человек.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../app.js', import.meta.url), 'utf8');
const cut = (from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return src.slice(i, j); };
const ID = '11111111-1111-4111-8111-111111111111', tick = (n = 5) => new Promise((r) => setTimeout(r, n));

function phone(fetch) {
  const store = {}, on = {}, events = [];
  const w = { fetch, setTimeout, clearTimeout, console, AbortController, Event: class { constructor(type) { this.type = type; } }, PRODUCTS: [{ id: ID, price: 15000, currency: 'RUB', inStock: true }], current: 'market',
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    document: { hidden: false, addEventListener() {}, querySelectorAll: () => [], getElementById: () => null },
    addEventListener: (t, f) => { (on[t] ||= []).push(f); }, dispatchEvent: (e) => { events.push(e.type); (on[e.type] || []).forEach((f) => f(e)); } };
  w.window = w; vm.createContext(w);
  vm.runInContext(`const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } }; const pById = id => PRODUCTS.find(p => p.id === id);
    ${cut('const inLang', '/* Просмотры и лайки')}
    const cartSync = () => SAVED.save(), favSync = cartSync, renderPromo = () => {}, renderMarket = () => {}; let cats;
    ${cut('const CART = new Map()', 'window.hkMarketOut')}\n${cut('let marketAt = 0', "addEventListener('online', () => { if (!window.HK")}
    Object.assign(window, { CART, FAVP, SAVED, loadMarket });`, w);
  return { w, events, saved: () => JSON.parse(store.hk_market || '{}'), as: (id) => { w.HK_UID = id; w.dispatchEvent({ type: 'hk-role' }); } };
}
const ok = (j) => ({ ok: true, status: 200, json: async () => j });

test('выход уходит сразу, даже если сохранение ещё в пути, и забирает изменения с собой', async () => {
  let slow; const p = phone((u, o) => (o.method === 'POST' ? new Promise((r) => { slow = r; }) : Promise.resolve(ok({ cart: [], fav: [] }))));
  p.as('A'); await tick(); p.w.FAVP.add(ID); p.w.SAVED.save(); p.w.SAVED.sync(); await tick(); assert.ok(slow, 'сохранение в пути');
  let sent = null; p.w.SAVED.out((b) => { sent = JSON.parse(JSON.stringify(b)); return Promise.resolve(true); });
  assert.deepEqual(sent, [{ items: [{ id: ID, fav: true }] }], 'запрос выхода отправлен в тот же миг');
  assert.equal(p.w.FAVP.size, 0); await tick(); assert.deepEqual(p.saved(), {}, 'на устройстве ничего не осталось');
  p.as('B'); assert.equal(p.w.FAVP.size, 0); slow(ok({ cart: [], fav: [ID] })); await tick(); assert.equal(p.w.FAVP.size, 0, 'ответ прежнего аккаунта в новый не попал');
});

test('выход без сети: изменения ждут следующего входа в этот же аккаунт', async () => {
  let net = false; const got = []; const p = phone(async (u, o) => { if (!net) throw new Error('offline'); if (o.body) got.push(JSON.parse(o.body)); return ok({ cart: [{ id: ID, qty: 2, price: 15000, currency: 'RUB' }], fav: [] }); });
  p.as('A'); await tick(); p.w.CART.set(ID, 2); p.w.SAVED.save(); p.w.SAVED.out(() => Promise.resolve(false)); await tick();
  assert.deepEqual(p.saved(), { A: { todo: { [ID]: { qty: 2, price: 15000, currency: 'RUB' } }, old: [] } });
  net = true; p.as('B'); await tick(); assert.equal(got.length, 0, 'чужие изменения не отправляются');
  p.w.SAVED.out(() => Promise.resolve(true)); await tick(); p.as('A'); await tick(); assert.deepEqual(got, [{ items: [{ id: ID, qty: 2, price: 15000, currency: 'RUB' }] }]);
});

test('витрина: после неудачи можно повторить сразу, открытая корзина узнаёт о любом исходе', async () => {
  let n = 0; const p = phone(async () => { if (++n === 1) throw new Error('offline'); return ok({ products: [] }); });
  await p.w.loadMarket(true); assert.equal(p.w.HK_MARKET_LOADED, undefined); assert.equal(p.w.HK_MARKET_BUSY, false); assert.deepEqual(p.events, ['hk-market']);
  const a = p.w.loadMarket(), b = p.w.loadMarket(); assert.equal(p.w.HK_MARKET_BUSY, true); await Promise.all([a, b]);
  assert.equal(n, 2, 'один запрос на двоих'); assert.equal(p.w.HK_MARKET_LOADED, true); assert.equal(p.events.length, 2);
  await p.w.loadMarket(); assert.equal(n, 2, 'удачная загрузка повторяется не чаще раза в минуту');
});
