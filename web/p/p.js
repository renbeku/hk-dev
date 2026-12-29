/* Публичная страница врача или медцентра: healk.site/<ник> (и прежний адрес /p/<ник>).
   Данные: GET /api/public/profile/<ник>. Любой текст с сервера вставляется только через esc(). */
'use strict';
const $ = (id) => document.getElementById(id);
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MEDIA = /^\/api\/public\/(profile-media\/[0-9a-f-]{36}|user-avatar\/[0-9a-f-]{36}\?v=\d+)$/i;   // фото страницы или фото из приложения
const safeMedia = (u) => (typeof u === 'string' && MEDIA.test(u) ? u : null);
const rub = (n, cur) => Number(n).toLocaleString('ru-RU').replace(/\u00a0|\u202f/g, ' ') + ' ' + (cur || '₽');
const yrs = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'год' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'года' : 'лет');
// Тарифы сервера -> оформление приложения (названия и значки как в приложении пациента)
const PLAN_UI = { free: ['free', 'Free'], light: ['standard', 'Light'], pro: ['pro', 'Pro'] };
const APP = '/';
let toastTimer;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200); }

const initials = (n) => String(n).replace(/^Dr\s+/i, '').replace(/[«»"]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const hueOf = (n) => { let h = 0; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
// Галочка: синяя — медийная личность (назначает суперадмин); у проверенных по подписке: Free зелёная, Light серебряная, Pro золотая.
const TICKS = { free: ['green', 'Free'], light: ['silver', 'Light'], pro: ['gold', 'Pro'] };
function tickOf(d) { return d.celebrity ? ['blue', 'Медийная личность'] : (d.verified && TICKS[d.plan]) || null; }
function ava(name, url, org, plan) {
  const u = safeMedia(url), pl = plan ? ` data-plan="${esc(plan)}"` : '';
  const ini = `<span class="ini"${pl} data-h="${hueOf(name)}">${esc(initials(name))}</span>`;
  if (u) return (org ? `<span class="logo-ava"${pl} data-ph="wait"><img src="${u}" alt="${esc(name)}"></span>` : `<img${pl} src="${u}" alt="${esc(name)}" data-ph="wait">`) + ini;
  return ini;
}
// Под фото всегда буквы: видны, пока фото грузится, и остаются, если оно не пришло. Загрузилось: буквы убираются, сквозь прозрачное фото не видны.
document.addEventListener('load', (e) => { const b = e.target.closest && e.target.closest('[data-ph]'); if (b) { if (b.nextElementSibling) b.nextElementSibling.remove(); b.removeAttribute('data-ph'); } }, true);
document.addEventListener('error', (e) => { const b = e.target.closest && e.target.closest('[data-ph]'); if (b) b.remove(); }, true);
const stars = (n, label) => { const k = Math.max(0, Math.min(5, Math.round(n))); return `<span class="stars"><span class="lbl">${esc(label)}</span>${icon('star').repeat(k)}${icon('star', 'off').repeat(5 - k)}</span>`; };
const row = (ico, title, sub, href) => `<${href ? 'a href="' + esc(href) + '"' : 'div'} class="row frost"><span class="row-ico">${icon(ico)}</span><span class="row-text"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${href ? icon('chev', 'row-chev') : ''}</${href ? 'a' : 'div'}>`;
// Разделы профиля (как в приложении): заголовок + один блок; строки внутри блока — общей группой с разделителями.
const grow = (ico, title, sub, href) => row(ico, title, sub, href).replace('class="row frost"', 'class="row"');
const sec = (title, body) => `<h3 class="desc-title p-sec">${esc(title)}</h3>${body}`;
const grp = (rows) => `<div class="p-grp frost">${rows.join('')}</div>`;
const revWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'отзыв' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'отзыва' : 'отзывов');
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

/** Неделя коротко: одинаковые дни подряд стоят вместе. */
function weekText(week) {
  const day = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'], out = [];
  for (const i of [1, 2, 3, 4, 5, 6, 0]) {
    const t = ((week || {})[i] || []).map(([a, z]) => `с ${a} до ${z}`).join(', ') || 'выходной', last = out.at(-1);
    if (last && last.t === t) last.d.push(day[i]); else out.push({ t, d: [day[i]] });
  }
  return out.map((x) => `${x.d.join(', ')} ${x.t}`).join('; ');
}

function render(d) {
  const org = d.kind === 'clinic', other = { pharmacy: 'Аптека', lab: 'Лаборатория' }[d.org];   // у аптеки и лаборатории нет врачей, у аптеки ещё и записи
  const [plan] = PLAN_UI[d.plan] || PLAN_UI.free;
  document.title = `${d.name} · HealKap`;
  const sub = org ? [other || d.specialty, d.city && 'г. ' + d.city].filter(Boolean).join(', ')
    : [d.specialty, d.experienceYears != null && `стаж ${d.experienceYears} ${yrs(d.experienceYears)}`].filter(Boolean).join(', ');
  const tabs = [];
  if (d.gallery.length) tabs.push(['gallery', 'Галерея']);
  if (org && !other) tabs.push(['staff', 'Врачи']);
  tabs.push(['about', org ? 'О нас' : 'О враче']);
  if (d.services.length || (org && !other)) tabs.push(['services', d.org === 'lab' ? 'Анализы' : 'Услуги']);
  tabs.push(['reviews', 'Отзывы']);

  // «О враче» / «О нас»: о себе → контакты → место работы → образование. Город не повторяется, если он уже есть в адресе.
  const addr = d.cityInAddress ? d.address : [d.city, d.address].filter(Boolean).join(', ');
  const about = [];
  if (d.bio) about.push(sec(org ? 'О нас' : 'О себе', `<p class="desc p-desc frost">${esc(d.bio).replace(/\n/g, '<br>')}</p>`));
  const contacts = [];
  const places = other ? d.branches || [] : [];
  if (d.phone && !places.length) contacts.push(grow('phone', 'Номер телефона', d.phone, 'tel:' + d.phone.replace(/[^\d+]/g, '')));
  if (d.hours && !places.length) contacts.push(grow('clock', 'График работы', d.hours));
  if (addr && !places.length) contacts.push(grow('pinf', 'Адрес', addr));
  if (d.languages.length) contacts.push(grow('globe', 'Языки', d.languages.join(', ')));
  for (const b of places) {
    contacts.push(grow('pinf', places.length > 1 ? b.name : 'Адрес', b.address || 'Не указан'));
    contacts.push(grow('clock', 'График работы', [b.allDay ? 'Круглосуточно' : [b.openTill ? 'Открыто до ' + b.openTill : 'Закрыто', weekText(b.week)].join('. '), b.duty && 'Дежурная аптека'].filter(Boolean).join('. ')));
    if (b.phone) contacts.push(grow('phone', 'Номер телефона', b.phone, 'tel:' + b.phone.replace(/[^\d+]/g, '')));
  }
  if (contacts.length) about.push(sec(places.length > 1 ? 'Филиалы' : 'Контакты', grp(contacts)));
  if ((d.clinics || []).length) about.push(sec('Место работы', grp(d.clinics.map((c) => grow('pinf', c.name, [c.city, c.address].filter(Boolean).join(', ') || 'Медцентр', '/' + encodeURIComponent(c.nick))))));
  if (d.education.length) about.push(sec('Образование и сертификаты', grp(d.education.map((e) => /^\/api\/public\/diplomas\/[0-9a-f-]{36}$/.test(e.photo || '') ? `<a class="row dipl-row" href="${esc(e.photo)}" target="_blank" rel="noopener"><span class="row-ico dipl-ph">${e.pdf ? icon('docs') : `<img src="${esc(e.photo)}" alt="" loading="lazy">`}</span><span class="row-text"><b>${esc(e.title)}</b><small>${esc([e.place, e.year].filter(Boolean).join(', ') || 'Фото документа проверено HealKap')}</small></span>${icon('chev', 'row-chev')}</a>` : grow('docs', e.title, [e.place, e.year].filter(Boolean).join(', ') || ' ')))));
  if (!about.length) about.push('<div class="empty glass"><b>Информация пока не добавлена</b></div>');
  const staff = org && !other ? sec(`Врачи медцентра · ${d.staff.length}`, '') + (d.staff.length ? d.staff.map((s) => {
    const [sp] = PLAN_UI[s.plan] || PLAN_UI.free, tk = tickOf(s), sub2 = [s.specialty, s.experience_years != null && `стаж ${s.experience_years} ${yrs(s.experience_years)}`, s.city].filter(Boolean).join(', ');
    return `<article class="review cdoc glass"><a class="review-head" href="/${encodeURIComponent(s.nick)}">
        <span class="ava">${ava(s.name, s.avatar, false, sp)}</span>
        <span class="who"><b>${esc(s.name)}${tk ? ` <svg class="tick" role="img" aria-label="${tk[1]}"><use href="#b-${tk[0]}"/></svg>` : ''}</b><small>${esc(sub2)}</small><small class="rate">${s.rating != null ? `${s.rating} ${icon('star')}` : 'Оценок пока нет'}</small></span>
      </a>${d.demo ? '' : `<a class="svc-book glass" href="/${encodeURIComponent(s.nick)}">Записаться</a>`}</article>`;
  }).join('') : '<div class="empty glass"><b>Врачи пока не добавлены</b></div>') : '';

  const services = d.services.map((c) => `
    <section class="svc frost"><h3>${esc(c.title)}</h3>
      ${c.items.map((i) => `<div class="svc-item"><span><b>${esc(i.name)}</b>${i.note ? `<small>${esc(i.note)}</small>` : ''}${[i.prep && 'Подготовка: ' + esc(i.prep), i.ready != null && (i.ready ? `Результат через ${Number(i.ready)} дн.` : 'Результат в тот же день'), i.walkIn && 'Можно прийти без записи'].filter(Boolean).map((x) => `<small>${x}</small>`).join('')}</span>${i.price != null ? `<em>${i.old ? `<s>${rub(i.old, esc(i.cur))}</s> ` : ''}${i.price === 0 ? "Бесплатно" : (i.from ? 'Цена от ' : '') + rub(i.price, esc(i.cur))}</em>` : ''}</div>`).join('')}
      ${d.demo || (other && d.org !== 'lab') ? '' : `<a class="svc-book glass" href="${APP}">Записаться</a>`}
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
      <p class="profile-sub">${esc(sub)}, ${d.rating != null ? `рейтинг <em class="rate">${d.rating} ${icon('star')}</em>` : '<em class="rate none">рейтинга пока нет</em>'}</p>
    </div>
    ${d.demo ? '' : `<div class="actions">
      ${other && !(d.org === 'lab' && d.services.length) ? '' : `<a class="pill glass primary" data-action="book" href="${APP}">${other ? 'Запись на анализы' : 'Запись на приём'}</a>`}
      ${d.phone ? `<a class="round glass" data-action="call-profile" href="tel:${esc(d.phone.replace(/[^\d+]/g, ''))}" aria-label="Позвонить">${icon('phone')}</a>` : ''}
      <a class="round glass" data-action="chat-profile" href="${APP}" aria-label="Написать в приложении">${icon('chat')}</a>
    </div>`}
    <div class="verified frost${d.verified ? '' : ' pending'}">${icon('shield')}<span>${d.demo ? 'Демо аккаунт. Запись, переписка и звонки отключены' : d.verified ? (org ? 'Лицензия проверена!' : 'Документы проверены!') : (org ? 'Лицензия ещё не проверена' : 'Документы ещё не проверены')}</span></div>
    </div>
    <div class="p-right">
    <nav class="tabs glass" id="pTabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" data-tab="${k}" role="tab" type="button">${l}</button>`).join('')}</nav>
    <div class="tab-panel" data-panel="gallery"><div class="gallery">${d.gallery.map(safeMedia).filter(Boolean).map((u) => `<div class="g-item"><img src="${u}" alt="" loading="lazy"></div>`).join('')}</div></div>
    ${org && !other ? `<div class="tab-panel" data-panel="staff">${staff}</div>` : ''}
    <div class="tab-panel" data-panel="about">${about.join('')}</div>
    <div class="tab-panel" data-panel="services">${services}</div>
    <div class="tab-panel" data-panel="reviews">
      <div class="rating frost"><span class="rating-ico">${icon('star')}</span><span class="row-text"><b>${d.reviewsCount} ${revWord(d.reviewsCount)}</b><small>Средний рейтинг: ${d.rating != null ? `<em>${d.rating} ${icon('star')}</em>` : 'пока нет'}</small></span></div>
      ${reviews}
    </div>
    </div>`;
  document.querySelectorAll('.ini[data-h]').forEach((el) => el.style.setProperty('--h', el.dataset.h));
  $('pTabs').addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) setTab(t.dataset.tab); });
  setTab(tabs[0][0]);
  requestAnimationFrame(() => moveThumb(true));
}

function state(title, text) { $('pRoot').innerHTML = `<div class="p-state"><b>${esc(title)}</b><small>${esc(text)}</small></div>`; }


/* Фон платформы: его меняет GARANT в панели («Настройки» → «Фон и блоки»). Новый фон заменяет прежнюю картинку
   во всех слоях (переменная --platform-bg и класс platform-bg на <html>), а не ложится поверх неё.
   Последний фон запоминается на устройстве, чтобы при следующем запуске сразу показать его, без мелькания прежнего. */
(() => {
  const root = document.documentElement, KEY = 'hk_platform_bg';
  const BG_URL = /^\/api\/public\/background\/[0-9a-f-]{36}$/, COLOR = /^#[0-9a-f]{3,8}$/i;
  // Один фон для дневной и ночной темы; чтобы текст читался, поверх фото — подложка по яркости фото (hkScrim в blur.js).
  const key = () => KEY;
  const paint = (v) => {
    if (v) { root.style.setProperty('--platform-bg', v); root.classList.add('platform-bg'); }
    else { root.style.removeProperty('--platform-bg'); root.classList.remove('platform-bg'); }
    root.classList.toggle('platform-photo', !!v && v.indexOf('url(') === 0); // фото — блоки полупрозрачные поверх него
  };
  const remember = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (_) {} };
  const cached = () => { try { return localStorage.getItem(key()); } catch (_) { return null; } };
  paint(cached());
  let theme = null;
  // Картинку сначала загружаем: если она не открылась (удалена, нет сети), остаётся стандартный фон, а не прозрачный экран.
  const show = () => {
    if (!theme) { paint(cached()); return; }
    const want = key(), t = theme.night;
    if (t && t.type === 'image' && BG_URL.test(t.value)) {
      const v = `url("${t.value}") center top/cover no-repeat`, im = new Image();
      im.onload = () => { remember(want, v); paint(v); if (window.hkScrim) window.hkScrim(t.value, im); }; im.onerror = () => { remember(want, null); if (key() === want) paint(null); }; im.src = t.value;
    } else {
      const v = t && t.type === 'color' && COLOR.test(t.value) && t.value.toLowerCase() !== '#0b1220' ? t.value : null; // #0b1220 — без фото
      remember(want, v); paint(v);
    }
  };
  fetch('/api/public/config', { credentials: 'omit' }).then((r) => (r.ok ? r.json() : null)).then((c) => {
    if (!c) return; // сервер не ответил: остаётся то, что было
    if (window.hkBlur) window.hkBlur(c.blur); // размытие всей платформы (ползунок в панели)
    if (window.hkDim) window.hkDim(c.dim); // затемнение блоков всей платформы (ползунок в панели)
    if (window.hkScrimPct) window.hkScrimPct(c.scrim); // затемнение фона: число — вручную, null — авто по яркости фото
    theme = c.theme || {}; show();
  }).catch(() => {});
})();

(async () => {
  const nick = decodeURIComponent((location.pathname.match(/^\/(?:p\/)?([^/]+)\/?$/) || [])[1] || '');
  if (!/^[A-Za-z0-9_.]{3,30}$/.test(nick)) return state('Страница не найдена', 'Проверьте ссылку.');
  try {
    const r = await fetch('/api/public/profile/' + encodeURIComponent(nick), { headers: { accept: 'application/json' } });
    if (r.status === 404) return state('Страница не найдена', 'Возможно, она ещё не опубликована.');
    if (!r.ok) return state('Не удалось загрузить', 'Попробуйте позже.');
    render(await r.json());
  } catch { state('Нет связи', 'Проверьте подключение к интернету.'); }
})();
