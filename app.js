const A = 'assets/';
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

const doctors = [
  { name: 'Алексей Барханов', sub: 'Стоматолог, 32 года', exp: 'стаж 9 лет', rating: '5.5', img: 'avatar_man.jpg' },
  { name: 'Анна Иванова', sub: 'Стоматолог, 32 года', exp: 'стаж 9 лет', rating: '6.2', img: 'avatar_woman.jpg' },
  { name: 'Алексей Барханов', sub: 'Стоматолог, 32 года', exp: 'стаж 9 лет', rating: '5.5', img: 'avatar_man.jpg' },
];

document.getElementById('stories').innerHTML = doctors.map((d, i) => `
  <button class="story glass" data-action="profile" data-doc="${i === 1 ? 1 : 0}">
    <img src="${A + d.img}" alt="${d.name}">
    <span><b>${d.name}</b><small>${d.sub}<br>${d.exp}<br>рейтинг ${d.rating} <span class="star">★</span></small></span>
  </button>`).join('');

function post({ title, subtitle, blue, avatar, views, likes = 3612, comments = 571 }) {
  return `
  <article class="post glass">
    <div class="media">
      <div class="slides">
        <img src="${A}mountain.jpg" alt="Гора Арарат над Ереваном">
        <img src="${A}g7.jpg" alt="Городская улица на закате">
        <img src="${A}g11.jpg" alt="Небоскрёбы на закате">
        <img src="${A}g12.jpg" alt="Парк летом">
        <img src="${A}g10.jpg" alt="Улица с сакурой">
      </div>
      <div class="media-head" data-action="profile">
        <span class="ava${avatar ? "" : " brand"}">${avatar ? `<img src="${A + avatar}" alt="">` : "H"}</span>
        <span class="who"><b>${title} ${icon('verified', 'badge')}</b><small class="${blue ? 'blue' : ''}">${subtitle}</small></span>
        <button class="more" aria-label="Ещё">${icon('more')}</button>
      </div>
      <div class="dots"><i class="on"></i><i></i><i></i><i></i><i></i></div>
    </div>
    <div class="post-bar">
      <button class="like" data-likes="${likes}">${icon('heart')}<span>${likes.toLocaleString('en-US')}</span></button>
      <button>${icon('comment')}<span>${comments}</span></button>
      <button class="share" aria-label="Поделиться">${icon('share')}</button>
    </div>
    <p class="caption"><b>Алексей Барханов</b> 😅 может еще совсем немного и всё получится <span class="more-link">... ещё</span></p>
    <div class="post-meta"><span>${icon('eye')} ${views}</span><span>3 дн. назад</span></div>
  </article>`;
}

document.getElementById('feed').innerHTML =
  post({ title: 'HealKap', subtitle: 'Официальный аккаунт', blue: true, views: '351K' }) +
  post({ title: 'Алексей Барханов', subtitle: 'Стоматолог, стаж 9 лет', avatar: 'avatar_man.jpg', views: '5M', likes: 12480, comments: 932 });

document.getElementById('profilePosts').innerHTML =
  post({ title: 'Алексей Барханов', subtitle: 'Стоматолог, стаж 9 лет', views: '5M' }) +
  post({ title: 'Алексей Барханов', subtitle: 'Стоматолог, стаж 9 лет', views: '1.2M', likes: 2104, comments: 318 });

const gallery = [
  { i: 'g1' }, { i: 'g2' }, { i: 'g3', v: '351K' },
  { i: 'g4', v: '158K' }, { i: 'g5' }, { i: 'g6' },
  { i: 'g7' }, { i: 'g8' }, { i: 'g9', v: '512M' },
  { i: 'g10' }, { i: 'g11' }, { i: 'g12' },
];
document.getElementById('gallery').innerHTML = gallery.map(g => `
  <div class="g-item">
    <img src="${A + g.i}.jpg" alt="" loading="lazy">
    ${g.v ? `<span class="play">${icon('play')}</span><span class="views">${icon('eye')} ${g.v}</span>` : ''}
  </div>`).join('');

const reviewText = 'Всё здорово была на приёме врача 😅 всё сделал действительно профессионалжет всё совсем';
document.getElementById('reviews').innerHTML = Array.from({ length: 4 }, () => `
  <article class="review glass">
    <div class="review-head">
      <span class="ava"></span>
      <span><b>Анна Ивановна</b><small>Ереван, 32 года</small></span>
      <button class="more" aria-label="Ещё">${icon('more')}</button>
    </div>
    <p>${reviewText} <span class="more-link">... ещё</span></p>
    <div class="review-foot"><span>3 дн. назад</span><span class="stars">Оценка:&nbsp;${icon('star').repeat(4)}</span></div>
  </article>`).join('');

