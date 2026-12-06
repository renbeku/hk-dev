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
  ];

  const replies = [
    'Понял вас, спасибо!', 'Хорошо, посмотрю и отвечу чуть позже.', 'Отлично, до встречи на приёме.',
    'Получил. Всё выглядит нормально, но лучше показаться очно.', 'Да, конечно, пишите в любое время.',
  ];

  let active = null;
  const chatOf = id => chats.find(c => c.doc === id);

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
  function renderList() {
    const q = $('chatSearch').value.trim().toLowerCase();
    const sorted = [...chats].sort((a, b) => b.msgs.at(-1).t - a.msgs.at(-1).t)
      .filter(c => !q || DOCS[c.doc].full.toLowerCase().includes(q));
    $('chatList').innerHTML = sorted.map(c => {
      const d = DOCS[c.doc], last = c.msgs.at(-1);
      return `<button class="chat-item glass" data-open-chat="${c.doc}">
        <span class="ci-ava">${avaHTML(d)}${c.online ? '<i class="dot-online"></i>' : ''}</span>
        <span class="ci-main">
          <span class="ci-top"><b>${d.short} ${icon('verified', 'badge')}</b><small>${dayLabel(last.t)}</small></span>
          <span class="ci-bot"><span class="ci-prev">${esc(preview(last))}</span>${c.unread ? `<em>${c.unread}</em>` : (last.me ? icon('check2', 'ci-read') : '')}</span>
        </span>
      </button>`;
    }).join('') || `<div class="empty glass"><b>Чатов не найдено</b><small>Попробуйте другое имя</small></div>`;
    $('onlineRow').innerHTML = DOCS.slice(0, 8).map(d => `
      <button class="on-item" data-open-chat="${d.id}"><span class="ci-ava">${avaHTML(d)}${chatOf(d.id)?.online || d.id % 3 === 0 ? '<i class="dot-online"></i>' : ''}</span><small>${d.short.split(' ')[0]}</small></button>`).join('');
  }
  $('chatSearch').addEventListener('input', renderList);

  /* ---------- chat ---------- */
  function bubble(m, i) {
    const time = `<span class="m-time">${hm(m.t)}${m.me ? icon('check2', 'm-read') : ''}</span>`;
    let body = '';
    switch (m.type) {
      case 'text': body = `<p>${esc(m.text)}</p>`; break;
      case 'voice': body = `<div class="voice" data-voice="${i}">
          <button class="v-play" aria-label="Воспроизвести">${icon('playf')}</button>
          <span class="v-wave">${m.bars.map(h => `<i style="height:${h}%"></i>`).join('')}</span>
          <span class="v-dur">${mmss(m.dur)}</span></div>`; break;
      case 'photo': body = `<img class="m-photo" src="${m.src}" alt="Фото" data-view="${i}">`; break;
      case 'video': body = `<video class="m-video" src="${m.src}" controls playsinline preload="metadata"></video>`; break;
      case 'doc': body = `<a class="m-doc" ${m.url ? `href="${m.url}" download="${esc(m.name)}"` : ''}>
          <span class="d-ico">${icon('file')}</span><span><b>${esc(m.name)}</b><small>${fmtSize(m.size)} · ${(m.name.split('.').pop() || '').toUpperCase()}</small></span></a>`; break;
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
    return `<div class="msg ${m.me ? 'me' : 'them'} ${media ? 'is-media' : ''} t-${m.type}">${body}${time}</div>`;
  }
  function renderChat(scroll = true) {
    const box = $('messages');
    let html = '', lastDay = '';
    active.msgs.forEach((m, i) => {
      const day = new Date(m.t).toDateString();
      if (day !== lastDay) { lastDay = day; const l = dayLabel(m.t); html += `<div class="m-day"><span>${l.includes(':') ? 'Сегодня' : l}</span></div>`; }
      html += bubble(m, i);
    });
    if (active.typing) html += `<div class="msg them typing"><i></i><i></i><i></i></div>`;
    box.innerHTML = html;
    if (scroll) { const end = () => box.scrollTop = box.scrollHeight; requestAnimationFrame(end); box.querySelectorAll('img,video').forEach(m => m.addEventListener(m.tagName === 'IMG' ? 'load' : 'loadedmetadata', end, { once: true })); }
  }
  function openChat(id) {
    let c = chatOf(id);
    if (!c) { c = { doc: id, online: id % 2 === 0, unread: 0, msgs: [] }; chats.push(c); }
    active = c; c.unread = 0;
    const d = DOCS[id];
    $('chatAva').innerHTML = avaHTML(d);
    $('chatName').textContent = d.short;
    $('chatStatus').textContent = c.online ? 'в сети' : 'был(а) недавно';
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
    input.value = ''; syncSend(); push({ me: true, type: 'text', text: t });
  }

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

  /* attachments */
  const sheet = $('attachSheet');
  const closeSheet = () => sheet.classList.remove('open');
  $('attachBtn').addEventListener('click', () => sheet.classList.toggle('open'));
  sheet.addEventListener('click', e => {
    const b = e.target.closest('[data-attach]'); if (!b) return;
    closeSheet();
    const k = b.dataset.attach;
    if (k === 'photo') $('filePhoto').click();
    if (k === 'video') $('fileVideo').click();
    if (k === 'doc') $('fileDoc').click();
    if (k === 'geo') sendGeo();
  });
  $('filePhoto').addEventListener('change', e => { const f = e.target.files[0]; if (f) push({ me: true, type: 'photo', src: URL.createObjectURL(f) }); e.target.value = ''; });
  $('fileVideo').addEventListener('change', e => { const f = e.target.files[0]; if (f) push({ me: true, type: 'video', src: URL.createObjectURL(f) }); e.target.value = ''; });
  $('fileDoc').addEventListener('change', e => { const f = e.target.files[0]; if (f) push({ me: true, type: 'doc', name: f.name, size: f.size, url: URL.createObjectURL(f) }); e.target.value = ''; });
  function sendGeo() {
    const fallback = () => push({ me: true, type: 'geo', live: true, lat: 40.1792, lng: 44.4991, label: 'Ереван, площадь Республики' });
    if (!navigator.geolocation) return fallback();
    toast('Определяем местоположение…');
    navigator.geolocation.getCurrentPosition(
      p => push({ me: true, type: 'geo', live: true, lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5), label: `${p.coords.latitude.toFixed(4)}, ${p.coords.longitude.toFixed(4)}` }),
      () => { toast('Доступ к геолокации запрещён — отправлена демо-точка'); fallback(); },
      { timeout: 6000 });
  }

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
    call.querySelector('[data-call=cam]').classList.toggle('off', !video);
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
    if (k === 'mute') { b.classList.toggle('off'); b.querySelector('use').setAttribute('href', b.classList.contains('off') ? '#i-mic-off' : '#i-mic'); callStream?.getAudioTracks().forEach(t => t.enabled = !b.classList.contains('off')); }
    if (k === 'speaker') b.classList.toggle('active');
    if (k === 'cam') {
      const turnOn = b.classList.contains('off');
      b.classList.toggle('off', !turnOn);
      callVideo = callVideo || turnOn;
      call.classList.toggle('video', turnOn);
      if (turnOn && !callStream) {
        try { callStream = await navigator.mediaDevices.getUserMedia({ video: true }); $('callSelf').srcObject = callStream; call.classList.add('has-self'); } catch {}
      } else { callStream?.getVideoTracks().forEach(t => t.enabled = turnOn); call.classList.toggle('has-self', turnOn && !!callStream); }
    }
  });

  /* ---------- toast ---------- */
  let toastT;
  function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2200); }

  /* ---------- global clicks ---------- */
  document.addEventListener('click', e => {
    const open = e.target.closest('[data-open-chat]');
    if (open) return openChat(+open.dataset.openChat);
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a === 'chat-profile') openChat((curDoc || DOCS[0]).id);
      if (a === 'call-profile') startCall(curDoc || DOCS[0], false);
      if (a === 'call-audio') startCall(DOCS[active.doc], false);
      if (a === 'call-video') startCall(DOCS[active.doc], true);
      if (a === 'peer-profile') { fillProfile(DOCS[active.doc]); prev = 'chat'; show('profile'); }
      if (a === 'new-chat') show('search');
      if (a === 'chats') renderList();
    }
    const v = e.target.closest('.voice'); if (v) togglePlay(v);
    if (!e.target.closest('#attachSheet, #attachBtn')) closeSheet();
  });
  window.addEventListener('screen', e => { if (e.detail !== 'chat') { stopPlay(); if (isRecording()) stopRec(false); } });

  renderList();
})();
