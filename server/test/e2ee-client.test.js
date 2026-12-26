// Шифрование на телефоне (e2ee.js) против настоящего сервера: что будет, если сервер подменяет ключи, подписи и устройства.
// Каждый «телефон» — отдельное окружение со своим localStorage и IndexedDB (упрощённая, в памяти).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto, createECDH, createCipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';

const SRC = readFileSync(new URL('../../e2ee.js', import.meta.url), 'utf8');
let app, db, chat;
const U = {};

function fakeIDB() {
  const stores = {};
  class IDBRequest { constructor(v) { this.result = v; } }
  const objectStore = (n) => {
    const { m, kp } = stores[n];
    return {
      get: (k) => new IDBRequest(m.get(k)), getAll: () => new IDBRequest([...m.values()]),
      put: (v, k) => { m.set(kp ? v[kp] : k, v); }, delete: (k) => { m.delete(k); },
      openCursor() {
        const list = [...m], r = {}; let i = 0;
        const step = () => { r.result = i < list.length ? { key: list[i][0], value: list[i][1], continue: () => { i++; step(); } } : null; r.onsuccess(); };
        queueMicrotask(step); return r;
      },
    };
  };
  const conn = {
    objectStoreNames: { contains: (n) => n in stores },
    createObjectStore: (n, o = {}) => { stores[n] = { m: new Map(), kp: o.keyPath }; },
    transaction: () => { const t = { objectStore }; setTimeout(() => t.oncomplete && t.oncomplete()); return t; },
  };
  return { IDBRequest, stores, indexedDB: { open: () => { const r = { result: conn }; setTimeout(() => { if (!Object.keys(stores).length) r.onupgradeneeded(); r.onsuccess(); }); return r; } } };
}
/** Таймеры телефона. Фоновую загрузку новых сообщений (gather, один раз через 8 секунд после запуска) не запускаем:
    на медленной машине она забирает сообщение раньше теста. Остальные таймеры настоящие. */
const SWEEP = 8000;
assert.equal(SRC.split(`gather().catch(() => {}); }, ${SWEEP});`).length, 2, 'в e2ee.js изменился таймер фоновой загрузки: поправьте SWEEP');
const later = (f, ms) => (ms === SWEEP ? setTimeout(() => {}, 0) : setTimeout(f, ms)).unref();
/** Телефон пользователя. disk — память прежнего запуска (перезапуск приложения). */
async function phone(name, disk = { ls: new Map([['hk_session', JSON.stringify('@' + name)]]), idb: fakeIDB() }, expected = 'ready') {
  const { c } = U[name];
  const window = { crypto: webcrypto, indexedDB: disk.idb.indexedDB };
  vm.runInNewContext(SRC, {
    window, crypto: webcrypto, indexedDB: disk.idb.indexedDB, IDBRequest: disk.idb.IDBRequest, navigator: {},
    localStorage: { getItem: (k) => disk.ls.get(k) ?? null, setItem: (k, v) => { disk.ls.set(k, String(v)); }, removeItem: (k) => { disk.ls.delete(k); } },
    fetch: async (url, o) => {
      const r = await c.req(o.method || 'GET', url, o.body === undefined ? undefined : JSON.parse(o.body));
      return { ok: r.status < 400, status: r.status, json: async () => r.json };
    },
    TextEncoder, TextDecoder, btoa, atob, structuredClone, setTimeout: later, clearTimeout, Blob, URL, console,
    Uint8Array, ArrayBuffer,
  });
  const E = window.HKE2EE;
  assert.equal(await E.init(), expected);
  // Важные действия с ключом сервер принимает после подтверждения личности: в приложении его просит окно, здесь отвечаем сразу.
  for (const n of ['revokeDevice', 'resetKey']) { const act = E[n]; E[n] = async (...a) => { assert.equal((await c.post('/api/app/me/confirm', {})).status, 200); return act(...a); }; }
  E.disk = disk; return E;
}
const code = (c) => (e) => e.code === c;
const id = () => webcrypto.randomUUID();
const pair = () => { const e = createECDH('prime256v1'); e.generateKeys(); return e.getPublicKey('base64'); };
const keysOf = async (n) => (await db.query('SELECT enc_pub, sig_pub FROM e2ee_keys WHERE user_id = $1', [U[n].id])).rows[0];
const setKeys = (n, k) => db.query('UPDATE e2ee_keys SET enc_pub = $2, sig_pub = $3 WHERE user_id = $1', [U[n].id, k.enc_pub, k.sig_pub]);
const hideDevices = (n, on) => db.query(`UPDATE e2ee_devices SET revoked_at = ${on ? 'now()' : 'NULL'} WHERE user_id = $1`, [U[n].id]);

