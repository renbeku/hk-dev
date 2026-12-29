// Шифрование чата сотрудников (HKS). У каждого человека на каждом компьютере свои ключи, у каждого чата свой общий ключ, он меняется вместе с составом.
// Серверу не верим: он хранит шифр и открытые ключи, а кому из них доверять, решает этот компьютер. С перепиской пациентов (e2ee.js) ничего общего нет.
import { get, post } from './core.mjs';

const S = globalThis.crypto?.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' }, SG = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const te = new TextEncoder(), td = new TextDecoder(), rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const cat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.byteLength, 0)); let i = 0; for (const x of a) { out.set(new Uint8Array(x), i); i += x.byteLength; } return out; };
const fail = (code) => Object.assign(new Error(code), { code });

const aes = (raw, use = ['encrypt', 'decrypt']) => S.importKey('raw', raw, 'AES-GCM', false, use);
const shut = async (key, data, ad = '') => { const iv = rnd(12); return cat(iv, await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(ad) }, key, data)); };
const unshut = (key, u8, ad = '') => S.decrypt({ name: 'AES-GCM', iv: u8.slice(0, 12), additionalData: te.encode(ad) }, key, u8.slice(12));
const sign = async (key, text) => b64(await S.sign(SIGN, key, te.encode(text)));
const verified = async (pub, sig, text) => { try { return await S.verify(SIGN, await S.importKey('raw', unb64(pub), SG, false, ['verify']), unb64(sig), te.encode(text)); } catch { return false; } };
/** Ключ, которым закрыт ключ чата для одного рабочего места. */
async function wrapKey(priv, pub, salt, info) {
  const bits = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', pub, EC, false, []) }, priv, 256);
  return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) }, await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const selfText = (member, enc) => `hks-crew|key|${member}|${enc}`, vouchText = (k) => `hks-crew|trust|${k.id}|${k.member}|${k.enc}|${k.sig}`;
const wrapText = (chat, n, key) => `hks-crew|wrap|${chat}|${n}|${key}`, msgText = (chat, m) => `hks-crew|msg|${chat}|${m.id}|${m.n}|${m.by}|${m.key}|${m.file || ''}`;
const print = (k) => k.enc + '|' + k.sig;

