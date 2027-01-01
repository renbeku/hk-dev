/* Шторка: комментарии к постам, контакты врача, образование и сертификаты */
(() => {
  const $ = $id;
  const sheet = $('sheet'), backdrop = $('shBackdrop'), body = $('shBody'), form = $('shForm'), input = $('shInput');
  const safe = t => esc(String(t)).replace(/>/g, '&gt;');
  let mode = null, postId = null, hkPost = null;

  function open(title, html, kind) {
    mode = kind; sheet.dataset.kind = kind || '';
    $('shTitle').textContent = title;
    body.innerHTML = html;
    form.hidden = kind !== 'comments';
    $('shClear').hidden = true;   // «Очистить» есть только у уведомлений (notifs.js)
    sheet.classList.toggle('tall', kind === 'comments' || kind === 'product' || kind === 'hkpage');
    sheet.classList.add('open'); backdrop.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
    body.scrollTop = 0;
  }
  // Во всех шторках главные кнопки в самом низу (Показать товары, Оформить заказ, Подтвердить, Сохранить…)
  // переносятся под список, вне прокрутки (#shFoot): всегда видны целиком и не налезают на строки.
  const FOOT_SEL = ':is(button.st-btn, button.appt-btn, .pd-bar, .co-btns, .sh-acts)';
  const foot = $('shFoot');
  function pinFoot() {
    const run = [];
    for (let el = body.lastElementChild; el && el.matches(FOOT_SEL); el = el.previousElementSibling) run.unshift(el);
    foot.replaceChildren(...run);
    foot.hidden = !run.length;
  }
  new MutationObserver((list) => { if (list.some(m => m.addedNodes.length)) pinFoot(); }).observe(body, { childList: true });
  function close() {
    if (!mode) return;
    if (typeof setReply === 'function') setReply(null);
    mode = null; input.blur();
    sheet.classList.remove('open'); backdrop.classList.remove('open'); sheet.setAttribute('aria-hidden', 'true');
  }
  window.openSheet = open;
  backdrop.addEventListener('click', close);
  $('shClose').addEventListener('click', close);
  window.addEventListener('screen', close);

  /* ---------- комментарии ---------- */
  const cmHTML = (c, i) => `
    <div class="cm">
      <span class="ava">${c.me ? patAva() : personAva(c.who)}</span>
      <div class="cm-main">
        <p><b>${safe(c.me ? PATIENT.name.split(/\s+/).slice(1, 2).concat(PATIENT.name.split(/\s+/)[0]).join(' ') : c.who.n)}</b><small>${c.ago}</small></p>
        <p class="cm-text" data-no-i18n>${safe(c.text)}</p>
        ${c.me ? `<button class="cm-del" data-cm-del="${i}">Удалить</button>` : ''}
      </div>
      <button class="like cm-like${c.liked ? ' liked' : ''}" data-likes="${c.likes}" data-cm="${i}" aria-label="Нравится">${icon('heart')}<span>${c.likes + (c.liked ? 1 : 0)}</span></button>
    </div>`;
  function renderComments(toEnd) {
    const p = POSTS[postId];
    $('shTitle').textContent = `Комментарии · ${p.comments.length}`;
    body.innerHTML = p.comments.length ? p.comments.map(cmHTML).join('')
      : `<div class="sh-empty"><b>Комментариев пока нет</b><small>Напишите первым</small></div>`;
    document.querySelectorAll(`[data-comments="${p.id}"] span`).forEach(s => { s.textContent = p.comments.length; });
    if (toEnd) body.scrollTop = body.scrollHeight;
  }
  function openComments(id) {
    postId = id; hkPost = null;
    open('', '', 'comments');
    $('shAva').innerHTML = patAva();
    input.value = ''; $('shSend').disabled = true;
    renderComments();
  }
  /* ---------- комментарии к постам HealKap (с сервера) ---------- */
  const relTime = t => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? 'только что' : m < 60 ? `${m} мин` : m < 1440 ? `${Math.round(m / 60)} ч` : new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }); };
  const hueOf = s => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 0);
  // Аватар и имя автора: HealKap открывает страницу HealKap, врач и медцентр — свою публичную страницу.
  // Пациенты не публичны — их ава и имя не нажимаются.
  const cmLink = c => c.author.hk ? ' data-action="hk-page" role="button" aria-label="Страница HealKap"'
    : c.author.page && c.author.id ? ` data-action="page-uid" data-uid="${safe(c.author.id)}" role="button" aria-label="Страница: ${safe(c.author.name)}"` : '';
  const cmAva = c => c.author.hk ? '<span class="ini hk-ini"><img src="' + HK_AVA + '" alt="HealKap"></span>'
    : (i => (c.author.avatar ? phAva(safe(c.author.avatar), ' alt="" loading="lazy"', i) : i))(`<span class="ini" style="--h:${hueOf(c.author.name)}">${safe(c.author.initials || '?')}</span>`);
  const hkCmHTML = c => `
    <div class="cm${c.author.hk ? ' cm-hk' : ''}${c.replyTo ? ' cm-reply' : ''}" data-cm-id="${c.id}">
      <span class="ava"${cmLink(c)}>${cmAva(c)}</span>
      <div class="cm-main">
        <p><b${cmLink(c)}>${safe(c.author.name)}${c.author.hk ? ' ' + badgeOf(null) : ''}</b><small>${relTime(c.createdAt)}</small></p>
        <p class="cm-text" data-no-i18n>${c.replyName ? `<span class="cm-to">@${safe(c.replyName)}</span> ` : ''}${safe(c.body)}</p>
        <div class="cm-acts"><button class="cm-rep" data-hk-cm-reply="${c.id}" data-name="${safe(c.author.name)}">Ответить</button>${c.mine ? `<button class="cm-del" data-hk-cm-del="${c.id}">Удалить</button>` : ''}</div>
      </div>
      <button class="like cm-like${c.liked ? ' liked' : ''}" data-hk-cm-like="${c.id}" data-likes="${(c.likes || 0) - (c.liked ? 1 : 0)}" aria-label="Нравится">${icon('heart')}<span>${c.likes || 0}</span></button>
    </div>`;
  // Ответы показываем под комментарием, на который ответили (одна ступень, как в соцсетях).
  const threaded = list => {
    const byId = new Map(list.map(c => [c.id, c])), root = c => { let r = c, n = 0; while (r.replyTo && byId.has(r.replyTo) && n++ < 50) r = byId.get(r.replyTo); return r.id; };
    const kids = new Map();
    list.forEach(c => { if (c.replyTo && byId.has(c.replyTo)) { const k = root(c); kids.set(k, [...(kids.get(k) || []), c]); } });
    return list.filter(c => !(c.replyTo && byId.has(c.replyTo))).flatMap(c => [c, ...(kids.get(c.id) || [])]);
  };
  let replyTo = null;
  function setReply(id, name) {
    replyTo = id ? { id, name } : null;
    let chip = $('shReply');
    if (!replyTo) { chip && chip.remove(); input.placeholder = 'Добавить комментарий…'; return; }
    if (!chip) { chip = document.createElement('div'); chip.id = 'shReply'; chip.className = 'sh-reply'; form.before(chip); }
    chip.innerHTML = `<span>Ответ для <b>${safe(name)}</b></span><button type="button" data-sh-reply-x aria-label="Отменить ответ">✕</button>`;
    input.placeholder = 'Ваш ответ…'; input.focus();
  }
  const hkCount = (id, n) => document.querySelectorAll(`[data-hk-comments="${id}"] span`).forEach(x => { x.textContent = n; });
  let hkCommentState = null;
  async function renderHKComments(toEnd, focus, older = false) {
    const id = hkPost;
    if (!id || mode !== 'comments') return;
    if (!older || !hkCommentState || hkCommentState.id !== id) hkCommentState = { id, items: [], total: null, next: null, busy: false, started: false };
    const state = hkCommentState;
    if (state.busy || (older && state.started && !state.next)) return;
    state.busy = true;
    const valid = () => hkCommentState === state && id === hkPost && mode === 'comments';
    const oldHeight = body.scrollHeight, oldTop = body.scrollTop;
    const btn = body.querySelector('[data-hk-cm-more]'); if (btn) btn.disabled = true;
    let failed = false;
    try {
      do {
        const cursor = state.next;
        const r = await fetch(`/api/app/hk/posts/${id}/comments?paged=true&limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`, { credentials: 'same-origin' });
        if (!valid()) return;
        if (r.status === 401) { body.innerHTML = '<div class="sh-empty"><b>Войдите, чтобы читать комментарии</b></div>'; return; }
        if (!r.ok) throw new Error('load');
        const page = await r.json(); if (!valid()) return;
        const list = Array.isArray(page) ? page : page.items;
        if (!Array.isArray(list)) throw new Error('bad_answer');
        const next = Array.isArray(page) ? null : page.next || null;
        if (next && (next === cursor || !list.length)) throw new Error('bad_answer');
        state.items = [...new Map([...list, ...state.items].map(c => [c.id, c])).values()];
        state.total = Array.isArray(page) ? null : Number.isInteger(page.total) ? page.total : null;
        state.next = next; state.started = true;
      } while (focus && !state.items.some(c => c.id === focus) && state.next);
    } catch { failed = true; }
    finally { state.busy = false; if (btn && valid()) btn.disabled = false; }
    if (!valid()) return;
    if (state.total !== null) { $('shTitle').textContent = `Комментарии · ${state.total}`; hkCount(id, state.total); }
    const more = state.next || failed ? `<button class="st-btn" type="button" data-hk-cm-more>${failed ? 'Повторить' : 'Показать ещё'}</button>` : '';
    body.innerHTML = more + (state.items.length ? threaded(state.items).map(hkCmHTML).join('') : failed ? '<div class="sh-empty"><b>Не удалось загрузить</b></div>' : '<div class="sh-empty"><b>Комментариев пока нет</b><small>Напишите первым</small></div>');
    if (older) body.scrollTop = oldTop + body.scrollHeight - oldHeight;
    if (toEnd || !older && !focus) body.scrollTop = body.scrollHeight;
    const el = focus && body.querySelector(`[data-cm-id="${CSS.escape(focus)}"]`);
    if (el) { el.classList.add('cm-focus'); body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - (body.clientHeight - el.offsetHeight) / 2; }
  }
  /* ---------- страница HealKap: о платформе, контакты, адрес, фото (заполняет владелец в панели) ---------- */
  let hkPhotos = [];
  async function openHKPage() {
    open('HealKap', '<div class="sh-empty"><small>Загрузка…</small></div>', 'hkpage');
    let p = {};
    try { const r = await fetch('/api/public/hk-page', { credentials: 'same-origin' }); if (r.ok) p = await r.json(); } catch { }
    if (mode !== 'hkpage') return;
    hkPhotos = p.photos || [];
    const row = (ico, title, val, attrs) => val ? `<${attrs ? 'a' : 'button'} class="row frost" ${attrs || `data-copy="${safe(val)}"`}>
        <span class="row-ico">${icon(ico)}</span><span class="row-text"><b>${title}</b><small${attrs ? ' class="blue"' : ''}>${safe(val)}</small></span>${icon('chev', 'row-chev')}</${attrs ? 'a' : 'button'}>` : '';
    const site = /^https?:\/\//i.test(p.website || '') ? p.website : '';
    const contacts = row('phone', 'Телефон', p.phone, p.phone ? `href="tel:${safe(p.phone.replace(/[^\d+]/g, ''))}"` : '')
      + row('chat', 'Почта', p.email, p.email ? `href="mailto:${safe(p.email)}"` : '')
      + row('globe', 'Сайт', site.replace(/^https?:\/\//i, ''), site ? `href="${safe(site)}" target="_blank" rel="noopener"` : '')
      + row('pinf', 'Адрес', p.address) + row('clock', 'Часы работы', p.hours);
    body.innerHTML = `
      <div class="hkp-head">
        <span class="hkp-ava"><img src="${HK_AVA}" alt="HealKap"></span>
        <h3>HealKap ${badgeOf(null)}</h3>
        <small class="blue">Официальный аккаунт · Медицинская платформа</small>
        <div class="hkp-stats"><span><b>${p.posts || 0}</b> ${p.posts === 1 ? 'публикация' : 'публикаций'}</span></div>
      </div>
      ${p.about ? `<p class="hkp-about">${safe(p.about)}</p>` : ''}
      ${hkPhotos.length ? `<div class="hkp-photos">${hkPhotos.map((u, i) => `<button data-hkp-photo="${i}"><img src="${u}" alt="Фото HealKap" loading="lazy"></button>`).join('')}</div>` : ''}
      ${contacts ? `<p class="bk-label">Контакты</p>${contacts}` : ''}
      ${!p.about && !contacts && !hkPhotos.length ? '<p class="st-note">Информация о платформе скоро появится.</p>' : ''}
      ${window.hkHasChat && window.hkHasChat() ? '<button class="st-btn st-blue" data-hkp-chat="1">Открыть чат HealKap</button>' : ''}`;
  }
  window.openHKPage = openHKPage;
  function openHKComments(id, focus) {
    hkPost = id; postId = null; setReply(null);
    open('Комментарии', '<div class="sh-empty"><small>Загрузка…</small></div>', 'comments');
    $('shAva').innerHTML = patAva();
    input.value = ''; $('shSend').disabled = true;
    renderHKComments(false, focus);
  }
  window.hkOpenComments = openHKComments;
  input.addEventListener('input', () => { $('shSend').disabled = !input.value.trim(); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const t = input.value.trim();
    if (t && hkPost) {
      $('shSend').disabled = true;
      const id = hkPost, toEnd = !replyTo;
      const stillOpen = () => hkPost === id && mode === 'comments';
      window.hkJson('POST', `/app/hk/posts/${id}/comments`, { body: t, replyTo: replyTo ? replyTo.id : null }).then(async r => {
        if (!r.ok) { if (stillOpen()) { toast(r.status === 429 ? 'Слишком часто. Попробуйте через минуту' : 'Не удалось отправить комментарий'); $('shSend').disabled = false; } return; }
        const d = await r.json(); if (Number.isInteger(d.comments)) hkCount(id, d.comments);
        if (!stillOpen()) return;
        input.value = ''; setReply(null);
        renderHKComments(toEnd, toEnd ? null : d.id);
      }).catch(() => { if (stillOpen()) { toast('Нет соединения'); $('shSend').disabled = false; } });
      return;
    }
    if (!t || postId == null) return;
    POSTS[postId].comments.push({ me: true, text: t, ago: 'только что', likes: 0 });
    input.value = ''; $('shSend').disabled = true;
    renderComments(true);
  });

  /* ---------- контакты врача ---------- */
  function openContacts(d) {
    // Телефон в «Контактах» врача не показываем: связь — через запись, звонок и чат HealKap.
    const c = clinicOf(d), addr = d.uid ? d.address : safe(d.address || '');   // у врачей с сервера поля уже экранированы
    open('Контакты',
      (d.address ? `<button class="row frost" data-copy="${addr}">
        <span class="row-ico">${icon('pinf')}</span>
        <span class="row-text"><b>Адрес приёма</b><small>${addr}</small></span>${icon('chev', 'row-chev')}
      </button>` : '') +
      (c ? `<p class="bk-label">Место работы</p>
      <button class="doc glass" data-action="profile" data-doc="${c.id}">
        <span class="doc-ava">${avaHTML(c)}</span>
        <span class="doc-info">
          <b>${c.full} ${badgeOf(c)}</b>
          <small>${subOf(c)}</small>
          <span class="doc-rate">${c.reviews ? `<em>★ ${c.rating.toFixed(1)}</em> · ${c.reviews.toLocaleString('en-US')} отзывов` : 'Отзывов пока нет'}</span>
        </span>
        ${icon('chev', 'row-chev')}
      </button>` : '') +
      (!c && !d.address ? `<p class="sh-note">Адрес и место работы врач не указал.</p>` : ''), 'contacts');
  }

  /* ---------- образование и сертификаты ---------- */
  function eduDocs(d) {
    const f = d.g === 'f', y0 = gradYear(d), field = FIELD[d.spec];
    const base = d.spec === 'Педиатр' ? 'Педиатрия' : /Стоматолог|Ортодонт/.test(d.spec) ? 'Стоматология' : 'Лечебное дело';
    return [
      { title: 'Диплом врача', head: 'Диплом', sub: 'о высшем медицинском образовании', org: UNI[d.city], year: y0, no: `10${77 + d.id} ${4100000 + d.id * 7919}`,
        text: `${f ? 'освоила' : 'освоил'} программу специалитета по специальности «${base}». Присвоена квалификация «Врач».` },
      { title: 'Ординатура', head: 'Диплом', sub: 'об окончании ординатуры', org: UNI[d.city], year: y0 + 2, no: `01${24 + d.id} ${2300000 + d.id * 6131}`,
        text: `${f ? 'прошла' : 'прошёл'} подготовку в клинической ординатуре по специальности «${field}».` },
      { title: 'Аккредитация специалиста', head: 'Свидетельство', sub: 'об аккредитации специалиста', org: 'Аккредитационная комиссия Министерства здравоохранения', year: 2022 + d.id % 3, no: `77${22 + d.id % 3} ${30000000 + d.id * 48611}`,
        text: `${f ? 'допущена' : 'допущен'} к осуществлению медицинской деятельности по специальности «${field}» сроком на пять лет.` },
      { title: 'Повышение квалификации', head: 'Удостоверение', sub: 'о повышении квалификации', org: 'Академия последипломного медицинского образования', year: 2024 + d.id % 2, no: `ПК ${180000 + d.id * 3571}`,
        text: `${f ? 'прошла' : 'прошёл'} обучение по программе «${field}: современные клинические рекомендации» в объёме 144 часов.` },
    ];
  }
  const paper = (x, d) => `
    <div class="paper"><div class="paper-in">
      <small class="pp-org">${x.org}</small>
      <h4${x.head.length > 8 ? ' class="long"' : ''}>${x.head}</h4>
      <i class="pp-sub">${x.sub}</i>
      <p class="pp-name">${d.full}</p>
      <p class="pp-text">${x.text}</p>
      <div class="pp-foot"><span>№ ${x.no}</span><span>${x.year} г.</span></div>
      <i class="pp-seal"></i>
    </div></div>`;
  let edu = [], eduPh = [];
  function openEdu(d) {
    if (d.uid) {   // настоящий врач: только то, что указано в профиле
      edu = [];
      eduPh = d.education;
      return open('Образование и сертификаты', (d.education.length
        ? d.education.map((x, i) => `<div class="row frost${x.photo ? ' edu-ph' : ''}"${x.photo ? ` data-edu-ph="${i}"` : ''}><span class="row-ico${x.photo && !x.pdf ? ' dipl-ph' : ''}">${x.photo && !x.pdf ? `<img src="${x.photo}" alt="" loading="lazy">` : icon('docs')}</span><span class="row-text"><b>${x.title}</b><small>${[x.place, x.year].filter(Boolean).join(' · ')}</small>${x.photo ? '<em class="dipl-st ok">Фото документа проверено HealKap</em>' : ''}</span></div>`).join('')
        : '<p class="sh-note">Врач пока не добавил сведения об образовании.</p>') +
        (d.verified ? `<p class="sh-note ok">${icon('shield')}Документы проверены HealKap</p>` : '<p class="sh-note">Документы ещё не проверены HealKap.</p>'), 'edu');
    }
    edu = eduDocs(d);
    open('Образование и сертификаты',
      `<p class="sh-note ok">${icon('shield')}Документы загружены врачом и проверены HealKap</p>
      <div class="edu">${edu.map((x, i) => `
        <button class="edoc" data-edu="${i}">
          ${paper(x, d)}
          <b>${x.title}</b><small>${x.year} · ${x.org}</small>
        </button>`).join('')}</div>`, 'edu');
  }

  document.addEventListener('click', e => {
    if (e.target.closest('[data-action="hk-page"]')) return openHKPage();
    const hc = e.target.closest('[data-hk-comments]');
    if (hc) return openHKComments(hc.dataset.hkComments);
    const hp = e.target.closest('[data-hkp-photo]');
    if (hp && mode === 'hkpage') return openViewer({ src: hkPhotos[+hp.dataset.hkpPhoto], cap: 'HealKap' });
    if (e.target.closest('[data-hkp-chat]') && mode === 'hkpage') { close(); window.openHKChat && window.openHKChat(); return; }
    if (e.target.closest('[data-hk-cm-more]') && hkPost && mode === 'comments') return renderHKComments(false, null, true);
    const hl = e.target.closest('[data-hk-cm-like]');
    if (hl && hkPost) {
      const on = hl.classList.contains('liked'); // класс уже переключил общий обработчик лайков
      window.hkJson('POST', `/app/hk/comments/${hl.dataset.hkCmLike}/like`, { on }).then(r => r.ok && r.json()).then(d => {
        if (!d) return; hl.classList.toggle('liked', d.liked); hl.dataset.likes = d.likes - (d.liked ? 1 : 0); hl.querySelector('span').textContent = d.likes;
      }).catch(() => {});
      return;
    }
    const hr = e.target.closest('[data-hk-cm-reply]');
    if (hr && hkPost) return setReply(hr.dataset.hkCmReply, hr.dataset.name);
    if (e.target.closest('[data-sh-reply-x]')) return setReply(null);
    const hd = e.target.closest('[data-hk-cm-del]');
    if (hd && hkPost) { const id = hkPost; window.hkJson('POST', `/app/hk/comments/${hd.dataset.hkCmDel}/delete`, {}).then(async r => { if (!r.ok) return toast('Не удалось удалить'); const d = await r.json(); if (Number.isInteger(d.comments)) hkCount(id, d.comments); if (hkPost === id && mode === 'comments') renderHKComments(); }).catch(() => toast('Нет соединения')); return; }
    const cm = e.target.closest('[data-comments]');
    if (cm) return openComments(+cm.dataset.comments);
    const sh = e.target.closest('[data-sheet]');
    if (sh && curDoc) return sh.dataset.sheet === 'contacts' ? openContacts(curDoc) : openEdu(curDoc);
    if (!mode || !e.target.closest('#sheet')) return;
    const like = e.target.closest('.cm-like');
    if (like && postId != null) { POSTS[postId].comments[+like.dataset.cm].liked = like.classList.contains('liked'); return; }
    const del = e.target.closest('[data-cm-del]');
    if (del) { POSTS[postId].comments.splice(+del.dataset.cmDel, 1); renderComments(); return; }
    const ep = e.target.closest('[data-edu-ph]');
    if (ep) { const x = eduPh[+ep.dataset.eduPh]; if (x && x.photo) { if (x.pdf) window.open(x.photo, '_blank'); else openViewer({ src: x.photo, cap: x.title, priv: false }); } return; }
    const ed = e.target.closest('[data-edu]');
    if (ed) { const x = edu[+ed.dataset.edu]; openViewer({ html: paper(x, curDoc), cap: `${x.title} · ${x.year}` }); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) {
      if (navigator.clipboard) navigator.clipboard.writeText(cp.dataset.copy).then(() => toast('Адрес скопирован'), () => toast(cp.dataset.copy));
      else toast(cp.dataset.copy);
      return;
    }
    if (e.target.closest('[data-action="profile"], [data-action="page-uid"]')) close();
  });

  /* ---------- корзина и оформление заказа ----------
     Заказ уходит продавцу (один продавец — один заказ). Оплата — при получении: онлайн-оплаты на платформе нет.
     Стоимость и сроки доставки продавец согласует с покупателем в чате HealKap. */
  let step = 'cart', ship = 'delivery', addr = '', comment = '', done = null, sending = false;
  const items = () => [...CART].map(([i, q]) => ({ p: pById(i), i, q })).filter(x => x.p && x.p.inStock);
  const offItems = () => [...CART.keys()].map(pById).filter(p => p && !p.inStock), goneIds = () => window.HK_MARKET_LOADED ? [...CART.keys()].filter(i => !pById(i)) : [];   // нет в наличии и снятые с продажи
  const qtyAll = () => items().reduce((a, x) => a + x.q, 0);
  const plural = (n, a, b, c) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };
  const signed = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch (_) { return false; } };
  const mApi = async (method, url, data) => {
    const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'http_' + r.status), { code: j.error, status: r.status, data: j });
    return j;
  };
  // One unresolved checkout per account on this device. Only the random ID persists,
  // not the address, comment or basket. Keep it even after a timeout/reload.
  const orderIntent = (create = true) => {
    if (!window.HK_UID) throw Object.assign(new Error('unauthorized'), { code: 'unauthorized' });
    const key = 'hk_market_intent:' + window.HK_UID;
    let id = localStorage.getItem(key);
    if (!id && create) { id = crypto.randomUUID(); localStorage.setItem(key, id); }
    return id ? { key, id, uid: window.HK_UID } : null;
  };
  const clearOrderIntent = (pending) => { if (pending && localStorage.getItem(pending.key) === pending.id) localStorage.removeItem(pending.key); };
  const ORDER_ERR = {
    order_intent_conflict: 'Предыдущий заказ уже оформлен. Проверьте его в «Мои заказы»',
    addr_required: 'Укажите адрес доставки', product_unavailable: 'Часть товаров уже не продаётся, корзина обновлена',
    price_changed: 'Цена изменилась. Проверьте корзину', own_product: 'Свой товар заказать нельзя', demo_product: 'Демо товар, купить нельзя', out_of_stock: 'Товара нет в наличии', no_delivery: 'Этот товар нельзя доставить, выберите самовывоз',
    no_pickup: 'Этот товар только с доставкой, выберите доставку', place_closed: 'Этот филиал закрыт, выберите другой', unauthorized: 'Войдите в аккаунт, чтобы оформить заказ',
  };
  const orderErr = e => (ORDER_ERR[e.code] || 'Не удалось оформить заказ. Проверьте интернет') + (e.data && e.data.title ? `: «${e.data.title}»` : '');
  function totals() {
    const total = {}, full = {}, save = {};   // по валютам
    items().forEach(({ p, q }) => { const c = p.currency; total[c] = (total[c] || 0) + p.price * q; full[c] = (full[c] || 0) + (p.oldPrice || p.price) * q; });
    for (const c in full) if (full[c] - total[c] > .004) save[c] = full[c] - total[c];
    return { total, full, save: Object.keys(save).length ? save : null };
  }
  // Какие способы получения подходят всем товарам корзины.
  const shipOk = k => items().every(({ p }) => p[k]);
  // Филиалы для самовывоза: у продавца, у которого их несколько, покупатель выбирает сам. Один филиал сервер ставит без вопроса.
  const placeOf = {};   // продавец: выбранный филиал
  const placed = () => [...new Map(items().map(({ p }) => [p.seller.uid, p])).values()].map(p => ({ p, uid: p.seller.uid, list: (window.HK_PLACES || {})[p.seller.uid] || [] })).filter(x => x.list.length > 1);
  const placeNeed = () => ship === 'pickup' && placed().some(x => !x.list.some(b => b.id === placeOf[x.uid]));
  const sellersN = () => new Set(items().map(x => x.p.seller.uid)).size, ordersN = () => new Set(items().map(x => x.p.seller.uid + x.p.currency)).size;
  const sumRows = t => `
    <div class="ct-sum frost">
      <p><span>Товары (${qtyAll()})</span><b>${rubAll(t.full)}</b></p>
      ${t.save ? `<p><span>Скидка</span><b class="green">−${rubAll(t.save)}</b></p>` : ''}
      <p class="ct-total"><span>Итого</span><b>${rubAll(t.total)}</b></p>
    </div>`;
  // Цена или валюта изменились с тех пор, как товар положили в корзину.
  const wasPrice = (p, i, q) => { const w = SAVED.was(i); return w && (w.price !== p.price || w.currency !== p.currency) ? `<small class="ct-was">Раньше: ${rub(w.price * q, w.currency)}</small>` : ''; };
  // Витрина ещё грузится или не загрузилась: по hk-market экран перерисуется сам.
  const marketWait = () => window.HK_MARKET_BUSY ? '<div class="sh-empty"><small>Загрузка…</small></div>' : '<div class="sh-empty"><b>Нет связи с сервером</b><button class="appt-btn glass blue ct-go" data-market-retry>Повторить</button></div>';
  function renderCart() {
    const list = items();
    if (done) {
      $('shTitle').textContent = done.length > 1 ? 'Заказы оформлены' : 'Заказ оформлен';
      body.innerHTML = `<div class="ct-done">
        <span class="ct-ok">${icon('shield')}</span>
        <b>Спасибо за заказ!</b>
        <small>${done.map(o => `HK-${o.no}, ${safe(o.seller)}`).join('<br>')}<br>Продавец подтвердит заказ и напишет вам в чат HealKap. Оплата при получении.</small>
        <p>${rubAll(done.reduce((s, o) => (s[o.currency] = (s[o.currency] || 0) + o.total, s), {}))}</p>
        <button class="appt-btn glass blue" data-cart-act="orders">Мои заказы</button>
        <button class="appt-btn glass ct-back" data-cart-act="close">Готово</button></div>`;
      return;
    }
    const off = offItems(), gone = goneIds();
    if (!list.length) step = 'cart';
    if (!window.HK_MARKET_LOADED && CART.size) { $('shTitle').textContent = 'Корзина'; body.innerHTML = marketWait(); return; }
    if (!list.length && !off.length && !gone.length) {
      $('shTitle').textContent = 'Корзина';
      body.innerHTML = `<div class="sh-empty"><b>В корзине пока пусто</b><small>Добавьте товары в HealMarket</small>
        <button class="appt-btn glass blue ct-go" data-cart-act="close">Перейти к товарам</button></div>`;
      return;
    }
    const t = totals();
    if (!shipOk(ship)) ship = shipOk('delivery') ? 'delivery' : 'pickup';
    if (step === 'cart') {
      $('shTitle').textContent = list.length ? `Корзина · ${qtyAll()}` : 'Корзина';
      body.innerHTML = list.map(({ p, i, q }) => `
        <div class="ct-item frost">
          <img src="${pImg(p)}" alt="${safe(p.title)}">
          <div class="ct-info">
            <p class="ct-title" data-no-i18n>${safe(p.title)}</p>
            <small>${sellerOf(p).short}</small>
            <div class="ct-row">
              <b>${rub(p.price * q, p.currency)}${wasPrice(p, i, q)}</b>
              <span class="ct-step">
                <button data-cart-q="${i}" data-d="-1" aria-label="Меньше">${q === 1 ? icon('trash') : '−'}</button>
                <i>${q}</i>
                <button data-cart-q="${i}" data-d="1" aria-label="Больше">+</button>
              </span>
            </div>
          </div>
        </div>`).join('') + off.map(p => `
        <div class="ct-item frost ct-off">
          <img src="${pImg(p)}" alt="${safe(p.title)}">
          <div class="ct-info"><p class="ct-title" data-no-i18n>${safe(p.title)}</p><small>${sellerOf(p).short}</small>
            <div class="ct-row"><b>Нет в наличии</b><span class="ct-step"><button data-cart-rm="${p.id}" aria-label="Убрать из корзины">${icon('trash')}</button></span></div></div>
        </div>`).join('') + (gone.length ? `<div class="ct-item frost ct-gone"><b>Больше не продаётся: ${gone.length}</b><span class="ct-step"><button data-cart-rm="gone" aria-label="Убрать из корзины">${icon('trash')}</button></span></div>` : '') +
        (!list.length ? '' : sumRows(t) +
        (sellersN() > 1 ? `<p class="sh-note">Товары от нескольких продавцов. Отдельных заказов: ${ordersN()}.</p>` : ordersN() > 1 ? `<p class="sh-note">Цены в разных валютах. Отдельных заказов: ${ordersN()}.</p>` : '') +
        `<button class="appt-btn glass blue ct-main" data-cart-act="next">Оформить заказ · ${rubAll(t.total)}</button>`);
    } else {
      $('shTitle').textContent = 'Оформление';
      const grp = (rows) => `<div class="set-group glass co-group">${rows}</div>`;
      const opt = (k, ico, l, ok) => `<button class="set-row${ship === k ? ' on' : ''}${ok ? '' : ' off'}" data-seg-set="ship:${k}"${ok ? '' : ' disabled'}><span class="set-ico">${icon(ico)}</span><b>${l}</b>${ok ? (ship === k ? `<span class="co-on">${icon('check1')}</span>` : '') : '<small>недоступно для товаров в корзине</small>'}</button>`;
      const need = ship === 'delivery' ? (addr.trim().length < 5 ? 'Укажите адрес доставки' : '') : placeNeed() ? 'Выберите филиал' : '';
      const from = placed(), one = sellersN() === 1;
      const places = from.map(x => `<div class="set-row co-info"><span class="set-ico">${icon('pinf')}</span><b>Выберите филиал${one ? '' : `<span class="co-sel">${sellerOf(x.p).short}</span>`}</b></div>` +
        x.list.map(b => { const on = placeOf[x.uid] === b.id; return `<button class="set-row co-place${on ? ' on' : ''}" data-place="${x.uid}:${b.id}" aria-pressed="${on}"><span class="co-pl"><b>${safe(b.name)}</b>${b.address ? `<small>${safe(b.address)}</small>` : ''}</span>${on ? `<span class="co-on">${icon('check1')}</span>` : ''}</button>`; }).join('')).join('');
      body.innerHTML = `<h4 class="tg-h">Получение</h4>${grp(opt('delivery', 'truck', 'Доставка', shipOk('delivery')) + opt('pickup', 'pin', 'Самовывоз у продавца', shipOk('pickup')) +
        (ship === 'delivery'
          ? `<label class="set-row co-field"><span class="set-ico">${icon('pinf')}</span><input id="ctAddr" type="text" maxlength="300" placeholder="Город, улица, дом, квартира" value="${safe(addr)}" autocomplete="street-address"></label>
             <div class="set-row co-info"><span class="set-ico">${icon('chat')}</span><b>Стоимость и срок доставки продавец сообщит в чате</b></div>`
          : places + `<div class="set-row co-info"><span class="set-ico">${icon('chat')}</span><b>${from.length === sellersN() ? 'Время получения продавец сообщит в чате' : 'Адрес и время получения продавец сообщит в чате'}</b></div>`))}
        <h4 class="tg-h">Комментарий продавцу</h4>${grp(`<label class="set-row co-field"><span class="set-ico">${icon('edit')}</span><input id="ctComment" type="text" maxlength="500" placeholder="Например, удобное время" value="${safe(comment)}"></label>`)}
        <h4 class="tg-h">Оплата</h4>${grp(`<div class="set-row co-info"><span class="set-ico">${icon('wallet')}</span><b>При получении наличными или картой продавцу</b></div>`)}
        <h4 class="tg-h">Итого</h4>${grp(`
          <div class="set-row"><b>Товары (${qtyAll()})</b><small>${rubAll(t.full)}</small></div>
          ${t.save ? `<div class="set-row"><b>Скидка</b><small class="green">−${rubAll(t.save)}</small></div>` : ''}
          <div class="set-row co-total"><b>Итого</b><small>${rubAll(t.total)}${ship === 'delivery' ? ' + доставка' : ''}</small></div>`)}
        <div class="co-btns">
          <button class="appt-btn glass blue ct-main" id="ctConfirm" data-cart-act="confirm"${need || sending ? ' disabled' : ''}>${sending ? 'Отправляем…' : need || 'Подтвердить заказ'}</button>
          <button class="appt-btn glass ct-back" data-cart-act="back">Назад в корзину</button>
        </div>`;
    }
  }
  async function recoverOrder() {
    try {
      const pending = orderIntent(false);
      if (!pending) return;
      const r = await mApi('GET', '/app/orders/intents/' + pending.id);
      if (mode !== 'cart' || sending || done || pending.uid !== window.HK_UID || localStorage.getItem(pending.key) !== pending.id) return;
      if (Array.isArray(r.orders) && r.orders.length) {
        clearOrderIntent(pending); done = r.orders; step = 'cart'; renderCart();
        SAVED.sync(true); window.dispatchEvent(new Event('hk-orders'));
      }
    } catch (_) {} // offline: the same intent remains available for a later retry
  }
  function openCart() { step = 'cart'; done = null; hkLoadMarket(); open('Корзина', '', 'cart'); renderCart(); SAVED.sync(true); recoverOrder(); }
  // Список изменился на другом устройстве: обновить открытую корзину, избранное или карточку. Во время оформления не трогаем поля.
  document.addEventListener('click', e => { if (e.target.closest('#sheet [data-market-retry]')) { hkLoadMarket(); listsPaint(); } });
  const listsPaint = () => { if (mode === 'cart' && step === 'cart' && !done) renderCart(); else if (mode === 'favs') body.innerHTML = favHTML(); else if (mode === 'product' && pdI) $('pdBar').innerHTML = pdBar(pdI); };
  window.addEventListener('hk-saved', listsPaint); window.addEventListener('hk-market', listsPaint);
  window.hkOpenCart = openCart;
  $('cartFab').addEventListener('click', openCart);
  document.addEventListener('input', e => {
    if (e.target.id === 'ctComment') { comment = e.target.value; return; }
    if (e.target.id !== 'ctAddr') return;
    addr = e.target.value;
    const b = $('ctConfirm'); if (b) { b.disabled = sending || addr.trim().length < 5; b.textContent = sending ? 'Отправляем…' : b.disabled ? 'Укажите адрес доставки' : 'Подтвердить заказ'; }
  });
  document.addEventListener('click', async e => {
    if (mode !== 'cart' || !e.target.closest('#sheet')) return;
    const q = e.target.closest('[data-cart-q]');
    if (q) {
      const i = q.dataset.cartQ, n = (CART.get(i) || 0) + +q.dataset.d;
      if (n <= 0) CART.delete(i); else CART.set(i, Math.min(n, 9));
      cartSync(); renderCart(); return;
    }
    const rm = e.target.closest('[data-cart-rm]');
    if (rm) { (rm.dataset.cartRm === 'gone' ? goneIds() : [rm.dataset.cartRm]).forEach(i => CART.delete(i)); cartSync(); renderCart(); return; }
    const sg = e.target.closest('[data-seg-set]');
    if (sg && !sg.disabled) { ship = sg.dataset.segSet.split(':')[1]; renderCart(); return; }
    const pl = e.target.closest('[data-place]');
    if (pl) { const [uid, id] = pl.dataset.place.split(':'); placeOf[uid] = id; renderCart(); return; }
    const a = e.target.closest('[data-cart-act]');
    if (!a) return;
    const act = a.dataset.cartAct;
    if (act === 'close') { close(); if (!done && typeof show === 'function') show('market'); return; }
    if (act === 'orders') { close(); show('orders'); return; }
    if (act === 'next') {
      if (!signed()) { toast('Войдите в аккаунт, чтобы оформить заказ'); return; }
      step = 'checkout'; renderCart(); return;
    }
    if (act === 'back') { step = 'cart'; renderCart(); return; }
    if (act === 'confirm' && !sending) {
      sending = true; renderCart();
      const list = items();
      let pending;
      try {
        pending = orderIntent();
        const r = await mApi('POST', '/app/orders', { intent: pending.id, items: list.map(({ p, i, q }) => ({ id: i, qty: q, price: p.price, currency: p.currency })), ship, addr: ship === 'delivery' ? addr.trim() : undefined, places: ship === 'pickup' && placed().length ? placed().map(x => ({ seller: x.uid, branch: placeOf[x.uid] })) : undefined, comment: comment.trim() || undefined });
        if (!Array.isArray(r.orders) || !r.orders.length) throw new Error('incomplete order receipt');
        clearOrderIntent(pending);
        if (window.HK_UID !== pending.uid) { sending = false; return; }
        done = r.orders; list.forEach(x => CART.delete(x.i)); comment = ''; step = 'cart'; cartSync();
        try { window.hkHaptic && hkHaptic('success'); } catch (_) {}
        window.dispatchEvent(new Event('hk-orders'));
      } catch (err) {
        toast(orderErr(err));
        if (err.code === 'order_intent_conflict' && Array.isArray(err.data?.orders) && err.data.orders.length) {
          // The previous checkout succeeded, but the current basket differs. Show its receipt,
          // do not silently create a second order or delete the newly edited basket.
          clearOrderIntent(pending);
          if (window.HK_UID !== pending.uid) { sending = false; return; }
          done = err.data.orders; step = 'cart';
          window.dispatchEvent(new Event('hk-orders'));
          SAVED.sync(true);
        }
        if (err.code === 'price_changed') { step = 'cart'; SAVED.saw(list.filter(x => !SAVED.was(x.i)).map(x => [x.i, { price: x.p.price, currency: x.p.currency }])); }   // там видны прежняя и новая цена
        if (['product_unavailable', 'price_changed', 'out_of_stock', 'no_delivery', 'no_pickup', 'place_closed'].includes(err.code) && window.hkLoadMarket) await hkLoadMarket(true);
      }
      sending = false; renderCart();
    }
  });

  /* ---------- карточка товара ---------- */
  function pdBar(i) {
    const p = pById(i), q = CART.get(i);
    const fav = `<button class="pd-fav${FAVP.has(i) ? ' on' : ''}" data-pd-fav="${i}" aria-label="В избранное">${icon('heart')}</button>`;
    if (!p || !p.inStock) return fav + `<button class="pd-buy" disabled>${p && p.demo ? 'Не продаётся' : 'Нет в наличии'}</button>`;
    return q ? `${fav}<div class="pd-step"><button data-pd-q="${i}" data-d="-1">−</button><b>${q}</b><button data-pd-q="${i}" data-d="1">+</button></div>
      <button class="pd-buy go" data-pd-cart="1">Перейти в корзину</button>`
    : `${fav}<button class="pd-buy" data-pd-add="${i}">В корзину · ${rub(p.price, p.currency)}</button>`;
  }
  let pdI = null;
  function openProduct(i) {
    const p = pById(i); if (!p) { toast('Товар больше не продаётся'); return; }
    pdI = i;
    const sel = sellerOf(p), checkup = p.kind === 'checkup';
    const fact = (ico, l, sub) => `<div class="pd-row"><span class="set-ico">${icon(ico)}</span><span class="pd-t"><b>${l}</b><small>${sub}</small></span></div>`;
    const ships = (checkup ? fact('pin', 'Проходится у продавца', 'время согласуете в чате')
      : (p.delivery ? fact('truck', 'Доставка', 'стоимость уточните в чате с продавцом') : '') + (p.pickup ? fact('pin', 'Самовывоз у продавца', 'бесплатно') : '')) +
      fact('wallet', 'Оплата', 'При получении наличными или картой продавцу');
    open(p.category, `
      <div class="pd">
        <div class="pd-media"><div class="pd-img pd-gal">${p.photos.map((ph, k) => `<img src="${pImg(p, k)}" alt="${safe(p.title)}"${k ? ' loading="lazy"' : ''}>`).join('')}</div>
        ${p.photos.length > 1 ? `<div class="pd-dots">${p.photos.map((_, k) => `<i${k ? '' : ' class="on"'}></i>`).join('')}</div>` : ''}</div>
        <div class="pd-price"><b>${rub(p.price, p.currency)}</b>${p.oldPrice ? `<s>${rub(p.oldPrice, p.currency)}</s><span class="pd-off">−${Math.round((1 - p.price / p.oldPrice) * 100)}%</span>` : ''}</div>
        <h3 class="pd-title" data-no-i18n>${safe(p.title)}</h3>
        <div class="pd-meta"><span class="pd-stock${p.inStock ? '' : ' off'}">${p.inStock ? icon('check1') : ''}<span>${p.demo ? 'Демо товар, купить нельзя' : !p.inStock ? 'Нет в наличии' : checkup ? 'Можно записаться' : 'В наличии'}</span></span>${p.demo ? '' : `<span>${icon('shield')}<span>Проверено HealKap</span></span>`}${goodStats(p)}</div>
        <div class="set-group glass pd-group">
          <div class="pd-row" role="button" ${sellerAttrs(sel)}><span class="ava">${avaHTML(sel)}</span><span class="pd-t"><small>${checkup ? 'Проводит' : 'Продавец'}</small><b>${sel.full}</b>${sel.reviews ? `<small>${rateLine(sel)}</small>` : ''}</span>${icon('chev')}</div>
          ${p.demo ? '' : `<button class="pd-row" type="button" data-pd-chat="${p.seller.uid}"><span class="set-ico">${icon('chat')}</span><span class="pd-t"><b>Написать продавцу</b></span>${icon('chev')}</button>`}
        </div>
        ${p.demo ? '' : `<div class="set-group glass pd-group">${ships}</div>`}
        ${p.descr ? `<h4>Описание</h4><p class="pd-desc" data-no-i18n>${safe(p.descr)}</p>` : ''}
        ${p.specs && p.specs.length ? `<h4>Характеристики</h4><dl class="pd-specs"${p.tr ? ' data-no-i18n' : ''}>${p.specs.map(([k, v]) => `<div><dt>${safe(k)}</dt><dd>${safe(v)}</dd></div>`).join('')}</dl>` : ''}
        ${p.demo ? '' : `<button class="pd-report" data-pd-report="${p.id}">Пожаловаться на товар</button>`}
      </div>
      <div class="pd-bar" id="pdBar">${pdBar(i)}</div>`, 'product');
    sheet.classList.add('tall');
    if (p.views !== undefined && signed() && !p.seen) { p.seen = true; mApi('POST', `/app/demo776/goods/${p.id}/view`).catch(() => {}); }   // просмотр от человека один раз
  }
  // Листание фото товара: точки под галереей.
  document.addEventListener('scroll', e => {
    const g = e.target.closest && e.target.closest('.pd-gal'); if (!g) return;
    const k = Math.round(g.scrollLeft / g.clientWidth);
    g.parentElement.querySelectorAll('.pd-dots i').forEach((d, j) => d.classList.toggle('on', j === k));
  }, true);
  document.addEventListener('click', async e => {
    const pr = e.target.closest('[data-promo]');
    if (pr) { openProduct(pr.dataset.promo); return; }
    const card = e.target.closest('.product[data-product]');
    if (card && !e.target.closest('button, [data-action]')) { openProduct(card.dataset.product); return; }
    if (mode !== 'product' || !e.target.closest('#sheet')) return;
    const bar = () => { $('pdBar').innerHTML = pdBar(pdI); };
    const add = e.target.closest('[data-pd-add]');
    if (add) { CART.set(pdI, 1); cartSync(); bar(); return; }
    const q = e.target.closest('[data-pd-q]');
    if (q) { const n = (CART.get(pdI) || 0) + +q.dataset.d; if (n <= 0) CART.delete(pdI); else CART.set(pdI, Math.min(n, 9)); cartSync(); bar(); return; }
    const f = e.target.closest('[data-pd-fav]');
    if (f) { FAVP.has(pdI) ? FAVP.delete(pdI) : FAVP.add(pdI); goodLike(pdI); favSync(); bar(); document.querySelectorAll(`[data-pfav="${pdI}"]`).forEach(b => b.classList.toggle('on', FAVP.has(pdI))); return; }
    if (e.target.closest('[data-pd-cart]')) { close(); setTimeout(openCart, 250); return; }
    const ch = e.target.closest('[data-pd-chat]');
    if (ch) {
      if (!signed()) { toast('Войдите в аккаунт, чтобы написать продавцу'); return; }
      const p = pById(pdI);
      if (window.HK_UID && p.seller.uid === window.HK_UID) { toast('Это ваш товар'); return; }
      close(); setTimeout(() => window.hkChatWithUser && hkChatWithUser(p.seller.uid, p.seller.name, p.seller.avatar), 250); return;
    }
    const rp = e.target.closest('[data-pd-report]');
    if (rp) {
      if (!signed()) { toast('Войдите в аккаунт, чтобы пожаловаться'); return; }
      if (rp.dataset.armed !== '1') { rp.dataset.armed = '1'; rp.textContent = 'Отправить жалобу в HealKap?'; return; }
      try { await mApi('POST', '/app/complaints', { targetType: 'product', targetId: rp.dataset.pdReport, text: 'Жалоба на товар из HealMarket' }); rp.textContent = 'Жалоба отправлена в HealKap'; rp.disabled = true; }
      catch (_) { toast('Не удалось отправить жалобу'); }
    }
  });

  /* ---------- избранные товары ---------- */
  function favHTML() {
    if (!window.HK_MARKET_LOADED && FAVP.size) return marketWait();
    const list = [...FAVP].map(pById).filter(Boolean);
    if (!list.length) return `<div class="empty-fav">${icon('heart')}<b>Пока пусто</b><p>Нажимайте на сердечко у товара, чтобы сохранить его здесь</p></div>`;
    return '<div class="fav-list">' + list.map(p => `
      <div class="fav-row" data-fav-open="${p.id}">
        <img src="${pImg(p)}" alt="">
        <div><b>${rub(p.price, p.currency)}</b>${p.oldPrice ? `<s>${rub(p.oldPrice, p.currency)}</s>` : ''}<p data-no-i18n>${safe(p.title)}</p>${p.inStock ? '' : `<small>${p.demo ? 'Не продаётся' : 'Нет в наличии'}</small>`}</div>
        <button class="p-fav on" data-fav-rm="${p.id}" aria-label="Убрать">${icon('heart')}</button>
      </div>`).join('') + '</div>';
  }
  document.querySelector('.favs-btn').addEventListener('click', () => { hkLoadMarket(); open('Избранное', favHTML(), 'favs'); SAVED.sync(true); });
  document.addEventListener('click', e => {
    if (mode !== 'favs' || !e.target.closest('#sheet')) return;
    const rm = e.target.closest('[data-fav-rm]');
    if (rm) {
      const i = rm.dataset.favRm; FAVP.delete(i); goodLike(i); favSync();
      document.querySelectorAll(`[data-pfav="${i}"]`).forEach(b => b.classList.remove('on'));
      body.innerHTML = favHTML(); return;
    }
    const o = e.target.closest('[data-fav-open]');
    if (o) openProduct(o.dataset.favOpen);
  });

  /* ---------- настройки: язык, безопасность, устройства ---------- */
  const LANGS = [['ru', 'Русский', 'Russian'], ['en', 'English', 'English'], ['hy', 'Հայերեն', 'Armenian'], ['af', 'Afrikaans', 'Afrikaans'], ['sq', 'Shqip', 'Albanian'], ['ar', 'العربية', 'Arabic'], ['az', 'Azərbaycanca', 'Azerbaijani'], ['be', 'Беларуская', 'Belarusian'], ['bg', 'Български', 'Bulgarian'], ['ka', 'ქართული', 'Georgian'], ['de', 'Deutsch', 'German'], ['el', 'Ελληνικά', 'Greek'], ['he', 'עברית', 'Hebrew'], ['es', 'Español', 'Spanish'], ['it', 'Italiano', 'Italian'], ['kk', 'Қазақша', 'Kazakh'], ['nl', 'Nederlands', 'Dutch'], ['pl', 'Polski', 'Polish'], ['pt', 'Português', 'Portuguese'], ['ro', 'Română', 'Romanian'], ['sr', 'Српски', 'Serbian'], ['tr', 'Türkçe', 'Turkish'], ['uk', 'Українська', 'Ukrainian'], ['uz', 'Oʻzbekcha', 'Uzbek'], ['fr', 'Français', 'French'], ['cs', 'Čeština', 'Czech']];
  /* язык: выбор пользователя (hk_lang) или язык системы устройства */
  window.HK_LANGS = LANGS;
  const sysCode = window.HK_LANG || 'ru';
  const sysLang = LANGS.find(x => x[0] === sysCode) || LANGS[0];
  let lang = sysLang[0];
  document.documentElement.lang = lang;
  $('langVal').textContent = sysLang[1];
  const tgRow = (attr, val, title, sub, on) => `
    <button class="tg-row" ${attr}="${val}"><div><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>${on ? '<svg class="tg-check" viewBox="0 0 24 24"><path d="M4.5 12.8l4.6 4.6L19.5 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</button>`;
  const CAT_ICO = { 'Все': 'grid', 'Уход за зубами': 'shield', 'Отбеливание': 'star', 'Гигиена': 'shield', 'Уход за кожей': 'heart', 'Приборы': 'devices', 'Медтехника': 'devices', 'Витамины': 'heart', 'Ортопедия': 'user', 'Чекапы': 'calendar', 'Другое': 'grid' };
  const nTov = n => n + (n % 10 === 1 && n % 100 !== 11 ? ' товар' : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? ' товара' : ' товаров');
  const filtHTML = () => `<h4 class="st-h">Сортировка</h4>
    <div class="set-group glass filt-group">${Object.entries(SORTS).map(([k, t]) => `
    <button class="set-row${marketSort === k ? ' on' : ''}" data-fsort="${k}" aria-pressed="${marketSort === k}"><b>${t}</b>${marketSort === k ? icon('check1', 'row-chev') : ''}</button>`).join('')}</div>
    <h4 class="st-h">Категория товара</h4>
    <div class="set-group glass filt-group">${cats.map(c => `
    <button class="set-row${activeCat === c ? ' on' : ''}" data-fcat="${c}"><span class="set-ico">${icon(CAT_ICO[c] || 'grid')}</span><b>${c}</b><small>${nTov(c === 'Все' ? PRODUCTS.length : PRODUCTS.filter(p => p.category === c).length)}</small></button>`).join('')}</div>
    <button class="st-btn st-blue" data-fshow="1">Показать товары</button>`;
  const SEC = { bio: true };
  // Двухфакторная защита — настоящая, на сервере: код из приложения аутентификатора при каждом входе.
  let TFA = null;   // { enabled, backupLeft, needPassword } с сервера
  const tfaSmall = () => !TFA ? 'Проверяем…' : TFA.enabled ? `Включена · запасных кодов: ${TFA.backupLeft}` : 'Код из приложения аутентификатора при входе';
  const tfaLow = () => !!(TFA && TFA.enabled && TFA.backupLeft <= 2);   // строка о запасных кодах видна, только когда их почти не осталось
  const tfaLowT = () => TFA && !TFA.backupLeft ? 'Запасных кодов не осталось' : 'Осталось мало запасных кодов';
  async function tfaLoad() {
    try { const r = await fetch('/api/app/me/2fa', { credentials: 'same-origin' }); TFA = r.ok ? await r.json() : null; } catch { TFA = null; }
    const row = $('tfaRow'); if (!row || mode !== 'security') return;
    row.querySelector('small').textContent = TFA ? tfaSmall() : 'Доступно после входа в аккаунт';
    const sw = row.querySelector('[data-sw]'); if (sw) sw.classList.toggle('on', !!(TFA && TFA.enabled));
    const extra = $('tfaMore'); if (extra) { extra.hidden = !tfaLow(); extra.querySelector('b').textContent = tfaLowT(); }
    const pc = $('pwCode'); if (pc && TFA) pc.hidden = !TFA.enabled;
  }
  const E2 = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tfaPost = async (url, b) => { const r = await window.hkJson('POST', url, b); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(), { code: j.error || r.status }); return j; };
  const TFA_ERR = { bad_password: 'Неверный пароль', bad_code: 'Код не подходит. Проверьте время на телефоне и попробуйте следующий код', setup_expired: 'Время вышло, начните заново', already_enabled: 'Защита уже включена', 429: 'Слишком часто. Попробуйте через минуту' };
  const pwField = () => TFA && TFA.needPassword ? '<input type="password" id="tfaPw" placeholder="Пароль от аккаунта" autocomplete="current-password">' : '';
  const codesHTML = (codes, title) => `
    <div class="tfa-done">${title ? `<b>${title}</b>` : ''}<p class="st-note">Сохраните запасные коды в надёжном месте. Каждый код срабатывает один раз и пригодится, если телефона с приложением не будет под рукой. Больше мы их не покажем.</p></div>
    <div class="tfa-codes">${codes.map(c => `<code>${E2(c)}</code>`).join('')}</div>
    <button class="st-btn" type="button" data-tfa="copy">Скопировать коды</button>
    <button class="st-btn st-blue" type="button" data-tfa="back">Я сохранил коды</button>`;
  let tfaCodes = [];
  function tfaStart() {
    open('Двухфакторная защита', `
      <p class="st-note">При входе, кроме пароля, понадобится шестизначный код из приложения аутентификатора на телефоне: Google Authenticator, Microsoft Authenticator, 1Password, «Пароли» на iPhone и другие.</p>
      <form class="st-form" id="tfaF1" autocomplete="off">${pwField()}<p class="st-err" id="tfaErr"></p>
      <button class="st-btn st-blue" type="submit">Продолжить</button></form>`, 'tfa');
    $('tfaF1').addEventListener('submit', async e => {
      e.preventDefault(); const b = e.target.querySelector('button[type=submit]'); b.disabled = true;
      try { tfaSetup(await tfaPost('/app/me/2fa/setup', TFA && TFA.needPassword ? { password: $('tfaPw').value } : {})); }
      catch (err) { $('tfaErr').textContent = TFA_ERR[err.code] || 'Не получилось. Попробуйте ещё раз'; b.disabled = false; }
    });
    setTimeout(() => { const p = $('tfaPw'); if (p) p.focus({ preventScroll: true }); }, 350);
  }
  function tfaSetup(st) {
    body.innerHTML = `
      <ol class="tfa-steps"><li>Отсканируйте QR код в приложении аутентификаторе или добавьте ключ вручную.</li><li>Введите шестизначный код, который покажет приложение.</li></ol>
      <div class="tfa-qr"><img src="${E2(st.qr)}" alt="QR код для приложения аутентификатора" width="200" height="200"></div>
      <a class="st-btn tfa-open" href="${E2(st.uri)}">Открыть в приложении на этом телефоне</a>
      <div class="tfa-key"><small>Ключ для ручного ввода</small><code id="tfaKey">${E2(st.secret)}</code><button type="button" data-tfa="key">Скопировать</button></div>
      <form class="st-form" id="tfaF2" autocomplete="off">
        <input id="tfaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="6 цифр" class="tfa-code">
        <p class="st-err" id="tfaErr"></p>
        <button class="st-btn st-blue" type="submit" disabled>Включить защиту</button>
      </form>`;
    body.scrollTop = 0;
    const inp = $('tfaCode'), btn = $('tfaF2').querySelector('button');
    inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); btn.disabled = inp.value.length !== 6; $('tfaErr').textContent = ''; });
    $('tfaF2').addEventListener('submit', async e => {
      e.preventDefault(); btn.disabled = true;
      try { const r = await tfaPost('/app/me/2fa/enable', { code: inp.value }); window.hkHaptic && hkHaptic('success'); tfaCodes = r.backupCodes; body.innerHTML = codesHTML(r.backupCodes, 'Защита включена'); body.scrollTop = 0; }
      catch (err) { window.hkHaptic && hkHaptic('error'); $('tfaErr').textContent = TFA_ERR[err.code] || 'Не получилось. Попробуйте ещё раз'; inp.value = ''; }
    });
  }
  function tfaCodeForm(title, note, label, url, withPw, after) {
    const regen = url.endsWith('backup');   // новые запасные коды сервер выдаёт только по коду из приложения, старый запасной не подойдёт
    open(title, `${regen ? '<p class="st-note">Для входа, если телефона с приложением аутентификатором нет под рукой</p>' : ''}<p class="st-note">${note}</p>
      <form class="st-form" id="tfaF3" autocomplete="off">${withPw ? pwField() : ''}
        ${regen ? '<input id="tfaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="6 цифр" class="tfa-code">'
    : '<input id="tfaCode" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="12" placeholder="Код из приложения" class="tfa-code">'}
        <p class="st-err" id="tfaErr"></p>
        <button class="st-btn ${url.endsWith('disable') ? 'st-red' : 'st-blue'}" type="submit">${label}</button></form>`, 'tfa');
    if (regen) $('tfaCode').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); $('tfaErr').textContent = ''; });
    $('tfaF3').addEventListener('submit', async e => {
      e.preventDefault(); const b = e.target.querySelector('button');
      const payload = { code: $('tfaCode').value.trim() }; if (withPw && $('tfaPw')) payload.password = $('tfaPw').value;
      const need = payload.password === '' ? ['tfaPw', 'Введите пароль'] : regen && payload.code.length !== 6 ? ['tfaCode', 'Введите 6 цифр'] : !payload.code ? ['tfaCode', 'Введите код'] : null;
      if (need) { $('tfaErr').textContent = need[1]; $(need[0]).focus({ preventScroll: true }); return; }
      b.disabled = true;
      try { after(await tfaPost(url, payload)); }
      catch (err) { window.hkHaptic && hkHaptic('error'); $('tfaErr').textContent = TFA_ERR[err.code] || 'Не получилось. Попробуйте ещё раз'; b.disabled = false; }
    });
  }
  const devName = (() => { const u = navigator.userAgent; return /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Устройство'; })();
  // Сеансы приложения с сервера (GET /app/me/sessions); null — ещё не загружены или нет входа.
  let DEVS = null, devFail = false;
  const uaName = (u) => {
    const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : 'Устройство';
    const br = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : '';
    return br ? `${os} · ${br}` : os;
  };
  const devWhen = (d) => {
    if (d.current) return 'Это устройство';
    const t = new Date(d.lastSeenAt), lang = document.documentElement.lang || 'ru';
    const today = new Date().toDateString() === t.toDateString();
    return today ? t.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : t.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: t.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  };
  const devRow = (d, btn) => `<div class="st-row"><span class="set-ico">${icon('devices')}</span><div><b>${E2(uaName(d.userAgent))}</b><small>${E2(devWhen(d))}</small></div>${btn && !d.current ? `<button class="st-out" data-dev-out="${E2(d.id)}">Выйти</button>` : ''}</div>`;
  async function devLoad() {
    try { const r = await fetch('/api/app/me/sessions', { credentials: 'same-origin' }); DEVS = r.ok ? await r.json() : null; } catch { DEVS = null; }
    devFail = !DEVS;
    devSync();
    if (mode === 'devices') body.innerHTML = devHTML();
    const last = $('secDevs'); if (last && mode === 'security') last.innerHTML = lastHTML();
  }
  // Ключи входа (passkey). KEYL: ключи с сервера; NOPW: у аккаунта нет пароля, менять нечего.
  let KEYL = null, keyMax = 0, NOPW = false;
  const keyDay = t => new Date(t).toLocaleDateString('ru', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const keysHTML = () => !KEYL ? '' : `<h4 class="st-h">Ключи входа</h4>
    ${KEYL.length ? `<div class="st-list">${KEYL.map(k => `<div class="st-row"><div><b>${E2(k.label || 'HealKap')}</b><small><span>${k.usedAt ? 'Последний вход' : 'Создан'}</span> <span data-no-i18n>${E2(keyDay(k.usedAt || k.createdAt))}</span></small></div><button class="st-out" data-key-del="${E2(k.id)}">Удалить</button></div>`).join('')}</div>` : '<p class="st-note">В следующий раз войдёте по лицу или отпечатку, без кода из письма.</p>'}
    ${window.hkKeys && hkKeys.ok && KEYL.length < keyMax ? '<button class="st-btn st-blue" type="button" data-key-add="1">Создать ключ</button>' : ''}`;
  async function keyLoad() {
    if (!window.hkKeys) return;
    const [r, w] = await Promise.all([hkKeys.list(), hkKeys.ways()]);
    if (r.status === 200 && r.json.keys) { KEYL = r.json.keys; keyMax = r.json.max || 10; } else KEYL = null;
    NOPW = w.status === 200 && !!w.json.ways && !w.json.ways.password;
    const b = $('keyBox'), pw = $('pwBox'); if (!b || mode !== 'security') return;
    b.hidden = !KEYL; b.innerHTML = keysHTML(); if (pw) pw.hidden = NOPW;
    const pk = $('pwKeys'); if (pk) pk.hidden = !(KEYL && KEYL.length);
  }
  const swHTML = (k, on) => `<i class="switch${on ? ' on' : ''}" data-sw="${k}"></i>`;
  const langHTML = () => `<div class="tg-list">${LANGS.map(([c, n, e]) => tgRow('data-lang', c, n, e, lang === c)).join('')}</div>`;
  const secHTML = () => `
    <div class="st-list">
      <div class="st-row" id="tfaRow"><div><b>Двухфакторная защита</b><small>${tfaSmall()}</small></div>${swHTML('twofa', !!(TFA && TFA.enabled))}</div>
      <button class="st-row st-rowbtn" id="tfaMore" data-tfa="regen" ${tfaLow() ? '' : 'hidden'}><div><b>${tfaLowT()}</b><small>Создать новые</small></div></button>
      ${window.hkLock && hkLock.has() ? '<button class="st-row st-rowbtn" data-pass="1"><div><b>Сменить код пароль</b><small>6 цифр при запуске и после 5 минут без действий</small></div></button>'
        : '<button class="st-row st-rowbtn" data-pass="1"><div><b>Создать код пароль</b><small>6 цифр при запуске и после 5 минут без действий. Выключить потом нельзя, только сменить.</small></div></button>'}
      <div class="st-row"><div><b>Вход по Face ID</b><small>Разблокировка при запуске</small></div>${swHTML('bio', !!(window.hkFace && hkFace.enabled()))}</div>
    </div>
    <div id="keyBox" ${KEYL ? '' : 'hidden'}>${keysHTML()}</div>
    <div id="pwBox" ${NOPW ? 'hidden' : ''}><h4 class="st-h">Сменить пароль</h4>
    <form class="st-form" id="pwForm" autocomplete="off">
      <input type="password" id="pwOld" placeholder="Текущий пароль" autocomplete="current-password">
      <input type="password" id="pwNew" placeholder="Новый пароль (от 8 символов)" autocomplete="new-password">
      <input type="password" id="pwNew2" placeholder="Повторите новый пароль" autocomplete="new-password">
      <input type="text" id="pwCode" placeholder="Код из приложения" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="20" ${TFA && TFA.enabled ? '' : 'hidden'}><p class="st-note">Подойдёт и запасной код для входа</p>
      <button class="st-eye" type="button" id="pwEye">Показать пароли</button>
      <div id="pwKeys" ${KEYL && KEYL.length ? '' : 'hidden'}><p class="st-note">Ключи входа после смены пароля продолжат работать.</p><button class="st-eye" type="button" data-key-show="1">Посмотреть ключи входа</button></div>
      ${((window.HKE2EE && window.HKE2EE.server()) || {}).byPassword ? '<p class="st-note">После смены пароля сменится и ключ переписки медцентра.</p>' + (window.HKE2EE.server().hasBackup ? '<p class="st-note">Прежний код восстановления переписки перестанет действовать, понадобится новый.</p>' : '') : ''}
      <p class="st-err" id="pwErr"></p>
      <button class="st-btn st-blue" type="submit" id="pwSave" disabled>Сохранить пароль</button>
    </form></div>
    <h4 class="st-h">Последние входы</h4>
    <div class="st-list" id="secDevs">${lastHTML()}</div>`;
  const lastHTML = () => DEVS ? DEVS.slice(0, 3).map(d => devRow(d, false)).join('') : `<div class="st-row"><div><b>${devName}</b><small>Это устройство</small></div></div>`;
  const devHTML = () => !DEVS ? `<p class="st-note">${devFail ? 'Не удалось загрузить список устройств' : 'Загрузка…'}</p>` : `
    <div class="st-list">${DEVS.map(d => devRow(d, true)).join('')}</div>
    ${DEVS.length > 1 ? '<button class="st-btn warn" data-dev-all="1">Завершить все другие сеансы</button>' : '<p class="st-note">Других устройств нет.</p>'}`;
  // На устройстве, где завершили сеанс, остался ключ переписки: предложить сменить его.
  const keyLeft = async r => { if (r.ok && (await r.json().catch(() => ({}))).keyDue && window.hkKeyDue) window.hkKeyDue().catch(() => {}); };
  const devSync = () => { const v = $('devVal'); if (v) v.textContent = DEVS ? DEVS.length : 1; };
  // Число устройств в строке настроек — сразу после запуска, если есть вход.
  if (localStorage.getItem('hk_session')) setTimeout(devLoad, 1500);
  document.addEventListener('click', e => {
    const set = e.target.closest('[data-set]');
    if (set && !e.target.closest('#sheet')) {
      const k = set.dataset.set;
      if (k === 'lang') open('Язык', langHTML(), 'lang');
      else if (k === 'mfilter') open('Фильтры', filtHTML(), 'filter');
      else if (k === 'security') { open('Пароль и безопасность', secHTML(), 'security'); tfaLoad(); devLoad(); keyLoad(); }
      else if (k === 'devices') { open('Связанные устройства', devHTML(), 'devices'); devLoad(); }
      else if (k === 'delete') open('Удалить аккаунт', '<p class="st-note">Заявку рассмотрит администрация HealKap и исполнит её в течение 30 дней. После удаления аккаунт ещё 30 дней можно восстановить по обращению, затем данные стираются.</p><button class="st-btn warn" data-confirm="delete">Отправить заявку на удаление</button><button class="st-btn" data-confirm="cancel">Отмена</button>', 'confirm');
      else if (k === 'logout') open('Выйти из аккаунта', '<p class="st-note">Вы сможете войти снова в любое время.</p><button class="st-btn st-blue" data-confirm="logout">Выйти</button><button class="st-btn" data-confirm="cancel">Отмена</button>', 'confirm');
      return;
    }
    if (!e.target.closest('#sheet')) return;
    const cf = e.target.closest('[data-confirm]');
    if (cf && mode === 'confirm') {
      const a = cf.dataset.confirm; close();
      if (a === 'logout') window.hkLogout && hkLogout('Вы вышли из аккаунта');
      if (a === 'delete') window.hkJson('POST', '/app/me/deletion-request', {}).then(async r => {
        const j = await r.json().catch(() => ({}));
        const due = j.due_at ? new Date(j.due_at).toLocaleDateString(document.documentElement.lang || 'ru', { day: 'numeric', month: 'long' }) : '';
        toast(r.ok ? 'Заявка на удаление принята' + (due ? ' · ' + due : '') : j.error === 'deletion_already_requested' ? 'Заявка на удаление уже принята' + (due ? ' · ' + due : '') : 'Не удалось отправить заявку');
      }).catch(() => toast('Нет связи с сервером'));
      return;
    }
    const l = e.target.closest('[data-lang]');
    if (l && mode === 'lang') {
      const nl = l.dataset.lang;
      if (nl !== lang) { try { localStorage.setItem('hk_lang', nl); } catch (_) {} location.reload(); } else close();
      return;
    }
    const fc = e.target.closest('[data-fcat]');
    if (fc && mode === 'filter') { activeCat = fc.dataset.fcat; renderMarket(); body.innerHTML = filtHTML(); return; }
    const fs = e.target.closest('[data-fsort]');
    if (fs && mode === 'filter') { marketSort = fs.dataset.fsort; renderMarket(); body.innerHTML = filtHTML(); return; }
    if (e.target.closest('[data-fshow]') && mode === 'filter') { close(); return; }
    if (e.target.closest('[data-key-show]')) {   // прокручиваем только лист: scrollIntoView сдвинул бы и страницу под ним
      const k = $('keyBox'); let b = k.parentElement; while (b && b.scrollHeight <= b.clientHeight + 2) b = b.parentElement;
      if (b) b.scrollBy({ top: k.getBoundingClientRect().top - b.getBoundingClientRect().top - 90, behavior: 'smooth' }); return;
    }
    const sw = e.target.closest('[data-sw]');
    if (mode === 'security' && e.target.closest('[data-pass]')) {
      const L = window.hkLock; if (!L) return; const was = L.has();
      close(); setTimeout(() => (was ? L.change(() => toast('Код пароль изменён')) : L.set(() => toast('Код пароль создан'))), 320);
      return;
    }
    if (sw && mode === 'security' && sw.dataset.sw === 'bio') {
      const F = window.hkFace; if (!F) return;
      if (!F.enabled() && !(window.hkLock && hkLock.has())) { toast('Сначала создайте код пароль'); return; }
      if (F.enabled()) { F.disable(); sw.classList.remove('on'); toast('Вход по Face ID выключен'); return; }
      F.enable().then(ok => { sw.classList.toggle('on', ok); toast(ok ? 'Вход по Face ID включён' : F.supported ? 'Не удалось подтвердить Face ID' : 'Face ID недоступен на этом устройстве'); });
      return;
    }
    if (sw && mode === 'security' && sw.dataset.sw === 'twofa') {
      if (!TFA) { toast('Войдите в аккаунт, чтобы включить двухфакторную защиту'); return; }
      if (!TFA.enabled) tfaStart();
      else tfaCodeForm('Выключить защиту', 'Без защиты для входа будет достаточно пароля. Подтвердите паролем и кодом из приложения (или запасным кодом).', 'Выключить защиту', '/app/me/2fa/disable', true,
        () => { window.hkHaptic && hkHaptic('success'); toast('Двухфакторная защита выключена'); open('Пароль и безопасность', secHTML(), 'security'); tfaLoad(); });
      return;
    }
    const tb = e.target.closest('[data-tfa]');
    if (tb && (mode === 'tfa' || mode === 'security')) {
      const a = tb.dataset.tfa;
      if (a === 'regen') tfaCodeForm('Запасные коды для входа', 'Введите код из приложения аутентификатора. Старые запасные коды перестанут действовать.', 'Создать коды', '/app/me/2fa/backup', false,
        r => { tfaCodes = r.backupCodes; body.innerHTML = codesHTML(r.backupCodes, ''); body.scrollTop = 0; });
      else if (a === 'copy') navigator.clipboard?.writeText(tfaCodes.join('\n')).then(() => toast('Коды скопированы'), () => toast('Не удалось скопировать'));
      else if (a === 'key') navigator.clipboard?.writeText(($('tfaKey')?.textContent || '').replace(/\s/g, '')).then(() => toast('Ключ скопирован'), () => toast('Не удалось скопировать'));
      else if (a === 'back') { tfaCodes = []; open('Пароль и безопасность', secHTML(), 'security'); tfaLoad(); }
      return;
    }
    if (sw && mode === 'security') { const k = sw.dataset.sw; SEC[k] = !SEC[k]; sw.classList.toggle('on', SEC[k]); toast((k === 'twofa' ? 'Двухфакторная защита' : 'Вход по Face ID') + (SEC[k] ? ' включён' : ' выключен')); return; }
    const ka = e.target.closest('[data-key-add]'), kd = e.target.closest('[data-key-del]');
    if (ka && mode === 'security') {
      ka.disabled = true;
      hkKeys.add().then(r => {
        if (r.status === 200) { window.hkHaptic && hkHaptic('success'); toast('Ключ входа создан'); } else if (r.have) toast('На этом устройстве ключ уже есть'); else if (!r.cancel) toast('Ключ не создан. Попробуйте ещё раз.');
      }).finally(() => { ka.disabled = false; keyLoad(); });
      return;
    }
    if (kd && mode === 'security') {
      if (kd.dataset.sure !== '1') { kd.dataset.sure = '1'; kd.textContent = 'Точно удалить?'; setTimeout(() => { if (kd.isConnected) { kd.dataset.sure = ''; kd.textContent = 'Удалить'; } }, 4000); return; }
      kd.disabled = true;
      hkKeys.drop(kd.dataset.keyDel).then(r => { if (!r.cancel) toast(r.status === 200 ? 'Ключ удалён' : r.json.error === 'last_key' ? 'Это единственный способ войти, удалить его нельзя' : 'Не удалось удалить ключ'); keyLoad(); });
      return;
    }
    const out = e.target.closest('[data-dev-out]');
    if (out && mode === 'devices') {
      out.disabled = true;
      window.hkJson('POST', `/app/me/sessions/${encodeURIComponent(out.dataset.devOut)}/revoke`, {})
        .then(r => { toast(r.ok || r.status === 404 ? 'Устройство отключено' : 'Не удалось отключить устройство'); devLoad(); return keyLeft(r); })
        .catch(() => { out.disabled = false; toast('Нет связи с сервером'); });
      return;
    }
    const all = e.target.closest('[data-dev-all]');
    if (all && mode === 'devices') {
      all.disabled = true;
      window.hkJson('POST', '/app/me/sessions/revoke-others', {})
        .then(r => { toast(r.ok ? 'Все другие сеансы завершены' : 'Не удалось завершить сеансы'); devLoad(); return keyLeft(r); })
        .catch(() => { all.disabled = false; toast('Нет связи с сервером'); });
    }
  });
  const pwCheck = (touched) => {
    const o = $('pwOld').value, n = $('pwNew').value, n2 = $('pwNew2').value;
    // Правила те же, что при регистрации (auth.js) и на сервере (POST /app/me/password).
    const msg = !o ? 'Введите текущий пароль' : n.length < 8 ? 'Новый пароль: не менее 8 символов' : n.length > 64 ? 'Новый пароль: не длиннее 64 символов'
      : /[^!-~]/.test(n) ? 'Только латинские буквы, цифры и знаки, без пробелов' : !/[A-Z]/.test(n) ? 'Нужна хотя бы одна заглавная латинская буква'
      : !/[0-9]/.test(n) ? 'Нужна хотя бы одна цифра' : n !== n2 ? 'Пароли не совпадают' : n === o ? 'Новый пароль должен отличаться'
      : ($('pwCode') && !$('pwCode').hidden && !$('pwCode').value.trim()) ? 'Введите код' : '';   // включена двухфакторная защита
    const err = $('pwErr');
    err.textContent = (touched && (n || n2) && msg) ? msg : '';
    err.classList.toggle('ok', !msg);
    if (!msg) err.textContent = 'Пароль подходит';
    $('pwSave').disabled = !!msg;
    return msg;
  };
  document.addEventListener('input', e => {
    if (e.target.closest('#pwForm')) pwCheck(true);
  });
  document.addEventListener('click', e => {
    const eye = e.target.closest('#pwEye'); if (!eye) return;
    const show = eye.dataset.on !== '1'; eye.dataset.on = show ? '1' : '';
    eye.textContent = show ? 'Скрыть пароли' : 'Показать пароли';
    ['pwOld', 'pwNew', 'pwNew2'].forEach(id => $(id).type = show ? 'text' : 'password');
  });
  const PW_ERR = { bad_password: 'Текущий пароль неверный', same_password: 'Новый пароль должен отличаться', no_password: 'У аккаунта нет пароля', unauthorized: 'Войдите в аккаунт заново', bad_request: 'Пароль не подходит по правилам' , bad_code: 'Неверный код', code_required: 'Введите код' };
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'pwForm') return;
    e.preventDefault();
    if (pwCheck(true)) return;
    const form = e.target, btn = $('pwSave'), err = $('pwErr');
    btn.disabled = true;
    try {
      const code = $('pwCode') && !$('pwCode').hidden ? $('pwCode').value.trim() : '';
      const r = await window.hkJson('POST', '/app/me/password', { old: $('pwOld').value, password: $('pwNew').value, ...(code ? { code } : {}) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        err.classList.remove('ok');
        if (j.error === 'code_required' && $('pwCode')) $('pwCode').hidden = false;   // защиту включили на другом устройстве
        err.textContent = r.status === 429 ? 'Слишком много попыток, подождите минуту' : PW_ERR[j.error] || 'Не удалось сменить пароль';
        btn.disabled = false; return;
      }
      if (window.HKE2EE) window.HKE2EE.rotateIfDue().catch(() => {});   // общий вход медцентра: вместе с паролем меняется ключ переписки
      if (!form.isConnected) return;
      form.reset(); err.textContent = ''; err.classList.remove('ok');
      const eye = $('pwEye'); eye.dataset.on = ''; eye.textContent = 'Показать пароли';
      ['pwOld', 'pwNew', 'pwNew2'].forEach(id => $(id).type = 'password');
      toast(j.revokedSessions ? 'Пароль изменён, другие устройства вышли из аккаунта' : 'Пароль изменён');
      if (j.keyDue && window.hkKeyDue) window.hkKeyDue().catch(() => {});
    } catch {
      err.classList.remove('ok'); err.textContent = 'Нет связи с сервером'; btn.disabled = false;
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
})();

/* ---------- меню «Ещё» у врача в списке врачей медцентра ---------- */
(() => {
  let uid = null, name = '';
  document.addEventListener('click', e => {
    const m = e.target.closest('.cdoc .more'); if (!m) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const d = DOCS[+m.closest('.cdoc').querySelector('[data-doc]').dataset.doc];
    uid = d && d.uid; if (!uid) return; name = d.full;
    openSheet('Действия', '<div class="st-list"><button class="st-row" data-doc-report><div><b>Пожаловаться</b></div></button></div>', 'more');
  }, true);
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-doc-report]'); if (!b || !uid) return;
    const say = t => { b.querySelector('b').textContent = t; };
    if (!window.HK_UID) { toast('Войдите в аккаунт, чтобы пожаловаться'); return; }
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; say('Отправить жалобу в HealKap?'); return; }
    b.disabled = true;
    const r = await hkJson('POST', '/app/complaints', { targetType: 'profile', targetId: uid, text: `Жалоба на врача: ${name}` }).catch(() => null);
    if (r && r.ok) say('Жалоба отправлена в HealKap'); else { b.disabled = false; toast('Не удалось отправить жалобу'); }
  });
})();

