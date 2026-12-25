// «Отключить» устройство у пациента и врача: вход на нём закрыт, ключ сменился, остальные устройства и собеседник работают дальше.
// Настоящий e2ee.js на каждом устройстве, у каждого устройства свой сеанс.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { hashPassword } from '../src/routes/public.js';
import { sealSecret, newSecret, hotp, stepNow } from '../src/totp.js';

const SRC = readFileSync(new URL('../../e2ee.js', import.meta.url), 'utf8'), PW = 'Secret12';
let app, db, chat;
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
/** Устройство: свой сеанс c и своя память disk. */
async function device(who, c, disk = { ls: new Map([['hk_session', JSON.stringify('@' + who)]]), idb: fakeIDB() }) {
  const window = { crypto: webcrypto, indexedDB: disk.idb.indexedDB };
  vm.runInNewContext(SRC, {
    window, crypto: webcrypto, indexedDB: disk.idb.indexedDB, IDBRequest: disk.idb.IDBRequest, navigator: {},
    localStorage: { getItem: (k) => disk.ls.get(k) ?? null, setItem: (k, v) => { disk.ls.set(k, String(v)); }, removeItem: (k) => { disk.ls.delete(k); } },
    fetch: async (url, o) => { const r = await c.req(o.method || 'GET', url, o.body === undefined ? undefined : JSON.parse(o.body)); return { ok: r.status < 400, status: r.status, json: async () => r.json }; },
    TextEncoder, TextDecoder, btoa, atob, structuredClone, setTimeout: (f, ms) => setTimeout(ms === 8000 ? () => {} : f, ms === 8000 ? 0 : ms).unref(), clearTimeout, Blob, URL, console, Uint8Array, ArrayBuffer,
  });
  const E = window.HKE2EE; await E.init();
  return Object.assign(E, { c, disk, again: (c2 = c) => device(who, c2, disk) });
}
let nLogin = 0;
const login = async (who) => { const c = new Client(app); c.ip = `10.7.0.${++nLogin}`; assert.equal((await c.post('/api/app/auth/login', { login: 'user_' + who.toLowerCase(), password: PW })).status, 200); return c; };
const sure = async (e, body = { password: PW }) => assert.equal((await e.c.post('/api/app/me/confirm', body)).status, 200);
/** Подключить новое устройство аккаунта с открытого. */
async function join(who, from) {
  const e = await device(who, await login(who)); assert.equal(e.state(), 'restore');
  const L = await e.requestLink(), [l] = await from.pendingLinks(); await from.approveLink(l); assert.equal(await L.done, true); return e;
}
const keyRow = async (who) => (await db.query('SELECT * FROM e2ee_keys WHERE user_id = $1', [U[who].id])).rows[0];
const send = async (e, to, body) => ({ enc: await e.encrypt(chat, { body }, U[to].id, true), mid: id() });
const read = async (e, from, m) => (await e.open(chat, m.enc, U[from].id, m.mid)).p.body;

before(async () => {
  ({ app, db } = await setup());
  for (const [n, ph, role] of [['P', '+37499700001'], ['Q', '+37499700002'], ['D', '+37499700003', 'doctor']]) {
    const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone: ph, code: '123456', role })).status, 200);
    U[n] = { c, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, ph)])).rows[0].id };
    await db.query('UPDATE users SET login = $2, pw_hash = $3 WHERE id = $1', [U[n].id, 'user_' + n.toLowerCase(), await hashPassword(PW)]);
  }
  chat = (await U.P.c.post('/api/app/chats', { to: U.D.id })).json.id;
  U.D.e = await device('D', U.D.c); U.P.main = await device('P', U.P.c); U.Q.main = await device('Q', U.Q.c);
  U.P.tab = await join('P', U.P.main); U.P.lost = await join('P', U.P.main);
});
after(async () => { await app.close(); await db.end(); });

