// Сообщения: список переписок слева, открытая переписка справа. Текст и файлы шифруются на этом компьютере.
import { $, api, avatar, clock, confirmDialog, dayLong, dayShort, dialog, draw, empty, errText, fileUrl, get, html, icon, loading, localDay, post, run, toast, viewer, when } from '../core.mjs';
import { E2, ready, restoreDialog, safetyDialog } from '../secure.mjs';
import { dial } from '../calls.mjs';
import { statusTag } from '../appts.mjs';
import { hm, local } from '../day.mjs';
import { has, matches, serviceText, tr } from '../i18n.mjs';

const KIND = { photo: tr('Фото'), video: tr('Видео'), voice: tr('Голосовое сообщение'), doc: tr('Документ'), geo: tr('Место на карте'), call: tr('Звонок') };
const LIMIT = { image: 10, video: 25, document: 15 };   // МБ, как на сервере
const kindOf = (f) => (/^image\/(jpeg|png|webp|gif)$/.test(f.type) ? 'image' : /^video\/(mp4|webm|quicktime)$/.test(f.type) ? 'video' : 'document');
const TYPE = { image: 'photo', video: 'video', document: 'doc' };
const LOCKED = { forged: tr('Сообщение скрыто: подпись отправителя не подтверждена'), peer_key_pending: tr('Сообщение откроется, когда вы подтвердите новый ключ собеседника') };
const UNSURE = tr('Отправлено без шифрования, отправитель не подтверждён');
const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + tr(' МБ') : Math.max(1, Math.round((n || 0) / 1024)) + tr(' КБ'));

/** Расшифровать сообщение на месте. Ключ каждого сообщения одноразовый, поэтому открытое e2ee.js хранит на устройстве. */
async function openMsg(chatId, peerId, m) {
  // Эти поля ставит только этот компьютер: присланные сервером не считаются.
  for (const k of ['file', 'unsure', 'locked']) delete m[k];
  if (!m.enc) { m.unsure = m.type !== 'call'; return m; }
  try {
    let p, by;
    try { ({ p, by } = await E2.open(chatId, m.enc, peerId, m.id)); }
    catch (e) { let c = await E2.cached(m.id); if (!c && await E2.histFetch(chatId)) c = await E2.cached(m.id); if (!c) throw e; p = c.p; by = c.f; }
    Object.assign(m, { body: p.body || '', reply: p.reply || null, location: p.location || null, file: p.media || null });
    // Зашифровал не тот, от чьего имени показано сообщение: так бывает у отправленных до включения шифрования.
    m.unsure = !!by && by !== (m.me ? E2.me() : peerId);
  } catch (e) { Object.assign(m, { locked: e.code || 'no_key', body: '', reply: null, location: null }); }
  return m;
}

