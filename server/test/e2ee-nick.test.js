// Смена ника и несколько аккаунтов на одном телефоне: переписка остаётся у своего человека и не попадает к чужому.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { setup, Client, ENV, Authenticator, cli, tokenFrom, decide } from './helpers.js';
import { hmac } from '../src/crypto.js';

const SRC = readFileSync(new URL('../../e2ee.js', import.meta.url), 'utf8');
let app, db, owner, chat;
const U = {}, id = () => webcrypto.randomUUID(), code = (c) => (e) => e.code === c;

function fakeIDB() {
  const stores = {};
  class IDBRequest { constructor(v) { this.result = v; } }
  const objectStore = (n) => {
    const { m, kp } = stores[n];
    return { get: (k) => new IDBRequest(m.get(k)), getAll: () => new IDBRequest([...m.values()]), put: (v, k) => { m.set(kp ? v[kp] : k, v); }, delete: (k) => { m.delete(k); },
      openCursor() { const list = [...m], r = {}; let i = 0; const step = () => { r.result = i < list.length ? { key: list[i][0], value: list[i][1], continue: () => { i++; step(); } } : null; r.onsuccess(); }; queueMicrotask(step); return r; } };
  };
  const conn = { objectStoreNames: { contains: (n) => n in stores }, createObjectStore: (n, o = {}) => { stores[n] = { m: new Map(), kp: o.keyPath }; },
    transaction: () => { const t = { objectStore }; setTimeout(() => t.oncomplete && t.oncomplete()); return t; } };
  return { IDBRequest, stores, indexedDB: { open: () => { const r = { result: conn }; setTimeout(() => { if (!Object.keys(stores).length) r.onupgradeneeded(); r.onsuccess(); }); return r; } } };
}
const newDisk = () => ({ ls: new Map(), idb: fakeIDB() });
/** Приложение на телефоне disk под ником nick; who: чей сеанс. */
async function open(who, nick, disk, expected = 'ready', cut = null) {
  const window = { crypto: webcrypto, indexedDB: disk.idb.indexedDB }, puts = [];
  let closed; const cutAt = new Promise((r) => { closed = r; });   // страница закрылась: до ответа сервера или сразу после него
  disk.ls.set('hk_session', JSON.stringify('@' + nick));
  vm.runInNewContext(SRC, {
    window, crypto: webcrypto, indexedDB: disk.idb.indexedDB, IDBRequest: disk.idb.IDBRequest, navigator: {},
    localStorage: { getItem: (k) => disk.ls.get(k) ?? null, setItem: (k, v) => { disk.ls.set(k, String(v)); }, removeItem: (k) => { disk.ls.delete(k); } },
    fetch: async (url, o) => {
      if (o.method === 'PUT' && url.endsWith('/e2ee/key')) puts.push(url);
      if (cut === 'before' && puts.length) { closed(); return new Promise(() => {}); }
      const r = await U[who].c.req(o.method || 'GET', url, o.body === undefined ? undefined : JSON.parse(o.body));
      if (cut === 'after' && puts.length) { if (o.method === 'PUT') closed(); return new Promise(() => {}); }   // сервер принял, страница закрылась
      return { ok: r.status < 400, status: r.status, json: async () => r.json };
    },
    TextEncoder, TextDecoder, btoa, atob, structuredClone, setTimeout: (f, ms) => setTimeout(f, ms).unref(), clearTimeout, Blob, URL, console, Uint8Array, ArrayBuffer,
  });
  if (cut && expected === 'cut') { window.HKE2EE.init(); return cutAt; }
  const E = window.HKE2EE; assert.equal(await E.init(), expected);
  // Важные действия с ключом сервер принимает после подтверждения личности: в приложении его просит окно, здесь отвечаем сразу.
  for (const n of ['revokeDevice', 'resetKey']) { const act = E[n]; E[n] = async (...a) => { assert.equal((await U[who].c.post('/api/app/me/confirm', {})).status, 200); return act(...a); }; }
  return Object.assign(E, { disk, puts });
}
/** Память телефона, какой её оставляли прежние версии: всё под «@ником», привязки к номеру аккаунта нет. */
function oldLayout(disk, uid, nick) {
  const from = '#' + uid, to = '@' + nick;
  for (const [n, { m }] of Object.entries(disk.idb.stores)) for (const [k, v] of [...m]) {
    if (n === 'outbox') { if (v.acct === from) v.acct = to; continue; }
    if (k === 'at|' + uid) m.delete(k);
    if (k === from || String(k).startsWith(from + '|')) { m.delete(k); m.set(to + k.slice(from.length), v && v.a ? { ...v, a: to } : v); }
  }
  const p = 'hk_e2ee_pins:'; if (disk.ls.has(p + from)) { disk.ls.set(p + to, disk.ls.get(p + from)); disk.ls.delete(p + from); }
}
/** Настоящая смена ника: заявка человека и одобрение в панели. */
async function rename(who, login) {
  assert.equal((await U[who].c.post('/api/app/me/profile-change', { login })).status, 200);
  const r = (await owner.get('/api/panel/profile-changes')).json.find((x) => x.user_id === U[who].id);
  assert.equal((await decide(owner, 'profile-changes', r.id, 'approve')).status, 200);
  assert.equal((await U[who].c.get('/api/app/me')).json.login, login);
}
const say = async (from, to, body) => { const enc = await from.encrypt(chat, { body }, U[to].id, true), mid = id(); await from.keep(mid, chat, { body }); return { enc, mid }; };
const body = async (e, m, from) => (await e.open(chat, m.enc, U[from].id, m.mid)).p.body;
const key = async (n) => (await db.query('SELECT enc_pub FROM e2ee_keys WHERE user_id = $1', [U[n].id])).rows[0].enc_pub;