test('отключение: сеанс закрыт, прежний ключ не возвращает устройство, остальные и собеседник ничего не подтверждают', async () => {
  const { main, tab, lost } = U.P, old = await keyRow('P'), dev = lost.deviceId();
  const before1 = await send(U.D.e, 'P', 'до отключения'); for (const e of [main, tab, lost]) assert.equal(await read(e, 'D', before1), 'до отключения');
  await main.makeBackup();
  await assert.rejects(main.revokeDevice(dev), code('stepup_required'));
  assert.equal((await keyRow('P')).enc_pub, old.enc_pub); assert.equal((await lost.c.get('/api/app/me')).status, 200, 'без подтверждения ничего не изменилось');

  await sure(main); await main.revokeDevice(dev);
  assert.notEqual((await keyRow('P')).enc_pub, old.enc_pub); assert.equal((await lost.c.get('/api/app/me')).status, 401);
  assert.equal((await tab.c.get('/api/app/me')).status, 200, 'другое устройство не вышло');
  assert.equal(main.takeLostBackup(), true, 'нужен новый код восстановления');
  await assert.rejects(main.revokeDevice(tab.deviceId()), code('stepup_required'), 'подтверждение действует один раз');

  const m = await send(U.D.e, 'P', 'после отключения');
  assert.equal(JSON.parse(m.enc).d[dev], undefined); assert.equal((await U.D.e.peerKey(U.P.id)).changed, false);
  assert.equal(await read(main, 'D', m), 'после отключения'); assert.equal(await read(tab, 'D', m), 'после отключения');
  assert.equal(await read(U.D.e, 'P', await send(tab, 'D', 'я здесь')), 'я здесь');

  // Тот же телефон с прежней памятью и новым входом: ключ не подходит, новое не читает, пока его не подключат заново
  const back = await lost.again(await login('P')); assert.equal(back.state(), 'restore');
  await assert.rejects(back.open(chat, m.enc, U.D.id, m.mid));
  await assert.rejects(back.encrypt(chat, { body: 'x' }, U.D.id, true), code('e2ee_restore'));
  const L = await back.requestLink(), [l] = await main.pendingLinks(); await main.approveLink(l); assert.equal(await L.done, true);
  assert.equal((await back.cached(before1.mid)).p.body, 'до отключения', 'сохранённое здесь не пропало');
  U.P.lost = back;
});

