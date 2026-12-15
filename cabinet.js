/* Личный кабинет пациента: шапка аккаунта, записи, документы, избранные врачи, личные данные */
(() => {
  const $ = $id;
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const fmtDay = d => `${WD[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ';
  const at = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
  const nextDow = (dow, h, m) => at((dow - new Date().getDay() + 7) % 7 || 7, h, m);
  const safe = t => esc(String(t)).replace(/>/g, '&gt;');

  /* ---------- пациент ---------- */
  const PATIENT = { name: 'Морозова Елена Сергеевна', birth: '1994-03-14', sex: 'Женский', phone: '+374 77 123 456', email: 'elena.morozova@example.com', city: 'Ереван', photo: 'assets/avatar_woman.jpg' };
  const patIni = () => PATIENT.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).reverse().join('').toUpperCase();
  const patAva = () => PATIENT.photo ? `<img src="${PATIENT.photo}" alt="${safe(PATIENT.name)}">` : `<span class="ini" style="--h:330">${safe(patIni())}</span>`;
  window.PATIENT = PATIENT; window.patAva = patAva;
  const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c;

  /* ---------- записи ---------- */
  const nb = t => t.replace(/(д\.|корп\.|ул\.) /g, '$1\u00a0');
  const placeOf = d => { const c = d.org ? d : clinicOf(d); return nb(c ? `${c.full}, ${c.address}` : d.address || `г. ${d.city}, онлайн-консультация`); };
  let apptId = 0;
  const APPTS = [
    { doc: 0, when: nextDow(4, 15, 30), service: 'Профессиональная чистка зубов', status: 'upcoming' },
    { doc: 2, when: at(8, 11, 0), service: 'Первичная консультация кардиолога', status: 'upcoming' },
    { doc: 1, when: at(-16, 10, 0), service: 'Лечение кариеса', status: 'done' },
    { doc: 5, when: at(-38, 17, 30), service: 'Консультация дерматолога', status: 'done', rated: 5 },
    { doc: 3, when: at(-56, 12, 0), service: 'Консультация терапевта', status: 'cancelled' },
  ].map(a => ({ id: ++apptId, ...a }));
  const upcoming = () => APPTS.filter(a => a.status === 'upcoming').sort((a, b) => a.when - b.when);
  const past = () => APPTS.filter(a => a.status !== 'upcoming').sort((a, b) => b.when - a.when);
  let seg = 'upcoming', confirmCancel = 0, rating = 0;

  const ST = { upcoming: ['Подтверждена', 'ok'], done: ['Приём состоялся', 'done'], cancelled: ['Отменена', 'off'] };
  function apptActs(a) {
    if (a.status === 'upcoming') return `
      <button class="appt-btn glass" data-appt-act="move">Перенести</button>
      <button class="appt-btn glass danger" data-appt-act="cancel">${confirmCancel === a.id ? 'Точно отменить?' : 'Отменить'}</button>
      <button class="appt-ico glass" data-open-chat="${a.doc}" aria-label="Написать врачу">${icon('chat')}</button>`;
    const again = `<button class="appt-btn glass" data-appt-act="again">Записаться снова</button>`;
    if (a.status === 'cancelled') return again;
    if (a.rated) return again + `<span class="appt-rated">Ваша оценка: ${icon('star').repeat(a.rated)}${icon('star', 'off').repeat(5 - a.rated)}</span>`;
    if (rating === a.id) return `<span class="appt-rate" role="group" aria-label="Оцените приём">${[1, 2, 3, 4, 5].map(n => `<button data-rate="${n}" aria-label="${n} из 5">${icon('star')}</button>`).join('')}</span>`;
    return again + `<button class="appt-btn glass blue" data-appt-act="review">Оставить отзыв</button>`;
  }
  function renderAppts() {
    document.querySelectorAll('#apptSeg .seg-btn').forEach(b => b.classList.toggle('on', b.dataset.seg === seg));
    segSync($('apptSeg'), '.seg-btn');
    const list = seg === 'upcoming' ? upcoming() : past();
    $('apptList').innerHTML = list.length ? list.map(a => {
      const d = DOCS[a.doc], [st, cls] = ST[a.status];
      return `
      <article class="review appt frost" data-appt="${a.id}">
        <div class="review-head" data-action="profile" data-doc="${d.id}">
          <span class="ava">${avaHTML(d)}</span>
          <span class="who"><b>${d.org ? d.full : d.short} ${badgeOf(d)}</b><small>${d.spec}, ${d.city}</small></span>
          <span class="appt-st ${cls}">${st}</span>
        </div>
        <div class="appt-info">
          <span>${icon('calendar')}<b>${fmtDay(a.when)} · ${hm(a.when)}</b></span>
          <span>${icon('pinf')}${placeOf(d)}</span>
          <span>${icon('docs')}${safe(a.service)}</span>
        </div>
        <div class="appt-acts">${apptActs(a)}</div>
      </article>`; }).join('')
      : `<div class="empty glass"><b>${seg === 'upcoming' ? 'Предстоящих записей нет' : 'Прошедших записей пока нет'}</b><small>Выберите врача и удобное время</small><button class="appt-btn glass blue" data-action="search">Найти врача</button></div>`;
  }

  /* ---------- окно записи ---------- */
  const SLOTS = ['09:00', '09:30', '10:00', '11:00', '11:30', '12:30', '14:00', '15:30', '16:00', '17:00', '17:30', '18:30'];
  const sheet = $('bkSheet'), backdrop = $('bkBackdrop');
  let bk = null;
  const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const slotDate = (day, t) => { const [h, m] = t.split(':'); const d = new Date(day); d.setHours(+h, +m, 0, 0); return d; };
  /* занятые окна: детерминированно по врачу и дню + всё, что уже занято у самого пациента */
  function busy(day, t) {
    const when = slotDate(day, t);
    if (when < Date.now() + 36e5) return true;
    if (APPTS.some(a => a.status === 'upcoming' && a.id !== bk.id && +a.when === +when)) return true;
    const [h, m] = t.split(':');
    return (bk.doc.id * 7 + day.getDate() * 3 + +h * 5 + +m) % 4 === 0;
  }
  function renderBooking() {
    $('bkDays').innerHTML = bk.days.map((d, i) => `<button class="bk-day chip glass${i === bk.day ? ' on' : ''}" data-bk-day="${i}"><small>${WD[d.getDay()]}</small><b>${d.getDate()}</b></button>`).join('');
    const day = bk.days[bk.day];
    if (bk.time && busy(day, bk.time)) bk.time = null;
    $('bkTimes').innerHTML = SLOTS.map(t => `<button class="bk-time chip glass${t === bk.time ? ' on' : ''}" data-bk-time="${t}"${busy(day, t) ? ' disabled' : ''}>${t}</button>`).join('');
    const ok = $('bkOk');
    ok.disabled = !bk.time;
    ok.textContent = !bk.time ? 'Выберите время' : `${bk.id ? 'Перенести' : 'Записаться'} на ${fmtDay(day).toLowerCase()}, ${bk.time}`;
  }
  function openBooking({ doc, service, id }) {
    const days = [];
    for (let i = 0; days.length < 10; i++) { const d = at(i, 0); if (d.getDay() !== 0) days.push(d); }
    bk = { doc, id, service: service || (doc.org ? 'Первичный приём' : `Консультация: ${doc.spec.toLowerCase()}`), days, day: 0, time: null };
    const cur = id && APPTS.find(a => a.id === id);
    if (cur) { const i = days.findIndex(d => dayKey(d) === dayKey(cur.when)); if (i >= 0) bk.day = i; }
    if (!days.slice(bk.day, bk.day + 1).some(d => SLOTS.some(t => !busy(d, t)))) bk.day = Math.min(bk.day + 1, days.length - 1);
    $('bkAva').innerHTML = avaHTML(doc);
    $('bkName').innerHTML = `${doc.org ? doc.full : doc.short} ${badgeOf(doc)}`;
    $('bkSub').textContent = bk.service;
    renderBooking();
    sheet.classList.add('open'); backdrop.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
    $('bkDays').scrollLeft = 0;
  }
  function closeBooking() { sheet.classList.remove('open'); backdrop.classList.remove('open'); sheet.setAttribute('aria-hidden', 'true'); }
  window.openBooking = openBooking;
  backdrop.addEventListener('click', closeBooking);
  $('bkClose').addEventListener('click', closeBooking);
  sheet.addEventListener('click', e => {
    const d = e.target.closest('[data-bk-day]'); if (d) { bk.day = +d.dataset.bkDay; renderBooking(); return; }
    const t = e.target.closest('[data-bk-time]'); if (t && !t.disabled) { bk.time = t.dataset.bkTime; renderBooking(); }
  });
  $('bkOk').addEventListener('click', () => {
    if (!bk || !bk.time) return;
    const when = slotDate(bk.days[bk.day], bk.time);
    const cur = bk.id && APPTS.find(a => a.id === bk.id);
    if (cur) { cur.when = when; toast(`Запись перенесена: ${fmtDay(when).toLowerCase()}, ${bk.time}`); }
    else { APPTS.push({ id: ++apptId, doc: bk.doc.id, when, service: bk.service, status: 'upcoming' }); toast(`Вы записаны: ${fmtDay(when).toLowerCase()}, ${bk.time}`); }
    closeBooking(); seg = 'upcoming'; sync();
  });

  /* ---------- документы ---------- */
  let docF = 'all';
  function renderDocs() {
    const f = [['all', 'Все'], ['xray', 'Рентген'], ['photo', 'Фото'], ['file', 'Файлы']];
    $('cabDocChips').innerHTML = f.map(([k, l]) => `<button class="chip glass${docF === k ? ' on' : ''}" data-cdocf="${k}">${l}<small>${k === 'all' ? MYDOCS.length : MYDOCS.filter(d => d.kind === k).length}</small></button>`).join('');
    segSync($('cabDocChips'), '.chip');
    const list = MYDOCS.map((d, i) => ({ d, i })).filter(({ d }) => docF === 'all' || d.kind === docF);
    $('cabDocs').innerHTML = list.length ? list.map(({ d, i }) => `
      <button class="row frost doc-row" data-cdoc="${i}">
        <span class="di-thumb ${d.kind}">${d.src ? `<img src="${d.src}" alt="" loading="lazy">` : icon('file')}</span>
        <span class="row-text"><b>${safe(d.name)}</b><small><em class="k-${d.kind}">${kindLabel[d.kind]}</em>${d.date} · ${fmtSize(d.size)}</small></span>
        ${icon('chev', 'row-chev')}
      </button>`).join('')
      : `<div class="empty glass"><b>В этой категории пусто</b><small>Добавьте снимок, фото или файл кнопкой «+»</small></div>`;
  }
  const view = $('docView');
  function openViewer({ src, html, cap }) {
    $('dvImg').hidden = !src; $('dvPaper').hidden = !html;
    if (src) { $('dvImg').src = src; $('dvImg').alt = cap; }
    $('dvPaper').innerHTML = html || '';
    $('dvCap').textContent = cap;
    view.classList.add('open'); view.setAttribute('aria-hidden', 'false');
  }
  window.openViewer = openViewer;
  function openDoc(d) {
    if (d.src) openViewer({ src: d.src, cap: `${d.name} · ${d.date}` });
    else if (d.url) { const a = document.createElement('a'); a.href = d.url; a.download = d.name; a.click(); }
    else toast('Предпросмотр этого файла недоступен в демо-версии');
  }
  const closeDoc = () => { view.classList.remove('open'); view.setAttribute('aria-hidden', 'true'); };
  view.addEventListener('click', e => { if (e.target !== $('dvImg') && !e.target.closest('#dvPaper')) closeDoc(); });
  $('cabDocAdd').addEventListener('click', () => $('cabDocFile').click());
  $('cabDocFile').addEventListener('change', e => {
    const files = [...e.target.files]; if (!files.length) return;
    files.reverse().forEach(f => {
      const img = f.type.startsWith('image'), url = URL.createObjectURL(f);
      MYDOCS.unshift({ kind: img ? 'photo' : 'file', src: img ? url : null, url, name: f.name, size: f.size, date: 'сегодня' });
    });
    e.target.value = ''; docF = 'all'; sync();
    toast(files.length > 1 ? `Добавлено документов: ${files.length}` : 'Документ добавлен');
  });

  /* ---------- избранные врачи ---------- */
  function renderFavs() {
    const list = [...FAV].map(i => DOCS[i]);
    $('favList').innerHTML = list.length ? list.map(d => `
      <div class="doc glass fav-row" role="button" tabindex="0" data-action="profile" data-doc="${d.id}">
        <span class="doc-ava">${avaHTML(d)}</span>
        <span class="doc-info">
          <b>${d.full} ${badgeOf(d)}</b>
          <small>${subOf(d)}${d.org ? '' : ' · ' + d.city}</small>
          <span class="doc-rate"><em>★ ${d.rating.toFixed(1)}</em> · ${d.reviews.toLocaleString('en-US')} отзывов</span>
        </span>
        <button class="fav liked" data-unfav="${d.id}" aria-label="Убрать из избранного">${icon('heart')}</button>
      </div>`).join('')
      : `<div class="empty glass"><b>Пока никого нет</b><small>Нажмите на сердечко в профиле врача, чтобы сохранить его здесь</small><button class="appt-btn glass blue" data-action="search">Найти врача</button></div>`;
  }

  /* ---------- личные данные ---------- */
  const form = $('piForm');
  let draftPhoto = null;
  function fillPersonal() {
    draftPhoto = PATIENT.photo;
    ['name', 'birth', 'sex', 'phone', 'email', 'city'].forEach(k => { form.elements[k].value = PATIENT[k] ?? ''; });
    $('piAva').innerHTML = patAva();
  }
  /* ---------- просмотр и кадрирование фото ---------- */
  const phone = document.getElementById('phone') || document.body;
  const ov = document.createElement('div');
  ov.className = 'pv'; ov.hidden = true;
  ov.innerHTML = `<div class="pv-top"><button class="icon-btn glass" id="pvBack" type="button" aria-label="Назад"><svg><use href="#i-back"/></svg></button><b id="pvTitle">Фото профиля</b></div>
    <div class="pv-stage" id="pvStage"></div>
    <p class="pv-hint" id="pvHint">Переместите и увеличьте</p>
    <input class="pv-zoom" id="pvZoom" type="range" min="1" max="4" step="0.01" value="1" aria-label="Масштаб">
    <div class="pv-bar" id="pvBar"></div>`;
  phone.appendChild(ov);
  const pv = id => ov.querySelector('#' + id);
  let pvMode = 'view', img = null, sc = 1, ox = 0, oy = 0, base = 1, SZ = 280;
  const hideOv = () => { ov.hidden = true; pv('pvStage').innerHTML = ''; };
  pv('pvBack').addEventListener('click', hideOv);
  const bar = html => { pv('pvBar').innerHTML = html; };
  function showView() {
    pvMode = 'view'; pv('pvTitle').textContent = 'Фото профиля';
    pv('pvHint').hidden = true; pv('pvZoom').hidden = true;
    pv('pvStage').className = 'pv-stage view';
    pv('pvStage').innerHTML = PATIENT.photo ? `<img src="${PATIENT.photo}" alt="">` : `<div class="pv-ini">${safe(patIni())}</div>`;
    bar('<button class="au-cta" type="button" id="pvChange">Изменить фото</button>');
    ov.hidden = false;
    pv('pvChange').onclick = () => $('piFile').click();
  }
  const place = () => {
    const im = pv('pvStage').querySelector('img.pv-img'); if (!im) return;
    const w = img.naturalWidth * base * sc, h = img.naturalHeight * base * sc;
    ox = Math.min(Math.max(ox, -(w - SZ) / 2), (w - SZ) / 2);
    oy = Math.min(Math.max(oy, -(h - SZ) / 2), (h - SZ) / 2);
    im.style.width = w + 'px'; im.style.height = h + 'px';
    im.style.transform = `translate(calc(-50% + ${ox}px),calc(-50% + ${oy}px))`;
  };
  function showCrop(url) {
    img = new Image();
    img.onload = () => {
      pvMode = 'crop'; pv('pvTitle').textContent = 'Изменить фото';
      pv('pvHint').hidden = false; pv('pvZoom').hidden = false; pv('pvZoom').value = 1;
      const st = pv('pvStage'); st.className = 'pv-stage crop';
      st.innerHTML = '<div class="pv-circle"><img class="pv-img" alt=""></div>';
      st.querySelector('img').src = url;
      ov.hidden = false;
      SZ = st.querySelector('.pv-circle').getBoundingClientRect().width || 280;
      base = Math.max(SZ / img.naturalWidth, SZ / img.naturalHeight); sc = 1; ox = oy = 0; place();
      bar('<button class="au-cta" type="button" id="pvOk">Готово</button><button class="au-cta pv-sec" type="button" id="pvCancel">Отмена</button>');
      pv('pvCancel').onclick = showView;
      pv('pvOk').onclick = () => {
        const c = document.createElement('canvas'); c.width = c.height = 512;
        const k = 512 / SZ, w = img.naturalWidth * base * sc * k, h = img.naturalHeight * base * sc * k;
        c.getContext('2d').drawImage(img, 256 + ox * k - w / 2, 256 + oy * k - h / 2, w, h);
        draftPhoto = c.toDataURL('image/jpeg', .88);
        PATIENT.photo = draftPhoto; sync(); fillPersonal();
        toast('Фото обновлено'); hideOv(); if (window.show) show('personal');
      };
    };
    img.src = url;
  }
  pv('pvZoom').addEventListener('input', e => { sc = +e.target.value; place(); });
  let drag = null;
  pv('pvStage').addEventListener('pointerdown', e => { if (pvMode !== 'crop') return; drag = { x: e.clientX - ox, y: e.clientY - oy }; e.currentTarget.setPointerCapture(e.pointerId); });
  pv('pvStage').addEventListener('pointermove', e => { if (!drag) return; ox = e.clientX - drag.x; oy = e.clientY - drag.y; place(); });
  ['pointerup', 'pointercancel'].forEach(t => pv('pvStage').addEventListener(t, () => { drag = null; }));
  $('setAva').addEventListener('click', showView);
  $('piAva').addEventListener('click', showView);
  $('piPhoto').addEventListener('click', () => $('piFile').click());
  $('piFile').addEventListener('change', e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !f.type.startsWith('image')) return;
    showCrop(URL.createObjectURL(f));
  });
  form.elements.name.addEventListener('input', e => { const c = e.target.value.replace(/[^A-Za-z '\-]/g, ''); if (c !== e.target.value) e.target.value = c; });
  { const lim = new Date(); lim.setFullYear(lim.getFullYear() - 14); form.elements.birth.max = lim.toISOString().slice(0, 10); }
  form.addEventListener('submit', e => {
    e.preventDefault();
    const v = k => form.elements[k].value.trim();
    if (v('name').split(/\s+/).length < 2) { toast('Укажите фамилию и имя'); form.elements.name.focus(); return; }
    if (!/^[A-Za-z]+(?:[ '\-][A-Za-z]+)*$/.test(v('name'))) { toast('ФИО: только латинские буквы, без цифр и символов'); form.elements.name.focus(); return; }
    if (v('birth')) { const bd = new Date(v('birth')), lim = new Date(); lim.setFullYear(lim.getFullYear() - 14); if (isNaN(bd) || bd > lim) { toast('Регистрация доступна с 14 лет'); form.elements.birth.focus(); return; } }
    if (v('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email'))) { toast('Проверьте адрес почты'); form.elements.email.focus(); return; }
    if (v('phone') && v('phone').replace(/\D/g, '').length < 10) { toast('Проверьте номер телефона'); form.elements.phone.focus(); return; }
    ['name', 'birth', 'sex', 'phone', 'email', 'city'].forEach(k => { PATIENT[k] = v(k); });
    PATIENT.photo = draftPhoto;
    sync(); toast('Данные сохранены'); document.querySelector('#screen-personal [data-action="back"]')?.click();
  });


  /* ---------- заказы ---------- */
  const ORDERS = window.ORDERS = [
    { no: 'HK-48213', when: at(-12, 18, 40), items: [{ i: 3, q: 2 }, { i: 7, q: 1 }], ship: 'delivery', pay: 'card', addr: 'Москва, ул. Тверская, д. 1, кв. 5', status: 'done' },
    { no: 'HK-36907', when: at(-34, 12, 5), items: [{ i: 5, q: 1 }], ship: 'pickup', pay: 'cash', status: 'done' },
  ];
  const ORD_ST = { new: ['В обработке', 'ok'], done: ['Получен', 'done'], cancelled: ['Отменён', 'off'] };
  const ordTotal = o => {
    const sum = o.items.reduce((s, x) => s + PRODUCTS[x.i].price * x.q, 0);
    return sum + (o.ship === 'delivery' && sum < 3000 ? 300 : 0);
  };
  window.orderAdd = o => { ORDERS.unshift({ ...o, when: new Date(), status: 'new' }); sync(); };
  let ordOpen = null, ordCancel = null;
  function renderOrders() {
    $('ordList').innerHTML = ORDERS.length ? ORDERS.map(o => {
      const [st, cls] = ORD_ST[o.status], n = o.items.reduce((s, x) => s + x.q, 0), open = ordOpen === o.no;
      return `
      <article class="review ord frost" data-ord="${o.no}">
        <div class="ord-head"><span><b>Заказ ${o.no}</b><small>${fmtDay(o.when)} · ${hm(o.when)}</small></span><span class="appt-st ${cls}">${st}</span></div>
        <div class="ord-thumbs">${o.items.map(x => `<span><img src="${A + PRODUCTS[x.i].img}.jpg" alt="${safe(PRODUCTS[x.i].title)}">${x.q > 1 ? `<i>${x.q}</i>` : ''}</span>`).join('')}
          <em>${n} ${plural(n, 'товар', 'товара', 'товаров')}<b>${rub(ordTotal(o))}</b></em></div>
        ${open ? `<div class="ord-det">
          ${o.items.map(x => `<p><span>${safe(PRODUCTS[x.i].title)}${x.q > 1 ? ` × ${x.q}` : ''}</span><b>${rub(PRODUCTS[x.i].price * x.q)}</b></p>`).join('')}
          <p class="ord-meta">${icon('pinf')}<span>${o.ship === 'pickup' ? 'Самовывоз: клиника «Медпрайм», ул. Шаболовка, д. 10' : safe(o.addr || 'Доставка')}</span></p>
          <p class="ord-meta">${icon('bag')}<span>${o.pay === 'card' ? 'Оплата картой онлайн' : 'Оплата при получении'}</span></p>
        </div>` : ''}
        <div class="appt-acts">
          <button class="appt-btn glass" data-ord-act="toggle">${open ? 'Свернуть' : 'Подробнее'}</button>
          <button class="appt-btn glass blue" data-ord-act="repeat">Повторить</button>
          ${o.status === 'new' ? `<button class="appt-btn glass danger" data-ord-act="cancel">${ordCancel === o.no ? 'Точно отменить?' : 'Отменить'}</button>` : ''}
        </div>
      </article>`;
    }).join('') : `<div class="empty glass"><b>Заказов пока нет</b><small>Оформите первый заказ в маркетплейсе</small></div>`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-ord-act]'); if (!b) return;
    const o = ORDERS.find(x => x.no === b.closest('[data-ord]').dataset.ord), act = b.dataset.ordAct;
    if (act === 'toggle') { ordOpen = ordOpen === o.no ? null : o.no; ordCancel = null; }
    else if (act === 'cancel') {
      if (ordCancel === o.no) { o.status = 'cancelled'; ordCancel = null; toast('Заказ отменён'); } else { ordCancel = o.no; }
    } else if (act === 'repeat') {
      o.items.forEach(x => CART.set(x.i, Math.min(9, (CART.get(x.i) || 0) + x.q)));
      cartSync(); show('market'); toast('Товары добавлены в корзину'); setTimeout(() => document.getElementById('cartFab')?.click(), 300); return;
    }
    renderOrders();
  });

  /* ---------- шапка аккаунта и счётчики ---------- */
  function renderHead() {
    $('setAva').innerHTML = patAva();
    $('setName').textContent = PATIENT.name;
    $('setSub').textContent = [PATIENT.phone, PATIENT.city].filter(Boolean).join(' · ');
    const n = upcoming().length;
    $('cntAppt').textContent = n ? `${n} ${plural(n, 'предстоящая', 'предстоящие', 'предстоящих')}` : 'Нет предстоящих';
    $('cntDocs').textContent = MYDOCS.length;
    $('cntFav').textContent = FAV.size;
    $('cntOrd').textContent = ORDERS.length ? `${ORDERS.length} ${plural(ORDERS.length, 'заказ', 'заказа', 'заказов')}` : 'Пока нет';
  }
  function sync() {
    renderHead();
    if (current === 'appointments') renderAppts();
    if (current === 'mydocs') renderDocs();
    if (current === 'favorites') renderFavs();
    if (current === 'orders') renderOrders();
    if (current === 'profile' && curDoc) $('pFav').classList.toggle('liked', FAV.has(curDoc.id));
  }
  window.cabSync = sync;
  window.addEventListener('screen', e => {
    confirmCancel = rating = 0; ordCancel = null;
    if (e.detail === 'personal') fillPersonal();
    closeBooking(); closeDoc(); sync();
  });

  document.addEventListener('click', e => {
    const s = e.target.closest('[data-seg]');
    if (s) { seg = s.dataset.seg; confirmCancel = rating = 0; renderAppts(); return; }
    const card = e.target.closest('[data-appt]');
    const a = card && APPTS.find(x => x.id === +card.dataset.appt);
    const rate = e.target.closest('[data-rate]');
    if (a && rate) { a.rated = +rate.dataset.rate; rating = 0; renderAppts(); toast('Спасибо за отзыв!'); return; }
    const act = e.target.closest('[data-appt-act]');
    if (a && act) {
      const k = act.dataset.apptAct;
      if (k === 'move') openBooking({ doc: DOCS[a.doc], service: a.service, id: a.id });
      if (k === 'again') openBooking({ doc: DOCS[a.doc], service: a.service });
      if (k === 'review') { rating = a.id; renderAppts(); }
      if (k === 'cancel') {
        if (confirmCancel === a.id) { a.status = 'cancelled'; confirmCancel = 0; sync(); toast('Запись отменена'); }
        else { confirmCancel = a.id; renderAppts(); }
      }
      return;
    }
    const f = e.target.closest('[data-cdocf]');
    if (f) { docF = f.dataset.cdocf; renderDocs(); return; }
    const d = e.target.closest('[data-cdoc]');
    if (d) { openDoc(MYDOCS[+d.dataset.cdoc]); return; }
    const u = e.target.closest('[data-unfav]');
    if (u) toggleFav(+u.dataset.unfav);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeBooking(); closeDoc(); }
    if (e.key === 'Enter' && e.target.matches && e.target.matches('.fav-row')) e.target.click();
  });

  renderHead();
})();
