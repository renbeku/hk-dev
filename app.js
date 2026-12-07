const A = 'assets/';
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
const $id = id => document.getElementById(id);
let toastTimer;
function toast(t) { const el = $id('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200); }

/* directory: doctors + organisations (ids are indexes) */
const DOCS = [
  { id: 0, full: 'Барханов Алексей Викторович', short: 'Алексей Барханов', spec: 'Стоматолог', city: 'Ереван', age: 32, exp: 9, rating: 5.5, reviews: 2512, img: 'avatar_man.jpg' },
  { id: 1, full: 'Смирнова Анна Ивановна', short: 'Анна Ивановна', spec: 'Стоматолог', city: 'Ереван', age: 32, exp: 9, rating: 8.2, reviews: 1840, img: 'avatar_woman.jpg' },
  { id: 2, full: 'Саркисян Давид Арменович', short: 'Давид Саркисян', spec: 'Кардиолог', city: 'Ереван', age: 41, exp: 14, rating: 5.8, reviews: 976 },
  { id: 3, full: 'Петрова Мария Олеговна', short: 'Мария Петрова', spec: 'Терапевт', city: 'Москва', age: 33, exp: 6, rating: 5.1, reviews: 431 },
  { id: 4, full: 'Ковалёв Игорь Андреевич', short: 'Игорь Ковалёв', spec: 'Хирург', city: 'Санкт-Петербург', age: 46, exp: 18, rating: 6.0, reviews: 2105 },
  { id: 5, full: 'Акопян Лилит Ашотовна', short: 'Лилит Акопян', spec: 'Дерматолог', city: 'Ереван', age: 34, exp: 7, rating: 5.6, reviews: 688 },
  { id: 6, full: 'Смирнов Павел Дмитриевич', short: 'Павел Смирнов', spec: 'Невролог', city: 'Москва', age: 38, exp: 11, rating: 5.3, reviews: 512 },
  { id: 7, full: 'Григорян Нарине Вагановна', short: 'Нарине Григорян', spec: 'Педиатр', city: 'Ереван', age: 39, exp: 12, rating: 5.9, reviews: 1327 },
  { id: 8, full: 'Орлова Екатерина Павловна', short: 'Екатерина Орлова', spec: 'Офтальмолог', city: 'Рига', age: 35, exp: 8, rating: 5.4, reviews: 390 },
  { id: 9, full: 'Мартиросян Арам Гагикович', short: 'Арам Мартиросян', spec: 'Стоматолог', city: 'Ереван', age: 29, exp: 5, rating: 5.0, reviews: 214 },
  { id: 10, org: true, full: 'Клиника «Медпрайм»', short: 'Медпрайм', spec: 'Стоматология', city: 'Ереван', rating: 9.7, reviews: 715, logo: 'medprime.png',
    phone: '+7 495 023-28-53', hours: 'Открыто до 21:00', address: 'ул. Шаболовка, д. 10, корп. 1', staff: [1, 0, 2, 5, 7, 9] },
];
const CLINIC = DOCS[10];
/* данные пациента, общие для кабинета и мессенджера */
const MYDOCS = [
  { kind: 'xray', src: A + 'x1.jpg', name: 'Панорамный снимок зубов (ОПТГ)', date: '28 нояб. 2026', size: 1840000 },
  { kind: 'xray', src: A + 'x3.jpg', name: 'Прицельный снимок, зуб 36', date: '28 нояб. 2026', size: 620000 },
  { kind: 'xray', src: A + 'x2.jpg', name: 'Флюорография', date: '12 окт. 2026', size: 2310000 },
  { kind: 'photo', src: A + 'x4.jpg', name: 'Фото анализа крови', date: '3 окт. 2026', size: 980000 },
  { kind: 'file', name: 'Общий_анализ_крови.pdf', date: '3 окт. 2026', size: 312000 },
  { kind: 'file', name: 'Выписка_из_медкарты.docx', date: '15 сент. 2026', size: 88000 },
  { kind: 'file', name: 'КТ_челюсти_2026.dcm', date: '2 сент. 2026', size: 14600000 },
];
const kindLabel = { xray: 'Рентген', photo: 'Фото', file: 'Файл' };
const FAV = new Set([1, 2]);
const CAB = ['appointments', 'mydocs', 'favorites', 'personal'];
function toggleFav(id) {
  const on = !FAV.has(id);
  on ? FAV.add(id) : FAV.delete(id);
  toast(on ? 'Добавлено в избранное' : 'Удалено из избранного');
  window.cabSync && cabSync();
  return on;
}
const initials = d => d.short.split(' ').map(w => w[0]).join('');
const hue = d => [24, 200, 280, 140, 340, 45, 260, 170, 10, 220][d.id % 10];
const avaHTML = d => d.logo ? `<span class="logo-ava"><img src="${A + d.logo}" alt="${d.full}"></span>`
  : d.img ? `<img src="${A + d.img}" alt="${d.short}">`
  : `<span class="ini" style="--h:${hue(d)}">${initials(d)}</span>`;
const yrs = n => n % 10 === 1 && n % 100 !== 11 ? 'год' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'года' : 'лет');
const subOf = d => d.org ? `${d.spec}, г.${d.city}` : `${d.spec}, стаж ${d.exp} ${yrs(d.exp)}`;
const badge = icon('verified', 'badge');
const stars = (n, label) => `<span class="stars"><span class="lbl">${label}</span>${icon('star').repeat(n)}${icon('star', 'off').repeat(5 - n)}</span>`;
/* text clipped to n chars with the blue «... ещё» that expands it */
const esc = t => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const clip = (t, n) => t.length <= n ? t : `<span data-full="${esc(t)}">${t.slice(0, n).trim()} <span class="more-link">... ещё</span></span>`;

/* stories */
$id('stories').innerHTML = [0, 1, 10, 2, 7].map(i => DOCS[i]).map(d => `
  <button class="story glass" data-action="profile" data-doc="${d.id}">
    <span class="s-ava">${avaHTML(d)}</span>
    <span><b>${d.org ? d.full : d.short}</b><small>${d.org ? `${d.spec}<br>г. ${d.city}` : `${d.spec}, ${d.age} ${yrs(d.age)}<br>стаж ${d.exp} ${yrs(d.exp)}`}<br>рейтинг ${d.rating} <span class="star">★</span></small></span>
  </button>`).join('');

/* posts */
const SLIDES = [['mountain', 'Гора Арарат над Ереваном'], ['g7', 'Городская улица на закате'], ['g11', 'Небоскрёбы на закате'], ['g12', 'Парк летом'], ['g10', 'Улица с сакурой']];
function post({ by, views, likes = 3612, comments = 571, author = 'Алексей Барханов', text = '😂 может еще совсем немного и всё получится, главное не останавливаться', first = 0 }) {
  const imgs = SLIDES.slice(first).concat(SLIDES.slice(0, first));
  return `
  <article class="post glass">
    <div class="media">
      <div class="slides">${imgs.map(([f, alt]) => `<img src="${A + f}.jpg" alt="${alt}" loading="lazy">`).join('')}</div>
      <div class="media-head" ${by ? `data-action="profile" data-doc="${by.id}"` : ''}>
        <span class="ava${by ? '' : ' brand'}">${by ? avaHTML(by) : 'H'}</span>
        <span class="who"><b>${by ? (by.org ? by.full : by.short) : 'HealKap'} ${badge}</b><small${by ? '' : ' class="blue"'}>${by ? subOf(by) : 'Официальный аккаунт'}</small></span>
        <button class="more" aria-label="Ещё">${icon('more')}</button>
      </div>
    </div>
    <div class="dots">${imgs.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>
    <div class="post-bar">
      <button class="like" data-likes="${likes}" aria-label="Нравится">${icon('heart')}<span>${likes.toLocaleString('en-US')}</span></button>
      <button aria-label="Комментарии">${icon('comment')}<span>${comments}</span></button>
      <button class="share" data-action="share" aria-label="Поделиться">${icon('share')}</button>
    </div>
    <p class="caption" data-full="${esc(text)}"><b>${author}</b><span class="cap-text">${text}</span><span class="more-link">... ещё</span></p>
    <div class="post-meta"><span>${icon('eye')} ${views}</span><span>3 дн. назад</span></div>
  </article>`;
}
$id('feed').innerHTML =
  post({ views: '351K' }) +
  post({ by: CLINIC, views: '128K', likes: 1905, comments: 214, author: 'Медпрайм', text: 'Открыли запись на профессиональную гигиену — до конца месяца консультация бесплатно', first: 2 }) +
  post({ by: DOCS[0], views: '5M', likes: 12480, comments: 932, first: 1 });

const GALLERY = [
  { i: 'g1' }, { i: 'g2' }, { i: 'g3', v: '351K' },
  { i: 'g4', v: '158K' }, { i: 'g5' }, { i: 'g6' },
  { i: 'g7' }, { i: 'g8' }, { i: 'g9', v: '512M' },
  { i: 'g10' }, { i: 'g11' }, { i: 'g12', v: '512M' },
];
$id('gallery').innerHTML = GALLERY.map(g => `
  <div class="g-item${g.v ? ' vid' : ''}">
    <img src="${A + g.i}.jpg" alt="" loading="lazy">
    ${g.v ? `<span class="play">${icon('playf')}</span><span class="views">${icon('eye')} ${g.v}</span>` : ''}
  </div>`).join('');

const REVIEWS = [
  'Всё здорово, была на приёме — врач всё сделал действительно профессионально. Может, ещё совсем немного, и я перестану бояться стоматологов. Подробно объяснил план лечения и ответил на все вопросы.',
  'Очень внимательный специалист. Приём начался вовремя, лечение прошло без боли, после процедуры дали понятные рекомендации. Обязательно вернусь на профилактический осмотр.',
  'Обратился с острой болью, приняли в тот же день. Спокойно, аккуратно и по делу — без навязывания лишних услуг. Спасибо за работу!',
  'Хожу всей семьёй уже второй год. Нравится, что всё объясняют простым языком и показывают снимки до и после лечения.',
];
const DESC = "Родился в семье потомственных врачей. Медицинская династия Мясниковых берёт начало в XIX веке (в городе Красный Холм Тверской области существует семейный музей)[4][5]. Является внуком А. Л. Мясникова (1899—1965), советского учёного, председателя Всероссийского общества терапевтов, и сыном кандидата медицинских наук Леонида Александровича Мясникова (1928—1973) и Ольги Халиловны Алиевой (17 апреля 1927— 27 января 2020) — геронтолога[6] (отчим — Иван Дорбат)[7]. В 1976 году окончил 2-й Московский медицинский институт имени Н. И. Пирогова, после чего по 1981 года проходил ординатуру и аспирантуру в Институте клинической кардиологии[4]. В 1981 году в Институте кардиологии им. А. Л. Мясникова защитил диссертацию на соискание учёной степени кандидата медицинских наук по теме «Радионуклидная вентрикулография в оценке общей и локальной сократимости миокарда у больных ИБС»[4]. Работал врачом группы геологов в Африке, в Народной Республике Мозамбик. В 1983 году трудился в провинции.";
const ORG_DESC = 'Клиника «Медпрайм», Москва: 44 врача, 715 отзывов о клинике и ее врачах, цены от 284 до 50000 руб., запись на приём (495) 023-28-53, официальный сайт, адрес - Москва, ул. Шаболовка, д. 10, корп. 1.<br>Открыто сегодня!';
const DOC_REVIEW = 'Отличный доктор. Хорошие знакомые порекомендовали мне доктора Горбунова Алексея Эдуардовича, так как я больше года с переменным успехом лечила гипертонию у других докторов, но не получала стабильного результата. Здесь подобрали терапию с первого приёма, давление пришло в норму уже через две недели.';
const SERVICES = [
  { title: 'Гигиена зубов и полости рта', items: [
    ['Био-гигиена полости рта', 'С использованием натурального комплекса солей Мертвого моря', 9260],
    ['Гигиена полости рта «Скоро мама»', 'Комплексная процедура для беременных женщин. На швейцарском оборудовании, без ультразвука и абразивов', 9260],
    ['Комплексная гигиена полости рта', 'Ультразвук + Air Flow + полировка', 9260],
    ['Профессиональная чистка зубов Анти-табак (удаление налета курильщика, полировка, фторирование)', '', 9260] ] },
  { title: 'Детская стоматология', items: [
    ['Био-гигиена полости рта', 'С использованием натурального комплекса солей Мертвого моря', 9260],
    ['Лечение кариеса молочного зуба', 'Без боли, с цветной пломбой на выбор ребёнка', 6400],
    ['Герметизация фиссур', 'Защита жевательных зубов от кариеса', 3900],
    ['Адаптационный приём', 'Знакомство ребёнка с врачом и кабинетом в игровой форме', 1500] ] },
];
const rub = n => n.toLocaleString('ru-RU').replace(/\u00a0|\u202f/g, ' ') + ' ₽';

/* search */
const specs = ['Все', 'Клиники', ...new Set(DOCS.filter(d => !d.org).map(d => d.spec))];
let activeSpec = 'Все';
const chipsEl = $id('chips');
const input = $id('searchInput');
function renderChips() {
  chipsEl.innerHTML = specs.map(s => `<button class="chip glass${s === activeSpec ? ' on' : ''}" data-spec="${s}">${s}</button>`).join('');
}
function renderDoctors() {
  const q = input.value.trim().toLowerCase();
  const list = [CLINIC, ...DOCS.filter(d => !d.org)].filter(d =>
    (activeSpec === 'Все' || (activeSpec === 'Клиники' ? d.org : d.spec === activeSpec)) &&
    (!q || `${d.full} ${d.spec} ${d.city}`.toLowerCase().includes(q)));
  $id('searchCount').textContent = list.length ? `Найдено: ${list.length}` : '';
  $id('searchClear').style.visibility = input.value ? 'visible' : 'hidden';
  $id('doctorList').innerHTML = list.length ? list.map(d => `
    <button class="doc glass" data-action="profile" data-doc="${d.id}">
      <span class="doc-ava">${avaHTML(d)}</span>
      <span class="doc-info">
        <b>${d.full} ${badge}</b>
        <small>${subOf(d)}${d.org ? '' : ' · ' + d.city}</small>
        <span class="doc-rate"><em>★ ${d.rating.toFixed(1)}</em> · ${d.reviews.toLocaleString('en-US')} отзывов</span>
      </span>
      ${icon('chev', 'row-chev')}
    </button>`).join('')
    : `<div class="empty glass"><b>Никого не нашли</b><small>Попробуйте изменить запрос или специальность</small></div>`;
}
renderChips(); renderDoctors();
input.addEventListener('input', renderDoctors);
$id('searchClear').addEventListener('click', e => { e.preventDefault(); input.value = ''; renderDoctors(); input.focus(); });

/* profile: doctor or organisation */
const row = (ico, title, sub, cls = '', attrs = '') => `
  <button class="row frost" ${attrs}>
    <span class="row-ico">${icon(ico)}</span>
    <span class="row-text"><b>${title}</b><small class="${cls}">${sub}</small></span>
    ${icon('chev', 'row-chev')}
  </button>`;
let curDoc = null, staffQ = '', staffSpec = '';
const pStack = [];
function renderStaff() {
  const list = CLINIC.staff.map(i => DOCS[i]).filter(d => (!staffSpec || d.spec === staffSpec) && (!staffQ || `${d.full} ${d.spec}`.toLowerCase().includes(staffQ)));
  $id('staffCount').textContent = list.length;
  $id('staffList').innerHTML = list.length ? list.map((d, i) => `
    <article class="review cdoc glass">
      <div class="review-head" data-action="profile" data-doc="${d.id}">
        <span class="ava">${avaHTML(d)}</span>
        <span class="who"><b>${d.short} ${badge}</b><small>${icon('shield')} ${d.spec}, ${d.city}, стаж ${d.exp} ${yrs(d.exp)}</small></span>
        <button class="more" aria-label="Ещё">${icon('more')}</button>
      </div>
      <p>${clip(DOC_REVIEW, 196)}</p>
      <div class="review-foot">
        <span class="cdoc-acts"><button class="like${FAV.has(d.id) ? ' liked' : ''}" data-fav="${d.id}" aria-label="В избранное">${icon('heart')}</button><button data-action="share" aria-label="Поделиться">${icon('share')}</button></span>
        ${stars(4, `Отзывы ${d.reviews.toLocaleString('ru-RU')}:`)}
      </div>
    </article>`).join('')
    : `<div class="empty glass"><b>Никого не нашли</b><small>Измените запрос или специальность</small></div>`;
}
function setTab(name) {
  document.querySelectorAll('#pTabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === name));
}
function fillProfile(d) {
  $id('pFav').classList.toggle('liked', FAV.has(d.id));
  curDoc = d;
  $id('pAvatar').innerHTML = avaHTML(d);
  $id('pName').textContent = d.full;
  $id('pSub').textContent = `${subOf(d)}, рейтинг ${d.rating}`;
  $id('pVerified').textContent = d.org ? 'Лицензия проверена!' : 'Документы проверены!';
  $id('pRating').innerHTML = `<b>${d.reviews.toLocaleString('en-US')} отзывов</b><small>Средний рейтинг: <em>${d.rating} ${icon('star')}</em></small>`;

  const tabs = d.org ? [['posts', 'Посты'], ['gallery', 'Галерея'], ['about', 'О нас'], ['services', 'Услуги'], ['reviews', 'Отзывы']]
    : [['posts', 'Посты'], ['gallery', 'Галерея'], ['about', 'О враче'], ['reviews', 'Отзывы']];
  const nav = $id('pTabs');
  nav.querySelectorAll('.tab').forEach(t => t.remove());
  nav.insertAdjacentHTML('beforeend', tabs.map(([k, l]) => `<button class="tab" data-tab="${k}" role="tab">${l}</button>`).join(''));
  setTab('posts');
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));

  const author = d.org ? d.short : d.short;
  $id('profilePosts').innerHTML = d.org
    ? post({ by: d, views: '128K', likes: 1905, comments: 214, author, text: 'Открыли запись на профессиональную гигиену — до конца месяца консультация бесплатно', first: 2 }) +
      post({ by: d, views: '64K', likes: 840, comments: 97, author, text: 'Новый кабинет детской стоматологии уже принимает маленьких пациентов', first: 4 })
    : post({ by: d, views: '5M', author }) + post({ by: d, views: '1.2M', likes: 2104, comments: 318, author, first: 3 });

  $id('reviews').innerHTML = REVIEWS.map((t, i) => `
    <article class="review glass">
      <div class="review-head">
        <span class="ava"></span>
        <span class="who"><b>${['Анна Ивановна', 'Мария Олеговна', 'Давид Арменович', 'Лилит Ашотовна'][i]}</b><small>${['Ереван, 32 года', 'Москва, 33 года', 'Ереван, 41 год', 'Ереван, 34 года'][i]}</small></span>
        <button class="more" aria-label="Ещё">${icon('more')}</button>
      </div>
      <p>${clip(t, 104)}</p>
      <div class="review-foot"><span>${[3, 5, 8, 12][i]} дн. назад</span>${stars(i === 2 ? 5 : 4, 'Оценка:')}</div>
    </article>`).join('');

  if (d.org) {
    staffQ = staffSpec = '';
    const sp = [...new Set(d.staff.map(i => DOCS[i].spec))];
    $id('aboutPanel').innerHTML =
      row('phone', 'Номер телефона', d.phone, 'blue', `data-action="call-profile"`) +
      row('clock', 'График работы', d.hours, 'green', `data-info="Пн–Вс: 9:00–21:00, без выходных"`) +
      row('pinf', 'Адрес', d.address, 'blue', `data-info="${d.address}"`) +
      `<h3 class="desc-title">Описание</h3><p class="desc">${ORG_DESC}</p>
      <div class="org-docs frost">
        <b>Врачи клиники «Медпрайм»</b><small>Врачей: <em id="staffCount"></em></small>
        <label class="field glass"><input id="staffSearch" type="search" placeholder="Поиск" autocomplete="off" aria-label="Поиск врача">${icon('search')}</label>
        <label class="field glass"><select id="staffSpec" class="empty-val" aria-label="Специальность"><option value="">Специальность</option>${sp.map(s => `<option>${s}</option>`).join('')}</select>${icon('chevd')}</label>
      </div>
      <div id="staffList"></div>`;
    renderStaff();
    $id('servicesPanel').innerHTML = SERVICES.map(c => `
      <section class="svc frost">
        <h3>${c.title}</h3>
        ${c.items.map(([t, s, p]) => `<div class="svc-item"><span><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span><em>${rub(p)}</em></div>`).join('')}
        <button class="svc-book glass" data-action="book">Записаться</button>
      </section>`).join('');
  } else {
    $id('aboutPanel').innerHTML =
      row('card', 'Контакты', 'Телефон, адрес, место работы', '', `data-action="profile" data-doc="10"`) +
      row('docs', 'Образование и сертификаты', 'Подробнее', '', `data-info="Диплом и сертификаты проверены модерацией HealKap"`) +
      `<h3 class="desc-title">Описание</h3><p class="desc">${DESC}</p>`;
    $id('servicesPanel').innerHTML = '';
  }
}
document.addEventListener('input', e => {
  if (e.target.id === 'staffSearch') { staffQ = e.target.value.trim().toLowerCase(); renderStaff(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'staffSpec') { staffSpec = e.target.value; e.target.classList.toggle('empty-val', !staffSpec); renderStaff(); }
});

/* navigation */
const screens = {};
document.querySelectorAll('.screen').forEach(el => { screens[el.dataset.screen] = el; });
const OVER = ['profile', 'chat'];
let current = 'feed', prev = 'feed';
function show(name) {
  if (name === current) return;
  if (!OVER.includes(current)) prev = current;
  Object.entries(screens).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
    el.classList.toggle('behind', k !== name && OVER.includes(name));
  });
  current = name;
  $id('phone').classList.toggle('in-chat', name === 'chat');
  window.dispatchEvent(new CustomEvent('screen', { detail: name }));
  document.querySelectorAll('.bottom-nav [data-action]').forEach(b =>
    b.classList.toggle('on', b.dataset.action === name || (name === 'feed' && b.dataset.action === 'home') || (CAB.includes(name) && b.dataset.action === 'settings')));
  if (name !== 'profile') pStack.length = 0;
  if (name === 'search') setTimeout(() => input.focus({ preventScroll: true }), 320);
}
function openProfile(d) {
  if (current === 'profile' && curDoc && curDoc !== d) pStack.push(curDoc);
  fillProfile(d); show('profile');
  $id('profileScroll').scrollTop = 0;
}

