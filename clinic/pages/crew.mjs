// Чат сотрудников: общий и личные. Виден всем, у кого есть свой вход. Текст и файлы шифруются на этом компьютере (crew-keys.mjs).
import { $, api, avatar, clock, confirmDialog, dayLong, dialog, draw, empty, errText, get, html, icon, loading, localDay, post, run, toast, viewer, when } from '../core.mjs';
import { Crew } from '../crew-keys.mjs';
import { jobOf } from '../perms.mjs';
import { matches, plural, tr } from '../i18n.mjs';

const MAX = 25, LOCKED = { forged: tr('Сообщение скрыто: подпись отправителя не подтверждена'), fresh: tr('Сообщение откроется, когда новый компьютер коллеги подтвердят'), moved: tr('Сообщение откроется, когда коллега подтвердит ваш новый компьютер'), wait: tr('Сообщение откроется, когда кто нибудь из коллег откроет кабинет') };
const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + tr(' МБ') : Math.max(1, Math.round((n || 0) / 1024)) + tr(' КБ'));

export default async function (el, { me, can, arg, alive, refreshCounts }) {
  el.classList.add('page-chats');
  const mine = me.member.id, drafts = new Map(), urls = new Map();
  let data = null, cur = null, turn = 0, busy = false, sending = false;
  draw(el, html`<div class="chats"><section class="card chat-list"><h1>Сотрудники</h1><input type="search" class="search" placeholder="Поиск по имени" aria-label="Поиск"><div id="ask"></div><div id="list">${loading}</div></section><section class="card thread" id="thread">${empty(tr('Выберите переписку'))}</section></div>`);
  await Crew.start(mine); if (!alive()) return;

  // ---- Список: сверху общий чат, ниже коллеги, и те, с кем ещё не переписывались ----
  const who = (id) => data.people.find((p) => p.id === id), nameOf = (id) => who(id)?.name || tr('Сотрудник');
  const rows = () => { const pair = new Map(data.chats.filter((c) => c.peer).map((c) => [c.peer, c]));
    const list = data.people.filter((p) => p.id !== mine).map((p) => ({ ...(pair.get(p.id) || { id: null, unread: 0, last: null }), peer: p.id, name: p.name, sub: p.open ? jobOf(p) : tr('Доступ закрыт'), photo: p.photo, open: p.open }));
    list.sort((a, b) => (b.last?.seq || 0) - (a.last?.seq || 0));
    return [{ ...data.chats.find((c) => c.id === data.all), name: tr('Общий чат'), all: true, open: true }, ...list.filter((c) => c.open || c.last)]; };
  const preview = (m, all) => (m.by === mine ? tr('Вы: ') : all ? nameOf(m.by).split(' ')[0] + ': ' : '') + (m.deleted ? tr('Сообщение удалено') : m.locked ? tr('Зашифрованное сообщение') : m.p?.text || (m.p?.file ? tr('Файл: ') + m.p.file.name : ''));
  const face = (c) => (c.all ? html`<span class="ava">${icon('team')}</span>` : avatar(c.name, c.photo));
  function renderList() {
    const q = $('.search', el).value, list = rows().filter((c) => matches(q, c.name + ' ' + (c.sub || '')));
    draw($('#list', el), list.length ? list.map((c) => html`<button class="chat ${cur && (cur.id === c.id || (c.peer && cur.peer === c.peer)) ? 'on' : ''}" data-chat="${c.all ? 'all' : c.peer}">${face(c)}<div><b>${c.name}</b><small>${c.last ? preview(c.last, c.all) : c.sub || tr('Все, у кого есть вход в кабинет')}</small></div><div class="r"><small>${c.last && (localDay(c.last.at) === localDay() ? clock(c.last.at) : when(c.last.at).split(',')[0])}</small>${c.unread > 0 && html`<i class="cnt">${c.unread}</i>`}</div></button>`) : empty(tr('Никого не нашли')));
  }
  async function loadList() {
    const d = await get('/app/clinic/chat');
    for (const c of d.chats) if (c.last && !c.last.deleted) { const was = data?.chats.find((x) => x.id === c.id)?.last; if (was?.id === c.last.id && was.p) c.last = was; else await Crew.open(c.id, await Crew.load(c.id), c.last).catch(() => { c.last.locked = 'wait'; }); }
    if (!alive()) return; data = d; renderList();
  }

  // ---- Переписка ----
  function media(m) {
    const f = m.p.file, u = urls.get(m.file); if (!m.file) return null;
    if (!u) { Crew.fileUrl(m.file, f).then((x) => urls.set(m.file, x), () => urls.set(m.file, 'bad')).then(() => renderMsgs(false)); urls.set(m.file, 'wait'); }
    if (!u || u === 'wait') return html`<small>Загрузка файла…</small>`;
    if (u === 'bad') return html`<button class="btn small" data-reload="${m.file}">Файл не загрузился. Повторить</button>`;
    if (Crew.isPlay(f.mime) && f.mime.startsWith('image/')) return html`<button class="pic" data-pic="${u}"><img src="${u}" alt="Фото"></button>`;
    if (Crew.isPlay(f.mime) && f.mime.startsWith('video/')) return html`<video controls preload="metadata" src="${u}"></video>`;
    return html`<a class="file" href="${u}" download="${f.name}">${icon('page')}<span><b>${f.name}</b><small>${size(f.size)}</small></span></a>`;
  }
  function bubble(m) {
    const own = m.by === mine, body = m.deleted ? html`<em>${m.deleted === 'owner' ? tr('Сообщение удалил владелец') : tr('Сообщение удалено')}</em>` : m.locked ? html`<em>${LOCKED[m.locked]}</em>` : html`${m.p.file && media(m)}${m.p.text && html`<span class="txt">${m.p.text}</span>`}`;
    const st = own && !m.deleted && cur.peer ? (cur.read >= m.seq ? tr('Прочитано') : tr('Отправлено')) : '';
    return html`<div class="msg ${own ? 'me' : ''}">${cur.all && !own && html`<small class="from">${nameOf(m.by)}</small>`}${body}<small class="meta">${!m.deleted && (own || (cur.all && can('owner'))) && html`<button data-del="${m.id}">Удалить</button>`}${clock(m.at)}${st && ', ' + st}</small></div>`;
  }
  function renderMsgs(stick) {
    const box = $('#msgs', el); if (!box || !cur?.msgs) return;
    if (!stick && [...box.querySelectorAll('audio,video')].some((x) => !x.paused)) return;
    const near = stick || box.scrollHeight - box.scrollTop - box.clientHeight < 120, top = box.scrollTop; let day = '';
    draw(box, html`${cur.more && html`<button class="btn small older" data-older>Показать раньше</button>`}${cur.msgs.length ? cur.msgs.map((m) => { const d = localDay(m.at), h = d !== day && html`<div class="sys">${d === localDay() ? tr('Сегодня') : dayLong(d)}</div>`; day = d; return html`${h}${bubble(m)}`; }) : empty(cur.all ? tr('Здесь пишут все сотрудники. Сообщения видны с того дня, когда человек получил вход') : can('owner') ? tr('Личную переписку видите только вы двое') : tr('Личную переписку видите только вы двое. Владельцу она закрыта'))}`);
    box.scrollTop = near ? box.scrollHeight : top;
    if (near) box.querySelectorAll('img').forEach((i) => { i.onload = () => { box.scrollTop = box.scrollHeight; }; });
  }
  function renderThread() {
    const c = cur, n = data.people.filter((p) => p.open).length;
    draw($('#thread', el), html`<header><button class="round" data-list aria-label="${tr('Назад')}">${icon('left')}</button>${face(c)}<div><b>${c.name}</b><small>${c.all ? plural(n, tr('сотрудник'), tr('сотрудника'), tr('сотрудников')) : c.sub}</small></div><button class="round" data-safe aria-label="Шифрование переписки" title="Шифрование переписки">${icon('lock')}</button></header><div id="fresh"></div><div id="msgs">${loading}</div>
      ${c.open ? html`<form class="composer"><button type="button" class="round" data-file aria-label="Прикрепить файл">${icon('clip')}</button><textarea rows="1" maxlength="4000" placeholder="Сообщение" aria-label="Сообщение">${drafts.get(c.key) || ''}</textarea><button class="round send" aria-label="Отправить">${icon('send')}</button><input type="file" multiple hidden></form>` : html`<p class="empty">У этого человека больше нет входа в кабинет. Написать ему нельзя</p>`}`);
    grow(); if (c.open && matchMedia('(pointer:fine)').matches) $('textarea', el).focus();
  }
  const grow = () => { const t = $('.composer textarea', el); if (t) { t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight + 2) + 'px'; t.style.overflowY = t.scrollHeight > 138 ? 'auto' : 'hidden'; } };
  /** Плашка: у коллеги новый компьютер. Пока его не подтвердят, он не получает ключ и его сообщения закрыты. */
  const freshBar = () => { const k = cur?.keys?.fresh || []; if ($('#fresh', el)) draw($('#fresh', el), k.map((x) => html`<button class="banner" data-trust="${x.id}">${icon('screen')}<span>${x.member === mine ? tr('Вы вошли на новом компьютере. Подтвердите его') : tr`Новый компьютер: ${nameOf(x.member)}. Подтвердите его`}</span></button>`)); };

  async function openChat(key) {
    const c = rows().find((x) => (key === 'all' ? x.all : x.peer === key)); if (!c) return;
    const my = ++turn; cur = { ...c, key }; $('.chats', el).classList.add('open'); renderList(); renderThread();
    try {
      if (!cur.id) cur.id = (await post('/app/clinic/chat/with', { member: c.peer })).id;
      if (my === turn) await fetchMsgs(my);
    } catch (e) { if (my === turn && alive()) draw($('#msgs', el), empty(errText(e))); }
  }
  async function fetchMsgs(my) {
    const c = cur;
    if (c.fetching) return c.fetching;
    const run = fetchMsgsInner(c, my); c.fetching = run;
    try { return await run; } finally { if (c.fetching === run) c.fetching = null; }
  }
  async function fetchMsgsInner(c, my) {
    const last = c.msgs?.at(-1)?.seq || 0, d = await get(`/app/clinic/chat/${c.id}/messages?sync=true${c.msgs ? '&after=' + last : ''}`);
    const keys = await Crew.load(c.id, d.rev), again = c.keys && c.keys !== keys ? c.msgs.filter((m) => m.locked) : [];
    for (const m of [...d.messages, ...again]) await Crew.open(c.id, keys, m);
    if (my !== turn || !alive()) return;
    const had = new Set((c.msgs || []).map((m) => m.id)), add = d.messages.filter((m) => !had.has(m.id)), first = !c.msgs, was = c.read, gone = d.gone.filter((g) => c.msgs?.some((m) => m.id === g.id && !m.deleted));
    c.msgs = [...(c.msgs || []), ...add].map((m) => gone.find((g) => g.id === m.id) || m); c.keys = keys; c.read = d.read; if (first) c.more = d.more;
    freshBar(); if (first || add.length || gone.length || again.length || was !== c.read) renderMsgs(first);
    if (d.closed === c.open) { await loadList(); if (my === turn) openChat(c.key); return; }
    markRead(c);
  }
  function markRead(c) {
    const seq = c.msgs?.at(-1)?.seq || 0; if (!seq || seq <= (c.seen || 0) || !document.hasFocus()) return;
    c.seen = seq; const row = data.chats.find((x) => x.id === c.id); if (row) row.unread = 0; renderList();
    post(`/app/clinic/chat/${c.id}/read`, { seq }).then(refreshCounts).catch(() => { c.seen = 0; });
  }
  async function older() {
    const c = cur, d = await get(`/app/clinic/chat/${c.id}/messages?before=${c.msgs[0].seq}`), box = $('#msgs', el), from = box.scrollHeight;
    for (const m of d.messages) await Crew.open(c.id, c.keys, m);
    if (cur !== c || !alive()) return;
    c.msgs = [...d.messages, ...c.msgs]; c.more = d.more; renderMsgs(false); box.scrollTop = box.scrollHeight - from;
  }

  // ---- Отправка ----
  async function deliver(payload, file = null) {
    const c = cur, m = await Crew.send(c.id, payload, file); m.p = payload;
    if (!c.msgs.some((x) => x.id === m.id) && m.seq > (c.msgs.at(-1)?.seq || 0) && cur === c) await fetchMsgs(turn);
    if (cur === c) renderMsgs(true); loadList().catch(() => {});
  }
  async function sendText() {
    const t = $('.composer textarea', el), c = cur, text = t.value.trim(); if (!text || sending || !c.msgs) return;
    sending = true; t.value = ''; drafts.delete(c.key); grow();
    try { await deliver({ text }); } catch (e) { toast(errText(e)); drafts.set(c.key, text); if (cur === c && !t.value) { t.value = text; grow(); } } finally { sending = false; }
  }
  async function sendFiles(files) {
    const c = cur; if (!c?.open || !c.msgs) return;
    for (const f of files) {
      if (cur !== c) return;
      if (!f.size || f.size > MAX * 1048576) { toast(f.size ? tr`«${f.name}» больше ${MAX} МБ` : tr`«${f.name}» пустой`); continue; }
      toast(tr('Отправляем: ') + f.name);
      try { const s = await Crew.sealFile(f), up = await api('POST', `/app/clinic/chat/${c.id}/files`, s.blob); Crew.keepFile(up.id, f); await deliver({ file: s.info }, up.id); } catch (e) { toast(errText(e)); return; }
    }
  }

  // ---- Шифрование ----
  async function safety() {
    const c = cur, now = [...(c.keys?.keys.values() || [])].filter((k) => k.live && (k.member === mine ? k.id === Crew.id() : !c.all)), list = await Promise.all(now.map(async (k) => [k, await Crew.code(k)]));
    dialog(tr('Шифрование переписки'), html`<p>${c.all ? tr('Сообщения и файлы шифруются на компьютерах сотрудников (HKS). HealKap прочитать их не может.') : tr('Сообщения и файлы шифруются на ваших компьютерах (HKS). Прочитать их можете только вы двое.')}</p><p class="muted">Код компьютера. Если коллега увидит о вас «Новый компьютер», назовите ему этот код лично или по телефону.</p>
      <ul class="rows">${list.map(([k, n]) => html`<li><div><b>${k.member === mine ? tr('Этот компьютер') : nameOf(k.member)}</b><small class="mono">${n}</small></div></li>`)}</ul>`);
  }
  async function askTrust(id) {
    const k = cur.keys.fresh.find((x) => x.id === id), own = k.member === mine, n = await Crew.code(k);
    confirmDialog(own ? tr('Это ваш новый компьютер?') : tr`Это компьютер сотрудника: ${nameOf(k.member)}?`, (own ? tr('Подтверждайте, только если вошли сами. Код на новом компьютере должен быть таким: ') : tr('Спросите лично или по телефону. Код у коллеги (значок замка в чате) должен быть таким: ')) + n, tr('Да, подтвердить'), async () => { await Crew.trust(k); cur.keys = { fresh: [] }; await fetchMsgs(turn); await loadList(); }, { danger: false });
  }

  // ---- События ----
  const back = () => { cur = null; turn++; $('.chats', el).classList.remove('open'); draw($('#thread', el), empty(tr('Выберите переписку'))); renderList(); };
  el.onclick = (e) => {
    const b = e.target.closest('button'), d = b?.dataset; if (!b) return;
    if ('list' in d) return back();
    if (d.chat) openChat(d.chat);
    if ('safe' in d) run(b, safety);
    if (d.trust) run(b, () => askTrust(d.trust));
    if ('older' in d) run(b, older);
    if ('file' in d) $('.composer input', el).click();
    if (d.pic) viewer(d.pic);
    if (d.reload) { urls.delete(d.reload); renderMsgs(false); }
    if ('bell' in d) run(b, async () => { await Notification.requestPermission(); bell(); });
    if (d.del) { const c = cur, m = c.msgs.find((x) => x.id === d.del); confirmDialog(tr('Удалить сообщение?'), tr('Оно исчезнет у всех. Вернуть его нельзя.'), tr('Удалить'), async () => { await post(`/app/clinic/chat/${c.id}/messages/${m.id}/delete`); Object.assign(m, { deleted: m.by === mine ? 'self' : 'owner', p: null, enc: null }); renderMsgs(false); loadList().catch(() => {}); }); }
  };
  el.addEventListener('submit', (e) => { e.preventDefault(); sendText(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches('.composer textarea')) { e.preventDefault(); sendText(); } });
  el.addEventListener('input', (e) => { if (e.target.matches('.search')) renderList(); else if (e.target.matches('.composer textarea')) { grow(); drafts.set(cur.key, e.target.value); } });
  el.addEventListener('change', (e) => { if (e.target.type === 'file') { sendFiles([...e.target.files]); e.target.value = ''; } });
  el.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length && e.target.matches('.composer textarea')) { e.preventDefault(); sendFiles(f); } });
  el.addEventListener('dragover', (e) => e.preventDefault());
  el.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer?.files.length && e.target.closest('#thread')) sendFiles([...e.dataTransfer.files]); });
  const bell = () => draw($('#ask', el), !window.hkDesktop && 'Notification' in window && Notification.permission === 'default' ? html`<button class="banner" data-bell>${icon('bell')}<span>Включить уведомления о новых сообщениях</span></button>` : null);

  bell(); await loadList(); if (!alive()) return;
  Crew.share().catch(() => {});
  const want = arg && (arg === data.all ? 'all' : data.chats.find((c) => c.id === arg)?.peer || data.people.find((p) => p.id === arg)?.id); if (want) openChat(want); else if (matchMedia('(min-width:761px)').matches) openChat('all');
  let n = 0;
  const tick = async () => { if (busy || document.hidden) return; busy = true; try { if (cur?.msgs) await fetchMsgs(turn); if (++n % 4 === 0) await loadList(); } catch { /* нет связи: спросим ещё раз */ } finally { busy = false; } };
  const t = setInterval(tick, 4000), onFocus = () => { if (cur) markRead(cur); };
  addEventListener('focus', onFocus);
  return () => { clearInterval(t); removeEventListener('focus', onFocus); };
}