/* doctors directory */
const DOCS = [
  { id: 0, full: 'Барханов Алексей Викторович', short: 'Алексей Барханов', spec: 'Стоматолог', city: 'Ереван', exp: 9, rating: 5.5, reviews: 2512, img: 'avatar_man.jpg' },
  { id: 1, full: 'Иванова Анна Сергеевна', short: 'Анна Иванова', spec: 'Стоматолог', city: 'Ереван', exp: 9, rating: 6.2, reviews: 1840, img: 'avatar_woman.jpg' },
  { id: 2, full: 'Саркисян Давид Арменович', short: 'Давид Саркисян', spec: 'Кардиолог', city: 'Ереван', exp: 14, rating: 5.8, reviews: 976 },
  { id: 3, full: 'Петрова Мария Олеговна', short: 'Мария Петрова', spec: 'Терапевт', city: 'Москва', exp: 6, rating: 5.1, reviews: 431 },
  { id: 4, full: 'Ковалёв Игорь Андреевич', short: 'Игорь Ковалёв', spec: 'Хирург', city: 'Санкт-Петербург', exp: 18, rating: 6.0, reviews: 2105 },
  { id: 5, full: 'Акопян Лилит Ашотовна', short: 'Лилит Акопян', spec: 'Дерматолог', city: 'Ереван', exp: 7, rating: 5.6, reviews: 688 },
  { id: 6, full: 'Смирнов Павел Дмитриевич', short: 'Павел Смирнов', spec: 'Невролог', city: 'Москва', exp: 11, rating: 5.3, reviews: 512 },
  { id: 7, full: 'Григорян Нарине Вагановна', short: 'Нарине Григорян', spec: 'Педиатр', city: 'Ереван', exp: 12, rating: 5.9, reviews: 1327 },
  { id: 8, full: 'Орлова Екатерина Павловна', short: 'Екатерина Орлова', spec: 'Офтальмолог', city: 'Рига', exp: 8, rating: 5.4, reviews: 390 },
  { id: 9, full: 'Мартиросян Арам Гагикович', short: 'Арам Мартиросян', spec: 'Стоматолог', city: 'Ереван', exp: 5, rating: 5.0, reviews: 214 },
];
const initials = d => d.short.split(' ').map(w => w[0]).join('');
const hue = d => [24, 200, 280, 140, 340, 45, 260, 170, 10, 220][d.id % 10];
const avaHTML = d => d.img ? `<img src="${A + d.img}" alt="${d.short}">`
  : `<span class="ini" style="--h:${hue(d)}">${initials(d)}</span>`;
const yrs = n => n % 10 === 1 && n % 100 !== 11 ? 'год' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'года' : 'лет');

const specs = ['Все', ...new Set(DOCS.map(d => d.spec))];
let activeSpec = 'Все';
const chipsEl = document.getElementById('chips');
const input = document.getElementById('searchInput');
function renderChips() {
  chipsEl.innerHTML = specs.map(s => `<button class="chip glass${s === activeSpec ? ' on' : ''}" data-spec="${s}">${s}</button>`).join('');
}
function renderDoctors() {
  const q = input.value.trim().toLowerCase();
  const list = DOCS.filter(d => (activeSpec === 'Все' || d.spec === activeSpec) &&
    (!q || `${d.full} ${d.spec} ${d.city}`.toLowerCase().includes(q)));
  document.getElementById('searchCount').textContent = list.length ? `Найдено врачей: ${list.length}` : '';
  document.getElementById('searchClear').style.visibility = input.value ? 'visible' : 'hidden';
  document.getElementById('doctorList').innerHTML = list.length ? list.map(d => `
    <button class="doc glass" data-action="profile" data-doc="${d.id}">
      <span class="doc-ava">${avaHTML(d)}</span>
      <span class="doc-info">
        <b>${d.full} ${icon('verified', 'badge')}</b>
        <small>${d.spec}, стаж ${d.exp} ${yrs(d.exp)} · ${d.city}</small>
        <span class="doc-rate"><em>★ ${d.rating.toFixed(1)}</em> · ${d.reviews.toLocaleString('en-US')} отзывов</span>
      </span>
      ${icon('chev', 'row-chev')}
    </button>`).join('')
    : `<div class="empty glass"><b>Никого не нашли</b><small>Попробуйте изменить запрос или специальность</small></div>`;
}
renderChips(); renderDoctors();
input.addEventListener('input', renderDoctors);
document.getElementById('searchClear').addEventListener('click', e => { e.preventDefault(); input.value = ''; renderDoctors(); input.focus(); });