document.addEventListener('click', e => {
  const more = e.target.closest('.more-link');
  if (more) {
    const box = more.closest('[data-full]');
    if (box.classList.contains('caption')) { box.classList.add('open'); box.querySelector('.cap-text').textContent = box.dataset.full; more.remove(); }
    else box.textContent = box.dataset.full;
    return;
  }
  const like = e.target.closest('.like');
  if (like) {
    if (like.dataset.fav) { like.classList.toggle('liked', toggleFav(+like.dataset.fav)); return; }
    const on = like.classList.toggle('liked'), n = like.querySelector('span');
    if (n) n.textContent = (+like.dataset.likes + (on ? 1 : 0)).toLocaleString('en-US');
    return;
  }
  const info = e.target.closest('[data-info]');
  if (info) { toast(info.dataset.info); return; }

  const act = e.target.closest('[data-action]');
  if (act && !e.target.closest('.more, [data-unfav]')) {
    const a = act.dataset.action;
    if (a === 'profile') openProfile(DOCS[act.dataset.doc ?? 0] || DOCS[0]);
    if (a === 'search') show('search');
    if (a === 'market') show('market');
    if (a === 'chats') show('chats');
    if (a === 'settings') show('settings');
    if (a === 'cab') show(act.dataset.cab);
    if (a === 'fav' && curDoc) act.classList.toggle('liked', toggleFav(curDoc.id));
    if (a === 'home') show('feed');
    if (a === 'back') {
      if (current === 'profile' && pStack.length) { fillProfile(pStack.pop()); $id('profileScroll').scrollTop = 0; }
      else show(CAB.includes(current) ? 'settings' : current === 'settings' ? 'feed' : prev);
    }
    if (a === 'book') openBooking({ doc: curDoc || DOCS[0], service: act.closest('.svc')?.querySelector('h3')?.textContent });
    if (a === 'share') {
      const data = { title: 'HealKap', text: curDoc && current === 'profile' ? curDoc.full : 'HealKap', url: location.href };
      if (navigator.share) navigator.share(data).catch(() => {});
      else if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(() => toast('Ссылка скопирована'), () => toast('Не удалось скопировать ссылку'));
    }
  }

  const set = e.target.closest('[data-set]');
  if (set) {
    const k = set.dataset.set;
    toast(k === 'logout' ? 'Вы вышли бы из аккаунта — это демо-профиль' : k === 'delete' ? 'Удаление недоступно в демо-профиле' : `«${k}» — раздел в разработке`);
    return;
  }
  const sw = e.target.closest('#setNotify');
  if (sw) {
    const on = sw.querySelector('.switch').classList.toggle('on');
    sw.setAttribute('aria-checked', on);
    toast(on ? 'Уведомления включены' : 'Уведомления выключены');
    return;
  }

  const mchip = e.target.closest('.mchip');
  if (mchip) { activeCat = mchip.dataset.cat; renderMarket(); return; }
  const add = e.target.closest('.add-cart');
  if (add) {
    const on = add.classList.toggle('added');
    cart += on ? 1 : -1;
    $id('cartCount').textContent = cart;
    $id('cartCount').classList.toggle('show', cart > 0);
    add.innerHTML = on ? '✓' : icon('plus');
    return;
  }

  const chip = e.target.closest('.chip[data-spec]');
  if (chip) { activeSpec = chip.dataset.spec; renderChips(); renderDoctors(); }

  const tab = e.target.closest('.tab');
  if (tab) setTab(tab.dataset.tab);
});

