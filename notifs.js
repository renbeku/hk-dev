/* Уведомления: колокольчик в шапке «Сообщений», других мест у него нет. Сюда приходит всё от системы — решения модерации, записи на приём,
   тариф, блокировка, ответы на комментарии — у пациента, врача и медцентра. Красная точка с числом — непрочитанные. */
(() => {
  const btns = [...document.querySelectorAll('.notif-btn')];   // только «Сообщения»
  if (!btns.length) return;
  const H = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = (method, url, data) => fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined })
    .then(r => r.ok ? r.json() : Promise.reject(r.status));
  const signedIn = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch (_) { return false; } };
  // Язык приложения сообщаем серверу: на нём приходят push и письма. Один раз на аккаунт и язык.
  const LANG = window.HK_LANG || 'ru';
  async function tellLang() {
    const k = 'hk_lang_sent', v = LANG + localStorage.getItem('hk_session');
    if (localStorage.getItem(k) === v) return;
    localStorage.setItem(k, v);
    try { await api('POST', '/app/me/lang', { lang: LANG }); } catch (_) { localStorage.removeItem(k); }
  }
  const ICO = {
    profile_approved: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], diploma_approved: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], diploma_rejected: ['bad', 'M7 7l10 10M17 7L7 17'], account_open: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], account_returned: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], account_closed: ['bad', 'M7 7l10 10M17 7L7 17'], registration_approved: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], verified: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], account_unblocked: ['ok', 'M5 12.5l4.5 4.5L19 7.5'],
    profile_rejected: ['bad', 'M7 7l10 10M17 7L7 17'], registration_rejected: ['bad', 'M7 7l10 10M17 7L7 17'], account_blocked: ['bad', 'M7 7l10 10M17 7L7 17'], comment_hidden: ['bad', 'M7 7l10 10M17 7L7 17'], unverified: ['bad', 'M7 7l10 10M17 7L7 17'],
    result_ready: ['ok', 'M7 3.5h7.500L19 8v12.500H7zM14 3.500V8h5M10 12.500h6M10 16h6'], result_stopped: ['bad', 'M7 3.5h7.500L19 8v12.500H7zM14 3.500V8h5M10 12.500h6M10 16h6'],
    appt_new: ['blue', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'], appt_ask: ['blue', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'], schedule_changed: ['blue', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'], appt_moved: ['blue', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'], appt_free: ['blue', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'], appt_cancelled: ['bad', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'],
    clinic_greeting: ['blue', 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7C9 7 7 5.500 8 4s4 0 4 3c0-3 3-4.500 4-3s-1 3-4 3'],
    plan_changed: ['gold', 'M12 4l2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z'],
    comment_reply: ['blue', 'M5 6h14v9H10l-4 3.5V15H5z'], post_comment: ['blue', 'M5 6h14v9H10l-4 3.5V15H5z'],
    post_like: ['bad', 'M12 19s-7-4.4-7-9.3A3.7 3.7 0 0 1 12 8a3.7 3.7 0 0 1 7 1.7C19 14.6 12 19 12 19z'],
    product_currency: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], product_approved: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], product_rejected: ['bad', 'M7 7l10 10M17 7L7 17'], product_blocked: ['bad', 'M7 7l10 10M17 7L7 17'], product_removed: ['bad', 'M7 7l10 10M17 7L7 17'], product_deleted: ['bad', 'M7 7l10 10M17 7L7 17'], product_gone: ['bad', 'M7 7l10 10M17 7L7 17'],
    order_new: ['gold', 'M6 8h12l-1 11H7zM9 8V6.5a3 3 0 0 1 6 0V8'], order_status: ['blue', 'M6 8h12l-1 11H7zM9 8V6.5a3 3 0 0 1 6 0V8'], order_cancelled: ['bad', 'M6 8h12l-1 11H7zM9 8V6.5a3 3 0 0 1 6 0V8'],
  };
  const icon = k => { const [c, d] = ICO[k] || ['blue', 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4']; return `<span class="nf-ico ${c}"><svg viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`; };
  // Время в конце строки, как в iOS: «5 мин», «2 ч», «3 дн.». На язык приложения его переводит i18n.js.
  const ago = t => {
    const m = Math.floor((Date.now() - new Date(t)) / 6e4);
    return m < 1 ? 'сейчас' : m < 60 ? m + ' мин' : m < 1440 ? Math.floor(m / 60) + ' ч' : Math.floor(m / 1440) + ' дн.';
  };
  let unread = 0, items = [], reqs = [], known = null;   // reqs: запросы на переписку, которые ждут ответа
  const tap = k => { try { window.hkHaptic && window.hkHaptic(k); } catch (_) {} };   // Taptic Engine (haptics.js)
  const sheetIs = kind => { const s = document.getElementById('sheet'); return !!s && s.classList.contains('open') && s.dataset.kind === kind; };
  const sheetOpen = () => sheetIs('notifs') || sheetIs('requests');
  const groupOf = t => {
    const d = new Date(t), today = new Date(); today.setHours(0, 0, 0, 0);
    return d >= today ? 'Сегодня' : d >= today - 864e5 ? 'Вчера' : d >= today - 6 * 864e5 ? 'Последние 7 дней' : 'Раньше';
  };
  const paint = () => { btns.forEach(btn => { const badge = btn.querySelector('.notif-badge'); badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : unread || ''; btn.setAttribute('aria-label', unread ? `Уведомления: ${unread} новых` : 'Уведомления'); }); window.hkUnread && window.hkUnread(unread); };   // число входит в счётчик на «Сообщениях» и на иконке приложения
  async function count() {
    if (!signedIn()) { unread = 0; known = null; return paint(); }
    try {
      const n = (await api('GET', '/app/notifications/count')).unread;
      const grew = known !== null && n > known;
      tellLang().catch(() => {});
      unread = n; known = n; paint();
      if (grew && !sheetOpen()) islandLatest();   // пришло новое — показываем «остров» сверху
    } catch (_) {}
  }
  // Круг слева: фото того, от кого событие, без фото буква имени; события от HealKap со значком вида.
  const face = (img, name) => `<span class="nf-ava">${(i => (img ? phAva(H(img), ' alt=""', i) : i))(`<i>${H((name.replace(/^(@|Dr\s+)/, '').trim()[0] || '?').toUpperCase())}</i>`)}</span>`;
  // Строка: «Имя: что случилось. Подробности 5 мин». Сервер (lang.js, lineOf) уже отделил имя и перевёл текст.
  // Длинный текст укорачиваем сами, иначе вместе с ним обрежется и время.
  const cut = t => (t.length > 110 ? t.slice(0, 105).replace(/\s+\S*$/, '') + '…' : t).replace(/HK-(?=\d)/g, 'HK\u2011');
  const line = n => {
    const rest = n.rest ? (n.who && /^(post_comment|comment_reply)$/.test(n.kind) ? `: ${n.rest}` : `${/[.!?…։]$/.test(n.what) ? '' : '.'} ${n.rest}`) : '';
    return n.who ? `<b>${H(n.who)}</b>: ${H(cut(n.what))}${H(cut(rest))}` : `<b>${H(cut(n.what || n.title))}</b>${H(cut(rest))}`;
  };
  const reqRow = () => reqs.length ? `<button class="nf-req" type="button" data-nf-reqs>
      <span class="nf-faces${reqs.length > 1 ? ' two' : ''}">${reqs.slice(0, 2).reverse().map(c => face(c.peer.avatar, c.peer.name)).join('')}</span>
      <span class="nf-txt"><b>Запросы на переписку</b><small data-no-i18n>${H(reqs[0].peer.name)}${reqs.length > 1 ? ` +${reqs.length - 1}` : ''}</small></span>
      <em class="nf-num">${reqs.length > 99 ? '99+' : reqs.length}</em><svg class="nf-go" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : '';
  // Под поздравлением медцентра кнопка отказа: действует сразу и только для этого медцентра.
  const offBtn = n => `<button class="nf-off" type="button" data-nf-off="${H(n.clinic.id)}">${n.clinic.off ? 'Снова получать' : 'Не получать'}</button>`;
  // Каждое уведомление можно смахнуть влево (как на iOS): за ним кнопка «Удалить», длинный свайп удаляет сразу.
  const listHTML = () => reqRow() + (items.length
    ? `<div class="nf-list">${items.map((n, i) => `${i === 0 || groupOf(items[i - 1].at) !== groupOf(n.at) ? `<h4 class="nf-group">${groupOf(n.at)}</h4>` : ''}
        <div class="nf-item" style="--i:${Math.min(i, 12)}" data-nf-item="${H(n.id)}">
          <button class="nf-del" data-nf-del="${H(n.id)}" tabindex="-1" aria-label="Удалить уведомление"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Удалить</span></button>
          <button class="nf-row${n.read ? '' : ' new'}" data-nf="${i}">${n.avatar || n.who && n.who !== 'HealKap' && !/^order_/.test(n.kind) ? face(n.avatar, n.who || n.rest || n.title) : icon(n.kind)}
            <span class="nf-txt"><span class="nf-line"><span data-no-i18n>${line(n)}</span> <em>${ago(n.at)}</em></span></span>${n.pic ? `<img class="nf-pic" src="${H(n.pic)}" alt="" data-nf-img>` : ''}
          </button>${n.clinic && n.clinic.id ? offBtn(n) : ''}
        </div>`).join('')}</div>`
    : `<div class="nf-empty"><span class="nf-ico big"><svg><use href="#i-bell"/></svg></span><b>Уведомлений пока нет</b><small>Здесь появятся решения по проверкам, записи на приём и другие новости от HealKap</small></div>`);
  // Картинка справа удалена или больше не видна: исчезает. Фото в круге само уступает место букве (phAva в app.js).
  document.addEventListener('error', e => { if (e.target.matches && e.target.matches('[data-nf-img]')) e.target.remove(); }, true);
  const loadReqs = async () => { try { reqs = (await api('GET', '/app/chats')).filter(c => c.request && !c.blocked); } catch (_) { reqs = []; } };
  async function open() {
    if (!window.openSheet) return;
    window.openSheet('Уведомления', '<p class="sh-note">Загрузка…</p>', 'notifs');
    if (window.hkSwClear) window.hkSwClear({ tag: 'system' });   // открыли — системные уведомления с экрана телефона убираем
    try { const [r] = await Promise.all([api('GET', '/app/notifications?lang=' + LANG), loadReqs()]); items = r.items; } catch (_) { document.getElementById('shBody').innerHTML = '<p class="sh-note">Не удалось загрузить. Проверьте интернет.</p>'; return; }
    render(true);
    if (items.some(n => !n.read)) { api('POST', '/app/notifications/read', {}).catch(() => {}); unread = 0; known = 0; paint(); }
  }
  const clearBtn = document.getElementById('shClear');
  // ---- Запросы на переписку: ник и фото, имя видно только после «Принять». Касание открывает сам чат с первым сообщением. ----
  function openReqs() {
    window.openSheet('Запросы на переписку', reqs.map(c => `<div class="nf-ask" data-ask="${H(c.id)}">
        <button class="nf-ask-who" type="button" data-ask-open>${face(c.peer.avatar, c.peer.name)}<span class="nf-txt"><b data-no-i18n>${H(c.peer.name)}</b><small>${ago(c.last_at)}</small></span></button>
        <span class="nf-ask-btns"><button class="pill glass ok" type="button" data-ask-do="accept">Принять</button><button class="pill glass" type="button" data-ask-do="decline">Отклонить</button></span></div>`).join(''), 'requests');
  }
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-nf-reqs]')) { tap('selection'); return openReqs(); }
    const ask = e.target.closest('[data-ask]'); if (!ask) return;
    const c = reqs.find(x => x.id === ask.dataset.ask); if (!c) return;
    if (e.target.closest('[data-ask-open]')) { document.getElementById('shClose')?.click(); document.getElementById('shClose')?.click(); setTimeout(() => window.hkChatWithUser && window.hkChatWithUser(c.peer.id, c.peer.name, c.peer.avatar, c.peer.nick), 250); return; }
    const b = e.target.closest('[data-ask-do]'); if (!b || b.disabled) return;
    const yes = b.dataset.askDo === 'accept';
    ask.querySelectorAll('[data-ask-do]').forEach(x => { x.disabled = true; });
    try { await api('POST', `/app/chats/${c.id}/${b.dataset.askDo}`, {}); }
    catch (err) { if (err !== 404) { ask.querySelectorAll('[data-ask-do]').forEach(x => { x.disabled = false; }); window.toast && toast('Нет связи с сервером'); return; } }   // 404: ответили с другого устройства
    tap(yes ? 'success' : 'medium'); window.toast && toast(yes ? 'Запрос принят' : 'Запрос отклонён');
    reqs = reqs.filter(x => x !== c); ask.remove();
    if (window.hkChatsReload) window.hkChatsReload(yes ? null : c.id);
    if (!reqs.length && sheetIs('requests')) back();
  });
  const back = () => { window.openSheet('Уведомления', '', 'notifs'); render(); };
  // Крестик в «Запросах» возвращает в «Уведомления», второй раз закрывает шторку.
  document.getElementById('shClose')?.addEventListener('click', e => { if (sheetIs('requests')) { e.stopImmediatePropagation(); back(); } }, true);
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-nf-off]'); if (!b || b.disabled) return;
    const id = b.dataset.nfOff, mine = items.filter(n => n.clinic && n.clinic.id === id), on = !!(mine[0] && mine[0].clinic.off);
    b.disabled = true;
    try { await api('PUT', '/app/me/greetings/' + id, { on }); }
    catch (_) { b.disabled = false; window.toast && toast('Нет связи с сервером'); return; }
    mine.forEach(n => { n.clinic.off = !on; }); tap('success');
    document.querySelectorAll(`[data-nf-off="${id}"]`).forEach(x => { x.disabled = false; x.textContent = on ? 'Не получать' : 'Снова получать'; });
    window.toast && toast(on ? 'Поздравления снова включены' : 'Этот медцентр больше не будет вас поздравлять');
  });
  // ---- Настройки уведомлений: push на этот телефон и какие уведомления приходят. ----
  const nsRow = (it) => `<button class="set-row ns-row${it.locked ? ' locked' : ''}" role="switch" aria-checked="${it.on}" ${it.locked ? 'aria-disabled="true"' : `data-ns="${H(it.key)}"`}>
      <span class="ns-txt"><b>${H(it.label)}</b>${it.hint ? `<small>${H(it.hint)}</small>` : ''}</span><span class="switch${it.on ? ' on' : ''}"></span></button>`;
  async function openSettings() {
    if (!window.openSheet) return;
    window.openSheet('Настройки уведомлений', '<p class="sh-note">Загрузка…</p>', 'nfset');
    const body = document.getElementById('shBody');
    let r; try { r = await api('GET', '/app/push/prefs'); } catch (_) { body.innerHTML = '<p class="sh-note">Не удалось загрузить. Проверьте интернет.</p>'; return; }
    body.innerHTML = `<div class="ns">
      <div class="set-group glass"><button class="set-row ns-row" id="nsPush" role="switch" aria-checked="false"><span class="ns-txt"><b>Уведомления на этот телефон</b><small class="ns-val"></small></span><span class="switch"></span></button></div>
      <div class="ns-kinds"><div>${r.groups.filter(g => !g.locked).map(g => `<div class="set-group glass">${g.items.map(nsRow).join('')}</div>`).join('')}</div></div></div>`;   // обязательные (записи, заказы, аккаунт, важное) не показываем: они приходят всегда
    if (window.hkPushState) window.hkPushState();
    document.getElementById('nsPush').addEventListener('click', () => { tap('selection'); window.hkPushToggle && window.hkPushToggle(); });
    body.querySelectorAll('[data-ns]').forEach(b => b.addEventListener('click', async () => {
      const on = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', on); b.querySelector('.switch').classList.toggle('on', on); tap('selection');
      const off = [...body.querySelectorAll('[data-ns]')].filter(x => x.getAttribute('aria-checked') !== 'true').map(x => x.dataset.ns);
      try { await api('PUT', '/app/push/prefs', { off }); } catch (_) {
        b.setAttribute('aria-checked', !on); b.querySelector('.switch').classList.toggle('on', !on); window.toast && toast('Не удалось сохранить');
      }
    }));
  }
  // Открываются из «Настройки», «Уведомления».
  document.getElementById('notifRow')?.addEventListener('click', () => { tap('selection'); openSettings(); });
  function render(first) {
    const body = document.getElementById('shBody');
    if (!body || !sheetIs('notifs')) return;
    body.innerHTML = listHTML();
    body.classList.toggle('nf-enter', !!first);   // при открытии — плавное появление по одному, как в iOS
    if (clearBtn) { clearBtn.hidden = !items.length; armClear(false); }
  }
  // «Очистить», как в iOS: первое нажатие — «Очистить все» (красная), второе удаляет; через 3,5 с кнопка возвращается.
  let clearT = null;
  function armClear(on) {
    if (!clearBtn) return;
    clearTimeout(clearT);
    clearBtn.classList.toggle('armed', on);
    clearBtn.textContent = on ? 'Очистить все' : 'Очистить';
    clearBtn.setAttribute('aria-label', on ? 'Очистить все уведомления' : 'Очистить');
    if (on) clearT = setTimeout(() => armClear(false), 3500);
  }
  // Удалить уведомления: ids — выбранные, без ids — все. Список обновляется сразу, сервер — следом.
  async function remove(ids) {
    const all = !ids;
    const gone = new Set(all ? items.map(n => n.id) : ids);
    const rows = [...document.querySelectorAll('[data-nf-item]')].filter(el => gone.has(el.dataset.nfItem));
    tap(all ? 'success' : 'medium');
    rows.forEach((el, k) => { el.style.transitionDelay = all ? Math.min(k * 35, 300) + 'ms' : ''; el.classList.add('gone'); });
    const keep = items;
    items = items.filter(n => !gone.has(n.id));
    setTimeout(render, rows.length ? 280 + (all ? Math.min(rows.length * 35, 300) : 0) : 0);
    try { await api('POST', '/app/notifications/delete', all ? {} : { ids: [...gone] }); }
    catch (_) { items = keep; render(); window.toast && window.toast('Не удалось очистить. Проверьте интернет.'); }
    count();
  }
  if (clearBtn) clearBtn.addEventListener('click', () => {
    if (!items.length) return;
    if (!clearBtn.classList.contains('armed')) return armClear(true);
    armClear(false); remove();
  });

  // Свайп справа налево по уведомлению.
  const OPEN_X = 92;            // ширина кнопки «Удалить»
  let drag = null, opened = null, swiped = false;
  const rowOf = el => el && el.closest('[data-nf-item]');
  const setX = (item, x, anim) => {
    const row = item.querySelector('.nf-row');
    row.style.transition = anim ? 'transform .28s cubic-bezier(.2,.8,.2,1)' : 'none';
    row.style.transform = x ? `translateX(${x}px)` : '';
    if (x > 0) { item.style.setProperty('--nf-w', '0px'); return; }
    item.classList.toggle('swiping', x < 0);
    item.style.setProperty('--nf-x', Math.min(1, -x / OPEN_X));
    item.style.setProperty('--nf-w', Math.max(0, -x - 8) + 'px');   // красная кнопка — только в открывшейся полосе
    item.classList.toggle('anim', !!anim);
  };
  const closeOpened = () => { if (opened) { setX(opened, 0, true); opened = null; } };
  document.addEventListener('pointerdown', e => {
    const item = rowOf(e.target);
    if (opened && opened !== item) closeOpened();
    if (!item || e.target.closest('[data-nf-del]')) return;
    drag = { item, x0: e.clientX, y0: e.clientY, base: opened === item ? -OPEN_X : 0, dx: 0, on: false, id: e.pointerId };
  });
  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }   // это прокрутка списка
      if (Math.abs(dx) < 8) return;
      drag.on = true;
    }
    const w = drag.item.offsetWidth;
    let x = drag.base + dx;
    if (x > 0) x = x * 0.15;                                  // вправо — тугая «резинка», как в iOS
    if (x < -w * 0.9) x = -w * 0.9 - (-x - w * 0.9) * 0.15;
    const armed = x < -w * 0.5;
    if (armed !== drag.item.classList.contains('armed')) { drag.item.classList.toggle('armed', armed); tap('select'); }
    drag.dx = x; setX(drag.item, x, false);
  });
  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const { item, on, dx } = drag; drag = null;
    if (!on) return;
    swiped = true; setTimeout(() => { swiped = false; }, 50);
    const w = item.offsetWidth;
    item.classList.remove('armed');
    if (dx < -w * 0.5) { setX(item, -w, true); opened = null; remove([item.dataset.nfItem]); }
    else if (dx < -OPEN_X / 2) { setX(item, -OPEN_X, true); opened = item; tap('light'); }
    else { setX(item, 0, true); if (opened === item) opened = null; }
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  document.addEventListener('click', e => {
    const del = e.target.closest('[data-nf-del]');
    if (del) { e.stopPropagation(); opened = null; remove([del.dataset.nfDel]); return; }
    if (swiped && rowOf(e.target)) { e.stopPropagation(); e.preventDefault(); return; }
    if (opened && rowOf(e.target) === opened) { e.stopPropagation(); e.preventDefault(); closeOpened(); }
  }, true);

  // Долгое нажатие (Haptic Touch): уведомление приподнимается, фон размывается, снизу — меню действий.
  let lpT = null, lpXY = null;
  document.addEventListener('pointerdown', e => {
    const item = rowOf(e.target); if (!item || e.target.closest('[data-nf-del]')) return;
    lpXY = [e.clientX, e.clientY]; clearTimeout(lpT);
    lpT = setTimeout(() => { if (!drag || !drag.on) { drag = null; peek(item); } }, 480);
  });
  document.addEventListener('pointermove', e => { if (lpXY && Math.hypot(e.clientX - lpXY[0], e.clientY - lpXY[1]) > 8) clearTimeout(lpT); });
  ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => clearTimeout(lpT), true));
  document.addEventListener('scroll', e => { if (e.target.closest && e.target.closest('#sheet')) clearTimeout(lpT); }, true);   // едут и капсулы ленты под шторкой, они не мешают
  document.addEventListener('contextmenu', e => { if (rowOf(e.target)) e.preventDefault(); });
  function peek(item) {
    const id = item.dataset.nfItem, i = items.findIndex(n => n.id === id); if (i < 0) return;
    tap('medium'); swiped = true;   // пока палец не отпущен: само отпускание не должно открыть уведомление
    ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => setTimeout(() => { swiped = false; }, 60), { once: true }));
    const r = item.getBoundingClientRect(), n = items[i];
    const ov = document.createElement('div');
    ov.className = 'nf-peek';
    ov.innerHTML = `<div class="nf-peek-card" style="top:${Math.max(70, Math.min(r.top, innerHeight - r.height - 190))}px;left:${r.left}px;width:${r.width}px">
        ${item.querySelector('.nf-row').outerHTML.replace('data-nf=', 'data-nf-peek=')}
        <div class="nf-menu glass">
          ${n.open ? `<button data-peek="open"><span>Открыть</span><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ''}
          <button data-peek="del" class="red"><span>Удалить</span><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        </div></div>`;
    document.body.append(ov);
    requestAnimationFrame(() => ov.classList.add('on'));
    const close = () => { ov.classList.remove('on'); setTimeout(() => ov.remove(), 220); };
    ov.addEventListener('click', e => {
      const b = e.target.closest('[data-peek]'); e.stopPropagation(); if (swiped) return;
      close();
      if (!b) return;
      if (b.dataset.peek === 'del') remove([id]);
      else { const row = document.querySelector(`[data-nf="${i}"]`); setTimeout(() => row && row.click(), 230); }
    });
  }

  /* ---------- «Остров» (как Dynamic Island) ----------
     Сайт не может управлять настоящим Dynamic Island, поэтому вверху экрана, прямо из «острова» iPhone,
     вырастает чёрная капсула с новостью и снова сжимается. На телефонах без «острова» — такая же капсула у верхнего края. */
  let isl = null, islT = null;
  function island({ ico = '', title = '', sub = '', onTap = null, ms = 4200 } = {}) {
    if (!isl) {
      isl = document.createElement('div');
      isl.className = 'hk-island'; isl.setAttribute('role', 'status'); isl.setAttribute('aria-live', 'polite');
      document.body.append(isl);
      isl.addEventListener('click', () => { const f = isl._tap; hide(); if (f) f(); });
    }
    const hide = () => { isl.classList.remove('open'); clearTimeout(islT); islT = setTimeout(() => isl.classList.remove('show'), 420); };
    clearTimeout(islT);
    isl._tap = onTap;
    isl.innerHTML = `<div class="isl-in">${ico}<span class="isl-txt"><b>${H(title)}</b>${sub ? `<small>${H(sub)}</small>` : ''}</span><span class="isl-dot"></span></div>`;
    isl.classList.add('show');
    requestAnimationFrame(() => requestAnimationFrame(() => isl.classList.add('open')));
    tap('success');
    islT = setTimeout(hide, ms);
  }
  async function islandLatest() {
    try {
      const r = await api('GET', '/app/notifications?lang=' + LANG);
      const n = r.items.find(x => !x.read); if (!n) return;
      island({ ico: n.avatar ? face(n.avatar, n.who || n.title) : icon(n.kind), title: n.title, sub: n.body, onTap: open });
    } catch (_) {}
  }

  window.hkNotifOpen = open;
  btns.forEach(b => b.addEventListener('click', open));
  // Раздел, к которому относится уведомление: один список для колокольчика и push. Возвращает false, если раздела нет.
  // «profile» (новый отзыв) — своя страница врача или медцентра, где отзыв виден.
  const CAB_OF = { personal: 'personal', schedule: 'schedule', appointments: 'appointments', myproducts: 'myproducts', myposts: 'myposts', sales: 'sales', orders: 'orders', mypage: 'mypage', diplomas: 'diplomas', subscription: 'subscription', coins: 'coins', profile: 'mypage' };
  function go(to) {
    const post = /^post:([0-9a-f-]{36})(?::([0-9a-f-]{36}))?$/.exec(to);   // лайк или комментарий: сам пост
    if (post) { if (!window.hkOpenPost) return false; window.hkOpenPost(post[1], post[2]); return true; }
    if (to === 'feed' && window.show) { window.show('feed'); return true; }
    if (to === 'profile' && !['doctor', 'clinic'].includes(window.HK_ROLE)) return false;
    if (to === 'profile' && typeof myDoc === 'function' && myDoc()) { openProfile(myDoc()); return true; }
    const b = CAB_OF[to] && document.querySelector(`[data-action="cab"][data-cab="${CAB_OF[to]}"]`);
    if (!b) return false;
    b.click(); return true;
  }
  window.hkNotifGo = go;
  // Нажатие на уведомление ведёт туда, к чему оно относится.
  document.addEventListener('click', e => {
    const row = e.target.closest('[data-nf]'); if (!row) return;
    const n = items[+row.dataset.nf]; if (!n || !n.open) return;
    document.getElementById('shClose')?.click();
    setTimeout(() => go(n.open), 250);
  });
  addEventListener('screen', e => { if (e.detail === 'chats' || e.detail === 'feed') count(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') count(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'hk-push') count(); });
  addEventListener('hk-role', count);
  setInterval(() => { if (document.visibilityState === 'visible') count(); }, 60000);
  addEventListener('load', count);
})();