before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator();
  const c = new Client(app); await c.enroll(token, k); await c.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k); await owner.stepup(k);
  for (const [n, ph, role] of [['A', '+37499700001'], ['B', '+37499700002'], ['D', '+37499700003', 'doctor'], ['E', '+37499700004']]) {
    const c1 = new Client(app); assert.equal((await c1.post('/api/app/auth/sms/verify', { phone: ph, code: '123456', role })).status, 200);
    U[n] = { c: c1, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, ph)])).rows[0].id };
    await db.query('UPDATE users SET login = $2 WHERE id = $1', [U[n].id, 'start_' + n.toLowerCase()]);
  }
  chat = (await U.A.c.post('/api/app/chats', { to: U.D.id })).json.id;
  U.D.e = await open('D', 'start_d', newDisk());
});
after(async () => { await app.close(); await db.end(); });

test('ник сменили: переписка, ожидающие сообщения и ключ на месте, собеседник ничего не подтверждает', async () => {
  const disk = newDisk(); let a = await open('A', 'start_a', disk);
  const mine = await say(a, 'D', 'моё'), his = await say(U.D.e, 'A', 'ответ врача'); assert.equal(await body(a, his, 'D'), 'ответ врача');
  const late = await say(U.D.e, 'A', 'прочитано уже под новым ником');
  await a.outbox.add({ id: 'o1', sid: chat, payload: { body: 'ждёт' } });
  const was = await key('A'), dev = a.deviceId();
  await rename('A', 'anna_new'); a = await open('A', 'anna_new', disk);
  assert.equal(a.deviceId(), dev); assert.equal(await key('A'), was); assert.equal(a.puts.length, 0);
  for (const [m, t] of [[mine, 'моё'], [his, 'ответ врача'], [late, 'прочитано уже под новым ником']]) assert.equal(await body(a, m, 'D'), t);
  assert.deepEqual([...await a.outbox.list(chat)].map((x) => x.payload.body), ['ждёт']);
  assert.equal((await U.D.e.peerKey(U.A.id, true)).changed, false);
  assert.equal(await body(U.D.e, await say(a, 'D', 'после смены'), 'A'), 'после смены');
  U.A.disk = disk;
});

