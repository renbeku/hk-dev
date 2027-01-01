import { buildApp } from '../src/app.js';
import { objectStorageConfig,makeObjectStorage,makeS3ObjectClient,digest } from '../src/object-storage.js';
// Чат сотрудников: кто что видит и может, и само шифрование (clinic/crew-keys.mjs) на нескольких «компьютерах» сразу.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, ORIGIN } from './helpers.js';

let app, db, hk, cur;
const s3Objects=new Map();
const storageConfig=objectStorageConfig({HK_OBJECT_MESSENGER_MODE:'prefer',HK_OBJECT_MESSENGER_ENDPOINT:'https://mock.example.test',HK_OBJECT_MESSENGER_REGION:'test-1',HK_OBJECT_MESSENGER_BUCKET:'hk-crew-test',HK_OBJECT_MESSENGER_ACCESS_KEY:'synthetic',HK_OBJECT_MESSENGER_SECRET_KEY:'dummy'});
const storage=makeObjectStorage(storageConfig,{clientFactory:p=>makeS3ObjectClient(p,{fetchImpl:async(url,opts)=>{
 const key=new URL(url).pathname;
 if(opts.method==='PUT'){if(s3Objects.has(key))return new Response(null,{status:412});s3Objects.set(key,Buffer.from(opts.body));return new Response(null,{status:200});}
 if(!s3Objects.has(key))return new Response(null,{status:404});
 const b=s3Objects.get(key);
 if(opts.headers.range){const m=/^bytes=(\d+)-(\d+)$/.exec(opts.headers.range),a=Number(m[1]),z=Number(m[2]);return new Response(b.subarray(a,z+1),{status:206,headers:{'content-range':`bytes ${a}-${z}/${b.length}`}});}
 return new Response(b,{status:200});
}})});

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
  const initial=await setup();app=initial.app;db=initial.db;await app.close();app=await buildApp({...initial.cfg,messengerS3Only:true},db,{logger:false,objectStorage:storage});
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  X.clinic = await make(null, 'Alfa'); X.lab = await make('lab', 'Labora');
  X.owner = await pc(X.clinic.mid, X.clinic.c); X.other = await pc(X.lab.mid, X.lab.c);
  X.anna = await hire(X.clinic, 'Анна', { post: 'admin', branchIds: [X.clinic.main] });
  X.boris = await hire(X.clinic, 'Борис', { post: 'reception', branchIds: [X.clinic.main] });
});
after(async () => { await app.close(); await db.end(); });

test('общий чат: пишут и читают все с входом, без переключателя звонков; в базе только шифр; чужое учреждение ничего не видит', async () => {
  const { owner, anna, boris, other } = X, all = await common(anna);
  assert.equal(await common(owner), all); assert.notEqual(await common(other), all);
  await say(anna, all, 'Доброе утро'); await say(boris, all, 'Привет');
  for (const p of [owner, anna, boris]) assert.deepEqual(await see(p, all), ['Доброе утро', 'Привет']);
  const raw = JSON.stringify((await db.query('SELECT * FROM clinic_chat_messages')).rows) + JSON.stringify((await db.query('SELECT * FROM clinic_chat_wraps')).rows); assert.doesNotMatch(raw, /Доброе|Привет/);
  for (const u of ['keys', 'messages']) bad(await other.c.get(`${C}/${all}/${u}`), 404); bad(await other.c.post(C + '/with', { member: anna.member }), 404);
  assert.equal(good(await owner.c.get(C + '/unread')).unread, 2); assert.equal(good(await boris.c.get(C + '/unread')).unread, 1);
  const { chats } = await list(owner), seq = chats.find((c) => c.id === all).last.seq; good(await owner.c.post(`${C}/${all}/read`, { seq })); assert.equal(good(await owner.c.get(C + '/unread')).unread, 0);
});

test('личный чат видят только двое: владельцу и третьему сотруднику его как будто нет', async () => {
  const { owner, anna, boris } = X, id = await pair(anna, boris); assert.equal(await pair(boris, anna), id, 'чат на двоих один');
  await say(anna, id, 'Только тебе'); assert.deepEqual(await see(boris, id), ['Только тебе']);
  const [m] = good(await boris.c.get(`${C}/${id}/messages`)).messages;
  for (const u of ['keys', 'messages']) bad(await owner.c.get(`${C}/${id}/${u}`), 404); bad(await owner.c.post(`${C}/${id}/read`, { seq: 1 }), 404); bad(await owner.c.post(`${C}/${id}/messages/${m.id}/delete`), 404);
  assert.ok(!(await list(owner)).chats.some((c) => c.id === id)); assert.ok(!good(await owner.c.get(C + '/unread')).last.some((x) => x.chat === id));
  assert.doesNotMatch(JSON.stringify(good(await owner.c.get(A + '/audit'))), new RegExp(id));
});