/* slider dots (scroll does not bubble → capture) */
document.addEventListener('scroll', e => {
  const s = e.target;
  if (!s.classList || !s.classList.contains('slides')) return;
  const idx = Math.round(s.scrollLeft / s.clientWidth);
  s.closest('.post').querySelectorAll('.dots i').forEach((d, i) => d.classList.toggle('on', i === idx));
}, { capture: true, passive: true });

fillProfile(DOCS[0]);

/* marketplace */
const PRODUCTS = [
  { img: 'p1', title: 'Электрическая зубная щётка SonicPro', price: 12990, old: 15990, cat: 'Уход за зубами', seller: 0, likes: 842, views: '24K' },
  { img: 'p2', title: 'Ирригатор полости рта AquaJet', price: 8490, cat: 'Уход за зубами', seller: 1, likes: 517, views: '12K' },
  { img: 'p3', title: 'Набор для отбеливания с LED-капой', price: 4990, old: 6490, cat: 'Отбеливание', seller: 0, likes: 1204, views: '58K' },
  { img: 'p4', title: 'Ополаскиватель Mint Fresh, 500 мл', price: 690, cat: 'Уход за зубами', seller: 9, likes: 211, views: '6K' },
  { img: 'p5', title: 'Автоматический тонометр на плечо', price: 5790, cat: 'Приборы', seller: 2, likes: 389, views: '9K' },
  { img: 'p6', title: 'Комплекс витаминов D3 + K2, 90 капсул', price: 1290, cat: 'Витамины', seller: 3, likes: 655, views: '17K' },
  { img: 'p7', title: 'Ортопедическая подушка с памятью формы', price: 3490, old: 4290, cat: 'Ортопедия', seller: 4, likes: 298, views: '7K' },
  { img: 'p8', title: 'Набор флоссов и ёршиков в футляре', price: 990, cat: 'Уход за зубами', seller: 1, likes: 176, views: '4K' },
];
const cats = ['Все', ...new Set(PRODUCTS.map(p => p.cat))];
let activeCat = 'Все', cart = 0;
function renderMarket() {
  document.getElementById('marketChips').innerHTML = cats.map(c => `<button class="chip mchip glass${c === activeCat ? ' on' : ''}" data-cat="${c}">${c}</button>`).join('');
  document.getElementById('products').innerHTML = PRODUCTS.filter(p => activeCat === 'Все' || p.cat === activeCat).map(p => {
    const s = DOCS[p.seller];
    return `
    <article class="product glass">
      <div class="p-media">
        <img src="${A + p.img}.jpg" alt="${p.title}" loading="lazy">
        <div class="p-head" data-action="profile" data-doc="${s.id}">
          <span class="ava">${avaHTML(s)}</span><b>${s.short.split(' ')[0]}</b>${badge}
        </div>
        ${p.old ? `<span class="p-sale">−${Math.round((1 - p.price / p.old) * 100)}%</span>` : ''}
      </div>
      <div class="p-body">
        <div class="p-price"><b>${rub(p.price)}</b>${p.old ? `<s>${rub(p.old)}</s>` : ''}</div>
        <p class="p-title">${p.title}</p>
        <div class="p-foot">
          <button class="like p-like" data-likes="${p.likes}">${icon('heart')}<span>${p.likes.toLocaleString('en-US')}</span></button>
          <span class="p-views">${icon('eye')} ${p.views}</span>
          <button class="add-cart" aria-label="В корзину">${icon('plus')}</button>
        </div>
      </div>
    </article>`;
  }).join('');
}
renderMarket();
document.querySelector('.bottom-nav [data-action=home]').classList.add('on');