test('отключённый не может сменить ключ и отключить остальных без пароля', async () => {
  const { main, lost } = U.P, was = await keyRow('P');
  await assert.rejects(lost.revokeDevice(main.deviceId()), code('stepup_required'));
  await assert.rejects(lost.resetKey(), code('stepup_required'));
  assert.equal((await lost.c.post('/api/app/me/confirm', { password: 'Wrong123' })).json.error, 'bad_password');
  assert.equal((await lost.c.post('/api/app/me/confirm', {})).json.error, 'bad_request');
  await assert.rejects(lost.resetKey(), code('stepup_required'));
  assert.deepEqual(await keyRow('P'), was); assert.equal((await main.c.get('/api/app/me')).status, 200);
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'app.confirm' AND result = 'failed'`)).rows[0].n, 1);
});

test('сеанс завершён в «Связанных устройствах»: ключ пора сменить, новый вход на том устройстве отметку снимает', async () => {
  const { main, tab, lost } = U.P, sess = async (e) => (await e.c.get('/api/app/me/sessions')).json.find((s) => s.current).id;
  assert.equal(await main.init(true), 'ready'); assert.equal(main.server().due, false);
  await sure(main); await assert.rejects(main.revokeDevice(), 'менять ключ без повода нельзя');
  let r = await main.c.post(`/api/app/me/sessions/${await sess(lost)}/revoke`, {}); assert.equal(r.json.keyDue, true);
  await main.init(true); assert.equal(main.server().due, true);
  const back = await lost.again(await login('P')); assert.equal(back.state(), 'ready', 'человек вошёл сам'); await main.init(true); assert.equal(main.server().due, false);

  r = await main.c.post(`/api/app/me/sessions/${await sess(back)}/revoke`, {}); assert.equal(r.json.keyDue, true);
  await sure(main); await main.revokeDevice();
  await main.init(true); assert.equal(main.server().due, false);
  assert.equal(await (await back.again(await login('P'))).state(), 'restore'); assert.equal(await tab.init(true), 'ready');
  U.P.tab = tab;
});

test('устройство не открывалось после обновления: неизвестно, какой вход его, поэтому закрываются все остальные', async () => {
  const { main } = U.P; let { tab } = U.P; const e = await join('P', main), dev = e.deviceId();
  await db.query('DELETE FROM e2ee_device_sessions WHERE device_id = $1', [dev]);
  await sure(main); await main.revokeDevice(dev);
  for (const x of [e, tab]) assert.equal((await x.c.get('/api/app/me')).status, 401);
  assert.equal((await main.c.get('/api/app/me')).status, 200);
  tab = await tab.again(await login('P')); assert.equal(tab.state(), 'ready', 'после входа переписка на месте');
  // «Завершить все другие сеансы» с таким устройством: ключ тоже пора сменить
  const x = await join('P', main); await db.query('DELETE FROM e2ee_device_sessions WHERE device_id = $1', [x.deviceId()]);
  const r = await main.c.post('/api/app/me/sessions/revoke-others', {}); assert.equal(r.json.keyDue, true);
  U.P.tab = await tab.again(await login('P')); assert.equal(U.P.tab.state(), 'ready');
  await sure(main); await main.revokeDevice(); assert.equal(await U.P.tab.init(true), 'ready', 'вошёл заново до смены ключа: остаётся подключённым');
});

test('устройство назвалось чужим: вход всё равно закрывается, а ключ меняется', async () => {
  const { main } = U.P, e = await join('P', main), dev = e.deviceId(), sess = (await e.c.get('/api/app/me/sessions')).json.find((s) => s.current).id;
  const only = async () => { await db.query('DELETE FROM e2ee_device_sessions WHERE session_id = $1', [sess]); await db.query('INSERT INTO e2ee_device_sessions(device_id, session_id) VALUES($1,$2)', [main.deviceId(), sess]); };
  await only();
  const r = await main.c.post(`/api/app/me/sessions/${sess}/revoke`, {}); assert.equal(r.json.keyDue, true);
  assert.deepEqual((await db.query('SELECT id FROM e2ee_devices WHERE user_id = $1 AND revoked_at IS NULL AND cut_at IS NOT NULL', [U.P.id])).rows.map((x) => x.id), [dev], 'отмечено оно, а не устройство владельца');
  await sure(main); await main.revokeDevice(); await main.init(true); assert.equal(main.state(), 'ready'); assert.equal(main.server().due, false);
  assert.equal(await (await e.again(await login('P'))).state(), 'restore');
});

test('крайние случаи входа: устройство без связи с отметкой, с истёкшим входом, второй ключ из того же сеанса', async () => {
  const { main } = U.Q, status = async (e) => (await e.c.get('/api/app/me')).status, sid = async (e) => (await e.c.get('/api/app/me/sessions')).json.find((s) => s.current).id;
  const cut = async (e) => { await sure(main); await main.revokeDevice(e.deviceId()); };
  let own = await join('Q', main);
  // 1. Связи нет, отметка уже стоит из-за другого завершённого сеанса
  const x = await join('Q', main), other = await login('Q');
  const o = (await other.get('/api/app/me/sessions')).json.find((s) => s.current).id; await db.query('DELETE FROM e2ee_device_sessions WHERE device_id = $1', [x.deviceId()]);
  assert.equal((await main.c.post(`/api/app/me/sessions/${o}/revoke`, {})).json.keyDue, true); assert.equal(await status(x), 200);
  await cut(x); assert.equal(await status(x), 401);
  own = await own.again(await login('Q')); assert.equal(own.state(), 'ready');
  // 2. Известный вход истёк, а новый себя не назвал: закрывается он, вход другого устройства остаётся
  const y = await join('Q', main), fresh = await login('Q'); await db.query(`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE id = $1`, [await sid(y)]);
  await cut(y); assert.equal((await fresh.get('/api/app/me')).status, 401); assert.equal(await status(own), 200);
  // 3. Из того же сеанса прежним ключом заведено второе устройство
  const z = await join('Q', main), twin = await device('Q', z.c); await main.approveLink((await twin.requestLink(), (await main.pendingLinks())[0]));
  for (let i = 0; i < 100 && await twin.init(true) !== 'ready'; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(twin.state(), 'ready'); assert.notEqual(twin.deviceId(), z.deviceId());
  await cut(z); assert.equal(await status(twin), 401); assert.equal(await status(own), 200); assert.equal(await own.init(true), 'ready');
  const left = (await db.query('SELECT id FROM e2ee_devices WHERE user_id = $1 AND revoked_at IS NULL', [U.Q.id])).rows.map((r) => r.id);
  assert.ok(!left.includes(twin.deviceId()) && left.includes(own.deviceId()) && left.includes(main.deviceId()));
  assert.equal(await (await twin.again(await login('Q'))).state(), 'restore');
  assert.ok((await db.query(`SELECT count(*)::int n FROM notifications WHERE kind = 'account_e2ee_cut' AND user_id = $1`, [U.Q.id])).rows[0].n > 2);
  U.Q.tab = own;
});

test('новый пароль: остальные устройства вышли, ключ пора сменить; большой запрос смены ключа принимается', async () => {
  const { main, tab } = U.Q; await main.init(true); assert.equal(main.server().due, false);
  assert.equal((await main.c.post('/api/app/me/password', { old: PW, password: 'Secret34' })).json.keyDue, true);
  await main.init(true); assert.equal(main.server().due, true);
  await db.query('UPDATE users SET pw_hash = $2 WHERE id = $1', [U.Q.id, await hashPassword(PW)]);
  U.Q.tab = await tab.again(await login('Q')); assert.equal(U.Q.tab.state(), 'ready'); await main.init(true); assert.equal(main.server().due, false);
  const k = 'A'.repeat(88), devices = Array.from({ length: 50 }, () => ({ id: id(), cert: k, spk: 1, spkSig: k, box: 'x'.repeat(24000) }));
  assert.equal((await main.c.post('/api/app/e2ee/rotate', { oldEnc: k, encPub: k, sigPub: k, proof: k, devices, drop: [] })).json.error, 'stepup_required');
});

test('ответ сервера потерялся: ключ сменён, устройство забирает его само', async () => {
  const { main } = U.P, e = await join('P', main), req = main.c.req; await sure(main);
  main.c.req = async function (m, u, ...a) { const r = await req.call(this, m, u, ...a); if (m === 'POST' && u.endsWith('/e2ee/rotate')) throw new TypeError('fetch failed'); return r; };
  await assert.rejects(main.revokeDevice(e.deviceId())); main.c.req = req;
  U.P.main = await main.again(); assert.equal(U.P.main.state(), 'ready');
  assert.equal(await read(U.P.main, 'D', await send(U.D.e, 'P', 'после обрыва')), 'после обрыва');
});

test('много смен подряд: «Мои документы» и прежние ключи остаются доступны и на новом устройстве', async () => {
  const doc = await U.D.e.sealDoc(new Blob(['анализ']), 'анализ.txt');
  for (let i = 0; i < 18; i++) {
    const d = id(); await db.query(`INSERT INTO e2ee_devices(id, user_id, ik, cert, name) VALUES($1,$2,$3,'c','Телефон')`, [d, U.D.id, 'A'.repeat(88)]);
    await db.query(`UPDATE sessions SET stepup_until = now() + interval '5 minutes' WHERE user_id = $1`, [U.D.id]);
    await U.D.e.revokeDevice(d);
  }
  const code1 = await U.D.e.makeBackup(), e = await device('D', await login('D')); assert.equal(await e.restoreWithCode(code1), true);
  assert.equal(await (await e.openDoc(doc.env, await doc.blob.arrayBuffer())).text(), 'анализ');
});

test('новый ключ: пароль, при двухфакторной защите ещё и код; запись в журнале и уведомление; тупика нет', async () => {
  const e = await device('D', U.D.c), secret = newSecret(), was = await keyRow('D'); assert.equal(e.state(), 'restore', 'прежних устройств под рукой нет');
  await db.query('UPDATE users SET totp_secret = $2, totp_enabled_at = now() WHERE id = $1', [U.D.id, sealSecret(secret, ENV.HK_HMAC_KEY)]);
  assert.equal((await e.c.post('/api/app/me/confirm', { password: PW })).json.error, 'code_required');
  assert.equal((await e.c.post('/api/app/me/confirm', { password: PW, totp: '000000' })).json.error, 'bad_2fa_code');
  await assert.rejects(e.resetKey(), code('stepup_required')); assert.deepEqual(await keyRow('D'), was);
  await sure(e, { password: PW, totp: hotp(secret, stepNow()) }); await e.resetKey(); assert.equal(e.state(), 'ready');
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'app.e2ee_reset' AND target_id = $1::text`, [U.D.id])).rows[0].n, 1);
  assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE kind = 'account_e2ee_reset' AND user_id = $1`, [U.D.id])).rows[0].n, 1);
  assert.equal(await U.D.e.init(true), 'restore'); assert.equal((await U.P.main.peerKey(U.D.id, true)).changed, true, 'такой ключ собеседник подтверждает сам');
  // Аккаунт без пароля: подтверждает недавний вход, старый просят повторить
  await db.query('UPDATE users SET pw_hash = NULL, totp_secret = NULL WHERE id = $1', [U.D.id]); await sure(e, {});
  await db.query(`UPDATE sessions SET created_at = now() - interval '1 day' WHERE user_id = $1`, [U.D.id]);
  assert.equal((await e.c.post('/api/app/me/confirm', {})).json.error, 'relogin_required');
});
