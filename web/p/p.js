/* Публичная страница врача или медцентра: healk.site/p/<ник>.
   Данные: GET /api/public/profile/<ник>. Любой текст с сервера вставляется только через esc(). */
'use strict';
const $ = (id) => document.getElementById(id);
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MEDIA = /^\/api\/public\/profile-media\/[0-9a-f-]{36}$/i;
const safeMedia = (u) => (typeof u === 'string' && MEDIA.test(u) ? u : null);
const rub = (n) => Number(n).toLocaleString('ru-RU').replace(/\u00a0|\u202f/g, ' ') + ' ₽';
const yrs = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'год' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'года' : 'лет');
// Тарифы сервера -> оформление приложения (названия и значки как в приложении пациента)
const PLAN_UI = { free: ['free', 'Бронза'], light: ['standard', 'Серебро'], standard: ['standard', 'Серебро'], pro: ['pro', 'Золото'], premium: ['premium', 'Платина'] };
const APP = '/';
let toastTimer;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200); }

const initials = (n) => String(n).replace(/[«»"]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const hueOf = (n) => { let h = 0; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
// Галочка: синяя — медийная личность (назначает суперадмин); по тарифу — серебро, золото, бриллиант; Бронза без галочки.
const TICKS = { light: ['silver', 'Серебро'], standard: ['silver', 'Серебро'], pro: ['gold', 'Золото'], premium: ['diamond', 'Платина'] };
function tickOf(d) { return d.celebrity ? ['blue', 'Медийная личность'] : (d.verified && TICKS[d.plan]) || null; }
function ava(name, url, org, plan) {
  const u = safeMedia(url), pl = plan ? ` data-plan="${esc(plan)}"` : '';
  if (u) return org ? `<span class="logo-ava"${pl}><img src="${u}" alt="${esc(name)}"></span>` : `<img${pl} src="${u}" alt="${esc(name)}">`;
  return `<span class="ini"${pl} data-h="${hueOf(name)}">${esc(initials(name))}</span>`;
}
const stars = (n, label) => { const k = Math.max(0, Math.min(5, Math.round(n))); return `<span class="stars"><span class="lbl">${esc(label)}</span>${icon('star').repeat(k)}${icon('star', 'off').repeat(5 - k)}</span>`; };
const row = (ico, title, sub, href) => `<${href ? 'a href="' + esc(href) + '"' : 'div'} class="row frost"><span class="row-ico">${icon(ico)}</span><span class="row-text"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${href ? icon('chev', 'row-chev') : ''}</${href ? 'a' : 'div'}>`;
const fmtDate = (d) => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

function setTab(name) {
  document.querySelectorAll('#pTabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === name));
  moveThumb();
}
function moveThumb(instant) {
  const nav = $('pTabs'); if (!nav) return;
  let th = nav.querySelector('.tab-thumb');
  if (!th) { th = document.createElement('i'); th.className = 'tab-thumb'; nav.prepend(th); }
  const a = nav.querySelector('.tab.active'); if (!a || !a.offsetWidth) return;
  if (instant) th.style.transition = 'none';
  th.style.width = a.offsetWidth + 'px';
  th.style.transform = `translateX(${a.offsetLeft}px)`;
  if (instant) { void th.offsetWidth; th.style.transition = ''; }
}
window.addEventListener('resize', () => moveThumb(true));

function render(d) {
  const org = d.kind === 'clinic';
  const [plan, planName] = PLAN_UI[d.plan] || PLAN_UI.free;
  document.title = `${d.name} — HealKap`;
  const sub = org ? [d.specialty, d.city && 'г.' + d.city].filter(Boolean).join(', ')
    : [d.specialty, d.experienceYears != null && `стаж ${d.experienceYears} ${yrs(d.experienceYears)}`].filter(Boolean).join(', ');
  const tabs = [];
  if (d.gallery.length) tabs.push(['gallery', 'Галерея']);
  if (org) tabs.push(['staff', 'Врачи']);
  tabs.push(['about', org ? 'О нас' : 'О враче']);
  if (d.services.length || org) tabs.push(['services', 'Услуги']);
  tabs.push(['reviews', 'Отзывы']);

  const about = [];
  if (d.phone) about.push(row('phone', 'Номер телефона', d.phone, 'tel:' + d.phone.replace(/[^\d+]/g, '')));
  if (d.hours) about.push(row('clock', 'График работы', d.hours));
  if (d.address || d.city) about.push(row('pinf', 'Адрес', [d.city, d.address].filter(Boolean).join(', ')));
  if (d.languages.length) about.push(row('card', 'Языки', d.languages.join(', ')));
  if ((d.clinics || []).length) about.push('<h3 class="desc-title">Место работы</h3>' + d.clinics.map((c) => row('pinf', c.name, [c.city, c.address].filter(Boolean).join(', ') || 'Медцентр', '/p/' + encodeURIComponent(c.nick))).join(''));
  if (d.bio) about.push(`<h3 class="desc-title">Описание</h3><p class="desc">${esc(d.bio).replace(/\n/g, '<br>')}</p>`);
  if (d.education.length) about.push(`<h3 class="desc-title">Образование и сертификаты</h3>` + d.education.map((e) => row('docs', e.title, [e.place, e.year].filter(Boolean).join(', ') || ' ')).join(''));
  const staff = org ? `<div class="org-docs frost"><b>Наши врачи</b><small>Врачей: <em>${d.staff.length}</em></small></div>` + (d.staff.length ? d.staff.map((s) => {
    const [sp] = PLAN_UI[s.plan] || PLAN_UI.free, tk = tickOf(s), sub2 = [s.specialty, s.experience_years != null && `стаж ${s.experience_years} ${yrs(s.experience_years)}`, s.city].filter(Boolean).join(', ');
    return `<article class="review cdoc glass"><a class="review-head" href="/p/${encodeURIComponent(s.nick)}">
        <span class="ava">${ava(s.name, s.avatar, false, sp)}</span>
        <span class="who"><b>${esc(s.name)}${tk ? ` <svg class="tick" role="img" aria-label="${tk[1]}"><use href="#b-${tk[0]}"/></svg>` : ''}</b><small>${esc(sub2)}</small><small class="rate">${s.rating ?? '—'} ${icon('star')}</small></span>
      </a><a class="svc-book glass" href="/p/${encodeURIComponent(s.nick)}">Записаться</a></article>`;
  }).join('') : '<div class="empty glass"><b>Врачи пока не добавлены</b></div>') : '';

  const services = d.services.map((c) => `
    <section class="svc frost"><h3>${esc(c.title)}</h3>
      ${c.items.map((i) => `<div class="svc-item"><span><b>${esc(i.name)}</b>${i.note ? `<small>${esc(i.note)}</small>` : ''}</span>${i.price != null ? `<em>${i.price === 0 ? "Бесплатно" : rub(i.price)}</em>` : ''}</div>`).join('')}
      <a class="svc-book glass" href="${APP}">Записаться</a>
    </section>`).join('') || '<div class="empty glass"><b>Услуги пока не добавлены</b></div>';

  const reviews = d.reviews.length ? d.reviews.map((r) => `
    <article class="review glass">
      <div class="review-head"><span class="ava"><span class="ini" data-h="200">${icon('star')}</span></span><span class="who"><b>Пациент HealKap</b><small>${esc(fmtDate(r.created_at))}</small></span></div>
      <p>${esc(r.body)}</p>
      <div class="review-foot"><span></span>${stars(r.rating, 'Оценка:')}</div>
    </article>`).join('') : '<div class="empty glass"><b>Отзывов пока нет</b><small>Первым оставьте отзыв в приложении</small></div>';

  $('pRoot').innerHTML = `
    <div class="p-left">
    <div class="profile-head">
      <div class="avatar-xl" id="pAvatar">${ava(d.name, d.avatar, org, plan)}</div>
      <h2 class="profile-name"><span>${esc(d.name)}</span>${tickOf(d) ? ` <svg class="tick" role="img" aria-label="${tickOf(d)[1]}"><use href="#b-${tickOf(d)[0]}"/></svg>` : ''}</h2>
      <p class="profile-nick">@${esc(d.nick)}</p>
      <p class="profile-sub">${esc(sub)}, рейтинг <em class="rate${d.rating == null ? ' none' : ''}">${d.rating ?? '—'} ${icon('star')}</em></p>
    </div>
    <div class="actions">
      <a class="pill glass primary" data-action="book" href="${APP}">Запись на приём</a>
      ${d.phone ? `<a class="round glass" data-action="call-profile" href="tel:${esc(d.phone.replace(/[^\d+]/g, ''))}" aria-label="Позвонить">${icon('phone')}</a>` : ''}
      <a class="round glass" data-action="chat-profile" href="${APP}" aria-label="Написать в приложении">${icon('chat')}</a>
    </div>
    <div class="verified frost${d.verified ? '' : ' pending'}">${icon('shield')}<span>${d.verified ? (org ? 'Лицензия проверена!' : 'Документы проверены!') : (org ? 'Лицензия ещё не проверена' : 'Документы ещё не проверены')}</span></div>
    </div>
    <div class="p-right">
    <nav class="tabs glass" id="pTabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" data-tab="${k}" role="tab" type="button">${l}</button>`).join('')}</nav>
    <div class="tab-panel" data-panel="gallery"><div class="gallery">${d.gallery.map(safeMedia).filter(Boolean).map((u) => `<div class="g-item"><img src="${u}" alt="" loading="lazy"></div>`).join('')}</div></div>
    ${org ? `<div class="tab-panel" data-panel="staff">${staff}</div>` : ''}
    <div class="tab-panel" data-panel="about">${about.join('')}</div>
    <div class="tab-panel" data-panel="services">${services}</div>
    <div class="tab-panel" data-panel="reviews">
      <div class="rating frost"><span class="rating-ico">${icon('star')}</span><span class="row-text"><b>${d.reviewsCount} отзывов</b><small>Средний рейтинг: <em>${d.rating ?? '—'} ${icon('star')}</em></small></span></div>
      ${reviews}
    </div>
    </div>`;
  document.querySelectorAll('.ini[data-h]').forEach((el) => el.style.setProperty('--h', el.dataset.h));
  $('pTabs').addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) setTab(t.dataset.tab); });
  setTab(tabs[0][0]);
  requestAnimationFrame(() => moveThumb(true));
}

function state(title, text) { $('pRoot').innerHTML = `<div class="p-state"><b>${esc(title)}</b><small>${esc(text)}</small></div>`; }

$('pShare').addEventListener('click', () => {
  const data = { title: document.title, url: location.href };
  if (navigator.share) navigator.share(data).catch(() => {});
  else if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(() => toast('Ссылка скопирована'), () => toast('Не удалось скопировать ссылку'));
});

// Фон платформы: его меняет суперадмин в панели («Настройки»). Страница берёт ночной вариант, потому что оформление тёмное.
// Если сервер не ответил, остаётся фон из стилей приложения.
const BG_URL = /^\/api\/public\/background\/[0-9a-f-]{36}$/;
async function applyPlatformBg() {
  try {
    const r = await fetch('/api/public/config', { credentials: 'omit' });
    if (!r.ok) return;
    const t = (await r.json()).theme?.night;
    const bg = document.querySelector('.bg'), root = document.documentElement;
    if (!t || !bg || typeof t.value !== 'string' || (t.type === 'color' && t.value === '#0b1220')) return; // #0b1220 — значение по умолчанию, фон ещё не менялся
    if (t.type === 'image' && BG_URL.test(t.value)) { const v = `linear-gradient(rgba(13,7,6,.58),rgba(13,7,6,.58)), url(${t.value}) center top/cover no-repeat`; bg.style.setProperty('background', v); root.style.setProperty('background', v); root.style.setProperty('background-attachment', 'fixed'); tintBars(t.value); }
    else if (t.type === 'color' || t.type === 'gradient') { bg.style.setProperty('background', t.value); root.style.setProperty('background', t.value); }
  } catch { /* остаётся фон по умолчанию */ }
}
// Safari красит верхнюю и нижнюю панели в цвет края страницы: берём средний цвет краёв картинки фона.
function tintBars(src) {
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = 32; c.height = 64;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0, 32, 64);
      const avg = (y0, y1) => { const d = x.getImageData(0, y0, 32, y1 - y0).data; let r = 0, g = 0, b = 0, n = d.length / 4; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } return `rgb(${r / n | 0},${g / n | 0},${b / n | 0})`; };
      const top = avg(0, 4), bottom = avg(60, 64);
      let m = document.querySelector('meta[name=theme-color]');
      if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
      m.content = top;
      document.documentElement.style.setProperty('background-color', bottom);
      document.body.style.setProperty('background-color', bottom);
    } catch { /* остаётся цвет по умолчанию */ }
  };
  img.src = src;
}
tintBars('/p/app/assets/bg2.jpg');
applyPlatformBg();

(async () => {
  const nick = decodeURIComponent((location.pathname.match(/^\/p\/([^/]+)\/?$/) || [])[1] || '');
  if (!/^[A-Za-z0-9_.]{3,30}$/.test(nick)) return state('Страница не найдена', 'Проверьте ссылку.');
  try {
    const r = await fetch('/api/public/profile/' + encodeURIComponent(nick), { headers: { accept: 'application/json' } });
    if (r.status === 404) return state('Страница не найдена', 'Возможно, она ещё не опубликована.');
    if (!r.ok) return state('Не удалось загрузить', 'Попробуйте позже.');
    render(await r.json());
  } catch { state('Нет связи', 'Проверьте подключение к интернету.'); }
})();