test('новый сотрудник читает общий чат со дня прихода, уволенный не читает ничего, и ключ после него другой', async () => {
  const { owner, anna, boris, clinic } = X, all = await common(anna), n0 = good(await anna.c.get(`${C}/${all}/keys`)).n;
  const vera = X.vera = await hire(clinic, 'Вера', { post: 'reception', branchIds: [clinic.main] });
  assert.deepEqual(await see(vera, all), [], 'прежнего новый не видит');
  await say(vera, all, 'Я новенькая'); assert.deepEqual(await see(anna, all), ['Доброе утро', 'Привет', 'Я новенькая']); assert.equal(good(await anna.c.get(`${C}/${all}/keys`)).n, n0 + 1);
  const priv = await pair(vera, boris); await say(vera, priv, 'Личное');
  good(await owner.c.post(`${A}/members/${vera.member}/dismiss`, { reason: 'ушла' }));
  bad(await vera.c.get(C), 401);
  await say(anna, all, 'Без Веры'); const k = good(await anna.c.get(`${C}/${all}/keys`)); assert.equal(k.n, n0 + 2); assert.ok(!k.members.includes(vera.member));
  assert.equal((await db.query('SELECT 1 FROM clinic_chat_wraps w JOIN clinic_chat_devices d ON d.id = w.key_id WHERE w.chat_id = $1 AND w.n = $2 AND d.member_id = $3', [all, k.n, vera.member])).rowCount, 0, 'новый ключ уволенному не передан');
  assert.deepEqual(await see(boris, priv), ['Личное'], 'переписка у второго остаётся'); assert.equal((await list(boris)).people.find((p) => p.id === vera.member).open, false);
  await assert.rejects(say(boris, priv, 'Ау'), { code: 'chat_closed' });
});

test('новый компьютер коллеги получает ключи и слово только после подтверждения; в личном чате слова третьего мало', async () => {
  const { owner, anna, boris, clinic } = X, all = await common(anna), priv = await pair(anna, boris);
  const anna2 = await pc(anna.member, await enter(await keyFor(clinic, anna.member), 'Ноутбук'));
  for (const p of [owner, boris]) await share(p);
  assert.deepEqual(await see(anna2, priv), ['moved'], 'без подтверждения ключи не ушли'); await say(anna2, all, 'С ноутбука');
  assert.equal((await see(boris, all)).at(-1), 'fresh');
  const fresh = (p, chat) => as(p, async (K) => (await K.load(chat)).fresh);
  const [k] = await fresh(owner, all); assert.equal(await as(owner, (K) => K.code(k)), await as(anna2, (K) => K.code()), 'код на обоих экранах один');
  await as(owner, (K) => K.trust(k));
  assert.equal((await see(boris, all)).at(-1), 'С ноутбука', 'общий чат: слова коллеги достаточно');
  await share(boris); assert.deepEqual(await see(anna2, priv), ['moved'], 'личный чат владелец открыть не может');
  await as(boris, async (K) => K.trust((await K.load(priv)).fresh[0])); assert.deepEqual(await see(anna2, priv), ['Только тебе']);
  X.anna2 = anna2; assert.ok(good(await owner.c.get(A + '/audit')).some((e) => e.action === 'chat.trust' && e.target === 'Анна'));
});

