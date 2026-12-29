// Смена ключа переписки медцентра при увольнении: настоящий e2ee.js на рабочих местах против настоящего сервера.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto, createHash, randomBytes, generateKeyPairSync, sign } from 'node:crypto';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { cutAccess, setDevice } from '../src/routes/clinic.js';
import { hashPassword } from '../src/routes/public.js';

const SRC = readFileSync(new URL('../../e2ee.js', import.meta.url), 'utf8');
let app, db, chat, clinic;
const M = {}, W = {};
const sha = (s) => createHash('sha256').update(s).digest('hex');
const id = () => webcrypto.randomUUID(), code = (c) => (e) => e.code === c;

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
/** Окно с e2ee.js. c: клиент сервера; staff: запросы идут через /clinic/api, как в кабинете. */
function place(acct, c, staff, disk = { ls: new Map([['hk_session', JSON.stringify('@' + acct)]]), idb: fakeIDB() }) {
  const window = { crypto: webcrypto, indexedDB: disk.idb.indexedDB }, net = { log: [], tamper: null };
  vm.runInNewContext(SRC, {
    window, crypto: webcrypto, indexedDB: disk.idb.indexedDB, IDBRequest: disk.idb.IDBRequest, navigator: {},
    localStorage: { getItem: (k) => disk.ls.get(k) ?? null, setItem: (k, v) => { disk.ls.set(k, String(v)); }, removeItem: (k) => { disk.ls.delete(k); } },
    fetch: async (url, o) => {
      const method = o.method || 'GET', u = staff ? '/clinic' + url : url;
      const r = await c.req(method, u, o.body === undefined ? undefined : JSON.parse(o.body));
      const json = net.tamper ? net.tamper(method, url, r.json) ?? r.json : r.json; net.log.push(method + ' ' + url);
      return { ok: r.status < 400, status: r.status, json: async () => json };
    },
    TextEncoder, TextDecoder, btoa, atob, structuredClone, clearTimeout,
    setTimeout: (f, ms) => { const t = setTimeout(f, ms); if (ms >= 8e3) t.unref(); return t; },   // повтор сохранения истории не держит процесс теста
    Blob, URL, console, Uint8Array, ArrayBuffer,
  });
  return Object.assign(window.HKE2EE, { disk, c, net, again: () => place(acct, c, staff, disk) });
}
/** Сотрудник на рабочем месте browser (один браузер могут делить несколько человек). */
async function staff(name, role, browser, permissions = ['chats']) {
  const m = (await db.query(`INSERT INTO clinic_members(clinic_id, role, permissions, full_name, status, activated_at) VALUES($1,$2,$3,$4,'active',now()) RETURNING id`, [clinic, role, permissions, name])).rows[0].id;
  const d = (await db.query(`INSERT INTO clinic_devices(clinic_id, member_id, token_hash, name, status) VALUES($1,$2,$3,$4,'active') RETURNING id`, [clinic, m, sha(browser), browser])).rows[0].id;
  const token = randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions(user_id, kind, member_id, device_id, token_hash, expires_at) VALUES($1,'clinic',$2,$3,$4, now() + interval '8 hours')`, [clinic, m, d, sha(token)]);
  const c = new Client(app); c.jar.hk_clinic = token;
  return M[name] = { id: m, device: d, c };
}
async function link(from, to) {
  assert.equal(await to.init(), 'restore');
  const L = await to.requestLink(), [l] = await from.pendingLinks();
  assert.equal(l.code, L.code); await from.approveLink(l); assert.equal(await L.done, true); assert.equal(to.state(), 'ready');
}
const keyRow = async () => (await db.query('SELECT * FROM e2ee_keys WHERE user_id = $1', [clinic])).rows[0];
const toClinic = (body) => W.P.encrypt(chat, { body }, clinic, true);
const toPatient = (w, body) => w.encrypt(chat, { body }, M.P.id, true);
const text = async (w, enc, from, mid = id()) => (await w.open(chat, enc, from, mid)).p.body;
const tx = async (fn) => { const q = await db.connect(); try { await q.query('BEGIN'); const r = await fn(q); await q.query('COMMIT'); return r; } finally { q.release(); } };
const fire = (name) => tx(async (q) => { await q.query(`UPDATE clinic_members SET status = 'dismissed' WHERE id = $1`, [M[name].id]); await cutAccess(q, M[name].id); });

before(async () => {
  ({ app, db } = await setup());
  for (const [n, ph, role] of [['P', '+37499700001'], ['D', '+37499700003', 'doctor']]) {
    const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone: ph, code: '123456', role })).status, 200);
    M[n] = { c, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, ph)])).rows[0].id };
  }
  clinic = M.D.id;   // аккаунт медцентра; его сеанс приложения играет роль общего входа с телефона
  chat = (await M.P.c.post('/api/app/chats', { to: clinic })).json.id;
  await db.query(`UPDATE users SET role = 'clinic' WHERE id = $1`, [clinic]);
  await db.query(`UPDATE profiles SET kind = 'clinic' WHERE user_id = $1`, [clinic]);
  await db.query(`INSERT INTO clinics(user_id, legal_name, status) VALUES($1,'Линия','active')`, [clinic]);
  await staff('Анна', 'owner', 'pc-owner'); await staff('Мария', 'custom', 'pc-1'); await staff('Олег', 'custom', 'laptop-oleg'); await staff('Нина', 'custom', 'pc-2');
  W.P = place('P', M.P.c, false); assert.equal(await W.P.init(), 'ready');
  W.owner = place('C', M['Анна'].c, true); assert.equal(await W.owner.init(), 'ready');
  W.maria = place('C', M['Мария'].c, true); W.oleg = place('C', M['Олег'].c, true); W.nina = place('C', M['Нина'].c, true);
  for (const w of [W.maria, W.oleg, W.nina]) await link(W.owner, w);
});
after(async () => { await app.close(); await db.end(); });

test('увольнение: ключ сменился, остальные места работают без нового подключения, пациент ничего не подтверждает', async () => {
  const code1 = await W.owner.makeBackup(); assert.ok(code1);
  await W.nina.init(true);
  const first = await toClinic('до увольнения'), mid = id();
  assert.equal(Object.keys(JSON.parse(first).d).length, 4);
  for (const w of [W.owner, W.maria]) assert.equal(await text(w, first, M.P.id, mid), 'до увольнения');
  assert.equal(await text(W.P, await toPatient(W.maria, 'ответ'), clinic), 'ответ');
  const late = await toPatient(W.oleg, 'отправлено Олегом до увольнения');   // пациент откроет уже после смены ключа
  const old = await keyRow();

  await fire('Олег');
  assert.ok((await keyRow()).rotate_at); assert.equal((await M['Мария'].c.get('/clinic/api/app/e2ee/me')).json.rotate, undefined, 'меняет только владелец');
  assert.equal((await M['Мария'].c.get('/clinic/api/app/e2ee/rotate')).status, 403);
  assert.equal(Object.keys(JSON.parse(await toClinic('ещё до смены')).d).length, 3, 'уволенному не шифруют сразу');

  assert.equal(await W.owner.rotateIfDue(), 'done'); assert.equal(await W.owner.rotateIfDue(), null);
  const now = await keyRow();
  assert.notEqual(now.enc_pub, old.enc_pub); assert.notEqual(now.sig_pub, old.sig_pub); assert.equal(now.rotate_at, null);
  assert.equal(now.backup, null); assert.equal(W.owner.takeLostBackup(), true); assert.equal(W.owner.takeLostBackup(), false);

  // пациент пишет: ключ принят по подписи, без подтверждения; коробку Марии и Нине он не ждёт
  const m2 = await toClinic('после смены'), id2 = id();
  assert.equal(Object.keys(JSON.parse(m2).d).length, 3);
  const pk = await W.P.peerKey(clinic); assert.equal(pk.changed, false); assert.ok(pk.rotatedAt); assert.equal(pk.key.encPub, now.enc_pub);
  assert.equal(await text(W.owner, m2, M.P.id, id2), 'после смены');
  // Мария не перезапускала кабинет: читает и пишет, новый ключ забирает при отправке сама
  assert.equal(await text(W.maria, m2, M.P.id, id2), 'после смены');
  const r = await toPatient(W.maria, 'я на месте'); assert.equal(await text(W.P, r, clinic), 'я на месте');
  assert.equal(await text(W.owner, r, M.P.id), 'я на месте', 'и владелец видит её ответ');
  assert.equal(W.maria.server().encPub, now.enc_pub); assert.equal(W.maria.state(), 'ready');
  // Нина была выключена и открывает кабинет позже: история на месте
  W.nina = W.nina.again(); assert.equal(await W.nina.init(), 'ready');
  assert.equal(await text(W.nina, first, M.P.id, mid), 'до увольнения'); assert.equal(await text(W.nina, m2, M.P.id, id2), 'после смены');
  assert.deepEqual([...await W.nina.safetyCode(M.P.id)], [...await W.P.safetyCode(clinic)], 'код безопасности одинаковый');
  assert.equal(await text(W.P, late, clinic), 'отправлено Олегом до увольнения');
  await assert.rejects(W.nina.restoreWithCode(code1), 'прежний код восстановления не действует');
});

test('компьютер уволенного нового ключа не получает, даже если его сеанс вернуть', async () => {
  const dev = W.oleg.deviceId();
  assert.equal((await db.query('SELECT count(*)::int n FROM e2ee_rekeys WHERE device_id = $1', [dev])).rows[0].n, 0);
  await db.query(`UPDATE clinic_members SET status = 'active' WHERE id = $1`, [M['Олег'].id]);
  await db.query(`UPDATE clinic_devices SET status = 'active' WHERE id = $1`, [M['Олег'].device]);
  await db.query('UPDATE sessions SET revoked_at = NULL WHERE member_id = $1', [M['Олег'].id]);
  const w = W.oleg.again(); assert.equal(await w.init(), 'restore');
  await db.query(`UPDATE clinic_members SET status = 'dismissed' WHERE id = $1`, [M['Олег'].id]);
  await db.query(`UPDATE clinic_devices SET status = 'removed' WHERE id = $1`, [M['Олег'].device]);
});

test('пропущено две смены подряд, общий компьютер, сообщения и код восстановления после смен', async () => {
  const code2 = await W.owner.makeBackup();
  await staff('Игорь', 'custom', 'pc-1');   // второй сотрудник за компьютером Марии
  await fire('Игорь'); assert.equal(await W.owner.rotateIfDue(), 'done');
  assert.ok((await db.query('SELECT 1 FROM e2ee_devices WHERE id = $1 AND revoked_at IS NULL', [W.maria.deviceId()])).rowCount, 'место Марии осталось: она там работает');
  await staff('Пётр', 'custom', 'pc-3'); W.petr = place('C', M['Пётр'].c, true); await link(W.owner, W.petr);
  await tx((q) => setDevice(q, { req: { ip: '1.1.1.1', headers: {} }, clinicId: clinic, id: M['Пётр'].device, act: 'remove' }));
  assert.equal(await W.owner.rotateIfDue(), 'done', 'удалённое устройство тоже повод сменить ключ');
  assert.equal(await W.maria.init(true), 'ready'); W.nina = W.nina.again(); assert.equal(await W.nina.init(), 'ready');
  const m = await toClinic('после трёх смен'), mid = id();
  for (const w of [W.owner, W.maria, W.nina]) assert.equal(await text(w, m, M.P.id, mid), 'после трёх смен');
  await assert.rejects(W.nina.restoreWithCode(code2));
  const code3 = await W.owner.makeBackup();
  await staff('Вера', 'custom', 'pc-4'); W.vera = place('C', M['Вера'].c, true); assert.equal(await W.vera.init(), 'restore');
  assert.equal(await W.vera.restoreWithCode(code3), true);
  assert.equal(await text(W.P, await toPatient(W.vera, 'новое место'), clinic), 'новое место');
});

test('сервер не может подставить свой ключ: ни пациенту, ни рабочему месту', async () => {
  const pair = () => { const k = generateKeyPairSync('ec', { namedCurve: 'P-256' }), j = k.publicKey.export({ format: 'jwk' }); return { priv: k.privateKey, pub: Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]).toString('base64') }; };
  const now = await keyRow(), enc = pair(), sig = pair();
  const step = { oldEnc: now.enc_pub, oldSig: now.sig_pub, newEnc: enc.pub, newSig: sig.pub };
  step.proof = sign('sha256', Buffer.from(['hk-rotate', clinic, step.oldEnc, step.oldSig, step.newEnc, step.newSig].join('|')), { key: sig.priv, dsaEncoding: 'ieee-p1363' }).toString('base64');   // подписано не прежним ключом
  const fake = (method, url, j) => (url.includes('/e2ee/keys/') ? { key: { encPub: enc.pub, sigPub: sig.pub }, chain: [...(j.chain || []), step] } : url.endsWith('/e2ee/me') ? { ...j, key: { ...j.key, encPub: enc.pub, sigPub: sig.pub } } : url.includes('/rekey/') ? { ...j, chain: [...j.chain, step] } : null);
  const p = W.P.again(); await p.init(); p.net.tamper = (m, u, j) => (u.includes('/e2ee/keys/') ? fake(m, u, j) : null);
  assert.equal((await p.peerKey(clinic, true)).changed, true);
  await assert.rejects(p.encrypt(chat, { body: 'секрет' }, clinic, true), code('peer_key_changed'));
  const w = W.nina.again(); w.net.tamper = fake; assert.equal(await w.init(), 'restore', 'без подписи прежнего ключа рабочее место новый не примет');
  // Подмена коробки: своё содержимое сервер подсунуть не может, подпись ставит новый ключ
  await staff('Лев', 'custom', 'pc-5'); W.lev = place('C', M['Лев'].c, true); await link(W.owner, W.lev); await fire('Лев');
  assert.equal(await W.owner.rotateIfDue(), 'done');
  const evil = W.maria.again(); evil.net.tamper = (m, u, j) => { if (!u.includes('/rekey/')) return null; const b = JSON.parse(j.box); b.e = pair().pub; return { ...j, box: JSON.stringify(b) }; };
  assert.equal(await evil.init(), 'restore');
  const good = W.maria.again(); assert.equal(await good.init(), 'ready', 'настоящая коробка по прежнему открывается'); W.maria = good;
});

test('смена прервалась после ответа сервера: рабочее место владельца забирает ключ из своей коробки', async () => {
  await staff('Яна', 'custom', 'pc-6'); W.yana = place('C', M['Яна'].c, true); await link(W.owner, W.yana); await fire('Яна');
  const w = W.owner.again(), real = w.c.req.bind(w.c); let cut = false;
  const c = { req: async (m, u, b) => { const r = await real(m, u, b); if (m === 'POST' && u.endsWith('/e2ee/rotate')) { cut = true; throw new Error('связь пропала'); } return r; } };
  const broken = place('C', c, true, W.owner.disk); await broken.init(); assert.ok(cut);
  W.owner = W.owner.again(); assert.equal(await W.owner.init(), 'ready');
  const m = await toClinic('после обрыва'); assert.equal(await text(W.owner, m, M.P.id), 'после обрыва');
  assert.equal(await text(W.P, await toPatient(W.owner, 'на связи'), clinic), 'на связи');
});

test('одновременно два владельческих места: ключ меняется один раз; устаревший список устройств не принимается', async () => {
  const c = M['Анна'].c, list = (await c.get('/clinic/api/app/e2ee/rotate')).json;
  const x = 'A'.repeat(88), dev = list.devices.filter((d) => d.keep).map((d) => ({ id: d.id, cert: x, spk: d.spk.id, spkSig: x, box: x }));
  const body = { oldEnc: list.encPub, encPub: x, sigPub: x, proof: x, devices: dev, drop: list.devices.filter((d) => !d.keep).map((d) => d.id) };
  assert.equal((await c.post('/clinic/api/app/e2ee/rotate', { ...body, devices: dev.slice(1) })).json.error, 'rekey_stale', 'пропущенное устройство не отключается молча');
  assert.equal((await c.post('/clinic/api/app/e2ee/rotate', { ...body, devices: dev.map((d) => ({ ...d, spk: d.spk + 1 })) })).json.error, 'rekey_stale');
  assert.equal((await c.post('/clinic/api/app/e2ee/rotate', { ...body, oldEnc: x })).json.error, 'key_changed');
  assert.equal((await M.P.c.post('/api/app/e2ee/rotate', body)).json.error, 'stepup_required', 'пациент сначала подтверждает личность');
  const before = (await db.query('SELECT count(*)::int n FROM e2ee_rotations')).rows[0].n;
  await db.query('UPDATE e2ee_keys SET rotate_at = now() WHERE user_id = $1', [clinic]);
  await Promise.all([W.owner.rotateIfDue(), W.owner.rotateIfDue()]);
  assert.equal((await db.query('SELECT count(*)::int n FROM e2ee_rotations')).rows[0].n, before + 1);
});

test('сотрудник без переписки на компьютере уволен: ключ и код восстановления не трогаем', async () => {
  await db.query(`UPDATE e2ee_devices SET revoked_at = now() WHERE place IS NULL AND user_id = $1`, [clinic]);
  await staff('Гость', 'custom', 'pc-7', ['appts.view']); await staff('Чат', 'custom', 'pc-8');
  await fire('Гость'); await fire('Чат');
  assert.equal((await keyRow()).rotate_at, null);
});

test('новый ключ из кабинета: только владелец с подтверждением личности, пациент подтверждает смену сам', async () => {
  const put = (c, extra = {}) => c.put('/clinic/api/app/e2ee/key', { encPub: 'A'.repeat(88), sigPub: 'B'.repeat(88), replace: true, ...extra });
  const row = await keyRow(), asks = async () => (await db.query('SELECT count(*)::int n FROM e2ee_links WHERE user_id = $1', [clinic])).rows[0].n;
  const last = async () => (await db.query('SELECT member_name, action, result FROM clinic_audit WHERE clinic_id = $1 ORDER BY id DESC LIMIT 1', [clinic])).rows[0];
  const no = await put(M['Мария'].c); assert.equal(no.status, 403); assert.equal(no.json.error, 'missing_permission');
  assert.deepEqual(await last(), { member_name: 'Мария', action: 'e2ee.reset', result: 'denied' });
  assert.equal((await put(M['Анна'].c)).json.error, 'stepup_required');
  assert.equal((await put(M['Анна'].c, { replace: false })).json.error, 'key_exists');
  assert.equal((await keyRow()).enc_pub, row.enc_pub, 'отказы ключ не тронули');

  const read = id(); await text(W.maria, await toClinic('прочитано до нового ключа'), M.P.id, read);
  // Прежних ключей нигде нет: владелец открывает кабинет на чистом компьютере
  W.owner = place('C', M['Анна'].c, true); assert.equal(await W.owner.init(), 'restore');
  await assert.rejects(W.owner.resetKey(), code('stepup_required')); assert.equal(W.owner.state(), 'restore');
  const L = await W.owner.requestLink(), over = assert.rejects(L.done, code('declined')); assert.equal(await asks(), 1);
  assert.equal((await W.maria.pendingLinks())[0].device, 'Анна, pc-owner', 'в запросе видно, кто и с какого компьютера');
  await db.query(`UPDATE sessions SET stepup_until = now() + interval '5 minutes' WHERE member_id = $1`, [M['Анна'].id]);
  await W.owner.resetKey(); assert.equal(W.owner.state(), 'ready'); assert.equal(await asks(), 0); await over;
  assert.deepEqual(await last(), { member_name: 'Анна', action: 'e2ee.reset', result: 'ok' });
  const now = await keyRow(); assert.notEqual(now.enc_pub, row.enc_pub); assert.equal(now.backup, null);

  // Пациент: ключ не подписан прежним, сам по себе не принимается
  assert.equal((await W.P.peerKey(clinic, true)).changed, true);
  await assert.rejects(toClinic('секрет'), code('peer_key_changed'));
  const pk = await W.P.peerKey(clinic, true); await W.P.trustPeer(clinic, pk.key);
  assert.equal(await text(W.owner, await toClinic('после подтверждения'), M.P.id), 'после подтверждения');
  assert.equal(await text(W.P, await toPatient(W.owner, 'здравствуйте'), clinic), 'здравствуйте');

  // Остальные рабочие места закрылись и подключаются заново по запросу
  assert.equal(await W.maria.init(true), 'restore'); await link(W.owner, W.maria);
  assert.equal(await text(W.P, await toPatient(W.maria, 'я снова здесь'), clinic), 'я снова здесь');
  assert.equal((await W.maria.cached(read)).p.body, 'прочитано до нового ключа', 'на своём компьютере прочитанное осталось');
  assert.equal(await W.owner.cached(read), null, 'на остальных его нет');
});

test('место отключили от переписки: ключ сменился сразу, увольнение второй раз его не меняет', async () => {
  await staff('Рита', 'custom', 'pc-20'); W.rita = place('C', M['Рита'].c, true); await link(W.owner, W.rita);
  const was = await keyRow();
  await W.owner.revokeDevice(W.rita.deviceId());
  assert.notEqual((await keyRow()).enc_pub, was.enc_pub, 'отключили место: ключ сменился сразу'); assert.equal((await keyRow()).rotate_at, null);
  assert.equal(await W.rita.init(true), 'restore'); assert.equal((await W.maria.init(true)), 'ready');
  await fire('Рита'); assert.equal((await keyRow()).rotate_at, null, 'второй раз менять незачем');
  await db.query(`UPDATE clinic_members SET status = 'active' WHERE id = $1`, [M['Рита'].id]);
  await fire('Рита'); assert.equal((await keyRow()).rotate_at, null, 'прежние места после смены ключа повода уже не дают');
});

test('общий вход выключен: телефон с ним знает ключ, поэтому ключ сменяется, а новые сообщения ему не шифруют', async () => {
  await db.query('UPDATE clinics SET shared_login = true WHERE user_id = $1', [clinic]);
  const phone = place('phone', M.D.c, false); await link(W.owner, phone);
  assert.ok(JSON.parse(await toClinic('видно и на телефоне')).d[phone.deviceId()]);
  await db.query(`UPDATE sessions SET stepup_until = now() + interval '5 minutes' WHERE member_id = $1`, [M['Анна'].id]);
  const off = (lockMinutes) => M['Анна'].c.put('/clinic/api/app/clinic/settings', { lockMinutes, sharedLogin: false });
  assert.equal((await off(5)).status, 200);
  assert.equal(JSON.parse(await toClinic('уже не для телефона')).d[phone.deviceId()], undefined);
  assert.ok((await keyRow()).rotate_at); assert.equal(await W.owner.rotateIfDue(), 'done');
  assert.ok((await db.query('SELECT revoked_at FROM e2ee_devices WHERE id = $1', [phone.deviceId()])).rows[0].revoked_at);
  assert.equal((await off(6)).status, 200); assert.equal((await keyRow()).rotate_at, null, 'повторное сохранение настроек ключ не трогает');
});

test('сервер не принимает смену ключа без подписи прежнего: это обходило бы подтверждение личности', async () => {
  const c = M['Анна'].c, list = (await c.get('/clinic/api/app/e2ee/rotate')).json, x = 'A'.repeat(88), was = await keyRow();
  const body = { oldEnc: list.encPub, encPub: x, sigPub: x, proof: x, devices: list.devices.filter((d) => d.keep).map((d) => ({ id: d.id, cert: x, spk: d.spk.id, spkSig: x, box: x })), drop: list.devices.filter((d) => !d.keep).map((d) => d.id) };
  const r = await c.post('/clinic/api/app/e2ee/rotate', body);
  assert.equal(r.status, 400); assert.equal(r.json.error, 'bad_proof'); assert.equal((await keyRow()).enc_pub, was.enc_pub);
});

test('первый ключ создают два рабочих места сразу: второе не затирает ключ первого', async () => {
  const c = new Client(app); await c.post('/api/app/auth/sms/verify', { phone: '+37499700009', code: '123456', role: 'patient' });
  const k = (n) => ({ encPub: n.repeat(88), sigPub: n.repeat(88) });
  // Запись придержана: оба запроса успевают увидеть, что ключа ещё нет.
  const q = await db.connect(); await q.query('BEGIN; LOCK TABLE e2ee_keys IN SHARE MODE');
  const both = Promise.all(['B', 'C'].map((n) => c.put('/api/app/e2ee/key', k(n))));
  await new Promise((r) => setTimeout(r, 300)); await q.query('COMMIT'); q.release();
  assert.deepEqual((await both).map((x) => x.status).sort(), [200, 409]);
});

const sure = () => db.query(`UPDATE sessions SET stepup_until = now() + interval '5 minutes' WHERE member_id = $1`, [M['Анна'].id]);
const done = async () => { assert.ok((await keyRow()).rotate_at); assert.equal(await W.owner.rotateIfDue(), 'done'); };
const alive = async (w) => (await db.query('SELECT revoked_at IS NULL AS on FROM e2ee_devices WHERE id = $1', [w.deviceId()])).rows[0].on;

test('у сотрудника забрали право на переписку: ключ сменился, новые сообщения ему не шифруют; остальные правки прав ключ не трогают', async () => {
  await sure(); const c = M['Анна'].c, edit = (n, permissions) => c.req('PATCH', '/clinic/api/app/clinic/members/' + M[n].id, { permissions });
  await staff('Лена', 'custom', 'pc-30'); W.lena = place('C', M['Лена'].c, true); await link(W.owner, W.lena);
  const dev = W.lena.deviceId();
  assert.equal((await edit('Лена', ['chats', 'orders'])).status, 200); assert.equal((await keyRow()).rotate_at, null);
  assert.equal((await edit('Лена', ['orders'])).status, 200);
  assert.equal(JSON.parse(await toClinic('не для Лены')).d[dev], undefined, 'ещё до смены ключа');
  await done(); assert.equal(await alive({ deviceId: () => dev }), false);
  assert.equal((await edit('Лена', ['chats'])).status, 200); assert.equal((await keyRow()).rotate_at, null);
  const w = W.lena.again(); assert.notEqual(await w.init(), 'ready'); await link(W.owner, w);
});

test('сотрудника приостановили: ключ сменился; после возврата переписку открывают заново', async () => {
  await sure(); const c = M['Анна'].c, act = (a) => c.post(`/clinic/api/app/clinic/members/${M['Инна'].id}/${a}`);
  await staff('Инна', 'custom', 'pc-31'); W.inna = place('C', M['Инна'].c, true); await link(W.owner, W.inna); const dev = W.inna.deviceId();
  assert.equal((await act('suspend')).status, 200); assert.equal(JSON.parse(await toClinic('не для Инны')).d[dev], undefined);
  await done(); assert.equal(await alive({ deviceId: () => dev }), false);
  assert.equal((await act('restore')).status, 200); assert.equal((await keyRow()).rotate_at, null);
  assert.equal((await act('dismiss')).status, 200); assert.equal((await keyRow()).rotate_at, null, 'второй раз повода нет');
});

test('срок доступа истёк: ключ меняется, когда владелец открывает кабинет, и только один раз; общий компьютер с другим сотрудником не трогаем', async () => {
  const end = (n) => db.query(`UPDATE clinic_members SET access_until = now() - interval '1 minute' WHERE id = $1`, [M[n].id]);
  await staff('Ева', 'custom', 'pc-1'); await end('Ева'); assert.equal(await W.owner.rotateIfDue(), null);
  await staff('Ада', 'custom', 'pc-32'); W.ada = place('C', M['Ада'].c, true); await link(W.owner, W.ada); const dev = W.ada.deviceId();
  assert.equal(await W.owner.rotateIfDue(), null); await end('Ада');
  assert.equal(JSON.parse(await toClinic('не для Ады')).d[dev], undefined);
  assert.equal(await W.owner.rotateIfDue(), 'done'); assert.equal(await alive({ deviceId: () => dev }), false);
  assert.equal(await W.owner.rotateIfDue(), null);
});

test('набор прав переписку не трогает: ключ меняется, только когда её выключил владелец у самого сотрудника', async () => {
  await sure(); const c = M['Анна'].c, put = (permissions) => c.put('/clinic/api/app/clinic/roles/' + role, { name: 'Регистратор', permissions });
  const role = (await c.post('/clinic/api/app/clinic/roles', { name: 'Регистратор', permissions: ['chats'] })).json.id;
  for (const n of ['Зоя', 'Яна']) { await staff(n, 'custom', 'pc-' + n); await db.query('UPDATE clinic_members SET role_id = $2 WHERE id = $1', [M[n].id, role]); W[n] = place('C', M[n].c, true); await link(W.owner, W[n]); }
  assert.equal((await put(['chats', 'orders'])).status, 200); assert.equal((await keyRow()).rotate_at, null);
  const ids = [W['Зоя'].deviceId(), W['Яна'].deviceId()];
  assert.equal((await put(['orders'])).status, 200); assert.equal((await keyRow()).rotate_at, null);
  for (const n of ['Зоя', 'Яна']) assert.equal((await c.req('PATCH', '/clinic/api/app/clinic/members/' + M[n].id, { permissions: ['orders'] })).status, 200);
  await done();
  for (const d of ids) assert.equal(await alive({ deviceId: () => d }), false);
  assert.equal(await alive(W.owner), true);
  assert.equal((await put([])).status, 200); assert.equal((await keyRow()).rotate_at, null);
});

test('новый пароль медцентра: при общем входе ключ сменяется, без него нет', async () => {
  const set = (on) => db.query('UPDATE clinics SET shared_login = $2 WHERE user_id = $1', [clinic, on]);
  const change = async (old, password) => assert.equal((await M.D.c.post('/api/app/me/password', { old, password })).status, 200);
  await db.query('UPDATE users SET pw_hash = $2 WHERE id = $1', [clinic, await hashPassword('Secret12')]);
  await db.query(`UPDATE sessions SET revoked_at = NULL WHERE user_id = $1 AND kind = 'app'`, [clinic]);
  await set(true);
  const phone = place('phone2', M.D.c, false); await link(W.owner, phone);
  assert.equal((await M.D.c.get('/api/app/e2ee/me')).json.key.byPassword, true);
  await phone.makeBackup();
  await change('Secret12', 'Secret13'); assert.ok((await keyRow()).rotate_at);
  assert.equal(await phone.rotateIfDue(), 'done', 'ключ меняет и сам телефон с новым паролем'); assert.equal(phone.takeLostBackup(), true);
  assert.equal(await W.owner.init(true), 'ready');
  assert.equal(await text(phone, await toClinic('после нового пароля'), M.P.id), 'после нового пароля');
  await set(false); await change('Secret13', 'Secret14'); assert.equal((await keyRow()).rotate_at, null);
});

test('новый ключ по одному паролю медцентра: нельзя, пока у владельца есть Passkey; после сброса входа тупика нет', async () => {
  const was = await keyRow(), x = (l) => ({ encPub: l.repeat(88), sigPub: l.repeat(88), replace: true });
  await db.query(`INSERT INTO clinic_credentials(member_id, credential_id, public_key, counter) VALUES($1,'cred-anna','pk',0)`, [M['Анна'].id]);
  assert.equal((await M.D.c.get('/api/app/e2ee/me')).json.key.ownerResets, true);
  const no = await M.D.c.put('/api/app/e2ee/key', x('B')); assert.equal(no.status, 403); assert.equal(no.json.error, 'owner_resets');
  assert.equal((await keyRow()).enc_pub, was.enc_pub);
  await tx((q) => cutAccess(q, M['Анна'].id));   // так делает «Сбросить вход» в панели HealKap
  assert.equal((await M.D.c.get('/api/app/e2ee/me')).json.key.ownerResets, false);
  assert.equal((await M.D.c.put('/api/app/e2ee/key', x('C'))).json.error, 'stepup_required', 'нужен пароль медцентра');
  assert.equal((await M.D.c.post('/api/app/me/confirm', { password: 'Secret14' })).status, 200);
  assert.equal((await M.D.c.put('/api/app/e2ee/key', x('C'))).status, 200);
  await db.query(`UPDATE clinic_members SET status = 'dismissed' WHERE id = $1`, [M['Анна'].id]);
  await staff('Анна', 'owner', 'pc-owner-new'); await sure();   // владелец подключился заново и сам создаёт ключ в кабинете
  assert.equal((await M['Анна'].c.put('/clinic/api/app/e2ee/key', x('D'))).status, 200);
});