export default async function (el, { me, can, go, arg, alive, refreshCounts }) {
  let list = [], cur = null, turn = 0, busy = false, sending = false, lastTyping = 0;
  const drafts = new Map();   // недописанный текст каждой переписки
  draw(el, html`<div class="chats"><section class="card chat-list"><h1>Сообщения</h1><input type="search" class="search" placeholder="Поиск по имени или нику" aria-label="Поиск"><div id="keybar"></div><div id="list">${loading}</div></section><section class="card thread" id="thread">${empty(tr('Выберите переписку'))}</section></div>`);
  let state = await ready();
  const keybar = () => draw($('#keybar', el), state === 'restore' ? html`<button class="banner" data-restore>${icon('lock')}Переписка на этом компьютере ещё закрыта. Открыть</button>` : state === 'error' ? html`<button class="banner" data-key>Ключ переписки не загрузился. Повторить</button>` : null);

  // ---- Список ----
  const preview = (l) => (l.me ? tr('Вы: ') : '') + (l.type !== 'text' ? KIND[l.type] || tr('Сообщение') : l.locked ? LOCKED[l.locked] || tr('Зашифрованное сообщение') : l.unsure && !l.me ? UNSURE : l.body);
  function renderList() {
    const q = $('.search', el).value;
    const rows = list.filter((c) => matches(q, `${c.peer.name} @${c.peer.nick || ''}`));
    draw($('#list', el), rows.length ? rows.map((c) => html`<button class="chat ${cur?.id === c.id ? 'on' : ''}" data-chat="${c.id}">${avatar(c.peer.name, c.peer.avatar)}<div><b>${c.peer.name}${c.peer.online && html`<i class="dot" title="В сети"></i>`}</b><small>${c.request ? tr('Запрос на переписку') : preview(c.last)}</small></div><div class="r"><small>${localDay(c.last_at) === localDay() ? clock(c.last_at) : when(c.last_at).split(',')[0]}</small>${c.unread > 0 && html`<i class="cnt">${c.unread}</i>`}</div></button>`) : empty(list.length ? tr('Никого не нашли') : tr('Переписок пока нет')));
  }
  async function loadList() {
    const rows = await get('/app/chats');
    if (state === 'ready') for (const c of rows) await openMsg(c.id, c.peer.id, c.last);
    if (!alive()) return;
    list = rows; renderList();
  }

  // ---- Переписка ----
  function media(m) {
    const id = m.media?.id; if (!id || (m.enc && !m.file)) return null;   // у зашифрованного сообщения открытого файла быть не может
    const src = m.file ? E2.fileReady(id) : fileUrl('/api/app/chats/media/' + id);
    const name = m.file?.name || m.media.name;
    if (!src) {
      if (m.fail) return html`<button class="btn small" data-reload="${m.id}">Файл не загрузился. Повторить</button>`;
      E2.fileURL(id, m.file).catch(() => { m.fail = true; }).finally(() => renderMsgs(false));
      return html`<small>Загрузка файла…</small>`;
    }
    if (m.type === 'photo') return html`<button class="pic" data-pic="${src}"><img src="${src}" alt="Фото"></button>`;
    if (m.type === 'video') return html`<video controls preload="metadata" src="${src}"></video>`;
    if (m.type === 'voice') return html`<audio controls preload="metadata" src="${src}" data-voice="${m.me ? '' : m.id}"></audio>`;
    return html`<a class="file" href="${src}" download="${name}">${icon('page')}<span><b>${name}</b><small>${size(m.file?.size || m.media.size)}</small></span></a>`;
  }
  const callText = (m) => (m.call?.video ? tr('Видеозвонок') : tr('Звонок')) + (m.duration ? ', ' + Math.floor(m.duration / 60) + ':' + String(m.duration % 60).padStart(2, '0') : !m.me ? tr(', пропущен') : m.call?.result === 'busy' ? tr(', занято') : m.call?.result === 'cancelled' ? tr(', отменён') : m.call?.result === 'declined' ? tr(', отклонён') : tr(', не ответили')) + (m.answeredBy !== undefined ? ', ' + tr`принял сотрудник: ${m.answeredBy || tr('общий вход')}` : '') + (m.calledBy !== undefined ? ', ' + tr`звонил сотрудник: ${m.calledBy || tr('общий вход')}` : '');
  function bubble(m) {
    if (m.type === 'call') return html`<div class="sys">${callText(m)}, ${clock(m.created_at)}</div>`;
    const body = m.locked ? html`<em>${LOCKED[m.locked] || ((E2.linkNow()?.all ?? null) !== null && tr('Сообщение ещё загружается с другого компьютера')) || tr('Зашифрованное сообщение. На этом компьютере нет ключа к нему')}</em>`
      : html`${m.fwd && html`<small>Пересланное сообщение</small>`}${m.reply && html`<blockquote><b>${m.reply.who}</b>${m.reply.text}</blockquote>`}${media(m)}${m.type === 'geo' && m.location && html`<span>${m.location.label || tr('Место на карте')}<br><small>${m.location.lat}, ${m.location.lng}</small></span>`}${m.body && html`<span class="txt">${m.body}</span>`}${m.unsure && html`<small class="unsure">${UNSURE}</small>`}`;
    const st = !m.me ? '' : m.waiting ? tr('Ожидает собеседника') : (cur.cursor != null ? m.read_at : cur.readAt && cur.readAt >= m.created_at) ? tr('Прочитано') : (cur.cursor != null ? m.delivered_at : cur.gotAt && cur.gotAt >= m.created_at) ? tr('Доставлено') : tr('Отправлено');
    return html`<div class="msg ${m.me ? 'me' : ''}">${body}<small class="meta">${cur.hearts.has(m.id) && '❤ '}${clock(m.created_at)}${st && ', ' + st}</small></div>`;
  }
  function renderMsgs(stick) {
    const box = $('#msgs', el); if (!box || !cur) return;
    // Пока играет звук или видео, список не перерисовываем: воспроизведение оборвалось бы.
    if (!stick && [...box.querySelectorAll('audio,video')].some((x) => !x.paused)) return;
    const near = stick || box.scrollHeight - box.scrollTop - box.clientHeight < 120, top = box.scrollTop;
    let day = '';
    draw(box, cur.msgs.length + cur.box.length ? [...cur.msgs, ...cur.box].map((m) => { const d = localDay(m.created_at), h = d !== day && html`<div class="sys">${d === localDay() ? tr('Сегодня') : dayLong(d)}</div>`; day = d; return html`${h}${bubble(m)}`; }) : empty(tr('Сообщений пока нет')));
    box.scrollTop = near ? box.scrollHeight : top;
    if (near) box.querySelectorAll('img').forEach((i) => { i.onload = () => { box.scrollTop = box.scrollHeight; }; });
  }
  const seenText = (d) => (d.peerTyping ? (d.peerTypingKind === 'voice' ? tr('записывает голосовое…') : tr('печатает…')) : d.peerOnline ? tr('в сети') : d.peerLastSeen ? tr('был(а) ') + when(d.peerLastSeen) : '');
  function renderThread(c) {
    const write = state === 'ready' && !c.request && !c.blocked;
    draw($('#thread', el), html`<header><button class="round" data-list aria-label="${tr('Назад')}">${icon('left')}</button>${avatar(c.peer.name, c.peer.avatar)}<div><b>${c.peer.name}</b><small id="seen"></small></div>${!c.request && !c.pending && !c.blocked && html`<button class="round" data-dial="audio" aria-label="Позвонить" title="Позвонить">${icon('phone')}</button><button class="round" data-dial="video" aria-label="Позвонить с видео" title="Позвонить с видео">${icon('cam')}</button>`}${me.member && has('booking') && can('appts.view') && !c.request && html`<button class="round" data-appts aria-label="Записи пациента" title="Записи пациента">${icon('board')}</button>`}<button class="round" data-safe aria-label="Шифрование переписки">${icon('lock')}</button></header><div id="keych"></div><div id="msgs">${loading}</div>
      ${c.request ? html`<div class="ask"><p>Человек просит разрешения написать вам. Имя откроется, когда вы примете запрос.</p><button class="btn" data-req="decline">Отклонить</button><button class="btn primary" data-req="accept">Принять</button></div>` : write ? html`<form class="composer"><button type="button" class="round" data-file aria-label="Прикрепить файл">${icon('clip')}</button><textarea rows="1" maxlength="4000" placeholder="Сообщение" aria-label="Сообщение">${drafts.get(c.id) || ''}</textarea><button class="round send" aria-label="Отправить">${icon('send')}</button><input type="file" multiple hidden></form>`
        : html`<p class="empty">${c.blocked ? tr('Вы заблокировали этого собеседника') : tr('Чтобы писать, откройте переписку на этом компьютере')}</p>`}`);
    if (write) { grow(); if (matchMedia('(pointer:fine)').matches) $('textarea', el).focus(); }   // на телефоне клавиатуру открывает сам человек
  }
  // Ключ собеседника сменился: плашка над перепиской, пока новый не подтвердят.
  const keyBanner = (c) => { if (cur === c && $('#keych', el)) draw($('#keych', el), c.keyChanged ? html`<button class="banner" data-safe>${icon('lock')}Ключ шифрования собеседника сменился. Нажмите, чтобы сверить код безопасности</button>` : null); };
  const grow = () => { const t = $('.composer textarea', el); if (t) { t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight + 2) + 'px'; t.style.overflowY = t.scrollHeight > 138 ? 'auto' : 'hidden'; } };

  async function openChat(c) {
    const my = ++turn; cur = Object.assign(c, { msgs: [], box: [], hearts: new Set(), loaded: false, cursor: null, pendingReads: new Set(), reading: false });
    $('.chats', el).classList.add('open'); renderList(); renderThread(c);
    try { await fetchMsgs(my); } catch (e) { if (my === turn && alive()) draw($('#msgs', el), empty(errText(e))); }
  }
  async function fetchMsgs(my) {
    const c = cur, last = c.loaded && c.msgs.at(-1);
    const query = c.loaded && c.cursor != null ? '&cursor=' + encodeURIComponent(c.cursor) : last ? '&after=' + encodeURIComponent(new Date(last.created_at).toISOString()) : '';
    const d = await get(`/app/chats/${c.id}/messages?sync=true${query}`);
    if (state === 'ready') for (const m of d.messages) await openMsg(c.id, c.peer.id, m);
    if (state === 'ready') c.keyChanged = !!(await E2.peerKey(c.peer.id).catch(() => null))?.changed;
    await restoreBox(c);
    if (my !== turn || !alive()) return;
    const had = new Set(c.msgs.map((m) => m.id)), fresh = d.messages.filter((m) => !had.has(m.id));
    const hearts = new Set(d.hearts.map((h) => h.id)), k = (x) => [x.readAt, x.gotAt, [...x.hearts].join()].join('|'), was = k(c), first = !c.loaded;
    c.msgs.push(...fresh); Object.assign(c, { readAt: d.peerReadAt, gotAt: d.peerDeliveredAt, hearts, loaded: true, cursor: typeof d.cursor === 'string' ? d.cursor : null });
    let receiptChanged = false;
    if (c.cursor != null) {
      for (const m of d.messages) if (!m.me && !m.read_at) c.pendingReads.add(m.id);
      c.msgs.sort((a,b) => a.streamSeq && b.streamSeq ? (BigInt(a.streamSeq) < BigInt(b.streamSeq) ? -1 : BigInt(a.streamSeq) > BigInt(b.streamSeq) ? 1 : 0) : new Date(a.created_at)-new Date(b.created_at));
      const receipts = new Map((d.receipts || []).map(x => [x.id,x]));
      for (const m of c.msgs) { const r = receipts.get(m.id); if (r) { if (m.read_at !== r.read_at || m.delivered_at !== r.delivered_at) receiptChanged = true; Object.assign(m,{read_at:r.read_at,delivered_at:r.delivered_at}); } }
    }
    $('#seen', el).textContent = seenText(d); keyBanner(c);
    if (first || fresh.length || receiptChanged || was !== k(c)) renderMsgs(first);
    if (!!d.request !== !!c.request) { await loadList(); const n = list.find((x) => x.id === c.id); if (n && my === turn) openChat(n); return; }
    if (c.pendingReads?.size || c.unread || fresh.some((m) => !m.me)) markRead(c);
    flushBox(c);
  }
  // Прочитано отмечаем, только когда окно действительно перед глазами.
  async function markRead(c) {
    if (cur !== c || !document.hasFocus()) { c.unread = c.unread || 1; return; }
    if (c.reading) return;
    c.reading = true;
    try {
      if (c.cursor == null) await post(`/app/chats/${c.id}/read`);
      else while (cur === c && document.hasFocus() && c.pendingReads?.size) {
        const ids = [...c.pendingReads].slice(0,300); await post(`/app/chats/${c.id}/read`,{ids}); ids.forEach(id => c.pendingReads.delete(id));
      }
      if (cur === c && !c.pendingReads?.size) { c.unread = 0; const row = list.find((x) => x.id === c.id); if (row) row.unread = 0; renderList(); }
      await refreshCounts();
    } catch {} finally { c.reading = false; }
  }

  // ---- Отправка ----
  async function deliver(c, payload, file) {
    const peer = c.peer.id, plain = { body: payload.body || '', reply: null, location: null }, body = { type: payload.type };
    if (file) {
      const ef = await E2.encFile(file), up = await api('POST', `/app/chats/${c.id}/media?enc=1&kind=${kindOf(file)}`, ef.blob);
      body.mediaId = up.id; plain.media = { ...ef.info, name: file.name || 'file' };
    }
    body.enc = await E2.encrypt(c.id, plain, peer);
    if (!body.enc) throw Object.assign(new Error('e2ee'), { code: 'e2ee_error' });
    const m = await post(`/app/chats/${c.id}/messages`, body);
    // Своё сообщение с сервера здесь уже не расшифровать, поэтому копия сохраняется на устройстве.
    await E2.keep(m.id, c.id, plain).catch(() => {});
    if (file) E2.fileSet(m.media.id, URL.createObjectURL(file));
    Object.assign(m, { body: plain.body, file: plain.media || null });
    if (!c.msgs.some((x) => x.id === m.id)) c.msgs.push(m);
  }
  async function send(payload, file) {
    const c = cur, pr = await E2.peerReady(c.peer.id);
    if (pr.changed) { c.keyChanged = true; keyBanner(c); throw Object.assign(new Error('e2ee'), { code: 'peer_key_changed' }); }
    if (pr.wait) {   // у собеседника ещё нет ключа (или сервер не показывает его устройств): сообщение подождёт на этом компьютере
      await E2.outbox.add({ sid: c.id, payload, upload: file ? { file, name: file.name } : null, local: { type: payload.type, text: payload.body || '', name: file?.name, size: file?.size } });
      await restoreBox(c); toast(tr('Сообщение уйдёт, когда собеседник откроет HealKap'));
    } else await deliver(c, payload, file);
    if (cur === c) renderMsgs(true);
    loadList().catch(() => {});
  }
  async function restoreBox(c) {
    const items = await E2.outbox.list(c.id).catch(() => []);
    c.box = items.map((x) => ({ id: x.id, me: true, type: 'text', body: x.payload.body || tr('Файл: ') + (x.upload?.name || ''), created_at: new Date(x.at).toISOString(), waiting: true }));
  }
  async function flushBox(c) {
    if (!c.box?.length || c.flushing || state !== 'ready' || Date.now() - (c.flushAt || 0) < 15000) return;
    c.flushing = true; c.flushAt = Date.now();
    try {
      const pr = await E2.peerReady(c.peer.id, true); if (pr.wait || pr.changed) return;
      for (const x of await E2.outbox.list(c.id)) { await deliver(c, x.payload, x.upload?.file); await E2.outbox.remove(x.id); }
      await restoreBox(c); if (cur === c) renderMsgs(true);
    } catch {} finally { c.flushing = false; }
  }
  async function sendText() {
    const t = $('.composer textarea', el), c = cur, body = t.value.trim();
    if (!body || sending) return;
    sending = true; t.value = ''; drafts.delete(c.id); grow();
    try { await send({ type: 'text', body }); }
    catch (e) { toast(errText(e)); drafts.set(c.id, body); if (cur === c && !t.value) { t.value = body; grow(); } }
    finally { sending = false; }
  }
  async function sendFiles(files) {
    if (!cur || cur.request || cur.blocked || state !== 'ready') return;
    const c = cur;
    for (const f of files) {
      if (cur !== c) return;
      const k = kindOf(f);
      if (!f.size || f.size > LIMIT[k] * 1048576) { toast(f.size ? tr`«${f.name}» больше ${LIMIT[k]} МБ` : tr`«${f.name}» пустой`); continue; }
      toast(tr('Отправляем: ') + f.name);
      try { await send({ type: TYPE[k] }, f); } catch (e) { toast(errText(e)); return; }
    }
  }

  /** Записи этого пациента: во время разговора их можно открыть, перенести или продлить. */
  async function appts(peer) {
    const list = await get('/app/clinic/appts/peer/' + peer.id);
    dialog(tr('Записи пациента'), html`<p class="muted">${peer.name}</p>${list.length ? html`<ul class="rows">${list.map((a, i) => { const l = local(a.at, a.tz); return html`<li><button type="button" data-k="${i}"><div><b>${dayShort(l.day)}, ${hm(l.min)}, ${a.doctor}</b><small>${[tr`${a.minutes} мин`, a.room, serviceText(a.service)].filter(Boolean).join(', ')}</small></div>${statusTag(a.status)}</button></li>`; })}</ul>` : empty(tr('Предстоящих записей нет'))}`, {
      onClick: (b, close) => { const a = list[b.dataset.k]; close(); go('board', { branch: a.branchId, day: a.day, appt: a.id }); } });
  }

  // ---- События ----
  const afterKey = async () => { state = await ready(); if (!alive()) return; keybar(); await loadList(); if (cur) openChat(list.find((c) => c.id === cur.id) || cur); };
  // Прежний компьютер мог ещё не отправить копию последних сообщений: закрытые проверяем ещё два раза.
  // Обновляются только сообщения: поле ввода не перерисовывается, курсор остаётся на месте.
  const recheck = async () => {
    const c = cur, shut = alive() && state === 'ready' && c ? c.msgs.filter((m) => m.locked) : []; if (!shut.length) return;
    for (const m of shut) await openMsg(c.id, c.peer.id, m);
    if (!alive() || cur !== c) return;
    renderMsgs(false); await loadList();
  };
  const afterCode = () => { afterKey(); for (const ms of [6e3, 25e3]) setTimeout(() => recheck().catch(() => {}), ms); };
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if ('list' in d) { cur = null; turn++; $('.chats', el).classList.remove('open'); draw($('#thread', el), empty(tr('Выберите переписку'))); renderList(); return; }
    if (d.chat) openChat(list.find((c) => c.id === d.chat));
    if ('restore' in d) restoreDialog(afterCode, me.member?.role === 'owner');
    if ('key' in d) run(b, afterKey);
    if ('safe' in d) state === 'ready' ? safetyDialog(cur.peer.id, cur.peer.name, afterKey) : state === 'restore' && restoreDialog(afterCode, me.member?.role === 'owner');
    if (d.dial) dial(cur, d.dial === 'video');
    if ('appts' in d) run(b, () => appts(cur.peer));
    if ('file' in d) $('.composer input', el).click();
    if (d.pic) viewer(d.pic);
    if (d.reload) { const m = cur.msgs.find((x) => x.id === d.reload); m.fail = false; renderMsgs(false); }
    if (d.req) {
      const c = cur, act = async () => { await post(`/app/chats/${c.id}/${d.req}`); await loadList(); const n = list.find((x) => x.id === c.id); if (n) openChat(n); else { cur = null; turn++; draw($('#thread', el), empty(tr('Выберите переписку'))); } refreshCounts(); };
      d.req === 'accept' ? run(b, act) : confirmDialog(tr('Отклонить запрос?'), tr('Переписка исчезнет из списка. Отправитель об этом не узнает.'), tr('Отклонить'), act);
    }
  };
  el.addEventListener('submit', (e) => { e.preventDefault(); sendText(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches('.composer textarea')) { e.preventDefault(); sendText(); } });
  el.addEventListener('input', (e) => {
    if (e.target.matches('.search')) return renderList();
    if (!e.target.matches('.composer textarea')) return;
    grow(); drafts.set(cur.id, e.target.value);
    if (Date.now() - lastTyping > 2500 && !cur.pending) { lastTyping = Date.now(); post(`/app/chats/${cur.id}/typing`, { kind: 'text' }).catch(() => {}); }
  });
  el.addEventListener('change', (e) => { if (e.target.type === 'file') { sendFiles([...e.target.files]); e.target.value = ''; } });
  el.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length && e.target.matches('.composer textarea')) { e.preventDefault(); sendFiles(f); } });
  el.addEventListener('drop', (e) => { if (e.dataTransfer?.files.length && e.target.closest('#thread')) sendFiles([...e.dataTransfer.files]); });
  el.addEventListener('play', (e) => { const id = e.target.dataset?.voice; if (id && !e.target.dataset.sent) { e.target.dataset.sent = '1'; post(`/app/chats/${cur.id}/messages/${id}/listened`).catch(() => {}); } }, true);

  keybar(); await loadList();
  const want = arg && list.find((c) => c.id === arg); if (want) openChat(want);
  let n = 0;
  const tick = async () => {
    if (busy || document.hidden) return; busy = true;
    try { if (cur?.loaded) await fetchMsgs(turn); if (++n % 4 === 0) await loadList(); } catch {} finally { busy = false; }
  };
  const t = setInterval(tick, 4000), onFocus = () => { if (cur?.unread || cur?.pendingReads?.size) markRead(cur); };
  addEventListener('focus', onFocus); addEventListener('hk-moved', afterKey);
  return () => { clearInterval(t); removeEventListener('focus', onFocus); removeEventListener('hk-moved', afterKey); };
}
