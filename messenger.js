/* ===== HealKap messenger ===== */
(() => {
  const $ = id => document.getElementById(id);
  const pad = n => String(n).padStart(2, '0');
  const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const mmss = s => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
  const ago = m => { const d = new Date(Date.now() - m * 60000); return d; };
  const esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ';
  const wave = n => Array.from({ length: n }, (_, i) => 25 + Math.round(Math.abs(Math.sin(i * 1.7 + n) * 60) + (i * 37 % 15)));

  const YEREVAN = { lat: 40.1776, lng: 44.5126 };

  const chats = [
    { doc: 0, online: true, unread: 2, msgs: [
      { me: true, type: 'text', text: 'Здравствуйте! Можно записаться на чистку на этой неделе?', t: ago(190) },
      { me: false, type: 'text', text: 'Добрый день! Да, есть окно в четверг в 15:30. Подойдёт?', t: ago(185) },
      { me: true, type: 'voice', dur: 7, bars: wave(28), t: ago(180) },
      { me: false, type: 'geo', lat: YEREVAN.lat, lng: YEREVAN.lng, label: 'Клиника HealKap, ул. Абовяна 12', t: ago(42) },
      { me: false, type: 'doc', name: 'Памятка_перед_приёмом.pdf', size: 248000, t: ago(41) },
      { me: false, type: 'text', text: 'Отправил адрес и памятку. Жду вас в четверг 🙂', t: ago(40) },
    ] },
    { doc: 1, online: true, unread: 0, msgs: [
      { me: false, type: 'photo', src: A + 'p3.jpg', t: ago(300) },
      { me: false, type: 'text', text: 'Вот этот набор для отбеливания я рекомендую после чистки.', t: ago(299) },
      { me: true, type: 'text', text: 'Спасибо! Закажу в маркетплейсе', t: ago(290) },
    ] },
    { doc: 2, online: false, unread: 1, msgs: [
      { me: false, type: 'voice', dur: 14, bars: wave(28), t: ago(1440) },
    ] },
    { doc: 7, online: false, unread: 0, msgs: [
      { me: true, type: 'text', text: 'Нарине Вагановна, анализы пришли, отправить вам?', t: ago(2900) },
      { me: false, type: 'text', text: 'Да, пришлите, пожалуйста, посмотрю вечером.', t: ago(2880) },
    ] },
    { doc: 4, online: true, unread: 0, msgs: [
      { me: false, type: 'call', video: true, dur: 312, t: ago(4400) },
    ] },
    { doc: 3, online: true, unread: 0, msgs: [
      { me: false, type: 'text', text: 'Результаты анализов в норме, витамин D чуть ниже. Рекомендую курс.', t: ago(5200) },
      { me: true, type: 'text', text: 'Спасибо, Мария! Начну с понедельника.', t: ago(5180) },
    ] },
    { doc: 5, online: false, unread: 0, msgs: [
      { me: true, type: 'photo', src: A + 'x4.jpg', t: ago(7200) },
      { me: false, type: 'text', text: 'Фото получила, это не опасно. Запишитесь на осмотр на следующей неделе.', t: ago(7150) },
    ] },
    { doc: 6, online: true, unread: 3, msgs: [
      { me: false, type: 'text', text: 'Добрый вечер! Как самочувствие после назначенной терапии?', t: ago(8600) },
      { me: false, type: 'text', text: 'Напишите, если головные боли возобновятся.', t: ago(8599) },
      { me: false, type: 'text', text: 'И пришлите, пожалуйста, давление за последнюю неделю.', t: ago(8590) },
    ] },
    { doc: 8, online: false, unread: 0, msgs: [
      { me: false, type: 'doc', name: 'Рекомендации_по_зрению.pdf', size: 412000, t: ago(10100) },
      { me: true, type: 'text', text: 'Получил, благодарю!', t: ago(10080) },
    ] },
    { doc: 9, online: true, unread: 0, msgs: [
      { me: true, type: 'text', text: 'Арам, подскажите, какую пасту выбрать для чувствительных зубов?', t: ago(12500) },
      { me: false, type: 'text', text: 'Лучше с нитратом калия, без абразивов. Посмотрите в маркетплейсе.', t: ago(12480) },
    ] },
    { doc: 11, online: false, unread: 0, msgs: [
      { me: false, type: 'voice', dur: 21, bars: wave(28), t: ago(15000) },
      { me: true, type: 'text', text: 'Спасибо, всё понятно про элайнеры.', t: ago(14950) },
    ] },
    { doc: 12, online: false, unread: 0, msgs: [
      { me: false, type: 'text', text: 'Напоминаю про плановый осмотр в январе.', t: ago(18000) },
    ] },
    { doc: 13, online: true, unread: 0, msgs: [
      { me: false, type: 'geo', lat: YEREVAN.lat, lng: YEREVAN.lng, label: 'Клиника Дента Люкс, пр. Маштоца 30', t: ago(20500) },
      { me: true, type: 'text', text: 'Буду вовремя, спасибо.', t: ago(20490) },
    ] },
    { doc: 14, online: false, unread: 0, msgs: [
      { me: true, type: 'text', text: 'Ани, добрый день. Какие анализы сдавать натощак?', t: ago(26000) },
      { me: false, type: 'text', text: 'Глюкоза и гормоны щитовидной железы. Не есть 8–10 часов.', t: ago(25900) },
    ] },
    { doc: 15, online: false, unread: 0, msgs: [
      { me: false, type: 'call', video: false, dur: 184, t: ago(31000) },
    ] },
    { doc: 16, online: true, unread: 0, msgs: [
      { me: false, type: 'text', text: 'Здравствуйте! Подтверждаю вашу запись на пятницу.', t: ago(40000) },
    ] },
    { doc: 10, online: false, unread: 0, msgs: [
      { me: false, type: 'text', text: 'Клиника «Медпрайм»: ваш визит успешно завершён. Оставьте отзыв!', t: ago(52000) },
    ] },
  ];
  [[0, false, true, 0, 3000], [1, true, false, 421, 5200], [3, false, false, 0, 2000], [2, true, true, 96, 9000], [5, false, true, 745, 12000]].forEach(([i, me, video, dur, t]) => { if (chats[i]) chats[i].msgs.unshift({ me, type: "call", video, dur, t: ago(t) }); });

  const replies = [
    'Понял вас, спасибо!', 'Хорошо, посмотрю и отвечу чуть позже.', 'Отлично, до встречи на приёме.',
    'Получил. Всё выглядит нормально, но лучше показаться очно.', 'Да, конечно, пишите в любое время.',
  ];

  let active = null;
  const chatOf = id => chats.find(c => c.doc === id);

  /* ---------- официальный чат «HealKap»: сообщения, которые владелец отправил из панели ---------- */
  const HK = { id: 'hk', short: 'HealKap', full: 'HealKap' };
  const isHK = c => !!c && c.doc === 'hk';
  const who = id => id === 'hk' ? HK : DOCS[id];
  const avaOf = d => d === HK ? '<span class="ini hk-ini"><img src="assets/icons/healkap-ava.jpg" alt="HealKap"></span>' : avaHTML(d);
  const hkApi = (method, url) => fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
  // Пост с сервера -> сообщения чата: текст, затем вложения и геолокация отдельными пузырями, как у обычного собеседника.
  const hkMsgs = p => {
    const t = new Date(p.created_at), out = [];
    if (p.body) out.push({ me: false, type: 'text', text: p.body, t });
    (p.media || []).forEach(m => {
      const url = '/api/app/hk/media/' + m.id;
      if (m.kind === 'image') out.push({ me: false, type: 'photo', src: url, t });
      else if (m.kind === 'video') out.push({ me: false, type: 'video', src: url, t });
      else out.push({ me: false, type: 'doc', name: m.name || 'Файл', size: m.size || 0, url, t });
    });
    if (p.location) out.push({ me: false, type: 'geo', lat: p.location.lat, lng: p.location.lng, label: p.location.label || '', t });
    return out;
  };
  let hkUnreadIds = [];
  async function loadHK() {
    let r; try { r = await hkApi('GET', '/app/hk/inbox'); } catch { return; }
    if (!r.ok) return; // не вошли через сервер или нет сети: чат HealKap не показываем
    const posts = await r.json().catch(() => []);
    const i = chats.findIndex(isHK);
    if (!posts.length) { if (i >= 0) chats.splice(i, 1); renderList(); return; }
    hkUnreadIds = posts.filter(p => !p.read_at).map(p => p.id);
    const c = { doc: 'hk', online: false, unread: hkUnreadIds.length, msgs: posts.slice().reverse().flatMap(hkMsgs) };
    const open = i >= 0 && active === chats[i];
    if (i >= 0) chats[i] = c; else chats.push(c);
    if (open) { active = c; c.unread = 0; if (current === 'chat') { markHKRead(); renderChat(false); } }
    renderList();
  }
  function markHKRead() {
    const ids = hkUnreadIds; hkUnreadIds = [];
    ids.forEach(id => hkApi('POST', `/app/hk/inbox/${id}/read`).catch(() => {}));
  }
  // Только для аккаунта на сервере (вход по логину): у демо-входа сообщений HealKap нет.
  window.loadHK = () => { let s = ''; try { s = String(JSON.parse(localStorage.getItem('hk_session')) || ''); } catch {} if (!s.startsWith('@')) return; loadHK(); loadHKFeed(); };

  /* Посты HealKap «В ленту»: идут первыми в ленте, в том же оформлении, что и официальные посты. */
  async function loadHKFeed() {
    const feed = $('feed'); if (!feed) return;
    let r; try { r = await hkApi('GET', '/app/hk/feed'); } catch { return; }
    if (!r.ok) return;
    const posts = await r.json().catch(() => []);
    let box = $('hkFeed');
    if (!box) { box = document.createElement('div'); box.id = 'hkFeed'; feed.prepend(box); }
    box.innerHTML = posts.map(p => {
      const media = (p.media || []).filter(m => m.kind === 'image' || m.kind === 'video');
      const files = (p.media || []).filter(m => m.kind !== 'image' && m.kind !== 'video');
      const slide = m => m.kind === 'image' ? `<img src="/api/app/hk/media/${m.id}" alt="Фото HealKap" loading="lazy">`
        : `<video src="/api/app/hk/media/${m.id}" controls playsinline preload="metadata"></video>`;
      const head = `<span class="ava brand"><img src="assets/icons/healkap-ava.jpg" alt="HealKap"></span><span class="who"><b>HealKap ${badgeOf(null)}</b><small class="blue">Официальный аккаунт</small></span>`;
      const d = new Date(p.created_at);
      return `<article class="post glass hk-post">
        ${media.length ? `<div class="media"><div class="slides">${media.map(slide).join('')}</div><div class="media-head">${head}</div></div>
        <div class="dots">${media.length > 1 ? media.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('') : ''}</div>`
        : `<div class="media hk-text"><div class="hk-text-body">${esc(p.body || '')}</div><div class="media-head">${head}</div></div><div class="dots"></div>`}
        ${p.body && media.length ? `<p class="caption hk-caption"><b>HealKap</b> ${esc(p.body)}</p>` : ''}
        ${files.map(m => `<a class="m-doc hk-file" href="/api/app/hk/media/${m.id}" download="${esc(m.name || 'Файл')}"><span class="d-ico">${icon('file')}</span><span><b>${esc(m.name || 'Файл')}</b><small>${fmtSize(m.size || 0)}</small></span></a>`).join('')}
        ${p.location ? `<a class="hk-geo" href="https://www.openstreetmap.org/?mlat=${+p.location.lat}&mlon=${+p.location.lng}#map=16/${+p.location.lat}/${+p.location.lng}" target="_blank" rel="noopener">${icon('pin')} ${esc(p.location.label || 'Геолокация')}</a>` : ''}
        <div class="post-meta"><span></span><span>${agoLabel(Math.max(0, Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5)))}</span></div>
      </article>`;
    }).join('');
  }

  /* ---------- list ---------- */
  function preview(m) {
    const p = m.me ? 'Вы: ' : '';
    return p + ({ text: m.text, voice: '🎤 Голосовое сообщение', photo: '📷 Фото', video: '🎬 Видео',
      doc: '📄 ' + (m.name || 'Документ'), geo: '📍 Геолокация', call: (m.video ? '📹 Видеозвонок' : '📞 Аудиозвонок') }[m.type] || '');
  }
  function dayLabel(d) {
    const diff = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
    return diff <= 0 ? hm(d) : diff === 1 ? 'вчера' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  }
  let listTab = 'chats';
  function renderCalls(q) {
    const rows = [];
    chats.forEach(c => c.msgs.forEach(m => { if (m.type === 'call' && (!q || who(c.doc).full.toLowerCase().includes(q))) rows.push({ c, m }); }));
    rows.sort((a, b) => b.m.t - a.m.t);
    $('chatList').innerHTML = rows.map(({ c, m }) => {
      const d = who(c.doc), missed = !m.me && !m.dur;
      const kind = missed ? 'Пропущенный' : m.me ? 'Исходящий' : 'Входящий';
      return `<div class="chat-item glass call-row${missed ? ' missed' : ''}" data-open-chat="${c.doc}">
        <span class="ci-ava">${avaOf(d)}${c.online ? '<i class="dot-online"></i>' : ''}</span>
        <span class="ci-main">
          <span class="ci-top"><b>${d.short} ${badgeOf(d)}</b><small>${dayLabel(m.t)}</small></span>
          <span class="ci-bot"><span class="ci-prev">${icon(m.video ? 'video' : 'phone')} ${kind}${m.dur ? ' · ' + mmss(m.dur) : ''}</span></span>
        </span>
        <button class="cr-btn" data-callback="${c.doc}" data-video="${m.video ? 1 : 0}" aria-label="Перезвонить">${icon(m.video ? 'video' : 'phone')}</button>
      </div>`;
    }).join('') || `<div class="empty glass"><b>Звонков нет</b><small>Здесь появится история звонков</small></div>`;
  }
  document.addEventListener('click', e => {
    const t = e.target.closest('#msgTabs [data-tab]');
    if (t) { listTab = t.dataset.tab; document.querySelectorAll('#msgTabs [data-tab]').forEach(b => b.classList.toggle('on', b === t)); renderList(); return; }
    const cb = e.target.closest('[data-callback]');
    if (cb) { e.stopPropagation(); e.preventDefault(); active = chats.find(c => String(c.doc) === cb.dataset.callback) || active; startCall(DOCS[cb.dataset.callback], cb.dataset.video === '1'); }
  }, true);
  // Счётчик непрочитанных на кнопке «Сообщения» в нижнем меню и на иконке приложения (экран «Домой»).
  function syncUnread() {
    const n = chats.reduce((s, c) => s + (c.unread || 0), 0);
    const btn = document.querySelector('.bottom-nav [data-action="chats"]'); if (!btn) return;
    let b = btn.querySelector('.nav-badge');
    if (!b) { b = document.createElement('i'); b.className = 'nav-badge'; btn.appendChild(b); }
    b.textContent = n > 99 ? '99+' : n; b.hidden = !n;
    btn.setAttribute('aria-label', n ? `Сообщения, непрочитанных: ${n}` : 'Сообщения');
    try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch (_) {}
  }
  function renderList() {
    syncUnread();
    const q = $('chatSearch').value.trim().toLowerCase();
    if (listTab === 'calls') return renderCalls(q);
    const sorted = [...chats].sort((a, b) => b.msgs.at(-1).t - a.msgs.at(-1).t)
      .filter(c => c.msgs.length && (!q || who(c.doc).full.toLowerCase().includes(q)));
    $('chatList').innerHTML = sorted.map(c => {
      const d = who(c.doc), last = c.msgs.at(-1);
      return `<button class="chat-item glass" data-open-chat="${c.doc}">
        <span class="ci-ava">${avaOf(d)}${c.online ? '<i class="dot-online"></i>' : ''}</span>
        <span class="ci-main">
          <span class="ci-top"><b>${d.short} ${badgeOf(d)}</b><small>${dayLabel(last.t)}</small></span>
          <span class="ci-bot"><span class="ci-prev">${esc(preview(last))}</span>${c.unread ? `<em>${c.unread}</em>` : (last.me ? icon('check2', 'ci-read') : '')}</span>
        </span>
      </button>`;
    }).join('') || `<div class="empty glass"><b>Чатов не найдено</b><small>Попробуйте другое имя</small></div>`;
  }
  $('chatSearch').addEventListener('input', renderList);

  /* ---------- chat ---------- */
  function bubble(m, i, tail) {
    const time = `<span class="m-time">${hm(m.t)}${m.me ? icon('check2', 'm-read') : ''}</span>`;
    let body = '';
    switch (m.type) {
      case 'text': body = `${m.reply ? `<div class="m-quote"><b>${esc(m.reply.who)}</b><span>${esc(m.reply.text)}</span></div>` : ''}<p>${esc(m.text)}</p>`; break;
      case 'voice': body = `<div class="voice" data-voice="${i}">
          <button class="v-play" aria-label="Воспроизвести">${icon('playf')}</button>
          <span class="v-wave">${m.bars.map(h => `<i style="height:${h}%"></i>`).join('')}</span>
          <span class="v-dur">${mmss(m.dur)}</span></div>`; break;
      case 'photo': body = `<img class="m-photo" src="${m.src}" alt="Фото" data-view="${i}">${m.label ? `<span class="m-cap"><em>${m.tag}</em>${esc(m.label)}</span>` : ''}`; break;
      case 'video': body = m.src ? `<video class="m-video" src="${m.src}" controls playsinline preload="metadata"></video>`
        : `<span class="m-vthumb"><img src="${m.poster}" alt="Видео"><span class="vt-play">${icon('playf')}</span><span class="ag-dur">${icon('video')} ${mmss(m.dur)}</span></span>`; break;
      case 'doc': body = `<a class="m-doc" ${m.url ? `href="${m.url}" download="${esc(m.name)}"` : ''}>
          <span class="d-ico">${icon('file')}</span><span><b>${esc(m.name)}</b><small>${m.tag ? m.tag + ' · ' : ''}${fmtSize(m.size)} · ${(m.name.split('.').pop() || '').toUpperCase()}</small></span></a>`; break;
      case 'geo': {
        const z = 15, x = Math.floor((m.lng + 180) / 360 * 2 ** z),
          y = Math.floor((1 - Math.log(Math.tan(m.lat * Math.PI / 180) + 1 / Math.cos(m.lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
        body = `<a class="m-geo" href="https://www.openstreetmap.org/?mlat=${m.lat}&mlon=${m.lng}#map=16/${m.lat}/${m.lng}" target="_blank" rel="noopener">
          <span class="g-map" style="background-image:url(https://tile.openstreetmap.org/${z}/${x}/${y}.png)"><span class="g-pin">${icon('pin')}</span></span>
          <span class="g-txt"><b>${m.live ? 'Моё местоположение' : 'Геолокация'}</b><small>${esc(m.label)}</small></span></a>`; break;
      }
      case 'call': body = `<div class="m-call">${icon(m.video ? 'video' : 'phone')}<span><b>${m.video ? 'Видеозвонок' : 'Аудиозвонок'}</b><small>${m.dur ? mmss(m.dur) : 'Отменён'}</small></span></div>`; break;
    }
    const media = ['photo', 'video', 'geo'].includes(m.type);
    return `<div class="msg ${m.me ? 'me' : 'them'} ${media ? 'is-media' : ''} ${tail ? 'tail' : ''} t-${m.type}" data-mi="${i}">${body}${time}</div>`;
  }
  const dayStamp = t => {
    const diff = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
    const d = diff <= 0 ? 'Сегодня' : diff === 1 ? 'Вчера' : new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
    return `${d} ${hm(t)}`;
  };
  function renderChat(scroll = true) {
    const box = $('messages');
    let html = '', lastDay = '';
    const msgs = active.msgs;
    let lastMe = -1; msgs.forEach((m, i) => { if (m.me) lastMe = i; });
    msgs.forEach((m, i) => {
      const day = new Date(m.t).toDateString();
      if (day !== lastDay) { lastDay = day; html += `<div class="m-day"><span>${dayStamp(m.t)}</span></div>`; }
      const nx = msgs[i + 1];
      const tail = !nx || nx.me !== m.me || new Date(nx.t).toDateString() !== day;
      html += bubble(m, i, tail);
      if (i === lastMe) {
        const rd = msgs.slice(i + 1).find(x => !x.me);
        html += `<div class="m-status">${rd ? 'Прочитано в ' + hm(rd.t) : 'Доставлено'}</div>`;
      }
    });
    if (active.typing) html += `<div class="msg them typing"><i></i><i></i><i></i></div>`;
    box.innerHTML = html;
    if (scroll) { const end = () => box.scrollTop = box.scrollHeight; requestAnimationFrame(end); box.querySelectorAll('img,video').forEach(m => m.addEventListener(m.tagName === 'IMG' ? 'load' : 'loadedmetadata', end, { once: true })); }
  }
  function openChat(id) {
    let c = chatOf(id);
    if (!c) { if (id === 'hk') return; c = { doc: id, online: ONLINE_IDS.has(id), unread: 0, msgs: [] }; chats.push(c); }
    active = c; c.unread = 0; syncUnread();
    const d = who(id);
    // В чате HealKap ответить нельзя: это официальные сообщения, поле ввода и звонки скрыты.
    $('screen-chat').classList.toggle('hk-chat', isHK(c));
    if (isHK(c)) markHKRead();
    $('chatAva').innerHTML = avaOf(d) + (c.online ? '<i class="dot-online"></i>' : '');
    $('chatName').textContent = d.short;
    $('chatStatus').textContent = isHK(c) ? 'Официальный аккаунт' : c.online ? 'в сети' : 'был(а) недавно';
    $('chatStatus').classList.toggle('on', c.online);
    renderChat();
    closeSheet();
    show('chat');
  }

  function push(m) {
    m.t = new Date(); active.msgs.push(m); renderChat();
    if (m.me) autoReply(active);
  }
  function autoReply(c) {
    if (c.replyTimer) return;
    c.replyTimer = setTimeout(() => {
      c.typing = true; if (active === c) { $('chatStatus').textContent = 'печатает…'; renderChat(); }
      setTimeout(() => {
        c.typing = false; c.replyTimer = null;
        c.msgs.push({ me: false, type: 'text', text: replies[Math.floor(Math.random() * replies.length)], t: new Date() });
        if (active === c && current === 'chat') { $('chatStatus').textContent = c.online ? 'в сети' : 'был(а) недавно'; renderChat(); }
        else c.unread++;
        renderList();
      }, 1600);
    }, 900);
  }

  /* ---------- composer ---------- */
  const input = $('msgInput'), sendBtn = $('sendBtn');
  function syncSend() {
    const hasText = input.value.trim().length > 0;
    sendBtn.innerHTML = icon(hasText ? 'send' : 'mic');
    sendBtn.classList.toggle('is-send', hasText);
    sendBtn.setAttribute('aria-label', hasText ? 'Отправить' : 'Голосовое сообщение');
  }
  input.addEventListener('input', syncSend);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendText(); } });
  function sendText() {
    const t = input.value.trim(); if (!t) return;
    input.value = ''; syncSend();
    const r = replyTo; clearReply();
    push(r ? { me: true, type: 'text', text: t, reply: r } : { me: true, type: 'text', text: t });
  }

  /* ответ на сообщение (свайп влево) */
  let replyTo = null;
  function setReply(i) {
    const x = active.msgs[i]; if (!x || isHK(active)) return;
    replyTo = { who: x.me ? 'Вы' : who(active.doc).short, text: preview(x).replace(/^Вы: /, '') };
    $('rbName').textContent = replyTo.who; $('rbText').textContent = replyTo.text;
    $('replyBar').classList.add('show'); input.focus();
  }
  function clearReply() { replyTo = null; $('replyBar').classList.remove('show'); }
  $('rbX').addEventListener('click', clearReply);
  (() => {
    const box = $('messages'); let el = null, x0 = 0, y0 = 0, dx = 0, lock = false;
    box.addEventListener('pointerdown', e => {
      el = e.target.closest('.msg[data-mi]'); if (!el || e.target.closest('video,a,.voice')) { el = null; return; }
      x0 = e.clientX; y0 = e.clientY; dx = 0; lock = false;
    });
    box.addEventListener('pointermove', e => {
      if (!el) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (!lock && Math.abs(my) > 12 && Math.abs(my) > Math.abs(mx)) { el = null; return; }
      if (!lock && mx < -8) { lock = true; try { box.setPointerCapture(e.pointerId); } catch {} }
      if (!lock) return;
      dx = Math.max(-72, Math.min(0, mx));
      el.style.transition = 'none'; el.style.transform = `translateX(${dx}px)`; el.style.setProperty('--p', Math.min(1, -dx / 56));
    });
    const end = () => {
      if (!el) return;
      el.style.transition = 'transform .25s cubic-bezier(.3,1.2,.5,1)'; el.style.transform = '';
      if (dx < -52) setReply(+el.dataset.mi);
      const e2 = el; setTimeout(() => e2.style.removeProperty('--p'), 250); el = null; dx = 0;
    };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  })();

  /* voice recording */
  let rec = null, recStart = 0, recTimer = null, chunks = [], stream = null;
  async function startRec() {
    $('phone').classList.add('recording');
    recStart = Date.now(); $('recTime').textContent = '0:00';
    recTimer = setInterval(() => $('recTime').textContent = mmss((Date.now() - recStart) / 1000), 250);
    sendBtn.innerHTML = icon('send'); sendBtn.classList.add('is-send', 'rec');
    chunks = []; rec = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      rec = new MediaRecorder(stream);
      rec.ondataavailable = e => chunks.push(e.data);
      rec.start();
    } catch { rec = null; }
  }
  function stopRec(send) {
    clearInterval(recTimer);
    $('phone').classList.remove('recording'); sendBtn.classList.remove('rec');
    const dur = Math.max(1, Math.round((Date.now() - recStart) / 1000));
    const finish = src => { if (send) push({ me: true, type: 'voice', dur, bars: wave(28), src }); syncSend(); };
    if (rec && rec.state !== 'inactive') {
      rec.onstop = () => { stream?.getTracks().forEach(t => t.stop()); finish(chunks.length ? URL.createObjectURL(new Blob(chunks, { type: rec.mimeType })) : null); };
      rec.stop();
    } else finish(null);
  }
  const isRecording = () => $('phone').classList.contains('recording');
  sendBtn.addEventListener('click', () => {
    if (isRecording()) return stopRec(true);
    if (input.value.trim()) return sendText();
    startRec();
  });
  $('recCancel').addEventListener('click', () => { stopRec(false); toast('Запись удалена'); });

  /* voice playback (real audio if recorded, otherwise simulated) */
  let playing = null;
  function togglePlay(el) {
    const m = active.msgs[+el.dataset.voice];
    if (playing && playing.el === el) return stopPlay();
    stopPlay();
    const bars = el.querySelectorAll('.v-wave i'), dur = el.querySelector('.v-dur');
    const audio = m.src ? new Audio(m.src) : null;
    audio?.play().catch(() => {});
    const t0 = Date.now();
    el.querySelector('.v-play').innerHTML = icon('pause'); el.classList.add('playing');
    const tick = setInterval(() => {
      const t = audio && audio.currentTime ? audio.currentTime : (Date.now() - t0) / 1000;
      const p = Math.min(1, t / m.dur);
      bars.forEach((b, i) => b.classList.toggle('on', i / bars.length < p));
      dur.textContent = mmss(Math.max(0, m.dur - t));
      if (p >= 1 || (audio && audio.ended)) stopPlay();
    }, 100);
    playing = { el, audio, tick, m };
  }
  function stopPlay() {
    if (!playing) return;
    const { el, audio, tick, m } = playing; clearInterval(tick); audio?.pause();
    el.querySelector('.v-play').innerHTML = icon('playf'); el.classList.remove('playing');
    el.querySelectorAll('.v-wave i').forEach(b => b.classList.remove('on'));
    el.querySelector('.v-dur').textContent = mmss(m.dur);
    playing = null;
  }

  /* ---------- attachments (Telegram-style sheet) ---------- */
  const sheet = $('attachSheet');
  const GALLERY = [
    { kind: 'photo', src: A + 'mountain.jpg' }, { kind: 'video', src: A + 'g9.jpg', dur: 42 }, { kind: 'photo', src: A + 'g5.jpg' },
    { kind: 'photo', src: A + 'g7.jpg' }, { kind: 'photo', src: A + 'g10.jpg' }, { kind: 'video', src: A + 'g4.jpg', dur: 17 },
    { kind: 'photo', src: A + 'g12.jpg' }, { kind: 'photo', src: A + 'g11.jpg' }, { kind: 'photo', src: A + 'g1.jpg' },
    { kind: 'video', src: A + 'g6.jpg', dur: 95 }, { kind: 'photo', src: A + 'g8.jpg' }, { kind: 'photo', src: A + 'g2.jpg' },
    { kind: 'photo', src: A + 'g3.jpg' }, { kind: 'photo', src: A + 'p3.jpg' },
  ];
  const RECENT = [
    { name: 'Направление_на_КТ.pdf', size: 154000, date: 'вчера' },
    { name: 'Договор_на_лечение.pdf', size: 402000, date: '2 дек.' },
  ];
  let attTab = 'gallery', docFilter = 'all', selected = [], myPos = null;

  function openSheet(tab = 'gallery') {
    sheet.classList.add('open'); $('attBackdrop').classList.add('open');
    selected = []; $('attCaption').value = ''; setAttTab(tab);
  }
  function closeSheet() { sheet.classList.remove('open'); $('attBackdrop').classList.remove('open'); selected = []; syncSel(); }

  function setAttTab(tab) {
    attTab = tab;
    sheet.querySelectorAll('[data-tab-att]').forEach(b => b.classList.toggle('on', b.dataset.tabAtt === tab));
    sheet.querySelectorAll('.att-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === tab));
    const t = { gallery: ['Галерея', 'Фото и видео'], mydocs: ['Мои документы', 'Снимки, фото и файлы из медкарты'], file: ['Файл', 'Отправка документов'], geo: ['Локация', 'Поделиться местоположением'] }[tab];
    $('attTitle').textContent = t[0]; $('attSub').textContent = t[1];
    $('attDevice').style.visibility = tab === 'gallery' ? 'visible' : 'hidden';
    if (tab !== 'gallery' && tab !== 'mydocs') { selected = []; }
    if (tab === 'gallery') renderGallery();
    if (tab === 'mydocs') renderDocs();
    if (tab === 'file') renderFiles();
    if (tab === 'geo') renderGeo();
    syncSel();
  }
  const selIdx = (src, key) => selected.findIndex(x => x.src === src && x.key === key);
  function check(key) {
    const i = selIdx(...key);
    return `<span class="sel-dot${i >= 0 ? ' on' : ''}">${i >= 0 ? i + 1 : ''}</span>`;
  }
  function renderGallery() {
    $('attGrid').innerHTML = 
      GALLERY.map((g, i) => `<button class="ag-item${selIdx('g', i) >= 0 ? ' picked' : ''}" data-sel="g:${i}">
        <img src="${g.src}" alt="" loading="lazy">${g.kind === 'video' ? `<span class="ag-dur">${icon('playf')} ${mmss(g.dur)}</span>` : ''}${check(['g', i])}</button>`).join('');
  }
  function renderDocs() {
    const f = [['all', 'Все'], ['xray', 'Рентген'], ['photo', 'Фото'], ['file', 'Файлы']];
    $('docChips').innerHTML = f.map(([k, l]) => `<button class="chip glass${docFilter === k ? ' on' : ''}" data-docf="${k}">${l}<small>${k === 'all' ? MYDOCS.length : MYDOCS.filter(d => d.kind === k).length}</small></button>`).join('');
    segSync($('docChips'), '.chip');
    const list = MYDOCS.map((d, i) => ({ d, i })).filter(({ d }) => docFilter === 'all' || d.kind === docFilter);
    $('attDocs').innerHTML = `<button class="att-row upload" data-pick="upload"><span class="ar-ico" style="--c:#ff8a3d">${icon('upload')}</span><span><b>Загрузить в мои документы</b><small>Снимок, фото или файл</small></span></button>` +
      list.map(({ d, i }) => `<button class="doc-item${selIdx('d', i) >= 0 ? ' picked' : ''}" data-sel="d:${i}">
        <span class="di-thumb ${d.kind}">${d.src ? `<img src="${d.src}" alt="">` : icon('file')}</span>
        <span class="di-main"><b>${esc(d.name)}</b><small><em class="k-${d.kind}">${kindLabel[d.kind]}</em> ${d.date} · ${fmtSize(d.size)}</small></span>
        ${check(['d', i])}</button>`).join('');
  }
  function renderFiles() {
    $('recentFiles').innerHTML = RECENT.map((f, i) => `<button class="att-row" data-recent="${i}"><span class="ar-ico file">${icon('file')}</span><span><b>${esc(f.name)}</b><small>${fmtSize(f.size)} · ${f.date}</small></span></button>`).join('');
  }

  /* map */
  function mapTiles(lat, lng, z = 16) {
    const n = 2 ** z, fx = (lng + 180) / 360 * n,
      fy = (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
    const tx = Math.floor(fx), ty = Math.floor(fy), ox = (fx - tx) * 256, oy = (fy - ty) * 256;
    let h = '';
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      h += `<img src="https://tile.openstreetmap.org/${z}/${tx + dx}/${ty + dy}.png" style="left:calc(50% + ${(dx * 256 - ox).toFixed(0)}px);top:calc(50% + ${(dy * 256 - oy).toFixed(0)}px)" alt="">`;
    return `<div class="tiles">${h}</div><span class="map-me"></span>`;
  }
  const PLACES = [
    { name: 'Клиника HealKap', addr: 'ул. Абовяна, 12', lat: 40.1838, lng: 44.5147 },
    { name: 'Аптека «Натали Фарм»', addr: 'пр. Маштоца, 8', lat: 40.1812, lng: 44.5089 },
    { name: 'Медцентр «Эребуни»', addr: 'ул. Титогради, 14', lat: 40.1579, lng: 44.5276 },
  ];
  function renderGeo() {
    const pos = myPos || { lat: 40.1792, lng: 44.4991 };
    $('attMap').innerHTML = mapTiles(pos.lat, pos.lng);
    $('geoAcc').textContent = myPos ? `Точность ${Math.round(myPos.acc || 20)} м` : 'Определяем…';
    $('geoPlaces').innerHTML = PLACES.map((p, i) => `<button class="att-row" data-place="${i}"><span class="ar-ico" style="--c:#e2574c">${icon('pin')}</span><span><b>${p.name}</b><small>${p.addr}</small></span></button>`).join('');
    if (!myPos && navigator.geolocation) navigator.geolocation.getCurrentPosition(
      p => { myPos = { lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5), acc: p.coords.accuracy, real: true }; if (attTab === 'geo') renderGeo(); },
      () => { myPos = { lat: 40.1792, lng: 44.4991, acc: 30 }; if (attTab === 'geo') { renderGeo(); $('geoAcc').textContent = 'Доступ запрещён — демо-точка'; } },
      { timeout: 6000 });
  }

  function syncSel() {
    const n = selected.length;
    sheet.classList.toggle('has-sel', n > 0);
    $('attCount').textContent = n;
    sheet.querySelectorAll('[data-sel]').forEach(el => {
      const [k, i] = el.dataset.sel.split(':'), j = selIdx(k, +i);
      el.classList.toggle('picked', j >= 0);
      const dot = el.querySelector('.sel-dot'); dot.classList.toggle('on', j >= 0); dot.textContent = j >= 0 ? j + 1 : '';
    });
  }
  function sendSelected() {
    const cap = $('attCaption').value.trim();
    selected.forEach(({ src, key }) => {
      if (src === 'g') { const g = GALLERY[key]; push(g.kind === 'video' ? { me: true, type: 'video', poster: g.src, dur: g.dur } : { me: true, type: 'photo', src: g.src }); }
      if (src === 'd') { const d = MYDOCS[key];
        push(d.src ? { me: true, type: 'photo', src: d.src, label: d.name, tag: kindLabel[d.kind] } : { me: true, type: 'doc', name: d.name, size: d.size, tag: 'Мои документы' }); }
      if (src === 'u') { const d = key; push(d.src ? { me: true, type: d.isVideo ? 'video' : 'photo', src: d.src } : { me: true, type: 'doc', name: d.name, size: d.size, url: d.url }); }
    });
    if (cap) push({ me: true, type: 'text', text: cap });
    closeSheet();
  }

  $('attachBtn').addEventListener('click', () => sheet.classList.contains('open') ? closeSheet() : openSheet());
  $('attClose').addEventListener('click', closeSheet);
  $('attBackdrop').addEventListener('click', closeSheet);
  $('attSendBtn').addEventListener('click', sendSelected);
  $('attCaption').addEventListener('keydown', e => { if (e.key === 'Enter') sendSelected(); });
  $('attDevice').addEventListener('click', () => $('fileMedia').click());
  sheet.addEventListener('click', e => {
    const t = e.target.closest('[data-tab-att]'); if (t) return setAttTab(t.dataset.tabAtt);
    const s = e.target.closest('[data-sel]');
    if (s) { const [k, i] = s.dataset.sel.split(':'), j = selIdx(k, +i); j >= 0 ? selected.splice(j, 1) : selected.push({ src: k, key: +i }); return syncSel(); }
    const f = e.target.closest('[data-docf]'); if (f) { docFilter = f.dataset.docf; return renderDocs(), syncSel(); }
    const pk = e.target.closest('[data-pick]');
    if (pk) { const k = pk.dataset.pick;
      if (k === 'camera') $('fileMedia').click();
      if (k === 'doc') $('fileDoc').click();
      if (k === 'media-file') $('fileMediaDoc').click();
      if (k === 'upload') $('fileUpload').click();
      return; }
    const r = e.target.closest('[data-recent]'); if (r) { const f2 = RECENT[+r.dataset.recent]; push({ me: true, type: 'doc', name: f2.name, size: f2.size }); return closeSheet(); }
    const pl = e.target.closest('[data-place]'); if (pl) { const p2 = PLACES[+pl.dataset.place]; push({ me: true, type: 'geo', lat: p2.lat, lng: p2.lng, label: `${p2.name}, ${p2.addr}` }); return closeSheet(); }
    if (e.target.closest('#geoSend')) { const p3 = myPos || { lat: 40.1792, lng: 44.4991 };
      push({ me: true, type: 'geo', live: true, lat: p3.lat, lng: p3.lng, label: p3.real ? `${p3.lat.toFixed(4)}, ${p3.lng.toFixed(4)}` : 'Ереван, площадь Республики' }); return closeSheet(); }
  });

  /* device pickers */
  $('fileMedia').addEventListener('change', e => {
    [...e.target.files].forEach(f => push({ me: true, type: f.type.startsWith('video') ? 'video' : 'photo', src: URL.createObjectURL(f) }));
    e.target.value = ''; closeSheet();
  });
  $('fileMediaDoc').addEventListener('change', e => { const f = e.target.files[0]; if (f) push({ me: true, type: 'doc', name: f.name, size: f.size, url: URL.createObjectURL(f) }); e.target.value = ''; closeSheet(); });
  $('fileDoc').addEventListener('change', e => { const f = e.target.files[0]; if (f) { push({ me: true, type: 'doc', name: f.name, size: f.size, url: URL.createObjectURL(f) }); RECENT.unshift({ name: f.name, size: f.size, date: 'сейчас' }); } e.target.value = ''; closeSheet(); });
  $('fileUpload').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const img = f.type.startsWith('image');
    MYDOCS.unshift({ kind: img ? 'photo' : 'file', src: img ? URL.createObjectURL(f) : null, name: f.name, size: f.size, date: 'сегодня' });
    selected = selected.map(x => x.src === 'd' ? { ...x, key: x.key + 1 } : x);
    e.target.value = ''; docFilter = 'all'; renderDocs(); syncSel(); window.cabSync && cabSync(); toast('Документ добавлен в «Мои документы»');
  });

  /* ---------- calls ---------- */
  const call = $('call');
  let callTimer = null, callStart = 0, callStream = null, callVideo = false, callDoc = null, connectT = null;
  async function startCall(d, video) {
    callDoc = d; callVideo = video;
    $('callAva').innerHTML = avaHTML(d);
    $('callBg').innerHTML = avaHTML(d);
    $('callName').textContent = d.full;
    $('callState').textContent = video ? 'Видеовызов…' : 'Вызов…';
    call.classList.toggle('video', video);
    call.querySelectorAll('.ca').forEach(b => b.classList.remove('off', 'active'));
    call.querySelector('[data-call=cam]').classList.toggle('active', !!video);
    call.querySelector('[data-call=mute] use').setAttribute('href', '#i-c-mic');
    call.classList.add('open'); call.setAttribute('aria-hidden', 'false');
    if (video) {
      try {
        callStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        $('callSelf').srcObject = callStream; call.classList.add('has-self');
      } catch { call.classList.remove('has-self'); }
    }
    connectT = setTimeout(() => {
      callStart = Date.now(); call.classList.add('connected');
      callTimer = setInterval(() => $('callState').textContent = mmss((Date.now() - callStart) / 1000), 500);
      $('callState').textContent = '0:00';
    }, 2200);
  }
  function endCall() {
    clearTimeout(connectT); clearInterval(callTimer);
    const dur = callStart ? Math.round((Date.now() - callStart) / 1000) : 0;
    callStream?.getTracks().forEach(t => t.stop()); callStream = null; $('callSelf').srcObject = null;
    call.classList.remove('open', 'connected', 'has-self', 'video'); call.setAttribute('aria-hidden', 'true');
    let c = chatOf(callDoc.id);
    if (!c) { c = { doc: callDoc.id, online: true, unread: 0, msgs: [] }; chats.push(c); }
    c.msgs.push({ me: true, type: 'call', video: callVideo, dur, t: new Date() });
    callStart = 0;
    if (active === c && current === 'chat') renderChat();
    renderList();
  }
  call.addEventListener('click', async e => {
    const b = e.target.closest('[data-call]'); if (!b) return;
    const k = b.dataset.call;
    if (k === 'end') return endCall();
    if (k === 'mute') { b.classList.toggle('active'); b.querySelector('use').setAttribute('href', b.classList.contains('active') ? '#i-c-mic-off' : '#i-c-mic'); callStream?.getAudioTracks().forEach(t => t.enabled = !b.classList.contains('active')); }
    if (k === 'speaker') b.classList.toggle('active');
    if (k === 'cam') {
      const turnOn = !b.classList.contains('active');
      b.classList.toggle('active', turnOn);
      callVideo = callVideo || turnOn;
      call.classList.toggle('video', turnOn);
      if (turnOn && !callStream) {
        try { callStream = await navigator.mediaDevices.getUserMedia({ video: true }); $('callSelf').srcObject = callStream; call.classList.add('has-self'); } catch {}
      } else { callStream?.getVideoTracks().forEach(t => t.enabled = turnOn); call.classList.toggle('has-self', turnOn && !!callStream); }
    }
  });

  // Перевода сообщений нет: текст переписки не уходит во внешние сервисы. Удаляем кэш переводов прежних версий.
  try { localStorage.removeItem('hk_trc'); } catch (_) {}

  /* ---------- toast ---------- */
  let toastT;
  function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2200); }

  /* ---------- global clicks ---------- */
  document.addEventListener('click', e => {
    const open = e.target.closest('[data-open-chat]');
    if (open) return openChat(open.dataset.openChat === 'hk' ? 'hk' : +open.dataset.openChat);
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a === 'chat-profile') openChat((curDoc || DOCS[0]).id);
      if (a === 'call-profile') startCall(curDoc || DOCS[0], false);
      if (isHK(active) && ['call-audio', 'call-video', 'peer-profile'].includes(a)) return;
      if (a === 'call-audio') startCall(DOCS[active.doc], false);
      if (a === 'call-video') startCall(DOCS[active.doc], true);
      if (a === 'peer-profile') { fillProfile(DOCS[active.doc]); prev = 'chat'; show('profile'); }
      if (a === 'new-chat') show('search');
      if (a === 'chats') renderList();
    }
    const v = e.target.closest('.voice'); if (v) togglePlay(v);
  });
  window.addEventListener('screen', e => { if (e.detail !== 'chat') { closeSheet(); stopPlay(); if (isRecording()) stopRec(false); } });
  // Сообщения HealKap: при запуске, после входа (открывается лента) и при каждом открытии списка чатов.
  window.addEventListener('screen', e => { if (e.detail === 'chats' || e.detail === 'feed') window.loadHK(); });

  // Новые сообщения HealKap приходят сами: раз в минуту, пока приложение открыто, и сразу при возврате в приложение.
  setInterval(() => { if (document.visibilityState === 'visible') window.loadHK(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') window.loadHK(); });
  // Нажатие на push-уведомление: открыть чат HealKap (или ленту).
  const openFromPush = async to => {
    if (to === 'feed') { if (window.show) show('feed'); return; }
    await loadHK(); if (chatOf('hk')) openChat('hk'); else if (window.show) show('chats');
  };
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'hk-open') openFromPush(e.data.open); });
  { const o = new URLSearchParams(location.search).get('open'); if (o) { history.replaceState(null, '', location.pathname); addEventListener('load', () => setTimeout(() => openFromPush(o), 300)); } }

  renderList();
  window.loadHK();
})();
