// Ключи результатов анализов (HKS). У лаборатории для них отдельный ключ, не тот, что у переписки: кто отправляет результаты, переписку не видит.
// Ключ создаёт компьютер владельца и передаёт компьютерам сотрудников тем же способом, что и ключи чата сотрудников (crew-keys.mjs).
// Какие ключи результатов настоящие, подтверждает подпись ключом HKS лаборатории: её проверяет приложение пациента (e2ee.js, «результаты анализов»).
import { get, post } from './core.mjs';
import { Crew } from './crew-keys.mjs';

const S = globalThis.crypto?.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' }, SG = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' }, U = '/app/clinic/results';
const te = new TextEncoder(), td = new TextDecoder(), rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64u = (u8) => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cat = (a, b) => { const out = new Uint8Array(a.byteLength + b.byteLength); out.set(new Uint8Array(a)); out.set(new Uint8Array(b), a.byteLength); return out; };
const fail = (code, data) => Object.assign(new Error(code), { code, data });
const HKS = () => globalThis.HKE2EE;   // тексты подписей одни для кабинета и приложения

const sha = async (data) => b64(await S.digest('SHA-256', data));
const aes = (raw) => S.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
const shut = async (raw, data, ad) => { const iv = rnd(12); return cat(iv, await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(ad) }, await aes(raw), data)); };
const unshut = async (raw, u8, ad) => new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: u8.slice(0, 12), additionalData: te.encode(ad) }, await aes(raw), u8.slice(12)));
const sign = async (key, text) => b64(await S.sign(SIGN, key, te.encode(text)));
const verified = async (pub, sig, text) => { try { return await S.verify(SIGN, await S.importKey('raw', unb64(pub), SG, false, ['verify']), unb64(sig), te.encode(text)); } catch { return false; } };
const labText = (lab, r) => `hk-res|lab|${lab}|${r.id}|${r.n}`, space = (lab) => 'results:' + lab;