test('подмена на сервере: чужая подпись, другой автор и подставленный ключ не проходят', async () => {
  const { anna, boris } = X, id = await pair(anna, boris); await say(anna, id, 'Настоящее');
  const last = (await db.query('SELECT * FROM clinic_chat_messages WHERE chat_id = $1 ORDER BY seq DESC LIMIT 1', [id])).rows[0], put = (col, v) => db.query(`UPDATE clinic_chat_messages SET ${col} = $2 WHERE id = $1`, [last.id, v]);
  for (const [col, v] of [['member_id', boris.member], ['sig', last.sig.slice(0, -6) + 'AAAA=='], ['enc', 'AAAA' + last.enc.slice(4)]]) { await put(col, v); assert.equal((await see(boris, id)).at(-1), 'forged', col); await put(col, last[col]); }
  assert.equal((await see(boris, id)).at(-1), 'Настоящее');
  // Сервер подложил ещё одно «рабочее место» Анны: Борис ему ключ не передаёт.
  const S = crypto.subtle, raw = async (k) => Buffer.from(await S.exportKey('raw', k.publicKey)).toString('base64');
  const e = await S.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), g = await S.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']), enc = await raw(e);
  const self = Buffer.from(await S.sign({ name: 'ECDSA', hash: 'SHA-256' }, g.privateKey, new TextEncoder().encode(`hks-crew|key|${anna.member}|${enc}`))).toString('base64');
  const place = (await db.query('SELECT device_id FROM clinic_chat_devices WHERE member_id = $1', [boris.member])).rows[0].device_id;
  const ghost = (await db.query('INSERT INTO clinic_chat_devices(member_id, device_id, enc_pub, sig_pub, self_sig, unlock) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [anna.member, place, enc, await raw(g), self, 'x'])).rows[0].id;
  await share(boris); await say(boris, id, 'Дальше');
  assert.ok((await as(boris, (K) => K.load(id))).fresh.some((k) => k.id === ghost), 'Борис видит, что место новое'); assert.equal((await db.query('SELECT 1 FROM clinic_chat_wraps WHERE key_id = $1', [ghost])).rowCount, 0);
  await db.query('DELETE FROM clinic_chat_devices WHERE id = $1', [ghost]);
});

test('удалить: своё везде, владелец в общем чате любое; файл видят только участники, шифр и файл стираются', async () => {
  const { owner, anna, boris } = X, all = await common(anna), id = await pair(anna, boris);
  await as(anna, async (K) => { const f = await K.sealFile(new File(['анализ'], 'a.txt', { type: 'text/plain' })), cipher=Buffer.from(await f.blob.arrayBuffer()),up = good(await anna.c.upload(`${C}/${id}/files`,cipher)); X.cipher=cipher; await K.send(id, { file: f.info }, up.id); X.file = up.id; });
  const m = good(await boris.c.get(`${C}/${id}/messages`)).messages.at(-1); assert.equal(m.file, X.file);
  const obj=(await db.query('SELECT o.id,o.class,o.sha256,f.data FROM clinic_chat_files f JOIN storage_objects o ON o.id=f.storage_object_id WHERE f.id=$1',[X.file])).rows[0];
  assert.equal(obj.class,'messenger');assert.equal(obj.data,null);assert.equal(obj.sha256,digest(X.cipher));assert.deepEqual(s3Objects.get('/hk-crew-test/objects/'+obj.id),X.cipher);
  assert.ok(!X.cipher.includes(Buffer.from('анализ')),'ciphertext remains the original encrypted data');
  assert.deepEqual((await boris.c.get(`${C}/file/${m.file}`)).raw,X.cipher);

  assert.equal((await boris.c.get(`${C}/file/${m.file}`)).status, 200); bad(await owner.c.get(`${C}/file/${m.file}`), 404); bad(await boris.c.post(`${C}/${id}/messages/${m.id}/delete`), 403);
  good(await anna.c.post(`${C}/${id}/messages/${m.id}/delete`)); bad(await boris.c.get(`${C}/file/${m.file}`), 404); assert.equal((await db.query('SELECT 1 FROM clinic_chat_files WHERE id = $1', [m.file])).rowCount, 0);
  const w = await say(boris, all, 'Лишнее'); bad(await anna.c.post(`${C}/${all}/messages/${w.id}/delete`), 403); good(await owner.c.post(`${C}/${all}/messages/${w.id}/delete`));
  assert.equal((await see(anna, all)).at(-1), 'удалено:owner'); const row = (await db.query('SELECT enc, sig FROM clinic_chat_messages WHERE id = $1', [w.id])).rows[0]; assert.deepEqual(row, { enc: null, sig: null });
  const gone = good(await anna.c.get(`${C}/${all}/messages?after=${w.seq}`)); assert.equal(gone.messages.length, 0); assert.ok(gone.gone.some((x) => x.id === w.id), 'в открытом чате сообщение тоже исчезнет');
});

test('закрытое рабочее место ключа больше не получает; старым ключом писать нельзя; пациент и общий вход чата не видят', async () => {
  const { owner, anna, anna2, boris } = X, all = await common(anna), n = good(await anna.c.get(`${C}/${all}/keys`)).n;
  const dev = good(await owner.c.get(A + '/devices')).find((d) => d.name === 'Ноутбук'); good(await owner.c.post(`${A}/devices/${dev.id}/block`, {}));
  bad(await anna2.c.get(C), 401);
  bad(await anna.c.post(`${C}/${all}/messages`, { id: crypto.randomUUID(), n, enc: 'A'.repeat(60), sig: 'A'.repeat(86) + '==' }), 409, 'chat_key_old');
  await say(anna, all, 'После'); const k = good(await anna.c.get(`${C}/${all}/keys`)); assert.ok(k.n > n); assert.equal((await see(boris, all)).at(-1), 'После');
  const pat = new Client(app); good(await pat.post('/api/app/auth/sms/verify', { phone: '+37499200001', code: '123456' })); bad(await pat.get('/api/app/clinic/chat'), 403);
});
