// Настоящий сервер HealKap с выдуманными данными: на нём проверяется приложение для Android.
// node server.mjs [порт]. Нужна база hk_test, как для серверных тестов (docs/DEV_HANDBOOK.md, раздел 8). База каждый раз создаётся заново.
// Кроме /api отдаёт само веб приложение и служебные адреса /test/*: письма, готовые входы и «телефон врача» с настоящим e2ee.js.
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { randomBytes, webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.argv[2] || 8787);
process.env.HK_INSECURE_COOKIES = '1';
process.env.HK_REMIND_JOB = '0';

// Почта: письма остаются в памяти.
const mails = [];
const smtp = net.createServer((s) => {
  let data = false, buf = '', msg = '';
  s.on('error', () => {}); s.write('220 test\r\n');
  s.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) { if (line === '.') { data = false; mails.push(msg); msg = ''; s.write('250 ok\r\n'); } else msg += line + '\n'; continue; }
      if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH/i.test(line)) s.write('235 ok\r\n');
      else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
      else s.write('250 ok\r\n');
    }
  });
});
await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
process.env.HK_SMTP_URL = `smtp://u:p@127.0.0.1:${smtp.address().port}`;

const { setup, Client } = await import('../../server/test/helpers.js');
const { hashPassword } = await import('../../server/src/routes/public.js');
const { sha256, newToken, hmac, sealServer } = await import('../../server/src/crypto.js');
const { captchaHash } = await import('../../server/src/captcha.js');
const { ENV } = await import('../../server/test/helpers.js');
const { genVapidKeys } = await import('../../server/src/push.js');
const vapid = genVapidKeys(); process.env.HK_VAPID_PUBLIC_KEY = vapid.publicKey; process.env.HK_VAPID_PRIVATE_KEY = vapid.privateKey;
const { app, db } = await setup();