// ---- Ключ результатов ----
// Связка поколения n: { n, d: закрытый ключ подписи, k: ключи копий лаборатории с первого поколения (k[n - 1]), m: кому владелец выдал ключ }.
// Состав m едет внутри связки: по нему, а не по ответу сервера, компьютер решает, кому ещё можно её передать.
// Список st проверяем до всего остального: владелец дописывает в него новый ключ и подписывает целиком, и чужая строка в нём стала бы настоящей.
const seenAt = (lab) => 'hk_res_lab:' + lab, seen = (lab) => JSON.parse(localStorage.getItem(seenAt(lab)) || 'null');
const sameKeys = (a, b) => a.every((k, i) => b[i] && k.n === b[i].n && k.sig === b[i].sig && k.copy === b[i].copy);
/** Ключ HKS лаборатории to пришёл на смену from: каждая смена подписана прежним. */
async function handed(lab, from, to, chain) {
  if (from === to) return true;   // ключ HKS мог уже смениться, а владелец список ещё не подписал заново
  let at = from; for (const r of chain || []) if (r.oldSig === at && await verified(at, r.proof, ['hk-rotate', lab, r.oldEnc, r.oldSig, r.newEnc, r.newSig].join('|'))) { at = r.newSig; if (at === to) return true; }
  return false;
}
const sameList = (was, st) => !!was?.keys && st.n === was.n && st.keys.length === was.keys.length && sameKeys(was.keys, st.keys);
/** Настоящий ли список: подпись лаборатории, не старее того, что здесь уже видели, и с тем же началом. */
async function trueList(d) {
  const { lab, st } = d, was = seen(lab), H = HKS(); if (!st) { if (was) throw fail('res_list_old'); return; }
  // У владельца открыт сам ключ HKS лаборатории. Подписи прежним ключом мало: его мог знать уволенный, поэтому список должен точно совпасть с запомненным здесь.
  const own = H.state() === 'ready' && H.me() === lab ? await H.myResultKeys(st) : null;
  if (own === '' || (own === 'old' && !sameList(was, st)) || !await verified(st.signer, st.proof, H.RES.keys(lab, st))) throw fail('res_list_forged');
  // Остальные помнят, кто подписал список в первый раз. Смену принимаем по подписям, а без них её подтверждает человек по коду.
  if (own === null && was && !await handed(lab, was.signer, st.signer, d.chain)) throw fail('res_list_signer', { signer: st.signer });
  if (was?.keys) {
    if (st.n < was.n || (st.n === was.n && !sameList(was, st))) throw fail('res_list_old');
    if (!sameKeys(was.keys, st.keys)) throw fail('res_list_new');
  }
  localStorage.setItem(seenAt(lab), JSON.stringify({ signer: st.signer, n: st.n, keys: st.keys }));
}
/** Владелец сказал, что начал список заново. Забываем только сам список, а кто его подписывает, помним; signer: новый ключ, код которого человек сверил с владельцем. */
async function relist(member, signer) { await Crew.start(member); const { lab } = await get(U + '/keys'); localStorage.setItem(seenAt(lab), JSON.stringify({ signer: signer || seen(lab)?.signer })); }
/** Код ключа, которым подписан список: владелец называет его сотруднику. */
const listCode = async (signer) => { const h = new Uint8Array(await S.digest('SHA-256', te.encode('hk-res|list|' + signer))); return Array.from({ length: 6 }, (_, i) => String(((h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2]) % 10000).padStart(4, '0')).join(' '); };
/** Что есть у этого компьютера: { lab, st, roster, crew, own: связка, keys: Map(поколение -> ключ копий), signer }. */
async function load(member) {
  await Crew.start(member);
  const d = await get(U + '/keys'); await trueList(d);
  const crew = await Crew.load(d.chat), keys = new Map(), listed = new Map((d.st?.keys || []).map((k) => [k.n, k])); let own = null, signer = null;
  for (const w of d.st ? d.wraps : []) {
    const raw = await Crew.unwrap(space(d.lab), w, crew); if (!raw) continue;
    const by = crew.keys.get(w.by), b = JSON.parse(td.decode(raw)); if (b.n !== w.n || !b.m.includes(by.member)) continue;
    // Ключ копий берём, только если его отпечаток стоит в подписанном списке: иначе коллега мог бы подложить свой.
    for (const [i, k] of b.k.entries()) if (k && !keys.has(i + 1) && listed.has(i + 1) && await sha(unb64(k)) === listed.get(i + 1).copy) keys.set(i + 1, unb64(k));
    if (b.n !== d.st.n || !keys.has(b.n) || [...b.m].sort().join() !== [...d.st.members].sort().join()) continue;
    const s = await signerOf(listed.get(b.n)?.sig, b.d); if (s) { signer = s; own = b; }
  }
  return { ...d, crew, own, keys, signer };
}
/** Закрытый ключ подписи, если он и вправду от объявленного открытого. */
async function signerOf(pub, d) {
  try {
    const p = unb64(pub), key = await S.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u(p.slice(1, 33)), y: b64u(p.slice(33, 65)), d, ext: true, key_ops: ['sign'] }, SG, false, ['sign']);
    return await verified(pub, await sign(key, 'hk-res|try'), 'hk-res|try') ? key : null;
  } catch { return null; }
}
/** Новое поколение ключа. members: кому его дать, владелец в списке всегда. Только на компьютере владельца, где открыт ключ переписки. c.st уже проверен (trueList). */
async function renew(c, members, again = false) {
  if (HKS()?.state() !== 'ready') throw fail('e2ee_restore');
  const n = (c.st?.n || 0) + 1, g = await S.generateKey(SG, true, ['sign', 'verify']), raw = rnd(32), k = Array.from({ length: n - 1 }, (_, i) => (c.keys.has(i + 1) ? b64(c.keys.get(i + 1)) : null));
  const m = [...new Set([c.member, ...members])].sort(), sig = b64(await S.exportKey('raw', g.publicKey)), { d } = await S.exportKey('jwk', g.privateKey);
  const st = await HKS().signResultKeys({ n, keys: [...(c.st?.keys || []), { n, sig, copy: await sha(raw) }], members: m });
  const bundle = te.encode(JSON.stringify({ n, d, k: [...k, b64(raw)], m })), to = [...c.crew.keys.values()].filter((x) => x.live && c.crew.trusted.has(x.id) && m.includes(x.member));
  await post(U + '/keys', { again, st, wraps: await Promise.all(to.map((x) => Crew.wrapFor(space(c.lab), n, bundle, x))) });
  localStorage.setItem(seenAt(c.lab), JSON.stringify({ signer: st.signer, n, keys: st.keys }));
}
/** Ключ устарел: у кого то право забрали, место закрыли или сменился ключ HKS лаборатории. */
const stale = (c) => !!c.own && (c.dead || c.own.m.some((id) => !c.roster.includes(id)) || c.st.signer !== HKS().server()?.sigPub);
/** Кому владелец открыл результаты, но ключ ещё не выдан. Сам он никому не выдаётся: список людей присылает сервер, решает владелец. */
const waiting = (c) => c.roster.filter((id) => !c.own?.m.includes(id) && id !== c.member);

