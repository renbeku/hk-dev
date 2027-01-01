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


  const chats = [];

  let active = null;
  const chatOf = id => chats.find(c => c.doc === id);

  /* ---------- официальный чат «HealKap»: сообщения, которые владелец отправил из панели ---------- */
  const HK = { id: 'hk', short: 'HealKap', full: 'HealKap' };
  const isHK = c => !!c && c.doc === 'hk';
  // Собеседник: HealKap, врач/медцентр из каталога (по индексу или по ключу 'u:<id на сервере>'), или пациент из переписки.
  const PEERS = {};
  const who = id => {
    if (id === 'hk') return HK;
    if (typeof id === 'string' && id.startsWith('u:')) { const u = id.slice(2); return DOCS.find(d => d.uid === u) || PEERS[u] || { id: 0, short: 'Пользователь', full: 'Пользователь' }; }
    return DOCS[id];
  };
  // Карточка врача/медцентра из каталога (для звонка и профиля), если собеседник там есть.
  const docOf = c => { const d = c && !isHK(c) ? who(c.doc) : null; return d && DOCS.includes(d) ? d : null; };
  // Кому звонить из чата: в переписке через сервер — собеседнику (врачу или пациенту), иначе — врачу из каталога.
  const callTarget = c => { if (c && c.srv) { const d = who(c.doc); return d && d.uid ? d : null; } return docOf(c); };
  const avaOf = d => d === HK ? '<span class="ini hk-ini"><img src="' + HK_AVA + '" alt="HealKap"></span>' : avaHTML(d);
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
  let hkPages = 1, hkLoading = false;
  const hkReading = new Set();
  async function loadHK(older = false) {
    if (hkLoading) return;
    hkLoading = true;
    const session = localStorage.getItem('hk_session');
    const wasOpen = current === 'chat' && isHK(active);
    const want = wasOpen ? hkPages + (older ? 1 : 0) : 1;
    const box = $('messages'), oldHeight = box.scrollHeight, oldTop = box.scrollTop;
    let posts = [], next = null, unread = null, readFailed = false;
    try {
      for (let i = 0; i < want; i++) {
        const r = await hkApi('GET', '/app/hk/inbox?paged=true&limit=50' + (next ? '&cursor=' + encodeURIComponent(next) : ''));
        if (!r.ok) throw new Error('load');
        const page = await r.json(), items = Array.isArray(page) ? page : page.items;
        if (!Array.isArray(items)) throw new Error('bad_answer');
        const cursor = Array.isArray(page) ? null : page.next || null;
        if (cursor && (cursor === next || !items.length)) throw new Error('bad_answer');
        if (i === 0) unread = Array.isArray(page) ? null : page.unread;
        posts.push(...items); next = cursor;
        if (!next) break;
      }
    } catch { readFailed = true; }
    finally { hkLoading = false; }
    if (session !== localStorage.getItem('hk_session')) return;
    if (readFailed) { if (older) toast('Не удалось загрузить'); return; }
    const i = chats.findIndex(isHK), open = i >= 0 && active === chats[i] && current === 'chat';
    if (!posts.length && !open) { if (i >= 0) chats.splice(i, 1); hkPages = 1; renderList(); return; }
    posts = [...new Map(posts.map(p => [p.id, p])).values()];
    hkPages = want;
    const hkUnreadIds = posts.filter(p => !p.read_at).map(p => p.id);
    const c = { doc: 'hk', online: false, unread: Number.isInteger(unread) ? unread : hkUnreadIds.length, hkUnreadIds, hkNext: next, msgs: posts.slice().reverse().flatMap(hkMsgs) };
    if (i >= 0) chats[i] = c; else chats.push(c);
    if (open) {
      active = c; markHKRead(c); renderChat(false);
      if (older) box.scrollTop = oldTop + box.scrollHeight - oldHeight;
      else if (oldHeight - oldTop - box.clientHeight < 48) box.scrollTop = box.scrollHeight;
    }
    renderList();
  }
  async function markHKRead(c) {
    const session = localStorage.getItem('hk_session');
    const ids = (c.hkUnreadIds || []).filter(id => !hkReading.has(id));
    ids.forEach(id => hkReading.add(id));
    for (let i = 0; i < ids.length; i += 10) {
      const chunk = ids.slice(i, i + 10);
      if (session !== localStorage.getItem('hk_session')) { ids.slice(i).forEach(id => hkReading.delete(id)); return; }
      await Promise.all(chunk.map(async id => {
        try {
          const r = await hkApi('POST', `/app/hk/inbox/${id}/read`);
          if (r.ok && session === localStorage.getItem('hk_session')) {
            const latest = chatOf('hk');
            if (latest?.hkUnreadIds?.includes(id)) {
              latest.hkUnreadIds = latest.hkUnreadIds.filter(x => x !== id);
              latest.unread = Math.max(0, latest.unread - 1);
            }
          }
        } catch { /* retry on next refresh */ }
        finally { hkReading.delete(id); }
      }));
      renderList();
    }
  }
  // Только для аккаунта на сервере (вход по логину): у демо-входа сообщений HealKap нет.
  window.loadHK = () => { let s = ''; try { s = String(JSON.parse(localStorage.getItem('hk_session')) || ''); } catch {} if (!s.startsWith('@')) return; loadHK(); loadHKFeed(); loadChats(); };

  /* ---------- Настоящая переписка с врачами и медцентрами (через сервер) ----------
     Чат с сервера: { doc: 'u:<id собеседника>', sid: <id переписки>, loaded, peerReadAt, msgs }.
     Открытый чат обновляется раз в 4 секунды, список — раз в 20 секунд и при открытии «Сообщений». */
  const H = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hashId = u => [...u].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  /* Сквозное шифрование (e2ee.js): зашифрованное сообщение (m.enc) расшифровывается до srvMsg — decOne кладёт текст, ответ,
     геолокацию и ключ вложения (encMedia) на свои места. Зашифрованный файл скачивается и расшифровывается отдельно (encLoad). */
  const E2 = window.HKE2EE;
  const peerOf = c => c && String(c.doc || '').startsWith('u:') ? c.doc.slice(2) : null;
  async function decOne(sid, peer, m) {
    if (!m) return m;
    // Эти поля ставит только телефон: присланные сервером не считаются.
    ['plain', 'encMedia', 'undec', 'unsure'].forEach(k => delete m[k]);
    if (!m.enc) { m.unsure = m.type !== 'call'; return m; }
    try {
      let r;
      try { r = await E2.open(sid, m.enc, peer, m.id === 'last' ? null : m.id); }
      catch (e) {
        // ключ сообщения одноразовый: на новом устройстве переписка берётся из резервной копии истории (если она есть)
        const id = m.id === 'last' ? null : m.id; if (!id) throw e;
        let c = await E2.cached(id); if (!c && await E2.histFetch(sid).catch(() => 0)) c = await E2.cached(id);
        if (!c) throw e; r = { p: c.p, by: c.f };
      }
      const p = r.p || {};
      Object.assign(m, { body: p.body || '', reply: p.reply || null, location: p.location || null, encMedia: p.media || null, plain: p });
      // Зашифровал не тот, от чьего имени показано сообщение: это бывает у сообщений, отправленных до включения шифрования.
      m.unsure = !!r.by && r.by !== (m.me ? E2.me() : peer);
    } catch (e) { m.undec = e.code || 'no_key'; Object.assign(m, { body: '', reply: null, location: null }); }
    return m;
  }
  let encT = 0;
  function encLoad(mid, info) {
    E2.fileURL(mid, info).then(u => {
      let hit = false;
      chats.forEach(c => c.msgs.forEach(x => { if (x.mid === mid && x.em) { if (x.type === 'doc') x.url = u; else x.src = u; if (c === active) hit = true; } }));
      if (hit && current === 'chat') { clearTimeout(encT); encT = setTimeout(() => { const box = $('messages'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 140; renderChat(false); if (near) box.scrollTop = box.scrollHeight; }, 120); }
    }).catch(() => {});
  }
  const UNDEC = { forged: 'Сообщение скрыто: подпись отправителя не подтверждена', peer_key_pending: 'Сообщение откроется, когда вы подтвердите новый ключ собеседника' };
  const UNSURE = 'Отправлено без шифрования, отправитель не подтверждён';
  const srvMsg = m => {
    const t = new Date(m.created_at), em = m.encMedia || null, mid = m.media ? m.media.id : null;
    const base = { id: m.id, me: m.me, t, streamSeq: m.streamSeq, readAt: m.read_at || null, deliveredAt: m.delivered_at || null, reply: m.reply || undefined, fwd: !!m.fwd, enc: !!m.enc, plain: m.plain || null, unsure: !!m.unsure, mid, em };
    if (m.undec) return { ...base, type: 'text', text: UNDEC[m.undec] || (E2.linkNow() && E2.linkNow().all !== null) && 'Сообщение ещё загружается с другого устройства' || 'Зашифрованное сообщение. На этом устройстве нет ключа переписки', locked: true };
    const url = mid ? (em ? E2.fileReady(mid) : m.enc ? null : '/api/app/chats/media/' + mid) : null;   // у зашифрованного сообщения открытого файла быть не может
    if (em && mid && !url) encLoad(mid, em);
    switch (m.type) {
      case 'text': return { ...base, type: 'text', text: m.body };
      case 'photo': return { ...base, type: 'photo', src: url };
      case 'video': return { ...base, type: 'video', src: url };
      case 'voice': return { ...base, type: 'voice', src: url, dur: m.duration || 1, bars: wave(28), heard: !!m.listened_at };
      case 'doc': return { ...base, type: 'doc', name: em ? em.name || 'Файл' : m.media ? m.media.name : 'Файл', size: em ? em.size : m.media ? m.media.size : 0, url };
      case 'call': return { ...base, type: 'call', video: !!(m.call && m.call.video), dur: m.duration || 0, result: m.call ? m.call.result : '' };
      case 'geo': if (!m.location) return { ...base, type: 'text', text: '' };
        return { ...base, type: 'geo', lat: +m.location.lat, lng: +m.location.lng, label: m.location.label || '', live: !!m.location.live };
    }
    return { ...base, type: 'text', text: m.body || '' };
  };
  // Подпись к медиа отправляется отдельным текстовым сообщением, как и раньше.
  const withCaption = (list, m) => { list.push(srvMsg(m)); if (m.body && m.type !== 'text') list.push({ id: m.id + ':c', me: m.me, t: new Date(m.created_at), streamSeq: m.streamSeq, readAt: m.read_at || null, deliveredAt: m.delivered_at || null, type: 'text', text: m.body, unsure: !!m.unsure }); return list; };
  const srvApi = async (method, url, body) => {
    const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: body === undefined ? { 'x-hk-csrf': '1' } : { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'http_' + r.status), { status: r.status, code: d.error, data: d });
    return d;
  };
  const ERR = { e2ee_unsupported: 'Этот браузер не поддерживает шифрование. Обновите браузер, чтобы отправлять сообщения', e2ee_restore: 'Сначала откройте ключ переписки на этом устройстве', enc_required: 'Собеседник ещё не включил шифрование', peer_key_changed: 'Ключ собеседника сменился. Откройте чат и подтвердите новый ключ', e2ee_error: 'Не удалось зашифровать. Проверьте интернет', reply_not_in_plan: 'Ответы пациентам недоступны на вашем тарифе', peer_unavailable: 'Собеседник сейчас недоступен',
    recipient_not_found: 'Этот собеседник сейчас недоступен для переписки', demo_account: 'Демо аккаунт. Запись, переписка и звонки отключены', blocked: 'Переписка недоступна: один из вас заблокировал другого',
    request_pending: 'Пока собеседник не принял запрос, можно отправить одно текстовое сообщение', calls_off: 'Собеседник ограничил входящие звонки. Можно только писать', bad_media: 'Такой файл отправить нельзя', unauthorized: 'Войдите в аккаунт' };
  const errText = e => ERR[e.code] || (e.status === 413 ? 'Файл слишком большой' : 'Не удалось отправить. Проверьте интернет');
  const srvLogged = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch { return false; } };

  // Переписка пациентов: request — мне прислали запрос, pending — я жду, пока собеседник примет, blocked — я заблокировал(а).
  // Возвращает true, если что-то поменялось.
  function peerState(c, r) {
    const k0 = [c.kind, c.request, c.pending, c.blocked].join(), k1 = [c.canCall, c.callsFromPeer].join();
    c.kind = r.kind || 'care'; c.request = !!r.request; c.pending = !!r.pending; c.blocked = !!r.blocked;
    // canCall и callsFromPeer приходят только с сообщениями переписки (не из списка).
    if ('canCall' in r) { c.canCall = r.canCall !== false; c.callsFromPeer = r.callsFromPeer !== false; }
    if (k1 !== [c.canCall, c.callsFromPeer].join() && active === c && current === 'chat') peerUi(c);
    return k0 !== [c.kind, c.request, c.pending, c.blocked].join();
  }
  // Поле ввода и звонки в переписке пациентов: до принятия запроса — только одно текстовое сообщение, без звонков.
  function peerUi(c) {
    const sc = $('screen-chat'), sentOne = c.pending && c.msgs.some(m => m.me);
    sc.classList.toggle('peer-lock', !!(c.blocked || sentOne));
    sc.classList.toggle('peer-nocall', !!(c.blocked || c.request || c.pending));
    sc.classList.toggle('peer-text', !!(c.pending && !sentOne));
    // Собеседник ограничил звонки (все входящие или от меня): кнопки звонков видны, но неактивны.
    sc.classList.toggle('peer-calloff', c.kind === 'peer' && c.canCall === false && !c.blocked && !c.request && !c.pending);
  }
  const peerNick = c => { const d = who(c.doc); return d && d.nick ? '@' + d.nick : d ? d.short : ''; };
  function peerBanner(c) {
    if (c.blocked) return `<div class="m-req"><b>Вы заблокировали ${peerNick(c)}</b><small>Этот пользователь не может вам писать и звонить</small><div class="m-req-btns"><button type="button" class="st-btn" data-peer-act="unblock">Разблокировать</button></div></div>`;
    if (c.request) return `<div class="m-req"><b>${peerNick(c)} хочет начать переписку</b><small>Имя станет видно, когда вы примете запрос. До этого вам видны только ник и фото</small>
      <div class="m-req-btns"><button type="button" class="st-btn st-blue" data-peer-act="accept">Принять</button><button type="button" class="st-btn" data-peer-act="decline">Отклонить</button><button type="button" class="st-btn st-red" data-peer-act="block">Заблокировать</button></div></div>`;
    if (c.pending) return c.msgs.some(m => m.me)
      ? ''   // запрос уже отправлен: под сообщением стоит «Ожидает собеседника», отдельный блок не нужен
      : '<div class="m-req"><b>Новая переписка</b><small>Первое сообщение станет запросом. Пока собеседник не примет его, вы видите только ники и фото друг друга</small></div>';
    return '';
  }
  async function peerAct(a) {
    const c = active; if (!c || !c.sid) return;
    const uid = peerOf(c);
    try {
      if (a === 'accept') { await srvApi('POST', `/app/chats/${c.sid}/accept`, {}); toast('Запрос принят'); }
      if (a === 'decline') { await srvApi('POST', `/app/chats/${c.sid}/decline`, {}); toast('Запрос отклонён'); chats.splice(chats.indexOf(c), 1); show('chats'); renderList(); return; }
      if (a === 'block') { await srvApi('POST', '/app/blocks', { userId: uid }); toast('Пользователь заблокирован'); }
      if (a === 'unblock') { await srvApi('DELETE', `/app/blocks/${uid}`); toast('Пользователь разблокирован'); }
      if (a === 'report') { await srvApi('POST', '/app/complaints', { targetType: 'user', targetId: uid, text: 'Жалоба на собеседника в переписке' }); toast('Жалоба отправлена в HealKap'); }
    } catch (e) { toast(errText(e)); return; }
    if ($('sheet').classList.contains('open')) $('shClose').click();
    await fetchMsgs(c, false).catch(() => {}); await loadChats();
    if (active === c && current === 'chat') { headName(c); renderChat(false); }
  }
  const headName = c => { const d = who(c.doc); if (!d) return; $('chatName').innerHTML = `<span class="cn">${esc(d.short)}</span> ${badgeOf(d)}`; headStatus(c); };
  const callsNote = on => on ? 'Собеседник может вам звонить' : 'Звонки от собеседника не приходят, писать он может';
  // Собеседник не из каталога (пациент): шторка с ником, фото, блокировкой и жалобой.
  function peerSheet(c) {
    const d = who(c.doc); if (!d) return;
    const callsRow = c.kind === 'peer' && !c.request && !c.pending && !c.blocked
      ? `<div class="st-list"><div class="st-row"><span class="set-ico">${icon('phone')}</span><div><b>Звонки</b><small>${callsNote(c.callsFromPeer !== false)}</small></div><i class="switch${c.callsFromPeer !== false ? ' on' : ''}" data-peer-calls></i></div></div>` : '';
    window.openSheet(d.short, `<div class="pp-card"><span class="pp-ava">${avaOf(d)}</span><b>${d.short}</b>${d.nick && d.full !== '@' + d.nick ? `<small>@${d.nick}</small>` : ''}</div>${callsRow}
      <div class="sh-acts">${c.blocked ? '<button type="button" class="st-btn" data-peer-act="unblock">Разблокировать</button>' : '<button type="button" class="st-btn st-red" data-peer-act="block">Заблокировать</button>'}
      <button type="button" class="st-btn" data-peer-act="report">Пожаловаться</button></div>`, 'peer');
  }

  // Настройки → Конфиденциальность: кто может написать мне по нику и кого я заблокировал(а).
  async function privacySheet() {
    let pol = 'all', list = [], cpol = 'all', open = [], quiet = [];
    try { [pol, list, cpol, open, quiet] = await Promise.all([srvApi('GET', '/app/me/dm-policy').then(x => x.policy), srvApi('GET', '/app/blocks'), srvApi('GET', '/app/me/calls-policy').then(x => x.policy), window.HK_ROLE === 'patient' ? srvApi('GET', '/app/me/clinic-access') : null, srvApi('GET', '/app/me/greetings')]); } catch (e) { toast(errText(e)); return; }
    const isPat = true;   // поиск по нику и переписка — у всех аккаунтов приложения
    window.openSheet('Конфиденциальность', `<div class="st-list">
      ${isPat ? `<div class="st-row"><div><b>Писать мне по нику</b></div><i class="switch${pol === 'all' ? ' on' : ''}" data-dm-sw></i></div>
      <div class="st-row"><div><b>Входящие звонки</b></div><i class="switch${cpol === 'all' ? ' on' : ''}" data-calls-sw></i></div>` : ''}
      </div>
      ${open ? `<h4 class="st-h">Доступ медцентров к моим данным</h4>
      <div class="st-list">${open.length ? open.map(c => `<div class="st-row"><div><b data-no-i18n>${H(c.name)}</b><small>Видит дату рождения, пол и город</small></div><button class="st-out" data-unshare="${H(c.id)}" data-org="${H(c.org || '')}" data-name="${H(c.name)}">Отозвать</button></div>`).join('')
        : '<div class="st-row"><div><small>Вы никому не открыли эти данные</small></div></div>'}</div>` : ''}
      ${quiet.length ? `<h4 class="st-h">Поздравления от медцентров</h4>
      <div class="st-list">${quiet.map(c => `<div class="st-row"><div><b data-no-i18n>${H(c.name)}</b><small>Вы отказались от поздравлений</small></div><button class="st-out" data-greet-on="${H(c.id)}">Снова получать</button></div>`).join('')}</div>` : ''}
      <h4 class="st-h">Заблокированные</h4>
      <div class="st-list">${list.length ? list.map(u => `<div class="st-row"><span class="set-ico bl-ava">${u.avatar ? phAva(H(u.avatar), ' alt=""', icon('user')) : icon('user')}</span><div><b>${u.nick ? '@' + H(u.nick) : 'Пользователь'}</b></div><button class="st-out" data-unblock="${H(u.id)}">Разблокировать</button></div>`).join('')
        : '<div class="st-row"><div><small>Никого нет. Заблокировать собеседника можно в переписке, нажав на его имя</small></div></div>'}</div>`, 'privacy');
  }
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-privacy]')) return privacySheet();
    const cs = e.target.closest('[data-calls-sw]');
    if (cs) {
      const on = !cs.classList.contains('on');
      try { await srvApi('PUT', '/app/me/calls-policy', { policy: on ? 'all' : 'none' }); cs.classList.toggle('on', on); }
      catch (er) { toast(errText(er)); }
      return;
    }
    const pc = e.target.closest('[data-peer-calls]');
    if (pc && active && active.sid) {
      const on = !pc.classList.contains('on');
      try { await srvApi('PUT', `/app/chats/${active.sid}/calls`, { on }); active.callsFromPeer = on; pc.classList.toggle('on', on); pc.previousElementSibling.querySelector('small').textContent = callsNote(on); }
      catch (er) { toast(errText(er)); }
      return;
    }
    const sw = e.target.closest('[data-dm-sw]');
    if (sw) {
      const on = !sw.classList.contains('on');
      try { await srvApi('PUT', '/app/me/dm-policy', { policy: on ? 'all' : 'none' }); sw.classList.toggle('on', on); }
      catch (er) { toast(errText(er)); }
      return;
    }
    const gr = e.target.closest('[data-greet-on]');
    if (gr) { try { await srvApi('PUT', '/app/me/greetings/' + gr.dataset.greetOn, { on: true }); toast('Поздравления снова включены'); privacySheet(); } catch (er) { toast(errText(er)); } return; }
    const us = e.target.closest('[data-unshare]');
    if (us) {
      window.openSheet('Отозвать доступ', `<p class="sh-note">${us.dataset.org === 'lab' ? `Лаборатория «${H(us.dataset.name)}» больше не увидит дату рождения, пол и город из вашего аккаунта. Записи на анализы останутся.` : `Медцентр «${H(us.dataset.name)}» больше не увидит дату рождения, пол и город из вашего аккаунта. Записи на приём останутся.`}</p>
        <div class="sh-acts"><button type="button" class="st-btn st-red" data-unshare-ok="${H(us.dataset.unshare)}">Отозвать</button><button type="button" class="st-btn" data-privacy>Отмена</button></div>`, 'privacy'); return;
    }
    const uo = e.target.closest('[data-unshare-ok]');
    if (uo) { try { await srvApi('DELETE', '/app/me/clinic-access/' + uo.dataset.unshareOk); toast('Доступ отозван'); privacySheet(); } catch (er) { toast(errText(er)); } return; }
    const ub = e.target.closest('[data-unblock]');
    if (ub) { try { await srvApi('DELETE', '/app/blocks/' + ub.dataset.unblock); toast('Пользователь разблокирован'); privacySheet(); } catch (er) { toast(errText(er)); } }
  });

  let chatsBusy = false;
  async function loadChats() {
    if (!srvLogged() || chatsBusy) return;
    chatsBusy = true;
    let rows; try { rows = await srvApi('GET', '/app/chats'); await E2.init(); await Promise.all(rows.map(r => decOne(r.id, r.peer.id, r.last))); } catch { chatsBusy = false; return; }
    chatsBusy = false;
    rows.forEach(r => {
      const key = 'u:' + r.peer.id;
      if (!DOCS.some(d => d.uid === r.peer.id)) {
        const nm = H(r.peer.name);
        PEERS[r.peer.id] = { id: hashId(r.peer.id), uid: r.peer.id, verified: false, celebrity: false, short: r.peer.hidden ? nm : nm.split(/\s+/).slice(0, 2).join(' ') || nm, full: nm, photo: r.peer.avatar || undefined, patient: r.peer.role === 'patient', nick: r.peer.nick ? H(r.peer.nick) : '' };
      }
      let c = chats.find(x => x.sid === r.id) || chatOf(key);
      if (!c) { c = { doc: key, sid: r.id, online: false, unread: 0, msgs: [], loaded: false }; chats.push(c); }
      c.sid = r.id; c.srv = true; c.iAmPro = r.iAmPro; peerState(c, r);
      const on0 = c.online; c.online = !!r.peer.online; c.lastSeen = r.peer.lastSeen ? new Date(r.peer.lastSeen) : null;
      c.lastId = r.last.id; c.lastRead = r.last.read_at ? new Date(r.last.read_at) : null; c.lastDelivered = r.last.delivered_at ? new Date(r.last.delivered_at) : null;
      if (on0 !== c.online && active === c && current === 'chat') headStatus(c);
      const lastT = new Date(r.last.created_at), have = c.msgs.at(-1);
      if (!c.loaded) { c.msgs = [srvMsg({ ...r.last, id: 'last', media: null, location: { lat: 0, lng: 0 } })]; c.msgs[0].t = lastT; }
      else if (!have || (r.last.streamSeq && have.streamSeq ? BigInt(r.last.streamSeq) > BigInt(have.streamSeq) : lastT > have.t)) { if (active === c && current === 'chat') pollActive(); else c.loaded = false, c.msgs = [srvMsg({ ...r.last, id: 'last', media: null, location: { lat: 0, lng: 0 } })]; }
      c.unread = active === c && current === 'chat' ? 0 : r.unread;
    });
    renderList(); if (listTab === 'calls') loadCalls();
    boxAll(); linkCheck(); linkResume();
  }
  // Полная история переписки (или только новые сообщения).
  async function fetchMsgs(c, onlyNew) {
    if (c.fetching) { if (onlyNew) return c.fetching; await c.fetching.catch(() => {}); }
    const run = fetchMsgsInner(c, onlyNew); c.fetching = run;
    try { return await run; } finally { if (c.fetching === run) c.fetching = null; }
  }
  const orderedMsgs = list => list.sort((a,b) => a.streamSeq && b.streamSeq ? (BigInt(a.streamSeq) < BigInt(b.streamSeq) ? -1 : BigInt(a.streamSeq) > BigInt(b.streamSeq) ? 1 : 0) : a.streamSeq ? -1 : b.streamSeq ? 1 : +a.t - +b.t);
  function applyReceipts(c, receipts) {
    const byId = new Map((receipts || []).map(x => [x.id,x])); let changed = false;
    for (const m of c.msgs) { const r = byId.get(String(m.id).split(':')[0]); if (!r) continue; if (m.readAt !== r.read_at || m.deliveredAt !== r.delivered_at) changed = true; Object.assign(m, {readAt:r.read_at, deliveredAt:r.delivered_at}); }
    return changed;
  }
  async function fetchMsgsInner(c, onlyNew) {
    const last = onlyNew && c.loaded && c.msgs.filter(m => m.id && !m.pending && !String(m.id).includes(':')).at(-1);
    const query = onlyNew && c.loaded && c.cursor != null ? '&cursor=' + encodeURIComponent(c.cursor) : last ? '&after=' + encodeURIComponent(last.t.toISOString()) : '';
    const d = await srvApi('GET', `/app/chats/${c.sid}/messages?sync=true` + query);
    await E2.init();
    for (const m of d.messages) await decOne(c.sid, d.peerId, m);
    sealOld(c, d.messages);
    if (E2.state() === 'ready') E2.peerKey(d.peerId).then(pk => { if (pk.changed !== !!c.keyChanged) { c.keyChanged = pk.changed; if (active === c && current === 'chat') renderChat(false); } }).catch(() => {});
    c.peerReadAt = d.peerReadAt ? new Date(d.peerReadAt) : null; c.iAmPro = d.iAmPro;
    // Запрос приняли (или заблокировали): обновляем список, чтобы в шапке появилось имя.
    if (peerState(c, d)) { c.dlChanged = true; if (active === c) loadChats().then(() => { if (active === c && current === 'chat') headName(c); }); }
    const dl0 = +c.peerDeliveredAt || 0, on0 = c.online;
    c.peerDeliveredAt = d.peerDeliveredAt ? new Date(d.peerDeliveredAt) : null;
    c.online = !!d.peerOnline; c.lastSeen = d.peerLastSeen ? new Date(d.peerLastSeen) : null;
    const ty0 = (c.typing ? 1 : 0) + (c.typingKind || ''); c.typing = !!d.peerTyping; c.typingKind = d.peerTyping ? d.peerTypingKind || 'text' : null;
    if (ty0 !== (c.typing ? 1 : 0) + (c.typingKind || '')) { c.dlChanged = true; if (active === c) headStatus(c); }
    if (on0 !== c.online && active === c) headStatus(c);
    if (dl0 !== (+c.peerDeliveredAt || 0)) c.dlChanged = true;
    const got = d.messages.reduce(withCaption, []);
    c.cursor = typeof d.cursor === 'string' ? d.cursor : null;
    if (c.cursor != null) { c.pendingReads ||= new Set(); for (const m of d.messages) if (!m.me && !m.read_at) c.pendingReads.add(m.id); }
    if (!onlyNew || !c.loaded) { c.msgs = got.concat(c.msgs.filter(m => m.pending)); c.loaded = true; applyReceipts(c,d.receipts); applyHearts(c, d.hearts); applyHeard(c, d.listened); await boxRestore(c); return true; }
    const known = new Set(c.msgs.map(m => m.id)), fresh = got.filter(m => !known.has(m.id));
    if (fresh.length) { const pend = c.msgs.filter(m => m.pending); c.msgs = c.msgs.filter(m => !m.pending).concat(fresh, pend); if (c.cursor != null) orderedMsgs(c.msgs); }
    return applyReceipts(c,d.receipts) | applyHeard(c, d.listened) | applyHearts(c, d.hearts);
  }
  // Реакции ❤️ с сервера: hm — поставил я, hp — собеседник. Возвращает true, если что-то поменялось.
  const realId = m => m && m.id && !m.pending && m.id !== 'last' && !String(m.id).includes(':');
  function applyHearts(c, list) {
    const mp = new Map((list || []).map(x => [x.id, x])); let ch = false;
    c.msgs.forEach(m => { if (!realId(m)) return; const x = mp.get(m.id), hm = !!(x && x.me), hp = !!(x && x.peer);
      if (!!m.hm !== hm || !!m.hp !== hp) { m.hm = hm; m.hp = hp; ch = true; } });
    return ch;
  }
  // «Прослушано» на моих голосовых: собеседник включил их. Возвращает true, если что-то поменялось.
  function applyHeard(c, ids) {
    const set = new Set(ids || []); let ch = false;
    c.msgs.forEach(m => { if (m.me && m.type === 'voice' && realId(m) && set.has(m.id) && !m.heard) { m.heard = true; ch = true; } });
    return ch;
  }
  const markRead = async c => {
    if (active !== c || current !== 'chat' || document.hidden || c.reading) return;
    if (c.cursor == null) { if (c.msgs.some(m => !m.me)) srvApi('POST', `/app/chats/${c.sid}/read`, {}).catch(() => {}); return; }
    c.reading = true;
    try { while (active === c && current === 'chat' && !document.hidden && c.pendingReads?.size) {
      const ids = [...c.pendingReads].slice(0,300); await srvApi('POST', `/app/chats/${c.sid}/read`, {ids}); ids.forEach(id => c.pendingReads.delete(id));
    } } catch {} finally { c.reading = false; }
  };
  async function pollActive() {
    const c = active; if (!c || !c.sid || current !== 'chat') return;
    const n0 = c.msgs.length, r0 = +c.peerReadAt || 0;
    let hearts = false;
    try { hearts = await fetchMsgs(c, true); } catch { return; }
    boxFlush(c);
    if (active !== c) return;
    markRead(c);
    if (c.msgs.length !== n0) { renderChat(true); renderList(); }
    else if (hearts || (+c.peerReadAt || 0) !== r0 || c.dlChanged) {
      const box = $('messages'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
      c.dlChanged = false; renderChat(false); if (near) box.scrollTop = box.scrollHeight;   // «печатает…» видно, если читали последние сообщения
    }
  }
  // Открыть переписку с врачом/медцентром: найти или создать на сервере, загрузить историю.
  async function openServerChat(d) {
    const key = 'u:' + d.uid;
    let c = chatOf(key);
    if (!c) { c = { doc: key, sid: null, srv: true, online: false, unread: 0, msgs: [], loaded: false }; chats.push(c); }
    showChat(c);
    try {
      if (!c.sid) { c.ready = c.ready || srvApi('POST', '/app/chats', { to: d.uid }).then(x => { c.sid = x.id; }).finally(() => { c.ready = null; }); await c.ready; }
      await fetchMsgs(c, false);
    } catch (e) { if (active === c) toast(errText(e)); return; }
    if (active === c) { markRead(c); renderChat(); }
    renderList();
  }
  async function openSidChat(sid) {
    await loadChats();
    const c = chats.find(x => x.sid === sid); if (!c) { if (window.show) show('chats'); return; }
    showChat(c);
    try { await fetchMsgs(c, false); } catch { return; }
    if (active === c) { markRead(c); renderChat(); }
  }
  // Отправка в серверный чат: сообщение сразу показывается («Отправка…»), затем заменяется ответом сервера.
  // Сквозное шифрование: содержимое шифруется на телефоне; у собеседника ещё нет ключа — сообщение ждёт на этом телефоне
  // («Ожидает собеседника») и уходит само, как только ключ появится (boxFlush). fromBox — повторная отправка из ожидающих.
  const KIND = { photo: 'image', video: 'video', voice: 'audio' };
  const kindOf = (type, f) => KIND[type] || (/^image\//.test(f.type) ? 'image' : /^video\//.test(f.type) ? 'video' : /^audio\//.test(f.type) ? 'audio' : 'document');
  const localMeta = l => { const o = {}; ['type', 'text', 'dur', 'bars', 'name', 'size', 'lat', 'lng', 'label', 'live', 'reply'].forEach(k => { if (l[k] !== undefined) o[k] = l[k]; }); return o; };
  async function srvSend(c, local, payload, upload, fromBox) {
    if (!fromBox) { local.pending = true; local.id = 'p' + Math.random().toString(36).slice(2); local.t = new Date(); c.msgs.push(local); if (active === c) renderChat(); }
    try {
      if (c.ready) await c.ready;
      if (!c.sid) throw Object.assign(new Error('no_chat'), { code: 'recipient_not_found' });
      const st = await E2.init();
      // Без шифрования ничего не уходит: ни текст, ни файл. Текст возвращается в строку ввода, человек видит причину.
      if (st !== 'ready') throw Object.assign(new Error('e2ee'), { code: st === 'restore' ? 'e2ee_restore' : st === 'unsupported' ? 'e2ee_unsupported' : 'e2ee_error' });
      const peer = peerOf(c), pk = await E2.peerReady(peer, !!fromBox);
      if (pk.changed) { c.keyChanged = true; throw Object.assign(new Error('e2ee'), { code: 'peer_key_changed' }); }
      if (pk.wait) {
        if (!fromBox) { await E2.outbox.add({ id: local.id, sid: c.sid, payload, upload: upload ? { file: upload.file, name: upload.name } : null, local: localMeta(local), at: Date.now() }); local.waiting = true; }
        if (active === c && current === 'chat') renderChat(); renderList(); return;
      }
      const plain = { body: payload.body || '', reply: payload.reply || null, location: payload.location || null };
      const body = { type: payload.type };
      if (payload.duration != null) body.duration = payload.duration;
      if (upload) { const ef = await E2.encFile(upload.file); const up = await uploadMedia(c, ef.blob, '', kindOf(payload.type, upload.file)); body.mediaId = up.id; plain.media = { ...ef.info, name: upload.name || 'file' }; }
      body.enc = await E2.encrypt(c.sid, plain, peer);
      if (!body.enc) throw Object.assign(new Error('e2ee'), { code: 'e2ee_error' });
      const m = await srvApi('POST', `/app/chats/${c.sid}/messages`, body);
      E2.keep(m.id, c.sid, plain).catch(() => {});   // своё сообщение с сервера на этом устройстве уже не расшифровать
      Object.assign(m, { body: plain.body, reply: plain.reply, location: plain.location, encMedia: plain.media || null, plain });
      if (m.media && upload) E2.fileSet(m.media.id, local.src && local.src.startsWith('blob:') ? local.src : URL.createObjectURL(upload.file));
      if (fromBox) E2.outbox.remove(local.id).catch(() => {});
      const i = c.msgs.indexOf(local), real = srvMsg(m);
      if (local.src && local.src.startsWith('blob:')) real.localSrc = local.src;
      if (i >= 0) c.msgs.splice(i, 1, ...c.msgs.some(x => x.id === real.id) ? [] : [real]);
    } catch (e) {
      if (fromBox) { local.waiting = true; return; }
      const i = c.msgs.indexOf(local); if (i >= 0) c.msgs.splice(i, 1);
      toast(errText(e));
      if (e.code === 'e2ee_restore') setTimeout(e2Restore, 400);
      if (e.code === 'peer_key_changed') setTimeout(() => { if (active === c && current === 'chat') e2Info(c); }, 400);
      if (local.type === 'text' && !input.value) { input.value = local.text; syncSend(); }
    }
    if (active === c && current === 'chat') renderChat(); renderList();
  }
  async function uploadMedia(c, file, name, encKind) {
    const r = await fetch(`/api/app/chats/${c.sid}/media?` + (encKind ? 'enc=1&kind=' + encKind : 'name=' + encodeURIComponent(name || file.name || 'file')), {
      method: 'POST', credentials: 'same-origin', headers: { 'x-hk-csrf': '1', 'content-type': 'application/octet-stream' }, body: file });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'upload'), { status: r.status, code: d.error });
    return d;
  }
  // Файл (File/Blob) в серверный чат: фото, видео или документ.
  function srvSendFile(c, file, as, name) {
    const nm = name || file.name || 'file';
    const local = as === 'doc' ? { me: true, type: 'doc', name: nm, size: file.size } : { me: true, type: as, src: URL.createObjectURL(file) };
    srvSend(c, local, { type: as }, { file, name: nm });
  }
  // Ожидающие отправки: после перезапуска показываются снова и уходят, как только у собеседника появится ключ.
  async function boxRestore(c) {
    let items; try { items = await E2.outbox.list(c.sid); } catch { return; }
    items.forEach(it => {
      if (c.msgs.some(m => m.id === it.id)) return;
      const l = { ...it.local, id: it.id, me: true, pending: true, waiting: true, t: new Date(it.at) };
      if (it.upload && it.upload.file && ['photo', 'video', 'voice'].includes(l.type)) l.src = URL.createObjectURL(it.upload.file);
      c.msgs.push(l);
    });
    if (items.length) boxFlush(c);
  }
  async function boxFlush(c) {
    if (!c || !c.sid || c.boxBusy || Date.now() - (c.boxAt || 0) < 15e3) return;
    c.boxBusy = true; c.boxAt = Date.now();
    try {
      const items = await E2.outbox.list(c.sid); if (!items.length) return;
      if (E2.state() !== 'ready') return;
      const pr = await E2.peerReady(peerOf(c), true); if (pr.wait || pr.changed) return;
      for (const it of items) {
        let l = c.msgs.find(m => m.id === it.id);
        if (!l) { l = { ...it.local, id: it.id, me: true, pending: true, waiting: true, t: new Date(it.at) }; c.msgs.push(l); }
        l.waiting = false;
        await srvSend(c, l, it.payload, it.upload, true);
      }
    } catch {} finally { c.boxBusy = false; if (active === c && current === 'chat') renderChat(false); renderList(); }
  }
  async function boxAll() {
    let items; try { items = await E2.outbox.list(); } catch { return; }
    new Set(items.map(x => x.sid)).forEach(sid => { const c = chats.find(x => x.sid === sid); if (c && !c.loaded) boxFlush(c); });
  }
  // Сообщения до включения шифрования: телефон участника шифрует их сам (по одному, в фоне), сервер стирает открытые копии.
  const sealing = new Set();
  async function sealOld(c, raw) {
    if (E2.state() !== 'ready') return;
    const todo = raw.filter(m => !m.enc && m.type !== 'call' && !sealing.has(m.id)); if (!todo.length) return;
    const peer = peerOf(c); let pk; try { pk = await E2.peerKey(peer); } catch { return; }
    if (!pk.key || pk.changed) return;
    todo.forEach(m => sealing.add(m.id));
    for (const m of todo) {
      try {
        const plain = { body: m.body || '', reply: m.reply || null, location: m.location || null }, body = {};
        let blob = null;
        if (m.media) {
          const r = await fetch('/api/app/chats/media/' + m.media.id, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
          if (!r.ok) continue;
          blob = await r.blob();
          const ef = await E2.encFile(blob), up = await uploadMedia(c, ef.blob, '', m.media.kind);
          body.mediaId = up.id; plain.media = { ...ef.info, name: m.media.name || 'file' };
        }
        body.enc = await E2.encrypt(c.sid, plain, peer); if (!body.enc) break;
        await srvApi('POST', `/app/chats/${c.sid}/messages/${m.id}/seal`, body);
        await E2.keep(m.id, c.sid, plain).catch(() => {});
        // в открытом чате файл теперь по новому адресу (старый стёрт) — показываем уже расшифрованную копию
        if (body.mediaId) { const u = URL.createObjectURL(blob); E2.fileSet(body.mediaId, u);
          c.msgs.forEach(x => { if (x.id === m.id) { x.mid = body.mediaId; x.em = plain.media; x.enc = true; x.plain = plain; if (x.type === 'doc') x.url = u; else x.src = u; } }); }
        else c.msgs.forEach(x => { if (x.id === m.id) { x.enc = true; x.plain = plain; } });
      } catch (e) { if (e.status !== 409) break; }
    }
  }
  /* ---------- Шифрование: окна ---------- */
  const afterKey = () => { chats.forEach(c => { if (c.srv) c.loaded = false; }); loadChats(); if (active && active.srv && current === 'chat') fetchMsgs(active, false).then(() => renderChat(false)).catch(() => {}); };
  // Прежнее устройство могло ещё не отправить копию последних сообщений: закрытые проверяем ещё два раза.
  const afterCode = () => { afterKey(); [6e3, 25e3].forEach(ms => setTimeout(() => { if (E2.state() === 'ready' && active && active.srv && current === 'chat' && active.msgs.some(m => m.locked)) afterKey(); }, ms)); };
  let trustAsk = null, linkReq = null, linkAsk = null, linkSeen = new Map(), conf = null;
  async function e2Info(c) {
    const st = await E2.init();
    if (st === 'restore') return e2Restore();
    if (st !== 'ready') return toast(st === 'unsupported' ? 'Этот браузер не поддерживает шифрование' : st === 'off' ? 'Войдите в аккаунт' : 'Не удалось загрузить ключ. Проверьте интернет');
    const k = E2.server() || {}, peer = c && peerOf(c);
    let code = ''; trustAsk = null;
    if (peer) {
      const pk = await E2.peerKey(peer, true).catch(() => null), sc = pk && pk.key ? await E2.safetyCode(peer, pk.key).catch(() => null) : null;
      if (sc && pk.changed) {
        trustAsk = { c, peer, key: pk.key };
        return window.openSheet('Новый ключ собеседника', `<p class="e2-note">Ключ шифрования собеседника сменился. Так бывает, если он сменил телефон или создал новый ключ, но так же выглядит и подмена. Сообщения не отправляются, пока вы не подтвердите новый ключ.</p>
          <h4 class="st-h">Код безопасности</h4><div class="e2-code">${sc.map(x => `<span>${x}</span>`).join('')}</div>
          <p class="e2-note">Сверьте код с собеседником при встрече или по обычному телефону, не в этом чате. Если код другой, не подтверждайте.</p>
          <button class="st-btn st-blue" type="button" data-e2ee-act="trust">Подтвердить новый ключ</button>`, 'e2ee');
      }
      code = (pk && pk.rotatedAt ? '<p class="e2-note">Собеседник обновил ключ. Новый ключ подписан прежним, поэтому подтверждать его не нужно.</p>' : '') + (sc ? `<h4 class="st-h">Код безопасности</h4><div class="e2-code">${sc.map(x => `<span>${x}</span>`).join('')}</div>
        <p class="e2-note">Сравните с кодом на телефоне собеседника (в его чате с вами). Если совпадает, переписку никто не подменяет.</p>`
        : '<p class="e2-note">Собеседник ещё не открыл обновлённое приложение. Сообщения подождут его ключ и уйдут сами.</p>');
    }
    window.openSheet('Шифрование', `<div class="e2-hero">${icon('lock')}<b>Сквозное шифрование</b><small>Сообщения, фото, видео, голосовые и документы шифруются на телефоне. Сервер HealKap хранит их только в зашифрованном виде и прочитать не может.</small></div>${code}
      <h4 class="st-h">Код восстановления переписки</h4><p class="e2-note">${k.hasBackup ? 'Открывает прежнюю переписку на новом телефоне. Для входа в аккаунт не подходит' : 'Не создан. Без него на новом телефоне (если старого уже нет) прежняя переписка не откроется.'}</p>
      <button class="st-btn st-blue" type="button" data-e2ee-act="backup">${k.hasBackup ? 'Создать новый код' : 'Создать код восстановления'}</button>
      <h4 class="st-h">Устройства с перепиской</h4>${k.due ? '<button class="st-btn st-red" type="button" data-e2ee-act="due">Сменить ключ переписки</button>' : ''}<div class="e2-devs" id="e2Devs"><p class="e2-note">Загрузка…</p></div>
      <h4 class="st-h">Не видны прежние сообщения</h4><div id="e2Link"><button class="st-btn" type="button" data-e2ee-act="again">Вернуть переписку</button></div>
      <p class="e2-note">У каждого устройства свои ключи, ключ каждого сообщения одноразовый (прямая секретность): даже если ключи украдут, прежние сообщения с сервера не прочитать.</p>`, 'e2ee');
    if (linkReq) linkDraw();
    e2Devs();
  }
  // Важное действие с ключом: сервер ждёт подтверждения личности ключом Passkey, паролем или кодом из письма (POST /app/me/confirm). act выполняется после него.
  const WAY = { passkey: 'Подтвердить ключом Passkey', password: 'Подтвердить паролем', mail: 'Подтвердить кодом из письма' };
  async function e2Confirm(title, notes, label, act, red) {
    let w; try { const r = await fetch('/api/app/me/confirm', { credentials: 'same-origin' }); if (!r.ok) throw 0; w = (await r.json()).ways; } catch { return toast('Нет связи с сервером'); }
    const list = ['passkey', 'password', 'mail'].filter(k => w[k] && (k !== 'passkey' || (window.PublicKeyCredential && navigator.credentials)));
    conf = { act, label, red, list, way: list[0] || 'login', twofa: w.twofa, mail: w.mail };
    window.openSheet(title, `${notes.map(t => `<p class="e2-note">${t}</p>`).join('')}<form class="st-form" id="e2Conf" autocomplete="off"></form>`, 'e2ee');
    confDraw();
  }
  function confDraw() {
    const f = $('e2Conf'), c = conf; if (!f || !c) return;
    const ask = c.way === 'mail' && !c.ticket;   // письмо ещё не запрошено
    f.innerHTML = `${c.way === 'password' ? '<input type="password" id="e2Pw" placeholder="Пароль от аккаунта" autocomplete="current-password">' : ''}${c.way === 'mail' && c.ticket ? '<p class="e2-note">Код отправлен на почту аккаунта.</p><input id="e2Mail" inputmode="numeric" placeholder="Код из письма" autocomplete="one-time-code" maxlength="12">' : ''}${c.twofa && c.way !== 'passkey' && !ask ? '<input id="e2Otp" inputmode="numeric" placeholder="Код из приложения аутентификатора" autocomplete="one-time-code" maxlength="20">' : ''}
      <p class="st-err" id="e2ConfErr"></p><button class="st-btn ${c.red && !ask ? 'st-red' : 'st-blue'}" type="submit">${ask ? 'Получить код на почту' : c.label}</button>
      ${c.list.filter(k => k !== c.way).map(k => `<button class="st-btn" type="button" data-e2ee-act="way" data-way="${k}">${WAY[k]}</button>`).join('')}
      ${c.way === 'password' && !c.mail ? '<p class="e2-note">Если забыли пароль, выйдите из аккаунта и восстановите его по почте.</p>' : ''}`;
  }
  const confSend = async (url, body) => { const r = await window.hkJson('POST', '/app/me/confirm' + url, body), j = await r.json().catch(() => ({})); if (!r.ok) throw { code: j.error || (r.status === 429 ? 'rate_limited' : '') }; return j; };
  const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
  async function confKey() {
    const { options: o, challengeId } = await confSend('/options', {});
    let c; try { c = await navigator.credentials.get({ publicKey: { ...o, challenge: unb64u(o.challenge), allowCredentials: (o.allowCredentials || []).map(k => ({ ...k, id: unb64u(k.id) })) } }); } catch { throw { code: 'passkey_failed' }; }
    const response = {}; for (const n of ['clientDataJSON', 'authenticatorData', 'signature', 'userHandle']) if (c.response[n]) response[n] = b64u(c.response[n]);
    return { challengeId, response: { id: c.id, rawId: b64u(c.rawId), type: c.type, clientExtensionResults: {}, response } };
  }
  const CONF_ERR = { bad_password: 'Неверный пароль', bad_code: 'Код не подходит. Проверьте его', bad_2fa_code: 'Код не подходит. Проверьте его', code_required: 'Введите код', relogin_required: 'Выйдите из аккаунта, войдите снова и повторите.', rate_limited: 'Слишком часто. Попробуйте позже',
    code_limit: 'Слишком часто. Попробуйте позже', code_wait: 'Слишком часто. Попробуйте через минуту', login_locked: 'Слишком много попыток. Попробуйте через 15 минут.', ticket_expired: 'Этот код больше не действует. Получите новый', passkey_failed: 'Не удалось подтвердить ключом Passkey', key_changed: 'Ключ переписки сменился. Попробуйте ещё раз' };
  const OLD_CODE = 'Прежний код восстановления перестанет действовать, понадобится новый.';
  const oldCode = () => (E2.server() || {}).hasBackup ? [OLD_CODE] : [];
  // Сеанс другого устройства завершили («Связанные устройства»), а ключ переписки на нём остался.
  const keyDue = () => e2Confirm('Сменить ключ переписки', ['Сеанс завершён, но на том устройстве остался ключ переписки. Смените его. Остальные ваши устройства продолжат работать.', ...oldCode()], 'Сменить ключ переписки',
    async () => { await E2.revokeDevice(); return 'Ключ переписки сменён'; });
  window.hkKeyDue = async () => { if (await E2.init(true) === 'ready' && (E2.server() || {}).due) keyDue(); };
  async function e2Devs() {
    const el = $('e2Devs'); if (!el) return;
    let list; try { list = await E2.myDevices(); } catch { el.innerHTML = '<p class="e2-note">Не удалось загрузить список</p>'; return; }
    const when = d => { const t = new Date(d.last_seen_at || d.created_at); return isNaN(t) ? '' : t.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }); };
    el.innerHTML = (E2.deviceFull() ? '<p class="e2-note">Подключено слишком много устройств, новые сообщения здесь не откроются. Отключите лишнее в этом списке</p>' : '') + (list.length ? list.map(d => `<div class="e2-dev">${icon('devices')}<span><b>${esc(d.name || 'Устройство')}</b><small>${d.current ? 'Это устройство' : 'Был в сети ' + when(d)}</small></span>${d.current ? '' : `<button type="button" data-e2ee-act="revoke" data-dev="${esc(d.id)}">Отключить</button>`}</div>`).join('')
      : '<p class="e2-note">Нет устройств</p>');
  }
  // again: переписка уже открыта, но часть прежних сообщений сюда не попала.
  function e2Restore(again) {
    const k = E2.server() || {};
    window.openSheet('Шифрование', `<div class="e2-hero">${icon('lock')}<b>${again ? 'Вернуть переписку' : 'Откройте переписку на этом устройстве'}</b><small>${again ? 'Загрузите прежние сообщения с другого устройства или по коду восстановления.' : 'Переписка зашифрована ключом, который хранится только на ваших устройствах.'}</small></div>
      ${k.hasBackup ? `<h4 class="st-h">Код восстановления переписки</h4><p class="e2-note">Открывает прежнюю переписку на новом телефоне. Для входа в аккаунт не подходит</p><form class="st-form" id="e2Form" autocomplete="off"><input id="e2Code" placeholder="XXXX XXXX XXXX XXXX XXXX XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false"><p class="st-err" id="e2Err"></p><button class="st-btn st-blue" type="submit">Открыть переписку</button></form>` : ''}
      <h4 class="st-h">С другого устройства</h4><p class="e2-note">Откройте HealKap на телефоне, где переписка уже открыта, и подтвердите вход.</p>
      <div id="e2Link"><button class="st-btn${k.hasBackup ? '' : ' st-blue'}" type="button" data-e2ee-act="link">Запросить с другого устройства</button></div>
      ${again ? '' : `<div id="e2New"><h4 class="st-h">Нет доступа к прежним устройствам</h4>${k.ownerResets ? '<p class="e2-note">Новый ключ создаёт владелец медцентра в кабинете. Если он потерял ключ входа, напишите в HealKap: мы сбросим вход, и он подключится заново.</p>' : `<p class="e2-note">Создайте новый ключ: прежние сообщения на этом устройстве не откроются, новые будут работать. Собеседники увидят, что ключ сменился.</p>
      <button class="st-btn st-red" type="button" data-e2ee-act="reset">Создать новый ключ</button>`}</div>`}`, 'e2ee');
    if (linkReq) linkDraw();
  }
  // Перенос переписки с прежнего устройства: одно и то же окно до ответа, во время загрузки и при обрыве связи.
  function linkDraw() {
    const el = $('e2Link'), j = linkReq; if (!el || !j) return;
    const { n, all, off } = j.now, nk = $('e2New'); if (nk) nk.hidden = all !== null;   // пока переписка загружается, новый ключ её бы оборвал
    el.innerHTML = all === null ? `<p class="e2-note">На другом устройстве появится вопрос. Проверьте, что там такой же код:</p><div class="e2-recovery">${j.code}</div>
        <p class="e2-note">${j.late ? 'Прежнее устройство пока не отвечает. Откройте на нём HealKap и проверьте интернет.' : 'Ждём подтверждения…'}</p>`
      : `<p class="e2-note">Загружаем переписку</p><div class="e2-recovery">${n} / ${all}</div><p class="e2-note">${off ? 'Нет связи. Загрузка продолжится сама, когда связь появится.' : 'Это окно можно закрыть, загрузка продолжится.'}</p>`;
  }
  function linkFollow(j) {
    if (linkReq === j) return;
    linkReq = j; let seen = false; linkDraw();
    j.on = () => { linkDraw(); if (!seen && j.now.all !== null && E2.state() === 'ready') { seen = true; afterKey(); } };   // открытый чат: «ещё загружается» вместо «нет ключа»
    setTimeout(() => { if (linkReq === j && j.now.all === null) { j.late = true; linkDraw(); } }, 30e3);
    j.done.then(() => { if (linkReq === j) linkReq = null; if ($('e2Link')) $('shClose').click(); toast('Переписка открыта'); afterKey(); })
      .catch(er => {
        if (linkReq !== j) return; linkReq = null;
        const el = $('e2Link'), t = er.code === 'declined' ? 'Запрос отклонён на другом устройстве' : er.code === 'timeout' ? 'Время ожидания истекло' : 'Перенос прервался. Откройте HealKap на прежнем устройстве и запросите переписку ещё раз.';
        if (el) el.innerHTML = `<p class="st-err">${t}</p><button class="st-btn" type="button" data-e2ee-act="link">Запросить ещё раз</button>`;
        else if (j.now.all !== null) toast(t);
        if (j.now.all !== null) afterKey();
      });
  }
  // Перенос прервали (закрыли приложение, пропала связь): продолжить после запуска.
  let linkBack = null;
  const linkResume = () => { const a = E2.me(); if (!a || linkBack === a) return; linkBack = a; E2.resumeLink().then(j => { if (j) linkFollow(j); }).catch(() => {}); };
  // Сохранить на устройстве ещё не открытые сообщения: другое устройство их уже не расшифрует. На кнопке видно, сколько готово.
  async function e2Gather(b) {
    const label = b.textContent;
    try { return await E2.gather((n, all) => { b.textContent = n + ' / ' + all; }); } finally { b.textContent = label; }
  }
  async function linkCheck() {
    if (E2.state() !== 'ready' || linkAsk) return;
    let list; try { list = await E2.pendingLinks(); } catch { return; }
    const l = list.find(x => !(linkSeen.get(x.id) > Date.now())); if (!l) return;
    if ($('sheet') && $('sheet').classList.contains('open')) return;   // спросим при следующей проверке
    linkSeen.set(l.id, Infinity); linkAsk = l;
    window.openSheet('Новое устройство', `<div class="e2-hero">${icon('devices')}<b>${esc(l.device || 'Устройство')}</b><small>просит открыть вашу переписку</small></div>
      <p class="e2-note">На новом устройстве должен быть этот код:</p><div class="e2-recovery">${l.code}</div>
      <p class="e2-note">Если вы сейчас не входили на другом устройстве или код другой, нажмите «Отклонить».</p>
      <button class="st-btn st-blue" type="button" data-e2ee-act="approve">Открыть переписку</button><div id="e2Part"></div>
      <button class="st-btn" type="button" data-e2ee-act="decline">Отклонить</button>`, 'e2link');
  }
  document.addEventListener('click', async e => {
    const olderHK = e.target.closest('[data-hk-older]');
    if (olderHK && current === 'chat' && isHK(active)) { olderHK.disabled = true; try { await loadHK(true); } finally { olderHK.disabled = false; } return; }
    if (e.target.closest('[data-e2ee-info]')) { e.preventDefault(); return e2Info(current === 'chat' && active && active.srv ? active : null); }
    const a = e.target.closest('[data-e2ee-act]'); if (!a) return;
    const k = a.dataset.e2eeAct;
    try {
      if (k === 'backup') {
        a.disabled = true; const g = await e2Gather(a).catch(() => null), code = await E2.makeBackup();   // в копию должно попасть и то, что ещё не открывали
        window.openSheet('Код восстановления переписки', `<div class="e2-hero">${icon('lock')}<b>Сохраните этот код</b><small>Он показывается один раз. HealKap его не хранит и восстановить не сможет.</small></div>
          <div class="e2-recovery" id="e2Rec">${code}</div><p class="e2-note">Запишите код или сохраните в менеджере паролей. С ним переписка откроется на новом телефоне. Прежний код больше не действует.</p>${!g || g.failed + g.pending ? '<p class="e2-note">Часть новых сообщений ещё не загрузилась. Откройте их на этом устройстве, и они добавятся в копию.</p>' : ''}
          <button class="st-btn st-blue" type="button" data-e2ee-act="copy">Скопировать</button>`, 'e2ee');
      }
      if (k === 'revoke') {
        const dev = a.dataset.dev, off = async () => { await E2.revokeDevice(dev); return 'Устройство отключено'; };
        if ((E2.server() || {}).confirm) return e2Confirm('Отключить устройство', ['Вход на этом устройстве закроется, ключ переписки сменится. Остальные ваши устройства продолжат работать.', ...oldCode()], 'Отключить', off, true);
        if (a.dataset.arm !== '1') { a.dataset.arm = '1'; a.textContent = 'Точно?'; return; }
        a.disabled = true; toast(await off()); e2Devs();
      }
      if (k === 'copy') { await navigator.clipboard.writeText($('e2Rec').textContent); toast('Код скопирован'); }
      if (k === 'link') {
        a.disabled = true; linkFollow(await E2.requestLink());
      }
      if (k === 'due') keyDue();
      if (k === 'way' && conf) { conf.way = a.dataset.way; confDraw(); }
      if (k === 'again') e2Restore(true);
      if (k === 'reset') {
        e2Confirm('Создать новый ключ', ['Создайте новый ключ: прежние сообщения на этом устройстве не откроются, новые будут работать. Собеседники увидят, что ключ сменился.'], 'Создать новый ключ',
          async () => { await E2.resetKey(); return 'Новый ключ создан'; }, true);
      }
      if (k === 'approve' && linkAsk) {
        a.disabled = true;
        const l = linkAsk, g = a.dataset.force ? null : await e2Gather(a);
        if (linkAsk !== l) return;   // окно закрыли, пока переписка готовилась
        if (g && g.failed + g.pending) {   // решает человек
          $('e2Part').innerHTML = `<p class="e2-note">Часть сообщений ещё не готова. На новом устройстве они не откроются.</p>${g.pending ? '<p class="e2-note">Есть сообщения, которые ждут, когда вы подтвердите новый ключ собеседника.</p>' : ''}<button class="st-btn" type="button" data-e2ee-act="approve" data-force="1">Открыть без них</button>`;
          a.disabled = false; a.textContent = 'Повторить'; return;
        }
        await E2.approveLink(l); linkAsk = null; $('shClose').click(); toast('Переписка открыта на новом устройстве'); }
      if (k === 'trust' && trustAsk) {
        a.disabled = true; const t = trustAsk; await E2.trustPeer(t.peer, t.key); trustAsk = null; t.c.keyChanged = false; t.c.boxAt = 0;
        $('shClose').click(); toast('Новый ключ подтверждён'); afterKey();
      }
      if (k === 'decline' && linkAsk) { E2.declineLink(linkAsk); linkAsk = null; $('shClose').click(); }
    } catch (er) {
      if (er.code === 'owner_resets') return E2.init(true).then(e2Restore);   // владелец подключил Passkey, пока это окно было открыто
      a.disabled = false; toast(er.code === 'key_changed' ? 'Ключ переписки сменился. Попробуйте ещё раз' : 'Не получилось. Проверьте интернет'); }
  });
  document.addEventListener('submit', async e => {
    if (e.target.id === 'e2Conf') {
      e.preventDefault();
      const b = e.target.querySelector('button[type=submit]'), er = $('e2ConfErr'), c = conf, act = c.act, val = id => ($(id) ? $(id).value.trim() : '');
      if (c.way === 'password' && !$('e2Pw').value) { er.textContent = 'Введите пароль'; $('e2Pw').focus(); return; }
      if (($('e2Mail') && !val('e2Mail')) || ($('e2Otp') && !val('e2Otp'))) { er.textContent = 'Введите код'; return; }
      b.disabled = true; er.textContent = '';
      try {
        if (c.way === 'mail' && !c.ticket) { c.ticket = (await confSend('/code', {})).ticket; if (conf === c) confDraw(); return; }
        await confSend('', c.way === 'passkey' ? await confKey() : { ...(c.way === 'password' ? { password: $('e2Pw').value } : c.way === 'mail' ? { ticket: c.ticket, code: val('e2Mail') } : {}), ...(val('e2Otp') ? { totp: val('e2Otp') } : {}) });
        const said = await act(); if ($('e2Conf')) $('shClose').click();   // могло открыться окно нового кода восстановления
        toast(said); afterKey();
      } catch (x) {
        if (x.code === 'owner_resets') return E2.init(true).then(() => e2Restore());
        if (x.code === 'ticket_expired' && conf === c) { c.ticket = null; confDraw(); }
        if ($('e2ConfErr')) $('e2ConfErr').textContent = CONF_ERR[x.code] || 'Не получилось. Проверьте интернет'; b.disabled = false;
      }
      return;
    }
    if (e.target.id !== 'e2Form') return;
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]'), err = $('e2Err'); btn.disabled = true; err.textContent = '';
    try { await E2.restoreWithCode($('e2Code').value); $('shClose').click(); toast('Переписка открыта'); afterCode(); }
    catch (er) { err.textContent = er.code === 'bad_code' ? 'Код не подходит. Проверьте его' : er.code === 'key_changed' ? 'Этот код от прежнего ключа' : 'Не получилось. Проверьте интернет'; btn.disabled = false; }
  });
  // Закрыли окно «Новое устройство», не ответив: спросим снова через минуту, не раньше, чтобы не мешать тому, ради чего его закрыли.
  window.addEventListener('screen', () => { if (linkAsk) { linkSeen.set(linkAsk.id, Date.now() + 60e3); linkAsk = null; } });
  $('shClose') && $('shClose').addEventListener('click', () => { if (linkAsk) { linkSeen.set(linkAsk.id, Date.now() + 60e3); linkAsk = null; } }, true);
  // Общий вход медцентра: ключ сменился, прежний код восстановления к нему не подходит.
  E2.on(() => {
    if (E2.takeLostBackup()) window.openSheet('Нужен новый код восстановления переписки', `<p class="e2-note">Ключ переписки сменился. Прежний код восстановления к нему не подходит.</p>
      <button class="st-btn st-blue" type="button" data-e2ee-act="backup">Создать новый код</button>`, 'e2ee');
  });
  E2.on(() => { if (active && active.srv && current === 'chat') renderChat(false); });
  const isSrv = () => !!(active && active.srv);
  // Чат с человеком по его id (например, с продавцом или покупателем из маркетплейса).
  // nick — пациент, найденный по нику: до принятия запроса видны только ник и фото.
  // Запрос на переписку приняли или отклонили в «Уведомлениях»; gone: отклонённый, его убираем из списка сразу.
  window.hkChatsReload = async gone => {
    while (chatsBusy) await new Promise(ok => setTimeout(ok, 100));   // начатая загрузка ещё со старым запросом: ждём её
    const i = gone ? chats.findIndex(c => c.sid === gone) : -1; if (i >= 0) { chats.splice(i, 1); renderList(); }
    loadChats();
  };
  window.hkChatWithUser = (uid, name, avatar, nick) => {
    if (!DOCS.find(d => d.uid === uid) && !PEERS[uid]) { const nm = H(nick ? '@' + nick : name || 'Пользователь'); PEERS[uid] = { id: hashId(uid), uid, verified: false, celebrity: false, short: nick ? nm : nm.split(/\s+/).slice(0, 2).join(' ') || nm, full: nm, photo: avatar || undefined, patient: !!nick, nick: nick ? H(nick) : '' }; }
    return openServerChat({ uid });
  };


  /* Видео как рилсы (лента и сообщения): само играет без звука, когда видно на экране, по кругу; ушло с экрана — пауза.
     Внизу справа кнопка звука; касание по видео тоже включает и выключает звук. Звук включён — у остальных видео он выключается. */
  const SND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11"/></svg>';
  const SND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
  const PLAY_I = '<svg viewBox="0 0 24 24"><path d="M8.6 5.6v12.8L18.8 12z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></svg>';
  const FS_I = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  // Кнопки поверх видео: «воспроизвести» по центру (видно, пока видео стоит), «на весь экран» внизу слева, звук внизу справа.
  const REEL_BTNS = `<button class="reel-play" aria-label="Воспроизвести">${PLAY_I}</button><button class="reel-fs" aria-label="На весь экран">${FS_I}</button><button class="reel-snd" aria-label="Включить звук"></button>`;
  // Выбор звука запоминаем, как в Instagram: включили однажды — следующие видео тоже со звуком, и после перезапуска.
  let reelSound = (() => { try { return localStorage.getItem('hk_reel_snd') === '1'; } catch (_) { return false; } })();
  const reelSetSound = on => { reelSound = on; try { localStorage.setItem('hk_reel_snd', on ? '1' : '0'); } catch (_) { } };
  const reelPaint = box => { const v = box.querySelector('video'), b = box.querySelector('.reel-snd'); if (!v || !b) return;
    const on = !v.muted; b.innerHTML = on ? SND_ON : SND_OFF; b.setAttribute('aria-label', on ? 'Выключить звук' : 'Включить звук'); box.classList.toggle('snd', on); };
  const reelPlay = v => { const pr = v.play(); if (pr && pr.catch) pr.catch(() => { if (!v.muted) { v.muted = true; reelPaint(v.closest('.reel')); v.play().catch(() => {}); } }); };
  const reelObs = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(x => {
    const v = x.target;
    if (x.isIntersecting && x.intersectionRatio >= 0.6 && reelOnScreen(v)) {
      if (reelSound) { document.querySelectorAll('.reel video').forEach(o => { if (o !== v && !o.muted) { o.muted = true; reelPaint(o.closest('.reel')); } }); v.muted = false; }
      else v.muted = true;
      reelPaint(v.closest('.reel')); reelPlay(v);
    } else if (!v.paused) v.pause();
  }), { threshold: [0, 0.6] }) : null;
  // Видео на неактивном экране (лента под открытым чатом и т. п.) не играет.
  const reelOnScreen = v => { const sc = v.closest('.screen'); return !sc || sc.classList.contains('active'); };
  const reelVisible = v => { const r = v.getBoundingClientRect(), h = r.bottom - r.top; if (h <= 0) return false;
    const vis = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0); return vis / h >= 0.6; };
  // Смена экрана: на ушедшем — пауза, на открывшемся — снова играет то, что видно.
  window.addEventListener('screen', () => setTimeout(() => document.querySelectorAll('.reel video').forEach(v => {
    if (reelOnScreen(v) && reelVisible(v)) { v.muted = !reelSound || v.muted; reelPaint(v.closest('.reel')); reelPlay(v); } else if (!v.paused) v.pause();
  }), 60));
  const reelSeen = new WeakSet();
  function reelScan(root) {
    (root || document).querySelectorAll('.reel video').forEach(v => {
      if (reelSeen.has(v)) return; reelSeen.add(v);
      v.muted = true; v.defaultMuted = true; v.setAttribute('muted', ''); v.loop = true; v.playsInline = true;
      const box = v.closest('.reel'), st = () => box.classList.toggle('playing', !v.paused);
      ['play', 'playing', 'pause', 'ended'].forEach(k => v.addEventListener(k, st)); st();
      reelPaint(box);
      if (reelObs) reelObs.observe(v); else reelPlay(v);
    });
  }
  window.hkReelScan = reelScan;
  // На весь экран: где можно — весь блок со своими кнопками; на iPhone — встроенный полноэкранный плеер.
  function reelFull(box, v) {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (fs) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    const req = box.requestFullscreen || box.webkitRequestFullscreen;
    if (req) { const pr = req.call(box); if (pr && pr.catch) pr.catch(() => native(v)); }
    else native(v);
    function native(v) { if (v.webkitEnterFullscreen) { v.muted = false; reelSetSound(true); reelPaint(box); reelPlay(v); try { v.webkitEnterFullscreen(); } catch (_) {} } }
  }
  document.addEventListener('click', e => {
    const box = e.target.closest('.reel'); if (!box || e.target.closest('.m-save')) return;
    if (Date.now() < (window.hkLpMute || 0)) { e.preventDefault(); e.stopPropagation(); return; }   // отпустили палец после долгого нажатия (меню сообщения)
    const v = box.querySelector('video'); if (!v) return;
    e.preventDefault(); e.stopPropagation();
    if (e.target.closest('.reel-fs')) { reelFull(box, v); return; }
    // Видео стоит (не запустилось само, например в режиме энергосбережения) — касание запускает его.
    if (v.paused) { v.muted = !reelSound; reelPaint(box); reelPlay(v); return; }
    const on = v.muted; // было без звука — включаем
    if (on) document.querySelectorAll('.reel video').forEach(o => { if (o !== v && !o.muted) { o.muted = true; reelPaint(o.closest('.reel')); } });
    v.muted = !on; reelSetSound(on); reelPaint(box);
    if (v.paused) reelPlay(v);
  }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) document.querySelectorAll('.reel video').forEach(v => v.pause()); });
  // Видео, которое сейчас играет на экране.
  const reelCur = () => [...document.querySelectorAll('.reel video')].find(v => !v.paused && reelOnScreen(v) && reelVisible(v));
  const reelSoundOn = v => { document.querySelectorAll('.reel video').forEach(o => { if (o !== v && !o.muted) { o.muted = true; reelPaint(o.closest('.reel')); } }); v.muted = false; reelPaint(v.closest('.reel')); reelPlay(v); };
  // Звук был включён раньше, но браузер не даёт звук до первого касания: включаем его при первом же касании экрана.
  const reelWake = e => {
    if (e.target.closest && e.target.closest('.reel')) return;   // касание по самому видео обрабатывает его кнопка
    if (!reelSound) return; const v = reelCur(); if (v && v.muted) reelSoundOn(v);
  };
  ['touchend', 'click'].forEach(k => document.addEventListener(k, reelWake, { capture: true, passive: true }));
  // Кнопки громкости: там, где браузер сообщает о них (Android, компьютер), «громче» включает звук, «без звука» — выключает.
  document.addEventListener('keydown', e => {
    const up = e.key === 'AudioVolumeUp' || e.key === 'VolumeUp' || e.keyCode === 175 || e.keyCode === 183;
    const mute = e.key === 'AudioVolumeMute' || e.key === 'VolumeMute' || e.keyCode === 173 || e.keyCode === 181;
    if (!up && !mute) return;
    const v = reelCur(); if (!v) return;
    if (up && v.muted) { reelSetSound(true); reelSoundOn(v); }
    else if (mute && !v.muted) { reelSetSound(false); v.muted = true; reelPaint(v.closest('.reel')); }
  });

  /* Посты HealKap «В ленту»: идут первыми в ленте, в том же оформлении, что и официальные посты. */
  // Лента за всё время: первые 20 постов сразу, дальше — порциями, когда человек долистал до конца.
  // Шапка поста врача или медцентра. Лента может прийти раньше справочника, тогда фото и галочка дорисуются после него (hkAuthorHeads).
  const postAuthors = {};
  function authorHead(a) {
    postAuthors[a.id] = a;
    const doc = DOCS.find(x => x.uid === a.id), name = esc(a.name || '');
    return `<span class="ava">${doc ? avaHTML(doc) : (i => (a.avatar ? phAva(esc(a.avatar), ' alt=""', i) : i))(`<span class="ini">${esc((a.name || '?').replace(/^Dr /, '').slice(0, 1))}</span>`)}</span><span class="who"><b${doc && doc.demo ? '' : ' data-no-i18n'}>${doc ? nameTag(doc, name) : name}${doc ? ' ' + badgeOf(doc) : ''}</b><small>${a.role === 'clinic' ? orgName(a.org) : 'Врач'}</small></span>`;
  }
  window.hkAuthorHeads = () => document.querySelectorAll('[data-post-by]').forEach(el => { const a = postAuthors[el.dataset.postBy]; if (a) el.innerHTML = authorHead(a); });
  function hkPostHTML(p) {
      if (p.tr) p = { ...p, body: p.tr[{ ru: 'ru', hy: 'hy' }[window.HK_LANG || 'ru'] || 'en'] };   // демо пост на языке меню
      const media = (p.media || []).filter(m => m.kind === 'image' || m.kind === 'video');
      const files = (p.media || []).filter(m => m.kind !== 'image' && m.kind !== 'video');
      const slide = m => m.kind === 'image' ? `<img src="/api/app/hk/media/${m.id}" alt="Фото" loading="lazy">`
        : `<span class="hk-vbox reel"><video src="/api/app/hk/media/${m.id}#t=0.1" muted playsinline webkit-playsinline preload="metadata" loop></video>${REEL_BTNS}</span>`;
      // Автор: HealKap либо врач или медцентр; нажатие открывает его страницу.
      const a = p.author, name = a ? esc((a.name || '').replace(/ · Демо$/, '')) : 'HealKap';
      const go = a ? `data-post-by="${a.id}"` : 'data-action="hk-page"';
      const head = a ? authorHead(a)
        : `<span class="ava brand"><img src="${HK_AVA}" alt="HealKap"></span><span class="who"><b>${p.demo ? '<span class="nm-demo"><span>HealKap</span><i class="me-tag">Демо</i></span>' : 'HealKap'} ${badgeOf(null)}</b><small class="blue">Официальный аккаунт</small></span>`;
      const d = new Date(p.created_at);
      return `<article class="post glass hk-post" data-hk-post="${p.id}">
        ${media.length ? `<div class="media" style="aspect-ratio:${hkFrame(media)}"><div class="slides">${media.map(slide).join('')}</div><div class="media-head" ${go}>${head}</div></div>
        <div class="dots">${media.length > 1 ? media.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('') : ''}</div>`
        : `<div class="media hk-text"><div class="hk-text-body" data-no-i18n>${esc(p.body || '')}</div><div class="media-head" ${go}>${head}</div></div><div class="dots"></div>`}
        <div class="post-bar">
          <button class="like hk-like${p.liked ? ' liked' : ''}" data-hk-like="${p.id}" data-likes="${p.likes - (p.liked ? 1 : 0)}" aria-label="Нравится">${icon('heart')}<span>${(p.likes || 0).toLocaleString('en-US')}</span></button>
          ${p.demo ? '' : `<button data-hk-comments="${p.id}" aria-label="Комментарии">${icon('comment')}<span>${p.comments || 0}</span></button>`}
          <button class="share" data-action="share" aria-label="Поделиться">${icon('share')}</button>
        </div>
        ${p.body && media.length ? `<p class="caption hk-caption clamp"><b>${name}</b><span data-no-i18n>${esc(p.body)}</span></p><button class="cap-more" type="button" hidden>ещё</button>` : ''}
        ${files.map(m => `<a class="m-doc hk-file" href="/api/app/hk/media/${m.id}" download="${esc(m.name || 'Файл')}"><span class="d-ico">${icon('file')}</span><span><b>${esc(m.name || 'Файл')}</b><small>${fmtSize(m.size || 0)}</small></span></a>`).join('')}
        ${p.location ? `<a class="hk-geo" href="https://www.openstreetmap.org/?mlat=${+p.location.lat}&mlon=${+p.location.lng}#map=16/${+p.location.lat}/${+p.location.lng}" target="_blank" rel="noopener">${icon('pin')} ${esc(p.location.label || 'Геолокация')}</a>` : ''}
        <div class="post-meta"><span>${icon('eye')} ${kfmt(p.views || 0)}</span><span>${agoLabel(Math.max(0, Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5)))}</span></div>
      </article>`;
  }
  window.hkPostHTML = hkPostHTML;
  window.hkWatchPosts = box => { box.querySelectorAll('[data-hk-post]').forEach(el => hkViewObs && hkViewObs.observe(el)); reelScan(box); };
  var hkFeedEnd = false, hkFeedLast = null, hkFeedBusy = false; // var: loadHKFeed может сработать раньше этих строк
  var hkMoreObs = null;
  function hkTail(box) {
    let t = $('hkFeedMore'); if (t) t.remove();
    if (hkFeedEnd) return;
    t = document.createElement('div'); t.id = 'hkFeedMore'; t.className = 'feed-more'; t.innerHTML = '<i></i><i></i><i></i>';
    if (!hkMoreObs && 'IntersectionObserver' in window) hkMoreObs = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) loadHKMore(); }, { rootMargin: '600px 0px' });
    box.append(t); if (hkMoreObs) hkMoreObs.observe(t);
  }
  async function loadHKMore() {
    const box = $('hkFeed'); if (!box || hkFeedEnd || hkFeedBusy || !hkFeedLast) return;
    hkFeedBusy = true;
    try {
      const anchor = hkFeedLast;
      const r = await hkApi('GET', '/app/hk/feed?before=' + encodeURIComponent(anchor.created_at) + (anchor.feedCursor ? '&cursor=' + encodeURIComponent(anchor.feedCursor) : '')); if (!r.ok) return;
      const posts = await r.json().catch(() => []);
      if (hkFeedLast !== anchor) return; // a refresh replaced this page
      hkFeedEnd = posts.length < 20; if (posts.length) hkFeedLast = posts[posts.length - 1];
      const have = new Set([...box.querySelectorAll('[data-hk-post]')].map(e => e.dataset.hkPost));   // последний показанный пост могли удалить: повторы не показываем
      const tmp = document.createElement('div'); tmp.innerHTML = posts.filter(p => !have.has(p.id)).map(hkPostHTML).join('');
      const tail = $('hkFeedMore'); [...tmp.children].forEach(el => { box.insertBefore(el, tail); if (hkViewObs) hkViewObs.observe(el); });
      reelScan(box); hkTail(box);
    } catch { } finally { hkFeedBusy = false; }
  }
  const feedAgain = () => { const e = $('feedEmpty'); if (!e || !e.querySelector('[data-feed-again]')) return; e.className = 'feed-more'; e.innerHTML = '<i></i><i></i><i></i>'; loadHKFeed(); };
  document.addEventListener('click', e => { if (e.target.closest('[data-feed-again]')) feedAgain(); });
  window.addEventListener('online', feedAgain);
  async function loadHKFeed() {
    const feed = $('feed'); if (!feed) return;
    let r; try { r = await hkApi('GET', '/app/hk/feed'); } catch {}
    if (!r || !r.ok) {   // ленты ещё нет: вместо загрузки говорим, что связи нет; уже показанную ленту не трогаем
      const e = $('feedEmpty'); if (e) { e.className = 'empty glass'; e.innerHTML = '<b>Нет связи с сервером</b><button class="st-btn st-blue" type="button" data-feed-again>Повторить</button>'; }
      return;
    }
    const posts = await r.json().catch(() => []);
    hkFeedEnd = posts.length < 20; hkFeedLast = posts.length ? posts[posts.length - 1] : null;
    let box = $('hkFeed');
    if (!box) { box = document.createElement('div'); box.id = 'hkFeed'; feed.prepend(box); }
    const fe = $('feedEmpty'); if (fe) fe.remove();
    box.innerHTML = posts.map(hkPostHTML).join('') || '<div class="empty glass"><b>Пока нет публикаций</b><small>Новости HealKap, врачей и медцентров появятся здесь</small></div>';
    box.querySelectorAll('[data-hk-post]').forEach(el => hkViewObs && hkViewObs.observe(el));
    reelScan(box); hkTail(box);
  }
  /* Просмотр поста засчитывается, когда он хотя бы наполовину показался на экране (один раз от человека). */
  var hkSeen = new Set(), hkViewQ = [], hkViewT = null; // var: loadHKFeed может сработать раньше этих строк
  var hkViewObs = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => {
    const id = e.target.dataset.hkPost; if (!e.isIntersecting || hkSeen.has(id)) return;
    hkSeen.add(id); hkViewQ.push(id); hkViewObs.unobserve(e.target);
    clearTimeout(hkViewT); hkViewT = setTimeout(() => { const ids = hkViewQ.splice(0, 50); if (ids.length) hkJson('POST', '/app/hk/posts/views', { ids }).catch(() => {}); }, 800);
  }), { threshold: 0.5 }) : null;
  const hkJson = (method, url, body) => fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  window.hkJson = hkJson;
  // Лайк поста HealKap: счётчик меняется сразу, сервер подтверждает итог.
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-hk-like]'); if (!b) return;
    const on = b.classList.contains('liked'); // класс уже переключил общий обработчик лайков
    try {
      const r = await hkJson('POST', `/app/hk/posts/${b.dataset.hkLike}/like`, { on });
      if (r.ok) { const d = await r.json(); b.classList.toggle('liked', d.liked); b.dataset.likes = d.likes - (d.liked ? 1 : 0); b.querySelector('span').textContent = d.likes.toLocaleString('en-US'); }
    } catch {}
  });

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
  let listTab = 'chats', callLog = null, callLogAt = 0;
  // История звонков со всех переписок: в самих чатах загружены не все сообщения.
  async function loadCalls(force) {
    if (!srvLogged() || (!force && Date.now() - callLogAt < 15000)) return;
    callLogAt = Date.now();
    let rows; try { rows = await srvApi('GET', '/app/calls'); } catch { callLogAt = 0; return; }
    callLog = rows; if (listTab === 'calls') renderList();
  }
  const nameOf = c => { const d = who(c.doc); return `${d.short} ${d.full} ${d.nick || ''}`; };
  function renderCalls(q) {
    const rows = [], fits = c => !q || matches(q, nameOf(c));
    chats.forEach(c => { if (!(callLog && c.srv) && fits(c)) c.msgs.forEach(m => { if (m.type === 'call') rows.push({ c, m }); }); });
    (callLog || []).forEach(x => { const c = chats.find(y => y.sid === x.chatId); if (c && fits(c)) rows.push({ c, m: srvMsg({ ...x, type: 'call' }) }); });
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
    if (t) { listTab = t.dataset.tab; document.querySelectorAll('#msgTabs [data-tab]').forEach(b => b.classList.toggle('on', b === t)); renderList(); if (listTab === 'calls') loadCalls(true); return; }
    const cb = e.target.closest('[data-callback]');
    if (cb) { e.stopPropagation(); e.preventDefault(); active = chats.find(c => String(c.doc) === cb.dataset.callback) || active; const cd = callTarget(active); if (cd) startCall(cd, cb.dataset.video === '1'); }
  }, true);
  // Счётчик на кнопке «Сообщения» в нижнем меню и на иконке приложения (экран «Домой»): непрочитанные сообщения и уведомления вместе.
  let notes = 0;
  window.hkUnread = n => { notes = n; syncUnread(); };   // notifs.js: пришло уведомление или его прочитали
  function syncUnread() {
    const msgs = chats.reduce((s, c) => s + (c.unread || 0), 0), n = msgs + notes;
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
    const sorted = chats.filter(c => c.msgs.length && (!q || matches(q, nameOf(c))))
      .sort((a, b) => (isHK(b) - isHK(a)) || (b.msgs.at(-1).t - a.msgs.at(-1).t));
    $('chatList').innerHTML = sorted.map(c => {
      const d = who(c.doc), last = c.msgs.at(-1);
      return `<button class="chat-item glass${isHK(c) ? ' pinned' : ''}" data-open-chat="${c.doc}">
        <span class="ci-ava">${avaOf(d)}${c.online ? '<i class="dot-online"></i>' : ''}</span>
        <span class="ci-main">
          <span class="ci-top"><b>${d.short} ${badgeOf(d)}</b><small>${dayLabel(last.t)}</small></span>
          <span class="ci-bot">${c.request ? '<i class="ci-req">Запрос</i>' : ''}<span class="ci-prev">${last.unsure && !last.me ? UNSURE : last.type === 'text' ? `${last.me ? 'Вы: ' : ''}<span data-no-i18n>${esc(last.text)}</span>` : esc(preview(last))}</span>${c.unread ? `<em>${c.unread}</em>` : (last.me ? tickOf(c, last) : '')}</span>
        </span>
      </button>`;
    }).join('') || (q ? `<div class="chat-empty"><b>Чатов не найдено</b><small>Попробуйте другое имя</small></div>` : `<div class="chat-empty"><b>Чатов пока нет</b><small>Напишите врачу или медцентру из их профиля</small></div>`);
  }
  $('chatSearch').addEventListener('input', renderList);

  /* ---------- chat ---------- */
  const FWD_I = '<svg viewBox="0 0 24 24"><path d="M14 5l7 7-7 7M21 12H10a6 6 0 00-6 6v1" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const DL = '<svg viewBox="0 0 24 24"><path d="M12 4v12M6.5 10.5 12 16l5.5-5.5M5 20h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function bubble(m, i, tail) {
    let body = '', save = '';
    switch (m.type) {
      case 'text': body = `${m.reply ? `<div class="m-quote"><b>${esc(m.reply.who)}</b><span${/^(🎤|📷|🎬|📄|📍|📹|📞)/u.test(m.reply.text || '') ? '' : ' data-no-i18n'}>${esc(m.reply.text)}</span></div>` : ''}<p data-no-i18n>${esc(m.text)}</p>`; break;
      case 'voice': body = `<div class="voice" data-voice="${i}">
          <button class="v-play" aria-label="Воспроизвести">${icon('playf')}</button>
          <span class="v-wave">${m.bars.map(h => `<i style="height:${h}%"></i>`).join('')}</span>
          <span class="v-dur">${mmss(m.dur)}${!m.me && realId(m) && !m.heard && active.sid ? '<i class="v-new" aria-label="Не прослушано"></i>' : ''}</span></div>${m.me && m.heard ? `<span class="v-heard">${icon('mic')}Прослушано</span>` : ''}`; break;
      case 'photo': body = !m.src && m.em ? `<span class="m-encload">${icon('lock')}</span>` : `<img class="m-photo" src="${m.src}" alt="Фото" data-view="${i}">${m.label ? `<span class="m-cap"><em>${m.tag}</em>${esc(m.label)}</span>` : ''}`; break;
      case 'video': body = !m.src && m.em ? `<span class="m-encload">${icon('lock')}</span>` : m.src ? `<span class="m-vbox reel"><video class="m-video" src="${m.src}#t=0.1" muted playsinline webkit-playsinline preload="metadata" loop></video>${REEL_BTNS}</span>`
        : `<span class="m-vthumb"><img src="${m.poster}" alt="Видео"><span class="vt-play">${icon('playf')}</span><span class="ag-dur">${icon('video')} ${mmss(m.dur)}</span></span>`;
        break;
      case 'doc': { const ext = (m.name.split('.').pop() || '').toUpperCase();
        body = `<a class="m-doc" ${m.url ? `href="${m.url}" download="${esc(m.name)}"` : ''}>
          <span class="d-ico">${icon('file')}<em>${esc(ext.slice(0, 4))}</em></span><span class="d-txt"><b>${esc(m.name)}</b><small>${m.tag ? esc(m.tag) + ' · ' : ''}Формат ${esc(ext)} · ${fmtSize(m.size).replace('.', ',')}</small></span><span class="d-dl">${DL}</span></a>`; break; }
      case 'geo': {
        const z = 15, x = Math.floor((m.lng + 180) / 360 * 2 ** z),
          y = Math.floor((1 - Math.log(Math.tan(m.lat * Math.PI / 180) + 1 / Math.cos(m.lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
        body = `<a class="m-geo" href="https://www.openstreetmap.org/?mlat=${m.lat}&mlon=${m.lng}#map=16/${m.lat}/${m.lng}" target="_blank" rel="noopener">
          <span class="g-map" style="background-image:url(https://tile.openstreetmap.org/${z}/${x}/${y}.png)"><span class="g-pin">${icon('pin')}</span></span>
          <span class="g-txt"><b>${m.live ? 'Моё местоположение' : 'Геолокация'}</b><small>${esc(m.label)}</small></span></a>`; break;
      }
      case 'call': {
        const res = m.result === 'answered' || (!m.result && m.dur) ? mmss(m.dur) : ({ missed: m.me ? 'Нет ответа' : 'Пропущенный', declined: 'Отклонён', busy: 'Занято', lost: 'Связь прервалась', failed: 'Не удалось соединиться' }[m.result] || 'Отменён');
        body = `<div class="m-call"><span class="c-ico">${icon(m.video ? 'video' : 'phone')}</span><span><b>${m.video ? 'Видеозвонок' : 'Аудиозвонок'}</b><small>${res}</small></span></div>`; break;
      }
    }
    const media = ['photo', 'video', 'geo'].includes(m.type);
    const card = ['doc', 'geo'].includes(m.type);
    if (m.fwd) body = `<span class="m-fwd">${FWD_I}Пересланное</span>` + body;
    // Реакция ❤️ — кружок над углом сообщения, как в iMessage: синий, если поставил я, серый — если только собеседник.
    const heart = m.hm || m.hp ? `<span class="m-heart${m.hm ? ' mine' : ''}" aria-label="Реакция: сердце${m.hm && m.hp ? ', от обоих' : ''}">❤️${m.hm && m.hp ? '<em>2</em>' : ''}</span>` : '';
    return `<div class="msg ${m.me ? 'me' : 'them'}${m.fwd ? ' has-fwd' : ''}${media ? ' is-media' : ''}${card ? ' is-card' : ''}${tail ? ' tail' : ''}${heart ? ' has-heart' : ''} t-${m.type}${m.pending ? ' pending' : ''}${m.locked ? ' locked' : ''}" data-mi="${i}"><i class="m-bg" aria-hidden="true"></i><i class="m-rim" aria-hidden="true"></i>${body}${save}${heart}</div>${m.unsure ? `<div class="m-unsure${m.me ? ' me' : ''}">${UNSURE}</div>` : ''}`;
  }
  // Время как в iMessage: по центру, только когда начинается новый день или прошёл час.
  const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  const dayStamp = t => {
    const d0 = new Date(t), diff = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
    const d = diff <= 0 ? 'Сегодня' : diff === 1 ? 'Вчера' : diff < 7 ? WD[d0.getDay()]
      : d0.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', ...(d0.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
    return `<b>${d}</b> ${hm(t)}`;
  };
  function renderChat(scroll = true) {
    const box = $('messages');
    let html = '';
    if (isHK(active) && active.hkNext) html += '<button class="st-btn" type="button" data-hk-older>Показать ещё</button>';
    // Плашка шифрования над перепиской, как в WhatsApp; нажатие — код безопасности или открытие ключа.
    if (active.srv) {
      const st = E2.state();
      html += `<button class="m-e2ee${st === 'restore' ? ' warn' : ''}" type="button" data-e2ee-info>${icon('lock')}<span>${st === 'restore' ? 'Переписка зашифрована. Нажмите, чтобы открыть её на этом устройстве' : 'Сообщения защищены сквозным шифрованием. Их видите только вы и собеседник'}</span></button>`;
      if (st === 'ready' && E2.deviceFull()) html += `<button class="m-e2ee warn" type="button" data-e2ee-info>${icon('lock')}<span>Подключено слишком много устройств, новые сообщения здесь не откроются. Нажмите, чтобы отключить лишнее</span></button>`;
      if (active.keyChanged) html += `<button class="m-e2ee warn" type="button" data-e2ee-info>${icon('lock')}<span>Ключ шифрования собеседника сменился. Нажмите, чтобы сверить код безопасности</span></button>`;
    }
    const msgs = active.msgs;
    let lastMe = -1; msgs.forEach((m, i) => { if (m.me) lastMe = i; });
    const gap = (a, b) => new Date(a.t).toDateString() !== new Date(b.t).toDateString() || new Date(b.t) - new Date(a.t) >= 36e5;
    msgs.forEach((m, i) => {
      const pv = msgs[i - 1];
      if (!pv || gap(pv, m)) html += `<div class="m-day"><span>${dayStamp(m.t)}</span></div>`;
      else if (pv.me !== m.me) html += '<div class="m-sep"></div>';
      const tail = true; // хвостик у каждого сообщения
      html += bubble(m, i, tail);
      if (i === lastMe) {
        if (active.sid) html += `<div class="m-status">${m.waiting ? 'Ожидает собеседника' : m.pending ? 'Отправка…' : m.type === 'voice' && m.heard ? '<b>Прослушано</b>' : (active.cursor != null ? m.readAt : active.peerReadAt && active.peerReadAt >= m.t) ? '<b>Прочитано</b> ' + hm(active.cursor != null ? new Date(m.readAt) : active.peerReadAt)
          : (active.cursor != null ? m.deliveredAt : active.peerDeliveredAt && active.peerDeliveredAt >= m.t) ? 'Доставлено' : 'Отправлено'}</div>`;
        else { const rd = msgs.slice(i + 1).find(x => !x.me);
          html += `<div class="m-status">${rd ? '<b>Прочитано</b> ' + hm(rd.t) : 'Доставлено'}</div>`; }
      }
    });
    if (active.srv) html += peerBanner(active);
    if (active.typing) html += active.typingKind === 'voice' ? `<div class="msg them typing rec" aria-label="Записывает аудио">${icon('mic')}<i></i><i></i><i></i></div>` : `<div class="msg them typing"><i></i><i></i><i></i></div>`;
    box.innerHTML = html;
    if (active.srv) peerUi(active); else ['peer-lock', 'peer-nocall', 'peer-text'].forEach(k => $('screen-chat').classList.remove(k));
    if (window.hkReelScan) window.hkReelScan(box);
    if (scroll) { const end = () => box.scrollTop = box.scrollHeight; requestAnimationFrame(end); box.querySelectorAll('img,video').forEach(m => m.addEventListener(m.tagName === 'IMG' ? 'load' : 'loadedmetadata', end, { once: true })); }
  }
  function openChat(id) {
    // Вошли через сервер: переписка с врачом или медцентром идёт по-настоящему.
    if (id !== 'hk' && srvLogged()) { const d = who(id); if (d && d.uid) return openServerChat(d); const c0 = chatOf(id); if (c0 && c0.sid) return openSidChat(c0.sid); }
    let c = chatOf(id);
    if (!c) { if (id === 'hk') return; c = { doc: id, online: ONLINE_IDS.has(id), unread: 0, msgs: [] }; chats.push(c); }
    showChat(c);
  }
  // «в сети» или когда был: как в мессенджерах.
  const seenText = t => {
    if (!t) return '';
    const m = Math.floor((Date.now() - t) / 6e4), hm2 = x => x.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (m < 1) return 'был(а) только что';
    if (m < 60) return `был(а) ${m} мин назад`;
    const d0 = new Date().setHours(0, 0, 0, 0);
    if (+t >= d0) return 'был(а) в ' + hm2(t);
    if (+t >= d0 - 864e5) return 'был(а) вчера в ' + hm2(t);
    return 'был(а) ' + t.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  };
  const swClear = m => { try { navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage({ type: 'hk-clear', ...m }); } catch {} };
  window.hkSwClear = swClear;
  function headStatus(c) {
    const d = who(c.doc);
    $('chatAva').innerHTML = avaOf(d) + (c.online && !isHK(c) ? '<i class="dot-online"></i>' : '');
    $('chatStatus').innerHTML = isHK(c) ? 'Официальный аккаунт' : c.srv && c.typing ? (c.typingKind === 'voice' ? `<span class="st-typing rec">${icon('mic')}записывает аудио<i></i><i></i><i></i></span>` : '<span class="st-typing">печатает<i></i><i></i><i></i></span>') : c.online ? 'в сети'
      : c.srv ? (d.org ? subOf(d) : seenText(c.lastSeen) || (d.patient ? 'Пациент' : d.spec || '')) : 'был(а) недавно';
    $('chatStatus').classList.toggle('on', !!c.online && !isHK(c));
  }
  // Галочки в списке чатов: одна серая — отправлено, две серые — доставлено, две синие — прочитано.
  const tickOf = (c, last) => {
    if (!c.srv) return icon('check2', 'ci-read');
    if (last.pending) return '';
    if (last.readAt || (c.lastId === last.id && c.lastRead) || (c.cursor == null && (c.lastRead && c.lastRead >= last.t || c.peerReadAt && c.peerReadAt >= last.t))) return icon('check2', 'ci-read');
    if (last.deliveredAt || (c.lastId === last.id && c.lastDelivered) || (c.cursor == null && (c.lastDelivered && c.lastDelivered >= last.t || c.peerDeliveredAt && c.peerDeliveredAt >= last.t))) return icon('check2', 'ci-read ci-dl');
    return icon('check1', 'ci-read ci-sent');
  };
  function showChat(c) {
    const id = c.doc;
    active = c; if (!isHK(c)) c.unread = 0; syncUnread();
    const d = who(id);
    // В чате HealKap ответить нельзя: это официальные сообщения, поле ввода и звонки скрыты.
    $('screen-chat').classList.toggle('hk-chat', isHK(c));
    if (isHK(c)) { markHKRead(c); swClear({ tag: 'chat-hk' }); }
    $('chatName').innerHTML = `<span class="cn">${esc(d.short)}</span> ${badgeOf(isHK(c) ? null : d)}`;
    headStatus(c);
    // Открыли переписку — убираем её уведомления с экрана телефона.
    if (c.sid) try { navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage({ type: 'hk-clear', open: 'chat:' + c.sid }); } catch {}
    renderChat();
    closeSheet();
    show('chat');
  }

  function push(m) {
    if (isSrv()) {
      if (m.type === 'text') return srvSend(active, m, { type: 'text', body: m.text, ...(m.reply ? { reply: { who: m.reply.who.slice(0, 80), text: m.reply.text.slice(0, 200) } } : {}) });
      if (m.type === 'geo') return srvSend(active, m, { type: 'geo', location: { lat: m.lat, lng: m.lng, label: (m.label || '').slice(0, 200), live: !!m.live } });
      return toast('Этот файл нельзя отправить: выберите его на устройстве');
    }
    m.t = new Date(); active.msgs.push(m); renderChat();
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

  /* Ответ на сообщение, как в WhatsApp: тянешь сообщение пальцем слева направо — оно прикрепляется над строкой ввода. */
  let replyTo = null;
  function setReply(i) {
    const x = active.msgs[i]; if (!x || isHK(active)) return;
    replyTo = { who: x.me ? 'Вы' : who(active.doc).short.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"), text: preview(x).replace(/^Вы: /, '') };
    $('rbName').textContent = replyTo.who; $('rbText').textContent = replyTo.text;
    const bar = $('replyBar'); bar.classList.toggle('mine', !!x.me);
    // Миниатюра фото или видео справа, как в WhatsApp.
    const th = $('rbThumb'), src = x.type === 'photo' ? x.src : x.type === 'video' ? (x.poster || '') : '';
    th.innerHTML = x.type === 'photo' && src ? `<img src="${src}" alt="">` : x.type === 'video' && x.src ? `<video src="${x.src}#t=0.1" muted playsinline preload="metadata"></video>` : '';
    th.hidden = !th.innerHTML;
    bar.classList.remove('show'); void bar.offsetWidth; bar.classList.add('show'); input.focus();
  }
  function clearReply() { replyTo = null; $('replyBar').classList.remove('show'); }
  $('rbX').addEventListener('click', clearReply);
  (() => {
    const box = $('messages'); let el = null, x0 = 0, y0 = 0, dx = 0, lock = false, buzz = false;
    box.addEventListener('pointerdown', e => {
      el = e.target.closest('.msg[data-mi]'); if (!el || isHK(active) || el.classList.contains('typing')) { el = null; return; }
      x0 = e.clientX; y0 = e.clientY; dx = 0; lock = false; buzz = false;
    });
    box.addEventListener('pointermove', e => {
      if (!el) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (!lock && Math.abs(my) > 12 && Math.abs(my) > Math.abs(mx)) { el = null; return; }
      if (!lock && mx > 8 && Math.abs(mx) > Math.abs(my)) { lock = true; try { box.setPointerCapture(e.pointerId); } catch {} }
      if (!lock) return;
      window.hkLpMute = Date.now() + 600;   // отпустили палец после свайпа — это не нажатие (не открываем фото, не включаем звук)
      dx = Math.max(0, Math.min(80, mx));
      // Лёгкое сопротивление в конце хода, как в WhatsApp, и отклик, когда ответ «зацепился».
      const shown = dx < 56 ? dx : 56 + (dx - 56) * 0.35;
      el.style.transition = 'none'; el.style.transform = `translateX(${shown}px)`; el.style.setProperty('--p', Math.min(1, dx / 56));
      if (dx >= 56 && !buzz) { buzz = true; try { window.hkHaptic && window.hkHaptic('select'); } catch {} }
      else if (dx < 56) buzz = false;
    });
    const end = () => {
      if (!el) return;
      el.style.transition = 'transform .32s cubic-bezier(.22,.7,.3,1)'; el.style.transform = '';
      if (dx >= 56) setReply(+el.dataset.mi);
      const e2 = el; setTimeout(() => e2.style.removeProperty('--p'), 250); el = null; dx = 0;
    };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
    box.addEventListener('contextmenu', e => { if (isHK(active)) e.preventDefault(); });
    box.addEventListener('dragstart', e => { if (isHK(active)) e.preventDefault(); });
  })();

  /* ❤️ на сообщение: двойное касание или долгое нажатие. Повтор снимает реакцию. В чате HealKap реакций нет. */
  async function toggleHeart(mi) {
    const c = active, m0 = c && c.msgs[mi]; if (!m0 || m0.pending || isHK(c)) return;
    const base = String(m0.id || '').split(':')[0], m = c.msgs.find(x => String(x.id) === base) || m0;
    const on = !m.hm; m.hm = on;
    try { window.hkHaptic && window.hkHaptic(on ? 'medium' : 'light'); } catch {}
    renderChat(false);
    if (!c.sid || !realId(m)) return;
    try { const r = await srvApi('POST', `/app/chats/${c.sid}/messages/${m.id}/heart`, { on }); m.hm = r.me; m.hp = r.peer; }
    catch { m.hm = !on; toast('Не удалось поставить реакцию'); }
    if (active === c) renderChat(false);
  }
  (() => {
    const box = $('messages');
    let lastTap = { mi: -1, t: 0 }, press = null, mute = 0;
    const skip = t => t.closest('video,a,.voice,.m-vbox,.m-save,button,.m-heart');
    box.addEventListener('click', e => {
      if (Date.now() < mute) { e.stopPropagation(); e.preventDefault(); return; }
      const el = e.target.closest('.msg[data-mi]'); if (!el || skip(e.target) || el.classList.contains('typing')) return;
      const mi = +el.dataset.mi, now = Date.now();
      // Нажатие на «облачко» звонка (исходящего, входящего, пропущенного) — сразу звонок того же вида: видео — видеозвонок, обычный — аудио.
      const cm = active && active.msgs[mi];
      if (cm && cm.type === 'call' && !isHK(active) && !call.classList.contains('open')) {
        e.stopPropagation(); e.preventDefault(); lastTap = { mi: -1, t: 0 };
        const cd = callTarget(active); if (cd) startCall(cd, !!cm.video);
        return;
      }
      if (lastTap.mi === mi && now - lastTap.t < 330) { lastTap = { mi: -1, t: 0 }; e.stopPropagation(); e.preventDefault(); toggleHeart(mi); return; }
      lastTap = { mi, t: now };
    }, true);
    // Двойной щелчок мышью выделяет слово — убираем выделение.
    box.addEventListener('dblclick', e => { if (e.target.closest('.msg[data-mi]')) { try { getSelection().removeAllRanges(); } catch {} } });
    box.addEventListener('pointerdown', e => {
      const el = e.target.closest('.msg[data-mi]'); if (!el || (e.pointerType === 'mouse' && e.button) || e.target.closest('button')) return;
      const x = e.clientX, y = e.clientY, mi = +el.dataset.mi;
      clearTimeout(press && press.tm);
      press = { x, y, tm: setTimeout(() => { press = null; mute = Date.now() + 500; window.hkLpMute = mute; msgMenu(mi); }, 480) };
    });
    const cancel = () => { if (press) { clearTimeout(press.tm); press = null; } };
    box.addEventListener('pointermove', e => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) cancel(); });
    box.addEventListener('pointerup', cancel); box.addEventListener('pointercancel', cancel);
    box.addEventListener('scroll', cancel, { passive: true });
  })();

  /* Долгое нажатие на сообщение — меню: ❤️, «Ответить», «Копировать», «Переслать».
     Переслать можно любое сообщение переписки (текст, фото, видео, голосовое, файл, геолокацию) в одну или несколько своих переписок. */
  let menuFor = null, fwdSel = null;
  // Палец отпустили после долгого нажатия: этот «клик» не должен сразу закрыть открывшееся меню.
  // Новое касание после открытия меню — это уже обычное нажатие, его не глушим.
  document.addEventListener('pointerdown', () => { window.hkLpMute = 0; }, true);
  document.addEventListener('click', e => { if (Date.now() < (window.hkLpMute || 0) && e.target.closest('#shBackdrop,#sheet,#messages')) { e.preventDefault(); e.stopPropagation(); } }, true);
  const origOf = (c, m) => { const b = String(m.id || '').split(':')[0]; return c.msgs.find(x => String(x.id) === b) || m; };
  function msgMenu(mi) {
    const c = active, m = c && c.msgs[mi]; if (!m || m.pending || isHK(c) || !window.openSheet) return;
    const o = origOf(c, m);
    try { window.hkHaptic && window.hkHaptic('medium'); } catch {}
    const acts = [['heart', o.hm ? 'Убрать ❤️' : 'Нравится ❤️'], ['reply', 'Ответить']];
    if (m.type === 'text' && m.text) acts.push(['copy', 'Копировать']);
    if (c.srv && realId(o) && o.type !== 'call') acts.push(['fwd', 'Переслать']);
    menuFor = { c, mi, m, o };
    window.openSheet('Сообщение', `<div class="st-list msg-acts">${acts.map(([k, t]) => `<button class="st-row" data-msg-act="${k}"><div><b>${t}</b></div></button>`).join('')}</div>`, 'msgmenu');
  }
  const closeSheet2 = () => { const x = $('shClose'); if (x) x.click(); };
  function fwdPicker(c, o) {
    const list = chats.filter(x => x.srv && x.sid && !isHK(x)).sort((a, b) => (b === c) - (a === c) || ((b.msgs.at(-1) || {}).t - (a.msgs.at(-1) || {}).t) || 0);
    if (!list.length) { closeSheet2(); toast('Нет чатов для пересылки'); return; }
    fwdSel = { c, o, to: new Set() };
    window.openSheet('Переслать', `<div class="st-list fwd-list">${list.map(x => { const d = who(x.doc);
      return `<button class="st-row fwd-row" data-fwd-to="${x.sid}"><span class="fwd-ava">${avaOf(d)}</span><span class="fwd-name"><b>${d.short}</b>${x === c ? '<small>Этот чат</small>' : ''}</span><i class="fwd-ck"></i></button>`; }).join('')}</div>
      <button class="st-btn st-blue fwd-go" id="fwdGo" type="button" disabled>Отправить</button>`, 'forward');
  }
  async function fwdSend() {
    const st = fwdSel; if (!st || !st.to.size) return;
    const btn = $('fwdGo'); if (btn) { btn.disabled = true; btn.textContent = 'Отправка…'; }
    let r; try {
      const req = { to: [...st.to] };
      // Зашифрованное сообщение пересылается так: телефон шифрует его заново для каждого получателя (вложение — тем же ключом файла).
      // Прежнее открытое сообщение тоже уходит уже зашифрованным; открытый файл сначала шифруется в своём чате (sealOld).
      const es = await E2.init(), src = st.o.enc ? st.o.plain : { body: st.o.text || '', location: st.o.type === 'geo' ? { lat: st.o.lat, lng: st.o.lng, label: st.o.label || '' } : null };
      if (es !== 'ready' || !src) throw Object.assign(new Error('e2ee'), { code: es === 'unsupported' ? 'e2ee_unsupported' : es === 'ready' || es === 'restore' ? 'e2ee_restore' : 'e2ee_error' });
      if (!st.o.enc && !['text', 'geo'].includes(st.o.type)) throw Object.assign(new Error('e2ee'), { code: 'enc_required' });
      req.enc = {};
      for (const sid of st.to) {
        const tc = chats.find(k => k.sid === sid), pu = peerOf(tc); if (!pu) continue;
        const pk = await E2.peerKey(pu); if (!pk.key) continue;
        const p = { ...src, reply: null, location: src.location ? { ...src.location, live: false } : null };
        const env = await E2.encrypt(sid, p, pu); if (!env) continue;
        req.enc[sid] = env; (req.plains = req.plains || {})[sid] = p;
      }
      const plains = req.plains || {}; delete req.plains;
      r = await srvApi('POST', `/app/chats/${st.c.sid}/messages/${st.o.id}/forward`, req);
      await Promise.all(r.results.filter(x => x.ok && plains[x.chat]).map(x => E2.keep(x.message.id, x.chat, plains[x.chat]).catch(() => {})));
      await Promise.all(r.results.filter(x => x.ok).map(x => decOne(x.chat, peerOf(chats.find(k => k.sid === x.chat)), x.message)));
    }
    catch (e) { if (btn) { btn.disabled = false; btn.textContent = 'Отправить'; } toast(errText(e)); return; }
    fwdSel = null; closeSheet2();
    r.results.forEach(x => { if (!x.ok) return; const tc = chats.find(k => k.sid === x.chat); if (!tc || !tc.loaded) return;
      if (!tc.msgs.some(k => k.id === x.message.id)) tc.msgs.push(...withCaption([], x.message)); });
    const bad = r.results.find(x => !x.ok);
    try { window.hkHaptic && window.hkHaptic(r.sent ? 'success' : 'error'); } catch {}
    toast(r.sent === r.results.length ? (r.sent > 1 ? `Переслано в чаты: ${r.sent}` : 'Переслано')
      : r.sent ? `Переслано: ${r.sent} из ${r.results.length}. ${ERR[bad.error] || 'Не получилось. Попробуйте ещё раз.'}` : (ERR[bad.error] || 'Не удалось переслать'));
    if (active && r.results.some(x => x.ok && x.chat === active.sid) && current === 'chat') renderChat(true);
    renderList(); loadChats();
  }
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-msg-act]');
    if (a && menuFor) {
      const { c, mi, m, o } = menuFor; menuFor = null;
      const k = a.dataset.msgAct;
      if (k === 'fwd') { fwdPicker(c, o); return; }
      closeSheet2();
      if (active !== c) return;
      if (k === 'heart') toggleHeart(mi);
      else if (k === 'reply') setTimeout(() => setReply(mi), 250);
      else if (k === 'copy') { const done = () => toast('Скопировано');
        try { navigator.clipboard.writeText(m.text).then(done, () => toast('Не удалось скопировать')); } catch { toast('Не удалось скопировать'); } }
      return;
    }
    const row = e.target.closest('[data-fwd-to]');
    if (row && fwdSel) {
      const id = row.dataset.fwdTo, on = !fwdSel.to.has(id);
      on ? fwdSel.to.add(id) : fwdSel.to.delete(id); row.classList.toggle('on', on);
      try { window.hkHaptic && window.hkHaptic('select'); } catch {}
      const b = $('fwdGo'); if (b) { b.disabled = !fwdSel.to.size; b.textContent = fwdSel.to.size > 1 ? `Отправить (${fwdSel.to.size})` : 'Отправить'; }
      return;
    }
    if (e.target.closest('#fwdGo')) fwdSend();
  });

  /* voice recording */
  let rec = null, recStart = 0, recTimer = null, chunks = [], stream = null;
  // «Записывает аудио…»: пока идёт запись, раз в 2,5 секунды сообщаем собеседнику; при удалении записи — сразу снимаем.
  let recChat = null;
  const recSignal = kind => { const c = kind === 'stop' ? recChat : active; if (!c || !c.srv || !c.sid) return; recChat = kind === 'stop' ? null : c;
    srvApi('POST', `/app/chats/${c.sid}/typing`, { kind }).catch(() => {}); };
  /* Микрофон для голосовых держим «тёплым», пока открыт чат: запись начинается мгновенно, без задержки на включение микрофона.
     Включается при входе в чат (если доступ к микрофону уже разрешён) и после первой записи; выключается при уходе из чата,
     при звонке и через 2 минуты без записей. Пока он включён, iPhone показывает оранжевую точку — так устроена iOS. */
  let warm = null, warmT = null, warmP = null;
  const warmLive = () => warm && warm.getAudioTracks().some(t => t.readyState === 'live');
  function micRelease() { clearTimeout(warmT); if (warm) warm.getTracks().forEach(t => t.stop()); warm = null; }
  function micIdle() { clearTimeout(warmT); warmT = setTimeout(() => { if (!isRecording()) micRelease(); }, 120000); }
  function micWarm() {
    if (warmLive()) return Promise.resolve(warm);
    if ($('call').classList.contains('open')) return Promise.resolve(null);
    return warmP = warmP || navigator.mediaDevices.getUserMedia({ audio: true }).then(st => {
      warmP = null;
      if (current !== 'chat' || $('call').classList.contains('open')) { st.getTracks().forEach(t => t.stop()); return null; }
      warm = st; if (!isRecording()) micIdle(); return st;
    }, () => { warmP = null; return null; });
  }
  window.addEventListener('screen', e => {
    if (e.detail !== 'chat') return micRelease();
    try { navigator.permissions && navigator.permissions.query({ name: 'microphone' }).then(p => { if (p.state === 'granted') micWarm(); }, () => {}); } catch {}
  });
  async function startRec() {
    $('phone').classList.add('recording'); $('phone').classList.remove('rec-locked'); $('recBar').style.removeProperty('--slide'); $('recBar').style.removeProperty('--slk');
    recStart = Date.now(); $('recTime').textContent = '0:00';
    recSignal('voice'); let sig = Date.now();
    recTimer = setInterval(() => { $('recTime').textContent = mmss((Date.now() - recStart) / 1000); if (Date.now() - sig > 2500) { sig = Date.now(); recSignal('voice'); } }, 250);
    sendBtn.innerHTML = icon('send'); sendBtn.classList.add('is-send', 'rec');
    chunks = []; rec = null;
    try {
      stream = warmLive() ? warm : await micWarm();
      if (!stream) throw new Error('mic');
      if (!isRecording()) return;   // отпустили, пока включался микрофон
      clearTimeout(warmT);
      rec = new MediaRecorder(stream);
      rec.ondataavailable = e => chunks.push(e.data);
      rec.start(); recStart = Date.now();   // время — с настоящего начала записи
    } catch { rec = null; }
  }
  function stopRec(send) {
    clearInterval(recTimer);
    if (!send) recSignal('stop'); else recChat = null;   // после отправки сервер снимет «записывает» сам
    $('phone').classList.remove('recording', 'rec-locked', 'rec-pull'); sendBtn.classList.remove('rec'); holdRec = null;
    const dur = Math.max(1, Math.round((Date.now() - recStart) / 1000));
    const finish = src => {
      if (send && isSrv()) {
        if (!chunks.length) toast('Нет доступа к микрофону');
        else { const blob = new Blob(chunks, { type: rec.mimeType }), ext = /mp4|m4a/.test(rec.mimeType) ? 'm4a' : /ogg/.test(rec.mimeType) ? 'ogg' : 'webm';
          srvSend(active, { me: true, type: 'voice', dur, bars: wave(28), src }, { type: 'voice', duration: dur }, { file: blob, name: 'voice.' + ext }); }
      } else if (send) push({ me: true, type: 'voice', dur, bars: wave(28), src });
      syncSend();
    };
    if (rec && rec.state !== 'inactive') {
      rec.onstop = () => { micIdle(); finish(chunks.length ? URL.createObjectURL(new Blob(chunks, { type: rec.mimeType })) : null); };
      rec.stop();
    } else finish(null);
  }
  const isRecording = () => $('phone').classList.contains('recording');
  /* Голосовое как в iMessage: нажал и держишь микрофон — идёт запись, отпустил — отправилось.
     Чтобы не держать: не отпуская, потянуть палец вверх к замку — запись закрепляется, дальше отправка кнопкой ➤ или удаление корзиной.
     Совсем короткое касание (меньше 0,4 с) записью не считается. */
  let holdRec = null, lockedNow = false;   // lockedNow: «клик» сразу после закрепления записи — не отправка
  sendBtn.addEventListener('pointerdown', e => {
    lockedNow = false;
    if (input.value.trim() || isRecording() || (e.pointerType === 'mouse' && e.button)) return;
    e.preventDefault();
    try { sendBtn.setPointerCapture(e.pointerId); } catch {}
    holdRec = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now() };
    window.hkHaptic && window.hkHaptic('medium');
    startRec();
  });
  sendBtn.addEventListener('pointermove', e => {
    if (!holdRec || e.pointerId !== holdRec.id) return;
    const up = Math.max(0, holdRec.y - e.clientY), left = Math.max(0, holdRec.x - e.clientX);
    /* потянул влево — отмена: подсказка едет за пальцем, дальше 110 px запись удаляется */
    $('recBar').style.setProperty('--slide', Math.min(left, 110) + 'px'); $('recBar').style.setProperty('--slk', (Math.min(left, 110) / 110).toFixed(2));
    if (left > up && left >= 110) {
      holdRec = null; stopRec(false); $('recBar').style.removeProperty('--slide'); $('recBar').style.removeProperty('--slk');
      window.hkHaptic && window.hkHaptic('warning'); toast('Запись удалена');
      return;
    }
    if (left > up) { $('phone').classList.remove('rec-pull'); $('recLock').style.setProperty('--pull', '0'); return; }
    $('recLock').style.setProperty('--pull', Math.min(1, up / 70).toFixed(2));
    $('phone').classList.toggle('rec-pull', up > 6);
    if (up >= 70) {   // дотянул до замка — запись без рук
      holdRec = null; lockedNow = true; $('phone').classList.add('rec-locked'); $('phone').classList.remove('rec-pull');
      window.hkHaptic && window.hkHaptic('success');
    }
  });
  const holdEnd = e => {
    if (!holdRec || e.pointerId !== holdRec.id) return;
    const short = Date.now() - holdRec.t < 400; holdRec = null;
    if (!isRecording()) return;
    if (short) { stopRec(false); toast('Удерживайте микрофон, чтобы записать'); return; }
    stopRec(true);
  };
  sendBtn.addEventListener('pointerup', holdEnd); sendBtn.addEventListener('pointercancel', holdEnd);
  sendBtn.addEventListener('click', () => {
    if (lockedNow) { lockedNow = false; return; }
    if (isRecording()) { if ($('phone').classList.contains('rec-locked')) stopRec(true); return; }
    if (input.value.trim()) return sendText();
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
    // Включил чужое голосовое впервые — собеседник увидит «Прослушано».
    if (!m.me && !m.heard && realId(m) && active.sid) { m.heard = true; el.querySelector('.v-new')?.remove(); srvApi('POST', `/app/chats/${active.sid}/messages/${m.id}/listened`, {}).catch(() => {}); }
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
  const GALLERY = [];
  const RECENT = [];
  let attTab = 'gallery', docFilter = 'all', selected = [], myPos = null;

  function openSheet(tab = 'gallery') {
    sheet.classList.add('open'); $('attBackdrop').classList.add('open'); sheet.classList.toggle('docs-only', tab === 'mydocs');
    selected = []; $('attCaption').value = ''; setAttTab(tab);
    if (window.loadMyDocs) window.loadMyDocs();
    galleryLoad().then(() => { if (attTab === 'gallery' && sheet.classList.contains('open')) { renderGallery(); syncSel(); } });
  }
  function closeSheet() { camTileOff(); sheet.classList.remove('open'); $('attBackdrop').classList.remove('open'); selected = []; syncSel(); }

  function setAttTab(tab) {
    attTab = tab;
    sheet.querySelectorAll('[data-tab-att]').forEach(b => b.classList.toggle('on', b.dataset.tabAtt === tab));
    sheet.querySelectorAll('.att-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === tab));
    const t = { gallery: ['Недавние', ''], mydocs: ['Мои документы', 'Снимки, фото и файлы'], file: ['Файл', 'Отправка документов'], geo: ['Локация', 'Поделиться местоположением'] }[tab];
    $('attTitle').innerHTML = esc(t[0]) + (tab === 'gallery' ? icon('chevd') : ''); $('attSub').textContent = t[1];
    sheet.classList.toggle('on-gallery', tab === 'gallery');
    $('attDevice').style.visibility = tab === 'geo' || tab === 'gallery' ? 'hidden' : 'visible';
    $('attDevice').setAttribute('aria-label', tab === 'mydocs' ? 'Добавить документ' : 'Добавить с устройства');
    if (tab === 'gallery') camTileOn(); else camTileOff();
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
  /* Галерея — как в Telegram: плитка 3 в ряд встык, слева живая камера на две клетки, дальше «Недавние».
     Веб-приложению iPhone не открывает медиатеку целиком, поэтому «Недавние» — фото и видео, которые выбирали или
     снимали в HealKap: они хранятся на этом телефоне (IndexedDB, отдельно для каждого аккаунта, до 60 последних).
     «Все фото» и заголовок «Недавние ⌄» открывают системный выбор; выбранное встаёт в начало плитки уже отмеченным. */
  function renderGallery() {
    $('attGrid').innerHTML =
      `<button class="ag-cam ag-live${camLive && camLive.s ? ' on' : ''}" data-pick="camera-shot" aria-label="Камера"><video muted playsinline autoplay></video>${icon('camera')}</button>` +
      `<button class="ag-cam" data-pick="library">${icon('image')}<small>Все фото</small></button>` +
      GALLERY.map((g, i) => `<button class="ag-item${selIdx('g', i) >= 0 ? ' picked' : ''}" data-sel="g:${i}">
        ${g.kind === 'video' ? `<video src="${g.src}#t=0.1" muted playsinline preload="metadata"></video><span class="ag-dur">${icon('playf')}${g.dur ? ' ' + mmss(g.dur) : ''}</span>` : `<img src="${g.src}" alt="" loading="lazy">`}${check(['g', i])}</button>`).join('');
    camTileAttach();
  }
  // Владелец «Недавних»: номер аккаунта, а не ник. Ник меняется и может достаться другому человеку.
  const gAcct = () => srvLogged() && window.HK_UID ? '#' + window.HK_UID : '';
  let gDB = null, gLoad = null, gLoadAcct = null;
  const gdb = () => gDB || (gDB = new Promise((ok, no) => {
    const r = indexedDB.open('hk-gallery', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const gStore = mode => gdb().then(db => db.transaction('items', mode).objectStore('items'));
  // Прежний ник этого аккаунта на устройстве: e2ee.js хранит его под 'at|номер' и записывает только после проверки ключом.
  // Одного совпадения ника мало: на общем телефоне под ним могли остаться фото другого человека.
  async function gOldNick(acct) {
    if (!['ready', 'restore'].includes(await E2.init())) return null;
    const db = await new Promise((ok, no) => { const r = indexedDB.open('hk-e2ee'); r.onupgradeneeded = () => r.transaction.abort(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    try {
      const v = await new Promise((ok, no) => { const r = db.transaction('keys', 'readonly').objectStore('keys').get('at|' + acct.slice(1)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      return String(v || '').startsWith('@') ? v : null;
    } finally { db.close(); }
  }
  const gPut = rows => rows.sort((x, y) => y.ts - x.ts).slice(0, Math.max(0, 60 - GALLERY.length)).forEach(x =>
    GALLERY.push({ id: x.id, src: URL.createObjectURL(x.file), kind: x.kind, file: x.file, name: x.name || x.file.name || 'photo' }));
  // Фото, сохранённые под ником до этого, переписать на номер аккаунта и показать после новых.
  async function gAdopt(acct, rows) {
    if (!acct || !rows.length) return;
    const nick = await gOldNick(acct), mine = nick ? rows.filter(x => x.acct === nick) : [];
    if (!mine.length || gAcct() !== acct || gLoadAcct !== acct) return;
    const st = await gStore('readwrite'); mine.forEach(x => st.put({ ...x, acct }));
    gPut(mine); galleryDurs();
    if (attTab === 'gallery' && sheet.classList.contains('open')) { renderGallery(); syncSel(); }
  }
  function galleryDurs() {
    GALLERY.forEach(g => { if (g.kind === 'video' && g.dur == null) { g.dur = 0; const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => { g.dur = Math.round(v.duration) || 0; if (attTab === 'gallery' && sheet.classList.contains('open')) { renderGallery(); syncSel(); } }; v.src = g.src; } });
  }
  function galleryLoad() {
    const acct = gAcct();
    if (gLoad && gLoadAcct === acct) return gLoad;
    if (gLoadAcct !== null && gLoadAcct !== acct) { GALLERY.splice(0).forEach(g => URL.revokeObjectURL(g.src)); selected = selected.filter(x => x.src !== 'g'); }
    gLoadAcct = acct;
    return gLoad = gStore('readonly').then(st => new Promise(ok => { const r = st.getAll(); r.onsuccess = () => ok(r.result || []); r.onerror = () => ok([]); }))
      .then(rows => {
        if (!acct || gLoadAcct !== acct) return;
        gPut(rows.filter(x => x.acct === acct && x.file)); galleryDurs();
        gAdopt(acct, rows.filter(x => String(x.acct).startsWith('@') && x.file)).catch(() => {});
      }).catch(() => {});
  }
  function galleryAdd(files) {
    const add = [...files].filter(f => /^(image|video)\//.test(f.type)); if (!add.length) return;
    galleryLoad().then(() => {
      // новые — в начало плитки и сразу отмечены; номера прежних отметок сдвигаются на число новых
      selected = selected.map(x => x.src === 'g' ? { ...x, key: x.key + add.length } : x);
      const items = add.map(f => ({ src: URL.createObjectURL(f), kind: f.type.startsWith('video') ? 'video' : 'photo', file: f, name: f.name }));
      GALLERY.unshift(...items);
      add.forEach((_, i) => selected.push({ src: 'g', key: i }));
      const acct = gAcct(), ts = Date.now();
      if (acct) gStore('readwrite').then(st => items.forEach((g, i) => { const r = st.add({ acct, ts: ts - i, kind: g.kind, name: g.name, file: g.file }); r.onsuccess = () => { g.id = r.result; }; })).catch(() => {});
      while (GALLERY.length > 60) { const g = GALLERY.pop(); URL.revokeObjectURL(g.src); if (g.id != null) gStore('readwrite').then(st => st.delete(g.id)).catch(() => {}); }
      selected = selected.filter(x => x.src !== 'g' || x.key < GALLERY.length);
      galleryDurs(); renderGallery(); syncSel();
    });
  }
  /* живая камера в первой клетке — только если доступ к камере уже разрешён (иначе без запроса, просто значок) */
  let camLive = null;
  async function camTileOn() {
    if (camLive || !navigator.mediaDevices || $('call').classList.contains('open')) return;
    const tok = camLive = {};
    try { const st = await navigator.permissions.query({ name: 'camera' }); if (st.state !== 'granted') throw 0;
      const s2 = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 640 } }, audio: false });
      if (camLive !== tok || attTab !== 'gallery' || !sheet.classList.contains('open')) { s2.getTracks().forEach(t => t.stop()); if (camLive === tok) camLive = null; return; }
      tok.s = s2; camTileAttach();
    } catch { if (camLive === tok) camLive = null; }
  }
  function camTileAttach() {
    const el = $('attGrid').querySelector('.ag-live'); if (!el) return;
    const v = el.querySelector('video'), s2 = camLive && camLive.s;
    el.classList.toggle('on', !!s2);
    if (s2 && v.srcObject !== s2) { v.srcObject = s2; v.play().catch(() => {}); }
  }
  function camTileOff() { if (camLive && camLive.s) camLive.s.getTracks().forEach(t => t.stop()); camLive = null; const v = $('attGrid').querySelector('.ag-live video'); if (v) v.srcObject = null; camTileAttach(); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) camTileOff(); else if (sheet.classList.contains('open') && attTab === 'gallery') camTileOn(); });
  function renderDocs() {
    const f = [['all', 'Все'], ['xray', 'Рентген'], ['photo', 'Фото'], ['file', 'Файлы']];
    $('docChips').innerHTML = f.map(([k, l]) => `<button class="chip glass${docFilter === k ? ' on' : ''}" data-docf="${k}">${l}<small>${k === 'all' ? MYDOCS.length : MYDOCS.filter(d => d.kind === k).length}</small></button>`).join('');
    segSync($('docChips'), '.chip');
    const list = MYDOCS.map((d, i) => ({ d, i })).filter(({ d }) => docFilter === 'all' || d.kind === docFilter);
    $('attDocs').innerHTML = !list.length ? window.docsEmpty(docFilter) :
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
  const PLACES = [];
  function renderGeo() {
    const pos = myPos || { lat: 40.1792, lng: 44.4991 };
    $('attMap').innerHTML = mapTiles(pos.lat, pos.lng);
    $('geoAcc').textContent = myPos ? `Точность ${Math.round(myPos.acc || 20)} м` : 'Определяем…';
    $('geoPlaces').innerHTML = PLACES.map((p, i) => `<button class="att-row" data-place="${i}"><span class="ar-ico" style="--c:#E70D0D">${icon('pin')}</span><span><b>${p.name}</b><small>${p.addr}</small></span></button>`).join('');
    if (!myPos && navigator.geolocation) navigator.geolocation.getCurrentPosition(
      p => { myPos = { lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5), acc: p.coords.accuracy, real: true }; if (attTab === 'geo') renderGeo(); },
      () => { myPos = { lat: 40.1792, lng: 44.4991, acc: 30 }; if (attTab === 'geo') { renderGeo(); $('geoAcc').textContent = 'Доступ к геопозиции запрещён'; } },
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
  async function sendSelected() {
    const cap = $('attCaption').value.trim();
    if (isSrv()) {
      const c = active, items = selected.map(({ src, key }) => src === 'g' ? GALLERY[key] : src === 'd' ? MYDOCS[key] : key); closeSheet();   // сами файлы, а не номера: список документов может обновиться
      for (const it of items) {
        const name = (it && it.name) || 'file';
        if (it && it.file) { srvSendFile(c, it.file, it.kind === 'video' ? 'video' : 'photo', name); continue; }
        if (!it || !(it.enc || it.url)) { toast('Файл «' + name + '» недоступен для отправки'); continue; }
        try { const b = await window.myDocBlob(it); srvSendFile(c, b, b.type.startsWith('image') ? 'photo' : b.type.startsWith('video') ? 'video' : 'doc', name); }
        catch (e) { toast(it.enc && !(e instanceof TypeError) && !/^http_/.test(e.message) ? 'Документ «' + name + '» зашифрован и не открылся на этом устройстве' : 'Не удалось прочитать файл'); }
      }
      if (cap) srvSend(c, { me: true, type: 'text', text: cap }, { type: 'text', body: cap });
      return;
    }
    selected.forEach(({ src, key }) => {
      if (src === 'g') { const g = GALLERY[key]; push(g.kind === 'video' ? (g.file ? { me: true, type: 'video', src: g.src } : { me: true, type: 'video', poster: g.src, dur: g.dur }) : { me: true, type: 'photo', src: g.src }); }
      if (src === 'd') { const d = MYDOCS[key];
        push(d.src ? { me: true, type: 'photo', src: d.src, label: d.name, tag: kindLabel[d.kind] } : { me: true, type: 'doc', name: d.name, size: d.size, tag: 'Мои документы' }); }
      if (src === 'u') { const d = key; push(d.src ? { me: true, type: d.isVideo ? 'video' : 'photo', src: d.src } : { me: true, type: 'doc', name: d.name, size: d.size, url: d.url }); }
    });
    if (cap) push({ me: true, type: 'text', text: cap });
    closeSheet();
  }

  /* Скрепка: всплывающее меню из двух кнопок. «Фото» сразу открывает системную галерею (выбранное уходит в чат),
     «Документы» открывает «Мои документы». Плитки галереи нет: веб-приложению iPhone медиатека недоступна. */
  const attPop = document.createElement('div');
  attPop.className = 'att-pop'; attPop.id = 'attPop'; attPop.hidden = true; attPop.setAttribute('role', 'menu');
  attPop.innerHTML = `<button type="button" role="menuitem" data-att-pop="photo">${icon('image')}<span>Фото</span></button>` +
    `<button type="button" role="menuitem" data-att-pop="docs">${icon('folder')}<span>Документы</span></button>`;
  document.body.append(attPop);
  const popClose = () => { attPop.hidden = true; $('attachBtn').classList.remove('on'); };
  const popOpen = () => {
    const r = $('attachBtn').getBoundingClientRect();
    attPop.style.left = Math.max(8, r.left) + 'px';
    attPop.style.bottom = (window.innerHeight - r.top + 10) + 'px';
    attPop.hidden = false; $('attachBtn').classList.add('on');
  };
  $('attachBtn').addEventListener('click', e => {
    e.stopPropagation();
    if (sheet.classList.contains('open')) return closeSheet();
    attPop.hidden ? popOpen() : popClose();
  });
  attPop.addEventListener('click', e => {
    const b = e.target.closest('[data-att-pop]'); if (!b) return;
    e.stopPropagation(); popClose();
    if (b.dataset.attPop === 'photo') $('fileMedia').click();
    else openSheet('mydocs');
  });
  document.addEventListener('click', e => { if (!attPop.hidden && !attPop.contains(e.target)) popClose(); });
  $('messages').addEventListener('scroll', () => { if (!attPop.hidden) popClose(); }, { passive: true });   // только прокрутка переписки: бегущие капсулы ленты крутятся сами
  addEventListener('resize', () => { if (!attPop.hidden) popClose(); });
  $('attClose').addEventListener('click', closeSheet);
  $('attBackdrop').addEventListener('click', closeSheet);
  $('attSendBtn').addEventListener('click', sendSelected);
  $('attCaption').addEventListener('keydown', e => { if (e.key === 'Enter') sendSelected(); });
  $('attDevice').addEventListener('click', () => $({ gallery: 'fileMedia', mydocs: 'fileUpload', file: 'fileDoc' }[attTab] || 'fileMedia').click());   // «+»: добавить с устройства — в текущую вкладку
  sheet.addEventListener('click', e => {
    const t = e.target.closest('[data-tab-att]'); if (t) return setAttTab(t.dataset.tabAtt);
    if (attTab === 'gallery' && e.target.closest('.att-title')) return $('fileMedia').click();   // «Недавние ⌄» — системный выбор фото
    const s = e.target.closest('[data-sel]');
    if (s) { const [k, i] = s.dataset.sel.split(':'), j = selIdx(k, +i); j >= 0 ? selected.splice(j, 1) : selected.push({ src: k, key: +i }); return syncSel(); }
    const f = e.target.closest('[data-docf]'); if (f) { docFilter = f.dataset.docf; return renderDocs(), syncSel(); }
    const pk = e.target.closest('[data-pick]');
    if (pk) { const k = pk.dataset.pick;
      if (k === 'camera' || k === 'library') $('fileMedia').click();
      if (k === 'camera-shot') { camTileOff(); $('fileCamera').click(); }
      if (k === 'doc') $('fileDoc').click();
      if (k === 'media-file') $('fileMediaDoc').click();
      return; }
    const r = e.target.closest('[data-recent]'); if (r) { const f2 = RECENT[+r.dataset.recent]; if (isSrv()) return toast('Выберите файл заново: «Файл» → на устройстве'); push({ me: true, type: 'doc', name: f2.name, size: f2.size }); return closeSheet(); }
    const pl = e.target.closest('[data-place]'); if (pl) { const p2 = PLACES[+pl.dataset.place]; push({ me: true, type: 'geo', lat: p2.lat, lng: p2.lng, label: `${p2.name}, ${p2.addr}` }); return closeSheet(); }
    if (e.target.closest('#geoSend')) { const p3 = myPos || { lat: 40.1792, lng: 44.4991 };
      push({ me: true, type: 'geo', live: true, lat: p3.lat, lng: p3.lng, label: p3.real ? `${p3.lat.toFixed(4)}, ${p3.lng.toFixed(4)}` : 'Моя геопозиция' }); return closeSheet(); }
  });

  /* device pickers */
  $('fileCamera').addEventListener('change', e => { galleryAdd(e.target.files); e.target.value = ''; });
  $('fileMedia').addEventListener('change', e => {
    if (sheet.classList.contains('open') && attTab === 'gallery') { galleryAdd(e.target.files); e.target.value = ''; return; }   // из галереи — в плитку, отправка кнопкой
    if (isSrv()) { [...e.target.files].forEach(f => srvSendFile(active, f, f.type.startsWith('video') ? 'video' : 'photo')); e.target.value = ''; return closeSheet(); }
    [...e.target.files].forEach(f => push({ me: true, type: f.type.startsWith('video') ? 'video' : 'photo', src: URL.createObjectURL(f) }));
    e.target.value = ''; closeSheet();
  });
  $('fileMediaDoc').addEventListener('change', e => { const f = e.target.files[0]; if (f && isSrv()) { srvSendFile(active, f, 'doc'); e.target.value = ''; return closeSheet(); } if (f) push({ me: true, type: 'doc', name: f.name, size: f.size, url: URL.createObjectURL(f) }); e.target.value = ''; closeSheet(); });
  $('fileDoc').addEventListener('change', e => { const f = e.target.files[0]; if (f && isSrv()) { srvSendFile(active, f, 'doc'); e.target.value = ''; return closeSheet(); } if (f) { push({ me: true, type: 'doc', name: f.name, size: f.size, url: URL.createObjectURL(f) }); RECENT.unshift({ name: f.name, size: f.size, date: 'сейчас' }); } e.target.value = ''; closeSheet(); });
  $('fileUpload').addEventListener('change', async e => {
    const files = [...e.target.files]; if (!files.length) return;
    e.target.value = ''; docFilter = 'all';
    selected = selected.filter(x => x.src !== 'd'); syncSel();   // список обновится с сервера — номера документов сдвинутся
    toast('Загружаем в «Мои документы»…');
    const ok = await window.uploadMyDocs(files);
    toast(ok ? 'Документ добавлен в «Мои документы»' : 'Не удалось добавить: подходят фото, PDF и документы до 15 МБ');
  });
  window.attDocsSync = () => { if (sheet.classList.contains('open') && attTab === 'mydocs') { renderDocs(); syncSel(); } };

  /* ---------- calls ---------- */
  const call = $('call');
  const tone = (k) => { try { window.hkCallTone && window.hkCallTone[k](); } catch {} };   // гудки и мелодия звонка (callsound.js)
  let callTimer = null, callStart = 0, callStream = null, callVideo = false, callDoc = null, connectT = null;
  // Ограничения звонка: вызов звонит не дольше минуты, разговор длится не больше часа — потом нужно перезвонить.
  const RING_MS = 60000, MAX_MS = 3600000, LIMIT_MSG = 'Звонок длился 1 час. Перезвоните, чтобы продолжить';
  // Секундомер разговора; через час звонок завершается сам.
  function callTick(onLimit) {
    return setInterval(() => {
      const t = Date.now() - callStart;
      if (callStart && t >= MAX_MS) { clearInterval(callTimer); toast(LIMIT_MSG); return onLimit(); }
      $('callState').textContent = mmss(t / 1000);
    }, 500);
  }
  /* Звук собеседника. Отдельный <audio> (видео собеседника без звука, чтобы окна можно было менять местами).
     Поток создаётся в момент нажатия «Позвонить»/«Ответить»: iPhone разрешает звук только элементу, включённому касанием. */
  let remoteMS = null, camFacing = 'user';
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function remotePlay() { const a = $('callAudio'), v = $('callRemote'); if (a.srcObject && a.paused) a.play().catch(() => {}); if (v.srcObject && v.paused) v.play().catch(() => {}); }
  function remoteReset() {
    remoteMS = new MediaStream();
    const a = $('callAudio'), v = $('callRemote'); v.muted = true;
    a.srcObject = remoteMS; v.srcObject = remoteMS; a.play().catch(() => {}); v.play().catch(() => {});
  }
  function remoteTrack(t) {
    if (!remoteMS) remoteReset();
    if (!remoteMS.getTracks().includes(t)) remoteMS.addTrack(t);
    // Пересоздаём источник у элемента, к которому пришла дорожка: так Safari точно начинает её играть.
    const el = $(t.kind === 'audio' ? 'callAudio' : 'callRemote'); el.srcObject = null; el.srcObject = remoteMS; el.play().catch(() => {});
    if (t.kind === 'audio') t.addEventListener('unmute', remotePlay);
  }
  function remoteStop() { remoteMS = null; $('callAudio').srcObject = null; $('callRemote').srcObject = null; }
  // Перед звонком: передняя камера, видеозвонок — на громкой связи, аудиозвонок — как у телефона, без неё.
  function callPrep(video) {
    camFacing = 'user'; call.classList.remove('rear', 'swap', 'ui-hidden');
    call.querySelector('[data-call=speaker]').classList.toggle('active', !!video);
    if (video && !IOS) setSpeaker(true, true);
  }
  const curPc = () => UC.pc || HKC.pc;
  const videoSender = pc => pc.getTransceivers().find(t => (t.sender.track && t.sender.track.kind === 'video') || (t.receiver.track && t.receiver.track.kind === 'video'))?.sender;
  // Громкая связь. Где браузер умеет выбирать вывод звука (Android, компьютер) — выбираем динамик или разговорный динамик.
  // На iPhone выбор вывода браузерам закрыт; помогает только заново включить микрофон: iOS при этом выводит звук на громкий динамик.
  async function setSpeaker(on, quiet) {
    const b = call.querySelector('[data-call=speaker]'); b.classList.toggle('active', on);
    if (!quiet) window.hkHaptic && window.hkHaptic('select');
    const a = $('callAudio');
    try {
      if (a.setSinkId && navigator.mediaDevices.enumerateDevices) {
        const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
        const spk = outs.find(d => /speaker|динамик|громк/i.test(d.label)), ear = outs.find(d => /receiver|earpiece|handset|разговор|телефон/i.test(d.label));
        const dev = on ? spk : ear || outs.find(d => d.deviceId === 'default');
        if (dev && outs.length > 1) { await a.setSinkId(dev.deviceId); remotePlay(); return; }
      }
    } catch {}
    if (IOS && on) { await recaptureMic(); return; }
    if (!quiet && !IOS) toast('На этом устройстве звук выводится туда, куда выбрано в системе');
  }
  async function recaptureMic() {
    const pc = curPc(); if (!pc || !callStream) return;
    const old = callStream.getAudioTracks()[0], sender = pc.getSenders().find(s => s.track && s.track.kind === 'audio');
    if (!sender) return;
    let t; try { t = (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0]; } catch { return; }
    if (curPc() !== pc) { t.stop(); return; }
    t.enabled = !call.querySelector('[data-call=mute]').classList.contains('active');
    try { await sender.replaceTrack(t); } catch { t.stop(); return; }
    if (old) { callStream.removeTrack(old); old.stop(); }
    callStream.addTrack(t);
    const a = $('callAudio'); a.srcObject = null; a.srcObject = remoteMS; remotePlay();
  }
  // Передняя ↔ задняя камера во время видеозвонка.
  let flipping = false;
  async function flipCam() {
    const old = callStream && callStream.getVideoTracks()[0]; if (!old || flipping) return;
    flipping = true; window.hkHaptic && window.hkHaptic('light');
    const next = camFacing === 'user' ? 'environment' : 'user', pc = curPc();
    const get = () => navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: next } } }).catch(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: next } }));
    let t;
    try { t = (await get()).getVideoTracks()[0]; }
    catch { old.stop(); try { t = (await get()).getVideoTracks()[0]; } catch { flipping = false; return toast('Не удалось сменить камеру'); } }   // iPhone: две камеры сразу не открыть
    try {
      if (pc) { const s = videoSender(pc); if (s) await s.replaceTrack(t); }
      callStream.removeTrack(old); old.stop(); callStream.addTrack(t);
      t.enabled = true; camFacing = next;
      const sv = $('callSelf'); sv.srcObject = null; sv.srcObject = callStream; sv.play().catch(() => {});
      call.classList.toggle('rear', next === 'environment');
    } catch { t.stop(); toast('Не удалось сменить камеру'); }
    flipping = false;
  }
  async function startCall(d, video) {
    if (d && d.uid && srvLogged()) return ucStart(d, video);
    callDoc = d; callVideo = video;
    $('callAva').innerHTML = avaHTML(d);
    $('callBg').innerHTML = avaHTML(d);
    $('callName').innerHTML = d.org ? d.full : (d.short || d.full);   // имя уже экранировано (app.js, loadDirectory)
    $('callState').textContent = video ? 'Видеовызов…' : 'Вызов…';
    call.classList.toggle('video', video);
    call.querySelectorAll('.ca').forEach(b => b.classList.remove('off', 'active'));
    call.querySelector('[data-call=cam]').classList.toggle('active', !!video);
    call.querySelector('[data-call=mute] use').setAttribute('href', '#i-c-mic');
    call.classList.add('open'); call.setAttribute('aria-hidden', 'false');
    tone('ringback');
    if (video) {
      try {
        callStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        $('callSelf').srcObject = callStream; call.classList.add('has-self');
      } catch { call.classList.remove('has-self'); }
    }
    connectT = setTimeout(() => {
      tone('stop'); callStart = Date.now(); call.classList.add('connected');
      callTimer = callTick(() => endCall());
      $('callState').textContent = '0:00';
    }, 7400);   // два гудка, затем соединение
  }
  function endCall() {
    clearTimeout(connectT); clearInterval(callTimer); tone('end');
    const dur = callStart ? Math.round((Date.now() - callStart) / 1000) : 0;
    callStream?.getTracks().forEach(t => t.stop()); callStream = null; $('callSelf').srcObject = null;
    call.classList.remove('open', 'connected', 'has-self', 'video'); call.setAttribute('aria-hidden', 'true');
    let c = callDoc.uid ? chatOf('u:' + callDoc.uid) || chatOf(callDoc.id) : chatOf(callDoc.id);
    if (!c) { c = { doc: callDoc.uid && srvLogged() ? 'u:' + callDoc.uid : callDoc.id, online: true, unread: 0, msgs: [] }; chats.push(c); }
    c.msgs.push({ me: true, type: 'call', video: callVideo, dur, t: new Date() });
    callStart = 0;
    if (active === c && current === 'chat') renderChat();
    renderList();
  }
  /* Картинка в картинке: потянуть звонок вниз — он сворачивается в маленькое окно поверх приложения
     (собеседник, в углу — я), и приложением можно пользоваться. Касание окна разворачивает звонок, окно можно перетаскивать. */
  /* Картинка в картинке: свернули приложение во время видеозвонка — видео собеседника остаётся окном поверх рабочего стола.
     iPhone сам переводит видео в такое окно при сворачивании (autopictureinpicture), где браузер это умеет; кнопка в углу
     экрана звонка делает это вручную. Звонок закончился — окно закрывается. */
  const pipVid = () => $('callRemote');
  const pipCan = () => { const v = pipVid(); return !!(v && ((document.pictureInPictureEnabled && v.requestPictureInPicture) || (v.webkitSupportsPresentationMode && v.webkitSupportsPresentationMode('picture-in-picture')))); };
  async function pipOn() {
    const v = pipVid(); if (!v || !v.srcObject || !call.classList.contains('remote-video')) return;
    try { v.autoPictureInPicture = true; } catch {}
    try {
      if (document.pictureInPictureEnabled && v.requestPictureInPicture) { if (document.pictureInPictureElement !== v) await v.requestPictureInPicture(); }
      else if (v.webkitSetPresentationMode) v.webkitSetPresentationMode('picture-in-picture');
    } catch {}
  }
  function pipOff() {
    const v = pipVid();
    try { if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {}); } catch {}
    try { if (v && v.webkitPresentationMode === 'picture-in-picture') v.webkitSetPresentationMode('inline'); } catch {}
  }
  if (pipCan()) document.documentElement.classList.add('can-pip');
  // Сворачивание приложения во время видеозвонка — попытка перейти в «картинку в картинке» (если система разрешит без касания).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && call.classList.contains('connected') && call.classList.contains('remote-video')) pipOn();
  });
  // Закрытие звонка: окно «картинка в картинке» убираем, маленькое окно возвращаем в угол по умолчанию.
  new MutationObserver(() => {
    if (!call.classList.contains('open')) { pipOff(); delete call.dataset.pip; if (call.classList.contains('self-live')) call.classList.remove('self-live'); }   // снимать только если есть: иначе наблюдатель зациклится
    else micRelease();   // звонок открыт: микрофон, который держали для голосовых, освобождаем
  }).observe(call, { attributes: true, attributeFilter: ['class'] });
  let drag = null, dragMoved = false;
  const cssPx = k => parseFloat(call.style.getPropertyValue(k)) || 0;
  function callMini(on) {
    call.classList.remove('swap', 'ui-hidden');
    if (on) { call.style.setProperty('--mx', '0px'); call.style.setProperty('--my', '0px'); }
    call.classList.toggle('mini', on);
    window.hkHaptic && window.hkHaptic(on ? 'light' : 'select');
    remotePlay();
  }
  // Окно прилипает к ближайшему краю, по высоте — в пределах экрана.
  function miniSnap() {
    const P = call.offsetParent ? call.offsetParent.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight, bottom: innerHeight };
    const r = call.getBoundingClientRect(), my = cssPx('--my'), top0 = r.top - my;
    const left = r.left + r.width / 2 < P.left + P.width / 2;
    call.style.setProperty('--mx', (left ? -(P.width - r.width - 24) : 0) + 'px');
    call.style.setProperty('--my', Math.min(Math.max(my, P.top + 40 - top0), P.bottom - 120 - r.height - top0) + 'px');
  }
  // Маленькое окно видео во время разговора (своё или, после смены местами, собеседника) двигается пальцем
  // и прилипает к ближайшему углу экрана, как в FaceTime. Угол запоминается до конца звонка (data-pip у окна звонка).
  const smallVid = () => !call.classList.contains('connected') || call.classList.contains('mini') ? null
    : call.classList.contains('has-self') ? $('callSelf') : null;
  let pipDrag = null;
  function pipSnap(el, e) {
    const C = call.getBoundingClientRect(), r = el.getBoundingClientRect();
    const corner = (r.top + r.height / 2 < C.top + C.height / 2 ? 't' : 'b') + (r.left + r.width / 2 < C.left + C.width / 2 ? 'l' : 'r');
    el.style.transition = 'none'; el.style.translate = '';
    if (corner === 'br') delete call.dataset.pip; else call.dataset.pip = corner;
    const n = el.getBoundingClientRect();   // плавно «доезжает» из места, где отпустили, в угол
    el.style.translate = `${r.left - n.left}px ${r.top - n.top}px`;
    void el.offsetWidth;
    el.style.transition = 'translate .36s cubic-bezier(.22,.7,.3,1)'; el.style.translate = '0px 0px';
    setTimeout(() => { el.style.transition = ''; el.style.translate = ''; }, 360);
    window.hkHaptic && window.hkHaptic('light');
  }
  call.addEventListener('pointerdown', e => {
    dragMoved = false;
    if (!call.classList.contains('open') || call.classList.contains('incoming')) return;
    const sv = smallVid();
    if (sv && e.target === sv) { pipDrag = { el: sv, x: e.clientX, y: e.clientY }; return; }
    const mini = call.classList.contains('mini');
    if (!mini && e.target.closest('[data-call],#callFlip,#callPip')) return;
    drag = { x: e.clientX, y: e.clientY, mini, mx: cssPx('--mx'), my: cssPx('--my') };
  });
  addEventListener('pointermove', e => {
    if (pipDrag) {
      const dx = e.clientX - pipDrag.x, dy = e.clientY - pipDrag.y;
      if (!dragMoved && Math.hypot(dx, dy) < 8) return;
      dragMoved = true; pipDrag.el.style.transition = 'none'; pipDrag.el.style.translate = `${dx}px ${dy}px`;
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!dragMoved && Math.hypot(dx, dy) < 8) return;
    dragMoved = true; call.style.transition = 'none';
    if (drag.mini) { call.style.setProperty('--mx', drag.mx + dx + 'px'); call.style.setProperty('--my', drag.my + dy + 'px'); }
    else if (dy > 0) { call.style.transform = `translateY(${dy * .6}px) scale(${Math.max(.8, 1 - dy / 1400)})`; call.style.borderRadius = Math.min(40, dy / 4) + 'px'; }
  });
  const dragEnd = e => {
    if (pipDrag) { const p = pipDrag; pipDrag = null; if (dragMoved) pipSnap(p.el, e); return; }
    if (!drag) return;
    const d = drag; drag = null; call.style.transition = '';
    if (d.mini) { if (dragMoved) miniSnap(); return; }
    call.style.transform = ''; call.style.borderRadius = '';
    if (dragMoved && e.type === 'pointerup' && e.clientY - d.y > 110) callMini(true);
  };
  addEventListener('pointerup', dragEnd); addEventListener('pointercancel', dragEnd);
  call.addEventListener('click', async e => {
    remotePlay();   // любое касание экрана звонка — ещё одна попытка включить звук собеседника (iPhone)
    if (dragMoved) { dragMoved = false; return; }   // это было перетаскивание, а не касание
    if (call.classList.contains('mini')) return callMini(false);
    if (e.target.closest('#callFlip')) return flipCam();
    if (e.target.closest('#callPip')) return pipOn();
    const b = e.target.closest('[data-call]');
    if (!b) {
      if (!call.classList.contains('connected')) return;
      const vid = call.classList.contains('remote-video') || call.classList.contains('has-self');
      const pip = e.target.closest(call.classList.contains('swap') ? '#callRemote' : '#callSelf');
      // Маленькое окно — поменять местами со своим видео; остальной экран — спрятать или показать кнопки.
      if (pip) return;   // видео собеседника всегда на весь экран: своё окошко местами не меняется, его только двигают
      if (vid || call.classList.contains('ui-hidden')) call.classList.toggle('ui-hidden');
      return;
    }
    const k = b.dataset.call;
    if (k === 'accept') return HKC.id ? hkAccept() : ucAccept();
    if (k === 'end' && call.classList.contains('ended')) return hkHide();
    if (k === 'end') return HKC.id ? hkEnd(HKC.pc ? 'hangup' : 'declined') : UC.id || UC.starting ? ucHang() : endCall();
    if (k === 'mute') { b.classList.toggle('active'); b.querySelector('use').setAttribute('href', b.classList.contains('active') ? '#i-c-mic-off' : '#i-c-mic'); callStream?.getAudioTracks().forEach(t => t.enabled = !b.classList.contains('active')); }
    if (k === 'speaker') return setSpeaker(!b.classList.contains('active'));
    if (k === 'cam' && UC.pc) return ucCam(b);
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
    if (open) { const k = open.dataset.openChat; return openChat(k === 'hk' || k.startsWith('u:') ? k : +k); }
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a === 'chat-profile' && (curDoc || DOCS[0])) openChat((curDoc || DOCS[0]).id);
      if (a === 'call-profile' && (curDoc || DOCS[0])) startCall(curDoc || DOCS[0], false);
      if (a === 'peer-profile' && isHK(active)) return window.openHKPage && window.openHKPage();
      const pd = docOf(active), ct = callTarget(active);
      if (a === 'peer-profile' && !pd && active && active.srv) return peerSheet(active);
      if (['call-audio', 'call-video'].includes(a) && active && (active.request || active.pending || active.blocked)) return toast(ERR[active.blocked ? 'blocked' : 'request_pending']);
      if (['call-audio', 'call-video'].includes(a) && active && active.kind === 'peer' && active.canCall === false) return toast(ERR.calls_off);
      if (!ct && ['call-audio', 'call-video'].includes(a)) return;
      if (!pd && a === 'peer-profile') return;
      if (a === 'call-audio') startCall(ct, false);
      if (a === 'call-video') startCall(ct, true);
      if (a === 'peer-profile') { fillProfile(pd); prev = 'chat'; show('profile'); }
      if (a === 'new-chat') show('search');
      if (a === 'chats') renderList();
    }
    const v = e.target.closest('.voice'); if (v) togglePlay(v);
    const pa = e.target.closest('[data-peer-act]'); if (pa) peerAct(pa.dataset.peerAct);
  });
  window.addEventListener('screen', e => { if (e.detail !== 'chat') { closeSheet(); stopPlay(); if (isRecording()) stopRec(false); } });
  // Сообщения HealKap: при запуске, после входа (открывается лента) и при каждом открытии списка чатов.
  window.addEventListener('screen', e => { if (e.detail === 'chats' || e.detail === 'feed') window.loadHK(); });

  // Новые сообщения HealKap приходят сами: раз в минуту, пока приложение открыто, и сразу при возврате в приложение.
  setInterval(() => { if (document.visibilityState === 'visible') window.loadHK(); }, 60000);
  // Переписка с врачами: открытый чат — раз в 4 секунды, список — раз в 20 секунд.
  // Открытый чат обновляется раз в 2,5 секунды: так «печатает…», новые сообщения и галочки видны почти сразу.
  setInterval(() => { if (document.visibilityState === 'visible' && current === 'chat' && isSrv()) pollActive(); }, 2500);
  // «Печатает…»: пока человек набирает текст, приложение раз в 2,5 секунды сообщает об этом собеседнику.
  let typedAt = 0;
  input.addEventListener('input', () => {
    const c = active; if (!c || !c.srv || !c.sid || !input.value.trim() || Date.now() - typedAt < 2500) return;
    typedAt = Date.now(); srvApi('POST', `/app/chats/${c.sid}/typing`, {}).catch(() => {});
  });
  setInterval(() => { if (document.visibilityState === 'visible') loadChats(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') window.loadHK(); });
  // Нажатие на push-уведомление: открыть то, к чему оно относится (чат, раздел, звонок).
  const openFromPush = async to => {
    if (to === 'call') { await hkCheckCall(); return ucCheck(); }
    if (/^chat:[0-9a-f-]{36}$/.test(to)) return openSidChat(to.slice(5));
    if (to === 'feed') { if (window.show) show('feed'); return; }
    if (window.hkNotifGo && window.hkNotifGo(to)) return;
    if (to !== 'hk') { if (window.hkNotifOpen) window.hkNotifOpen(); return; }
    await loadHK(); if (chatOf('hk')) openChat('hk'); else if (window.show) show('chats');
  };
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'hk-open') openFromPush(e.data.open); });
  { const o = new URLSearchParams(location.search).get('open'); if (o) { history.replaceState(null, '', location.pathname); addEventListener('load', () => setTimeout(() => openFromPush(o), 300)); } }

  /* ---------- Звонок от HealKap ----------
     Владелец звонит из панели. Сервер передаёт только описание соединения; голос и видео идут напрямую (WebRTC). */
  const HKC = { id: null, pc: null, poll: null, taking: false };
  // Звонят все устройства аккаунта. Ответили на одном — на остальных экран звонка закрывается (taking — здесь уже нажали «Ответить»).
  const ELSEWHERE = 'Ответили на другом устройстве';
  const hkLogged = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch { return false; } };
  const gathered = pc => pc.iceGatheringState === 'complete' ? Promise.resolve() : new Promise(res => {
    const t = setTimeout(res, 4000);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
  function hkCallUI(state) {
    $('callAva').innerHTML = avaOf(HK); $('callBg').innerHTML = avaOf(HK);
    $('callName').innerHTML = `HealKap ${badgeOf(null)}`; $('callState').textContent = state;
    call.classList.remove('connected', 'has-self', 'video', 'remote-video', 'swap', 'ui-hidden', 'rear', 'mini');
    call.classList.add('open', 'incoming', 'hk-call'); call.setAttribute('aria-hidden', 'false');
    call.querySelectorAll('.ca').forEach(b => b.classList.remove('off', 'active'));
    call.querySelector('[data-call=end] small').textContent = 'Отклонить';
  }
  async function hkCheckCall() {
    if (!hkLogged() || HKC.id || UC.id || UC.starting || call.classList.contains('open')) return;
    let c; try { const r = await hkApi('GET', '/app/hk/call'); if (!r.ok) return; c = await r.json(); } catch { return; }
    if (!c.id || HKC.id) return;
    Object.assign(HKC, { id: c.id, offer: c.offer, video: c.video, ice: c.iceServers || [] });
    hkCallUI(c.video ? 'Входящий видеозвонок' : 'Входящий звонок');
    try { navigator.vibrate && navigator.vibrate([400, 200, 400]); } catch {}
    tone('ringtone');
    HKC.poll = setInterval(async () => {
      try { const r = await hkApi('GET', `/app/hk/call/${c.id}`); const s = r.ok ? await r.json() : { status: 'ended' }; if (HKC.id !== c.id) return; if (s.status === 'active' && !HKC.pc && !HKC.taking) return hkClose(ELSEWHERE); if (s.status === 'ended') hkClose(s.endReason === 'limit' ? UC_END.limit : HKC.pc ? 'Звонок завершён' : 'Пропущенный звонок'); } catch {}
    }, 2500);
  }
  async function hkAccept() {
    if (!HKC.id || HKC.pc || HKC.taking) return;
    HKC.taking = true;
    remoteReset(); callPrep(!!HKC.video);
    tone('stop'); call.classList.remove('incoming'); $('callState').textContent = 'Соединение…';
    call.querySelector('[data-call=end] small').textContent = 'Завершить';
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: !!HKC.video }); }
    catch { toast('Нет доступа к микрофону'); return hkEnd('failed'); }
    callStream = stream;
    if (HKC.video) { $('callSelf').srcObject = stream; call.classList.add('has-self', 'video'); call.querySelector('[data-call=cam]').classList.add('active'); }
    const pc = HKC.pc = new RTCPeerConnection({ iceServers: HKC.ice });
    stream.getTracks().forEach(t => pc.addTrack(t, stream));
    pc.ontrack = e => {
      remoteTrack(e.track);
      if (e.track.kind === 'video') call.classList.add('remote-video');
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected' && !callStart) {
        callStart = Date.now(); call.classList.add('connected');
        callTimer = callTick(() => hkEnd('limit')); remotePlay();
      }
      if (pc.connectionState === 'failed') { toast('Не удалось соединиться'); hkEnd('failed'); }
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: HKC.offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      const r = await hkApi2('POST', `/app/hk/call/${HKC.id}/answer`, { answer: pc.localDescription.sdp });
      if (!r.ok) hkClose('Звонок завершён');
    } catch { toast('Не удалось соединиться'); hkEnd('failed'); }
  }
  const hkApi2 = (method, url, body) => fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  function hkEnd(reason) {
    if (HKC.id) hkApi2('POST', `/app/hk/call/${HKC.id}/end`, { reason }).catch(() => {});
    hkClose(reason === 'limit' ? UC_END.limit : undefined);
  }
  function hkClose(msg) {
    clearInterval(HKC.poll); clearInterval(callTimer); tone(HKC.id ? 'end' : 'stop');
    try { HKC.pc && HKC.pc.close(); } catch {}
    callStream?.getTracks().forEach(t => t.stop()); callStream = null;
    $('callSelf').srcObject = null; remoteStop();
    Object.assign(HKC, { id: null, pc: null, poll: null, taking: false });
    callStart = 0;
    if (msg) { $('callState').textContent = msg; setTimeout(() => { if (!HKC.id) hkHide(); }, 1200); } else hkHide();
  }
  function hkHide() { call.style.removeProperty('--mx'); call.style.removeProperty('--my'); call.querySelector('[data-call=end] small').textContent = 'Завершить'; call.classList.remove('open', 'connected', 'has-self', 'video', 'incoming', 'hk-call', 'uc-call', 'remote-video', 'swap', 'ui-hidden', 'rear', 'mini', 'ended'); $('callTel').innerHTML = ''; call.setAttribute('aria-hidden', 'true'); }
  // Входящий звонок замечаем сразу после push и раз в несколько секунд, пока приложение открыто.
  setInterval(() => { if (document.visibilityState === 'visible') { hkCheckCall(); ucCheck(); } }, 4000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { hkCheckCall(); ucCheck(); } });
  /* ---------- Звонки между людьми (пациент ↔ врач/медцентр) ----------
     Сервер передаёт только описание соединения и состояние звонка; голос и видео идут напрямую (WebRTC).
     Звонящий и принимающий раз в 1,5 с спрашивают состояние: так замечается ответ, отказ и конец разговора. */
  const UC = { id: null, pc: null, poll: null, dir: null, chat: null, peer: null, video: false, starting: false, taking: false, remote: false };
  const UC_END = { declined: 'Собеседник отклонил ваш вызов', missed: 'Нет ответа', busy: 'Занято', lost: 'Связь прервалась', failed: 'Не удалось соединиться', hangup: 'Звонок завершён', cancelled: 'Звонок отменён', limit: 'Прошёл 1 час, перезвоните' };
  function ucUI(d, state, incoming) {
    $('callAva').innerHTML = avaHTML(d); $('callBg').innerHTML = avaHTML(d);
    $('callName').innerHTML = d.org ? d.full : (d.short || d.full);   // имя уже экранировано
    $('callState').textContent = state; $('callTel').innerHTML = '';
    call.classList.remove('connected', 'has-self', 'self-live', 'video', 'remote-video', 'incoming', 'swap', 'ui-hidden', 'rear', 'mini', 'ended');
    call.classList.add('open', 'uc-call'); call.classList.toggle('incoming', !!incoming); call.setAttribute('aria-hidden', 'false');
    call.querySelectorAll('.ca').forEach(b => b.classList.remove('off', 'active'));
    call.querySelector('[data-call=end] small').textContent = incoming ? 'Отклонить' : 'Завершить';
    call.querySelector('[data-call=mute] use').setAttribute('href', '#i-c-mic');
  }
  // Своё видео на весь экран сразу, как в FaceTime: исходящий — в момент нажатия (камера и микрофон),
  // входящий видеозвонок — как только появился экран (только камера; микрофон включается при ответе).
  // Собеседнику ничего не уходит, пока нет соединения. Закрыли звонок раньше, чем камера включилась, — камера выключается.
  function showSelf(stream) {
    const sv = $('callSelf'); sv.onplaying = () => call.classList.add('self-live');
    sv.srcObject = null; sv.srcObject = stream; sv.play().catch(() => {});
    call.classList.add('has-self', 'video'); call.querySelector('[data-call=cam]').classList.add('active');
  }
  function ucPreview(withAudio) {
    const tok = UC.preTok = (UC.preTok || 0) + 1;
    let p;
    try { p = navigator.mediaDevices.getUserMedia({ audio: !!withAudio, video: { facingMode: camFacing } }); } catch { return Promise.resolve(null); }
    return UC.pre = p.then(st => {
      if (UC.preTok !== tok || !call.classList.contains('open')) { st.getTracks().forEach(t => t.stop()); return null; }
      callStream = st; showSelf(st); return st;
    }, () => null);
  }
  // Соединение и медиапотоки — общие для звонящего и принимающего.
  async function ucMedia(video, ice) {
    let stream = video && UC.pre ? await UC.pre : null;
    UC.pre = null;
    if (stream && !stream.getAudioTracks().length) {
      const a = (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0];
      stream.addTrack(a);
    }
    if (!stream) stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: video ? { facingMode: camFacing } : false });
    callStream = stream;
    if (video) showSelf(stream);
    const pc = UC.pc = new RTCPeerConnection({ iceServers: ice || [] });
    stream.getTracks().forEach(t => pc.addTrack(t, stream));
    // Канал для видео есть всегда (даже в аудиозвонке): камеру можно включить во время разговора без нового соединения.
    if (!video && UC.dir === 'out') pc.addTransceiver('video', { direction: 'sendrecv' });
    // Служебный канал между телефонами: сообщает, что собеседник включил или выключил камеру.
    const dcSetup = ch => { UC.dc = ch; ch.onmessage = e => { try { const m = JSON.parse(e.data); if ('cam' in m) call.classList.toggle('remote-video', !!m.cam); } catch {} }; };
    if (UC.dir === 'out') dcSetup(pc.createDataChannel('hk')); else pc.ondatachannel = e => dcSetup(e.channel);
    pc.ontrack = e => {
      remoteTrack(e.track);
      // Видео собеседника показываем, только когда кадры действительно идут (камера у него включена).
      if (e.track.kind === 'video') {
        const on = () => call.classList.add('remote-video'), off = () => call.classList.remove('remote-video');
        e.track.onunmute = on; e.track.onmute = off; e.track.onended = off;
        if (!e.track.muted) on();
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected' && !callStart) {
        tone('stop'); callStart = Date.now(); call.classList.add('connected');
        callTimer = callTick(() => ucHang('limit')); remotePlay();
      }
      if (pc.connectionState === 'failed') ucHang('failed');
    };
    return pc;
  }
  async function ucStart(d, video) {
    if (UC.id || UC.starting || HKC.id || call.classList.contains('open')) return;
    UC.starting = true; UC.dir = 'out'; UC.peer = d; UC.video = !!video;
    ucUI(d, video ? 'Видеовызов…' : 'Вызов…'); tone('ringback');
    remoteReset(); callPrep(!!video);   // в момент нажатия: iPhone разрешает звук собеседника только после касания
    UC.pre = null; if (video) ucPreview(false);   // своё видео — сразу, ещё до ответа (сначала только камера: так быстрее; микрофон — следом)
    try {
      let c = chatOf('u:' + d.uid);
      if (!c) { c = { doc: 'u:' + d.uid, sid: null, srv: true, online: false, unread: 0, msgs: [], loaded: false }; chats.push(c); }
      if (c.ready) await c.ready;
      if (!c.sid) c.sid = (await srvApi('POST', '/app/chats', { to: d.uid })).id;
      UC.chat = c;
      if (!UC.starting) return;   // отменили, пока готовились
      try { await ucMedia(video, (await srvApi('GET', '/app/ice')).iceServers); } catch (e) { if (e && e.status) throw e; toast('Нет доступа к микрофону'); return ucClose(); }
      const pc = UC.pc;
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      if (!UC.starting) return ucClose();
      const r = await srvApi('POST', `/app/chats/${c.sid}/calls`, { video: !!video, offer: pc.localDescription.sdp });
      UC.id = r.id; UC.starting = false;
      UC.poll = setInterval(ucPoll, 1500);
      ucRingLimit(r.id);
    } catch (e) {
      UC.starting = false;
      if (e && e.code === 'busy') return ucClose(UC_END.busy, e.data.phones);
      if (e && e.code === 'nobody') return ucClose(UC_END.missed, e.data.phones);
      toast(errText(e)); ucClose();
    }
  }
  async function ucPoll() {
    const id = UC.id; if (!id) return;
    let s; try { s = await srvApi('GET', `/app/calls/${id}`); } catch (e) { if (e.status === 404) ucClose(UC_END.hangup); return; }
    if (UC.id !== id) return;
    if (s.status === 'ended') return ucClose(s.endReason === 'missed' && UC.dir === 'in' ? 'Пропущенный звонок' : UC_END[s.endReason] || UC_END.hangup, s.phones);
    if (s.status === 'active' && UC.dir === 'in' && !UC.pc && !UC.taking) return ucClose(ELSEWHERE);
    if (s.status === 'active' && UC.dir === 'out' && s.answer && !UC.remote) {
      UC.remote = true; tone('stop'); $('callState').textContent = 'Соединение…';
      try { await UC.pc.setRemoteDescription({ type: 'answer', sdp: s.answer }); } catch { ucHang('failed'); }
    }
  }
  // Входящий звонок: показываем экран с кнопками «Ответить» и «Отклонить».
  async function ucCheck() {
    if (!srvLogged() || UC.id || UC.starting || HKC.id || call.classList.contains('open')) return;
    let c; try { c = await srvApi('GET', '/app/calls/incoming'); } catch { return; }
    if (!c.id || UC.id || HKC.id || call.classList.contains('open')) return;
    const d = DOCS.find(x => x.uid === c.from.id) || PEERS[c.from.id] || { id: hashId(c.from.id), uid: c.from.id, short: H(c.from.name), full: H(c.from.name), photo: c.from.avatar || undefined };
    Object.assign(UC, { id: c.id, dir: 'in', peer: d, video: c.video, offer: c.offer, ice: c.iceServers || [], remote: false, chat: chats.find(x => x.sid === c.chatId) || null, chatId: c.chatId });
    ucUI(d, c.video ? 'Входящий видеозвонок' : 'Входящий звонок', true);
    UC.pre = null; if (c.video) { camFacing = 'user'; ucPreview(false); }   // входящий видеозвонок: своё видео сразу на экране
    try { navigator.vibrate && navigator.vibrate([400, 200, 400]); } catch {}
    tone('ringtone');
    UC.poll = setInterval(ucPoll, 1500);
    ucRingLimit(c.id);
  }
  // Никто не ответил за минуту — вызов сбрасывается (сервер тоже отмечает его пропущенным).
  function ucRingLimit(id) {
    clearTimeout(UC.ringT);
    UC.ringT = setTimeout(() => {
      if (UC.id !== id || callStart || (UC.dir === 'out' ? UC.remote : UC.pc)) return;
      if (UC.dir === 'in') return ucClose('Пропущенный звонок');
      // Учреждение не ответило: сервер подскажет его телефон.
      srvApi('POST', `/app/calls/${id}/end`, { reason: 'cancelled' }).then(() => srvApi('GET', `/app/calls/${id}`)).catch(() => ({})).then(s => { if (UC.id === id) ucClose(UC_END.missed, s.phones); });
    }, RING_MS + 1500);
  }
  async function ucAccept() {
    if (!UC.id || UC.dir !== 'in' || UC.pc || UC.taking) return;
    UC.taking = true;
    remoteReset(); callPrep(!!UC.video);
    tone('stop'); call.classList.remove('incoming'); $('callState').textContent = 'Соединение…';
    call.querySelector('[data-call=end] small').textContent = 'Завершить';
    try { await ucMedia(UC.video, UC.ice); } catch { toast('Нет доступа к микрофону'); return ucHang('failed'); }
    try {
      const pc = UC.pc;
      await pc.setRemoteDescription({ type: 'offer', sdp: UC.offer });
      pc.getTransceivers().forEach(t => { if (t.receiver.track && t.receiver.track.kind === 'video' && t.direction === 'recvonly') t.direction = 'sendrecv'; });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      await srvApi('POST', `/app/calls/${UC.id}/answer`, { answer: pc.localDescription.sdp });
    } catch { ucClose(UC_END.hangup); }
  }
  // Звонок, который идёт с этого устройства: при выходе из аккаунта auth.js передаёт его серверу, и у собеседника он сразу завершается.
  window.hkCallId = () => (UC.id && (UC.dir === 'out' || UC.pc) ? UC.id : HKC.id && HKC.pc ? HKC.id : null);
  // Кнопка «Завершить»/«Отклонить»: сервер узнаёт сразу, собеседник — при следующем опросе.
  function ucHang(reason) {
    if (UC.starting && !UC.id) { UC.starting = false; return ucClose(); }
    const r = reason || (UC.dir === 'in' && !UC.pc ? 'declined' : UC.pc && (callStart || UC.dir === 'in') ? 'hangup' : 'cancelled');
    if (UC.id) srvApi('POST', `/app/calls/${UC.id}/end`, { reason: r }).catch(() => {});
    ucClose(reason === 'failed' ? UC_END.failed : reason === 'limit' ? UC_END.limit : null);
  }
  // Медцентр, аптека или лаборатория не ответили, а телефон у них указан: экран остаётся, и позвонить можно обычным звонком.
  function ucPhones(list) {
    $('callTel').innerHTML = `<p>Можно позвонить по телефону</p>${list.map(p => `<button class="glass" type="button" data-tel="${H(p.phone)}"><svg><use href="#i-phonef"/></svg><span>${p.name ? `<small${p.name === 'Основной филиал' ? '' : ' data-no-i18n'}>${H(p.name)}</small>` : ''}<b>${H(p.phone)}</b></span></button>`).join('')}`;
    call.classList.remove('has-self', 'self-live', 'video'); call.classList.add('ended');
    call.querySelector('[data-call=end] small').textContent = 'Закрыть';
  }
  function ucClose(msg, phones) {
    const c = UC.chat, chatId = UC.chatId, had = UC.id || UC.starting;
    clearInterval(UC.poll); clearTimeout(UC.ringT); clearInterval(callTimer); tone(had || UC.pc ? 'end' : 'stop');
    try { UC.pc && UC.pc.close(); } catch {}
    callStream?.getTracks().forEach(t => t.stop()); callStream = null;
    $('callSelf').srcObject = null; remoteStop();
    UC.preTok = (UC.preTok || 0) + 1;
    Object.assign(UC, { id: null, pc: null, dc: null, poll: null, dir: null, chat: null, peer: null, starting: false, taking: false, remote: false, offer: null, chatId: null, pre: null });
    callStart = 0;
    if (msg && phones && phones.length) { $('callState').textContent = msg; ucPhones(phones); }
    else if (msg) { $('callState').textContent = msg; setTimeout(() => { if (!UC.id && !UC.starting && !HKC.id) hkHide(); }, 1500); } else hkHide();
    // Итог звонка сервер записал в переписку: обновляем список и открытый чат.
    setTimeout(() => { callLogAt = 0; loadChats(); if (active && current === 'chat' && (active === c || (chatId && active.sid === chatId))) pollActive(); }, 600);
  }
  // Камера во время звонка: включить или выключить. Видео идёт в заранее открытый канал (без нового соединения).
  const ucSay = m => { try { UC.dc && UC.dc.readyState === 'open' && UC.dc.send(JSON.stringify(m)); } catch {} };
  async function ucCam(b) {
    const pc = UC.pc; if (!pc) return;
    const sender = videoSender(pc);
    if (!sender) return toast('Камера недоступна в этом звонке');
    let track = callStream && callStream.getVideoTracks()[0];
    const turnOn = !b.classList.contains('active');
    if (turnOn) {
      if (!track || track.readyState === 'ended') {
        try { track = (await navigator.mediaDevices.getUserMedia({ video: { facingMode: camFacing } })).getVideoTracks()[0]; } catch { return toast('Нет доступа к камере'); }
        if (UC.pc !== pc) { track.stop(); return; }
        if (callStream) { callStream.getVideoTracks().forEach(t => callStream.removeTrack(t)); callStream.addTrack(track); }
      }
      track.enabled = true;
      try { await sender.replaceTrack(track); } catch { return toast('Не удалось включить камеру'); }
      $('callSelf').srcObject = callStream; call.classList.add('has-self', 'video');
      ucSay({ cam: true });
    } else {
      ucSay({ cam: false });
      try { await sender.replaceTrack(null); } catch {}
      if (track) { track.stop(); callStream.removeTrack(track); }
      call.classList.remove('has-self', 'video', 'swap', 'rear'); camFacing = 'user';
    }
    b.classList.toggle('active', turnOn);
  }
  window.hkCheckCall = hkCheckCall;
  window.hkHasChat = () => !!chatOf('hk');
  window.openHKChat = () => { if (chatOf('hk')) openChat('hk'); };

  renderList();
  window.loadHK();
})();