// ---- Люди ----
const pw = await hashPassword('Secret12');
const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [['09:00', '18:00']]]));
const person = async (login, name, role, x = {}) => {
  const email = `${login}@example.com`;
  const id = (await db.query(`INSERT INTO users(role, status, display_name, login, pw_hash, city, birth, sex, email_hash, email_mask, email_owner_enc) VALUES($1,'active',$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [role, name, login, pw, 'Ереван', '1990-06-05', role === 'patient' ? 'Женский' : null, hmac(ENV.HK_HMAC_KEY, 'email:' + email), 'a***a@example.com', sealServer(email, ENV.HK_HMAC_KEY, 'users.email')])).rows[0].id;
  if (role !== 'patient') await db.query(`INSERT INTO profiles(user_id, kind, published, nick, specialty, experience_years, address, hours, bio, services, verified, languages) VALUES($1,$2,true,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, role, login, x.spec || '', x.exp ?? null, x.address || '', x.hours || '', x.bio || '', JSON.stringify(x.services || []), !!x.verified, x.langs || []]);
  return id;
};
const as = async (id) => { const c = new Client(app), t = newToken(); await db.query(`INSERT INTO sessions(user_id, kind, token_hash, expires_at) VALUES($1,'app',$2, now() + interval '1 day')`, [id, sha256(t)]); c.jar.hk_app = t; return c; };
const ID = {};
ID.anna = await person('anna', 'Petrosyan Anna', 'patient');
ID.lilit = await person('lilit', 'Sargsyan Lilit', 'patient');
ID.aram = await person('aram', 'Grigoryan Aram', 'doctor', { spec: 'Кардиолог', exp: 14, address: 'Ереван, улица Абовяна, 12', verified: true, bio: 'Кардиолог. Веду пациентов с гипертонией и нарушениями ритма.', langs: ['Русский', 'Армянский'],
  services: [{ title: 'Приём', items: [{ name: 'Консультация кардиолога', note: '30 минут', price: 15000 }, { name: 'ЭКГ с расшифровкой', note: '', price: 8000 }] }] });
ID.mariam = await person('mariam', 'Hakobyan Mariam', 'doctor', { spec: 'Стоматолог', exp: 8, address: 'Ереван, проспект Маштоца, 40', bio: 'Лечение и профилактика.', verified: true });
ID.david = await person('david', 'Avetisyan David', 'doctor', { spec: 'Терапевт', exp: 21, address: 'Ереван, улица Комитаса, 5' });
ID.clinic = await person('nova', 'Нова Клиника', 'clinic', { address: 'Ереван, улица Абовяна, 12', hours: 'С Пн по Сб, с 9:00 до 19:00', verified: true, bio: 'Многопрофильный медцентр.' });
for (const d of ['aram', 'mariam']) {
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [ID.clinic, ID[d]]);
  await db.query('INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2)', [ID[d], JSON.stringify({ slot: 30, week, breaks: [['13:00', '14:00']], horizon: 30, notice: 2, maxPerDay: 0 })]);
}
// Медцентр с кабинетом на компьютере: запись к его врачу ждёт подтверждения.
ID.avrora = await person('avrora', 'Аврора', 'clinic', { address: 'Ереван, улица Комитаса, 5', verified: true, bio: 'Медцентр с кабинетом HealKap.' });
await db.query("INSERT INTO clinics(user_id, legal_name, status) VALUES($1,'Аврора','active')", [ID.avrora]);
await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [ID.avrora, ID.david]);
{
  const branch = (await db.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND main', [ID.avrora])).rows[0].id;
  const room = (await db.query("INSERT INTO clinic_rooms(branch_id, name) VALUES($1,'Кабинет 1') RETURNING id", [branch])).rows[0].id;
  for (let i = 1; i <= 14; i++) await db.query('INSERT INTO clinic_shifts(clinic_id, doctor_id, branch_id, room_id, day, from_min, to_min) VALUES($1,$2,$3,$4,$5,540,1080)', [ID.avrora, ID.david, branch, room, new Date(Date.now() + i * 864e5).toISOString().slice(0, 10)]);
}
await db.query(`INSERT INTO reviews(profile_id, author_id, rating, body, status) VALUES($1,$2,5,'Внимательный врач, всё подробно объяснил и назначил понятный план.','published'), ($1,$3,4,'Приём начался вовремя.','published')`, [ID.aram, ID.anna, ID.lilit]);
await db.query("INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,'pro', now() - interval '1 day')", [ID.clinic]);
// Бегущие капсулы показывают только Light и Pro.
for (const [id, plan] of [[ID.avrora, 'light'], [ID.mariam, 'pro'], [ID.david, 'light']]) await db.query("INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,$2, now() - interval '1 day')", [id, plan]);
for (const s of ['Кардиолог', 'Стоматолог', 'Терапевт']) await db.query('INSERT INTO specialties(slug, names) VALUES($1,$2) ON CONFLICT DO NOTHING', ['t-' + randomBytes(3).toString('hex'), JSON.stringify({ ru: s })]);

// ---- Лента и товары ----
const cols = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'hk_posts'`)).rows.map((r) => r.column_name);
const post = async (author, body, mins) => {
  const f = { channels: ['feed'], body, audience: { type: 'all' }, created_by: null, author_id: author, created_at: new Date(Date.now() - mins * 60e3), recipients: 0 };
  const k = Object.keys(f).filter((x) => cols.includes(x) && f[x] !== null);
  return (await db.query(`INSERT INTO hk_posts(${k.join(',')}) VALUES(${k.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, k.map((x) => (x === 'audience' ? JSON.stringify(f[x]) : f[x])))).rows[0].id;
};
const pic = readFileSync(path.join(ROOT, 'assets/icons/icon-512.png'));
const shot = (await db.query("INSERT INTO hk_media(kind, mime, name, size, data) VALUES('image','image/png','photo.png',$1,$2) RETURNING id", [pic.length, pic])).rows[0].id;
const first = await post(ID.aram, 'Измеряйте давление утром и вечером, сидя, после пяти минут отдыха. Записи за неделю помогут врачу точнее подобрать лечение.', 50);
await db.query('INSERT INTO hk_post_media(post_id, media_id, pos) VALUES($1,$2,0)', [first, shot]);
await post(ID.mariam, 'Профессиональная чистка зубов нужна раз в полгода, даже если ничего не беспокоит.', 60 * 26);
const good = async (title, price, category, descr) => db.query(`INSERT INTO products(seller_id, kind, title, category, price, descr, specs, in_stock, delivery, pickup, currency, status, published_at) VALUES($1,'product',$2,$3,$4,$5,$6,true,true,true,'USD','published', now())`, [ID.clinic, title, category, price, descr, JSON.stringify([['Гарантия', '2 года']])]);
const cats = (await (await new Client(app)).get('/api/public/market')).json.categories;
const cat = (i) => { const c = Array.isArray(cats) ? cats[i % cats.length] : Object.values(cats)[0][0]; return typeof c === 'string' ? c : c.name || c.id; };
await db.query(`INSERT INTO platform_settings(key, value) VALUES('currency', '{"code":"USD"}') ON CONFLICT DO NOTHING`).catch(() => {});
await good('Тонометр автоматический', 48, cat(0), 'Манжета на плечо, память на 60 измерений.').catch((e) => console.error('товар', e.message));
await good('Термометр электронный', 9, cat(0), 'Показывает температуру за 30 секунд.').catch((e) => console.error('товар', e.message));