before(async () => {
  ({ app, db } = await setup());
  for (const [n, ph, role] of [['P', '+37499700001'], ['D', '+37499700003', 'doctor']]) {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone: ph, code: '123456', role })).status, 200);
    U[n] = { c, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, ph)])).rows[0].id };
  }
  chat = (await U.P.c.post('/api/app/chats', { to: U.D.id })).json.id;
  U.P.e = await phone('P'); U.D.e = await phone('D');
});
after(async () => { await app.close(); await db.end(); });

const send = (from, to, body) => U[from].e.encrypt(chat, { body }, U[to].id, true);
const read = (who, from, enc, mid = id()) => U[who].e.open(chat, enc, U[from].id, mid);

test('обычная переписка: v2 в обе стороны, отправитель известен, повторное открытие из памяти телефона', async () => {
  const a = await send('P', 'D', 'привет'), mid = id();
  assert.equal(JSON.parse(a).v, 2);
  for (let i = 0; i < 2; i++) { const r = await read('D', 'P', a, mid); assert.equal(r.p.body, 'привет'); assert.equal(r.by, U.P.id); }
  assert.equal((await read('P', 'D', await send('D', 'P', 'ответ'))).by, U.D.id);
  await assert.rejects(read('D', 'P', a), 'то же сообщение под другим id не открывается');
});

test('сервер подделывает сообщение от врача: подпись неверна, содержимое не отдаётся', async () => {
  const pub = Buffer.from((await keysOf('P')).enc_pub, 'base64');
  const eph = createECDH('prime256v1'), e = eph.generateKeys(), k = randomBytes(32);
  const gcm = (key, pt, aad) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); if (aad) c.setAAD(Buffer.from(aad)); return [iv, Buffer.concat([c.update(pt), c.final(), c.getAuthTag()])]; };
  const wk = Buffer.from(hkdfSync('sha256', eph.computeSecret(pub), e, 'hk-e2ee-wrap|' + U.P.id, 32));
  const [iv, ct] = gcm(k, JSON.stringify({ body: 'примите 10 таблеток' }), 'hk1|' + chat);
  const env = (s) => JSON.stringify({ v: 1, s, iv: iv.toString('base64'), ct: ct.toString('base64'), e: e.toString('base64'), w: { [U.P.id]: Buffer.concat(gcm(wk, k)).toString('base64') }, g: randomBytes(64).toString('base64') });
  await assert.rejects(read('P', 'D', env(U.D.id)), code('forged'));
  await assert.rejects(read('P', 'D', env(U.P.id)), code('forged'), 'и от моего имени');
});

test('настоящее сообщение v1 открывается один раз: под другим id это повтор', async () => {
  const pk = (await U.P.e.peerKey(U.D.id)).key;
  const v1 = await U.P.e.seal(chat, { body: 'старая схема' }, U.D.id, pk.encPub), mid = id();
  const r = await read('D', 'P', v1, mid); assert.equal(r.p.body, 'старая схема'); assert.equal(r.by, U.P.id);
  assert.equal((await read('D', 'P', v1, mid)).p.body, 'старая схема');
  await assert.rejects(read('D', 'P', v1), code('forged'));
});

test('сервер прячет устройства собеседника: отката на v1 нет, сообщение ждёт', async () => {
  await hideDevices('D', true);
  assert.equal(await send('P', 'D', 'x'), null);
  assert.equal((await U.P.e.peerReady(U.D.id, true)).wait, true);
  const again = await phone('P', U.P.e.disk);   // перезапуск приложения ничего не меняет
  assert.equal(await again.encrypt(chat, { body: 'x' }, U.D.id), null);
  await hideDevices('D', false);
  assert.equal((await U.P.e.peerReady(U.D.id, true)).wait, false);
  assert.equal(JSON.parse(await send('P', 'D', 'x')).v, 2);
});