/* ---------- подсказка по галочке: какая подписка ---------- */
(() => {
  const INFO = {
    media: ['Медийный аккаунт', 'Официальный аккаунт'],
    free: ['Free', 'Подтверждённый специалист'],
    standard: ['Light', 'Подтверждённый специалист с подпиской'],
    pro: ['Pro', 'Подтверждённый специалист с подпиской'],
  };
  const ph = document.getElementById('phone');
  const tip = document.createElement('div');
  tip.className = 'badge-tip'; tip.setAttribute('role', 'tooltip');
  ph.appendChild(tip);
  let t;
  const hide = () => { tip.classList.remove('show'); clearTimeout(t); };
  document.addEventListener('click', e => {
    const b = e.target.closest('svg.badge');
    if (b && (b.closest('.screen:not(.active)') || !b.getClientRects().length)) return;
    if (!b) { hide(); return; }
    e.stopImmediatePropagation(); e.preventDefault();
    const k = (b.querySelector('use')?.getAttribute('href') || '').replace('#i-verified', '').replace(/^-/, '') || 'pro';
    const [title, text] = INFO[k] || INFO.pro;
    const col = getComputedStyle(b).color;
    tip.innerHTML = `<b><svg class="badge"><use href="#i-verified${k === 'pro' && !(b.querySelector('use').getAttribute('href').includes('-')) ? '' : '-' + k}"/></svg>${title}</b><p>${text}</p>`;
    const pr = ph.getBoundingClientRect(), br = b.getBoundingClientRect(), sc = pr.width / ph.offsetWidth || 1;
    const w = 250, left = Math.max(10, Math.min(ph.offsetWidth - w - 10, (br.left - pr.left) / sc + br.width / sc / 2 - w / 2));
    tip.style.width = w + 'px'; tip.style.left = left + 'px';
    tip.style.top = ((br.bottom - pr.top) / sc + 8) + 'px';
    tip.classList.remove('show'); void tip.offsetWidth; tip.classList.add('show');
    clearTimeout(t); t = setTimeout(hide, 4500);
  }, true);
})();
/* Шторки (комментарии, запись, вложения, настройки): потянуть вниз за полоску или заголовок — шторка уезжает и закрывается,
   как в iOS. Отпустили рано — возвращается на место. */
