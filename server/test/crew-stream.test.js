// Чат сотрудников: кто что видит и может, и само шифрование (clinic/crew-keys.mjs) на нескольких «компьютерах» сразу.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, ORIGIN } from './helpers.js';

let app, db, hk, cur;
const X = {}, A = '/clinic/api/app/clinic', C = A + '/chat';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) })); return c;
}
async function make(kind, name) {
  const id = good(await hk.post('/api/panel/clinics', { ...(kind ? { kind } : {}), legalName: name, name, city: 'Ереван', email: name.toLowerCase() + '@org.am', timezone: 'Asia/Yerevan', currency: 'AMD', licenseNo: 'L1', licenseUntil: '2030-01-01', owner: { name: 'Глава ' + name, phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + id)).members[0].id, c = await enter(good(await hk.post(`/api/panel/clinics/${id}/members/${mid}/key`, { identity: 'document' })).code, 'Главный');
  good(await hk.post(`/api/panel/clinics/${id}/status`, { status: 'active', reason: 'документы проверены' }));
  return { id, c, mid, main: good(await c.get(A + '/branches'))[0].id };
}
const keyFor = async (o, id) => good(await o.c.post(`${A}/members/${id}/key`)).code;
async function hire(o, name, body) { const id = good(await o.c.post(A + '/members', { name, ...body })).id; return pc(id, await enter(await keyFor(o, id), name)); }

// ---- «Компьютер»: свой вход, своё хранилище, своя копия модуля шифрования. Работает тот, что в cur. ----
let copies = 0;
async function pc(member, c) {
  const p = { member, c, kv: new Map() }; cur = p;
  p.K = (await import('../../clinic/crew-keys.mjs?pc=' + ++copies)).Crew;
  await p.K.start(member); return p;
}
const as = (p, fn) => { cur = p; return fn(p.K); };
const list = async (p) => good(await p.c.get(C)), common = async (p) => (await list(p)).all, pair = async (p, q) => good(await p.c.post(C + '/with', { member: q.member })).id;
const say = (p, chat, text) => as(p, (K) => K.send(chat, { text }));
/** Что человек видит: тексты или причина, почему закрыто. */
const see = (p, chat) => as(p, async (K) => { const d = good(await p.c.get(`${C}/${chat}/messages`)), k = await K.load(chat, d.rev); return Promise.all(d.messages.map(async (m) => { await K.open(chat, k, m); return m.deleted ? 'удалено:' + m.deleted : m.locked || m.p.text; })); });
const share = (p) => as(p, (K) => K.share());

before(async () => {
  Object.assign(globalThis, { window: globalThis, localStorage: { getItem: () => null, setItem() {} }, document: { addEventListener() {}, documentElement: {}, querySelector: () => null, querySelectorAll: () => [] }, addEventListener() {} });
  globalThis.indexedDB = { open() { const box = cur.kv, r = {}, req = (v) => ({ result: v });
    r.result = { createObjectStore() {}, close() {}, transaction() { const t = { objectStore: () => ({ get: (k) => req(box.get(k)), put: (v, k) => { box.set(k, v); return req(); } }) }; setImmediate(() => t.oncomplete()); return t; } };
    setImmediate(() => r.onsuccess()); return r; } };
  globalThis.fetch = async (url, o = {}) => {
    const { jar } = cur.c, r = await app.inject({ method: o.method || 'GET', url: String(url).replace(/^\/api/, '/clinic/api'), payload: o.body instanceof Blob ? Buffer.from(await o.body.arrayBuffer()) : o.body, headers: { ...o.headers, origin: ORIGIN, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
    return { ok: r.statusCode < 400, status: r.statusCode, json: async () => r.json(), arrayBuffer: async () => new Uint8Array(r.rawPayload).buffer };
  };
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  X.clinic = await make(null, 'Alfa'); X.lab = await make('lab', 'Labora');
  X.owner = await pc(X.clinic.mid, X.clinic.c); X.other = await pc(X.lab.mid, X.lab.c);
  X.anna = await hire(X.clinic, 'Анна', { post: 'admin', branchIds: [X.clinic.main] });
  X.boris = await hire(X.clinic, 'Борис', { post: 'reception', branchIds: [X.clinic.main] });
});
after(async () => { await app.close(); await db.end(); });

test('общий чат: поллинг 101 законного синтетического сообщения не пропускает самое первое', async () => {
  const { owner, anna, boris } = X, all = await common(owner);
  const initial = await say(owner, all, 'Синтетическое начало');
  good(await anna.c.post(`${C}/${all}/read`,{seq:initial.seq}));
  const ids=[];
  for(let i=0;i<101;i++) ids.push((await say(i%2 ? boris : owner, all, 'Синтетическое '+i)).id);
  const a=good(await anna.c.get(`${C}/${all}/messages?after=${initial.seq}`));
  const initialSync=good(await anna.c.get(`${C}/${all}/messages?sync=true`));
  console.log(JSON.stringify({expectedFirst:ids[0],actualFirst:a.messages[0]?.id,firstPage:a.messages.length,initialFirst:initialSync.messages[0]?.id}));
  assert.deepEqual(a.messages.map(x=>x.id),ids.slice(0,100));
  assert.deepEqual(initialSync.messages.map(x=>x.id),ids.slice(0,100));
  good(await anna.c.post(`${C}/${all}/read`,{seq:a.messages.at(-1).seq}));
  const b=good(await anna.c.get(`${C}/${all}/messages?after=${a.messages.at(-1).seq}`));
  assert.deepEqual(b.messages.map(x=>x.id),ids.slice(100));
});