// ---- «Телефон» с настоящим e2ee.js ----
const SRC = readFileSync(path.join(ROOT, 'e2ee.js'), 'utf8'), phones = new Map();
function fakeIDB() {
  const stores = {}; class IDBRequest { constructor(v) { this.result = v; } }
  const objectStore = (n) => { const { m, kp } = stores[n]; return {
    get: (k) => new IDBRequest(m.get(k)), getAll: () => new IDBRequest([...m.values()]), put: (v, k) => { m.set(kp ? v[kp] : k, v); }, delete: (k) => { m.delete(k); },
    openCursor() { const list = [...m], r = {}; let i = 0; const step = () => { r.result = i < list.length ? { key: list[i][0], value: list[i][1], continue: () => { i++; step(); } } : null; r.onsuccess(); }; queueMicrotask(step); return r; } }; };
  const conn = { objectStoreNames: { contains: (n) => n in stores }, createObjectStore: (n, o = {}) => { stores[n] = { m: new Map(), kp: o.keyPath }; }, transaction: () => { const t = { objectStore }; setTimeout(() => t.oncomplete && t.oncomplete()); return t; } };
  return { IDBRequest, indexedDB: { open: () => { const r = { result: conn }; setTimeout(() => { if (!Object.keys(stores).length) r.onupgradeneeded(); r.onsuccess(); }); return r; } } };
}
/** Веб приложение человека login. slot: разные номера означают разные устройства. */
async function phone(login, slot = '1') {
  const k = login + '|' + slot; if (phones.has(k)) return phones.get(k);
  const c = await as(ID[login]), idb = fakeIDB(), ls = new Map([['hk_session', JSON.stringify('@' + login)]]), window = { crypto: webcrypto, indexedDB: idb.indexedDB };
  vm.runInNewContext(SRC, { window, crypto: webcrypto, indexedDB: idb.indexedDB, IDBRequest: idb.IDBRequest, navigator: {},
    localStorage: { getItem: (x) => ls.get(x) ?? null, setItem: (x, v) => { ls.set(x, String(v)); }, removeItem: (x) => { ls.delete(x); } },
    fetch: async (url, o) => { const r = await c.req(o.method || 'GET', url, o.body === undefined ? undefined : JSON.parse(o.body)); return { ok: r.status < 400, status: r.status, json: async () => r.json, arrayBuffer: async () => new Uint8Array(r.raw).buffer }; },
    TextEncoder, TextDecoder, btoa, atob, structuredClone, setTimeout: (f, ms) => setTimeout(f, ms).unref(), clearTimeout, Blob, URL, console, Uint8Array, ArrayBuffer, BigInt });
  const p = { c, E: window.HKE2EE, state: await window.HKE2EE.init() }; phones.set(k, p); return p;
}
const chatOf = async (a, b) => (await (await as(ID[a])).post('/api/app/chats', { to: ID[b] })).json.id;
const LABS = new Map(); let labVisits = 0;
const T = {
  /** Войти без кода: кука сеанса. */
  session: async ({ login }) => ({ token: (await as(ID[login])).jar.hk_app, id: ID[login] }),
  ids: async () => ID,
  /** Новый человек: у каждой проверки свой, чтобы они не мешали друг другу. */
  person: async ({ role = 'patient', pro = false }) => { const login = 't' + randomBytes(5).toString('hex'); ID[login] = await person(login, role === 'patient' ? 'Test Patient' : 'Test Doctor', role, role === 'patient' ? {} : { spec: 'Терапевт', exp: pro ? 8 : undefined, verified: pro });
    if (pro) { await db.query("INSERT INTO subscriptions(user_id, plan_id, effective_at) VALUES($1,'pro', now() - interval '1 day')", [ID[login]]); await db.query('INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2)', [ID[login], JSON.stringify({ slot: 30, week, breaks: [['13:00', '14:00']], horizon: 30, notice: 2, maxPerDay: 0 })]); }
    return { login, id: ID[login], token: (await as(ID[login])).jar.hk_app }; },
  /** Демо группа из панели вместе с постами и товарами: показать или скрыть. */
  demo: async ({ on }) => {
    const { BATCH, addContent } = await import('../../server/src/demo-content.js');
    if (on && !(await db.query('SELECT 1 FROM hk_demo_group')).rowCount) {
      await db.query('INSERT INTO hk_demo_group(batch) VALUES($1)', [BATCH]);
      await db.query(`INSERT INTO hk_demo_profiles(batch,id,role,name,city,specialty,bio,hours,years,clinic,img) SELECT $1,d.* FROM jsonb_to_recordset($2::jsonb) d(id uuid,role text,name text,city text,specialty text,bio text,hours text,years int,clinic uuid,img text)`, [BATCH, readFileSync(path.join(ROOT, 'server/src/demo776.json'), 'utf8')]);
      await addContent(db);
    }
    await db.query('UPDATE hk_demo_group SET visible = $1', [!!on]); return { ok: true };
  },
  mail: async ({ to }) => {
    for (let i = 0; i < 60; i++) {
      const m = mails.filter((x) => x.includes(`To: ${to}\n`)).at(-1), t = m && Buffer.from(m.split('\n\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString(), code = t && /\b(\d{6})\b/.exec(t)?.[1];
      // Все проверки идут с одного адреса: чтобы сервер не попросил картинку после нескольких кодов, полученный код в счёт адреса не идёт.
      if (code) { mails.splice(mails.indexOf(m), 1); await db.query('UPDATE email_codes SET ip_hash = token_hash'); return { code }; }
      await new Promise((r) => setTimeout(r, 50));
    }
    return { code: null };
  },
  /** Ответ на любую капчу становится TEST. */
  captcha: async ({ id }) => { await db.query('UPDATE captchas SET answer_hash = $2 WHERE id = $1', [id, captchaHash(ENV.HK_HMAC_KEY, id, 'TEST')]); return { answer: 'TEST' }; },
  chat: async ({ a, b }) => ({ id: await chatOf(a, b) }),
  state: async ({ login, slot, force }) => { const p = await phone(login, slot); if (force) p.state = await p.E.init(true); return { state: p.E.state(), device: p.E.deviceId() }; },
  /** Собеседник пишет из веб приложения. */
  send: async ({ from, to, slot, body, type = 'text', file, name, mime, ...x }) => {
    const chat = await chatOf(from, to), p = await phone(from, slot), plain = { body: body || '', reply: x.reply || null, location: x.location || null }, b = { type };
    if (file) { const f = await p.E.encFile(new Blob([Buffer.from(file, 'base64')], { type: mime })), up = await p.c.upload(`/api/app/chats/${chat}/media?enc=1&kind=${x.kind}`, Buffer.from(await f.blob.arrayBuffer())); b.mediaId = up.json.id; plain.media = { ...f.info, name }; }
    b.enc = await p.E.encrypt(chat, plain, ID[to], true); if (!b.enc) return { waiting: true };
    const m = (await p.c.post(`/api/app/chats/${chat}/messages`, b)).json; if (!m.id) throw new Error(m.error); await p.E.keep(m.id, chat, plain); return { id: m.id, v: JSON.parse(b.enc).v };
  },
  /** Что собеседник видит в веб приложении. */
  read: async ({ login, peer, slot }) => {
    const chat = await chatOf(login, peer), p = await phone(login, slot), list = (await p.c.get(`/api/app/chats/${chat}/messages`)).json.messages, out = [];
    for (const m of list) {
      if (!m.enc) { out.push({ id: m.id, type: m.type, plain: m.body }); continue; }
      try {
        const o = await p.E.open(chat, m.enc, ID[peer], m.id), r = { id: m.id, type: m.type, by: o.by, p: o.p };
        if (m.media && o.p.media) { const raw = await p.c.get('/api/app/chats/media/' + m.media.id), k = await webcrypto.subtle.importKey('raw', Buffer.from(o.p.media.k, 'base64'), 'AES-GCM', false, ['decrypt']); r.file = Buffer.from(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(o.p.media.iv, 'base64') }, k, raw.raw)).toString('base64'); }
        out.push(r);
      } catch (e) { out.push({ id: m.id, error: e.code || e.message }); }
    }
    return out;
  },
  safety: async ({ login, peer, slot }) => ({ code: await (await phone(login, slot)).E.safetyCode(ID[peer]) }),
  backup: async ({ login, slot }) => ({ code: await (await phone(login, slot)).E.makeBackup() }),
  restore: async ({ login, slot, code }) => ({ ok: await (await phone(login, slot)).E.restoreWithCode(code) }),
  history: async ({ login, peer, slot }) => ({ n: await (await phone(login, slot)).E.histFetch(await chatOf(login, peer)) }),
  /** Новое веб устройство просит переписку; ответ сразу, перенос идёт дальше сам. */
  link: async ({ login, slot }) => { const p = await phone(login, slot), j = await p.E.requestLink(); p.link = j; return { code: j.code }; },
  linkDone: async ({ login, slot }) => ({ ok: await (await phone(login, slot)).link.done }),
  approve: async ({ login, slot }) => { const p = await phone(login, slot); for (let i = 0; i < 40; i++) { const l = (await p.E.pendingLinks())[0]; if (l) { await p.E.approveLink(l); return { code: l.code }; } await new Promise((r) => setTimeout(r, 100)); } return {}; },
  reset: async ({ login, slot }) => { const p = await phone(login, slot); await p.c.post('/api/app/me/confirm', { password: 'Secret12' }); await p.E.resetKey(); return { state: p.E.state() }; },
  revoke: async ({ login, slot, device }) => { const p = await phone(login, slot); await p.c.post('/api/app/me/confirm', { password: 'Secret12' }); await p.E.revokeDevice(device); return { ok: true }; },
  doc: async ({ login, slot }) => { const p = await phone(login, slot), out = []; for (const d of (await p.c.get('/api/app/me/documents')).json.items) { const raw = await p.c.get(d.url); out.push({ ...(await p.E.docMeta(d.enc)), data: Buffer.from(await (await p.E.openDoc(d.enc, new Uint8Array(raw.raw))).arrayBuffer()).toString('base64') }); } return out; },
  /** Лаборатория присылает результат: настоящие e2ee.js и подписи, как в clinic/result-keys.mjs. { to, lab, appt, name, mime, text, prev } */
  result: async ({ to, lab, tests = [['1', 'Глюкоза']], name = 'Анализ.pdf', mime = 'application/pdf', text = '%PDF-1.4', base64, prev = null, by, sign = true }) => {
    const p = await phone(lab), R = p.E.RES, S = webcrypto.subtle, b64 = (x) => Buffer.from(x).toString('base64'), te = (x) => new TextEncoder().encode(x), sha = async (x) => b64(await S.digest('SHA-256', x)), rnd = (n) => webcrypto.getRandomValues(new Uint8Array(n));
    const own = LABS.get(lab) || { n: 0, keys: [] };
    if (!own.pair || by === 'fresh') {   // fresh: лаборатория потеряла ключ и начала список заново
      own.pair = await S.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']); own.n++; own.keys = [...(by === 'fresh' ? [] : own.keys), { n: own.n, sig: b64(await S.exportKey('raw', own.pair.publicKey)), copy: await sha(rnd(8)) }]; LABS.set(lab, own);
    }
    if (sign) { const st = await p.E.signResultKeys({ n: own.n, keys: own.keys, members: [] }); await db.query('INSERT INTO lab_result_keys(lab_id, n, st) VALUES($1,$2,$3) ON CONFLICT (lab_id) DO UPDATE SET n = $2, st = $3', [ID[lab], own.n, JSON.stringify(st)]); }
    const sig = async (t) => b64(await S.sign({ name: 'ECDSA', hash: 'SHA-256' }, own.pair.privateKey, te(t))), me = (await db.query('SELECT enc_pub AS "encPub" FROM e2ee_keys WHERE user_id = $1', [ID[to]])).rows[0];
    const id = webcrypto.randomUUID(), k = rnd(32), iv = rnd(12), miv = rnd(12), wiv = rnd(12), ck = await S.importKey('raw', k, 'AES-GCM', false, ['encrypt']), gcm = (key, v, data, ad) => S.encrypt({ name: 'AES-GCM', iv: v, ...(ad ? { additionalData: te(ad) } : {}) }, key, data);
    const eph = await S.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), e = new Uint8Array(await S.exportKey('raw', eph.publicKey)), bits = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', Buffer.from(me.encPub, 'base64'), { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, eph.privateKey, 256);
    const wk = await S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: e, info: te('hk-e2ee-wrap|' + ID[to]) }, await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const data = base64 ? Buffer.from(base64, 'base64') : Buffer.from(text), ct = Buffer.from(await gcm(ck, iv, data, R.ad(id))), env = JSON.stringify({ v: 1, e: b64(e), w: b64(Buffer.concat([wiv, Buffer.from(await gcm(wk, wiv, k))])), iv: b64(iv), miv: b64(miv), m: b64(await gcm(ck, miv, te(JSON.stringify({ name, mime, size: data.length })), R.meta(id))) });
    await db.query("INSERT INTO clinics(user_id, legal_name, status, kind, shared_login) VALUES($1,'Лаборатория','active','lab', false) ON CONFLICT DO NOTHING", [ID[lab]]);
    await db.query("INSERT INTO clinic_patients(clinic_id, user_id, name, branch_id) SELECT $1,$2,'Пациент', id FROM clinic_branches WHERE clinic_id = $1 AND main ON CONFLICT DO NOTHING", [ID[lab], ID[to]]);
    const card = (await db.query('SELECT id, branch_id FROM clinic_patients WHERE clinic_id = $1 AND user_id = $2', [ID[lab], ID[to]])).rows[0];
    const appt = (await db.query(`INSERT INTO appointments(doctor_id, clinic_id, patient_id, clinic_patient_id, branch_id, starts_at, minutes, service, kind, status, tests) VALUES($1,$1,$2,$5,$6,now() - interval '1 day' - $3 * interval '1 minute',15,'Анализы','offline','done',$4) RETURNING id`, [ID[lab], ID[to], 20 * ++labVisits, JSON.stringify(tests.map(([i, n]) => ({ id: i, name: n }))), card.id, card.branch_id])).rows[0].id;
    const r = { id, appt, v: 1, prev, n: own.n, at: new Date().toISOString(), tests, env, hash: await sha(ct) };
    await db.query('INSERT INTO lab_results(id, lab_id, lab_name, patient_id, appt_id, tests, prev, n, at, env, hash, sig, size, data) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)', [id, ID[lab], 'Лаборатория', ID[to], appt, JSON.stringify(tests), prev, own.n, r.at, env, r.hash, await sig(await R.file(ID[lab], ID[to], r)), ct.length, ct]);
    return { id, appt };
  },
  resultCode: async ({ login, slot, backup }) => { const p = await phone(login, slot); if (p.E.state() !== 'ready') await p.E.restoreWithCode(backup); return { code: await p.E.resultCode() }; },
  stopResult: async ({ lab, id, bad }) => {
    const own = LABS.get(lab), R = (await phone(lab)).E.RES, s = { reason: 'error', n: own.n, at: new Date().toISOString() }, S = webcrypto.subtle;
    s.sig = Buffer.from(await S.sign({ name: 'ECDSA', hash: 'SHA-256' }, own.pair.privateKey, new TextEncoder().encode(R.stop(ID[lab], bad ? webcrypto.randomUUID() : id, s)))).toString('base64');
    await db.query('UPDATE lab_results SET stop = $2, data = NULL, env = NULL WHERE id = $1', [id, JSON.stringify(s)]); return { ok: true };
  },
  api: async ({ login, method, url, body }) => { const r = await (await as(ID[login])).req(method || 'GET', url, body); return { status: r.status, json: r.json }; },
  sql: async ({ q, args }) => (await db.query(q, args || [])).rows,
};

