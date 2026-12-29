// Звонки пациентов и звонок пациенту (dial). Входящий звонит у всех, кому владелец это включил, отвечает первый. Голос и видео идут напрямую между устройствами (WebRTC), сервер их не видит.
// Кому звонить, кто занят и кто успел первым, решает сервер (server/src/clinic-calls.js). С закрытым экраном звонок слышен, но без имени.
import { $, avatar, draw, errText, get, html, icon, post, run, toast } from './core.mjs';
import { tr } from './i18n.mjs';

const END = { missed: tr('Не ответили на звонок'), declined: tr('Собеседник отклонил звонок'), lost: tr('Связь прервалась'), failed: tr('Не удалось соединиться'), limit: tr('Прошёл час, разговор завершён') };
const MAX = 3600e3, tone = (k) => { try { window.hkCallTone?.[k](); } catch {} };
let ctx = null, C = null, asking = false, worker = null, note = null, title = '', freeTone = null;
const gone = new Set(), wire = 'BroadcastChannel' in window ? new BroadcastChannel('hk-calls') : null;   // соседние вкладки этого же человека
if (wire) wire.onmessage = (e) => { gone.add(e.data); if (C?.id === e.data && C.state !== 'talk') close(); };

/** Идёт ли разговор: в это время экран сам не закрывается. */
export const talking = () => C?.state === 'talk';
/** ctx: { go, locked(): закрыт ли экран }. Вызывается, когда человек с этим правом вошёл; null: вышел. */
export function listen(next) {
  ctx = next;
  if (!ctx) { hangUp(); worker?.terminate(); worker = null; return; }
  if (!worker) { worker = new Worker('/clinic/beat.js'); worker.onmessage = check; }
  check();
}

async function check() {
  if (!ctx || asking || talking()) return;
  asking = true; const who = ctx;
  try {
    const k = await get('/app/calls/incoming');
    if (ctx !== who || talking()) return;
    if (!k.id || gone.has(k.id)) { if (C) close(); return; }
    if (C?.id !== k.id || !!C.locked !== !!k.locked || !$('#call')?.open) ring(k);
  } catch { /* нет связи: спросим через 3 секунды */ } finally { asking = false; }
}