test('ник сменили ещё до исправления: ключ и переписка находятся сами, чужая запись рядом не мешает', async () => {
  const disk = U.A.disk; oldLayout(disk, U.A.id, 'start_a');
  const b = await open('B', 'start_b', disk), kb = await key('B'); oldLayout(disk, U.B.id, 'start_b');
  assert.equal(b.state(), 'ready');
  const a = await open('A', 'anna_new', disk);
  assert.equal(a.puts.length, 0); assert.ok(await a.cached([...disk.idb.stores.msgs.m.keys()][0].split('|')[1]));
  assert.equal((await a.outbox.list(chat)).length, 1);
  assert.equal(await body(U.D.e, await say(a, 'D', 'снова работает'), 'A'), 'снова работает');
  const b2 = await open('B', 'start_b', disk); assert.equal(b2.puts.length, 0); assert.equal(await key('B'), kb);
  assert.equal((await b2.outbox.list()).length, 0, 'чужие неотправленные сообщения не видны');
  oldLayout(disk, U.A.id, 'start_a');
});

test('освободившийся ник занял другой человек на том же телефоне: чужой ключ не берётся и не публикуется', async () => {
  const disk = U.A.disk, was = await key('A');   // под «@start_a» лежит ключ A
  await rename('E', 'start_a');
  const e = await open('E', 'start_a', disk);
  assert.notEqual(await key('E'), was); assert.equal(e.puts.length, 1); assert.equal((await e.outbox.list()).length, 0);
  // Сервер выдаёт открытый ключ A за ключ E: запись устройства подписана номером другого аккаунта, поэтому не подходит.
  const kA = (await db.query('SELECT enc_pub, sig_pub FROM e2ee_keys WHERE user_id = $1', [U.A.id])).rows[0];
  await db.query('UPDATE e2ee_keys SET enc_pub = $2, sig_pub = $3 WHERE user_id = $1', [U.E.id, kA.enc_pub, kA.sig_pub]);
  disk.idb.stores.keys.m.delete('at|' + U.E.id);
  const bad = await open('E', 'start_a', disk, 'restore'); assert.equal(bad.puts.length, 0, 'новый ключ молча не создаётся');
  const a = await open('A', 'anna_new', disk); assert.equal(await key('A'), was); assert.equal((await a.outbox.list(chat)).length, 1);
});

test('после смены ника человек уже создал новый ключ: переписка из-под старого ника возвращается, подмена ключа собеседника видна', async () => {
  const disk = newDisk(); let b = await open('B', 'start_b', disk, 'restore'); await b.resetKey();
  const c2 = (await U.B.c.post('/api/app/chats', { to: U.D.id })).json.id, mid = id();
  await b.encrypt(c2, { body: 'x' }, U.D.id, true); await b.keep(mid, c2, { body: 'до смены ника' });
  oldLayout(disk, U.B.id, 'start_b'); await rename('B', 'boris_new');
  // прежняя версия под новым ником ключа не нашла, человек создал новый
  const side = newDisk(); b = await open('B', 'boris_new', side, 'restore'); await b.resetKey(); const now = await key('B');
  oldLayout(side, U.B.id, 'boris_new');
  for (const n of ['keys', 'msgs', 'sessions']) for (const [k, v] of side.idb.stores[n].m) disk.idb.stores[n].m.set(k, v);
  disk.ls.set('hk_e2ee_pins:@boris_new', JSON.stringify({ [U.D.id]: { encPub: 'подменён', sigPub: 'подменён', olds: [] } }));
  b = await open('B', 'boris_new', disk);
  assert.equal(await key('B'), now); assert.equal((await b.cached(mid)).p.body, 'до смены ника');
  assert.equal((await b.peerKey(U.D.id, true)).changed, false, 'помнится прежний, настоящий ключ врача');
  assert.ok(![...disk.idb.stores.keys.m.keys()].some((k) => String(k).startsWith('@start_b')), 'второго набора не осталось');
  await assert.rejects(b.restoreWithCode('x'), code('bad_code'));
});