test('сервер подменяет ключ собеседника: отправка остановлена, в том числе после перезапуска', async () => {
  const real = await keysOf('D');
  await setKeys('D', { enc_pub: pair(), sig_pub: pair() });
  await assert.rejects(send('P', 'D', 'секрет'), code('peer_key_changed'));
  const again = await phone('P', U.P.e.disk);
  assert.equal((await again.peerKey(U.D.id)).changed, true);
  await assert.rejects(again.encrypt(chat, { body: 'секрет' }, U.D.id), code('peer_key_changed'));
  const shown = (await U.P.e.peerKey(U.D.id, true)).key;
  await setKeys('D', { enc_pub: pair(), sig_pub: pair() });
  await assert.rejects(U.P.e.trustPeer(U.D.id, shown), code('key_changed'), 'принять можно только тот ключ, чей код показан');
  await setKeys('D', real);
  assert.equal(JSON.parse(await send('P', 'D', 'снова')).v, 2, 'прежний ключ вернулся, подтверждать нечего');
});

test('собеседник сам создал новый ключ: после подтверждения всё работает, прежние сообщения v1 остаются настоящими', async () => {
  const pub = (await keysOf('P')).enc_pub, old = await U.D.e.seal(chat, { body: 'до смены' }, U.P.id, pub);
  await U.D.e.resetKey();
  const mid = id(), fresh = await send('D', 'P', 'с новым ключом');
  await assert.rejects(read('P', 'D', fresh, mid), code('peer_key_pending'));
  const v1new = await U.D.e.seal(chat, { body: 'v1 новым ключом' }, U.P.id, pub);
  await assert.rejects(read('P', 'D', v1new), code('peer_key_pending'));
  await assert.rejects(send('P', 'D', 'x'), code('peer_key_changed'));
  const k = (await U.P.e.peerKey(U.D.id, true)).key;
  assert.deepEqual([...await U.P.e.safetyCode(U.D.id, k)], [...await U.D.e.safetyCode(U.P.id)], 'код одинаковый на обоих телефонах');
  await U.P.e.trustPeer(U.D.id, k);
  assert.equal((await read('P', 'D', fresh, mid)).p.body, 'с новым ключом');
  assert.equal((await read('P', 'D', v1new)).p.body, 'v1 новым ключом');
  assert.equal((await read('P', 'D', old)).p.body, 'до смены');
  assert.equal((await read('D', 'P', await send('P', 'D', 'ок'))).p.body, 'ок');
});

test('отпечаток в старом формате: совпал — принимается, не совпал — нужен ответ человека', async () => {
  const key = 'hk_e2ee_pins:#' + U.P.id, k = await keysOf('D'), fp = k.enc_pub.slice(-24) + k.sig_pub.slice(-24), ls = U.P.e.disk.ls;
  ls.set(key, JSON.stringify({ [U.D.id]: fp }));
  assert.equal((await U.P.e.peerKey(U.D.id, true)).changed, false);
  assert.equal(JSON.parse(ls.get(key))[U.D.id].sigPub, k.sig_pub);
  ls.set(key, JSON.stringify({ [U.D.id]: 'x'.repeat(48) }));
  assert.equal((await U.P.e.peerKey(U.D.id, true)).changed, true);
  await assert.rejects(send('P', 'D', 'x'), code('peer_key_changed'));
  await U.P.e.trustPeer(U.D.id, (await U.P.e.peerKey(U.D.id)).key);
  assert.equal(JSON.parse(await send('P', 'D', 'x')).v, 2);
});

test('подключение нового устройства: код из 20 цифр совпадает на обоих, подменённый сервером ключ даёт другой код', async () => {
  const name = 'P', old = U.P.e; await old.resetKey();
  const ls = new Map([['hk_session', JSON.stringify('@' + name)]]);
  const fresh = await phone(name, { ls, idb: fakeIDB() }, 'restore');
  const L = await fresh.requestLink();
  assert.match(L.code, /^\d{4}( \d{4}){4}$/);
  const [l] = await old.pendingLinks(); assert.equal(l.code, L.code);
  await db.query('UPDATE e2ee_links SET pub = $2 WHERE id = $1', [l.id, pair()]);
  const [bad] = await old.pendingLinks(); assert.notEqual(bad.code, L.code);
  await db.query('UPDATE e2ee_links SET pub = $2 WHERE id = $1', [l.id, l.pub]);
  await old.approveLink(l); assert.equal(await L.done, true); assert.equal(fresh.state(), 'ready');
});

