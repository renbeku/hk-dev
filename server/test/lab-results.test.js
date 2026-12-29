// Результаты анализов: настоящие модули шифрования кабинета (clinic/result-keys.mjs) и приложения (e2ee.js) против настоящего сервера.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { setup, cli, tokenFrom, Authenticator, Client, ENV, ORIGIN } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { pcModules } from './lab-results.kit.mjs';
import { purgeResults } from '../src/lab-results.js';
import { purgeUser } from '../src/purge.js';
import { tx } from '../src/lib.js';

const SRC = readFileSync(new URL('../../e2ee.js', import.meta.url), 'utf8'), EDITION = readFileSync(new URL('../../legal.js', import.meta.url), 'utf8').match(/const VERSION = '([\d-]+)'/)[1];
const A = '/clinic/api/app/clinic', R = A + '/results', YES = { version: EDITION, lang: 'ru' };
let app, db, hk, cur, lab, main, north, reads = 0;
const S = {}, T1 = [webcrypto.randomUUID(), 'Глюкоза'], T2 = [webcrypto.randomUUID(), 'ТТГ | гормон'];
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const code = (c) => (e) => (assert.equal(e.code, c), true);

/** Память одного устройства: localStorage и IndexedDB. */
function disk(session) {
  const ls = new Map(session ? [['hk_session', JSON.stringify(session)]] : []), dbs = {};
  class IDBRequest { constructor(v) { this.result = v; } }
  const indexedDB = { open(name) {
    const stores = (dbs[name] ||= {}), r = {}, objectStore = (n) => { const { m, kp } = stores[n]; return { get: (k) => new IDBRequest(m.get(k)), getAll: () => new IDBRequest([...m.values()]), put: (v, k) => { m.set(kp ? v[kp] : k, v); return new IDBRequest(); }, delete: (k) => { m.delete(k); },
      openCursor() { const l = [...m], q = {}; let i = 0; const step = () => { q.result = i < l.length ? { key: l[i][0], value: l[i][1], continue: () => { i++; step(); } } : null; q.onsuccess(); }; queueMicrotask(step); return q; } }; };
    r.result = { close() {}, objectStoreNames: { contains: (n) => n in stores }, createObjectStore: (n, o = {}) => { stores[n] = { m: new Map(), kp: o.keyPath }; }, transaction: () => { const t = { objectStore }; setTimeout(() => t.oncomplete && t.oncomplete()); return t; } };
    setTimeout(() => { if (!Object.keys(stores).length) r.onupgradeneeded(); r.onsuccess(); }); return r;
  } };
  return { ls, indexedDB, IDBRequest, dump: async () => Object.values(dbs).flatMap((db) => Object.values(db).flatMap((t) => [...t.m.values()])), storage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) } };
}
/** e2ee.js на устройстве d. base: через какой адрес ходит человек. */
async function hks(c, d, base = '/api', expected = 'ready') {
  const window = { crypto: webcrypto, indexedDB: d.indexedDB };
  vm.runInNewContext(SRC, { window, crypto: webcrypto, indexedDB: d.indexedDB, IDBRequest: d.IDBRequest, navigator: {}, localStorage: d.storage, TextEncoder, TextDecoder, btoa, atob, structuredClone, setTimeout: (f, ms) => setTimeout(ms === 8000 ? () => {} : f, ms).unref(), clearTimeout, Blob, URL, console, Uint8Array, ArrayBuffer,
    fetch: async (url, o) => { const r = await c.req(o.method || 'GET', String(url).replace(/^\/api/, base), o.body === undefined ? undefined : JSON.parse(o.body)); return { ok: r.status < 400, status: r.status, json: async () => r.json }; } });
  if (expected) assert.equal(await window.HKE2EE.init(), expected); return window.HKE2EE;
}
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) })); return c;
}
/** Подписать чужой текст нынешним ключом HKS из памяти этого компьютера: то, что умеет уволенный, который его знал. */
async function signerIn(d) {
  const recs = []; const walk = (x) => { if (x && typeof x === 'object') { if (x.sigPriv && x.sigPub) recs.push(x); Object.values(x).forEach(walk); } };
  for (const v of await d.dump()) walk(v);
  const k = await webcrypto.subtle.importKey('jwk', recs[0].sigPriv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return async (t) => Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, new TextEncoder().encode(t))).toString('base64');
}
let copies = 0;
/** Компьютер сотрудника: свой вход, своя память, свои копии модулей. */
async function pc(member, c) { const p = { member, c, d: disk() }; cur = p; p.K = await pcModules(++copies); await p.K.Crew.start(member); return p; }
const as = (p, fn) => { cur = p; return fn(p.K.Results); };
const raw = async (c, method, url, payload) => { const r = await app.inject({ method, url, payload, headers: { origin: ORIGIN, 'x-hk-csrf': '1', ...(payload ? { 'content-type': 'application/octet-stream' } : {}), cookie: Object.entries(c.jar).map(([k, v]) => `${k}=${v}`).join('; ') } }); return { status: r.statusCode, buf: new Uint8Array(r.rawPayload), json: r.headers['content-type']?.includes('json') ? r.json() : null }; };
const info = async (p, appt) => good(await p.c.get(`${R}/appt/${appt}`));
const file = (text = 'Глюкоза 5,1', name = 'анализ.pdf') => Object.assign(new Blob([text], { type: 'application/pdf' }), { name });
function pack(x) { return x.blob.arrayBuffer().then((b) => { const j = Buffer.from(JSON.stringify(x.body)), n = Buffer.alloc(4); n.writeUInt32BE(j.length); return Buffer.concat([n, j, Buffer.from(b)]); }); }
/** Отправить файл с компьютера p. */
const sendFrom = (p, appt, f = file(), extra = {}, ok = false) => as(p, async (K) => { const i = await info(p, appt), c = await K.load(p.member), x = await K.seal(c, i.patient, { appt, tests: [T1, T2], ...extra }, f, ok && i.patient.key); const r = await raw(p.c, 'POST', R, await pack(x)); return { ...r, id: x.body.id, x }; });
const mine = async (u) => good(await u.c.get('/api/app/me/results'));
/** Пациент открывает результат: читает ответ сервера, проверяет и расшифровывает. tamper меняет то, что «прислал сервер». */
async function read(u, id, tamper = () => {}) {
  const l = await mine(u), r = l.items.find((x) => x.id === id), g = l.labs[r.lab], f = await raw(u.c, 'GET', `/api/app/me/results/${id}/file`), box = { r: { ...r, gone: g.gone, chain: g.chain }, st: g.st, buf: f.buf };
  tamper(box); const o = await u.e.openResult(box.r, box.st, box.buf); return { name: o.meta.name, text: await o.blob.text() };
}
async function person(phone, name, birth) {
  const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role: 'patient' }));
  const id = (await db.query('UPDATE users SET birth = $2, display_name = $3 WHERE phone_hash = $1 RETURNING id', [hmac(ENV.HK_HMAC_KEY, phone), birth, name])).rows[0].id, d = disk('@' + name);
  return { id, c, d, e: null };
}
async function visit(u, branch = main, status = 'done') {
  const p = (await db.query('INSERT INTO clinic_patients(clinic_id, user_id, name, branch_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [lab, u.id, 'Пациент', branch])).rows[0]?.id || (await db.query('SELECT id FROM clinic_patients WHERE clinic_id = $1 AND user_id = $2', [lab, u.id])).rows[0].id;
  return (await db.query(`INSERT INTO appointments(doctor_id, clinic_id, patient_id, starts_at, minutes, service, kind, status, clinic_patient_id, branch_id, tests) VALUES($1,$1,$2,now() - interval '1 day' + $6 * interval '1 minute',15,'Анализы','offline',$3,$4,$5,$7) RETURNING id`,
    [lab, u.id, status, p, branch, ++reads * 20, JSON.stringify([T1, T2].map(([id, name]) => ({ id, name })))])).rows[0].id;
}
const flag = async (enabled) => good(await hk.put('/api/panel/settings/lab-results', { enabled, reason: 'проверка' }));
const rights = async (id, list) => good(await S.owner.c.patch(`${A}/members/${id}`, { permissions: list }));

before(async () => {
  Object.assign(globalThis, { window: globalThis, document: { addEventListener() {}, documentElement: {}, querySelector: () => null, querySelectorAll: () => [] }, addEventListener() {} });
  for (const [k, get] of Object.entries({ indexedDB: () => cur.d.indexedDB, localStorage: () => cur?.d.storage || { getItem: () => null, setItem() {} }, HKE2EE: () => cur.hks })) Object.defineProperty(globalThis, k, { configurable: true, get });
  globalThis.fetch = async (url, o = {}) => { const { jar } = cur.c, r = await app.inject({ method: o.method || 'GET', url: String(url).replace(/^\/api/, '/clinic/api'), payload: o.body, headers: { ...o.headers, origin: ORIGIN, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') } }); return { ok: r.statusCode < 400, status: r.statusCode, json: async () => r.json() }; };
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец')); hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  lab = good(await hk.post('/api/panel/clinics', { kind: 'lab', legalName: 'Лаб', name: 'Labora', city: 'Ереван', email: 'lab@org.am', timezone: 'Asia/Yerevan', currency: 'AMD', licenseNo: 'L1', licenseUntil: '2030-01-01', owner: { name: 'Хозяин', phone: '+37477000001' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + lab)).members[0].id, c = await enter(good(await hk.post(`/api/panel/clinics/${lab}/members/${mid}/key`, { identity: 'document' })).code, 'Главный');
  good(await hk.post(`/api/panel/clinics/${lab}/status`, { status: 'active', reason: 'документы проверены' }));
  main = good(await c.get(A + '/branches'))[0].id; north = good(await c.post(A + '/branches', { name: 'Север', city: 'Yerevan', address: 'Улица 1', phone: '', tz: 'Asia/Yerevan' })).id;
  S.owner = await pc(mid, c); S.owner.d.ls.set('hk_session', JSON.stringify('@labora')); S.owner.hks = await hks(c, S.owner.d, '/clinic/api');
  for (const [n, branch] of [['anna', main], ['boris', north]]) { const id = good(await c.post(A + '/members', { name: n, post: 'admin', branchIds: [branch] })).id; S[n] = await pc(id, await enter(good(await c.post(`${A}/members/${id}/key`)).code, n)); S[n].hks = await hks(S[n].c, S[n].d, '/clinic/api', null); }
  S.p = await person('+37499700001', 'P', '1990-01-01'); S.q = await person('+37499700002', 'Q', '1991-01-01'); S.kid = await person('+37499700003', 'K', '2015-01-01');
  S.p.e = await hks(S.p.c, S.p.d); S.q.e = await hks(S.q.c, S.q.d);
  S.a = await visit(S.p);
});
after(async () => { await app.close(); await db.end(); });

test('выключено по умолчанию: ни отправить, ни разрешить; включает только супер админ, действие в журнале', async () => {
  assert.equal(good(await S.owner.c.get(A + '/me')).results, false); assert.equal((await info(S.owner, S.a)).why, 'results_off');
  bad(await S.p.c.put('/api/app/me/result-access/' + lab, YES), 409, 'results_off'); assert.equal(good(await S.p.c.get('/api/app/me/result-access/' + lab)).ask, false);
  await assert.rejects(as(S.owner, (K) => K.grant(S.owner.member)), code('results_off'));
  bad(await hk.put('/api/panel/settings/lab-results', { enabled: true, reason: '' }), 400);
  await flag(true); assert.equal(good(await S.owner.c.get(A + '/me')).results, true); assert.equal((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'settings.lab_results'`)).rows[0].n, 1);
});

test('право включает только владелец: с должностью не приходит, без него раздел закрыт', async () => {
  bad(await S.anna.c.get(`${R}/appt/${S.a}`), 403, 'missing_permission'); assert.equal(good(await S.anna.c.get(A + '/me')).results, false);
  const had = good(await S.anna.c.get(A + '/me')).member.permissions; await rights(S.anna.member, [...had, 'results']); await rights(S.boris.member, [...had, 'results']);
  assert.ok(good(await S.anna.c.get(A + '/me')).member.permissions.includes('results')); assert.ok(!good(await S.anna.c.get(A + '/me')).member.permissions.includes('chats'));
  bad(await S.anna.c.get('/clinic/api/app/chats'), 403, 'missing_permission');   // переписка вместе с результатами не открывается
  bad(await S.anna.c.post(R + '/keys', {}), 403, 'missing_permission'); bad(await S.boris.c.get(`${R}/appt/${S.a}`), 404, 'appt_not_found');   // чужой филиал
});

test('согласие: только сам пациент и с 16 лет; отзыв закрывает отправку', async () => {
  assert.equal((await info(S.owner, S.a)).why, 'no_consent'); assert.equal(good(await S.p.c.get('/api/app/me/result-access/' + lab)).ask, true);
  bad(await S.kid.c.put('/api/app/me/result-access/' + lab, YES), 403, 'adults_only'); bad(await S.p.c.put('/api/app/me/result-access/' + lab, { version: '2000-01-01', lang: 'ru' }), 400, 'consent_required'); bad(await S.p.c.put('/api/app/me/result-access/' + S.q.id, YES), 404);
  good(await S.p.c.put('/api/app/me/result-access/' + lab, YES)); good(await S.q.c.put('/api/app/me/result-access/' + lab, YES)); assert.equal((await info(S.owner, S.a)).why, null);
  assert.deepEqual(good(await S.p.c.get('/api/app/me/result-access')).map((x) => x.id), [lab]);
  good(await S.p.c.req('DELETE', '/api/app/me/result-access/' + lab)); assert.equal((await info(S.owner, S.a)).why, 'no_consent'); good(await S.p.c.put('/api/app/me/result-access/' + lab, YES));
  assert.equal((await info(S.owner, await visit(S.p, main, 'cancelled'))).why, 'early'); assert.equal((await info(S.owner, await visit(S.p, main, 'new'))).why, 'early');
});

test('ключ создаёт владелец, сотрудник его получает; файл открывают пациент и лаборатория, на сервере только шифр', async () => {
  await assert.rejects(sendFrom(S.anna, S.a), code('res_no_lab_key'));
  await as(S.owner, (K) => K.grant(S.owner.member, [S.anna.member]));
  const c = await as(S.anna, (K) => K.load(S.anna.member)); assert.ok(c.own); assert.ok(!(await as(S.boris, (K) => K.load(S.boris.member))).own, 'Борису ключ не выдали');
  assert.deepEqual(await as(S.owner, async (K) => K.waiting({ ...await K.load(S.owner.member), member: S.owner.member })), [S.boris.member]);
  const r = await sendFrom(S.anna, S.a); assert.equal(r.status, 200, JSON.stringify(r.json)); S.r = r.id;
  assert.deepEqual(await read(S.p, S.r), { name: 'анализ.pdf', text: 'Глюкоза 5,1' });
  for (const p of [S.owner, S.anna]) { const i = await info(p, S.a), row = i.results[0], f = await raw(p.c, 'GET', `${R}/${S.r}/file`), o = await as(p, async (K) => K.open(await K.load(p.member), S.p.id, row, f.buf)); assert.equal(await o.blob.text(), 'Глюкоза 5,1'); assert.equal(o.meta.name, 'анализ.pdf'); }
  const d = (await db.query('SELECT row_to_json(r)::text AS t, data FROM lab_results r')).rows[0]; assert.ok(!d.t.includes('анализ.pdf')); assert.ok(!d.data.includes(Buffer.from('Глюкоза 5,1')));
  assert.ok((await info(S.owner, S.a)).results[0].openedAt);
  assert.deepEqual((await mine(S.q)).items, []); bad(await raw(S.q.c, 'GET', `/api/app/me/results/${S.r}/file`), 404);
});

test('уведомление и письмо без названий анализов; история без них тоже', async () => {
  const n = (await db.query(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'result_ready'`, [S.p.id])).rows; assert.equal(n.length, 1); assert.equal(n[0].title, 'Результат готов'); assert.ok(!/Глюкоза|ТТГ|Labora/.test(JSON.stringify(n)));
  assert.ok(!/Глюкоза|ТТГ/.test(JSON.stringify((await db.query(`SELECT * FROM clinic_audit WHERE action LIKE 'result.%'`)).rows)));
});

test('подмена на сервере: файл, анализы, запись, версия, список ключей и чужой ключ не проходят', async () => {
  const forged = [(b) => { b.buf = b.buf.slice(); b.buf[3] ^= 1; }, (b) => { b.r.tests = [[T1[0], 'Холестерин'], T2]; }, (b) => { b.r.appt = webcrypto.randomUUID(); }, (b) => { b.r.v = 2; }, (b) => { b.r.at = '2026-01-01T00:00:00.000Z'; }, (b) => { b.r.prev = webcrypto.randomUUID(); }, (b) => { b.r.env = b.r.env.replace(/"iv":"./, '"iv":"' + (b.r.env.includes('"iv":"A') ? 'B' : 'A')); }, (b) => { b.st = { ...b.st, members: [...b.st.members, S.boris.member] }; }];
  for (const [n, t] of forged.entries()) await assert.rejects(read(S.p, S.r, t), code('res_forged'), 'подмена ' + n);
  // Свой ключ подписи и свой список, подписанный не ключом лаборатории.
  const g = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), pub = Buffer.from(await webcrypto.subtle.exportKey('raw', g.publicKey)).toString('base64'), sg = async (t) => Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, g.privateKey, new TextEncoder().encode(t))).toString('base64');
  const fake = { n: 1, keys: [{ n: 1, sig: pub, copy: 'x' }], members: [S.owner.member], signer: pub }; fake.proof = await sg(S.p.e.RES.keys(lab, fake));
  await assert.rejects(read(S.p, S.r, (b) => { b.st = fake; }), code('res_key_wait'));
  // Отзыв без верной подписи не принимается.
  const l = await mine(S.p), keys = await S.p.e.resultKeys(lab, l.labs[lab].st); await assert.rejects(S.p.e.checkResult({ ...l.items[0], stop: { reason: 'error', n: 1, at: l.items[0].at, sig: await sg('x') } }, keys), code('res_forged'));
  // Чужой результат под моим именем: подпись называет другого пациента.
  await assert.rejects(S.q.e.checkResult(l.items[0], keys), code('res_forged'));
});

test('сервер подсунул другой ключ пациента: отправка остановлена, пока человек не подтвердит', async () => {
  const old = (await db.query('SELECT enc_pub, sig_pub FROM e2ee_keys WHERE user_id = $1', [S.p.id])).rows[0], q = (await db.query('SELECT enc_pub, sig_pub FROM e2ee_keys WHERE user_id = $1', [S.q.id])).rows[0];
  const put = (k) => db.query('UPDATE e2ee_keys SET enc_pub = $2, sig_pub = $3 WHERE user_id = $1', [S.p.id, k.enc_pub, k.sig_pub]);
  await put(q); await assert.rejects(sendFrom(S.anna, S.a), code('res_patient_changed')); await put(old);
  // В переписке на этом компьютере у пациента запомнен другой ключ: сервер об этом не спрашиваем, сравниваем сами.
  const { pinned } = S.owner.hks; S.owner.hks.pinned = () => ({ encPub: q.enc_pub, sigPub: q.sig_pub }); await assert.rejects(sendFrom(S.owner, S.a), code('res_patient_changed')); S.owner.hks.pinned = pinned;
});

test('кабинет: дописанный сервером ключ, старый список и чужой ключ копий останавливают работу; страница под видом PDF не уйдёт', async () => {
  const row = (await db.query('SELECT n, st FROM lab_result_keys WHERE lab_id = $1', [lab])).rows[0], set = (st, n = st.n) => db.query('UPDATE lab_result_keys SET st = $2, n = $3 WHERE lab_id = $1', [lab, JSON.stringify(st), n]);
  const both = async (c) => { for (const p of [S.owner, S.anna]) await assert.rejects(as(p, (K) => K.load(p.member)), code(c)); };
  const extra = { ...row.st, keys: [...row.st.keys, { n: 2, sig: row.st.keys[0].sig, copy: row.st.keys[0].copy }] }; await set(extra); await both('res_list_forged');
  await assert.rejects(as(S.owner, (K) => K.grant(S.owner.member, [S.boris.member])), code('res_list_forged'), 'владелец чужой ключ не заверит');
  await set({ ...row.st, keys: [{ ...row.st.keys[0], copy: Buffer.alloc(32).toString('base64') }] }); await both('res_list_forged');
  await db.query('DELETE FROM lab_result_keys WHERE lab_id = $1', [lab]); await both('res_list_old'); await db.query('INSERT INTO lab_result_keys(lab_id, n, st) VALUES($1,$2,$3)', [lab, row.n, JSON.stringify(row.st)]);
  // Настоящий, но прежний список после того, как компьютер видел новый.
  await as(S.owner, (K) => K.grant(S.owner.member, [S.boris.member])); await as(S.anna, (K) => K.load(S.anna.member)); const now = (await db.query('SELECT n, st FROM lab_result_keys WHERE lab_id = $1', [lab])).rows[0]; assert.equal(now.n, 2);
  await set(row.st); await both('res_list_old'); await set(now.st); assert.ok((await as(S.anna, (K) => K.load(S.anna.member))).own);
  // Коллега с ключом чата упаковал свою связку: ключа копий с таким отпечатком в списке нет.
  const w = (await db.query('SELECT w.*, k.member_id FROM lab_result_wraps w JOIN clinic_chat_devices k ON k.id = w.key_id WHERE k.member_id = $1 AND w.n = 2', [S.anna.member])).rows[0];
  cur = S.boris; const crew = await S.boris.K.Crew.load((await as(S.boris, (K) => K.load(S.boris.member))).chat), evil = new TextEncoder().encode(JSON.stringify({ n: 2, d: 'x', k: [null, Buffer.alloc(32, 7).toString('base64')], m: now.st.members })), f = await S.boris.K.Crew.wrapFor('results:' + lab, 2, evil, crew.keys.get(w.key_id));
  await db.query('DELETE FROM lab_result_wraps WHERE key_id = $1', [w.key_id]); await db.query('INSERT INTO lab_result_wraps VALUES($1,2,$2,$3,$4,$5)', [lab, w.key_id, S.boris.K.Crew.id(), f.wrap, f.sig]);
  const c = await as(S.anna, (K) => K.load(S.anna.member)); assert.equal(c.own, null); assert.equal(c.keys.size, 0);
  await db.query('DELETE FROM lab_result_wraps WHERE key_id = $1', [w.key_id]); await as(S.owner, (K) => K.share(S.owner.member)); assert.equal((await as(S.anna, (K) => K.load(S.anna.member))).keys.size, 2);
  await assert.rejects(sendFrom(S.anna, S.a, Object.assign(new Blob(['<script>'], { type: 'text/html' }), { name: 'a.pdf' })), code('res_bad_file')); assert.equal(S.p.e.RES.mime('text/html'), 'application/octet-stream');
});

test('исправление, отзыв и лишнее: прежний файл помечен, отозванный стёрт с подписанной отметкой', async () => {
  const fix = await sendFrom(S.owner, S.a, file('Глюкоза 5,4'), { prev: S.r }); assert.equal(fix.status, 200, JSON.stringify(fix.json));
  { const l = await mine(S.p), st = await S.p.e.resultStates(l.items, l.labs); assert.equal(st.get(S.r), 'next'); assert.equal(st.get(fix.id), 'ok'); l.items.find((x) => x.id === fix.id).prev = null; assert.equal((await S.p.e.resultStates(l.items, l.labs)).get(S.r), 'ok', 'со слов сервера «Заменён» не ставится'); } assert.equal((await read(S.p, fix.id)).text, 'Глюкоза 5,4'); bad(await sendFrom(S.owner, S.a, file(), { prev: S.r }), 409, 'changed');
  bad(await sendFrom(S.anna, S.a, file(), { tests: [[T1[0], 'Другое']] }), 409, 'changed'); bad(await raw(S.anna.c, 'POST', R, Buffer.from('мусор')), 400, 'bad_media');
  const s = await as(S.anna, async (K) => K.stop(await K.load(S.anna.member), fix.id, 'error')); good(await S.anna.c.post(`${R}/${fix.id}/stop`, s));
  const l = await mine(S.p), x = l.items.find((i) => i.id === fix.id); assert.deepEqual({ ...await S.p.e.checkResult(x, await S.p.e.resultKeys(lab, l.labs[lab].st)) }, { stop: true }); assert.equal(x.env, null);
  assert.equal((await db.query('SELECT data FROM lab_results WHERE id = $1', [fix.id])).rows[0].data, null); bad(await raw(S.p.c, 'GET', `/api/app/me/results/${fix.id}/file`), 410);
});

test('пациент создал новый ключ: прежний файл не открывается, лаборатория отправляет его ещё раз', async () => {
  good(await S.p.c.post('/api/app/me/confirm', {})); S.p.d = disk('@P'); S.p.e = await hks(S.p.c, S.p.d, '/api', 'restore'); await S.p.e.resetKey();
  await assert.rejects(read(S.p, S.r), code('res_no_key'));
  const i = await info(S.anna, S.a), row = i.results.find((x) => x.id === S.r);
  await assert.rejects(as(S.anna, async (K) => K.again(await K.load(S.anna.member), i.patient, row)), code('res_patient_changed'));
  const b = await as(S.anna, async (K) => K.again(await K.load(S.anna.member), i.patient, row, i.patient.key)); good(await S.anna.c.post(`${R}/${S.r}/again`, b)); bad(await S.anna.c.post(`${R}/${S.r}/again`, b), 409, 'changed'); assert.equal(await as(S.anna, (K) => K.code(i.patient.key)), await S.p.e.resultCode(), 'код для сверки одинаковый');
  assert.equal((await read(S.p, S.r)).text, 'Глюкоза 5,1');
});

test('право забрали: доступ закрыт сразу, компьютер владельца меняет ключ, старые файлы открываются у остальных и у пациента', async () => {
  const had = good(await S.anna.c.get(A + '/me')).member.permissions; await rights(S.anna.member, had.filter((p) => p !== 'results')); bad(await S.anna.c.get(R + '/keys'), 403, 'missing_permission');
  await as(S.owner, (K) => K.tend(S.owner.member)); const c = await as(S.owner, (K) => K.load(S.owner.member)); assert.equal(c.own.n, 3); assert.deepEqual(c.own.m, [S.owner.member, S.boris.member].sort());
  assert.equal((await read(S.p, S.r)).text, 'Глюкоза 5,1', 'подписано прежним ключом');
  const f = await raw(S.owner.c, 'GET', `${R}/${S.r}/file`), row = (await info(S.owner, S.a)).results.find((x) => x.id === S.r); assert.equal(await (await as(S.owner, async (K) => K.open(c, S.p.id, row, f.buf))).blob.text(), 'Глюкоза 5,1');
  await as(S.owner, (K) => K.tend(S.owner.member)); assert.equal((await as(S.owner, (K) => K.load(S.owner.member))).own.n, 3, 'без причины ключ не меняется');
  // Борису выдали ключ позже: старые копии открывает и он, но только в своём филиале.
  assert.equal((await as(S.boris, (K) => K.load(S.boris.member))).keys.size, 3); bad(await S.boris.c.get(`${R}/${S.r}/file`), 404);
  const own = await visit(S.q, north), r = await sendFrom(S.boris, own); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal((await read(S.q, r.id)).text, 'Глюкоза 5,1');
});

test('сменился ключ HKS лаборатории: владелец подписывает список заново, пациент открывает сам', async () => {
  await rights(S.anna.member, [...new Set([...good(await S.anna.c.get(A + '/me')).member.permissions, 'results'])]); await as(S.owner, (K) => K.grant(S.owner.member, [S.anna.member])); await as(S.anna, (K) => K.load(S.anna.member));
  const oldSign = await signerIn(S.owner.d);
  const was = S.owner.hks.server().sigPub, n = (await as(S.owner, (K) => K.load(S.owner.member))).own.n;
  good(await S.owner.c.post(`${A}/members/${S.boris.member}/dismiss`)); await db.query('UPDATE e2ee_keys SET rotate_at = now() WHERE user_id = $1', [lab]); cur = S.owner; assert.equal(await S.owner.hks.rotateIfDue(), 'done');
  assert.notEqual(S.owner.hks.server().sigPub, was); S.p.e = await hks(S.p.c, S.p.d); await assert.rejects(read(S.p, S.r), code('res_key_wait'), 'пока владелец не подписал список');
  assert.ok((await as(S.anna, (K) => K.load(S.anna.member))).own, 'сотрудник работает, пока владелец не подписал список новым ключом');
  // Прежний ключ HKS знал уволенный: строку, которую он дописал, владелец не заверяет.
  const row = (await db.query('SELECT n, st FROM lab_result_keys WHERE lab_id = $1', [lab])).rows[0], put = (st) => db.query('UPDATE lab_result_keys SET st = $2, n = $3 WHERE lab_id = $1', [lab, JSON.stringify(st), st.n]);
  const fake = { ...row.st, n: row.n + 1, keys: [...row.st.keys, { ...row.st.keys[0], n: row.n + 1 }] }; fake.proof = await oldSign(S.owner.hks.RES.keys(lab, fake)); await put(fake);
  assert.equal(await S.owner.hks.myResultKeys(fake), 'old'); await assert.rejects(as(S.owner, (K) => K.tend(S.owner.member)), code('res_list_forged')); await put(row.st);
  await as(S.owner, (K) => K.tend(S.owner.member)); const c = await as(S.owner, (K) => K.load(S.owner.member)); assert.equal(c.own.n, n + 1); assert.deepEqual(c.own.m, [S.owner.member, S.anna.member].sort()); assert.equal(c.st.signer, S.owner.hks.server().sigPub);
  assert.equal((await read(S.p, S.r)).text, 'Глюкоза 5,1');
});

test('ключ HKS потерян: владелец начинает список заново, сотрудник сверяет код, пациент подтверждает новый ключ лаборатории', async () => {
  const before = (await as(S.owner, (K) => K.load(S.owner.member))).st;
  // Пропала вся память переписки, а ключи чата сотрудников и запомненный список остались.
  const fresh = disk('@labora'); S.owner.hks = await hks(S.owner.c, fresh, '/clinic/api', 'restore'); await S.owner.hks.resetKey();
  for (const f of [(K) => K.load(S.owner.member), (K) => K.grant(S.owner.member), (K) => K.tend(S.owner.member)]) await assert.rejects(as(S.owner, f), code('res_list_forged'));
  await as(S.owner, (K) => K.grant(S.owner.member, [S.anna.member], true)); const c = await as(S.owner, (K) => K.load(S.owner.member));
  assert.equal(c.own.n, before.n + 1); assert.deepEqual(c.st.keys.map((k) => k.n), [before.n + 1]); assert.equal(c.st.signer, S.owner.hks.server().sigPub);
  const e = await as(S.anna, (K) => K.load(S.anna.member)).then(() => null, (x) => x); assert.equal(e.code, 'res_list_signer'); assert.equal(e.data.signer, c.st.signer);
  assert.equal(await as(S.anna, (K) => K.listCode(e.data.signer)), await as(S.owner, (K) => K.listCode(S.owner.hks.server().sigPub)));
  await as(S.anna, (K) => K.relist(S.anna.member)); await assert.rejects(as(S.anna, (K) => K.load(S.anna.member)), code('res_list_signer'), 'без кода чужая подпись не проходит');
  await as(S.anna, (K) => K.relist(S.anna.member, before.signer)); await assert.rejects(as(S.anna, (K) => K.load(S.anna.member)), code('res_list_signer'));
  await as(S.anna, (K) => K.relist(S.anna.member, e.data.signer)); assert.equal((await as(S.anna, (K) => K.load(S.anna.member))).own.n, c.own.n);
  S.p.e = await hks(S.p.c, S.p.d); await assert.rejects(read(S.p, S.r), code('res_key_changed')); await S.p.e.trustPeer(lab, (await S.p.e.peerKey(lab)).key);
  assert.equal((await read(S.p, S.r)).text, 'Глюкоза 5,1', 'старый файл подписан ключом из прежнего списка');
  // Телефон, который прежнего списка не видел, подпись старого файла проверить не может и говорит об этом отдельно.
  const l = await mine(S.p), r = l.items.find((x) => x.id === S.r); await assert.rejects(S.p.e.checkResult(r, new Map([[c.own.n, c.st.keys[0].sig]])), code('res_key_gone'));
});

test('сроки и удаление: через 12 месяцев копия лаборатории закрыта, у пациента файл остаётся; удалил и он, файла нет', async () => {
  await db.query(`UPDATE lab_results SET created_at = now() - interval '13 months' WHERE id = $1`, [S.r]); await purgeResults(db);
  bad(await S.owner.c.get(`${R}/${S.r}/file`), 410, 'res_closed'); assert.equal((await read(S.p, S.r)).text, 'Глюкоза 5,1');
  good(await S.p.c.req('DELETE', '/api/app/me/results/' + S.r)); assert.equal((await db.query('SELECT 1 FROM lab_results WHERE id = $1', [S.r])).rowCount, 0);
  const id = (await mine(S.q)).items[0].id; good(await S.q.c.req('DELETE', '/api/app/me/results/' + id)); assert.equal((await mine(S.q)).items.length, 0); assert.equal((await db.query('SELECT 1 FROM lab_results WHERE id = $1', [id])).rowCount, 1, 'лаборатория ещё может открыть свою копию');
});

test('выключили: новое не отправить, отзыв и чтение работают. Лабораторию стёрли: пациент по прежнему открывает файл', async () => {
  const r = await sendFrom(S.owner, S.a, file(), {}, true); assert.equal(r.status, 200); await flag(false); bad(await sendFrom(S.owner, S.a), 409, 'results_off'); assert.equal((await read(S.p, r.id)).text, 'Глюкоза 5,1');
  // До удаления лаборатория ещё раз сменила ключ HKS, а пациент этого не видел: проверит смену по сохранённым подписям.
  await db.query('UPDATE e2ee_keys SET rotate_at = now() WHERE user_id = $1', [lab]); cur = S.owner; assert.equal(await S.owner.hks.rotateIfDue(), 'done'); await flag(true); await as(S.owner, (K) => K.tend(S.owner.member));
  await tx(db, (q) => purgeUser(q, lab, app, null)); assert.equal((await mine(S.p)).labs[lab].gone, true); assert.equal((await read(S.p, r.id)).text, 'Глюкоза 5,1');
  assert.equal((await db.query('SELECT lk FROM lab_results WHERE id = $1', [r.id])).rows[0].lk, null);
  // Пациент, который раньше эту лабораторию не встречал, запоминает первый ключ: другой потом не примет.
  const l = (await mine(S.p)).labs[lab]; await S.q.e.resultKeys(webcrypto.randomUUID(), l.st, true, l.chain).then(() => assert.fail(), code('res_forged')); await S.kid.c.get('/api/app/me'); const k = await hks(S.kid.c, S.kid.d); await k.resultKeys(lab, l.st, true, []); await assert.rejects(k.resultKeys(lab, { ...l.st, signer: l.st.keys[0].sig }, true, []), code('res_key_wait'));
});
