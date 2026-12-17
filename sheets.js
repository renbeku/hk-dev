/* Шторка: комментарии к постам, контакты врача, образование и сертификаты */
(() => {
  const $ = $id;
  const sheet = $('sheet'), backdrop = $('shBackdrop'), body = $('shBody'), form = $('shForm'), input = $('shInput');
  const safe = t => esc(String(t)).replace(/>/g, '&gt;');
  let mode = null, postId = null, hkPost = null;

  function open(title, html, kind) {
    mode = kind;
    $('shTitle').textContent = title;
    body.innerHTML = html;
    form.hidden = kind !== 'comments';
    $('shClear').hidden = true;   // «Очистить» есть только у уведомлений (notifs.js)
    sheet.classList.toggle('tall', kind === 'comments' || kind === 'product' || kind === 'hkpage');
    sheet.classList.add('open'); backdrop.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
    body.scrollTop = 0;
  }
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
        <p class="cm-text">${safe(c.text)}</p>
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
    : c.author.avatar ? `<img src="${safe(c.author.avatar)}" alt="" loading="lazy">` : `<span class="ini" style="--h:${hueOf(c.author.name)}">${safe(c.author.initials || '?')}</span>`;
  const hkCmHTML = c => `
    <div class="cm${c.author.hk ? ' cm-hk' : ''}${c.replyTo ? ' cm-reply' : ''}" data-cm-id="${c.id}">
      <span class="ava"${cmLink(c)}>${cmAva(c)}</span>
      <div class="cm-main">
        <p><b${cmLink(c)}>${safe(c.author.name)}${c.author.hk ? ' ' + badgeOf(null) : ''}</b><small>${relTime(c.createdAt)}</small></p>
        <p class="cm-text">${c.replyName ? `<span class="cm-to">@${safe(c.replyName)}</span> ` : ''}${safe(c.body)}</p>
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
  async function renderHKComments(toEnd) {
    const id = hkPost;
    let list = [];
    try { const r = await fetch(`/api/app/hk/posts/${id}/comments`, { credentials: 'same-origin' }); if (r.ok) list = await r.json(); else if (r.status === 401) { body.innerHTML = '<div class="sh-empty"><b>Войдите, чтобы читать комментарии</b></div>'; return; } } catch { }
    if (id !== hkPost) return;
    $('shTitle').textContent = `Комментарии · ${list.length}`; hkCount(id, list.length);
    body.innerHTML = list.length ? threaded(list).map(hkCmHTML).join('') : `<div class="sh-empty"><b>Комментариев пока нет</b><small>Напишите первым</small></div>`;
    if (toEnd) body.scrollTop = body.scrollHeight;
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
        <div class="hkp-stats"><span><b>${p.posts || 0}</b> публикаций</span></div>
      </div>
      ${p.about ? `<p class="hkp-about">${safe(p.about)}</p>` : ''}
      ${hkPhotos.length ? `<div class="hkp-photos">${hkPhotos.map((u, i) => `<button data-hkp-photo="${i}"><img src="${u}" alt="Фото HealKap" loading="lazy"></button>`).join('')}</div>` : ''}
      ${contacts ? `<p class="bk-label">Контакты</p>${contacts}` : ''}
      ${!p.about && !contacts && !hkPhotos.length ? '<p class="sh-note">Информация о платформе скоро появится.</p>' : ''}
      ${window.hkHasChat && window.hkHasChat() ? '<button class="st-btn st-blue" data-hkp-chat="1">Открыть чат HealKap</button>' : ''}`;
  }
  window.openHKPage = openHKPage;
  function openHKComments(id) {
    hkPost = id; postId = null; setReply(null);
    open('Комментарии', '<div class="sh-empty"><small>Загрузка…</small></div>', 'comments');
    $('shAva').innerHTML = patAva();
    input.value = ''; $('shSend').disabled = true;
    renderHKComments();
  }
  input.addEventListener('input', () => { $('shSend').disabled = !input.value.trim(); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const t = input.value.trim();
    if (t && hkPost) {
      $('shSend').disabled = true;
      window.hkJson('POST', `/app/hk/posts/${hkPost}/comments`, { body: t, replyTo: replyTo ? replyTo.id : null }).then(r => {
        if (!r.ok) { toast(r.status === 429 ? 'Слишком часто. Попробуйте через минуту' : 'Не удалось отправить комментарий'); $('shSend').disabled = false; return; }
        const toEnd = !replyTo; input.value = ''; setReply(null); renderHKComments(toEnd);
      }).catch(() => { toast('Нет соединения'); $('shSend').disabled = false; });
      return;
    }
    if (!t || postId == null) return;
    POSTS[postId].comments.push({ me: true, text: t, ago: 'только что', likes: 0 });
    input.value = ''; $('shSend').disabled = true;
    renderComments(true);
  });

  /* ---------- контакты врача ---------- */
  function openContacts(d) {
    const c = clinicOf(d), phone = phoneOf(d), addr = d.uid ? d.address : safe(d.address || '');   // у врачей с сервера поля уже экранированы
    open('Контакты',
      (phone ? `<a class="row frost" href="tel:${phone.replace(/[^\d+]/g, '')}">
        <span class="row-ico">${icon('phone')}</span>
        <span class="row-text"><b>Телефон</b><small class="blue">${phone}</small></span>${icon('chev', 'row-chev')}
      </a>` : '') +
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
      (!c && !d.address ? `<p class="sh-note">Адрес и место работы врач не указал.</p>` : '') + (!phone ? '<p class="sh-note">Телефон не указан — напишите в чат.</p>' : ''), 'contacts');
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
  let edu = [];
  function openEdu(d) {
    if (d.uid) {   // настоящий врач: только то, что указано в профиле
      edu = [];
      return open('Образование и сертификаты', (d.education.length
        ? d.education.map(x => `<div class="row frost"><span class="row-ico">${icon('docs')}</span><span class="row-text"><b>${x.title}</b><small>${[x.place, x.year].filter(Boolean).join(' · ')}</small></span></div>`).join('')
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
    if (hd && hkPost) { window.hkJson('POST', `/app/hk/comments/${hd.dataset.hkCmDel}/delete`, {}).then(() => renderHKComments()); return; }
    const cm = e.target.closest('[data-comments]');
    if (cm) return openComments(+cm.dataset.comments);
    const sh = e.target.closest('[data-sheet]');
    if (sh && curDoc) return sh.dataset.sheet === 'contacts' ? openContacts(curDoc) : openEdu(curDoc);
    if (!mode || !e.target.closest('#sheet')) return;
    const like = e.target.closest('.cm-like');
    if (like && postId != null) { POSTS[postId].comments[+like.dataset.cm].liked = like.classList.contains('liked'); return; }
    const del = e.target.closest('[data-cm-del]');
    if (del) { POSTS[postId].comments.splice(+del.dataset.cmDel, 1); renderComments(); return; }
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

  /* ---------- корзина ---------- */
  let step = 'cart', ship = 'delivery', pay = 'card', addr = '', done = null;
  const items = () => [...CART].map(([i, q]) => ({ p: PRODUCTS[i], i, q }));
  const qtyAll = () => [...CART.values()].reduce((a, b) => a + b, 0);
  const plural = (n, a, b, c) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };
  function totals() {
    let sum = 0, old = 0;
    items().forEach(({ p, q }) => { sum += p.price * q; old += (p.old || p.price) * q; });
    const del = !sum || ship === 'pickup' || sum >= 3000 ? 0 : 300;
    return { sum, save: old - sum, del, total: sum + del };
  }
  const sumRows = t => `
    <div class="ct-sum frost">
      <p><span>Товары (${qtyAll()})</span><b>${rub(t.sum + t.save)}</b></p>
      ${t.save ? `<p><span>Скидка</span><b class="green">−${rub(t.save)}</b></p>` : ''}
      <p><span>${ship === 'pickup' ? 'Самовывоз' : 'Доставка'}</span><b>${t.del ? rub(t.del) : 'Бесплатно'}</b></p>
      <p class="ct-total"><span>Итого</span><b>${rub(t.total)}</b></p>
    </div>`;
  function renderCart() {
    const list = items();
    if (done) {
      $('shTitle').textContent = 'Заказ оформлен';
      body.innerHTML = `<div class="ct-done">
        <span class="ct-ok">${icon('shield')}</span>
        <b>Спасибо за заказ!</b>
        <small>Номер заказа ${done.no}. ${done.ship === 'pickup' ? 'Заказ можно забрать в течение 2 дней.' : 'Курьер свяжется с вами перед доставкой.'}</small>
        <p>${done.count} ${plural(done.count, 'товар', 'товара', 'товаров')} · ${rub(done.total)}</p>
        <button class="appt-btn glass blue" data-cart-act="orders">Мои заказы</button>
        <button class="appt-btn glass ct-back" data-cart-act="close">Готово</button></div>`;
      return;
    }
    if (!list.length) {
      $('shTitle').textContent = 'Корзина';
      body.innerHTML = `<div class="sh-empty"><b>В корзине пока пусто</b><small>Добавьте товары в маркетплейсе</small>
        <button class="appt-btn glass blue ct-go" data-cart-act="close">Перейти к товарам</button></div>`;
      return;
    }
    const t = totals();
    if (step === 'cart') {
      $('shTitle').textContent = `Корзина · ${qtyAll()}`;
      body.innerHTML = list.map(({ p, i, q }) => `
        <div class="ct-item frost">
          <img src="${A + p.img}.jpg" alt="${p.title}">
          <div class="ct-info">
            <p class="ct-title">${p.title}</p>
            <small>${DOCS[p.seller].short.split(' ')[0]}</small>
            <div class="ct-row">
              <b>${rub(p.price * q)}</b>
              <span class="ct-step">
                <button data-cart-q="${i}" data-d="-1" aria-label="Меньше">${q === 1 ? icon('trash') : '−'}</button>
                <i>${q}</i>
                <button data-cart-q="${i}" data-d="1" aria-label="Больше">+</button>
              </span>
            </div>
          </div>
        </div>`).join('') + sumRows(t) +
        (!t.del && ship === 'delivery' ? '' : (t.sum < 3000 ? `<p class="sh-note">Бесплатная доставка от ${rub(3000)}</p>` : '')) +
        `<button class="appt-btn glass blue ct-main" data-cart-act="next">Оформить заказ · ${rub(t.total)}</button>`;
    } else {
      $('shTitle').textContent = 'Оформление';
      const grp = (rows) => `<div class="set-group glass co-group">${rows}</div>`;
      const opt = (name, val, k, ico, l) => `<button class="set-row${val === k ? ' on' : ''}" data-seg-set="${name}:${k}"><span class="set-ico">${icon(ico)}</span><b>${l}</b></button>`;
      body.innerHTML = `<h4 class="tg-h">Получение</h4>${grp(opt('ship', ship, 'delivery', 'bag', 'Доставка') + opt('ship', ship, 'pickup', 'pin', 'Самовывоз') +
        (ship === 'delivery'
          ? `<label class="set-row co-field"><span class="set-ico">${icon('pinf')}</span><input id="ctAddr" type="text" placeholder="Город, улица, дом, квартира" value="${safe(addr)}" autocomplete="street-address"></label>`
          : `<div class="set-row co-info"><span class="set-ico">${icon('pinf')}</span><b>Адрес самовывоза сообщит продавец</b></div>`))}
        <h4 class="tg-h">Оплата</h4>${grp(opt('pay', pay, 'card', 'card', 'Картой онлайн') + opt('pay', pay, 'cash', 'docs', 'При получении'))}
        <h4 class="tg-h">Итого</h4>${grp(`
          <div class="set-row"><b>Товары (${qtyAll()})</b><small>${rub(t.sum + t.save)}</small></div>
          ${t.save ? `<div class="set-row"><b>Скидка</b><small class="green">−${rub(t.save)}</small></div>` : ''}
          <div class="set-row"><b>${ship === 'pickup' ? 'Самовывоз' : 'Доставка'}</b><small>${t.del ? rub(t.del) : 'Бесплатно'}</small></div>
          <div class="set-row co-total"><b>Итого</b><small>${rub(t.total)}</small></div>`)}
        <div class="co-btns">
          <button class="appt-btn glass blue ct-main" id="ctConfirm" data-cart-act="confirm"${ship === 'delivery' && !addr.trim() ? ' disabled' : ''}>Подтвердить · ${rub(t.total)}</button>
          <button class="appt-btn glass ct-back" data-cart-act="back">Назад в корзину</button>
        </div>`;
    }
  }
  function openCart() { step = 'cart'; done = null; open('Корзина', '', 'cart'); renderCart(); }
  $('cartFab').addEventListener('click', openCart);
  document.addEventListener('input', e => {
    if (e.target.id !== 'ctAddr') return;
    addr = e.target.value;
    const b = $('ctConfirm'); if (b) b.disabled = !addr.trim();
  });
  document.addEventListener('click', e => {
    if (mode !== 'cart' || !e.target.closest('#sheet')) return;
    const q = e.target.closest('[data-cart-q]');
    if (q) {
      const i = +q.dataset.cartQ, n = (CART.get(i) || 0) + +q.dataset.d;
      if (n <= 0) CART.delete(i); else CART.set(i, Math.min(n, 9));
      cartSync(); renderCart(); return;
    }
    const sg = e.target.closest('[data-seg-set]');
    if (sg) { const [k, v] = sg.dataset.segSet.split(':'); if (k === 'ship') ship = v; else pay = v; renderCart(); return; }
    const a = e.target.closest('[data-cart-act]');
    if (!a) return;
    const act = a.dataset.cartAct;
    if (act === 'close') { close(); if (!done && typeof show === 'function') show('market'); return; }
    if (act === 'orders') { close(); show('orders'); return; }
    if (act === 'next') { step = 'checkout'; renderCart(); return; }
    if (act === 'back') { step = 'cart'; renderCart(); return; }
    if (act === 'confirm') {
      const t = totals();
      const no = 'HK-' + String(10000 + Math.floor(Math.random() * 89999));
      orderAdd({ no, items: [...CART].map(([i, q]) => ({ i, q })), ship, pay, addr: addr.trim() });
      done = { no, total: t.total, count: qtyAll(), ship };
      CART.clear(); step = 'cart'; cartSync(); renderCart();
    }
  });

  /* ---------- карточка товара ---------- */
  const PD = [];
  const REV = [];
  const stars = r => `<span class="pd-stars">${icon('star')}<b>${r.toFixed(1)}</b></span>`;
  function pdBar(i) {
    const q = CART.get(i);
    return q ? `<button class="pd-fav${FAVP.has(i) ? ' on' : ''}" data-pd-fav="${i}" aria-label="В избранное">${icon('heart')}</button>
      <div class="pd-step"><button data-pd-q="${i}" data-d="-1">−</button><b>${q}</b><button data-pd-q="${i}" data-d="1">+</button></div>
      <button class="pd-buy go" data-pd-cart="1">Перейти в корзину</button>`
    : `<button class="pd-fav${FAVP.has(i) ? ' on' : ''}" data-pd-fav="${i}" aria-label="В избранное">${icon('heart')}</button>
      <button class="pd-buy" data-pd-add="${i}">В корзину · ${rub(PRODUCTS[i].price)}</button>`;
  }
  let pdI = null;
  function openProduct(i) {
    pdI = i;
    const p = PRODUCTS[i], d = PD[i] || { r: 0, n: 0, d: p.desc || '', s: [] }, sel = DOCS[p.seller];
    const disc = p.old ? `<span class="pd-sale">−${Math.round((1 - p.price / p.old) * 100)}%</span>` : '';
    open(p.cat, `
      <div class="pd">
        <div class="pd-img"><img src="${A + p.img}.jpg" alt="${safe(p.title)}">${disc}</div>
        <div class="pd-price"><b>${rub(p.price)}</b>${p.old ? `<s>${rub(p.old)}</s>` : ''}</div>
        <h3 class="pd-title">${safe(p.title)}</h3>
        <div class="pd-meta">${stars(d.r)}<span>${d.n} отзывов</span><span class="pd-stock">В наличии</span></div>
        <div class="pd-seller" data-action="profile" data-doc="${sel.id}"><span class="ava">${avaHTML(sel)}</span><div><small>Рекомендует врач</small><b>${safe(sel.full)}</b></div>${icon('chev')}</div>
        <div class="pd-ship"><div>${icon('bag')}<span>Доставка 1–2 дня</span><small>300 ₽, бесплатно от 3 000 ₽</small></div><div>${icon('pin')}<span>Самовывоз из клиники</span><small>сегодня, бесплатно</small></div></div>
        <h4>Описание</h4><p class="pd-desc">${safe(d.d)}</p>
        <h4>Характеристики</h4>
        <dl class="pd-specs">${d.s.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
        <h4>Отзывы</h4>
        ${REV.length ? '' : '<p class="st-note">Отзывов пока нет.</p>'}${REV.map(([n, t, r]) => `<div class="pd-rev"><div><b>${n}</b>${stars(r)}</div><p>${t}</p></div>`).join('')}
      </div>
      <div class="pd-bar" id="pdBar">${pdBar(i)}</div>`, 'product');
    sheet.classList.add('tall');
  }
  document.addEventListener('click', e => {
    const pr = e.target.closest('[data-promo]');
    if (pr) { openProduct(+pr.dataset.promo); return; }
    const card = e.target.closest('.product');
    if (card && !e.target.closest('button, [data-action]')) {
      const pid = +card.querySelector('.add-cart').dataset.pid; openProduct(pid); return;
    }
    if (mode !== 'product' || !e.target.closest('#sheet')) return;
    const bar = () => { $('pdBar').innerHTML = pdBar(pdI); };
    const add = e.target.closest('[data-pd-add]');
    if (add) { CART.set(pdI, 1); cartSync(); bar(); return; }
    const q = e.target.closest('[data-pd-q]');
    if (q) { const n = (CART.get(pdI) || 0) + +q.dataset.d; if (n <= 0) CART.delete(pdI); else CART.set(pdI, Math.min(n, 9)); cartSync(); bar(); return; }
    const f = e.target.closest('[data-pd-fav]');
    if (f) { FAVP.has(pdI) ? FAVP.delete(pdI) : FAVP.add(pdI); favSync(); bar(); document.querySelectorAll(`[data-pfav="${pdI}"]`).forEach(b => b.classList.toggle('on', FAVP.has(pdI))); return; }
    if (e.target.closest('[data-pd-cart]')) { close(); setTimeout(openCart, 250); }
  });

  /* ---------- избранные товары ---------- */
  function favHTML() {
    if (!FAVP.size) return `<div class="empty-fav">${icon('heart')}<b>Пока пусто</b><p>Нажимайте на закладку у товара, чтобы сохранить его здесь</p></div>`;
    return [...FAVP].map(i => { const p = PRODUCTS[i]; return `
      <div class="fav-row" data-fav-open="${i}">
        <img src="${A + p.img}.jpg" alt="">
        <div><b>${rub(p.price)}</b>${p.old ? `<s>${rub(p.old)}</s>` : ''}<p>${safe(p.title)}</p></div>
        <button class="p-fav on" data-fav-rm="${i}" aria-label="Убрать">${icon('heart')}</button>
      </div>`; }).join('');
  }
  document.querySelector('.favs-btn').addEventListener('click', () => open('Избранное', favHTML(), 'favs'));
  document.addEventListener('click', e => {
    if (mode !== 'favs' || !e.target.closest('#sheet')) return;
    const rm = e.target.closest('[data-fav-rm]');
    if (rm) {
      const i = +rm.dataset.favRm; FAVP.delete(i); favSync();
      document.querySelectorAll(`[data-pfav="${i}"]`).forEach(b => b.classList.remove('on'));
      body.innerHTML = favHTML(); return;
    }
    const o = e.target.closest('[data-fav-open]');
    if (o) openProduct(+o.dataset.favOpen);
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
  const COUNTRIES = {
    'Армения': ['Ереван', 'Арагацотн', 'Арарат', 'Армавир', 'Гегаркуник', 'Котайк', 'Лори', 'Ширак', 'Сюник', 'Тавуш'],
    'Россия': ['Москва', 'Санкт-Петербург', 'Московская область', 'Краснодарский край', 'Свердловская область', 'Татарстан'],
    'Казахстан': ['Алматы', 'Астана', 'Шымкент', 'Карагандинская область'],
    'Беларусь': ['Минск', 'Брестская область', 'Гомельская область', 'Гродненская область'],
    'Грузия': ['Тбилиси', 'Батуми', 'Кутаиси'],
    'Эстония': ['Харьюмаа', 'Тартумаа', 'Ида-Вирумаа'],
    'Азербайджан': ['Баку', 'Гянджа', 'Сумгаит'],
    'Узбекистан': ['Ташкент', 'Самарканд', 'Бухара'],
    'Украина': ['Киев', 'Львов', 'Одесса'],
    'Германия': ['Берлин', 'Мюнхен', 'Гамбург'],
    'Нидерланды': ['Амстердам', 'Роттердам', 'Утрехт'],
    'Франция': ['Париж', 'Лион', 'Марсель'],
    'США': ['Нью-Йорк', 'Калифорния', 'Флорида'],
    'ОАЭ': ['Дубай', 'Абу-Даби', 'Шарджа'],
    'Турция': ['Стамбул', 'Анкара', 'Анталья'],
    'Другая страна': ['Не указан'],
  };
  const REG = { c: 'Армения', r: 'Ереван' };
  const tgRow = (attr, val, title, sub, on) => `
    <button class="tg-row" ${attr}="${val}"><div><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>${on ? '<svg class="tg-check" viewBox="0 0 24 24"><path d="M4.5 12.8l4.6 4.6L19.5 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</button>`;
  const regHTML = () => `<div class="tg-list">${COUNTRIES[REG.c].map(r => tgRow('data-region', r, r, '', REG.r === r)).join('')}</div>`;
  const CAT_ICO = { 'Все': 'grid', 'Уход за зубами': 'shield', 'Отбеливание': 'star', 'Приборы': 'devices', 'Витамины': 'heart', 'Ортопедия': 'user' };
  const nTov = n => n + (n % 10 === 1 && n % 100 !== 11 ? ' товар' : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? ' товара' : ' товаров');
  const filtHTML = () => `<h4 class="st-h">Категория товара</h4>
    <div class="set-group glass filt-group">${cats.map(c => `
    <button class="set-row${activeCat === c ? ' on' : ''}" data-fcat="${c}"><span class="set-ico">${icon(CAT_ICO[c] || 'grid')}</span><b>${c}</b><small>${nTov(c === 'Все' ? PRODUCTS.length : PRODUCTS.filter(p => p.cat === c).length)}</small></button>`).join('')}</div>
    <button class="st-btn st-blue" data-fshow="1">Показать товары</button>`;
  const SEC = { twofa: true, bio: true };
  const devName = (() => { const u = navigator.userAgent; return /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Устройство'; })();
  const DEVS = [{ id: 'this', icon: 'phone', name: devName + ' (это устройство)', sub: 'Сейчас в сети', cur: true }];
  const swHTML = (k, on) => `<i class="switch${on ? ' on' : ''}" data-sw="${k}"></i>`;
  const langHTML = () => `<div class="tg-list">${LANGS.map(([c, n, e]) => tgRow('data-lang', c, n, e, lang === c)).join('')}</div>`;
  const secHTML = () => `
    <div class="st-list">
      <div class="st-row"><div><b>Двухфакторная защита</b><small>Код из СМС при входе</small></div>${swHTML('twofa', SEC.twofa)}</div>
      <div class="st-row"><div><b>Код-пароль</b><small>6 цифр при запуске приложения</small></div>${swHTML('pass', !!(window.hkLock && hkLock.has()))}</div>
      <div class="st-row"><div><b>Вход по Face ID</b><small>Разблокировка при запуске</small></div>${swHTML('bio', !!(window.hkFace && hkFace.enabled()))}</div>
    </div>
    <h4 class="st-h">Сменить пароль</h4>
    <form class="st-form" id="pwForm" autocomplete="off">
      <input type="password" id="pwOld" placeholder="Текущий пароль" autocomplete="current-password">
      <input type="password" id="pwNew" placeholder="Новый пароль (от 8 символов)" autocomplete="new-password">
      <input type="password" id="pwNew2" placeholder="Повторите новый пароль" autocomplete="new-password">
      <button class="st-eye" type="button" id="pwEye">Показать пароли</button>
      <p class="st-err" id="pwErr"></p>
      <button class="st-btn st-blue" type="submit" id="pwSave" disabled>Сохранить пароль</button>
    </form>
    <h4 class="st-h">Последние входы</h4>
    <div class="st-list">
      <div class="st-row"><div><b>${devName}</b><small>Сейчас</small></div></div>
    </div>`;
  const devHTML = () => `
    <div class="st-list">${DEVS.map(d => `
      <div class="st-row"><span class="set-ico">${icon(d.icon)}</span><div><b>${d.name}</b><small>${d.sub}</small></div>${d.cur ? '' : `<button class="st-out" data-dev-out="${d.id}">Выйти</button>`}</div>`).join('')}</div>
    ${DEVS.length > 1 ? '<button class="st-btn warn" data-dev-all="1">Завершить все другие сеансы</button>' : '<p class="st-note">Других устройств нет.</p>'}`;
  const devSync = () => { const v = $('devVal'); if (v) v.textContent = DEVS.length; };
  document.addEventListener('click', e => {
    const set = e.target.closest('[data-set]');
    if (set && !e.target.closest('#sheet')) {
      const k = set.dataset.set;
      if (k === 'lang') open('Язык', langHTML(), 'lang');
      else if (k === 'mfilter') open('Фильтры', filtHTML(), 'filter');
      else if (k === 'region') open('Регион', regHTML(), 'region');
      else if (k === 'security') open('Пароль и безопасность', secHTML(), 'security');
      else if (k === 'devices') open('Связанные устройства', devHTML(), 'devices');
      else if (k === 'logout') open('Выйти из аккаунта', '<p class="st-note">Вы сможете войти снова по логину и паролю.</p><button class="st-btn st-blue" data-confirm="logout">Выйти</button><button class="st-btn" data-confirm="cancel">Отмена</button>', 'confirm');
      return;
    }
    if (!e.target.closest('#sheet')) return;
    const cf = e.target.closest('[data-confirm]');
    if (cf && mode === 'confirm') { const a = cf.dataset.confirm; close(); if (a === 'logout') { window.hkLogout && hkLogout(); toast('Вы вышли из аккаунта'); } return; }
    const l = e.target.closest('[data-lang]');
    if (l && mode === 'lang') {
      const nl = l.dataset.lang;
      if (nl !== lang) { try { localStorage.setItem('hk_lang', nl); } catch (_) {} location.reload(); } else close();
      return;
    }
    const fc = e.target.closest('[data-fcat]');
    if (fc && mode === 'filter') { activeCat = fc.dataset.fcat; renderMarket(); body.innerHTML = filtHTML(); return; }
    if (e.target.closest('[data-fshow]') && mode === 'filter') { close(); return; }
    const cn = e.target.closest('[data-country]');
    if (cn && mode === 'region') { REG.c = cn.dataset.country; REG.r = COUNTRIES[REG.c][0]; $('regVal').textContent = REG.c; body.innerHTML = regHTML(); toast('Страна: ' + REG.c); return; }
    const rg = e.target.closest('[data-region]');
    if (rg && mode === 'region') { REG.r = rg.dataset.region; $('regVal').textContent = REG.r; body.innerHTML = regHTML(); toast('Регион: ' + REG.r); return; }
    const sw = e.target.closest('[data-sw]');
    if (sw && mode === 'security' && sw.dataset.sw === 'pass') {
      const L = window.hkLock; if (!L) return; const was = L.has();
      close(); setTimeout(() => (was ? L.remove(() => toast('Код-пароль выключен')) : L.set(() => toast('Код-пароль включён'))), 320);
      return;
    }
    if (sw && mode === 'security' && sw.dataset.sw === 'bio') {
      const F = window.hkFace; if (!F) return;
      if (!F.enabled() && !(window.hkLock && hkLock.has())) { toast('Сначала включите код-пароль'); return; }
      if (F.enabled()) { F.disable(); sw.classList.remove('on'); toast('Вход по Face ID выключен'); return; }
      F.enable().then(ok => { sw.classList.toggle('on', ok); toast(ok ? 'Вход по Face ID включён' : F.supported ? 'Не удалось подтвердить Face ID' : 'Face ID недоступен на этом устройстве'); });
      return;
    }
    if (sw && mode === 'security') { const k = sw.dataset.sw; SEC[k] = !SEC[k]; sw.classList.toggle('on', SEC[k]); toast((k === 'twofa' ? 'Двухфакторная защита' : 'Вход по Face ID') + (SEC[k] ? ' включён' : ' выключен')); return; }
    const out = e.target.closest('[data-dev-out]');
    if (out && mode === 'devices') { const i = DEVS.findIndex(d => d.id === out.dataset.devOut); if (i > -1) DEVS.splice(i, 1); body.innerHTML = devHTML(); devSync(); toast('Устройство отключено'); return; }
    if (e.target.closest('[data-dev-all]') && mode === 'devices') { for (let i = DEVS.length - 1; i >= 0; i--) if (!DEVS[i].cur) DEVS.splice(i, 1); body.innerHTML = devHTML(); devSync(); toast('Все другие сеансы завершены'); }
  });
  const pwCheck = (touched) => {
    const o = $('pwOld').value, n = $('pwNew').value, n2 = $('pwNew2').value;
    const msg = !o ? 'Введите текущий пароль' : n.length < 8 ? 'Новый пароль — не менее 8 символов' : n !== n2 ? 'Пароли не совпадают' : n === o ? 'Новый пароль должен отличаться' : '';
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
  document.addEventListener('submit', e => {
    if (e.target.id !== 'pwForm') return;
    e.preventDefault();
    if (pwCheck(true)) return;
    e.target.reset(); $('pwErr').textContent = ''; $('pwErr').classList.remove('ok'); $('pwSave').disabled = true;
    const eye = $('pwEye'); eye.dataset.on = ''; eye.textContent = 'Показать пароли';
    toast('Пароль изменён');
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
})();

/* ---------- меню «Ещё» у постов и отзывов ---------- */
(() => {
  const ACTS = {
    post: [['link', 'Скопировать ссылку', 'Ссылка скопирована'], ['share', 'Поделиться', null], ['hide', 'Скрыть публикацию', 'Публикация скрыта'], ['report', 'Пожаловаться', 'Жалоба отправлена, спасибо']],
    review: [['copy', 'Скопировать текст', 'Текст скопирован'], ['report', 'Пожаловаться', 'Жалоба отправлена, спасибо']],
  };
  let ctx = null;
  document.addEventListener('click', e => {
    const m = e.target.closest('.more'); if (!m) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const post = m.closest('.post'), review = m.closest('.review');
    const kind = post ? 'post' : 'review';
    ctx = { kind, el: post || review };
    openSheet('Действия', `<div class="st-list">${ACTS[kind].map(([k, t]) => `<button class="st-row" data-more-act="${k}"><div><b>${t}</b></div></button>`).join('')}</div>`, 'more');
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-more-act]'); if (!b || !ctx) return;
    const k = b.dataset.moreAct, el = ctx.el;
    document.getElementById('shClose').click();
    if (k === 'hide') { el.style.transition = 'opacity .3s'; el.style.opacity = 0; setTimeout(() => { el.style.display = 'none'; }, 300); }
    if (k === 'link' && navigator.clipboard) navigator.clipboard.writeText(location.href).catch(() => {});
    if (k === 'copy' && navigator.clipboard) navigator.clipboard.writeText((el.querySelector('p') || el).textContent.trim()).catch(() => {});
    if (k === 'share') { const d = { title: 'HealKap', url: location.href }; if (navigator.share) navigator.share(d).catch(() => {}); else toast('Ссылка скопирована'); return; }
    toast(ACTS[ctx.kind].find(a => a[0] === k)[2]);
  });
})();

/* ---------- подсказка по галочке: какая подписка ---------- */
(() => {
  const INFO = {
    media: ['Медийный аккаунт', 'Официальный аккаунт'],
    free: ['Бронза', 'Подтверждённый специалист'],
    standard: ['Серебро', 'Подтверждённый специалист с подпиской'],
    pro: ['Золото', 'Подтверждённый специалист с подпиской'],
    premium: ['Платина', 'Подтверждённый специалист с подпиской'],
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