test('предел устройств: лишнее знает об этом, а после отключения другого подключается само', async () => {
  const mine = async () => (await db.query('SELECT count(*)::int n FROM e2ee_devices WHERE user_id = $1 AND revoked_at IS NULL', [U.P.id])).rows[0].n;
  const spare = [];
  for (let n = await mine(); n < 10; n++) { const d = id(); spare.push(d); await db.query(`INSERT INTO e2ee_devices(id, user_id, ik, cert, name) VALUES($1,$2,$3,$4,'Телефон')`, [d, U.P.id, pair(), 'c'.repeat(60)]); }
  assert.equal(U.P.e.deviceFull(), false);
  const code2 = await U.P.e.makeBackup(), e = await phone('P', undefined, 'restore');
  await e.restoreWithCode(code2);
  assert.equal(e.state(), 'ready'); assert.equal(e.deviceFull(), true); assert.equal(await mine(), 10);
  await e.revokeDevice(spare[0]);
  assert.equal(e.deviceFull(), false); assert.equal(await mine(), 3, 'устройства без верной подписи новый ключ не получили');
  assert.equal((await e.myDevices()).some((d) => d.current), true);
  const pk = await U.D.e.peerKey(U.P.id, true); if (pk.changed) await U.D.e.trustPeer(U.P.id, pk.key);   // ключ менялся в прежних проверках
  const m = await send('D', 'P', 'на новое устройство');
  assert.equal((await e.open(chat, m, U.D.id, id())).p.body, 'на новое устройство');
});

const post = async (from, to, body) => {
  const enc = await send(from, to, body), r = await U[from].c.post(`/api/app/chats/${chat}/messages`, { type: 'text', enc });
  assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.id;
};
const join = async (name, from) => {
  const e = await phone(name, undefined, 'restore'), L = await e.requestLink(), [l] = await from.pendingLinks();
  await from.approveLink(l); assert.equal(await L.done, true); return e;
};

test('новое устройство получает и ещё не открытые сообщения; собеседник не видит ни «прочитано», ни «доставлено»', async () => {
  const pk = await U.P.e.peerKey(U.D.id, true); if (pk.changed) await U.P.e.trustPeer(U.D.id, pk.key);
  const ids = []; for (let i = 0; i < 45; i++) ids.push(await post('P', 'D', 'письмо ' + i));
  const steps = [];
  assert.deepEqual({ ...await U.D.e.gather((n, all) => steps.push([n, all])) }, { failed: 0, pending: 0 });
  assert.deepEqual(steps, [[40, 45], [45, 45]]);
  const marks = (await db.query('SELECT count(*)::int AS n FROM chat_messages WHERE id = ANY($1) AND (read_at IS NOT NULL OR delivered_at IS NOT NULL)', [ids])).rows[0].n;
  assert.equal(marks, 0);
  const fresh = await join('D', U.D.e);
  for (const i of [0, 39, 44]) assert.equal((await fresh.cached(ids[i])).p.body, 'письмо ' + i);
  assert.equal((await fresh.cached(ids[0])).f, U.P.id, 'отправитель известен и там');
  const more = await post('P', 'D', 'после подключения'); steps.length = 0;
  await U.D.e.gather((n, all) => steps.push([n, all]));
  assert.deepEqual(steps, [[1, 1]], 'второй раз загружается только новое');
  assert.equal((await U.D.e.cached(more)).p.body, 'после подключения');
});

test('не открытые сообщения: обрыв связи и неподтверждённый ключ посчитаны и берутся в следующий раз', async () => {
  const mid = await post('P', 'D', 'при плохой связи'), req = U.D.c.req;
  U.D.c.req = function (m, url, ...a) { if (m === 'POST' && url.endsWith('/unread')) throw new TypeError('fetch failed'); return req.call(this, m, url, ...a); };
  try { assert.deepEqual({ ...await U.D.e.gather() }, { failed: 1, pending: 0 }); } finally { U.D.c.req = req; }
  const again = await phone('D', U.D.e.disk); assert.equal(await again.cached(mid), null);
  assert.deepEqual({ ...await again.gather() }, { failed: 0, pending: 0 });
  assert.equal((await again.cached(mid)).p.body, 'при плохой связи');
  U.D.e = again;
  await U.P.e.resetKey(); const wait = await post('P', 'D', 'новым ключом');
  assert.deepEqual({ ...await again.gather() }, { failed: 0, pending: 1 });
  await again.trustPeer(U.P.id, (await again.peerKey(U.P.id, true)).key);
  assert.deepEqual({ ...await again.gather() }, { failed: 0, pending: 0 });
  assert.equal((await again.cached(wait)).p.body, 'новым ключом');
});