test('ник сменили при открытом приложении прежней версии: сообщения, сохранённые уже под новым ником, и новые сессии не теряются', async () => {
  // Прежняя версия после смены ника писала под новое имя: свой ключ хранилища, то же устройство, новые сессии и сообщения.
  const disk = newDisk(), a0 = await open('A', 'anna_new', disk, 'restore'); await a0.resetKey();
  const k = (await U.D.e.peerKey(U.A.id, true)).key; await U.D.e.trustPeer(U.A.id, k);
  assert.equal(await body(a0, await say(U.D.e, 'A', 'раньше'), 'D'), 'раньше');
  const cp = (from, to) => { for (const n of ['keys', 'msgs', 'sessions']) for (const [key1, v] of [...disk.idb.stores[n].m]) if (key1 === from || String(key1).startsWith(from + '|')) { disk.idb.stores[n].m.set(to + key1.slice(from.length), v); } };
  oldLayout(disk, U.A.id, 'anna_new'); cp('@anna_new', '@anna_two');   // снимок «до» останется под прежним ником
  disk.idb.stores.keys.m.set('at|' + U.A.id, '@anna_two');
  const live = await open('A', 'anna_new', disk), late = await say(U.D.e, 'A', 'пришло под новым ником'); assert.equal(await body(live, late, 'D'), 'пришло под новым ником');
  assert.equal(await body(U.D.e, await say(live, 'D', 'ответ'), 'A'), 'ответ');
  const next = await say(U.D.e, 'A', 'следующее');
  for (const key1 of ['at|' + U.A.id, '@anna_two']) disk.idb.stores.keys.m.delete(key1);   // ключа под новым именем прежняя версия не сохраняла
  await rename('A', 'anna_two');
  const a = await open('A', 'anna_two', disk);
  assert.equal(await body(a, late, 'D'), 'пришло под новым ником'); assert.equal(await body(a, next, 'D'), 'следующее');
  assert.equal(await body(U.D.e, await say(a, 'D', 'дальше'), 'A'), 'дальше');
  assert.deepEqual([...disk.idb.stores.keys.m.keys()].filter((x) => String(x).startsWith('@anna_two')), []);
});

test('медцентр: смена логина и смена ключа, пока компьютер был выключен', async () => {
  await db.query(`UPDATE users SET role = 'clinic' WHERE id = $1`, [U.D.id]);
  const disk = U.D.e.disk; oldLayout(disk, U.D.id, 'start_d');
  const old = await open('D', 'start_d', disk), side = newDisk(), pc2 = await open('D', 'start_d', side, 'restore');
  const L = await pc2.requestLink(), [l] = await old.pendingLinks(); await old.approveLink(l); await L.done;
  oldLayout(side, U.D.id, 'start_d');
  await db.query('INSERT INTO clinics(user_id, legal_name, status, shared_login) VALUES($1,$2,$3,true)', [U.D.id, 'Линия', 'active']);
  await db.query(`UPDATE e2ee_devices SET place = 'app' WHERE user_id = $1`, [U.D.id]);
  await db.query('UPDATE e2ee_keys SET rotate_at = now() WHERE user_id = $1', [U.D.id]);
  assert.equal(await old.rotateIfDue(), 'done');
  await rename('D', 'liniya_new');
  const pc = await open('D', 'liniya_new', side); assert.equal(pc.puts.length, 0); assert.equal(pc.state(), 'ready');
});

test('страницу закрыли сразу после создания ключа: ключ не теряется, до ответа сервера и после', async () => {
  for (const [n, cut] of [['F', 'before'], ['G', 'after']]) {
    const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone: n === 'F' ? '+37499700005' : '+37499700006', code: '123456' })).status, 200);
    U[n] = { c, id: (await c.get('/api/app/me')).json.id };
    const disk = newDisk(); await open(n, 'nick_' + n, disk, 'cut', cut);
    const sent = (await db.query('SELECT enc_pub FROM e2ee_keys WHERE user_id = $1', [U[n].id])).rows[0]?.enc_pub;
    assert.equal(!!sent, cut === 'after');
    const e = await open(n, 'nick_' + n, disk); if (sent) assert.equal(await key(n), sent);
    // То же, когда человек сам создаёт новый ключ, а страница закрылась до записи.
    const st = disk.idb.stores.keys.m, box = '#' + U[n].id, old = structuredClone(st.get(box)), was = await key(n);
    await e.resetKey(); const now = st.get(box); assert.notEqual(await key(n), was);
    st.set(box, { ...old, next: now.cur });
    const again = await open(n, 'nick_' + n, disk); assert.equal(again.puts.length, 0);
    assert.equal(st.get(box).cur.encPub, await key(n)); assert.ok(st.get(box).olds.some((k) => k.encPub === was)); assert.equal(st.get(box).next, undefined);
  }
});
