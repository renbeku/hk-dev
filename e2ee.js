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
    const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: body === undefined ? { 'x-hk-csrf': '1' } : { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(e => { e.net = true; throw e; });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'http_' + r.status), { status: r.status, code: d.error });
    return d;
  };

  /* ---------- хранилище на устройстве ---------- */
  let dbP = null;
  const idb = () => dbP || (dbP = new Promise((ok, no) => {
    const r = indexedDB.open('hk-e2ee', 2);
    r.onupgradeneeded = () => {
      const d = r.result, has = n => d.objectStoreNames.contains(n);
      if (!has('keys')) d.createObjectStore('keys');
      if (!has('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
      if (!has('sessions')) d.createObjectStore('sessions');
      if (!has('msgs')) d.createObjectStore('msgs');
    };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const tx = (store, mode, fn) => idb().then(db => new Promise((ok, no) => {
    const t = db.transaction(store, mode), st = t.objectStore(store); let out;
    Promise.resolve(fn(st)).then(r => { out = r; });
    t.oncomplete = () => ok(out instanceof IDBRequest ? out.result : out); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
  }));
  const keyGet = a => tx('keys', 'readonly', st => st.get(a));
  const keyPut = (a, v) => tx('keys', 'readwrite', st => { st.put(v, a); });

  const rows = (store, pre) => idb().then(db => new Promise((ok, no) => {   // записи, чьё имя начинается с pre
    const res = [], t = db.transaction(store, 'readonly'), c = t.objectStore(store).openCursor();
    c.onsuccess = () => { const cur = c.result; if (!cur) return; if (String(cur.key).startsWith(pre)) res.push([String(cur.key), cur.value]); cur.continue(); };
    t.oncomplete = () => ok(res); t.onerror = () => no(t.error);
  }));

  /* ---------- чьё это хранилище ----------
     Всё на устройстве лежит под именем box. Раньше им был «@ник», но ник меняется и может достаться другому человеку. Теперь имя
     привязано к номеру аккаунта: 'at|номер' -> box. Прежние записи остаются под старым ником, новые аккаунты получают '#номер'. */
  let box = null;
  const at = () => { if (!box) throw err('e2ee_restore'); return box; };

  /* ---------- ключ аккаунта ---------- */
  let K = null;              // { rec, encPriv, sigPriv, olds: [{rec, encPriv}] }
  let me = null;             // мой id
  let srv = null;            // мой ключ на сервере (открытые части)
  let state = 'off';         // off | loading | ready | restore | unsupported | error
  let initP = null, initAcct = null, swept = null;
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
    for (const r of stored.olds || []) { try { olds.push({ rec: r, encPriv: await S.importKey('jwk', r.encPriv, EC, false, ['deriveBits']) }); } catch {} }
    K = { rec: stored.cur, encPriv, sigPriv, olds };
  }
  // Прежние ключи медцентра после смены (rotate) едут вместе с новым в коротком виде: { p: открытый, d: закрытый, s: ключ подписи }.
  const b64u = u8 => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const prevOpen = x => { const p = unb64(x.p); return { encPub: x.p, sigPub: x.s, encPriv: { kty: 'EC', crv: 'P-256', x: b64u(p.slice(1, 33)), y: b64u(p.slice(33, 65)), d: x.d, ext: true, key_ops: ['deriveBits'] } }; };
  // Сохранить ключ как текущий; прежний (если другой) остаётся для расшифровки старых сообщений.
  async function adopt(rec) {
    const a = at(), st = (await keyGet(a)) || { olds: [] };
    const olds = [];
    for (const r of [st.cur, ...(st.olds || []), ...(rec.prev || []).map(prevOpen)]) {
      if (r && r.encPub !== rec.encPub && !olds.some(x => x.encPub === r.encPub)) olds.push({ encPriv: r.encPriv, encPub: r.encPub, sigPub: r.sigPub });
    }
    const next = { cur: rec, olds: olds.slice(0, 40) };
    await keyPut(a, next); await keyPut('at|' + me, a); await use(next);
  }

  // Новый ключ сначала ложится на устройство (next) и только потом уходит на сервер. Закроют страницу между этими шагами, и он не пропадёт:
  // при следующем открытии сервер покажет, принят ли он.
  const stash = async rec => { const a = at(); await keyPut(a, { ...((await keyGet(a)) || { olds: [] }), next: rec }); await keyPut('at|' + me, a); };

  // Закрытый ключ в записи и вправду от её открытого ключа.
  async function keyWorks(rec) {
    try {
      const [encPriv, sigPriv] = await loadPriv(rec), e = await S.generateKey(EC, true, ['deriveBits']), msg = b64(rnd(32));
      const x = await S.deriveBits({ name: 'ECDH', public: e.publicKey }, encPriv, 256);
      const y = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', unb64(rec.encPub), EC, false, []) }, e.privateKey, 256);
      return b64(x) === b64(y) && await verifyStr(rec.sigPub, msg, b64(await S.sign(SH, sigPriv, te.encode(msg))));
    } catch { return false; }
  }
  // Найти на устройстве хранилище этого аккаунта, если его ещё не искали. На одном телефоне бывают ключи разных людей, поэтому
  // одного совпадения ника мало: нужна подпись устройства с номером аккаунта, а если устройства нет, действующий ключ аккаунта.
  const devAt = async name => { try { return JSON.parse(td.decode(await openWith(await keyGet(name + '|lk'), await keyGet(name + '|dev')))); } catch { return null; } };
  const devMine = dev => verifyStr(dev.acctPub, `hk-dev|${me}|${dev.id}|${dev.ik.pub}`, dev.cert);
  async function findBox() {
    const known = await keyGet('at|' + me); if (known) return known;
    const list = (await rows('keys', '@')).filter(([, v]) => v && v.cur && v.cur.sigPub), own = [];
    const chain = list.length && srv ? (await api('GET', '/app/e2ee/keys/' + me)).chain : [];
    for (const [name, st] of list) {
      const same = k => k.encPub === st.cur.encPub && k.sigPub === st.cur.sigPub;
      if (!(await keyWorks(st.cur))) continue;
      const hit = !!srv && (same(srv) || !!(await walk(me, same, srv, chain)));
      const dev = await devAt(name);
      // Ключ устройства мог смениться раньше ключа аккаунта (см. rekeyed), поэтому подходит и действующий ключ с сервера.
      const mine = dev && [st.cur.sigPub, hit && srv.sigPub].includes(dev.acctPub) ? await devMine(dev) : hit;
      if (mine) own.push({ name, st, hit });
    }
    if (!own.length) return '#' + me;
    const now = acct();
    own.sort((x, y) => (y.hit - x.hit) || ((y.name === now) - (x.name === now)));
    for (const o of own.slice(1)) await merge(own[0].name, o.name);
    // Ник сменили при открытом приложении: прежняя версия до перезапуска сохраняла новые сообщения под новым ником, без самого ключа.
    const sigs = own.flatMap(o => [o.st.cur, ...(o.st.olds || [])].map(r => r.sigPub));
    for (const [k] of await rows('keys', '@')) {
      const name = k.slice(0, -4); if (!k.endsWith('|dev') || list.some(([n]) => n === name)) continue;
      const dev = await devAt(name); if (dev && sigs.includes(dev.acctPub) && await devMine(dev)) await merge(own[0].name, name);
    }
    await keyPut('at|' + me, own[0].name);
    return own[0].name;
  }
  // После смены ника человек мог уже создать новый ключ или войти кодом: переписка тогда лежит под двумя именами. Собираем в одно.
  async function merge(to, from) {
    const lkTo = await keyGet(to + '|lk') || await S.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), lkFrom = await keyGet(from + '|lk');
    const a = await keyGet(to), b = await keyGet(from), olds = [...(a.olds || [])];
    for (const r of b ? [b.cur, ...(b.olds || [])] : []) if (r.encPub !== a.cur.encPub && !olds.some(x => x.encPub === r.encPub)) olds.push({ encPriv: r.encPriv, encPub: r.encPub, sigPub: r.sigPub });
    const have = new Set((await rows('msgs', to + '|')).map(([k]) => k)), old = await rows('msgs', from + '|'), put = [];
    for (const [k, v] of old) {
      const id = to + k.slice(from.length); if (have.has(id)) continue;
      try { put.push([id, { v: await sealWith(lkTo, await openWith(lkFrom, v.v)), sid: v.sid, a: to }]); } catch {}
    }
    const seen = await rows('keys', from + '|v1|'), sess = await rows('sessions', from + '|');
    // То же устройство: его сессии под обоими именами настоящие, новые важнее. Сессии другого устройства здесь уже не нужны.
    const dTo = await devAt(to), dFrom = await devAt(from), same = !!dTo && !!dFrom && dTo.id === dFrom.id, sessPut = [];
    const listOf = async (k, v) => { try { return JSON.parse(td.decode(await openWith(k, v))); } catch { return []; } };
    if (same) for (const [k, v] of sess) {
      const id = to + k.slice(from.length), was = await tx('sessions', 'readonly', st => st.get(id));
      sessPut.push([id, await sealWith(lkTo, te.encode(JSON.stringify([...await listOf(lkFrom, v), ...(was ? await listOf(lkTo, was) : [])].slice(0, 5))))]);
    }
    const devPut = same ? await sealWith(lkTo, te.encode(JSON.stringify(dFrom))) : null;
    const wait = (await tx('outbox', 'readonly', st => st.getAll()) || []).filter(x => x.acct === from);
    // Запомненные ключи собеседников: прежний важнее, если новый не подтверждён человеком. Иначе подмена при смене ника прошла бы незаметно.
    const pins = n => JSON.parse(localStorage.getItem('hk_e2ee_pins:' + n) || '{}'), P = pins(to);
    for (const [uid, p] of Object.entries(pins(from))) {
      const cur = P[uid], sig = typeof p === 'string' ? null : p.sigPub;
      if (!cur || typeof cur === 'string' || !(cur.sigPub === sig || (cur.olds || []).includes(sig))) P[uid] = p;
    }
    localStorage.setItem('hk_e2ee_pins:' + to, JSON.stringify(P));
    await txm(['keys', 'msgs', 'sessions', 'outbox'], 'readwrite', s => {
      s.keys.put(lkTo, to + '|lk'); s.keys.put({ cur: a.cur, olds: olds.slice(0, 40) }, to);
      for (const [k, v] of seen) { s.keys.put(v, to + k.slice(from.length)); s.keys.delete(k); }
      for (const [id, v] of put) s.msgs.put(v, id);
      for (const [id, v] of sessPut) s.sessions.put(v, id);
      if (devPut) s.keys.put(devPut, to + '|dev');
      for (const x of wait) s.outbox.put({ ...x, acct: to });
      for (const [k] of old) s.msgs.delete(k);
      for (const [k] of sess) s.sessions.delete(k);
      for (const k of [from, from + '|dev', from + '|lk']) s.keys.delete(k);
    });
    localStorage.removeItem('hk_e2ee_pins:' + from);
  }

  const reset = () => { K = null; me = null; srv = null; DEV = null; box = null; LK = null; full = false; lostBackup = false; hq = []; peers.clear(); devs.clear(); mcache.clear(); histTried.clear(), histNow.clear(); docKeys.clear(); };
  function init(force) {
    const a = acct();
    if (!a.startsWith('@')) { state = 'off'; initP = null; initAcct = null; reset(); return Promise.resolve(state); }
    if (!S || !window.indexedDB) { state = 'unsupported'; return Promise.resolve(state); }
    if (initP && initAcct === a && !force) return initP.then(() => state);   // состояние могло смениться (восстановление, новый ключ)
    if (initAcct !== a) reset();
    initAcct = a; state = 'loading';
    return initP = (async () => {
      const r = await api('GET', '/app/e2ee/me');
      if (initAcct !== a) return state;   // за это время вошли в другой аккаунт
      if (me && me !== r.userId) reset();
      me = r.userId; srv = r.key;
      const name = box || await findBox(); if (initAcct !== a) return state;
      box = name;
      let st = await keyGet(box);
      const nx = st && st.next;
      if (nx && srv && srv.encPub === nx.encPub && srv.sigPub === nx.sigPub) { await adopt(nx); st = await keyGet(box); }
      if (st && st.cur && srv && srv.encPub === st.cur.encPub && srv.sigPub === st.cur.sigPub) { await use(st); state = 'ready'; }
      else if (!srv) {
        const rec = (st && (st.next || st.cur)) || await genRec();
        if (!st || !st.cur) await stash(rec);
        try { await api('PUT', '/app/e2ee/key', { encPub: rec.encPub, sigPub: rec.sigPub }); }
        catch (e) { if (e.code === 'key_exists') { initP = null; return init(true); } throw e; }
        await adopt(rec); srv = { encPub: rec.encPub, sigPub: rec.sigPub, hasBackup: false }; state = 'ready';
      } else { if (st && st.cur) await use(st); state = await takeRekey() ? 'ready' : 'restore'; }   // ключ аккаунта есть, но на этом устройстве его нет (или он устарел)
      if (state === 'ready') { await ensureDevice().catch(() => {}); if (r.rotate && state === 'ready') await rotate().catch(() => {}); }   // без устройства — прежняя схема, сообщения всё равно шифруются
      if (state === 'ready' && swept !== a) { swept = a; setTimeout(() => { if (initAcct === a && state === 'ready') gather().catch(() => {}); }, 8000); }   // один раз за запуск, когда экран уже показан
      emit(); return state;
    })().catch(() => { if (initAcct !== a) return state; initP = null; state = 'error'; emit(); return state; });
  }

  /* ---------- ключи собеседников ----------
     Ключ собеседника запоминается при первой встрече (pin). Если сервер потом присылает другой, он не принимается сам:
     changed = true, отправка остановлена, пока человек не подтвердит новый ключ (trustPeer). Это состояние переживает перезапуск.
     Запись: { encPub, sigPub, olds: прежние подтверждённые ключи подписи, v2: у собеседника уже были устройства }.
     Старый формат — строка с отпечатком; при совпадении она сама превращается в запись. */
  const peers = new Map();   // uid -> { key, changed, at }
  const err = code => Object.assign(new Error(code), { code });
  const pinKey = () => 'hk_e2ee_pins:' + at();
  const fpOf = k => k ? k.encPub.slice(-24) + k.sigPub.slice(-24) : '';
  const pinsAll = () => JSON.parse(localStorage.getItem(pinKey()) || '{}');
  const pinOf = uid => pinsAll()[uid] || null;
  const pinSet = (uid, v) => { const all = pinsAll(); all[uid] = v; localStorage.setItem(pinKey(), JSON.stringify(all)); };
  const pinSame = (pin, key) => typeof pin === 'string' ? pin === fpOf(key) : pin.encPub === key.encPub && pin.sigPub === key.sigPub;
  async function peerKey(uid, fresh) {
    let c = peers.get(uid);
    if (!c || fresh || Date.now() - c.at >= 60e3) {
      const r = await api('GET', '/app/e2ee/keys/' + uid); c = { key: r.key, at: Date.now() }; peers.set(uid, c);
      const old = pinOf(uid);
      if (r.key && old && !pinSame(old, r.key)) await follow(uid, r.key, r.chain);
    }
    const pin = pinOf(uid);
    c.rotatedAt = (pin && pin.rotAt) || null;
    if (c.key && (!pin || (typeof pin === 'string' && pinSame(pin, c.key)))) pinSet(uid, { encPub: c.key.encPub, sigPub: c.key.sigPub, olds: [] });
    c.changed = !!(c.key && pin && !pinSame(pin, c.key));
    return c;
  }
  // Медцентр сменил ключ (уволен сотрудник) и подписал новый прежним. Цепочку подписей от известного здесь ключа до присланного
  // проверяет телефон: сошлась — новый ключ принимается сам, нет — решает человек (changed). Прежний ключ больше не действует.
  const rotBase = (uid, r) => ['hk-rotate', uid, r.oldEnc, r.oldSig, r.newEnc, r.newSig].join('|');
  async function walk(uid, same, key, chain) {   // ключи подписи, которые сменились по пути, или null
    const past = []; let hop = null;
    for (const r of Array.isArray(chain) ? chain : []) {
      const from = { encPub: r.oldEnc, sigPub: r.oldSig };
      if (!(hop ? hop.encPub === from.encPub && hop.sigPub === from.sigPub : same(from))) continue;
      if (!(await verifyStr(r.oldSig, rotBase(uid, r), r.proof))) continue;
      past.unshift(r.oldSig); hop = { encPub: r.newEnc, sigPub: r.newSig };
      if (hop.encPub === key.encPub && hop.sigPub === key.sigPub) return past;
    }
    return null;
  }
  async function follow(uid, key, chain) {
    const pin = pinOf(uid), past = await walk(uid, k => pinSame(pin, k), key, chain);
    if (!past) return;
    const p = typeof pin === 'object' ? pin : {}, add = (a, n) => [...new Set([...past, ...(a || [])])].slice(0, n);
    // rot — ключи, снятые такой сменой: ими ещё могут быть подписаны сообщения, отправленные до неё.
    pinSet(uid, { encPub: key.encPub, sigPub: key.sigPub, olds: add(p.olds, 15), rot: add(p.rot, 15), rotAt: Date.now(), ...(p.v2 ? { v2: true } : {}) });
    devs.delete(uid);
  }
  // Принять новый ключ собеседника. key — тот, для которого человек видел код безопасности: если сервер успел прислать другой, отказ.
  async function trustPeer(uid, key) {
    const c = await peerKey(uid, true), pin = pinOf(uid);
    if (!c.key || !key || c.key.encPub !== key.encPub || c.key.sigPub !== key.sigPub) throw err('key_changed');
    if (!c.changed) return;
    const olds = [pin.sigPub, ...(pin.olds || [])].filter(x => x && x !== c.key.sigPub).slice(0, 5);
    pinSet(uid, { encPub: c.key.encPub, sigPub: c.key.sigPub, olds, ...(pin.v2 ? { v2: true } : {}) });
    peers.delete(uid); devs.delete(uid);
  }
  // Ключ подписи, которому здесь доверяют: мой или подтверждённый ключ собеседника (не тот, что прислал сервер после смены).
  async function sigOf(uid, fresh) {
    if (uid === me) return K.rec.sigPub;
    const c = await peerKey(uid, fresh);
    return (c.changed ? pinOf(uid) : c.key || {}).sigPub || null;
  }
  // У собеседника есть устройства с прямой секретностью: к старой схеме (v1) с ним больше не возвращаемся.
  const markV2 = uid => { const pin = pinOf(uid); if (pin && typeof pin === 'object' && !pin.v2) pinSet(uid, { ...pin, v2: true }); };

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
  // Расшифровать. Возвращает { p: содержимое, by: кто на самом деле зашифровал } или бросает ошибку:
  // no_key — нет ключа на этом устройстве; forged — подпись неверна или это повтор другого сообщения;
  // peer_key_pending — подписано новым ключом собеседника, который здесь ещё не подтвердили.
  async function open(chatId, encStr, peerUid, cacheId) {
    if (!K) throw new Error('no_key');
    const env = JSON.parse(encStr);
    if (cacheId) { const r = await recGet(cacheId); if (r) return { p: r.p, by: r.f || env.s }; }
    if (env.v === 2) return open2(chatId, env, peerUid, cacheId);
    const mine = env.w && env.w[me];
    if (!mine) throw new Error('not_for_me');
    const raw = unb64(mine), eB = unb64(env.e);
    let k = null;
    for (const cand of [K, ...K.olds]) {
      try { const wk = await wrapKey(cand.encPriv, env.e, eB, me, 'decrypt'); k = new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, wk, raw.slice(12))); break; } catch {}
    }
    if (!k) throw new Error('no_key');
    const ck = await S.importKey('raw', k, 'AES-GCM', false, ['decrypt']);
    const p = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: AD(chatId) }, ck, unb64(env.ct))));
    // Подпись: подписать мог только я или собеседник этой переписки, и только ключом, которому здесь доверяют.
    const signed = async pub => { try { return !!pub && await S.verify(SH, await S.importKey('raw', unb64(pub), SG, false, ['verify']), unb64(env.g), te.encode(sigBase(chatId, env))); } catch { return false; } };
    let sigs = [], pending = null;
    if (env.s === me) sigs = [K.rec.sigPub, ...K.olds.map(o => o.rec.sigPub)];
    else if (env.s === peerUid) {
      const c = await peerKey(peerUid), pin = pinOf(peerUid) || {};
      sigs = [pin.sigPub, ...(pin.olds || [])]; if (c.changed) pending = c.key.sigPub;
    }
    let ok = false;
    for (const pub of sigs) if (await signed(pub)) { ok = true; break; }
    if (!ok) throw err(await signed(pending) ? 'peer_key_pending' : 'forged');
    if (cacheId) {
      // Одноразовый ключ e входит в подпись: то же содержимое под другим id сообщения — повтор, который подставил сервер.
      const seen = at() + '|v1|' + env.e, first = await keyGet(seen);
      if (first && first !== cacheId) throw err('forged');
      if (!first) await keyPut(seen, cacheId);
      await keep(cacheId, chatId, p, false, env.s);
    }
    return { p, by: env.s };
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

  /* ---------- «Мои документы»: шифруются ключом аккаунта, прочитать может только сам владелец ---------- */
  // Конверт: { v, e: одноразовый открытый ключ, w: ключ файла, упакованный для меня, iv: файла, miv/m: имя, тип и размер }.
  const DAD = te.encode('hkdoc1'), DMAD = te.encode('hkdoc1|meta');
  async function sealDoc(blob, name) {
    if (state !== 'ready' || !K) throw Object.assign(new Error('e2ee_not_ready'), { code: 'e2ee_restore' });
    const k = rnd(32), iv = rnd(12), miv = rnd(12);
    const ck = await S.importKey('raw', k, 'AES-GCM', false, ['encrypt']);
    const ct = await S.encrypt({ name: 'AES-GCM', iv, additionalData: DAD }, ck, await blob.arrayBuffer());
    const m = await S.encrypt({ name: 'AES-GCM', iv: miv, additionalData: DMAD }, ck, te.encode(JSON.stringify({ name: String(name || 'file').slice(0, 200), mime: blob.type || 'application/octet-stream', size: blob.size })));
    const eph = await S.generateKey(EC, true, ['deriveBits']);
    const e = new Uint8Array(await S.exportKey('raw', eph.publicKey));
    const wk = await wrapKey(eph.privateKey, K.rec.encPub, e, me, 'encrypt'), wiv = rnd(12);
    const w = b64(cat(wiv, new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: wiv }, wk, k))));
    return { blob: new Blob([ct], { type: 'application/octet-stream' }), env: JSON.stringify({ v: 1, e: b64(e), w, iv: b64(iv), miv: b64(miv), m: b64(m) }) };
  }
  const docKeys = new Map();   // конверт -> ключ файла
  async function docKey(envStr) {
    if (docKeys.has(envStr)) return docKeys.get(envStr);
    if (!K) throw new Error('no_key');
    const env = JSON.parse(envStr), raw = unb64(env.w), eB = unb64(env.e);
    for (const cand of [K, ...K.olds]) {
      try {
        const wk = await wrapKey(cand.encPriv, env.e, eB, me, 'decrypt');
        const ck = await S.importKey('raw', new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, wk, raw.slice(12))), 'AES-GCM', false, ['decrypt']);
        const out = { ck, env }; docKeys.set(envStr, out); return out;
      } catch {}
    }
    throw new Error('no_key');
  }
  async function docMeta(envStr) {
    const { ck, env } = await docKey(envStr);
    return JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(env.miv), additionalData: DMAD }, ck, unb64(env.m))));
  }
  async function openDoc(envStr, buf) {
    const { ck, env } = await docKey(envStr), meta = await docMeta(envStr);
    return new Blob([await S.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: DAD }, ck, buf)], { type: meta.mime || 'application/octet-stream' });
  }

  /* ---------- результаты анализов ----------
     Лаборатория шифрует файл на своём компьютере (clinic/result-keys.mjs): ключ файла упакован для ключа HKS пациента и отдельно для лаборатории.
     Подписывает она отдельным ключом результатов. Какие ключи результатов настоящие, говорит список st, подписанный ключом HKS лаборатории:
     пациент верит только ему и ключу лаборатории, который запомнил (peerKey), а не серверу. Тексты подписей общие для кабинета и приложения. */
  const sha = async x => b64(await S.digest('SHA-256', typeof x === 'string' ? te.encode(x) : x));
  const RES = {
    // st: { n, keys: [{ n, sig: ключ подписи, copy: отпечаток ключа копий лаборатории }], members: [номера сотрудников], signer, proof }
    keys: (lab, st) => ['hk-res', 'keys', lab, st.signer, st.n, st.keys.map(k => [k.n, k.sig, k.copy].join(':')).join(','), [...st.members].sort().join(',')].join('|'),
    // r: { id, appt, v, prev, n, at, tests: [[номер, название]], env, hash: отпечаток шифра }
    file: async (lab, patient, r) => ['hk-res', 'file', lab, patient, r.appt, r.id, r.v, r.prev || '', r.n, r.at, await sha(JSON.stringify(r.tests)), r.hash, await sha(r.env)].join('|'),
    // s: { reason, n, at }
    stop: (lab, id, s) => ['hk-res', 'stop', lab, id, s.reason, s.n, s.at].join('|'),
    // Файл открывается на нашем адресе, поэтому страницей (text/html и подобным) он быть не может, что бы ни стояло в описании.
    mime: m => /^(application\/pdf|image\/(jpeg|png))$/.test(m) ? m : 'application/octet-stream',
    ad: id => 'hk-res|data|' + id, meta: id => 'hk-res|meta|' + id,
  };
  async function openWithAd(ck, iv, data, ad) { return S.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: te.encode(ad) }, ck, data); }
  const resAt = () => 'hk_e2ee_res:' + at();
  // Ключи результатов лаборатории, которым можно верить: Map(номер -> ключ подписи). Ошибка res_key_changed: ключ лаборатории сменился без подписи прежним.
  async function resultKeys(lab, st, gone, chain) {
    if (!st || !Array.isArray(st.keys) || !Array.isArray(st.members)) throw err('res_forged');
    let c = gone ? null : await peerKey(lab);
    if (c && c.key && c.key.sigPub !== st.signer) c = await peerKey(lab, true);   // ключ могли сменить минуту назад
    const pin = pinOf(lab);
    if (c && c.changed) throw err('res_key_changed');
    // Лаборатории в HealKap уже нет: сверяем с ключом, который запомнили (смену принимаем по подписям), а если не встречались, верим первому и запоминаем его.
    let trusted = c && c.key && c.key.sigPub;
    if (gone) {
      trusted = pin && typeof pin === 'object' ? pin.sigPub : !pin || pin.slice(-24) === st.signer.slice(-24) ? st.signer : null;   // старая запись о ключе: только его конец
      const last = trusted && trusted !== st.signer && (Array.isArray(chain) ? chain : []).find(r => r.newSig === st.signer);
      if (last && await walk(lab, k => k.sigPub === pin.sigPub, { encPub: last.newEnc, sigPub: last.newSig }, chain)) { trusted = st.signer; pinSet(lab, { ...pin, encPub: last.newEnc, sigPub: last.newSig, olds: [pin.sigPub, ...(pin.olds || [])].slice(0, 15) }); }
      if (!pin && await verifyStr(st.signer, RES.keys(lab, st), st.proof)) pinSet(lab, { encPub: '', sigPub: st.signer, olds: [] });
    }
    if (!trusted) throw err('res_forged');
    if (st.signer !== trusted) throw err('res_key_wait');   // лаборатория сменила ключ, а список ещё не подписала заново
    if (!(await verifyStr(trusted, RES.keys(lab, st), st.proof))) throw err('res_forged');
    // Ключи из прежних проверенных списков остаются: лаборатория могла потерять всё и начать список заново, а старые файлы у пациента открываются.
    const all = JSON.parse(localStorage.getItem(resAt()) || '{}'), was = all[lab] || {};
    for (const k of st.keys) { if (was[k.n] && was[k.n] !== k.sig) throw err('res_forged'); was[k.n] = k.sig; }
    localStorage.setItem(resAt(), JSON.stringify({ ...all, [lab]: was }));
    return new Map(Object.entries(was).map(([n, sig]) => [+n, sig]));
  }
  // Владелец лаборатории подписывает список ключей результатов ключом HKS лаборатории.
  async function signResultKeys(st) {
    await syncKey(); if (state !== 'ready' || !K) throw err('e2ee_restore');
    const full = { ...st, signer: K.rec.sigPub }; return { ...full, proof: await signStr(RES.keys(me, full)) };
  }
  // Свой ли это список: 'now' (подписан нынешним ключом лаборатории), 'old' (одним из прежних) или ''.
  const myResultKeys = async st => { const by = !K ? '' : st.signer === K.rec.sigPub ? 'now' : K.olds.some(o => o.rec.sigPub === st.signer) ? 'old' : ''; return by && await verifyStr(st.signer, RES.keys(me, st), st.proof) ? by : ''; };
  // Проверить строку результата и, если дан шифр, отпечаток файла. Отозванный: { stop: true } только с верной подписью отзыва.
  async function checkResult(r, keys, buf) {
    // Номера ключа в списке нет: лаборатория начала список заново, а этот телефон прежнего списка не видел.
    if (!keys.has(r.stop ? r.stop.n : r.n)) throw err('res_key_gone');
    if (r.stop) { const sig = keys.get(r.stop.n); if (!sig || !(await verifyStr(sig, RES.stop(r.lab, r.id, r.stop), r.stop.sig))) throw err('res_forged'); return { stop: true }; }
    const sig = keys.get(r.n);
    if (!sig || !(await verifyStr(sig, await RES.file(r.lab, me, r), r.sig))) throw err('res_forged');
    if (buf && await sha(buf) !== r.hash) throw err('res_forged');
    return { ok: true };
  }
  // Что показать в списке: Map(id -> 'stop' | 'next' (заменён) | 'ok' | код ошибки). «Заменён» ставим по проверенной подписи новой строки, а не со слов сервера.
  async function resultStates(items, labs) {
    const keys = {}, out = new Map();
    for (const r of items) {
      const g = labs[r.lab];
      try { keys[r.lab] = keys[r.lab] || resultKeys(r.lab, g.st, g.gone, g.chain); out.set(r.id, (await checkResult(r, await keys[r.lab])).stop ? 'stop' : 'ok'); } catch (e) { out.set(r.id, e.code || 'res_forged'); }
    }
    for (const r of items) if (r.prev && out.get(r.id) === 'ok' && out.get(r.prev) === 'ok') out.set(r.prev, 'next');
    return out;
  }
  // Код моего ключа: его называют лаборатории, когда она переспрашивает после смены телефона.
  async function resultCode() { if (!K) return ''; const h = new Uint8Array(await S.digest('SHA-256', te.encode(`hk-res|code|${K.rec.encPub}|${K.rec.sigPub}`))); return Array.from({ length: 6 }, (_, i) => String(((h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2]) % 10000).padStart(4, '0')).join(' '); }
  async function resultKey(r) {
    if (!K) throw err('e2ee_restore');
    const env = JSON.parse(r.env), raw = unb64(env.w), eB = unb64(env.e);
    for (const cand of [K, ...K.olds]) {
      try {
        const wk = await wrapKey(cand.encPriv, env.e, eB, me, 'decrypt');
        return { env, ck: await S.importKey('raw', new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, wk, raw.slice(12))), 'AES-GCM', false, ['decrypt']) };
      } catch {}
    }
    throw err('res_no_key');   // пациент создал новый ключ: лаборатория отправляет файл ещё раз
  }
  async function resultMeta(r) { const { env, ck } = await resultKey(r); return JSON.parse(td.decode(await openWithAd(ck, env.miv, unb64(env.m), RES.meta(r.id)))); }
  async function openResult(r, st, buf) {
    if ((await checkResult(r, await resultKeys(r.lab, st, r.gone, r.chain), buf)).stop) throw err('res_stopped');
    const { env, ck } = await resultKey(r), meta = await resultMeta(r);
    return { meta, blob: new Blob([await openWithAd(ck, env.iv, buf, RES.ad(r.id))], { type: RES.mime(meta.mime) }) };
  }

  /* ---------- код безопасности (сверить с собеседником) ---------- */
  async function safetyCode(peerUid, key) {
    const pk = key || (await peerKey(peerUid)).key; if (!pk || !K) return null;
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
    await syncKey();
    if (state !== 'ready') throw new Error('not_ready');
    const firstHk = !K.rec.hk;
    if (firstHk) await adopt({ ...K.rec, hk: b64(rnd(32)) });   // ключ резервной копии истории едет вместе с ключом аккаунта
    const bytes = rnd(24), code = [...bytes].map(b => ALPH[b & 31]).join('');
    const salt = rnd(16), iv = rnd(12), iter = 210000;
    const ct = await S.encrypt({ name: 'AES-GCM', iv }, await codeKey(code, salt, iter, 'encrypt'), te.encode(JSON.stringify(K.rec)));
    await api('PUT', '/app/e2ee/backup', { encPub: K.rec.encPub, backup: JSON.stringify({ v: 1, s: b64(salt), i: iter, iv: b64(iv), ct: b64(ct) }) });
    srv = { ...srv, hasBackup: true }; emit();
    msgAll().then(all => all.forEach(x => histQueue(x.i, x.s, x.p, x.f))).catch(() => {});   // то, что уже есть на устройстве
    return code.match(/.{4}/g).join(' ');   // группы через пробел (без дефисов); при вводе разделители отбрасываются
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
    await adopt(rec); devs.clear(); histTried.clear(), histNow.clear(); state = 'ready';
    await ensureDevice().catch(() => {});
    emit(); return true;
  }
  // Новый ключ вместо потерянного: прежние сообщения на этом устройстве не откроются, у собеседников появится отметка о смене ключа.
  async function resetKey() {
    const rec = await genRec();
    await stash(rec);
    await api('PUT', '/app/e2ee/key', { encPub: rec.encPub, sigPub: rec.sigPub, replace: true });
    await adopt(rec); srv = { ...srv, encPub: rec.encPub, sigPub: rec.sigPub, hasBackup: false, due: false }; devs.clear(); state = 'ready';
    await ensureDevice().catch(() => {});
    emit();
  }

  /* ---------- подключение нового устройства ---------- */
  const linkKey = async (priv, pubB64, usage) => {
    const pub = await S.importKey('raw', unb64(pubB64), EC, false, []);
    const hk = await S.importKey('raw', await S.deriveBits({ name: 'ECDH', public: pub }, priv, 256), 'HKDF', false, ['deriveKey']);
    return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(16), info: te.encode('hk-e2ee-link') }, hk, { name: 'AES-GCM', length: 256 }, false, [usage]);
  };
  // Код подключения: 20 цифр из временного ключа нового устройства. Одинаковый на обоих экранах — значит, ключ уходит именно ему.
  // Сервер мог бы подставить свой ключ и подбирать ключи, пока код не совпадёт. Поэтому код длинный (10^20 вариантов),
  // считается медленно (PBKDF2) и зависит от аккаунта: заранее таблицу кодов не подготовить.
  const LINK_ROUNDS = 300000;
  const linkCodes = new Map();   // ключ -> код: список запросов опрашивается часто, считаем один раз
  const linkCode = pubB64 => {
    const k = me + '|' + pubB64;
    if (!linkCodes.has(k)) {
      const p = (async () => {
        const base = await S.importKey('raw', unb64(pubB64), 'PBKDF2', false, ['deriveBits']);
        const h = new Uint8Array(await S.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('hk-e2ee-link-code|' + me), iterations: LINK_ROUNDS }, base, 256));
        const n = h.reduce((a, x) => (a << 8n) | BigInt(x), 0n) % 10n ** 20n;
        return String(n).padStart(20, '0').replace(/(\d{4})(?=\d)/g, '$1 ');
      })();
      linkCodes.set(k, p); p.catch(() => linkCodes.delete(k));
    }
    return linkCodes.get(k);
  };
  const myLinks = new Set();
  /* Новое устройство просит переписку у прежнего. Запрос вместе с временным ключом лежит на устройстве (link), пока всё не перенесено:
     пропала связь или закрыли приложение, и перенос продолжится с того же места (resumeLink). Подключённое устройство может попросить
     переписку ещё раз тем же путём: ключ у него уже есть, приходят только недостающие сообщения.
     Задание: { code, done, cancel, now: { n, all, off }, on }. all === null: прежнее устройство ещё не ответило, off: нет связи. */
  const linkKeyName = () => at() + '|link';
  let linkJob = null;
  const pause = ms => new Promise(r => setTimeout(r, ms));
  async function requestLink() {
    if (linkJob) await linkJob.cancel();
    const own = at(), tmp = await S.generateKey(EC, true, ['deriveBits']);
    const pub = b64(await S.exportKey('raw', tmp.publicKey));
    const { id } = await api('POST', '/app/e2ee/link', { pub });
    const L = { id, pub, priv: await S.exportKey('jwk', tmp.privateKey), at: Date.now(), n: 0 };
    await tx('keys', 'readwrite', st => { st.put(L, own + '|link'); });
    return startLink(L, own);
  }
  // После запуска: продолжить прерванный перенос. null: продолжать нечего.
  async function resumeLink() {
    if (linkJob) return linkJob;
    if (!box || !['ready', 'restore'].includes(state)) return null;
    const own = at(), L = await keyGet(linkKeyName());
    return linkJob || (L && box === own ? startLink(L, own) : null);
  }
  async function startLink(L, own) {
    myLinks.add(L.id);
    let stop = false;
    const url = '/app/e2ee/link/' + L.id, here = () => { if (stop || box !== own) throw err('cancelled'); };
    const job = { code: '', now: { n: L.n, all: L.all == null ? null : L.all, off: false }, on: null };
    const show = v => { Object.assign(job.now, v); if (job.on) try { job.on(job.now); } catch {} };
    const drop = () => tx('keys', 'readwrite', st => { st.delete(own + '|link'); });
    // Пропала связь или сервер занят: ждать и пробовать снова. Остальные ошибки решает вызвавший.
    const keepTrying = async (fn, ms) => {
      for (let i = 0; ; i++) {
        here();
        try { const r = await slow(fn(), ms); if (job.now.off) show({ off: false }); return r; }
        catch (e) { if (!(e.net || e.code === 'timeout' || e.status === 429 || e.status >= 500)) throw e; if (i > 0) show({ off: true }); }
        await pause(Math.min(1000 * 2 ** i, 15000));
      }
    };
    const run = async () => {
      const tmp = await S.importKey('jwk', L.priv, EC, false, ['deriveBits']);
      let r;
      while (!(r = await keepTrying(() => api('GET', url))).box) await pause(3000);
      here();
      const box1 = JSON.parse(r.box), lk = await linkKey(tmp, box1.e, 'decrypt');
      const rec = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(box1.iv) }, lk, unb64(box1.ct))));
      L.all = r.parts || 0; await keyPut(own + '|link', L); show({ n: L.n, all: L.all });
      // Сначала ключ: с этой минуты новые сообщения шифруют и для этого устройства. Открытой переписка считается, когда перенесено всё.
      if (state !== 'ready') await keepTrying(() => finishRestore(rec), 120e3);
      else if (rec.encPub === K.rec.encPub && rec.hk && !K.rec.hk) await adopt({ ...K.rec, hk: rec.hk, hks: rec.hks });
      show({});   // ключ уже действует: открытый чат может показать, что письма ещё загружаются
      // переписка со старого устройства (её уже не расшифровать с сервера: ключи сообщений одноразовые)
      while (L.n < L.all) {
        const i = L.n, raw = unb64((await keepTrying(() => api('GET', `${url}/part/${i}`), 120e3)).blob); here();
        const list = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: te.encode('hk-part|' + i) }, lk, raw.slice(12))));
        for (const x of list) { here(); if (!(await tx('msgs', 'readonly', st => st.get(own + '|' + x.i)))) await keep(x.i, x.s, x.p, true, x.f || null); }
        mcache.clear(); L.n = i + 1; await keyPut(own + '|link', L); show({ n: L.n });
      }
      await drop(); api('DELETE', url).catch(() => {});
      return true;
    };
    job.done = run().catch(async e => {
      if (e.status === 404) {
        // Перенос закончило другое окно этого же браузера.
        if (box === own && !(await keyGet(own + '|link'))) { if (state !== 'ready') { initP = null; await init(true); } if (state === 'ready') { mcache.clear(); return true; } }
        await drop(); throw err(L.all != null ? 'link_lost' : Date.now() - L.at > 14 * 60e3 ? 'timeout' : 'declined');
      }
      if (e.code === 'key_changed') await drop();
      throw e.code ? e : err('link_lost');
    }).finally(() => { if (linkJob === job) linkJob = null; });
    job.done.catch(() => {});   // окно могли закрыть, не дождавшись
    job.cancel = async () => { stop = true; if (linkJob === job) linkJob = null; await drop().catch(() => {}); api('DELETE', url).catch(() => {}); };
    linkJob = job;
    job.code = await linkCode(L.pub);
    return job;
  }
  // Подключённое устройство: запросы новых устройств (кроме своих).
  async function pendingLinks() {
    if (state !== 'ready') return [];
    const list = await api('GET', '/app/e2ee/link'), own = list.length ? await keyGet(linkKeyName()) : null;   // own: запрос другого окна этого же браузера
    return Promise.all(list.filter(l => !myLinks.has(l.id) && !(own && own.id === l.id)).map(async l => ({ ...l, code: await linkCode(l.pub) })));
  }
  async function approveLink(l) {
    await syncKey(); if (state !== 'ready') throw err('e2ee_restore');
    const eph = await S.generateKey(EC, true, ['deriveBits']), iv = rnd(12), lk = await linkKey(eph.privateKey, l.pub, 'encrypt');
    // сначала переписка этого устройства частями (каждая зашифрована тем же ключом подключения), потом ключ аккаунта
    let parts = 0, cur = [], size = 0;
    const flush = async () => {
      if (!cur.length || parts >= 2000) return;
      const piv = rnd(12), ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: piv, additionalData: te.encode('hk-part|' + parts) }, lk, te.encode(JSON.stringify(cur))));
      await api('PUT', `/app/e2ee/link/${l.id}/part/${parts}`, { blob: b64(cat(piv, ct)) });
      parts++; cur = []; size = 0;
    };
    for (const x of await msgAll().catch(() => [])) {
      const n = JSON.stringify(x).length; if (n > 600000) continue;
      if (size + n > 600000) await flush();
      cur.push(x); size += n;
    }
    await flush();
    const ct = await S.encrypt({ name: 'AES-GCM', iv }, lk, te.encode(JSON.stringify(K.rec)));
    await api('POST', '/app/e2ee/link/' + l.id, { box: JSON.stringify({ e: b64(await S.exportKey('raw', eph.publicKey)), iv: b64(iv), ct: b64(ct) }), parts });
  }
  const declineLink = l => api('DELETE', '/app/e2ee/link/' + l.id).catch(() => {});

  /* ---------- ожидающие отправки (у собеседника ещё нет ключа) ---------- */
  const outbox = {
    add: item => tx('outbox', 'readwrite', st => { st.put({ ...item, acct: at(), id: item.id || 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), at: item.at || Date.now() }); }),
    list: sid => tx('outbox', 'readonly', st => st.getAll()).then(all => (all || []).filter(x => x.acct === box && (!sid || x.sid === sid)).sort((a, b) => a.at - b.at)),
    remove: id => tx('outbox', 'readwrite', st => { st.delete(id); }),
  };

  /* ================= Прямая секретность (как в Signal) =================
     У каждого устройства свой ключ (ik), подписанный ключом аккаунта, и предварительные ключи (spk — подписанный, opk — одноразовые).
     Сессия между двумя устройствами начинается по схеме X3DH, дальше — «двойной храповик» (Double Ratchet): ключ сообщения
     используется один раз и удаляется, поэтому украденные сегодня ключи не открывают вчерашние сообщения с сервера.
     Сообщение: содержимое шифруется случайным ключом K (AES-256-GCM) один раз, а K — отдельно для каждого устройства
     собеседника и других моих устройств, через их сессии. Расшифрованное хранится на устройстве (IndexedDB, зашифровано
     неизвлекаемым ключом устройства): с сервера то же сообщение второй раз уже не расшифровать.
     История на новом устройстве: перенос со старого при подключении или (по желанию) резервная копия по коду восстановления. */
  const MAX_SKIP = 500;
  const txm = (stores, mode, fn) => idb().then(db => new Promise((ok, no) => {
    const t = db.transaction(stores, mode); fn(Object.fromEntries(stores.map(n => [n, t.objectStore(n)])));
    t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
  }));
  // Ключ этого устройства для локальных данных: неизвлекаемый, живёт только в IndexedDB.
  let LK = null;
  async function lkey() {
    const a = at(); if (LK && LK.a === a) return LK.k;
    let k = await keyGet(a + '|lk');
    if (!k) { k = await S.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await keyPut(a + '|lk', k); }
    LK = { a, k }; return k;
  }
  const sealWith = async (k, u8) => { const iv = rnd(12); return cat(iv, new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv }, k, u8))); };
  const openWith = (k, u8) => S.decrypt({ name: 'AES-GCM', iv: u8.slice(0, 12) }, k, u8.slice(12));
  const lseal = async obj => sealWith(await lkey(), te.encode(JSON.stringify(obj)));
  const lopen = async u8 => JSON.parse(td.decode(await openWith(await lkey(), u8)));

  // Расшифрованные сообщения на устройстве.
  const mcache = new Map();
  async function recGet(id) {   // { p: содержимое, f: кто зашифровал (у старых записей нет) }
    if (!box) return null;
    if (mcache.has(id)) return mcache.get(id);
    const r = await tx('msgs', 'readonly', st => st.get(at() + '|' + id));
    if (!r) return null;
    try { const o = await lopen(r.v), rec = { p: o.p, f: o.f || null }; mcache.set(id, rec); return rec; } catch { return null; }
  }
  const msgRec = async (id, sid, p, f) => ({ v: await lseal({ p, f }), sid, a: at() });
  // f — кто зашифровал; по умолчанию я (так сохраняются мои отправленные сообщения).
  async function keep(id, sid, p, noBackup, f = me) {
    if (!id || !p) return;
    mcache.set(id, { p, f });
    const r = await msgRec(id, sid, p, f);
    await tx('msgs', 'readwrite', st => { st.put(r, at() + '|' + id); });
    if (!noBackup) histQueue(id, sid, p, f);
  }
  async function msgAll() {
    const a = at(), out = [];
    const all = (await rows('msgs', a + '|')).map(([k, v]) => [k.slice(a.length + 1), v]);
    for (const [id, r] of all) { try { const o = await lopen(r.v); out.push({ i: id, s: r.sid, p: o.p, f: o.f || null }); } catch {} }
    return out;
  }

  // Сессии с устройствами: список (последняя — активная), как в Signal при одновременном начале с двух сторон.
  // После «Создать новый ключ» у этого телефона новое устройство: сессии прежнего (его id записан в ad) собеседник уже не откроет.
  const sessGet = async dev => { const r = await tx('sessions', 'readonly', st => st.get(at() + '|' + dev)); return r ? (await lopen(r)).filter(s => s.ad.split('|').includes(DEV.id)) : []; };

  /* ---------- примитивы ---------- */
  const Z32 = new Uint8Array(32);
  const hkdf = async (ikm, salt, info, len) => new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) }, await S.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), len * 8));
  const hmac = async (key, byte) => new Uint8Array(await S.sign('HMAC', await S.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), new Uint8Array([byte])));
  const genDH = async () => { const k = await S.generateKey(EC, true, ['deriveBits']); return { priv: await S.exportKey('jwk', k.privateKey), pub: b64(await S.exportKey('raw', k.publicKey)) }; };
  const dh = async (privJwk, pubB64) => new Uint8Array(await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', unb64(pubB64), EC, false, []) }, await S.importKey('jwk', privJwk, EC, false, ['deriveBits']), 256));
  const signStr = async str => b64(await S.sign(SH, K.sigPriv, te.encode(str)));
  const verifyStr = async (pubB64, str, sigB64) => { try { return await S.verify(SH, await S.importKey('raw', unb64(pubB64), SG, false, ['verify']), unb64(sigB64), te.encode(str)); } catch { return false; } };
  const kdfRK = async (rk, out) => { const x = await hkdf(out, unb64(rk), 'hk-dr-rk', 64); return [b64(x.slice(0, 32)), b64(x.slice(32))]; };
  const kdfCK = async ck => { const k = unb64(ck); return [b64(await hmac(k, 2)), await hmac(k, 1)]; };
  async function mkCrypt(mk, data, ad, enc) {
    const x = await hkdf(mk, Z32, 'hk-dr-mk', 44);
    const key = await S.importKey('raw', x.slice(0, 32), 'AES-GCM', false, [enc ? 'encrypt' : 'decrypt']);
    const p = { name: 'AES-GCM', iv: x.slice(32), additionalData: te.encode(ad) };
    return new Uint8Array(enc ? await S.encrypt(p, key, data) : await S.decrypt(p, key, data));
  }

  /* ---------- Double Ratchet ---------- */
  async function rEncrypt(st, pt) {
    const [ck, mk] = await kdfCK(st.cks); st.cks = ck;
    const h = `${st.dhs.pub}.${st.pn}.${st.ns}`; st.ns++;
    return { h, c: b64(await mkCrypt(mk, pt, st.ad + '|' + h, true)), ...(st.x ? { x: st.x } : {}) };
  }
  async function rDecrypt(st, m) {
    const [dhp, pnS, nS] = m.h.split('.'), pn = +pnS, n = +nS;
    const sk = st.mk[dhp + '.' + n];
    if (sk) { delete st.mk[dhp + '.' + n]; return mkCrypt(unb64(sk), unb64(m.c), st.ad + '|' + m.h, false); }
    if (dhp !== st.dhr) {
      await skip(st, pn);
      st.pn = st.ns; st.ns = 0; st.nr = 0; st.dhr = dhp;
      [st.rk, st.ckr] = await kdfRK(st.rk, await dh(st.dhs.priv, st.dhr));
      st.dhs = await genDH();
      [st.rk, st.cks] = await kdfRK(st.rk, await dh(st.dhs.priv, st.dhr));
    }
    await skip(st, n);
    const [ck, mk] = await kdfCK(st.ckr); st.ckr = ck; st.nr++;
    const pt = await mkCrypt(mk, unb64(m.c), st.ad + '|' + m.h, false);
    st.x = null;   // собеседник ответил — сессия подтверждена, служебный заголовок X3DH больше не нужен
    return pt;
  }
  async function skip(st, until) {
    if (!st.ckr) return;
    if (until - st.nr > MAX_SKIP) throw new Error('too_many_skipped');
    while (st.nr < until) { const [ck, mk] = await kdfCK(st.ckr); st.ckr = ck; st.mk[st.dhr + '.' + st.nr] = b64(mk); st.nr++; }
    const ks = Object.keys(st.mk); if (ks.length > 2000) ks.slice(0, ks.length - 2000).forEach(k => delete st.mk[k]);
  }

  /* ---------- устройство ---------- */
  let DEV = null, full = false;   // full: у аккаунта уже предельное число устройств, это не подключено и новых сообщений не прочитает
  const devKey = () => at() + '|dev';
  const devSave = async () => { const v = await lseal(DEV); await keyPut(devKey(), v); };
  async function devLoad() { const v = await keyGet(devKey()); if (!v) return null; try { return await lopen(v); } catch { return null; } }
  async function newSpk(id) { const k = await genDH(); return { id, ...k, at: Date.now(), sig: await signStr(`hk-spk|${DEV.id}|${id}|${k.pub}`) }; }
  async function moreOpks(n) {
    const out = [];
    for (let i = 0; i < n; i++) { const id = DEV.nextOpk++, k = await genDH(); DEV.opks[id] = k; out.push({ id, pub: k.pub }); }
    return out;
  }
  // Устройство зарегистрировано и с запасом ключей. Отключили с другого устройства — ключи здесь стираются.
  async function ensureDevice() {
    DEV = await devLoad();
    if (DEV && DEV.acctPub !== K.rec.sigPub) DEV = null;   // устройство от прежнего ключа аккаунта
    const list = await api('GET', '/app/e2ee/devices/' + me);
    let mine = DEV && list.find(d => d.id === DEV.id);
    // сервер ещё не знает, где работает это устройство: без этого при смене ключа медцентра оно осталось бы без нового
    if (mine && mine.mark) await api('POST', '/app/e2ee/devices', { id: DEV.id, ik: DEV.ik.pub, cert: DEV.cert }).catch(() => {});
    if (!DEV || !mine) {
      if (!DEV) {
        const ik = await genDH(), id = crypto.randomUUID ? crypto.randomUUID() : [8, 4, 4, 4, 12].map(n => [...rnd(n / 2)].map(b => b.toString(16).padStart(2, '0')).join('')).join('-');
        DEV = { id, ik, acctPub: K.rec.sigPub, opks: {}, nextOpk: 1, spkOld: [] };
        DEV.cert = await signStr(`hk-dev|${me}|${id}|${ik.pub}`);
        DEV.spk = await newSpk(1);
        await devSave();
      }
      try { await api('POST', '/app/e2ee/devices', { id: DEV.id, ik: DEV.ik.pub, cert: DEV.cert }); }
      catch (e) { if (e.code === 'device_conflict') return revokedHere(); full = e.code === 'too_many_devices'; throw e; }
      full = false;
      const opks = await moreOpks(60); await devSave();
      await api('PUT', `/app/e2ee/devices/${DEV.id}/prekeys`, { spk: { id: DEV.spk.id, pub: DEV.spk.pub, sig: DEV.spk.sig }, opks });
      return;
    }
    const body = {};
    if (Date.now() - DEV.spk.at > 7 * 864e5) { DEV.spkOld = [DEV.spk, ...DEV.spkOld].filter(s => Date.now() - s.at < 40 * 864e5).slice(0, 6); DEV.spk = await newSpk(DEV.spk.id + 1); body.spk = { id: DEV.spk.id, pub: DEV.spk.pub, sig: DEV.spk.sig }; }
    if (mine.opks < 30) body.opks = await moreOpks(60);
    if (body.spk || body.opks) { await devSave(); await api('PUT', `/app/e2ee/devices/${DEV.id}/prekeys`, body); }
  }
  /* ---------- смена ключа медцентра без отключения остальных рабочих мест ----------
     Уволенный сотрудник мог сохранить ключ аккаунта. Рабочее место владельца создаёт новый ключ, подписывает его прежним (proof),
     заново подписывает новым ключом оставшиеся устройства и шифрует его для каждого из них (ключом устройства ik).
     Сессии и история не меняются. Коробку с ключом подписывает новый ключ, а сам новый ключ подписан прежним: сервер подставить своё не может. */
  const signWith = async (priv, str) => b64(await S.sign(SH, priv, te.encode(str)));
  async function boxKey(priv, pubB64, dev, usage) {
    const bits = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', unb64(pubB64), EC, false, []) }, priv, 256);
    return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: Z32, info: te.encode(`hk-rekey|${me}|${dev}`) }, await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, [usage]);
  }
  const boxBase = (dev, b) => ['hk-rekey', me, dev, b.e, b.iv, b.ct].join('|');
  // Новый ключ вступает в силу здесь. Сначала запись устройства, потом ключ: если прервётся посередине, коробка откроется ещё раз.
  async function rekeyed(rec) {
    const sigPriv = await S.importKey('jwk', rec.sigPriv, SG, false, ['sign']);
    DEV = { ...DEV, acctPub: rec.sigPub, cert: await signWith(sigPriv, `hk-dev|${me}|${DEV.id}|${DEV.ik.pub}`),
      spk: { ...DEV.spk, sig: await signWith(sigPriv, `hk-spk|${DEV.id}|${DEV.spk.id}|${DEV.spk.pub}`) } };
    await devSave(); await adopt(rec); devs.clear(); histTried.clear(), histNow.clear();
  }
  // Ключ аккаунта на сервере новее здешнего: забрать свою коробку. true — новый ключ принят.
  async function takeRekey() {
    try {
      // Устройство подписано здешним ключом, либо уже новым: прервались между записью устройства и ключа.
      const dev = await devLoad(); if (!K || !dev || ![K.rec.sigPub, srv.sigPub].includes(dev.acctPub)) return false;
      const r = await api('GET', '/app/e2ee/rekey/' + dev.id), key = { encPub: srv.encPub, sigPub: srv.sigPub };
      if (!(await walk(me, k => k.encPub === K.rec.encPub && k.sigPub === K.rec.sigPub, key, r.chain))) return false;
      const b = JSON.parse(r.box);
      if (!(await verifyStr(key.sigPub, boxBase(dev.id, b), b.g))) return false;
      const bk = await boxKey(await S.importKey('jwk', dev.ik.priv, EC, false, ['deriveBits']), b.e, dev.id, 'decrypt');
      const rec = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(b.iv) }, bk, unb64(b.ct))));
      if (rec.encPub !== key.encPub || rec.sigPub !== key.sigPub) return false;
      DEV = dev; await rekeyed(rec); return true;
    } catch { return false; }
  }
  // Сверить свой ключ с сервером (его могло сменить другое рабочее место) и при необходимости забрать новый.
  async function syncKey() {
    if (!K || state !== 'ready') return;
    const r = await api('GET', '/app/e2ee/me'); srv = r.key;
    if (srv && srv.encPub === K.rec.encPub && srv.sigPub === K.rec.sigPub) return;
    if (!srv || !(await takeRekey())) state = 'restore';
    emit();
  }
  let rotating = null, lostBackup = false;
  const rotate = cut => rotating || (rotating = rotateNow(cut).finally(() => { rotating = null; }));
  async function rotateNow(cut) {
    for (let i = 0; i < 4; i++) {
      const r = await api('GET', '/app/e2ee/rotate' + (cut ? '?cut=' + cut : ''));
      if (r.encPub !== K.rec.encPub) { await syncKey(); return false; }   // уже сменили на другом рабочем месте
      const cur = K.rec, rec = await genRec(), sigPriv = await S.importKey('jwk', rec.sigPriv, SG, false, ['sign']);
      rec.prev = [{ p: cur.encPub, d: cur.encPriv.d, s: cur.sigPub }, ...(cur.prev || [])].slice(0, 40);
      if (cur.hk) { rec.hk = b64(rnd(32)); rec.hks = [cur.hk, ...(cur.hks || [])].slice(0, 40); }
      const plain = te.encode(JSON.stringify(rec)), devices = [], drop = [];
      for (const d of r.devices) {
        // новый ключ получают только места, где ещё работают, и только с верной подписью прежнего ключа
        const ok = d.keep && d.spk && await verifyStr(cur.sigPub, `hk-dev|${me}|${d.id}|${d.ik}`, d.cert) && await verifyStr(cur.sigPub, `hk-spk|${d.id}|${d.spk.id}|${d.spk.pub}`, d.spk.sig);
        if (!ok) { drop.push(d.id); continue; }
        const eph = await S.generateKey(EC, true, ['deriveBits']), iv = rnd(12);
        const b = { e: b64(await S.exportKey('raw', eph.publicKey)), iv: b64(iv) };
        b.ct = b64(await S.encrypt({ name: 'AES-GCM', iv }, await boxKey(eph.privateKey, d.ik, d.id, 'encrypt'), plain));
        b.g = await signWith(sigPriv, boxBase(d.id, b));
        devices.push({ id: d.id, cert: await signWith(sigPriv, `hk-dev|${me}|${d.id}|${d.ik}`), spk: d.spk.id, spkSig: await signWith(sigPriv, `hk-spk|${d.id}|${d.spk.id}|${d.spk.pub}`), box: JSON.stringify(b) });
      }
      if (!DEV || !(full || devices.some(d => d.id === DEV.id))) throw err('e2ee_error');   // себя без ключа не оставляем
      const proof = await signStr(rotBase(me, { oldEnc: cur.encPub, oldSig: cur.sigPub, newEnc: rec.encPub, newSig: rec.sigPub }));
      try { await api('POST', '/app/e2ee/rotate', { oldEnc: cur.encPub, encPub: rec.encPub, sigPub: rec.sigPub, proof, devices, drop, ...(cut ? { cut } : {}) }); }
      catch (e) { if (e.code === 'rekey_stale') continue; if (e.code === 'key_changed') { await syncKey(); return false; } throw e; }
      lostBackup = !!(srv && srv.hasBackup);   // прежний код восстановления больше не подходит
      await rekeyed(rec); srv = { ...srv, encPub: rec.encPub, sigPub: rec.sigPub, hasBackup: false, due: false }; emit();
      return true;
    }
    throw err('e2ee_error');
  }
  // После увольнения: сменить ключ, если сервер это просит. 'done' — сменён, 'later' — сменится, когда владелец откроет здесь переписку, null — не нужно.
  async function rotateIfDue() {
    await init();
    const r = await api('GET', '/app/e2ee/me'); if (!r.rotate) return null;
    if (state !== 'ready') return 'later';
    return await rotate() ? 'done' : null;
  }
  // Прежний код восстановления перестал действовать после смены ключа (сообщается один раз).
  const takeLostBackup = () => { const v = lostBackup; lostBackup = false; return v; };

  async function revokedHere() {
    // устройство отключили с другого: ключи и сохранённая здесь переписка больше не открываются
    await keyPut(at(), null); await keyPut(devKey(), null); await keyPut(at() + '|lk', null);
    LK = null; DEV = null; K = null; mcache.clear(); state = 'restore'; emit();
  }

  // Устройства пользователя, чья подпись ключом аккаунта проверена здесь (серверу на слово не верим).
  // Список запрашивается перед каждой отправкой: только что подключённое устройство получает и следующее же сообщение.
  const devs = new Map(), verified = new Set();
  async function devicesOf(uid, again) {
    const list = await api('GET', '/app/e2ee/devices/' + uid);
    if (uid === me && !K) throw err('e2ee_restore');
    const sigPub = await sigOf(uid);
    const ok = [];
    if (sigPub) for (const d of list) {
      const vk = [sigPub, uid, d.id, d.ik, d.cert, d.spk.id, d.spk.pub, d.spk.sig].join('|');
      if (verified.has(vk) || (await verifyStr(sigPub, `hk-dev|${uid}|${d.id}|${d.ik}`, d.cert) && await verifyStr(sigPub, `hk-spk|${d.id}|${d.spk.id}|${d.spk.pub}`, d.spk.sig) && verified.add(vk))) ok.push(d);
    }
    // Подписи не сошлись: возможно, ключ только что сменили (медцентр уволил сотрудника), а здесь ещё прежний.
    if (!again && ok.length < list.length) {
      if (uid === me) await syncKey(); else await peerKey(uid, true);
      if (K && await sigOf(uid) !== sigPub) return devicesOf(uid, true);
    }
    devs.set(uid, { list: ok, at: Date.now() });
    if (uid !== me && ok.length) markV2(uid);
    return ok;
  }

  // Последовательный доступ к сессиям: в этой вкладке и между вкладками (Web Locks).
  let chain = Promise.resolve();
  const lock = fn => {
    const run = () => navigator.locks ? navigator.locks.request('hk-e2ee|' + at(), () => fn()) : fn();
    const p = chain.then(run, run); chain = p.catch(() => {}); return p;
  };

  /* ---------- X3DH: начало сессии ---------- */
  const adOf = (au, ad, aik, bu, bd, bik) => `hk-ad|${au}|${ad}|${aik}|${bu}|${bd}|${bik}`;
  async function initSession(b, uid) {
    const sigPub = await sigOf(uid);
    if (!sigPub || !(await verifyStr(sigPub, `hk-dev|${uid}|${b.id}|${b.ik}`, b.cert)) || !(await verifyStr(sigPub, `hk-spk|${b.id}|${b.spk.id}|${b.spk.pub}`, b.spk.sig))) return null;
    const ek = await genDH();
    const parts = [new Uint8Array(32).fill(255), await dh(DEV.ik.priv, b.spk.pub), await dh(ek.priv, b.ik), await dh(ek.priv, b.spk.pub)];
    if (b.opk) parts.push(await dh(ek.priv, b.opk.pub));
    const sk = b64(await hkdf(cat(...parts), Z32, 'hk-x3dh', 32));
    const dhs = await genDH();
    const [rk, cks] = await kdfRK(sk, await dh(dhs.priv, b.spk.pub));
    return { ad: adOf(me, DEV.id, DEV.ik.pub, uid, b.id, b.ik), rk, dhs, dhr: b.spk.pub, cks, ckr: null, ns: 0, nr: 0, pn: 0, mk: {}, ek: ek.pub,
      x: { ik: DEV.ik.pub, ek: ek.pub, spk: b.spk.id, opk: b.opk ? b.opk.id : null, cert: DEV.cert } };
  }
  async function respSession(x, su, sd) {
    const cert = pub => verifyStr(pub, `hk-dev|${su}|${sd}|${x.ik}`, x.cert);
    // Сообщение могли отправить до смены ключа медцентра, а открыть после: тогда устройство подписано прежним ключом.
    const known = async () => { const pub = await sigOf(su, true), rot = su === me ? (K.rec.prev || []).map(p => p.s) : (pinOf(su) || {}).rot || []; for (const p of [pub, ...rot]) if (p && await cert(p)) return true; return false; };
    let fine = await known();
    if (!fine && su === me) { await syncKey(); fine = !!K && await known(); }
    if (!fine) {
      const c = su === me ? null : await peerKey(su);
      throw err(c && c.changed && await cert(c.key.sigPub) ? 'peer_key_pending' : 'forged');
    }
    const spk = DEV.spk.id === x.spk ? DEV.spk : DEV.spkOld.find(s => s.id === x.spk);
    const opk = x.opk != null ? DEV.opks[x.opk] : null;
    if (!spk || (x.opk != null && !opk)) throw new Error('no_prekey');
    const parts = [new Uint8Array(32).fill(255), await dh(spk.priv, x.ik), await dh(DEV.ik.priv, x.ek), await dh(spk.priv, x.ek)];
    if (opk) parts.push(await dh(opk.priv, x.ek));
    const sk = b64(await hkdf(cat(...parts), Z32, 'hk-x3dh', 32));
    return { st: { ad: adOf(su, sd, x.ik, me, DEV.id, DEV.ik.pub), rk: sk, dhs: { priv: spk.priv, pub: spk.pub }, dhr: null, cks: null, ckr: null, ns: 0, nr: 0, pn: 0, mk: {}, ek: x.ek, x: null }, opkId: opk ? x.opk : null };
  }

  /* ---------- сообщение v2 ---------- */
  const AD2 = (chatId, s) => te.encode(`hk2|${chatId}|${s}`);
  async function seal2(chatId, payload, peerUid, peerDevs) {
    const mineOther = (await devicesOf(me)).filter(d => DEV && d.id !== DEV.id);
    if (state !== 'ready' || !DEV) throw err('e2ee_restore');
    const targets = [...peerDevs.map(d => [d, peerUid]), ...mineOther.map(d => [d, me])];
    const k = rnd(32), iv = rnd(12);
    const ct = await S.encrypt({ name: 'AES-GCM', iv, additionalData: AD2(chatId, me) }, await S.importKey('raw', k, 'AES-GCM', false, ['encrypt']), te.encode(JSON.stringify(payload)));
    const d = {};
    await lock(async () => {
      const writes = [];
      for (const [dev, uid] of targets) {
        let list = await sessGet(dev.id);
        if (!list.length || list[0].peerIk !== dev.ik) {
          const b = await api('POST', `/app/e2ee/devices/${dev.id}/claim`, {}).catch(() => null);
          if (!b || b.ik !== dev.ik) continue;
          const st = await initSession(b, uid); if (!st) continue;
          st.peerIk = dev.ik; list = [st, ...list.filter(s => s.peerIk === dev.ik)].slice(0, 5);
        }
        d[dev.id] = await rEncrypt(list[0], te.encode(JSON.stringify({ k: b64(k), c: chatId, m: me })));
        writes.push([dev.id, await lseal(list)]);
      }
      if (writes.length) await txm(['sessions'], 'readwrite', s => writes.forEach(([id, v]) => s.sessions.put(v, at() + '|' + id)));
    });
    if (!peerDevs.some(x => d[x.id])) throw Object.assign(new Error('no_session'), { code: 'e2ee_error' });
    return JSON.stringify({ v: 2, s: me, sd: DEV.id, iv: b64(iv), ct: b64(ct), d });
  }
  async function open2(chatId, env, peerUid, msgId) {
    if (env.s !== me && env.s !== peerUid) throw err('forged');
    const rm = DEV && env.d && env.d[DEV.id];
    if (!rm) throw new Error('no_key');
    return lock(async () => {
      if (msgId) { const r = await recGet(msgId); if (r) return { p: r.p, by: r.f || env.s }; }
      const list = await sessGet(env.sd);
      let cands, fresh = null;
      if (rm.x) {
        const i = list.findIndex(s => s.ek === rm.x.ek);
        if (i >= 0) cands = [list[i]];
        else { fresh = await respSession(rm.x, env.s, env.sd); fresh.st.peerIk = rm.x.ik; cands = [fresh.st]; }
      } else cands = list;
      let pt = null, used = null, work = null;
      for (const c of cands) { const w = structuredClone(c); try { pt = await rDecrypt(w, rm); used = c; work = w; break; } catch {} }
      if (!pt) throw new Error('no_key');
      const km = JSON.parse(td.decode(pt));
      // Чья это сессия, записано в ней самой (adOf): собеседник не может выдать своё сообщение за моё.
      const ad = used.ad.split('|'), owner = ad[2] === env.sd ? ad[1] : ad[4];
      if (km.c !== chatId || km.m !== env.s || owner !== env.s) throw err('forged');
      const p = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: AD2(chatId, env.s) }, await S.importKey('raw', unb64(km.k), 'AES-GCM', false, ['decrypt']), unb64(env.ct))));
      const next = [work, ...list.filter(s => s !== used)].slice(0, 5);
      if (fresh && fresh.opkId != null) { delete DEV.opks[fresh.opkId]; await devSave(); }
      const sv = await lseal(next), mr = msgId ? await msgRec(msgId, chatId, p, env.s) : null;
      await txm(['sessions', 'msgs'], 'readwrite', s => { s.sessions.put(sv, at() + '|' + env.sd); if (mr) s.msgs.put(mr, at() + '|' + msgId); });
      if (msgId) { mcache.set(msgId, { p, f: env.s }); histQueue(msgId, chatId, p, env.s); }
      if (env.s !== me) markV2(env.s);
      return { p, by: env.s };
    });
  }

  /* ---------- ещё не открытые сообщения ----------
     Их ключ есть только у этого устройства: новое их уже не откроет, а в резервной копии их нет. Поэтому перед подключением нового
     устройства, перед созданием кода и один раз после запуска они загружаются, расшифровываются и сохраняются здесь.
     Собеседнику ничего не сообщается. Возвращает { failed: не загрузились, pending: ждут подтверждения нового ключа собеседника }. */
  let gathering = Promise.resolve();
  const steps = new Set();
  // Если загрузка уже идёт, после неё нужна ещё одна: её список мог быть получен раньше, чем пришло последнее сообщение.
  function gather(step) {
    if (step) steps.add(step);
    const run = gathering.then(() => gatherNow((n, all) => steps.forEach(f => { try { f(n, all); } catch {} }))).finally(() => steps.delete(step));
    gathering = run.catch(() => {});
    return run;
  }
  // Медленный интернет не должен держать человека у экрана: 20 секунд на запрос, две минуты на всё.
  const slow = (p, ms = 20e3) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(err('timeout')), ms); })]).finally(() => clearTimeout(t)); };
  async function gatherNow(step) {
    const res = { failed: 0, pending: 0 };
    if (state !== 'ready') return res;
    if (!DEV) await ensureDevice();
    if (!DEV || full) return res;
    const dev = DEV.id, own = at(), stop = Date.now() + 120e3, need = [], seen = new Set();
    let after = DEV.swept || '', upTo = null, bad = null;
    for (;;) {
      const r = await slow(api('GET', `/app/e2ee/unread?device=${dev}${after ? '&after=' + encodeURIComponent(after) : ''}`));
      for (const x of r.items) if (!seen.has(x.id)) { seen.add(x.id); if (!(await tx('msgs', 'readonly', st => st.get(own + '|' + x.id)))) need.push(x); }
      const last = r.items.length ? r.items[r.items.length - 1].at : null;
      if (!r.more || last === after) { upTo = r.now; break; }
      after = last;
    }
    const missed = (x, k) => { res[k]++; if (!bad || x.at < bad) bad = x.at; };
    let lost = 0;   // сколько порций подряд не загрузилось
    for (let i = 0; i < need.length; i += 40) {
      const part = need.slice(i, i + 40);
      let got = null;
      if (lost < 2 && Date.now() < stop) got = await slow(api('POST', '/app/e2ee/unread', { ids: part.map(x => x.id) })).catch(() => null);
      if (!got) { lost++; part.forEach(x => missed(x, 'failed')); continue; }
      lost = 0;
      for (const m of got) {
        const x = part.find(p => p.id === m.id), had = mcache.has(m.id); if (!x) continue;
        if (box !== own || !DEV || DEV.id !== dev) throw err('e2ee_restore');   // за это время вышли или сменили аккаунт
        try { await open(m.chat, m.enc, m.peer, m.id); if (!had) mcache.delete(m.id); }
        catch (e) { if (e.code === 'peer_key_pending') missed(x, 'pending'); else if (e.net || e.status === 401 || e.status === 429 || e.status >= 500) missed(x, 'failed'); }   // остальное здесь не откроется никогда
      }
      step(Math.min(i + 40, need.length), need.length);
    }
    // В следующий раз начинать отсюда. Время берётся с сервера, запас на его стороне.
    const mark = bad && bad < upTo ? bad : upTo;
    await lock(async () => { if (DEV && DEV.id === dev && DEV.swept !== mark) { DEV.swept = mark; await devSave(); } });
    return res;
  }

  /* ---------- резервная копия истории (если создан код восстановления) ---------- */
  const backupOn = () => !!(srv && srv.hasBackup && K && K.rec.hk);
  const hkKey = async usage => S.importKey('raw', unb64(K.rec.hk), 'AES-GCM', false, [usage]);
  let hq = [], hT = 0;
  function histQueue(id, sid, p, f) {
    if (!backupOn()) return;
    if (!hq.some(x => x[0] === id)) hq.push([id, sid, p, f]);   // открыли и тут же создали код: сообщение приходит дважды
    clearTimeout(hT); hT = setTimeout(histFlush, 2500);
  }
  async function histFlush() {
    const items = hq.splice(0, 100); if (!items.length) return;
    try {
      const key = await hkKey('encrypt'), out = [];
      for (const [m, s, p, f] of items) { const iv = rnd(12); out.push({ m, b: b64(cat(iv, new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(m) }, key, te.encode(JSON.stringify({ s, p, f })))))) }); }
      await api('PUT', '/app/e2ee/history', { items: out });
    } catch { hq.unshift(...items); hT = setTimeout(histFlush, 30e3); return; }
    if (hq.length) hT = setTimeout(histFlush, 300);
  }
  const histTried = new Map();   // переписка -> когда спрашивали (не чаще раза в 5 секунд)
  const histNow = new Map();   // переписка -> идущий запрос: чат могут открывать два раза сразу, и ответа ждут оба
  function histFetch(sid) {
    if (histNow.has(sid)) return histNow.get(sid);
    if (!K || !K.rec.hk || Date.now() - (histTried.get(sid) || 0) < 5e3) return Promise.resolve(0);
    const p = histLoad(sid).finally(() => { if (histNow.get(sid) === p) histNow.delete(sid); if (K) histTried.set(sid, Date.now()); });
    histNow.set(sid, p); return p;
  }
  async function histLoad(sid) {
    const own = at();
    let rows; try { rows = await api('GET', '/app/e2ee/history?chat=' + encodeURIComponent(sid)); } catch { return 0; }
    if (!K || at() !== own) return 0;   // за это время вышли или сменили аккаунт
    const keys = []; for (const k of [K.rec.hk, ...(K.rec.hks || [])]) keys.push(await S.importKey('raw', unb64(k), 'AES-GCM', false, ['decrypt']));   // после смены ключа медцентра прежние записи остаются под прежним
    let n = 0;
    for (const r of rows) {
      for (const key of keys) { try { const raw = unb64(r.b); const o = JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: te.encode(r.m) }, key, raw.slice(12)))); await keep(r.m, o.s, o.p, true, o.f || null); n++; break; } catch {} }
    }
    return n;
  }

  // Можно ли сейчас писать собеседнику: changed — его ключ сменился и не подтверждён; wait — сообщение подождёт на телефоне:
  // ключа ещё нет, либо сервер вдруг не показывает устройств того, у кого они уже были (на старую схему не переходим).
  const isV2 = uid => !!(pinOf(uid) || {}).v2;
  async function peerReady(uid, fresh) {
    const c = await peerKey(uid, fresh);
    return { key: c.key, changed: c.changed, wait: !c.key || (!c.changed && isV2(uid) && !(await devicesOf(uid)).length) };
  }
  // Отправка: с прямой секретностью. Прежняя схема по ключу аккаунта — только тому, у кого устройств никогда не было (старое приложение).
  // null — сообщение подождёт (см. wait выше). Новый неподтверждённый ключ собеседника — ошибка peer_key_changed.
  async function encrypt(chatId, payload, peerUid, fresh) {
    if (state !== 'ready') throw Object.assign(new Error('e2ee_not_ready'), { code: 'e2ee_restore' });
    const pk = await peerKey(peerUid, fresh);
    if (!pk.key) return null;
    if (pk.changed) throw err('peer_key_changed');
    const d = devs.get(peerUid), pd = !fresh && d && d.list.length && Date.now() - d.at < 3e3 ? d.list : await devicesOf(peerUid);   // peerReady мог только что спросить
    if (!pd.length) return isV2(peerUid) ? null : seal(chatId, payload, peerUid, pk.key.encPub);
    if (!DEV) await ensureDevice();
    if (!DEV) throw err('e2ee_error');
    return seal2(chatId, payload, peerUid, pd);
  }
  async function myDevices() {
    const list = await api('GET', '/app/e2ee/devices/' + me);
    return list.map(d => ({ id: d.id, name: d.name, created_at: d.created_at, last_seen_at: d.last_seen_at, current: !!DEV && d.id === DEV.id }));
  }
  // Отключили лишнее, а этому не хватало места: подключаем его сразу.
  // Ключ аккаунта на отключённом устройстве остался бы прежним, поэтому он сменяется. Пациент и врач сначала подтверждают личность
  // (stepup_required), вход на том устройстве закрывается тем же запросом. id не указан: сменить ключ после завершённого сеанса (server().due).
  async function revokeDevice(id) {
    await syncKey(); if (state !== 'ready') throw err('e2ee_restore');
    if (srv.confirm) { if (!(await rotate(id))) throw err('key_changed'); }
    else await api('DELETE', '/app/e2ee/devices/' + id);
    devs.delete(me);
    if (full) { await ensureDevice().catch(() => {}); emit(); }
    if (!srv.confirm) await rotateIfDue().catch(() => {});
  }


  window.HKE2EE = {
    init, state: () => state, me: () => me, server: () => srv, on: f => { listeners.add(f); return () => listeners.delete(f); },
    peerKey, peerReady, trustPeer, seal, open, encFile, fileURL, fileReady, fileSet, safetyCode, sealDoc, docMeta, openDoc,
    RES, resultKeys, signResultKeys, myResultKeys, pinned: uid => { const p = state === 'ready' ? pinOf(uid) : null; return p && typeof p === 'object' ? { encPub: p.encPub, sigPub: p.sigPub } : null; },
    checkResult, resultMeta, openResult, resultStates, resultCode,
    makeBackup, restoreWithCode, resetKey, requestLink, pendingLinks, approveLink, declineLink, gather, resumeLink, linkNow: () => linkJob && linkJob.now, outbox,
    encrypt, keep, cached: recGet, histFetch, rotateIfDue, takeLostBackup, myDevices, revokeDevice, deviceFull: () => full && state === 'ready', deviceId: () => DEV && DEV.id,
  };
})();