test('код восстановления: в копию попадают и ещё не открытые сообщения', async () => {
  const mid = await post('P', 'D', 'не открыто до потери телефона');
  await U.D.e.gather(); const code1 = await U.D.e.makeBackup();
  for (let i = 0; i < 40 && !(await db.query('SELECT 1 FROM e2ee_history WHERE message_id = $1', [mid])).rowCount; i++) await new Promise((r) => setTimeout(r, 250));
  const e = await phone('D', undefined, 'restore'); await e.restoreWithCode(code1); await e.histFetch(chat);
  assert.equal((await e.cached(mid)).p.body, 'не открыто до потери телефона');
});

test('не открытые сообщения: пришедшее во время загрузки тоже попадает на устройство', async () => {
  const { c } = U.D, req = c.req; let late = null;
  c.req = async function (m, url, ...a) { const r = await req.call(this, m, url, ...a); if (!late && m === 'GET' && url.includes('/unread')) late = await post('P', 'D', 'пришло во время загрузки'); return r; };
  try { const first = U.D.e.gather(), second = U.D.e.gather(); await first; assert.deepEqual({ ...await second }, { failed: 0, pending: 0 }); } finally { c.req = req; }
  assert.equal((await U.D.e.cached(late)).p.body, 'пришло во время загрузки');
});

test('не открытые сообщения: часы сервера отошли назад, первые сообщения не пропущены', async () => {
  const mid = await post('P', 'D', 'раньше устройства'), dev = (await U.D.e.myDevices()).find((d) => d.current).id;
  const was = (await db.query('SELECT created_at FROM e2ee_devices WHERE id = $1', [dev])).rows[0].created_at;
  await db.query(`UPDATE e2ee_devices SET created_at = (SELECT created_at FROM chat_messages WHERE id = $2) + interval '1 minute' WHERE id = $1`, [dev, mid]);
  try { assert.ok((await U.D.c.get('/api/app/e2ee/unread?device=' + dev)).json.items.some((i) => i.id === mid)); }
  finally { await db.query('UPDATE e2ee_devices SET created_at = $2 WHERE id = $1', [dev, was]); }
});

test('не открытые сообщения: только свои и только со своего устройства', async () => {
  const dev = (await db.query('SELECT id FROM e2ee_devices WHERE user_id = $1 AND revoked_at IS NULL LIMIT 1', [U.D.id])).rows[0].id;
  const m = (await db.query('SELECT id FROM chat_messages WHERE enc IS NOT NULL LIMIT 1')).rows[0].id;
  assert.equal((await U.P.c.get('/api/app/e2ee/unread?device=' + dev)).status, 404);
  const x = new Client(app); await x.post('/api/app/auth/sms/verify', { phone: '+37499700009', code: '123456', role: 'patient' });
  assert.deepEqual((await x.post('/api/app/e2ee/unread', { ids: [m] })).json, []);
  assert.equal((await new Client(app).get('/api/app/e2ee/unread?device=' + dev)).status, 401);
});

/** Запросы телефона name идут через fn(method, url): 'fail' обрывает запрос. */
const wire = (name, fn) => { const { c } = U[name], req = c.req; c.req = function (m, url, ...a) { if (fn(m, url) === 'fail') throw new TypeError('fetch failed'); return req.call(this, m, url, ...a); }; return () => { c.req = req; }; };
const own = async (e) => (await e.myDevices()).find((d) => d.current).id;

test('перенос переписки: связь пропала посередине, загрузка продолжилась сама, «открыта» только когда всё на месте', async () => {
  const old = U.D.e, ids = []; for (let i = 0; i < 3; i++) ids.push(await post('P', 'D', 'обрыв ' + i));
  await old.gather();
  let cut = 2; const back = wire('D', (m, url) => /\/part\/0$/.test(url) && m === 'GET' && cut-- > 0 ? 'fail' : null);
  const e = await phone('D', undefined, 'restore'), L = await e.requestLink(), seen = [];
  L.on = (n) => seen.push(n.off ? 'нет связи' : `${n.n}/${n.all}`);
  const [l] = await old.pendingLinks(); await old.approveLink(l);
  assert.equal(await L.done, true); back();
  assert.ok(seen.includes('нет связи')); assert.equal(seen.at(-1), '1/1');
  for (const i of [0, 1, 2]) assert.equal((await e.cached(ids[i])).p.body, 'обрыв ' + i);
  assert.equal(await e.resumeLink(), null, 'продолжать больше нечего');
  await U.D.e.revokeDevice(await own(e));
});