// ---- Служебные адреса и файлы веб приложения. Слушаем только свой компьютер. ----
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', json: 'application/json', webmanifest: 'application/json' };
const http = await import('node:http');
const front = http.createServer(async (req, res) => {
  const body = []; for await (const d of req) body.push(d);
  const raw = Buffer.concat(body), url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/test/')) {
      const f = T[url.pathname.slice(6)]; if (!f) { res.writeHead(404).end(); return; }
      const out = await f(raw.length ? JSON.parse(raw) : Object.fromEntries(url.searchParams));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out)); return;
    }
    if (url.pathname.startsWith('/api/')) {
      const { host, connection, 'content-length': _, ...headers } = req.headers;
      const r = await app.inject({ method: req.method, url: req.url, headers, payload: raw.length ? raw : undefined });
      res.writeHead(r.statusCode, r.headers).end(r.rawPayload); return;
    }
    let f = path.join(ROOT, decodeURIComponent(url.pathname)); if (!f.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    if (!existsSync(f) || statSync(f).isDirectory()) f = path.join(ROOT, 'index.html');
    res.writeHead(200, { 'content-type': MIME[f.split('.').pop()] || 'application/octet-stream' }).end(readFileSync(f));
  } catch (e) { console.error(url.pathname, e); if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: e.code || e.message })); }
});
front.listen(PORT, process.env.HK_TEST_HOST || '127.0.0.1', () => console.log('готово http://127.0.0.1:' + PORT));
