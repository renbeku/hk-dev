/* Шторка: комментарии к постам, контакты врача, образование и сертификаты */
(() => {
  const $ = $id;
  const sheet = $('sheet'), backdrop = $('shBackdrop'), body = $('shBody'), form = $('shForm'), input = $('shInput');
  const safe = t => esc(String(t)).replace(/>/g, '&gt;');
  let mode = null, postId = null;

  function open(title, html, kind) {
    mode = kind;
    $('shTitle').textContent = title;
    body.innerHTML = html;
    form.hidden = kind !== 'comments';
    sheet.classList.toggle('tall', kind === 'comments');
    sheet.classList.add('open'); backdrop.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
    body.scrollTop = 0;
  }
  function close() {
    if (!mode) return;
    mode = null; input.blur();
    sheet.classList.remove('open'); backdrop.classList.remove('open'); sheet.setAttribute('aria-hidden', 'true');
  }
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
    postId = id;
    open('', '', 'comments');
    $('shAva').innerHTML = patAva();
    input.value = ''; $('shSend').disabled = true;
    renderComments();
  }
  input.addEventListener('input', () => { $('shSend').disabled = !input.value.trim(); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const t = input.value.trim();
    if (!t || postId == null) return;
    POSTS[postId].comments.push({ me: true, text: t, ago: 'только что', likes: 0 });
    input.value = ''; $('shSend').disabled = true;
    renderComments(true);
  });

  /* ---------- контакты врача ---------- */
  function openContacts(d) {
    const c = clinicOf(d), phone = phoneOf(d);
    open('Контакты',
      `<a class="row frost" href="tel:${phone.replace(/[^\d+]/g, '')}">
        <span class="row-ico">${icon('phone')}</span>
        <span class="row-text"><b>Телефон</b><small class="blue">${phone}</small></span>${icon('chev', 'row-chev')}
      </a>` +
      (d.address ? `<button class="row frost" data-copy="${safe(d.address)}">
        <span class="row-ico">${icon('pinf')}</span>
        <span class="row-text"><b>Адрес приёма</b><small>${safe(d.address)}</small></span>${icon('chev', 'row-chev')}
      </button>` : '') +
      (c ? `<p class="bk-label">Место работы</p>
      <button class="doc glass" data-action="profile" data-doc="${c.id}">
        <span class="doc-ava">${avaHTML(c)}</span>
        <span class="doc-info">
          <b>${c.full} ${badge}</b>
          <small>${subOf(c)}</small>
          <span class="doc-rate"><em>★ ${c.rating.toFixed(1)}</em> · ${c.reviews.toLocaleString('en-US')} отзывов</span>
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
  let edu = [];
  function openEdu(d) {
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
    const cm = e.target.closest('[data-comments]');
    if (cm) return openComments(+cm.dataset.comments);
    const sh = e.target.closest('[data-sheet]');
    if (sh && curDoc) return sh.dataset.sheet === 'contacts' ? openContacts(curDoc) : openEdu(curDoc);
    if (!mode || !e.target.closest('#sheet')) return;
    const like = e.target.closest('.cm-like');
    if (like) { POSTS[postId].comments[+like.dataset.cm].liked = like.classList.contains('liked'); return; }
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
    if (e.target.closest('[data-action="profile"]')) close();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
})();