test('перенос переписки: приложение закрыли посередине, после запуска он продолжается; новое письмо за это время не теряется', async () => {
  const old = U.D.e, mid = await post('P', 'D', 'до закрытия'); await old.gather();
  const back = wire('D', (m, url) => (m === 'GET' && /\/part\//.test(url) ? 'fail' : null));
  const e = await phone('D', undefined, 'restore'), L = await e.requestLink(); let done = false; L.done.then(() => { done = true; });
  const [l] = await old.pendingLinks(); await old.approveLink(l);
  for (let i = 0; i < 40 && L.now.all === null; i++) await new Promise((r) => setTimeout(r, 200));
  for (let i = 0; i < 40 && !(e.state() === 'ready' && (await e.myDevices()).some((d) => d.current)); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(e.state(), 'ready'); assert.equal(done, false, 'переписка ещё не перенесена'); assert.equal(await e.cached(mid), null);
  const fresh = await post('P', 'D', 'пока загружалось');
  await db.query(`UPDATE e2ee_links SET created_at = now() - interval '3 hours' WHERE box IS NOT NULL`);   // после ответа переписка ждёт сутки
  const again = await phone('D', e.disk); back();
  const R = await again.resumeLink(); assert.equal(await R.done, true);
  assert.equal((await again.cached(mid)).p.body, 'до закрытия');
  await again.gather(); assert.equal((await again.cached(fresh)).p.body, 'пока загружалось');
  await old.revokeDevice(await own(again));
});

test('перенос сорвался раньше: подключённое устройство просит переписку ещё раз; истёкший перенос назван честно', async () => {
  const old = U.D.e, mid = await post('P', 'D', 'потерялось'); await old.gather();
  const e = await join('D', old); assert.ok(await e.cached(mid));
  e.disk.idb.stores.msgs.m.clear(); const bare = await phone('D', e.disk); assert.equal(await bare.cached(mid), null);
  let L = await bare.requestLink(); assert.equal((await bare.pendingLinks()).length, 0, 'само себе не отвечает');
  let [l] = await old.pendingLinks(); await old.approveLink(l); await db.query(`UPDATE e2ee_links SET created_at = now() - interval '25 hours'`);
  await assert.rejects(L.done, (x) => ['link_lost', 'declined'].includes(x.code)); assert.equal(bare.state(), 'ready');
  L = await bare.requestLink(); [l] = await old.pendingLinks(); await old.approveLink(l); assert.equal(await L.done, true);
  assert.equal((await bare.cached(mid)).p.body, 'потерялось');
  await old.revokeDevice(await own(bare));
});

test('код восстановления: чат, который открывают два раза сразу, получает копию переписки в обоих случаях', async () => {
  const mid = await post('P', 'D', 'сразу после кода'); await U.D.e.gather(); const c = await U.D.e.makeBackup();
  for (let i = 0; i < 40 && !(await db.query('SELECT 1 FROM e2ee_history WHERE message_id = $1', [mid])).rowCount; i++) await new Promise((r) => setTimeout(r, 250));
  const e = await phone('D', undefined, 'restore'); await e.restoreWithCode(c);
  let asked = 0; const back = wire('D', (m, url) => { if (/\/history/.test(url)) asked++; });
  const [a, b] = await Promise.all([e.histFetch(chat), e.histFetch(chat)]); back();
  assert.ok(a > 0); assert.equal(b, a); assert.equal(asked, 1, 'запрос на сервер один');
  assert.equal((await e.cached(mid)).p.body, 'сразу после кода');
  await U.D.e.revokeDevice(await own(e));
});

test('код восстановления ещё раз на подключённом устройстве возвращает переписку', async () => {
  const mid = await post('P', 'D', 'по коду ещё раз'); await U.D.e.gather(); const c = await U.D.e.makeBackup();
  for (let i = 0; i < 40 && !(await db.query('SELECT 1 FROM e2ee_history WHERE message_id = $1', [mid])).rowCount; i++) await new Promise((r) => setTimeout(r, 250));
  const e = await phone('D', undefined, 'restore'); await e.restoreWithCode(c);
  const back = wire('D', (m, url) => (/\/history/.test(url) ? 'fail' : null)); assert.equal(await e.histFetch(chat), 0); back();
  const again = await phone('D', e.disk); await again.restoreWithCode(c); assert.ok(await again.histFetch(chat) > 0);
  assert.equal((await again.cached(mid)).p.body, 'по коду ещё раз');
});