(() => {
  const SHEETS = ['sheet', 'bkSheet', 'attachSheet', 'rvgSheet', 'rvoSheet'];
  const ZONE = '.att-grip,.att-head,.bk-head,.sh-head';
  const SKIP = 'button,input,textarea,select,a,label,[contenteditable]';
  SHEETS.forEach(id => {
    const sheet = document.getElementById(id); if (!sheet) return;
    // именно крестик «Закрыть»: в шапке бывают и другие круглые кнопки («Очистить», «+»), их нажимать нельзя
    const close = document.getElementById({ sheet: 'shClose', bkSheet: 'bkClose', attachSheet: 'attClose', rvgSheet: 'rvgX', rvoSheet: 'rvoX' }[id]);
    const backdrop = sheet.previousElementSibling && /backdrop/.test(sheet.previousElementSibling.className) ? sheet.previousElementSibling : null;
    let d = null;
    sheet.addEventListener('pointerdown', e => {
      if (!sheet.classList.contains('open') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (!e.target.closest(ZONE) || e.target.closest(SKIP)) return;
      d = { id: e.pointerId, y0: e.clientY, dy: 0, t: performance.now(), v: 0, on: false, h: sheet.offsetHeight || 400 };
      try { sheet.setPointerCapture(e.pointerId); } catch (_) {}
    });
    sheet.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      const dy = Math.max(0, e.clientY - d.y0), now = performance.now();
      if (!d.on) { if (dy < 4) return; d.on = true; sheet.style.transition = 'none'; if (backdrop) backdrop.style.transition = 'none'; }
      d.v = (dy - d.dy) / Math.max(1, now - d.t); d.dy = dy; d.t = now;
      sheet.style.transform = `translateY(${dy}px)`;
      if (backdrop) backdrop.style.opacity = String(Math.max(0, 1 - dy / d.h));
      e.preventDefault();
    });
    const end = e => {
      if (!d || e.pointerId !== d.id) return;
      const g = d; d = null;
      if (!g.on) return;
      const shut = e.type === 'pointerup' && (g.dy > Math.min(140, g.h * .3) || (g.v > .5 && g.dy > 30));
      sheet.style.transition = ''; if (backdrop) { backdrop.style.transition = ''; backdrop.style.opacity = ''; }
      sheet.style.transform = '';
      if (shut && close) close.click();
    };
    sheet.addEventListener('pointerup', end); sheet.addEventListener('pointercancel', end);
  });
})();
