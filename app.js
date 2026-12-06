const A = 'assets/';
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

const doctors = [
  { name: 'Алексей Барханов', sub: 'Стоматолог, 32 года', exp: 'стаж 9 лет', rating: '5.5', img: 'avatar_man.jpg' },
  { name: 'Анна Иванова', sub: 'Стоматолог, 32 года', exp: 'стаж 9 лет', rating: '6.2', img: 'avatar_woman.jpg' },
  { name: 'Алексей Барханов', sub: 'Стоматолог, 32 года', exp: 'стаж 9 лет', rating: '5.5', img: 'avatar_man.jpg' },
];

document.getElementById('stories').innerHTML = doctors.map(d => `
  <button class="story glass" data-action="profile">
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

/* navigation */
const feed = document.getElementById('screen-feed');
const profile = document.getElementById('screen-profile');
function show(name) {
  const toProfile = name === 'profile';
  profile.classList.toggle('active', toProfile);
  feed.classList.toggle('active', !toProfile);
  feed.classList.toggle('behind', toProfile);
  if (toProfile) document.getElementById('profileScroll').scrollTop = 0;
}

document.addEventListener('click', e => {
  const act = e.target.closest('[data-action]');
  if (act && !e.target.closest('.more')) {
    const a = act.dataset.action;
    if (a === 'profile') show('profile');
    if (a === 'back' || a === 'home') show('feed');
  }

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