let line = Promise.resolve();
const once = (fn) => (line = line.then(fn, fn));   // одно за другим: два поколения сразу не создаются
/** Компьютер владельца, в фоне: заменить устаревший ключ. Новых людей не добавляет. */
const tend = (member) => once(async () => { const c = { ...await load(member), member }; if (HKS()?.state() === 'ready' && stale(c)) await renew(c, c.own.m.filter((id) => c.roster.includes(id))); });
/** Владелец выдаёт ключ тем, кому открыл результаты. again: прежний ключ потерян вместе со всеми компьютерами. */
const grant = (member, ids = [], again = false) => once(async () => {
  if (again) return restart(member, ids);
  const c = { ...await load(member), member };
  if (c.st && !c.own) throw fail('res_no_lab_key');
  const m = [...(c.own?.m || []), ...ids].filter((id) => c.roster.includes(id));
  if (!c.own || stale(c) || m.some((id) => !c.own.m.includes(id))) await renew(c, m);
});
/** Начать заново, только по решению владельца: ключ потерян или список не подтверждается. Прежние ключи в новый список не берём, номер идёт дальше. */
async function restart(member, ids) {
  await Crew.start(member); const d = await get(U + '/keys'), was = seen(d.lab), n = d.st?.n || 0; if (n < (was?.n || 0)) throw fail('res_list_old');
  await renew({ ...d, member, st: { n, keys: [] }, keys: new Map(), crew: await Crew.load(d.chat) }, ids.filter((id) => d.roster.includes(id)), true);
}
/** Передать связку новым компьютерам тех, кто в её составе. */
async function share(member) {
  const c = await load(member), list = await get(U + '/gaps'), items = []; if (!c.own) return;
  const bundle = te.encode(JSON.stringify({ n: c.own.n, d: c.own.d, k: Array.from({ length: c.own.n }, (_, i) => (c.keys.has(i + 1) ? b64(c.keys.get(i + 1)) : null)), m: c.own.m }));
  for (const id of list) { const k = c.crew.keys.get(id); if (k?.live && c.crew.trusted.has(id) && c.own.m.includes(k.member)) items.push(await Crew.wrapFor(space(c.lab), c.own.n, bundle, k)); }
  if (items.length) await post(U + '/wraps', { n: c.own.n, items });
}

// ---- Ключ пациента: запоминаем при первой отправке. Новый без подписи прежним подтверждает человек, как в переписке. ----
const pinsAt = (lab) => 'hk_res_pins:' + lab, pins = (lab) => JSON.parse(localStorage.getItem(pinsAt(lab)) || '{}');
const pin = (lab, id, k) => localStorage.setItem(pinsAt(lab), JSON.stringify({ ...pins(lab), [id]: { encPub: k.encPub, sigPub: k.sigPub } }));
const same = (a, b) => a.encPub === b.encPub && a.sigPub === b.sigPub;
async function follows(id, from, to, chain) {
  let at = from;
  for (const r of chain || []) {
    if (r.oldEnc !== at.encPub || r.oldSig !== at.sigPub || !await verified(r.oldSig, r.proof, ['hk-rotate', id, r.oldEnc, r.oldSig, r.newEnc, r.newSig].join('|'))) continue;
    at = { encPub: r.newEnc, sigPub: r.newSig }; if (same(at, to)) return true;
  }
  return false;
}
/** Ключ пациента. p: { id, key, chain } с сервера. ok: ключ, который человек только что подтвердил. */
async function patientKey(lab, p, ok) {
  if (!p.key) throw fail('res_patient_no_key');
  // Тот же человек в переписке на этом компьютере: ключ должен сойтись и с тем, что запомнили там.
  for (const old of ok && same(ok, p.key) ? [] : [pins(lab)[p.id], HKS()?.pinned(p.id)]) if (old && !same(old, p.key) && !await follows(p.id, old, p.key, p.chain)) throw fail('res_patient_changed', { key: p.key });
  pin(lab, p.id, p.key); return p.key;
}

