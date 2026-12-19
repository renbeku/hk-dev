/* Сквозное шифрование переписки (E2EE) — всё на телефоне, через WebCrypto.
   Ключ переписки у аккаунта один: пара ECDH P-256 (шифрование) и ECDSA P-256 (подпись). Создаётся сам при первом входе,
   хранится на устройстве (IndexedDB «hk-e2ee»), на сервер уходят только открытые части.
   Сообщение: случайный ключ AES-256-GCM шифрует содержимое (текст, ответ, геолокация, ключ файла); этот ключ упаковывается
   отдельно для каждого участника (одноразовый ECDH + HKDF + AES-GCM) и всё подписывается ключом подписи отправителя.
   Файл: свой случайный ключ AES-256-GCM, на сервер уходит только зашифрованный файл.
   Новое устройство получает ключ: кодом восстановления (резервная копия на сервере, зашифрованная этим кодом)
   или с уже подключённого устройства (подтверждение человеком и сверка кода на обоих экранах).
   Сообщения, которые некому отправить (у собеседника ещё нет ключа), ждут на телефоне отправителя («outbox»). */
(() => {
  const S = window.crypto && crypto.subtle;
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = buf => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const cat = (...xs) => { const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let o = 0; xs.forEach(x => { out.set(x, o); o += x.length; }); return out; };
  const EC = { name: 'ECDH', namedCurve: 'P-256' }, SG = { name: 'ECDSA', namedCurve: 'P-256' }, SH = { name: 'ECDSA', hash: 'SHA-256' };
  const acct = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || ''); } catch { return ''; } };
  const api = async (method, url, body) => {
    const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: body === undefined ? { 'x-hk-csrf': '1' } : { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'http_' + r.status), { status: r.status, code: d.error });
    return d;
  };

  /* ---------- хранилище на устройстве ---------- */
  let dbP = null;
  const idb = () => dbP || (dbP = new Promise((ok, no) => {
    const r = indexedDB.open('hk-e2ee', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('keys'); r.result.createObjectStore('outbox', { keyPath: 'id' }); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const tx = (store, mode, fn) => idb().then(db => new Promise((ok, no) => {
    const t = db.transaction(store, mode), st = t.objectStore(store); let out;
    Promise.resolve(fn(st)).then(r => { out = r; });
    t.oncomplete = () => ok(out instanceof IDBRequest ? out.result : out); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
  }));
  const keyGet = a => tx('keys', 'readonly', st => st.get(a));
  const keyPut = (a, v) => tx('keys', 'readwrite', st => { st.put(v, a); });

  /* ---------- ключ аккаунта ---------- */
  let K = null;              // { rec, encPriv, sigPriv, olds: [{rec, encPriv}] }
  let me = null;             // мой id
  let srv = null;            // мой ключ на сервере (открытые части)
  let state = 'off';         // off | loading | ready | restore | unsupported | error
  let initP = null, initAcct = null;
  const listeners = new Set();
  const emit = () => listeners.forEach(f => { try { f(state); } catch {} });

  async function genRec() {
    const e = await S.generateKey(EC, true, ['deriveBits']);
    const g = await S.generateKey(SG, true, ['sign', 'verify']);
    return { encPriv: await S.exportKey('jwk', e.privateKey), encPub: b64(await S.exportKey('raw', e.publicKey)),
      sigPriv: await S.exportKey('jwk', g.privateKey), sigPub: b64(await S.exportKey('raw', g.publicKey)) };
  }
  const loadPriv = rec => Promise.all([S.importKey('jwk', rec.encPriv, EC, false, ['deriveBits']), S.importKey('jwk', rec.sigPriv, SG, false, ['sign'])]);
  async function use(stored) {
    const [encPriv, sigPriv] = await loadPriv(stored.cur);
    const olds = [];
    for (const r of stored.olds || []) { try { olds.push({ rec: r, encPriv: (await loadPriv(r))[0] }); } catch {} }
    K = { rec: stored.cur, encPriv, sigPriv, olds };
  }
  // Сохранить ключ как текущий; прежний (если другой) остаётся для расшифровки старых сообщений.
  async function adopt(rec) {
    const a = acct(), st = (await keyGet(a)) || { olds: [] };
    const olds = (st.olds || []).filter(r => r.encPub !== rec.encPub);
    if (st.cur && st.cur.encPub !== rec.encPub) olds.unshift(st.cur);
    const next = { cur: rec, olds: olds.slice(0, 5) };
    await keyPut(a, next); await use(next);
  }

  function init(force) {
    const a = acct();
    if (!a.startsWith('@')) { state = 'off'; K = null; return Promise.resolve(state); }
    if (!S || !window.indexedDB) { state = 'unsupported'; return Promise.resolve(state); }
    if (initP && initAcct === a && !force) return initP.then(() => state);   // состояние могло смениться (восстановление, новый ключ)
    if (initAcct !== a) { K = null; me = null; srv = null; peers.clear(); dec.clear(); }
    initAcct = a; state = 'loading';
    return initP = (async () => {
      const st = await keyGet(a);
      const r = await api('GET', '/app/e2ee/me'); me = r.userId; srv = r.key;
      if (st && st.cur && srv && srv.encPub === st.cur.encPub && srv.sigPub === st.cur.sigPub) { await use(st); state = 'ready'; }
      else if (!srv) {
        const rec = (st && st.cur) || await genRec();
        try { await api('PUT', '/app/e2ee/key', { encPub: rec.encPub, sigPub: rec.sigPub }); }
        catch (e) { if (e.code === 'key_exists') { initP = null; return init(true); } throw e; }
        await adopt(rec); srv = { encPub: rec.encPub, sigPub: rec.sigPub, hasBackup: false }; state = 'ready';
      } else { if (st && st.cur) await use(st); state = 'restore'; }   // ключ аккаунта есть, но на этом устройстве его нет (или он устарел)
      emit(); return state;
    })().catch(() => { initP = null; state = 'error'; emit(); return state; });
  }

  /* ---------- ключи собеседников ---------- */
  const peers = new Map();   // uid -> { key, at }
  const pinKey = () => 'hk_e2ee_pins:' + acct();
  const fpOf = k => k ? k.encPub.slice(-24) + k.sigPub.slice(-24) : '';
  async function peerKey(uid, fresh) {
    const c = peers.get(uid);
    if (c && !fresh && Date.now() - c.at < 60e3) return c;
    const r = await api('GET', '/app/e2ee/keys/' + uid);
    const pins = JSON.parse(localStorage.getItem(pinKey()) || '{}'), fp = fpOf(r.key);
    const changed = !!(r.key && pins[uid] && pins[uid] !== fp);
    if (r.key) { pins[uid] = fp; localStorage.setItem(pinKey(), JSON.stringify(pins)); }
    const out = { key: r.key, at: Date.now(), changed: changed || !!(c && c.changed) };
    peers.set(uid, out); return out;
  }

  /* ---------- сообщения ---------- */
  async function wrapKey(priv, pubB64, salt, uid, usage) {
    const pub = await S.importKey('raw', unb64(pubB64), EC, false, []);
    const bits = await S.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
    const hk = await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('hk-e2ee-wrap|' + uid) }, hk, { name: 'AES-GCM', length: 256 }, false, [usage]);
  }
  const sigBase = (chatId, e) => ['hk1', chatId, e.s, e.iv, e.ct, e.e, ...Object.keys(e.w).sort().map(u => u + ':' + e.w[u])].join('|');
  const AD = chatId => te.encode('hk1|' + chatId);

  // Зашифровать содержимое сообщения для себя и собеседника. recips: [{ uid, encPub }].
  async function seal(chatId, payload, peerUid, peerPub) {
    if (state !== 'ready') throw Object.assign(new Error('e2ee_not_ready'), { code: 'e2ee_restore' });
    const k = rnd(32), iv = rnd(12);
    const ck = await S.importKey('raw', k, 'AES-GCM', false, ['encrypt']);
    const ct = await S.encrypt({ name: 'AES-GCM', iv, additionalData: AD(chatId) }, ck, te.encode(JSON.stringify(payload)));
    const eph = await S.generateKey(EC, true, ['deriveBits']);
    const e = new Uint8Array(await S.exportKey('raw', eph.publicKey));
    const w = {};
    for (const [uid, pub] of [[me, K.rec.encPub], [peerUid, peerPub]]) {
      const wk = await wrapKey(eph.privateKey, pub, e, uid, 'encrypt'), wiv = rnd(12);
      w[uid] = b64(cat(wiv, new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: wiv }, wk, k))));
    }
    const env = { v: 1, s: me, iv: b64(iv), ct: b64(ct), e: b64(e), w };
    env.g = b64(await S.sign(SH, K.sigPriv, te.encode(sigBase(chatId, env))));
    return JSON.stringify(env);
  }
  // Расшифровать. Возвращает { p: содержимое, ok: подпись подтверждена } или бросает ошибку (нет ключа на этом устройстве).
  const dec = new Map();   // кэш по id сообщения
  async function open(chatId, encStr, peerUid, cacheId) {
    if (cacheId && dec.has(cacheId)) return dec.get(cacheId);
    if (!K) throw new Error('no_key');
    const env = JSON.parse(encStr), mine = env.w && env.w[me];
    if (!mine) throw new Error('not_for_me');
    const raw = unb64(mine), eB = unb64(env.e);
    let k = null;
    for (const cand of [K, ...K.olds]) {
      try { const wk = await wrapKey(cand.encPriv, env.e, eB, me, 'decrypt'); k = new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, wk, raw.slice(12))); break; } catch {}
    }
    if (!k) throw new Error('no_key');
    const ck = await S.importKey('raw', k, 'AES-GCM', false, ['decrypt']);
    const p = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: AD(chatId) }, ck, unb64(env.ct))));
    // Подпись: подписать мог только я или собеседник этой переписки.
    let ok = false;
    try {
      const sp = env.s === me ? [K.rec.sigPub, ...K.olds.map(o => o.rec.sigPub)] : env.s === peerUid ? [((await peerKey(peerUid)).key || {}).sigPub].filter(Boolean) : [];
      for (const pub of sp) {
        const vk = await S.importKey('raw', unb64(pub), SG, false, ['verify']);
        if (await S.verify(SH, vk, unb64(env.g), te.encode(sigBase(chatId, env)))) { ok = true; break; }
      }
    } catch {}
    const out = { p, ok };
    if (cacheId) dec.set(cacheId, out);
    return out;
  }

  /* ---------- файлы ---------- */
  async function encFile(blob) {
    const k = rnd(32), iv = rnd(12);
    const ck = await S.importKey('raw', k, 'AES-GCM', false, ['encrypt']);
    const ct = await S.encrypt({ name: 'AES-GCM', iv }, ck, await blob.arrayBuffer());
    return { blob: new Blob([ct], { type: 'application/octet-stream' }), info: { k: b64(k), iv: b64(iv), mime: blob.type || 'application/octet-stream', size: blob.size } };
  }
  async function decBytes(buf, info) {
    const ck = await S.importKey('raw', unb64(info.k), 'AES-GCM', false, ['decrypt']);
    return new Blob([await S.decrypt({ name: 'AES-GCM', iv: unb64(info.iv) }, ck, buf)], { type: info.mime || 'application/octet-stream' });
  }
  const files = new Map();   // id вложения -> Promise<blob: URL>
  const fileDone = new Map();
  function fileURL(mediaId, info) {
    if (!files.has(mediaId)) files.set(mediaId, (async () => {
      const r = await fetch('/api/app/chats/media/' + mediaId, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
      if (!r.ok) throw new Error('media_' + r.status);
      const u = URL.createObjectURL(await decBytes(await r.arrayBuffer(), info));
      fileDone.set(mediaId, u); return u;
    })().catch(e => { files.delete(mediaId); throw e; }));
    return files.get(mediaId);
  }
  const fileReady = id => fileDone.get(id) || null;
  const fileSet = (id, url) => { files.set(id, Promise.resolve(url)); fileDone.set(id, url); };

  /* ---------- код безопасности (сверить с собеседником) ---------- */
  async function safetyCode(peerUid) {
    const pk = (await peerKey(peerUid)).key; if (!pk || !K) return null;
    const parts = [[me, K.rec.encPub + K.rec.sigPub], [peerUid, pk.encPub + pk.sigPub]].sort((a, b) => a[0] < b[0] ? -1 : 1).map(x => x.join(':')).join('|');
    const h = new Uint8Array(await S.digest('SHA-512', te.encode(parts)));
    const out = [];
    for (let i = 0; i < 12; i++) out.push(String((((h[i * 4] << 24) | (h[i * 4 + 1] << 16) | (h[i * 4 + 2] << 8) | h[i * 4 + 3]) >>> 0) % 100000).padStart(5, '0'));
    return out;
  }

  /* ---------- код восстановления ---------- */
  const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // без похожих O/0, I/1
  const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  async function codeKey(code, salt, iter, usage) {
    const base = await S.importKey('raw', te.encode('hk-e2ee-backup|' + normCode(code)), 'PBKDF2', false, ['deriveKey']);
    return S.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
  }
  async function makeBackup() {
    if (state !== 'ready') throw new Error('not_ready');
    const bytes = rnd(24), code = [...bytes].map(b => ALPH[b & 31]).join('');
    const salt = rnd(16), iv = rnd(12), iter = 210000;
    const ct = await S.encrypt({ name: 'AES-GCM', iv }, await codeKey(code, salt, iter, 'encrypt'), te.encode(JSON.stringify(K.rec)));
    await api('PUT', '/app/e2ee/backup', { encPub: K.rec.encPub, backup: JSON.stringify({ v: 1, s: b64(salt), i: iter, iv: b64(iv), ct: b64(ct) }) });
    srv = { ...srv, hasBackup: true }; emit();
    return code.match(/.{4}/g).join('-');
  }
  async function restoreWithCode(code) {
    if (normCode(code).length !== 24) throw Object.assign(new Error('bad_code'), { code: 'bad_code' });
    const { backup } = await api('GET', '/app/e2ee/backup');
    const b = JSON.parse(backup);
    let rec;
    try { rec = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(b.iv) }, await codeKey(code, unb64(b.s), b.i, 'decrypt'), unb64(b.ct)))); }
    catch { throw Object.assign(new Error('bad_code'), { code: 'bad_code' }); }
    return finishRestore(rec);
  }
  async function finishRestore(rec) {
    const r = await api('GET', '/app/e2ee/me'); srv = r.key;
    if (!srv || srv.encPub !== rec.encPub) throw Object.assign(new Error('key_changed'), { code: 'key_changed' });
    await adopt(rec); dec.clear(); state = 'ready'; emit(); return true;
  }
  // Новый ключ вместо потерянного: прежние сообщения на этом устройстве не откроются, у собеседников появится отметка о смене ключа.
  async function resetKey() {
    const rec = await genRec();
    await api('PUT', '/app/e2ee/key', { encPub: rec.encPub, sigPub: rec.sigPub, replace: true });
    await adopt(rec); srv = { encPub: rec.encPub, sigPub: rec.sigPub, hasBackup: false }; dec.clear(); state = 'ready'; emit();
  }

  /* ---------- подключение нового устройства ---------- */
  const linkKey = async (priv, pubB64, usage) => {
    const pub = await S.importKey('raw', unb64(pubB64), EC, false, []);
    const hk = await S.importKey('raw', await S.deriveBits({ name: 'ECDH', public: pub }, priv, 256), 'HKDF', false, ['deriveKey']);
    return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(16), info: te.encode('hk-e2ee-link') }, hk, { name: 'AES-GCM', length: 256 }, false, [usage]);
  };
  // Короткий код из временного ключа нового устройства: одинаковый на обоих экранах — значит, ключ уходит именно ему.
  const linkCode = async pubB64 => { const h = new Uint8Array(await S.digest('SHA-256', unb64(pubB64))); return String(((h[0] << 16) | (h[1] << 8) | h[2]) % 1000000).padStart(6, '0').replace(/(\d{3})(\d{3})/, '$1 $2'); };
  const myLinks = new Set();
  // Новое устройство: попросить ключ. Возвращает { code, done: Promise, cancel }.
  async function requestLink() {
    const tmp = await S.generateKey(EC, true, ['deriveBits']);
    const pub = b64(await S.exportKey('raw', tmp.publicKey));
    const { id } = await api('POST', '/app/e2ee/link', { pub });
    myLinks.add(id);
    let stop = false;
    const done = (async () => {
      const until = Date.now() + 15 * 60e3;
      while (!stop && Date.now() < until) {
        await new Promise(r => setTimeout(r, 3000));
        let r; try { r = await api('GET', '/app/e2ee/link/' + id); } catch (e) { if (e.status === 404) throw Object.assign(new Error('declined'), { code: 'declined' }); continue; }
        if (!r.box) continue;
        const box = JSON.parse(r.box);
        const rec = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await linkKey(tmp.privateKey, box.e, 'decrypt'), unb64(box.ct))));
        return finishRestore(rec);
      }
      throw Object.assign(new Error('timeout'), { code: stop ? 'cancelled' : 'timeout' });
    })();
    return { code: await linkCode(pub), done, cancel: () => { stop = true; api('DELETE', '/app/e2ee/link/' + id).catch(() => {}); } };
  }
  // Подключённое устройство: запросы новых устройств (кроме своих).
  async function pendingLinks() {
    if (state !== 'ready') return [];
    const list = await api('GET', '/app/e2ee/link');
    return Promise.all(list.filter(l => !myLinks.has(l.id)).map(async l => ({ ...l, code: await linkCode(l.pub) })));
  }
  async function approveLink(l) {
    const eph = await S.generateKey(EC, true, ['deriveBits']), iv = rnd(12);
    const ct = await S.encrypt({ name: 'AES-GCM', iv }, await linkKey(eph.privateKey, l.pub, 'encrypt'), te.encode(JSON.stringify(K.rec)));
    await api('POST', '/app/e2ee/link/' + l.id, { box: JSON.stringify({ e: b64(await S.exportKey('raw', eph.publicKey)), iv: b64(iv), ct: b64(ct) }) });
  }
  const declineLink = l => api('DELETE', '/app/e2ee/link/' + l.id).catch(() => {});

  /* ---------- ожидающие отправки (у собеседника ещё нет ключа) ---------- */
  const outbox = {
    add: item => tx('outbox', 'readwrite', st => { st.put({ ...item, acct: acct(), id: item.id || 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), at: item.at || Date.now() }); }),
    list: sid => tx('outbox', 'readonly', st => st.getAll()).then(all => (all || []).filter(x => x.acct === acct() && (!sid || x.sid === sid)).sort((a, b) => a.at - b.at)),
    remove: id => tx('outbox', 'readwrite', st => { st.delete(id); }),
  };

  window.HKE2EE = {
    init, state: () => state, me: () => me, server: () => srv, on: f => { listeners.add(f); return () => listeners.delete(f); },
    peerKey, seal, open, encFile, fileURL, fileReady, fileSet, safetyCode,
    makeBackup, restoreWithCode, resetKey, requestLink, pendingLinks, approveLink, declineLink, outbox,
  };
})();