let curDoc = null;
function fillProfile(d) {
  curDoc = d;
  document.getElementById('pAvatar').innerHTML = avaHTML(d);
  document.getElementById('pName').textContent = d.full;
  document.getElementById('pSub').textContent = `${d.spec}, стаж ${d.exp} ${yrs(d.exp)}, рейтинг ${d.rating}`;
  document.querySelector('.rating .row-text').innerHTML = `<b>${d.reviews.toLocaleString('en-US')} отзывов</b><small>Средний рейтинг: <em>${d.rating} ★</em></small>`;
  document.querySelectorAll('#profilePosts .media-head b').forEach(b => b.innerHTML = `${d.short} ${icon('verified', 'badge')}`);
  document.querySelectorAll('#profilePosts .media-head .ava').forEach(a => { a.className = 'ava'; a.innerHTML = avaHTML(d); });
  document.querySelectorAll('#profilePosts .media-head small').forEach(s => s.textContent = `${d.spec}, стаж ${d.exp} ${yrs(d.exp)}`);
}

/* navigation */
const screens = { chats: document.getElementById('screen-chats'), chat: document.getElementById('screen-chat'), market: document.getElementById('screen-market'), feed: document.getElementById('screen-feed'), profile: document.getElementById('screen-profile'), search: document.getElementById('screen-search') };
let current = 'feed', prev = 'feed';
function show(name) {
  if (name === current) return;
  if (current !== 'profile' && current !== 'chat') prev = current;
  Object.entries(screens).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
    el.classList.toggle('behind', k !== name && (name === 'profile' || name === 'chat'));
  });
  current = name;
  document.getElementById('phone').classList.toggle('in-chat', name === 'chat');
  window.dispatchEvent(new CustomEvent('screen', { detail: name }));
  document.querySelectorAll('.bottom-nav [data-action]').forEach(b =>
    b.classList.toggle('on', b.dataset.action === name || (name === 'feed' && b.dataset.action === 'home')));
  if (name === 'profile') document.getElementById('profileScroll').scrollTop = 0;
  if (name === 'search') setTimeout(() => input.focus({ preventScroll: true }), 320);
}

document.addEventListener('click', e => {
  const act = e.target.closest('[data-action]');
  if (act && !e.target.closest('.more')) {
    const a = act.dataset.action;
    if (a === 'profile') {
      const d = DOCS[act.dataset.doc ?? 0] || DOCS[0];
      fillProfile(d); show('profile');
    }
    if (a === 'search') show('search');
    if (a === 'market') show('market');
    if (a === 'chats') show('chats');
    if (a === 'home') show('feed');
    if (a === 'back') show(prev);
  }

  const mchip = e.target.closest('.mchip');
  if (mchip) { activeCat = mchip.dataset.cat; renderMarket(); return; }
  const add = e.target.closest('.add-cart');
  if (add) {
    const on = add.classList.toggle('added');
    cart += on ? 1 : -1;
    document.getElementById('cartCount').textContent = cart;
    document.getElementById('cartCount').classList.toggle('show', cart > 0);
    add.innerHTML = on ? '✓' : icon('plus');
    return;
  }

  const chip = e.target.closest('.chip:not(.mchip)');
  if (chip) { activeSpec = chip.dataset.spec; renderChips(); renderDoctors(); }

  const tab = e.target.closest('.tab');
  if (tab) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === tab.dataset.tab));
  }

  const like = e.target.closest('.like');
  if (like) {
    const on = like.classList.toggle('liked');
    const n = +like.dataset.likes + (on ? 1 : 0);
    like.querySelector('span').textContent = n.toLocaleString('en-US');
  }

  const more = e.target.closest('.more-link');
  if (more) {
    const p = more.parentElement;
    p.style.whiteSpace = 'normal';
    more.remove();
  }
});

/* slider dots */
document.querySelectorAll('.media').forEach(m => {
  const s = m.querySelector('.slides'), dots = m.querySelectorAll('.dots i');
  s.addEventListener('scroll', () => {
    const idx = Math.round(s.scrollLeft / s.clientWidth);
    dots.forEach((d, i) => d.classList.toggle('on', i === idx));
  }, { passive: true });
});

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
const rub = n => n.toLocaleString('ru-RU') + ' ₽';
function renderMarket() {
  document.getElementById('marketChips').innerHTML = cats.map(c => `<button class="chip mchip glass${c === activeCat ? ' on' : ''}" data-cat="${c}">${c}</button>`).join('');
  document.getElementById('products').innerHTML = PRODUCTS.filter(p => activeCat === 'Все' || p.cat === activeCat).map(p => {
    const s = DOCS[p.seller];
    return `
    <article class="product glass">
      <div class="p-media">
        <img src="${A + p.img}.jpg" alt="${p.title}" loading="lazy">
        <div class="p-head" data-action="profile" data-doc="${s.id}">
          <span class="ava">${avaHTML(s)}</span><b>${s.short.split(' ')[0]}</b>${icon('verified', 'badge')}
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