// ---- Файл ----
async function wrapFor(patient, pub, k) {
  const e = await S.generateKey(EC, true, ['deriveBits']), eph = new Uint8Array(await S.exportKey('raw', e.publicKey)), bits = await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', unb64(pub), EC, false, []) }, e.privateKey, 256);
  const wk = await S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: eph, info: te.encode('hk-e2ee-wrap|' + patient) }, await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt']), iv = rnd(12);
  return { e: b64(eph), w: b64(cat(iv, await S.encrypt({ name: 'AES-GCM', iv }, wk, k))) };
}
const ready = (c) => { if (!c.own) throw fail('res_no_lab_key'); return c; };
/** Зашифровать файл для пациента и для лаборатории. r: { appt, tests: [[номер, название]], prev }. Возвращает { blob, body } для отправки. */
async function seal(c, patient, r, file, ok) {
  ready(c); if (HKS().RES.mime(file.type) !== file.type) throw fail('res_bad_file');
  const key = await patientKey(c.lab, patient, ok), id = crypto.randomUUID(), k = rnd(32), iv = rnd(12), miv = rnd(12), R = HKS().RES, ck = await aes(k);
  const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(R.ad(id)) }, ck, await file.arrayBuffer()));
  const m = await S.encrypt({ name: 'AES-GCM', iv: miv, additionalData: te.encode(R.meta(id)) }, ck, te.encode(JSON.stringify({ name: String(file.name || 'file').slice(0, 200), mime: file.type, size: file.size })));
  const row = { ...r, id, v: 1, prev: r.prev || null, n: c.own.n, at: new Date().toISOString(), hash: await sha(ct), env: JSON.stringify({ v: 1, ...await wrapFor(patient.id, key.encPub, k), iv: b64(iv), miv: b64(miv), m: b64(m) }) };
  return { blob: new Blob([ct], { type: 'application/octet-stream' }), body: { ...row, lab: b64(await shut(c.keys.get(c.own.n), k, labText(c.lab, row))), sig: await sign(c.signer, await R.file(c.lab, patient.id, row)) } };
}
/** Ключ файла из копии лаборатории. */
async function fileKey(c, r) { const raw = c.keys.get(r.ln); if (!raw || !r.lk) throw fail('res_closed'); return unshut(raw, unb64(r.lk), labText(c.lab, { id: r.id, n: r.ln })); }
/** Подпись строки: её ставил один из ключей результатов этой лаборатории. */
async function genuine(c, patient, r) { const k = c.st.keys.find((x) => x.n === r.n); if (!k || !await verified(k.sig, r.sig, await HKS().RES.file(c.lab, patient, r))) throw fail('res_forged'); }
/** Номера строк, у которых подпись верна. */
async function genuineOf(c, patient, rows) { const ok = new Set(); for (const r of rows) if (r.env) await genuine(c, patient, r).then(() => ok.add(r.id), () => {}); return ok; }
/** Компьютеры сотрудника, которым будет передан ключ: { code, trusted }. */
async function places(member, who) { const c = await load(member), out = []; for (const k of c.crew.keys.values()) if (k.live && k.member === who) out.push({ code: await Crew.code(k), trusted: c.crew.trusted.has(k.id) }); return out; }
/** Отправить тот же файл ещё раз: пациент создал новый ключ. */
async function again(c, patient, r, ok) {
  ready(c); await genuine(c, patient.id, r);
  const key = await patientKey(c.lab, patient, ok), k = await fileKey(c, r), old = JSON.parse(r.env), row = { ...r, v: r.v + 1, n: c.own.n, at: new Date().toISOString(), env: JSON.stringify({ ...old, ...await wrapFor(patient.id, key.encPub, k) }) };
  return { v: row.v, n: row.n, at: row.at, env: row.env, sig: await sign(c.signer, await HKS().RES.file(c.lab, patient.id, row)) };
}
/** Отозвать: пациент увидит отметку, только если она подписана. */
async function stop(c, id, reason) { ready(c); const s = { reason, n: c.own.n, at: new Date().toISOString() }; return { ...s, sig: await sign(c.signer, HKS().RES.stop(c.lab, id, s)) }; }
const metaOf = async (c, r) => { const e = JSON.parse(r.env); return JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: unb64(e.miv), additionalData: te.encode(HKS().RES.meta(r.id)) }, await aes(await fileKey(c, r)), unb64(e.m)))); };
/** Открыть свою копию: { meta, blob }. */
async function open(c, patient, r, buf) {
  await genuine(c, patient, r); if (await sha(buf) !== r.hash) throw fail('res_forged');
  const e = JSON.parse(r.env), meta = await metaOf(c, r);
  return { meta, blob: new Blob([await S.decrypt({ name: 'AES-GCM', iv: unb64(e.iv), additionalData: te.encode(HKS().RES.ad(r.id)) }, await aes(await fileKey(c, r)), buf)], { type: HKS().RES.mime(meta.mime) }) };
}
/** Код для сверки с пациентом: такой же он видит в приложении. */
const code = async (key) => { const h = new Uint8Array(await S.digest('SHA-256', te.encode(`hk-res|code|${key.encPub}|${key.sigPub}`))); return Array.from({ length: 6 }, (_, i) => String(((h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2]) % 10000).padStart(4, '0')).join(' '); };

export const Results = { load, relist, listCode, tend, grant, share, waiting, stale, seal, again, stop, open, metaOf, code, genuineOf, places };