function box() {
  let d = $('#call');
  if (!d) { d = document.createElement('dialog'); d.id = 'call'; d.tabIndex = -1; d.addEventListener('cancel', (e) => e.preventDefault()); d.onclick = press; document.body.append(d); }
  return d;
}
/** Показать окно. top: поверх всего, даже открытой формы; иначе в углу, и кабинетом можно пользоваться. */
function show(raw, cls, top) {
  const d = box(); if (d.open) d.close();
  d.className = cls; draw(d, raw); top ? d.showModal() : d.show();
  if (top) d.focus();   // не кнопка: пробел или Enter из недописанного сообщения не должны ответить на звонок
}
const kind = (k) => (k.video ? tr('Входящий видеозвонок') : tr('Входящий звонок'));
function ring(k) {
  const again = C?.id === k.id;
  C = { ...k, state: 'ring' };
  show(k.locked ? html`<div class="call-in"><b>${kind(k)}</b><p class="muted">Откройте экран, чтобы ответить</p></div>`
    : html`<div class="call-in">${avatar(k.from.name, k.from.avatar)}<h2>${k.from.name}</h2><p class="muted" role="alert">${kind(k)}</p><div class="actions"><button class="btn danger" data-c="decline">Отклонить</button><button class="btn go" data-c="answer">${icon(k.video ? 'cam' : 'phone')}<span>Ответить</span></button></div></div>`, k.locked ? 'shut' : 'in', !k.locked);
  if (again) return;
  sound(); title ||= document.title; document.title = kind(k);
  const name = k.locked ? '' : k.from.name;
  if (window.hkDesktop) window.hkDesktop.notify(kind(k), name, 'call');
  else if (document.hidden && 'Notification' in window && Notification.permission === 'granted') { note = new Notification(kind(k), { body: name, tag: 'hk-call', requireInteraction: true }); note.onclick = () => { focus(); note?.close(); }; }
}
/** Мелодия играет в одной вкладке, даже если их открыто несколько. */
function sound() {
  if (!navigator.locks) return tone('ringtone');
  navigator.locks.request('hk-ring', { ifAvailable: true }, (l) => (l && C?.state === 'ring' ? new Promise((ok) => { freeTone = ok; tone('ringtone'); }) : null)).catch(() => {});
}
function hush() { tone('stop'); freeTone?.(); freeTone = null; note?.close(); note = null; if (title) { document.title = title; title = ''; } }
const drop = (c) => { clearInterval(c.poll); clearInterval(c.clock); try { c.pc?.close(); } catch {} c.stream?.getTracks().forEach((t) => t.stop()); };
function close(text) {
  const c = C; C = null; hush();
  if (c) { if (c.state === 'talk') tone('end'); drop(c); }
  const d = $('#call'); if (d) { if (d.open) d.close(); draw(d, ''); }
  if (text) toast(text);
}
const end = (id, reason) => fetch(`/api/app/calls/${id}/end`, { method: 'POST', keepalive: true, headers: { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: JSON.stringify({ reason }) }).catch(() => {});
/** Положить трубку: по кнопке, при выходе и при закрытии экрана. */
export async function hangUp(reason = 'hangup') { const c = C; if (c?.state === 'talk') { const sent = c.id && end(c.id, reason); close(END[reason]); await sent; } else close(); }
addEventListener('pagehide', () => { if (talking() && C.id) end(C.id, 'hangup'); });

const gathered = (pc) => (pc.iceGatheringState === 'complete' ? null : new Promise((ok) => { const t = setTimeout(ok, 4000); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }); }));
const camera = () => navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 } } }).then((s) => s.getVideoTracks()[0]);
/** Окно разговора, микрофон, камера и соединение: одинаково, кто бы ни звонил. null: не вышло или уже положили трубку. */
async function connect(c, status) {
  show(html`<header>${avatar(c.from.name, c.from.avatar)}<div><b>${c.from.name}</b><small id="call-st" role="status">${status}</small></div><button class="round" data-c="chat" aria-label="Открыть переписку" title="Открыть переписку">${icon('chat')}</button><button class="round" data-c="big" aria-label="Развернуть" title="Развернуть">${icon('full')}</button></header>
    <div class="screen"><video id="call-you" autoplay playsinline></video><video id="call-me" autoplay playsinline muted></video></div>
    <div class="keys"><button class="round" data-c="mute" aria-pressed="false" aria-label="Выключить микрофон" title="Выключить микрофон">${icon('mic')}</button><button class="round" data-c="cam" aria-pressed="false" aria-label="Камера" title="Камера">${icon('cam')}</button><button class="btn danger" data-c="end">Завершить</button></div>`, 'talk', false);
  try { c.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { if (c.id) end(c.id, 'failed'); if (C === c) close(tr('Нет доступа к микрофону. Разрешите его в настройках браузера или компьютера')); return null; }
  const cam = c.video && await camera().catch(() => null);   // нет камеры: отвечаем только голосом
  if (cam) c.stream.addTrack(cam);
  if (C !== c) { drop(c); cam && cam.stop(); return null; }
  const pc = c.pc = new RTCPeerConnection({ iceServers: c.iceServers || [] }), you = new MediaStream();
  c.audio = new Audio(); c.audio.autoplay = true; c.audio.srcObject = you; $('#call-you').srcObject = you; $('#call-you').muted = true;
  c.stream.getTracks().forEach((t) => pc.addTrack(t, c.stream)); self(c);
  const side = (ch) => { c.dc = ch; ch.onmessage = (m) => { try { const x = JSON.parse(m.data); if ('cam' in x) seen(!!x.cam); } catch {} }; };
  if (c.out) { side(pc.createDataChannel('hk')); if (!cam) pc.addTransceiver('video', { direction: 'sendrecv' }); } else pc.ondatachannel = (e) => side(e.channel);   // место для видео есть всегда: камеру можно включить во время разговора
  pc.ontrack = ({ track: t }) => {
    you.addTrack(t); c.audio.play().catch(() => {});
    if (t.kind !== 'video') return;
    t.onunmute = () => seen(true); t.onmute = t.onended = () => seen(false); if (!t.muted) seen(true);
  };
  pc.onconnectionstatechange = () => {
    if (C !== c) return;
    if (pc.connectionState === 'connected' && !c.from0) { c.from0 = Date.now(); c.clock = setInterval(tick, 1000); tick(); }
    if (pc.connectionState === 'failed') hangUp('failed');
  };
  return pc;
}
/** Позвонить собеседнику по переписке. chat: { id, peer }. */
export async function dial(chat, video) {
  if (C) return;
  const c = C = { state: 'talk', out: true, id: null, chatId: chat.id, video, from: chat.peer };
  tone('ringback');
  try {
    c.iceServers = (await get('/app/ice')).iceServers; if (C !== c) return;
    const pc = await connect(c, video ? tr('Видеовызов…') : tr('Вызов…')); if (!pc) return;
    await pc.setLocalDescription(await pc.createOffer()); await gathered(pc);
    if (C !== c) return drop(c);
    c.id = (await post(`/app/chats/${c.chatId}/calls`, { video: !!video, offer: pc.localDescription.sdp })).id;
  } catch (e) { if (C === c) close(e.code === 'busy' ? tr('Собеседник сейчас говорит по телефону') : errText(e)); return; }
  if (C !== c) return end(c.id, 'cancelled');
  c.poll = setInterval(() => state(c), 1500);
}
async function answer() {
  const c = C; c.state = 'talk'; hush(); gone.add(c.id); wire?.postMessage(c.id);
  const pc = await connect(c, tr('Соединение…')); if (!pc) return;
  try {
    await pc.setRemoteDescription({ type: 'offer', sdp: c.offer });
    pc.getTransceivers().forEach((t) => { if (t.receiver.track?.kind === 'video' && t.direction === 'recvonly') t.direction = 'sendrecv'; });
    await pc.setLocalDescription(await pc.createAnswer()); await gathered(pc);
    if (C !== c) return drop(c);
    await post(`/app/calls/${c.id}/answer`, { answer: pc.localDescription.sdp });
  } catch (e) { if (C === c) close(['call_ended', 'busy'].includes(e.code) ? tr('На звонок уже ответили, или он закончился') : END.failed); return; }
  if (C !== c) return end(c.id, 'hangup');
  c.poll = setInterval(() => state(c), 2000);
}
/** Собеседник положил трубку, право забрали или сеанс закончился. */
async function state(c) {
  try {
    const s = await get('/app/calls/' + c.id); if (C !== c) return;
    if (s.status === 'ended') return close(END[s.endReason] || tr('Звонок завершён'));
    if (!c.out || !s.answer || c.taken) return;
    c.taken = true; tone('stop'); const el = $('#call-st'); if (el && !c.from0) el.textContent = tr('Соединение…');
    await c.pc.setRemoteDescription({ type: 'answer', sdp: s.answer }).catch(() => { if (C === c) hangUp('failed'); });
  }
  catch (e) { if (C === c && [401, 403, 404, 423].includes(e.status)) close(tr('Звонок завершён')); }
}
function tick() {
  if (!C?.from0) return; const s = Math.floor((Date.now() - C.from0) / 1000), el = $('#call-st');
  if (s * 1000 > MAX) return hangUp('limit');
  if (el) el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
const seen = (on) => box().classList.toggle('sees', on);   // камера собеседника включена
function self(c) {
  const t = c.stream.getVideoTracks()[0], v = $('#call-me'), b = $('[data-c=cam]', box());
  v.srcObject = t ? new MediaStream([t]) : null; box().classList.toggle('shown', !!t); b.classList.toggle('on', !!t); b.setAttribute('aria-pressed', !!t);
}
async function cam(c) {
  const tr0 = c.pc?.getTransceivers().find((t) => t.receiver.track?.kind === 'video'), old = c.stream.getVideoTracks()[0];
  if (!tr0) return;
  if (old) { old.stop(); c.stream.removeTrack(old); await tr0.sender.replaceTrack(null); }
  else {
    const t = await camera().catch(() => null); if (!t) return toast(tr('Камера не найдена или занята'));
    if (C !== c) return t.stop();
    c.stream.addTrack(t); await tr0.sender.replaceTrack(t);
  }
  try { c.dc?.send(JSON.stringify({ cam: !old })); } catch {}
  self(c);
}
function press(e) {
  const b = e.target.closest('[data-c]'), c = C; if (!b || !c) return;
  ({
    answer: () => { if (c.state === 'ring') answer(); },
    decline: () => { gone.add(c.id); wire?.postMessage(c.id); end(c.id, 'declined'); close(); },
    end: () => hangUp(), chat: () => ctx?.go('chats', c.chatId), big: () => box().classList.toggle('big'),
    mute: () => { const t = c.stream?.getAudioTracks()[0]; if (!t) return; t.enabled = !t.enabled; b.classList.toggle('off', !t.enabled); b.setAttribute('aria-pressed', !t.enabled); },
    cam: () => { if (c.stream) run(b, () => cam(c)); },
  })[b.dataset.c]();
}

// ---- Разрешения браузера спрашиваем заранее: во время звонка на вопрос может не хватить времени. Программе для компьютера они не нужны. ----
const LATER = 'hk_clinic_call_ask';
export async function askAccess(el) {
  if (!el || window.hkDesktop || localStorage.getItem(LATER)) return;
  const mic = await navigator.permissions?.query({ name: 'microphone' }).then((p) => p.state, () => 'granted'), push = 'Notification' in window ? Notification.permission : 'granted';
  if (!el.isConnected || (mic !== 'prompt' && push !== 'default')) return;
  draw(el, html`<div class="callbar">${icon('phone')}<span>Вам звонят пациенты. Разрешите микрофон и уведомления, чтобы не пропустить звонок</span><button class="btn small primary" data-yes>Разрешить</button><button class="btn small" data-no>Не сейчас</button></div>`);
  const off = () => { localStorage.setItem(LATER, '1'); draw(el, ''); };
  $('[data-no]', el).onclick = off;
  $('[data-yes]', el).onclick = (e) => run(e.currentTarget, async () => {
    tone('unlock');
    if (push === 'default') await Notification.requestPermission();
    await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()), () => toast(tr('Нет доступа к микрофону. Разрешите его в настройках браузера или компьютера')));
    off();
  });
}
