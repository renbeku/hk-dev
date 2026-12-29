// Смена подписки в приложении без браузера: subs.js, posts.js и seller.js целиком, сервер подставной.
// Право писать посты и продавать товары меняется сразу, а не при следующей проверке раз в минуту.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../../' + f, import.meta.url), 'utf8'), tick = (n = 10) => new Promise((r) => setTimeout(r, n));

function phone({ plan = 'free', endsAt = null, role = 'clinic' } = {}) {
  const on = {}, els = {}, calls = [], timers = [], cls = new Set(), srv = { plan, endsAt, used: !!endsAt, slow: null, orders: [] };
  const el = () => ({ innerHTML: '', textContent: '', hidden: false, on: {}, addEventListener(t, f) { this.on[t] = f; }, classList: { add() {}, remove() {}, toggle() {} } });
  const app = read('app.js'), helper = app.slice(app.indexOf('window.hkRetry = '), app.indexOf('// Сменилась своя подписка'));
  const json = () => ({
    '/api/app/subscription': { plan: srv.plan, currency: null, trial: { active: srv.plan !== 'free', endsAt: srv.plan !== 'free' ? srv.endsAt : null, days: 3, can: !srv.used, reason: null }, next: srv.plan !== 'free' ? { plan: 'free', at: srv.endsAt } : null, plans: ['free', 'pro'].map((id) => ({ id, prices: [], features: {} })), history: [] },
    '/api/app/posts/my': { can: srv.plan !== 'free', reason: 'not_in_plan', items: [], maxPhotos: 5 },
    '/api/app/sales': { orders: srv.orders },
    '/api/app/market/my': { can: srv.plan !== 'free', reason: 'not_in_plan', limit: 5, used: 0, products: [], rules: [], currency: 'USD' },
  });
  const fetch = async (u, o) => {
    calls.push(u); if (srv.off && !(srv.off === 'get' && o.method === 'POST')) throw new Error('offline');
    if (u.endsWith('/trial')) return Object.assign(srv, { plan: JSON.parse(o.body).plan, used: true, endsAt: new Date(Date.now() + 3 * 864e5).toISOString() }), { ok: true, status: 200, json: async () => ({ ok: true, endsAt: srv.endsAt }) };
    if (u.endsWith('/trial/end')) Object.assign(srv, { plan: 'free', endsAt: null });
    const body = json()[u] || {}; if (srv.slow) await srv.slow;
    return { ok: true, status: 200, json: async () => body };
  };
  const add = (t, f) => { (on[t] ||= []).push(f); }, fire = (t, detail) => (on[t] || []).forEach((f) => f({ type: t, detail }));
  const w = { fetch, console, Date, Blob, HK_ROLE: role, HK_UID: 'A', current: 'feed', toast() {}, icon: () => '', rub: () => '', addEventListener: add, dispatchEvent: (e) => fire(e.type), Event: class { constructor(type) { this.type = type; } },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: (i) => { if (timers[i - 1]) timers[i - 1].off = true; },
    document: { visibilityState: 'visible', getElementById: (id) => (els[id] ||= el()), addEventListener: (t, f) => add('doc:' + t, f), querySelectorAll: () => [], documentElement: { classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)) } } } };
  w.window = w; vm.createContext(w); vm.runInContext(helper, w); for (const f of ['subs.js', 'posts.js', 'seller.js']) vm.runInContext(read(f), w);
  const tap = (k) => els.sbBody.on.click({ target: { closest: (s) => (s === '[data-sb]' ? { dataset: { sb: k } } : null) } });
  return { srv, els, calls, fire, timer: () => timers.filter((t) => !t.off).at(-1), pick: async (k) => { await tap(k); await tap(k); await tick(); }, can: () => [cls.has('can-post'), !els.mpAdd.hidden] };
}

test('начало и конец пробного периода: посты и товары открываются и закрываются сразу', async () => {
  const p = phone(); p.fire('hk-role'); await tick(); assert.deepEqual(p.can(), [false, false]);
  await p.pick('pro'); assert.deepEqual(p.can(), [true, true]);
  await p.pick('end'); assert.deepEqual(p.can(), [false, false]);
});