// ---- Хранилище этого компьютера. Закрытые ключи лежат зашифрованными тем, что сервер отдаёт только после входа этого человека. ----
const idb = () => new Promise((ok, no) => { const r = indexedDB.open('hk-crew', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function kv(mode, fn) { const db = await idb(); try { return await new Promise((ok, no) => { const t = db.transaction('kv', mode), r = fn(t.objectStore('kv')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); } }
const alone = (name, fn) => (navigator.locks ? navigator.locks.request('hk-crew-' + name, fn) : fn());   // две вкладки не заводят и не меняют ключи одновременно

let me = null;   // { member, id, enc, sig, priv, signer, lock, pins }. pins: { сотрудник: { место: ключи } }, кому этот компьютер доверяет
let starting = null;
const read = async (member, lock) => { const u = await kv('readonly', (s) => s.get(member)); return u ? JSON.parse(td.decode(await unshut(lock, u, member))) : null; };
const write = async (member, lock, v) => { const u = await shut(lock, te.encode(JSON.stringify(v)), member); await kv('readwrite', (s) => s.put(u, member)); };
const lockOf = async (unlock) => aes(await S.digest('SHA-256', te.encode('hks-crew|unlock|' + unlock)));
/** Открыть свои ключи на этом компьютере, а в первый раз создать их. */
function start(member) {
  if (me?.member === member) return Promise.resolve();
  return (starting ||= alone(member, async () => {
    if (!S) throw fail('e2ee_unsupported');
    const have = await get('/app/clinic/chat/device'), lock = await lockOf(have.unlock);
    let rec = have.id ? await read(member, lock).catch(() => null) : null, id = have.id;
    if (!rec || rec.enc !== have.enc || rec.sig !== have.sig) {
      const e = await S.generateKey(EC, true, ['deriveBits']), g = await S.generateKey(SG, true, ['sign', 'verify']);
      rec = { enc: b64(await S.exportKey('raw', e.publicKey)), sig: b64(await S.exportKey('raw', g.publicKey)), priv: await S.exportKey('jwk', e.privateKey), signer: await S.exportKey('jwk', g.privateKey), pins: rec?.pins || {} };
      await write(member, lock, rec);   // сначала на компьютер: иначе сервер узнает ключ, которого уже нет
      id = (await post('/app/clinic/chat/device', { enc: rec.enc, sig: rec.sig, self: await sign(g.privateKey, selfText(member, rec.enc)), unlock: have.unlock })).id;
    }
    me = { member, id, enc: rec.enc, sig: rec.sig, lock, pins: rec.pins, priv: await S.importKey('jwk', rec.priv, EC, false, ['deriveBits']), signer: await S.importKey('jwk', rec.signer, SG, false, ['sign']) };
  }).finally(() => { starting = null; }));
}
/** Запомнить, что этим ключам доверяем. Список читается заново: его могла дополнить соседняя вкладка. */
const pin = (list) => alone(me.member, async () => {
  const rec = await read(me.member, me.lock);
  for (const k of list) (rec.pins[k.member] ||= {})[k.id] = print(k);
  await write(me.member, me.lock, rec); me.pins = rec.pins;
});

// ---- Ключи чата ----
const chats = new Map();   // чат -> { rev, n, fits, closed, members, keys: Map, epochs: Map(n -> { raw, key }), fresh: новые компьютеры, которые ещё не подтвердили }
/** Ключи чата. Перечитываются, когда сервер показал другую отметку rev. */
async function load(chat, rev) {
  const old = chats.get(chat); if (old && rev && old.rev === rev) return old;
  const d = await get(`/app/clinic/chat/${chat}/keys`), keys = new Map();
  for (const k of d.keys) {
    if (d.pair && !d.pair.includes(k.member)) continue;
    const was = old?.keys.get(k.id); if (was ? print(was) === print(k) : await verified(k.sig, k.self, selfText(k.member, k.enc))) keys.set(k.id, k);
  }
  // Первая встреча с человеком: его ключи запоминаем как есть. Всё, что появится потом, нужно подтвердить.
  if (keys.get(me.id)?.enc !== me.enc || keys.get(me.id).sig !== me.sig) throw fail('chat_no_key');
  const first = [...keys.values()].filter((k) => !me.pins[k.member] || (k.id === me.id && !me.pins[k.member][k.id])); if (first.length) await pin(first);
  const known = (k) => !!k && me.pins[k.member]?.[k.id] === print(k), trusted = new Set([...keys.values()].filter(known).map((k) => k.id));
  // Новый компьютер подтвердил сам человек со своего прежнего или, в общем чате, любой коллега, которому мы уже верим. В личном чате чужого слова мало.
  for (const v of d.vouches) {
    const k = keys.get(v.key), by = keys.get(v.by);
    if (k && known(by) && !trusted.has(k.id) && (by.member === k.member || !d.pair) && await verified(by.sig, v.sig, vouchText(k))) trusted.add(k.id);
  }
  const epochs = new Map();
  for (const w of d.wraps) {
    const was = old?.epochs.get(w.n); if (was) { epochs.set(w.n, was); continue; }
    const raw = await unwrap(chat, w, { keys, trusted }); if (raw) epochs.set(w.n, { raw, key: await aes(raw) });
  }
  const c = { rev: d.rev, n: d.n, fits: d.fits, closed: d.closed, moved: [...keys.values()].some((k) => k.member === me.member && k.id !== me.id), pair: d.pair, members: d.members, keys, epochs, trusted, fresh: [...keys.values()].filter((k) => k.live && !trusted.has(k.id) && d.members.includes(k.member)) };
  chats.set(chat, c); return c;
}
/** Открыть то, что передали этому компьютеру. c: { keys, trusted }. Нет, если передал не тот, кому доверяем, или ключ не для этого места. */
async function unwrap(chat, w, c) {
  const by = c.keys.get(w.by), text = wrapText(chat, w.n, me.id); if (!c.trusted.has(w.by) || !await verified(by.sig, w.sig, text + '|' + w.wrap)) return null;
  try { const u = unb64(w.wrap), eph = u.slice(0, 65); return new Uint8Array(await unshut(await wrapKey(me.priv, eph, eph, text), u.slice(65))); } catch { return null; }
}
async function wrapFor(chat, n, raw, k) {
  const e = await S.generateKey(EC, true, ['deriveBits']), eph = new Uint8Array(await S.exportKey('raw', e.publicKey)), text = wrapText(chat, n, k.id);
  const wrap = b64(cat(eph, await shut(await wrapKey(e.privateKey, unb64(k.enc), eph, text), raw)));
  return { key: k.id, wrap, sig: await sign(me.signer, text + '|' + wrap) };
}
/** Действующий ключ чата. Состав сменился или ключа у этого компьютера нет: создаём новый и передаём его тем, кому доверяем. */
async function current(chat) {
  const c = await load(chat), have = c.epochs.get(c.n);
  if (c.closed) throw fail('chat_closed');
  if (c.fits && have) return { n: c.n, key: have.key };
  if (c.pair && (c.members.length !== 2 || !c.members.every((m) => c.pair.includes(m)))) throw fail('chat_closed');
  const raw = rnd(32), n = c.n + 1, to = [...c.keys.values()].filter((k) => k.live && c.trusted.has(k.id) && c.members.includes(k.member));
  await post(`/app/clinic/chat/${chat}/key`, { n, members: c.members, wraps: await Promise.all(to.map((k) => wrapFor(chat, n, raw, k))) });
  return { n, key: await aes(raw) };
}
/** Зашифровать и отправить. Пока мы шифровали, состав мог смениться: тогда ещё раз с новым ключом. */
async function send(chat, payload, file = null) {
  for (let i = 0; ; i++) {
    try {
      const { n, key } = await current(chat), m = { id: crypto.randomUUID(), n, by: me.member, key: me.id, file }, text = msgText(chat, m);
      const enc = b64(await shut(key, te.encode(JSON.stringify(payload)), text));
      return await post(`/app/clinic/chat/${chat}/messages`, { id: m.id, n, enc, sig: await sign(me.signer, text + '|' + enc), ...(file ? { file } : {}) });
    } catch (e) { chats.delete(chat); if (e.code !== 'chat_key_old' || i > 3) throw e; }
  }
}
/** Открыть сообщение на месте: m.p содержимое или m.locked причина. */
async function open(chat, c, m) {
  delete m.p; delete m.locked;
  if (m.deleted) return m;
  const by = c.keys.get(m.key), text = msgText(chat, m), e = c.epochs.get(m.n);
  if (!by || by.member !== m.by || !await verified(by.sig, m.sig, text + '|' + m.enc)) m.locked = 'forged';
  else if (!c.trusted.has(by.id)) m.locked = 'fresh';
  else if (!e) m.locked = c.moved ? 'moved' : 'wait';
  else try { m.p = JSON.parse(td.decode(await unshut(e.key, unb64(m.enc), text))); } catch { m.locked = 'forged'; }
  return m;
}
/** Передать ключи новым компьютерам коллег: тем, кому этот компьютер доверяет. */
async function share() {
  if (!me) return;
  const items = [], list = await get('/app/clinic/chat/gaps'), read = new Set();
  for (const g of list) {
    const c = await load(g.chat, read.has(g.chat) ? chats.get(g.chat)?.rev : null), k = c.keys.get(g.key), e = c.epochs.get(g.n); read.add(g.chat);
    if (k && e && k.live && c.trusted.has(k.id)) items.push({ chat: g.chat, n: g.n, ...await wrapFor(g.chat, g.n, e.raw, k) });
  }
  if (items.length) await post('/app/clinic/chat/wraps', { items });
}
/** Человек подтвердил, что это и правда компьютер коллеги. */
async function trust(k) { await pin([k]); chats.clear(); await post('/app/clinic/chat/vouch', { key: k.id, sig: await sign(me.signer, vouchText(k)) }); await share(); }
/** Код компьютера: его называют друг другу вслух или при встрече. */
async function code(k = me) { const h = new Uint8Array(await S.digest('SHA-256', te.encode('hks-crew|code|' + print(k)))); return Array.from({ length: 6 }, (_, i) => String(((h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2]) % 10000).padStart(4, '0')).join(' '); }

// ---- Файлы: у каждого свой ключ, он уходит внутри сообщения ----
async function sealFile(file) { const raw = rnd(32); return { blob: new Blob([await shut(await aes(raw), await file.arrayBuffer())], { type: 'application/octet-stream' }), info: { k: b64(raw), name: file.name || 'file', mime: file.type || '', size: file.size } }; }
const urls = new Map();
const PLAY = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|webm|wav))$/;   // остальное отдаём только как файл: страница из чата в кабинете не откроется
const isPlay = (mime) => PLAY.test(mime);
function fileUrl(id, info) {
  if (!urls.has(id)) urls.set(id, (async () => {
    const r = await fetch('/api/app/clinic/chat/file/' + id, { headers: { 'x-hk-csrf': '1' } }); if (!r.ok) throw fail('http_' + r.status);
    return URL.createObjectURL(new Blob([await unshut(await aes(unb64(info.k)), new Uint8Array(await r.arrayBuffer()))], { type: isPlay(info.mime) ? info.mime : 'application/octet-stream' }));
  })().catch((e) => { urls.delete(id); throw e; }));
  return urls.get(id);
}
const keepFile = (id, file) => urls.set(id, Promise.resolve(URL.createObjectURL(new Blob([file], { type: isPlay(file.type) ? file.type : 'application/octet-stream' }))));

export const Crew = { id: () => me?.id, start, load, send, open, share, trust, code, sealFile, fileUrl, keepFile, isPlay, wrapFor, unwrap };