test('врач: «Моих товаров» нет ни на какой подписке, «Заказы покупателей» только если остались прежние', async () => {
  const p = phone({ plan: 'pro', role: 'doctor' }); p.fire('hk-role'); await tick();
  assert.deepEqual([p.can()[0], p.els.rowGoods.hidden, p.els.slGoods.hidden, p.els.rowSales.hidden], [true, true, true, true]); assert.ok(!p.calls.includes('/api/app/market/my'));
  p.srv.orders = [{ id: '1', no: 1, status: 'done', items: [], total: 1, currency: 'USD', createdAt: new Date().toISOString() }]; p.fire('screen', 'settings'); await tick();
  assert.deepEqual([p.els.rowGoods.hidden, p.els.rowSales.hidden], [true, false]);
  const c = phone(); c.fire('hk-role'); await tick(); assert.deepEqual([c.els.rowGoods.hidden, c.els.slGoods.hidden, c.els.rowSales.hidden], [false, false, false]);
});

test('пробный период закончился сам: права закрываются в этот момент, даже если экран подписки не открывали', async () => {
  const p = phone({ plan: 'pro', endsAt: new Date(Date.now() + 5000).toISOString() }); p.fire('hk-role'); await tick(); assert.deepEqual(p.can(), [true, true]);
  const t = p.timer(); assert.ok(t.ms > 4000 && t.ms <= 6000, String(t.ms));
  Object.assign(p.srv, { plan: 'free', endsAt: null }); await t.f(); await tick(); assert.deepEqual(p.can(), [false, false]);
});

test('ответ, запрошенный до смены подписки, прежние права не возвращает', async () => {
  const p = phone(); p.fire('hk-role'); await tick();
  let go; p.srv.slow = new Promise((r) => { go = r; }); p.fire('screen', 'settings'); await tick(); p.srv.slow = null;
  await p.pick('pro'); assert.deepEqual(p.can(), [true, true]);
  go(); await tick(); assert.deepEqual(p.can(), [true, true]);
});

test('обычное открытие экранов событие о смене подписки не вызывает', async () => {
  const p = phone({ plan: 'pro', endsAt: new Date(Date.now() + 864e5).toISOString() }); p.fire('hk-role'); await tick();
  const n = p.calls.filter((u) => u.endsWith('/market/my')).length; p.fire('screen', 'subscription'); await tick();
  assert.equal(p.calls.filter((u) => u.endsWith('/market/my')).length, n);
});

test('связь пропала сразу после начала: экран верный, права появляются, как только связь вернулась', async () => {
  const p = phone(); p.fire('hk-role'); await tick(); p.srv.off = 'get';
  await p.pick('pro'); assert.equal(p.els.cntSub.textContent, 'Pro'); assert.match(p.els.sbBody.innerHTML, /Завершить пробный период/); assert.doesNotMatch(p.els.sbBody.innerHTML, /Точно начать/);
  p.srv.off = null; p.fire('online'); await tick(); assert.deepEqual(p.can(), [true, true]);
});

test('запуск без связи и окончание без связи: права верны сразу после её возвращения', async () => {
  const p = phone({ plan: 'pro', endsAt: new Date(Date.now() + 5000).toISOString() }); p.srv.off = 'all'; p.fire('hk-role'); await tick(); assert.equal(p.can()[0], false);
  p.srv.off = null; p.fire('online'); await tick(); assert.deepEqual(p.can(), [true, true]);
  p.srv.off = 'all'; Object.assign(p.srv, { plan: 'free', endsAt: null }); await p.timer().f(); await tick();
  p.srv.off = null; p.fire('online'); await tick(); assert.deepEqual(p.can(), [false, false]);
  const n = p.calls.length; p.fire('online'); await tick(); assert.equal(p.calls.length, n, 'после удачи лишних запросов нет');
});
