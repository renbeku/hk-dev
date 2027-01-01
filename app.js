const A = 'assets/';
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
const $id = id => document.getElementById(id);
let toastTimer;
// Переключатель «Виброотклик» в настройках (Taptic Engine на iPhone, вибрация на Android).
function hapticPaint() { const r = $id('hapticRow'); if (!r || !window.hkHaptic) return; const on = window.hkHaptic.enabled(); $id('hapticSw').classList.toggle('on', on); r.setAttribute('aria-checked', on); r.hidden = !window.hkHaptic.supported; }
document.addEventListener('DOMContentLoaded', hapticPaint);
function toast(t) { const el = $id('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200); }

/* Справочник врачей и медцентров. Список приходит с сервера, у демо аккаунтов в имени метка «· Демо». */
const DOCS = [];

/* подписки врачей и центров: чем выше тариф, тем выше и чаще показ в лентах */
const PLANS = {
  free: { name: 'Free', w: 0 },
  standard: { name: 'Light', w: 1 },
  pro: { name: 'Pro', w: 2 },
};
const planW = d => PLANS[d.plan].w;
const ORGS = DOCS.filter(d => d.org);
/* Вид учреждения: роль у всех одна, clinic. В аптеке и лаборатории нет врачей, записи на приём и отзывов о приёме (clinic/kinds.mjs). */
const ORG_NAME = { clinic: 'Медцентр', pharmacy: 'Аптека', lab: 'Лаборатория' };
const orgName = k => ORG_NAME[k] || ORG_NAME.clinic;
const isCenter = d => !!d && !!d.org && (d.okind || 'clinic') === 'clinic';
const clinicOf = d => ORGS.find(c => c.staff.includes(d.id));
/* Записаться можно к врачу, который подключён к медцентру, или в медцентр, где есть такие врачи. То же правило проверяет сервер. */
const isLab = d => !!d && !!d.org && d.okind === 'lab';
const canBook = d => !d.uid || (!d.demo && (isLab(d) ? !!d.hasSvc : d.org ? isCenter(d) && d.staff.length > 0 : !!clinicOf(d)));   // к демо аккаунту записаться нельзя, сервер тоже не даст
/* Своя страница врача или медцентра в справочнике (у пациента её нет). */
const myDoc = () => DOCS.find(d => d.uid && (d.me || (window.HK_UID && d.uid === window.HK_UID))) || null;
const phoneOf = d => d.phone || '';
// Строка рейтинга отдельно от специальности: звезда и оценка золотом, число отзывов — серым.
const rateLine = d => d.reviews ? `<em class="rate">${icon('star')} ${Number(d.rating).toFixed(1)}</em> <span class="rate-n">· ${d.reviews.toLocaleString('en-US')} ${revWord(d.reviews)}</span>` : '<span class="rate-none">Рейтинга пока нет</span>';
const rate = d => d.reviews ? `рейтинг <em class="rate">${d.rating} ${icon('star')}</em>` : 'рейтинга пока нет';
/* Фото в круге: под ним всегда буквы (или значок), поэтому круг не бывает пустым. Пока фото грузится, видны буквы;
   загрузилось: буквы убираются совсем и не просвечивают сквозь прозрачное фото; не пришло: убирается само фото.
   src уже безопасен для атрибута. Адреса, которые в этом запуске загрузились, показываем сразу, чтобы при перерисовке буквы не мелькали.
   Срок хранения фото вышел и оно едет заново: через четверть секунды возвращаются буквы. */
const PH_OK = new Set();
let phTimer = 0;
const phLate = () => { phTimer = 0; document.querySelectorAll('[data-ph="ok"]').forEach(im => { im.dataset.ph = 'wait'; }); };
const phAva = (src, attrs, fallback) => {
  const ok = PH_OK.has(src.replace(/&amp;/g, '&')); if (ok) { clearTimeout(phTimer); phTimer = setTimeout(phLate, 250); }
  return `<img${attrs} src="${src}" data-ph="${ok ? 'ok' : 'wait'}">${fallback}`;
};
document.addEventListener('load', e => {
  const im = e.target; if (!im.dataset || !im.dataset.ph) return;
  PH_OK.add(im.getAttribute('src')); if (im.nextElementSibling) im.nextElementSibling.remove(); im.removeAttribute('data-ph');
}, true);
document.addEventListener('error', e => {
  const im = e.target; if (!im.dataset || !im.dataset.ph) return;
  PH_OK.delete(im.getAttribute('src')); im.remove();
}, true);
const personAva = p => { const ini = `<span class="ini" style="--h:${p.h}">${p.n.split(' ').map(w => w[0]).join('')}</span>`; return p.img ? phAva(A + p.img, ` alt="${p.n}" loading="lazy"`, ini) : ini; };
const CLINIC = null;
/* данные пациента, общие для кабинета и мессенджера */
const MYDOCS = [];
const kindLabel = { xray: 'Рентген', photo: 'Фото', file: 'Файл' };
/* «Мои документы» хранятся на сервере: те, что человек загружал раньше, и фото со страницы аккаунта (кроме фото профиля;
   фото из переписок сюда не попадают). Один список для экрана «Мои документы» и для вложений в чате. */
const docDate = (s) => { const d = new Date(s), t = new Date(); if (isNaN(d)) return '';
  return d.toDateString() === t.toDateString() ? 'сегодня' : d.toLocaleDateString('ru-RU', d.getFullYear() === t.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }); };
/* Документы шифруются на телефоне ключом аккаунта (e2ee.js): на сервере только шифротекст, имя и тип там не видны.
   Открытые файлы расшифровываются в память (blob:) по мере надобности: сначала миниатюры фото, остальное — при открытии. */
const DOCURL = new Map();   // id -> blob: URL расшифрованного документа
const DOCBLOB = new Map();  // id -> сам расшифрованный файл: запрос к blob: запрещён правилами сайта (CSP connect-src)
const docOf = (d) => {
  if (d.enc) {
    const u = DOCURL.get(d.id), m = d.meta, mime = m ? m.mime || '' : '';
    return { id: d.id, kind: d.kind, name: m ? m.name : 'Зашифрованный документ', size: m ? m.size : d.size, date: docDate(d.createdAt), url: u || null,
      src: u && mime.startsWith('image/') ? u : null, own: true, enc: d.enc, mime, lazy: !u, locked: !m };
  }
  return { id: d.id, kind: d.kind, name: d.name, size: d.size, date: docDate(d.createdAt), url: d.url, src: String(d.mime || '').startsWith('image/') ? d.url : null, own: d.own };
};
const docSync = () => { if (window.cabSync) window.cabSync(); if (window.attDocsSync) window.attDocsSync(); };
const e2ee = async () => { try { return window.HKE2EE ? await window.HKE2EE.init() : 'unsupported'; } catch (_) { return 'error'; } };
/* Расшифровать документ и вернуть blob: URL (для просмотра и скачивания). */
window.myDocURL = async (d) => {
  if (!d.lazy && (d.url || !d.enc)) return d.url;
  if (d.locked) throw Object.assign(new Error('locked'), { code: 'e2ee_restore' });
  let u = DOCURL.get(d.id);
  if (!u) {
    const r = await fetch('/api/app/me/documents/' + d.id, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
    if (!r.ok) throw new Error('http_' + r.status);
    const b = await window.HKE2EE.openDoc(d.enc, await r.arrayBuffer());
    u = URL.createObjectURL(b);
    DOCBLOB.set(d.id, b); DOCURL.set(d.id, u);
  }
  d.url = u; if (String(d.mime).startsWith('image/')) d.src = u; d.lazy = false;
  return u;
};
/* Файл документа для отправки в переписку. */
window.myDocBlob = async (d) => {
  if (d.enc) { await window.myDocURL(d); return DOCBLOB.get(d.id); }
  const r = await fetch(d.url, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
  if (!r.ok) throw new Error('http_' + r.status);
  return r.blob();
};
let thumbsRun = false, migRun = false;
const migDone = new Set();
/* Миниатюры: фото расшифровываются по одному в фоне. */
async function docThumbs() {
  if (thumbsRun) return; thumbsRun = true;
  try {
    for (let i = 0; i < 60; i++) {
      const d = MYDOCS.find(x => x.lazy && !x.locked && String(x.mime).startsWith('image/'));
      if (!d) break;
      try { await window.myDocURL(d); } catch (_) { d.lazy = false; }
      docSync();
    }
  } finally { thumbsRun = false; }
}
/* Старые открытые документы: зашифровать на телефоне и заменить на сервере. */
async function docMigrate(plain) {
  if (migRun || !plain.length) return; migRun = true; let n = 0;
  try {
    for (const x of plain) {
      if (migDone.has(x.id)) continue; migDone.add(x.id);
      try {
        const r = await fetch(x.url, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } }); if (!r.ok) continue;
        const sealed = await window.HKE2EE.sealDoc(new Blob([await r.arrayBuffer()], { type: x.mime || 'application/octet-stream' }), x.name);
        const p = await fetch('/api/app/me/documents/' + x.id + '?kind=' + x.kind, { method: 'PUT', credentials: 'same-origin',
          headers: { 'x-hk-csrf': '1', 'content-type': 'application/octet-stream', 'x-hk-doc-enc': sealed.env }, body: sealed.blob });
        if (p.ok) n++;
      } catch (_) {}
    }
  } finally { migRun = false; }
  if (n) window.loadMyDocs();
}
window.loadMyDocs = async () => {
  try {
    const r = await fetch('/api/app/me/documents', { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
    if (!r.ok) return;
    const items = (await r.json()).items || [];
    const st = items.some(x => x.own) ? await e2ee() : 'off';
    if (st === 'ready') for (const x of items) if (x.enc) { try { x.meta = await window.HKE2EE.docMeta(x.enc); } catch (_) {} }
    MYDOCS.splice(0, MYDOCS.length, ...items.map(docOf));
    docSync();
    docThumbs();
    if (st === 'ready') docMigrate(items.filter(x => x.own && !x.enc));
  } catch (_) {}
};
/* Проверка файла на телефоне (сервер содержимое зашифрованного файла не видит): фото, видео, звук, PDF и документы Office. */
async function docType(f) {
  const b = new Uint8Array(await f.slice(0, 16).arrayBuffer()), s = (a, z) => String.fromCharCode(...b.slice(a, z)), ext = String(f.name || '').toLowerCase().split('.').pop();
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && s(1, 4) === 'PNG') return 'image/png';
  if (s(0, 4) === 'GIF8') return 'image/gif';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'image/webp';
  if (s(4, 8) === 'ftyp') { const br = s(8, 12); return /^(heic|heix|mif1|msf1)$/.test(br) ? 'image/heic' : /^M4[AB] /.test(br) ? 'audio/mp4' : br === 'qt  ' ? 'video/quicktime' : 'video/mp4'; }
  if (s(0, 5) === '%PDF-') return 'application/pdf';
  if (b[0] === 0x50 && b[1] === 0x4b && ['docx', 'xlsx', 'pptx', 'odt', 'ods'].includes(ext)) return 'application/octet-stream';
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0 && ['doc', 'xls', 'ppt'].includes(ext)) return 'application/octet-stream';
  return null;
}
/* Загрузить файлы в «Мои документы»; возвращает, сколько сохранено. Шифруется на телефоне; без ключа на этом
   устройстве (нужно восстановление) документы не загружаются — иначе они ушли бы на сервер открытыми. */
window.uploadMyDocs = async (files) => {
  let ok = 0;
  const st = await e2ee();
  if (st === 'restore' || st === 'loading' || st === 'error') { toast('Сначала восстановите ключ шифрования в настройках переписки'); return 0; }
  for (const f of files) {
    try {
      let r;
      if (st === 'ready') {
        const mime = await docType(f);
        if (!mime || f.size > 15 * 1024 * 1024) continue;
        const sealed = await window.HKE2EE.sealDoc(new Blob([f], { type: mime }), f.name);
        r = await fetch('/api/app/me/documents?kind=' + (mime.startsWith('image/') ? 'photo' : 'file'), { method: 'POST', credentials: 'same-origin',
          headers: { 'x-hk-csrf': '1', 'content-type': 'application/octet-stream', 'x-hk-doc-enc': sealed.env }, body: sealed.blob });
      } else {   // браузер без WebCrypto — как раньше, открыто
        r = await fetch('/api/app/me/documents?name=' + encodeURIComponent(f.name), { method: 'POST', credentials: 'same-origin', headers: { 'x-hk-csrf': '1', 'content-type': 'application/octet-stream' }, body: f });
      }
      if (r.ok) ok++;
    } catch (_) {}
  }
  await window.loadMyDocs();
  return ok;
};
window.addEventListener('screen', (e) => { if (e.detail === 'mydocs' || e.detail === 'settings') window.loadMyDocs(); });
const FAV = new Set();
const CAB = ['appointments', 'mydocs', 'diplomas', 'orders', 'favorites', 'personal', 'schedule', 'myproducts', 'myposts', 'sales', 'mypage', 'subscription', 'coins'];
function toggleFav(id) {
  // У врача и медцентра избранных врачей нет.
  if (window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic') { toast('Избранные врачи есть только у пациентов'); return false; }
  const on = !FAV.has(id);
  on ? FAV.add(id) : FAV.delete(id);
  toast(on ? 'Добавлено в избранное' : 'Удалено из избранного');
  window.cabSync && cabSync();
  return on;
}
const initials = d => String(d.short || '').replace(/^Dr /, '').replace(/^@/, '').replace(/[«»"]/g, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();   // «Dr Zarema Magomedova» → ZM
const hue = d => [24, 200, 280, 140, 340, 45, 260, 170, 10, 220][d.id % 10];
const ONLINE_IDS = new Set();
const avaHTML = d => {
  const pl = (d.plan ? ` data-plan="${d.plan}"` : '');
  const ini = `<span class="ini"${pl} style="--h:${hue(d)}">${initials(d)}</span>`;
  return d.logo ? `<span class="logo-ava"${pl}><img src="${A + d.logo}" alt="${d.full}"></span>`
    : d.photo ? phAva(d.photo, `${pl} alt="${d.short}" loading="lazy"`, ini)
    : d.img ? phAva(A + d.img, `${pl} alt="${d.short}"`, ini) : ini;
};
const yrs = n => n % 10 === 1 && n % 100 !== 11 ? 'год' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'года' : 'лет');
const specsOf = d => (d.specs && d.specs.length ? d.specs : [d.spec]);
const hasSpec = (d, s) => specsOf(d).includes(s);
const subOf = d => d.org ? `${d.spec}${d.city ? `, г. ${d.city}` : ''}` : `${specsOf(d).join(', ')}${d.exp ? `, стаж ${d.exp} ${yrs(d.exp)}` : ''}`;
// Галочка у имени: синяя у медийной личности при любой подписке; у остальных врачей и медцентров с сервера только после проверки документов, цвет по подписке.
const tickOf = d => !d || d.celebrity ? 'media' : d.uid && !d.verified && !(d.demo && d.plan === 'pro') ? '' : d.plan || 'media';   // у демо с Pro галочка только для вида, рядом всегда метка «Демо»
// Метка «Демо» стоит отдельно от имени: длинное имя обрезается многоточием, метка видна всегда.
const nameTag = (d, name = d.org ? d.full : d.short) => d.demo ? `<span class="nm-demo"><span>${name.replace(/ · Демо$/, '')}</span><i class="me-tag">Демо</i></span>` : name;
const badgeOf = d => tickOf(d) && icon('verified-' + tickOf(d), 'badge');
const stars = (n, label) => `<span class="stars"><span class="lbl">${label}</span>${icon('star').repeat(n)}${icon('star', 'off').repeat(5 - n)}</span>`;
/* text clipped to n chars with the blue «... ещё» that expands it */
const esc = t => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const clip = (t, n) => t.length <= n ? t : `<span data-full="${esc(t)}">${t.slice(0, n).trim()} <span class="more-link">... ещё</span></span>`;

/* Бегущие капсулы: фото, имя и под ним специальность; у медцентра город. Вид в docs/BUTTONS.md */
const ROW_MAX = 24;   // столько капсул держим в ряду вместе с демо: полный круг идёт около десяти минут, больше только нагружало бы телефон
let rowTurn = Math.floor(Math.random() * 1000), rowAt = 0;
function renderStories() {
  // Два ряда: сверху медцентры, под ними врачи. Внутри ряда порядок по тарифу, настоящие раньше демо. Пустой ряд скрыт (.stories:empty).
  rowAt = Date.now();
  const list = org => {
    const all = DOCS.filter(d => !!d.org === org && planW(d) > 0).sort((x, y) => planW(y) - planW(x) || x.id - y.id), real = all.filter(d => !d.demo), demo = all.filter(d => d.demo);
    const n = Math.min(demo.length, Math.max(0, ROW_MAX - real.length));   // демо занимают свободные места и сменяют друг друга
    return real.concat(Array.from({ length: n }, (_, i) => demo[(rowTurn * n + i) % demo.length]));
  };
  const row = org => list(org).map(d => `
  <button class="story glass" data-action="profile" data-doc="${d.id}">
    <span class="s-ava">${avaHTML(d.thumb ? { ...d, photo: d.thumb } : d)}</span>
    <span class="s-txt"><b>${nameTag(d)}</b><small>${isCenter(d) ? d.city || d.spec : d.spec}</small></span>
  </button>`).join('');
  $id('stories').innerHTML = $id('chips').innerHTML = row(true);
  $id('storiesDoc').innerHTML = $id('chipsDoc').innerHTML = row(false);
}
renderStories();
// Перешли на другой экран: через минуту после прошлой смены показываем следующих демо. На открытом экране состав не меняется.
addEventListener('screen', () => { if (Date.now() - rowAt > 60000 && DOCS.some(d => d.demo)) { rowTurn++; renderStories(); renderPromo(); } });



/* posts */
const SCENIC = [];
const IMG_ALT = {};
const AGO = ['сегодня'];
// Аватарка HealKap: сервер отдаёт загруженную владельцем или стандартную.
const HK_AVA = '/api/public/hk-avatar';
const kfmt = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n);
const POSTS = [];
const agoLabel = n => n === 0 ? 'сегодня' : n === 1 ? 'вчера' : `${n} дн. назад`;
function post(p) {
  const by = p.by == null ? null : DOCS[p.by];
  const author = by ? by.short : 'HealKap';
  return `
  <article class="post glass" data-post="${p.id}">
    <div class="media">
      <div class="slides">${p.imgs.map(f => `<img src="${A + f}.jpg" alt="${IMG_ALT[f] || 'Фото из поста'}" loading="lazy">`).join('')}</div>
      <div class="media-head" ${by ? `data-action="profile" data-doc="${by.id}"` : ''}>
        <span class="ava${by ? '' : ' brand'}">${by ? avaHTML(by) : `<img src="${HK_AVA}" alt="HealKap">`}</span>
        <span class="who"><b>${by ? nameTag(by) : 'HealKap'} ${badgeOf(by)}</b><small${by ? '' : ' class="blue"'}>${by ? subOf(by) : 'Официальный аккаунт'}</small></span>
        
      </div>
    </div>
    <div class="dots">${p.imgs.length > 1 ? p.imgs.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('') : ''}</div>
    <div class="post-bar">
      <button class="like${p.liked ? ' liked' : ''}" data-likes="${p.likes}" aria-label="Нравится">${icon('heart')}<span>${(p.likes + (p.liked ? 1 : 0)).toLocaleString('en-US')}</span></button>
      <button data-comments="${p.id}" aria-label="Комментарии">${icon('comment')}<span>${p.comments.length}</span></button>
      <button class="share" data-action="share" aria-label="Поделиться">${icon('share')}</button>
    </div>
    <p class="caption clamp"><b>${author}</b><span class="cap-text">${p.text}</span></p><button class="cap-more" type="button" hidden>ещё</button>
    <div class="post-meta"><span>${icon('eye')} ${kfmt(p.views)}</span><span>${agoLabel(p.days)}</span></div>
  </article>`;
}
/* Лента: публикации HealKap и аккаунтов приходят с сервера (messenger.js, loadHKFeed). */
$id('feed').innerHTML = '<div class="feed-more" id="feedEmpty"><i></i><i></i><i></i></div>';

const DESC = '';
const ORG_DESC = '';
const CUR = { RUB: '₽', USD: '$', EUR: '€', AMD: '֏' };   // код валюты маркетплейса → знак; у услуг медцентра знак приходит готовым
const rub = (n, cur) => (n = Math.round(n * 100) / 100).toLocaleString('ru-RU', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2 }).replace(/\u00a0|\u202f/g, ' ') + ' ' + (CUR[cur] || cur || '₽');
/* суммы в разных валютах не складываются: «32 100 ₽ + 14,99 $» */
const rubAll = by => Object.keys(by).filter(c => by[c]).map(c => rub(by[c], c)).join(' + ') || rub(0, Object.keys(by)[0]);

const UNI = { 'Yerevan': 'Ереванский государственный медицинский университет им. М. Гераци', 'Moscow': 'Первый МГМУ им. И. М. Сеченова',
  'Saint Petersburg': 'ПСПбГМУ им. акад. И. П. Павлова', 'Riga': 'Рижский университет им. П. Страдыня' };
const FIELD = { 'Стоматолог': 'Стоматология общей практики', 'Ортодонт': 'Ортодонтия', 'Кардиолог': 'Кардиология', 'Терапевт': 'Терапия', 'Хирург': 'Хирургия', 'Дерматолог': 'Дерматовенерология',
  'Косметолог': 'Косметология', 'Невролог': 'Неврология', 'Педиатр': 'Педиатрия', 'Офтальмолог': 'Офтальмология', 'Гинеколог': 'Акушерство и гинекология', 'Эндокринолог': 'Эндокринология' };
const gradYear = d => 2026 - d.exp - 2;
const own = s => `<span data-no-i18n>${esc(s).replace(/\n/g, '<br>')}</span>`;   // текст самого врача или медцентра: словарь его не переводит
const bioText = d => d.demo ? esc(d.bio) : own(d.bio);   // описание демо аккаунта пишет HealKap, его словарь переводит
const orgDesc = d => d.bio ? bioText(d) : `${d.full}${d.city ? ', ' + d.city : ''}. Врачей в HealKap: ${d.staff.length}.${d.address ? ' Адрес: ' + d.address + '.' : ''}`;
function bioOf(d) {
  // Настоящий врач: только то, что он сам или HealKap указали в профиле — ничего не выдумываем.
  // Место работы показано отдельным блоком под «О себе», здесь его не повторяем.
  if (d.uid) return d.bio ? bioText(d) : `${d.full}, ${d.spec.toLowerCase()}${d.exp ? `, стаж ${d.exp} ${yrs(d.exp)}` : ''}. Врач пока не добавил описание.`;
  const f = d.g === 'f', c = clinicOf(d);
  return `${d.full}, ${d.spec.toLowerCase()} с опытом работы ${d.exp} ${yrs(d.exp)}. ${f ? 'Окончила' : 'Окончил'} ${UNI[d.city]} в ${gradYear(d)} году, затем ${f ? 'прошла' : 'прошёл'} клиническую ординатуру по специальности «${FIELD[d.spec]}». ` +
    `${c ? `Место работы: ${c.full}, ${c.city}.` : d.address ? `Ведёт приём в частном кабинете: ${d.address}.` : 'Ведёт консультации онлайн.'} ` +
    `Регулярно ${f ? 'проходит' : 'проходит'} курсы повышения квалификации и участвует в профильных конференциях. На приёме подробно объясняет диагноз и план лечения, придерживается принципов доказательной медицины.`;
}

/* search */
/* Поиск по имени: слова в любом порядке, с «Dr» и без него. Имена записаны латиницей, а искать их можно русскими и армянскими буквами. */
const LAT = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
  ա:'a',բ:'b',գ:'g',դ:'d',ե:'e',զ:'z',է:'e',ը:'y',թ:'t',ժ:'zh',ի:'i',լ:'l',խ:'kh',ծ:'ts',կ:'k',հ:'h',ձ:'dz',ղ:'gh',ճ:'ch',մ:'m',յ:'y',ն:'n',շ:'sh',ո:'o',չ:'ch',պ:'p',ջ:'j',ռ:'r',ս:'s',վ:'v',տ:'t',ր:'r',ց:'ts',ւ:'v',փ:'p',ք:'k',և:'ev',օ:'o',ֆ:'f' };
const fold = s => String(s || '').toLowerCase().replace(/&#39;|['’`ʼ]/g, '').replace(/&[a-z]+;/g, ' ').replace(/ու/g, 'u').replace(/[а-яёա-և]/g, c => LAT[c] ?? c)
  .normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}@_]+/gu, ' ').trim();
/** Все слова запроса есть в тексте. */
const matches = (q, text) => { const t = fold(text); return fold(q).split(' ').every(w => t.includes(w)); };
const TR = s => (window.HK_T ? window.HK_T(s) : s);
/** Всё, по чему находится врач или медцентр: имя, как бы его ни показали, специальность на языке интерфейса и по-русски, город на разных языках. */
const findable = d => d.find || (d.find = fold([d.okind === 'pharmacy' ? 'Аптека Pharmacy Դեղատուն ' + TR('Аптека') : d.okind === 'lab' ? 'Лаборатория Анализы Laboratory Lab Լաբորատորիա ' + TR('Лаборатория') : d.org ? 'Клиника Медцентр Медицинский центр Clinic Medical center Բժշկական կենտրոն ' + TR('Медцентр') : 'Dr Doctor Doktor Врач Բժիշկ ' + TR('Врач'), d.full, ...specsOf(d), ...specsOf(d).map(TR), d.city, d.cityWords || '', '@' + d.nick, d.address || ''].join(' ')));
/* Фильтры учреждений. «Аптеки» и «Лаборатории» видны, когда есть кого показать. */
const ORG_CHIP = { 'Клиники': 'clinic', 'Аптеки': 'pharmacy', 'Лаборатории': 'lab' };
const orgChips = () => Object.keys(ORG_CHIP).filter(c => c === 'Клиники' || DOCS.some(d => d.org && d.okind === ORG_CHIP[c]));
const specs = ['Все', 'Клиники', ...new Set(DOCS.filter(d => !d.org).flatMap(specsOf))];
const rebuildSpecs = () => { specs.length = 0; specs.push('Все', ...orgChips(), ...[...new Set(DOCS.filter(d => !d.org).flatMap(specsOf))].sort((a, b) => a.localeCompare(b, 'ru'))); if (!specs.includes(activeSpec)) activeSpec = 'Все'; };
let activeSpec = 'Все';
const chipsEl = $id('specChips');
const input = $id('searchInput');
function renderChips() {
  chipsEl.innerHTML = specs.map((s, i) => `<button class="chip glass${s === activeSpec ? ' on' : ''}" data-spec="${i}">${s}</button>`).join('');   // по номеру: названия уже экранированы
}
function renderDoctors() {
  const q = input.value.trim().toLowerCase();
  // Порядок — как отдал сервер: сам врач (медцентр) первым, дальше по тарифу, проверке, рейтингу и отзывам.
  const list = DOCS.filter(d =>
    (activeSpec === 'Все' || (ORG_CHIP[activeSpec] ? d.org && d.okind === ORG_CHIP[activeSpec] : !d.org && hasSpec(d, activeSpec))) &&
    (!q || matches(q, findable(d))));
  $id('searchCount').textContent = list.length ? `Найдено: ${list.length}` : '';
  $id('searchClear').style.visibility = input.value ? 'visible' : 'hidden';
  // Аккаунт, найденный по точному нику: по нажатию — переписка. У пациента (и врача без страницы) только ник и фото,
  // первое сообщение станет запросом. Врач или медцентр, который уже есть в списке выше, второй раз не показывается.
  const hit = nickHit && nickHit.nick === q.replace(/^@/, '') && !list.some(d => d.uid === nickHit.id) ? `
    <button class="doc glass nick-hit" data-nick-chat="${nickHit.id}">
      <span class="doc-ava">${(i => (nickHit.avatar ? phAva(esc(nickHit.avatar), ' alt=""', i) : i))(`<span class="ini" style="--h:200">${esc(nickHit.nick[0].toUpperCase())}</span>`)}</span>
      <span class="doc-info"><b>${nickHit.pro ? esc(nickHit.name) : '@' + esc(nickHit.nick)}</b>${nickHit.pro ? `<small class="nick">@${esc(nickHit.nick)}</small>` : ''}<small>${{ doctor: 'Врач', clinic: orgName(nickHit.org) }[nickHit.role] || 'Пациент'}</small><span class="doc-rate">Написать</span></span>
      ${icon('chev', 'row-chev')}
    </button>` : '';
  if (hit) $id('searchCount').textContent = '';
  $id('doctorList').innerHTML = hit + (list.length ? list.map(d => `
    <button class="doc glass" data-action="profile" data-doc="${d.id}">
      <span class="doc-ava${d.online ? ' has-dot' : ''}">${avaHTML(d)}${d.online ? '<i class="dot-online"></i>' : ''}</span>
      <span class="doc-info">
        <b>${d.demo ? nameTag(d) : `<span>${d.org ? d.full : d.short}</span>`} ${badgeOf(d)}${d.me ? '<i class="me-tag">Это вы</i>' : ''}</b>
        ${d.nick ? `<small class="nick">@${d.nick}</small>` : ''}
        <small>${subOf(d)}${d.org || !d.city ? '' : ' · ' + d.city}</small>
        <span class="doc-rate">${d.reviews ? `<em>★ ${d.rating.toFixed(1)}</em> · ${d.reviews.toLocaleString('en-US')} ${revWord(d.reviews)}` : 'Отзывов пока нет'}</span>
      </span>
      ${icon('chev', 'row-chev')}
    </button>`).join('')
    : hit || DOCS.length || q ? ''   // ничего не нашли — пусто, без плашки
    : `<div class="empty glass"><b>Пока здесь пусто</b><small>Врачи и медцентры появятся, как только подключатся к HealKap</small></div>`);
}
// Поиск пациента по нику: только точное совпадение, только для пациентов с входом через сервер.
let nickHit = null, nickQ = '', nickT = 0;
function nickLookup() {
  const q = input.value.trim().replace(/^@/, '').toLowerCase();
  let srv = false; try { srv = String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch (_) {}
  if (q === nickQ) return;
  nickQ = q; clearTimeout(nickT);
  if (nickHit) { nickHit = null; renderDoctors(); }
  if (!srv || !/^[a-z0-9][a-z0-9_.]{2,29}$/.test(q)) return;
  nickT = setTimeout(async () => {
    let r = null;
    try { const res = await fetch('/api/app/users/by-nick?nick=' + encodeURIComponent(q), { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } }); if (res.ok) r = await res.json(); } catch (_) {}
    if (nickQ !== q || !r) return;
    nickHit = r; renderDoctors();
  }, 350);
}
input.addEventListener('input', nickLookup);
$id('doctorList').addEventListener('click', e => {
  const b = e.target.closest('[data-nick-chat]'); if (!b || !nickHit) return;
  e.stopPropagation();
  if (!window.hkChatWithUser) return;
  if (nickHit.pro) hkChatWithUser(nickHit.id, nickHit.name, nickHit.avatar);
  else hkChatWithUser(nickHit.id, '', nickHit.avatar, nickHit.nick);
});
renderChips(); renderDoctors();
input.addEventListener('input', () => { renderDoctors(); $id('searchScroll').scrollTop = 0; });   // новый поиск виден с начала
const revWord = n => n % 10 === 1 && n % 100 !== 11 ? 'отзыв' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'отзыва' : 'отзывов';

/* Справочник с сервера: одобренные врачи и медцентры. Индекс в DOCS — id в интерфейсе, uid — id на сервере. */
const PLAN_MAP = { free: 'free', light: 'standard', pro: 'pro' };
let dirAt = 0, dirFlight = null;
async function loadDirectory(force) {
  if (!force && Date.now() - dirAt < 30000) return;
  const session = localStorage.getItem('hk_session');
  if (dirFlight && dirFlight.session === session) return;
  const flight = { session }; dirFlight = flight;
  let rows = [];
  try {
    let cursor = null; const seen = new Set(), byId = new Map();
    do {
      const r = await fetch('/api/app/directory?paged=true&limit=2000' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
      if (!r.ok || dirFlight !== flight || localStorage.getItem('hk_session') !== session) return;
      const page = await r.json();
      if (Array.isArray(page)) { rows = page; break; } // old server
      if (!Array.isArray(page?.items)) return;
      for (const x of page.items) if (x?.id) byId.set(x.id, x);
      cursor = page.next || null;
      if (cursor && (typeof cursor !== 'string' || seen.has(cursor))) return;
      if (cursor) seen.add(cursor);
      if (!cursor) rows = [...byId.values()];
    } while (cursor);
  } catch (_) { return; } finally { if (dirFlight === flight) dirFlight = null; }
  if (localStorage.getItem('hk_session') !== session) return;
  dirAt = Date.now();
  const first = !DOCS.length;
  const cur = curDoc && curDoc.uid, idx = new Map();
  DOCS.length = 0;
  // Имя, специальность, город и т. п. пишут сами врачи при регистрации: экранируем один раз здесь, в шаблонах — как есть.
  const H = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  rows = rows.map(x => ({ ...x, name: H(x.name), specialty: H(x.specialty), extra: (x.specialtiesExtra || []).map(H), city: H(x.city), address: H(x.address), phone: H(x.phone), hours: H(x.hours), nick: H(x.nick),
    education: (x.education || []).map(e => ({ title: H(e.title), place: H(e.place), year: e.year, photo: /^\/api\/app\/diplomas\/[0-9a-f-]{36}$/.test(e.photo || '') ? e.photo : '', pdf: !!e.pdf })) }));
  rows.forEach((x, i) => {
    const mark = x.demo ? ' · Демо' : '', w = String(x.name || '').replace(/ · Демо$/, '').trim().split(/\s+/), clinic = x.kind === 'clinic';   // короткое имя метку «Демо» не теряет
    DOCS.push({ id: i, uid: x.id, org: clinic, kind: x.kind, full: x.name || 'Без имени', short: clinic ? x.name : (w.length > 1 ? `Dr ${w[1]} ${w[0]}` : w[0] ? `Dr ${w[0]}` : 'Врач') + mark, demo: !!x.demo,   // врач везде — «Dr Имя Фамилия», полное ФИО только на его странице
      okind: clinic ? (ORG_NAME[x.org] ? x.org : 'clinic') : '', spec: clinic ? orgName(x.org) : (x.specialty || 'Врач'), specs: clinic ? [] : [x.specialty || 'Врач', ...(x.extra || [])], city: x.city, cityWords: x.cityWords || '', exp: x.experience || 0, nick: x.nick, page: x.page, plan: PLAN_MAP[x.plan] || 'free',
      rating: x.rating || 0, reviews: x.reviews || 0, address: x.address, phone: x.phone, hours: x.hours, bio: x.bio, education: x.education || [],
      verified: x.verified, celebrity: x.celebrity, photo: x.avatar, thumb: x.thumb || '', staffU: x.staff || [], staff: [], cabinet: !!x.cabinet, hasPosts: !!x.hasPosts, hasSvc: !!x.hasServices, hasGal: !!x.hasGallery, me: !!x.me, online: !!x.online });
    idx.set(x.id, i);
  });
  ONLINE_IDS.clear(); DOCS.forEach(d => { if (d.online) ONLINE_IDS.add(d.id); });
  DOCS.forEach(d => { if (d.org) d.staff = d.staffU.map(u => idx.get(u)).filter(v => v != null); });
  ORGS.length = 0; ORGS.push(...DOCS.filter(d => d.org));
  rebuildSpecs(); renderChips(); renderDoctors(); renderStories(); if (window.hkAuthorHeads) hkAuthorHeads();
  if (cur) { const d = DOCS.find(x => x.uid === cur); if (d) curDoc = d; }
  if (first) { renderMarket(); renderPromo(); }   // витрина нарисована до входа, когда фото продавцов ещё закрыты: рисуем заново с фото и отметками
  if (window.hkApptRemap) window.hkApptRemap();
}
window.loadDirectory = loadDirectory;
function sharePage(d) {
  const url = d && d.uid && d.nick ? `${location.origin}/${d.nick}` : location.origin + '/';
  const data = { title: d ? d.full : 'HealKap', url };
  if (navigator.share) navigator.share(data).catch(() => {});
  else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('Ссылка скопирована'), () => toast('Не удалось скопировать ссылку'));
}
// Обновляем при входе в приложение, при открытии поиска и ленты.
window.addEventListener('screen', e => { if (e.detail === 'search' || e.detail === 'feed') loadDirectory(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadDirectory(); });
try { if (String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@')) loadDirectory(true); } catch (_) {}
$id('searchClear').addEventListener('click', e => { e.preventDefault(); input.value = ''; renderDoctors(); input.focus(); });

/* profile: doctor or organisation */
const row = (ico, title, sub, cls = '', attrs = '') => `
  <button class="row frost" ${attrs}>
    <span class="row-ico">${icon(ico)}</span>
    <span class="row-text"><b>${title}</b><small class="${cls}">${sub}</small></span>
    ${icon('chev', 'row-chev')}
  </button>`;
// Разделы профиля (как на публичной странице): заголовок + один блок; строки внутри — общей группой с разделителями.
const psec = (title, body) => `<h3 class="desc-title p-sec">${title}</h3>${body}`;
const pgrp = (rows) => rows.length ? `<div class="p-grp frost">${rows.join('').replace(/class="row frost"/g, 'class="row"')}</div>` : '';
let curDoc = null, staffQ = '', staffSpec = '';
const pStack = [];
function renderStaff() {
  const list = ((curDoc && curDoc.org ? curDoc : CLINIC)?.staff || []).map(i => DOCS[i]).filter(Boolean).filter(d => (!staffSpec || hasSpec(d, staffSpec)) && (!staffQ || matches(staffQ, findable(d))));
  $id('staffCount').textContent = 'Врачей: ' + list.length;
  $id('staffList').innerHTML = list.length ? list.map((d, i) => `
    <article class="review cdoc glass">
      <div class="review-head" data-action="profile" data-doc="${d.id}">
        <span class="ava">${avaHTML(d)}</span>
        <span class="who"><b>${nameTag(d)} ${badgeOf(d)}</b><small>${icon('shield')} ${[d.spec, d.city, d.exp && `стаж ${d.exp} ${yrs(d.exp)}`].filter(Boolean).join(', ')}</small></span>
        <button class="more" aria-label="Ещё">${icon('more')}</button>
      </div>
      <div class="review-foot">
        <span class="cdoc-acts"><button class="like${FAV.has(d.id) ? ' liked' : ''}" data-fav="${d.id}" aria-label="В избранное">${icon('heart')}</button><button data-action="share" aria-label="Поделиться">${icon('share')}</button></span>
        <span class="cdoc-rate">${rateLine(d)}</span>
      </div>
    </article>`).join('')
    : `<div class="empty glass"><b>Никого не нашли</b><small>Измените запрос или специальность</small></div>`;
}
function setTab(name) {
  document.querySelectorAll('#pTabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === name));
  moveThumb();
}
function moveThumb(instant) {
  const nav = $id('pTabs'); if (!nav) return;
  let th = nav.querySelector('.tab-thumb');
  if (!th) { th = document.createElement('i'); th.className = 'tab-thumb'; nav.prepend(th); }
  const a = nav.querySelector('.tab.active'); if (!a || !a.offsetWidth) return;
  if (instant) th.style.transition = 'none';
  th.style.width = a.offsetWidth + 'px';
  th.style.transform = `translateX(${a.offsetLeft}px)`;
  if (instant) { void th.offsetWidth; th.style.transition = ''; }
}
window.addEventListener('resize', () => moveThumb(true));
function fillProfile(d) {
  // Своя страница (врач открыл себя): без звонка и сообщения самому себе, вверху — кнопка «Настройки».
  const own = !!(d.uid && (d.uid === window.HK_UID || (d.nick && window.PATIENT && d.nick === window.PATIENT.login)));
  $id('screen-profile').classList.toggle('own', own);
  $id('screen-profile').classList.toggle('nobook', !canBook(d));
  $id('screen-profile').classList.toggle('demo', !!d.demo);   // без кнопок записи, звонка и сообщения
  $id('screen-profile').querySelector('[data-action="book"]').textContent = isLab(d) ? 'Запись на анализы' : 'Запись на приём';
  $id('pFav').classList.toggle('liked', FAV.has(d.id));
  curDoc = d;
  $id('pAvatar').innerHTML = avaHTML(d) + (d.online ? '<i class="dot-online"></i>' : '');
  // Имя переносится по словам, а галочка «приклеена» к последнему слову — не уезжает к краю экрана.
  const pb = $id('pBadge'), nm = $id('pName'); nm.parentNode.appendChild(pb);
  const words = d.demo ? [d.full.replace(/ · Демо$/, '')] : String(d.full).trim().split(/\s+/), last = d.demo ? '<i class="me-tag">Демо</i>' : words.pop();   // уже экранировано при загрузке справочника
  nm.innerHTML = (words.length ? words.join(' ') + ' ' : '') + `<span class="nm-last">${last}</span>`;
  nm.querySelector('.nm-last').appendChild(pb);
  $id('pBadge').innerHTML = tickOf(d) && `<use href="#i-verified-${tickOf(d)}"/>`;
  $id('pNick').textContent = d.nick ? '@' + d.nick : '';   // без значка тарифа
  $id('pSub').innerHTML = `<span class="sub-spec">${subOf(d)}</span><span class="sub-rate">${rateLine(d)}</span>`;
  $id('pVerified').textContent = d.demo ? 'Демо аккаунт. Запись, переписка и звонки отключены' : d.uid && !d.verified ? 'Документы ещё не проверены HealKap' : d.org ? 'Лицензия проверена!' : 'Документы проверены!';
  $id('pVerified').classList.toggle('unverified', !!(d.uid && !d.verified));
  $id('pRating').innerHTML = d.reviews ? `<b>${d.reviews.toLocaleString('en-US')} ${revWord(d.reviews)}</b><small>Средний рейтинг: <em>${d.rating} ${icon('star')}</em></small>` : `<b>Отзывов пока нет</b><small>${isLab(d) ? 'Отзыв можно оставить после визита или заказа' : d.org && !isCenter(d) ? 'Отзыв можно оставить после заказа' : 'Отзыв можно оставить после приёма или заказа'}</small>`;

  // Сначала «О враче» / «О нас». Услуги, галерея и посты — только когда в них что-то есть: пустых вкладок не показываем.
  const tabs = [['about', d.org ? 'О нас' : 'О враче'], d.hasSvc && ['services', d.okind === 'lab' ? 'Анализы' : 'Услуги'], d.hasGal && ['gallery', 'Галерея'], d.hasPosts && ['posts', 'Посты'], ['reviews', 'Отзывы']].filter(Boolean);
  const nav = $id('pTabs');
  nav.querySelectorAll('.tab').forEach(t => t.remove());
  nav.insertAdjacentHTML('beforeend', tabs.map(([k, l]) => `<button class="tab" data-tab="${k}" role="tab">${l}</button>`).join(''));
  setTab('about');
  requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); moveThumb(true); });

  if (window.hkProfilePosts) hkProfilePosts(d);
  loadPage(d);

  // Отзывы: итоговый рейтинг берём по всем опубликованным, а список загружаем порциями.
  const rvBox = $id('reviews'), rvRequest = Symbol(); rvBox._reviewRequest = rvRequest;
  const RV_PHOTO = /^\/api\/app\/(profile-media|user-avatar)\/[0-9a-f-]{36}(\?v=\d+)?$/;
  rvBox.innerHTML = d.uid ? '<div class="empty glass"><small>Загружаем отзывы…</small></div>' : '';
  if (d.uid) {
    const list = [], seen = new Set(), cursors = new Set(); let next = null, busy = false, started = false, failed = false;
    const live = () => curDoc === d && rvBox._reviewRequest === rvRequest;
    const paintRating = (total, rating) => {
      d.reviews = total; d.rating = rating;
      $id('pRating').innerHTML = total ? `<b>${total.toLocaleString('en-US')} ${revWord(total)}</b><small>Средний рейтинг: <em>${rating} ${icon('star')}</em></small>` : `<b>Отзывов пока нет</b><small>${isLab(d) ? 'Отзыв можно оставить после визита или заказа' : d.org && !isCenter(d) ? 'Отзыв можно оставить после заказа' : 'Отзыв можно оставить после приёма или заказа'}</small>`;
    };
    const ago = t => { const n = Math.max(0, Math.floor((Date.now() - new Date(t)) / 864e5)); return n === 0 ? 'сегодня' : n === 1 ? 'вчера' : n < 30 ? `${n} дн. назад` : new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }); };
    const E = v => String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const offBtn = window.hkOfflineReview && window.hkOfflineReview.can(d) ? `<button type="button" class="rvo-open glass" id="rvoOpen"><b>Были на приёме вне HealKap?</b><small>Оставьте отзыв и приложите консультативный лист. После проверки он появится здесь</small></button>` : '';
    function renderReviews() {
      if (!live()) return;
      const entries = list.length ? list.map(r => `
    <article class="review glass" data-review="${r.id}">
      <div class="review-head">
        <span class="ava">${(i => (RV_PHOTO.test(r.photo || '') ? phAva(r.photo, ' alt="" loading="lazy"', i) : i))(`<i class="rv-ini">${E((r.author || '?')[0])}</i>`)}</span>
        <span class="who"><b>${E(r.author)}</b><small>${r.kind === 'order' ? 'Покупка в HealMarket' : r.kind === 'visit' ? 'Приём подтверждён документом' : r.kind === 'appointment' ? (isLab(d) ? 'Визит в лабораторию' : d.org ? 'Визит в медцентр' : 'Приём у врача') : 'Отзыв'}</small></span>
      </div>
      <p data-no-i18n>${E(r.body).replace(/\n/g, '<br>')}</p>
      <div class="review-foot"><span>${ago(r.created_at)}</span>${stars(r.rating, 'Оценка:')}</div>
    </article>`).join('') : failed ? '' : `<div class="empty glass"><b>Отзывов пока нет</b><small>${isLab(d) ? 'Отзыв появится после визита или заказа и проверки HealKap' : d.org && !isCenter(d) ? 'Отзыв появится после заказа и проверки HealKap' : 'Отзыв появится после приёма или заказа и проверки HealKap'}</small></div>`;
      rvBox.innerHTML = offBtn + entries + (failed ? '<div class="empty glass"><b>Не удалось загрузить. Проверьте интернет.</b></div><button class="appt-btn glass" data-review-retry>Повторить</button>' : next ? '<button class="appt-btn glass" data-review-more>Показать ещё</button>' : '');
      const ob = $id('rvoOpen'); if (ob) ob.onclick = () => window.hkOfflineReview.open(d);
      const more = rvBox.querySelector('[data-review-more],[data-review-retry]'); if (more) more.onclick = () => loadReviews();
    }
    async function loadReviews() {
      if (!live() || busy || (started && !next && !failed)) return;
      busy = true;
      const more = rvBox.querySelector('[data-review-more],[data-review-retry]'); if (more) more.disabled = true;
      try {
        const r = await fetch(`/api/public/profiles/${d.uid}/reviews?paged=true&limit=100${next ? '&cursor=' + encodeURIComponent(next) : ''}`);
        if (!r.ok) throw new Error('reviews'); const page = await r.json(); if (!live()) return;
        if (Array.isArray(page)) { // старый сервер: не заменяем общий рейтинг выборкой последних 100 отзывов
          if (page.length < 100) paintRating(page.length, page.length ? Math.round(page.reduce((a, x) => a + x.rating, 0) / page.length * 10) / 10 : 0);
          for (const x of page) if (!seen.has(x.id)) { seen.add(x.id); list.push(x); }
          next = null;
        } else {
          if (!Array.isArray(page.items) || !Number.isInteger(page.total) || !Number.isFinite(page.rating) || (page.next && cursors.has(page.next))) throw new Error('reviews');
          for (const x of page.items) if (!seen.has(x.id)) { seen.add(x.id); list.push(x); }
          next = page.next || null; if (next) cursors.add(next); paintRating(page.total, page.rating);
        }
        started = true; failed = false;
      } catch (_) { if (live()) failed = true; }
      finally { busy = false; if (live()) renderReviews(); }
    }
    loadReviews();
  }

  if (d.org && !isCenter(d)) {
    // Аптека и лаборатория: вместо врачей филиалы с часами, они приходят вместе со страницей (loadPage).
    $id('aboutPanel').innerHTML = (d.bio ? psec('О нас', `<p class="desc p-desc frost">${orgDesc(d)}</p>`) : '') + '<div id="orgBranches"></div>';
  } else if (d.org) {
    staffQ = staffSpec = '';
    const sp = [...new Set(d.staff.flatMap(i => specsOf(DOCS[i])))];
    const cRows = [d.phone ? row('phone', 'Номер телефона', d.phone, 'blue', `data-action="call-profile"`) : '', d.hours ? row('clock', 'График работы', d.hours, 'green', `data-info="${d.hours}"`) : '', d.address ? row('pinf', 'Адрес', d.address, 'blue', `data-info="${d.address}"`) : ''].filter(Boolean);
    $id('aboutPanel').innerHTML =
      psec('О нас', `<p class="desc p-desc frost">${d.id === 10 && !d.uid ? ORG_DESC : orgDesc(d)}</p>`) +
      (cRows.length ? psec('Контакты', pgrp(cRows)) : '') +
      `<div class="org-docs frost">
        <b>Врачи медцентра</b><small id="staffCount"></small>
        <label class="field glass"><input id="staffSearch" type="search" placeholder="Поиск" autocomplete="off" aria-label="Поиск врача">${icon('search')}</label>
        <label class="field glass"><select id="staffSpec" class="empty-val" aria-label="Специальность"><option value="">Специальность</option>${sp.map(s => `<option>${s}</option>`).join('')}</select>${icon('chevd')}</label>
      </div>
      <div id="staffList"></div>`;
    renderStaff();
  } else {
    const work = ORGS.filter(c => c.staff.includes(d.id));
    $id('aboutPanel').innerHTML =
      psec('О себе', `<p class="desc p-desc frost">${d.id === 0 && !d.uid ? DESC : bioOf(d)}</p>`) +
      // Место работы — клиники, к которым врач привязан; нажатие открывает страницу клиники. Нет привязки — блока нет.
      (work.length ? psec('Место работы', work.map(c => `<button class="doc glass" data-action="profile" data-doc="${c.id}">
        <span class="doc-ava">${avaHTML(c)}</span>
        <span class="doc-info"><b>${c.demo ? nameTag(c) : `<span>${c.full}</span>`} ${badgeOf(c)}</b><small>${subOf(c)}</small>
          <span class="doc-rate">${c.reviews ? `<em>★ ${c.rating.toFixed(1)}</em> · ${c.reviews.toLocaleString('en-US')} ${revWord(c.reviews)}` : 'Отзывов пока нет'}</span></span>
        ${icon('chev', 'row-chev')}
      </button>`).join('')) : '') +
      psec('Подробнее', pgrp([row('docs', 'Образование и сертификаты', 'Дипломы и сертификаты', '', `data-sheet="edu"`)]));
  }
}
/* Филиалы аптеки и лаборатории: адрес, открыто ли сейчас, телефон. Нажатие на часы открывает неделю. */
let placesNow = [];
function renderBranches(list, E) {
  const box = $id('orgBranches'); if (!box) return;
  placesNow = list;
  const now = b => [b.allDay ? 'Круглосуточно' : b.openTill ? `Открыто до ${E(b.openTill)}` : 'Закрыто', b.duty && 'Дежурная аптека'].filter(Boolean).map(t => `<span>${t}</span>`).join('<span> · </span>');
  box.innerHTML = list.length ? psec(list.length > 1 ? 'Филиалы' : 'Контакты', pgrp(list.flatMap((b, i) => [
    row('pinf', list.length > 1 ? E(b.name) : 'Адрес', E(b.address) || 'Не указан', 'blue', `data-info="${E(b.address)}"`),
    row('clock', 'График работы', now(b), b.allDay || b.openTill ? 'green' : '', `data-week="${i}"`),
    b.phone ? row('phone', 'Номер телефона', E(b.phone), 'blue', `data-tel="${E(b.phone.replace(/[^\d+]/g, ''))}"`) : '',
  ].filter(Boolean)))) : '';
}
$id('aboutPanel').addEventListener('click', e => {
  const t = e.target.closest('[data-tel]'); if (t) { location.href = 'tel:' + t.dataset.tel; return; }
  const w = e.target.closest('[data-week]'), b = w && placesNow[+w.dataset.week]; if (!b) return;
  const T = v => String(v).replace(/[^\d:]/g, ''), span = ([a, z]) => `<span>с ${T(a)} до ${T(z)}</span>`;
  const line = (name, body) => `<div class="row frost"><span class="row-text"><b>${name}</b><small>${body}</small></span></div>`;
  window.openSheet('График работы', pgrp([...[1, 2, 3, 4, 5, 6, 0].map(d => line(['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'][d], (b.week[d] || []).map(span).join(', ') || 'Выходной')), ...((b.breaks || []).length ? [line('Перерыв', b.breaks.map(span).join(', '))] : [])]));
});
/* Анализ лаборатории: как подготовиться, когда готов результат и можно ли прийти без записи. Подготовку пишет лаборатория, её не переводим. */
const testHints = (i, E) => [i.prep && `<small data-no-i18n>${E(TR('Подготовка'))}: ${E(i.prep)}</small>`, i.ready != null && `<small>${i.ready ? `Результат через ${+i.ready} дн.` : 'Результат в тот же день'}</small>`, i.walkIn && '<small>Можно прийти без записи</small>'].filter(Boolean).join('');
/* Услуги с ценами и галерея: загружаются при открытии профиля, те же данные, что на открытой странице healk.site/ник. */
async function loadPage(d) {
  const svc = $id('servicesPanel'), gal = $id('gallery');
  const say = t => { svc.innerHTML = d.hasSvc ? `<div class="empty glass"><small>${t}</small></div>` : ''; gal.innerHTML = d.hasGal ? `<div class="empty glass"><small>${t}</small></div>` : ''; };
  say('Загружаем…');
  const places = d.org && !isCenter(d);
  if (!d.uid || !(d.hasSvc || d.hasGal || places)) return;
  let r = null;
  try { const res = await fetch(`/api/app/profiles/${d.uid}/page`, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } }); if (res.ok) r = await res.json(); } catch (_) {}
  if (curDoc !== d && !(curDoc && curDoc.uid === d.uid)) return;   // пока грузили, открыли другой профиль
  if (!r) return say('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
  const E = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  if (places) renderBranches(r.branches || [], E);
  const lab = isLab(d) ? ' data-no-i18n' : '';   // названия анализов не переводим и не пишем латиницей
  svc.innerHTML = r.services.map(c => `
    <section class="svc frost">
      <h3${lab}>${E(c.title)}</h3>
      ${c.items.map(i => `<div class="svc-item"><span><b${lab}>${E(i.name)}</b>${i.note ? `<small${lab}>${E(i.note)}</small>` : ''}${testHints(i, E)}</span>${i.price == null ? '' : `<em>${i.old ? `<s>${rub(i.old, E(i.cur))}</s> ` : ''}<span>${i.price === 0 ? 'Бесплатно' : i.from ? `Цена от ${rub(i.price, E(i.cur))}` : rub(i.price, E(i.cur))}</span></em>`}</div>`).join('')}
      ${canBook(d) ? '<button class="svc-book glass" data-action="book">Записаться</button>' : ''}
    </section>`).join('');
  gal.innerHTML = r.gallery.filter(u => /^\/api\/app\/profile-media\/[0-9a-f-]{36}$/.test(u))
    .map(u => `<button type="button" class="g-item" data-gal="${u}" aria-label="Открыть фото"><img src="${u}" alt="" loading="lazy"></button>`).join('');
}
$id('gallery').addEventListener('click', e => { const b = e.target.closest('[data-gal]'); if (b) window.openViewer({ src: b.dataset.gal, cap: $id('pName').textContent.trim(), priv: false }); });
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
const scrollMem = {};
const scrollEl = n => screens[n] && screens[n].querySelector('.scroll');
function show(name) {
  if (name === current) return;
  { const se = scrollEl(current); if (se) scrollMem[current] = se.scrollTop; }
  if (!OVER.includes(current)) prev = current;
  Object.entries(screens).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
    el.classList.toggle('behind', k !== name && OVER.includes(name));
  });
  current = name;
  $id('phone').classList.toggle('in-chat', name === 'chat');
  window.dispatchEvent(new CustomEvent('screen', { detail: name }));
  document.querySelectorAll('.bottom-nav [data-action]').forEach(b =>
    b.classList.toggle('on', b.dataset.action === name || (['feed', 'post'].includes(name) && b.dataset.action === 'home') || (CAB.includes(name) && b.dataset.action === 'settings')));
  if (name !== 'profile') pStack.length = 0;
  if (name === 'search') setTimeout(() => input.focus({ preventScroll: true }), 320);
  if (name !== 'profile' && name !== 'chat' && scrollMem[name]) {
    const se = scrollEl(name), y = scrollMem[name];
    if (se) { const fix = () => { if (Math.abs(se.scrollTop - y) > 2) se.scrollTop = y; }; fix(); requestAnimationFrame(() => { fix(); requestAnimationFrame(fix); }); setTimeout(fix, 120); }
  }
}
function openProfile(d) {
  if (current === 'profile' && curDoc && curDoc !== d) pStack.push(curDoc);
  fillProfile(d); show('profile');
  $id('profileScroll').scrollTop = 0;
}

/* Подписи постов: показываем «ещё», только если текст не влез в 3 строки (меряем, когда пост стал видимым). */
(() => {
  const fit = c => { const m = c.nextElementSibling; if (m && m.classList.contains('cap-more') && c.clientHeight) m.hidden = !c.classList.contains('clamp') || c.scrollHeight <= c.clientHeight + 1; };
  const ro = 'ResizeObserver' in window ? new ResizeObserver(es => es.forEach(e => fit(e.target))) : null;
  const scan = n => { if (n.nodeType !== 1) return; const list = n.matches('.caption.clamp') ? [n] : n.querySelectorAll('.caption.clamp'); list.forEach(c => { if (c.hkCap) return; c.hkCap = 1; if (ro) ro.observe(c); else fit(c); }); };
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(scan))).observe(document.documentElement, { childList: true, subtree: true });
  scan(document.documentElement);
  document.addEventListener('click', e => {
    const t = e.target.closest('.cap-more, .caption.clamp'); if (!t) return;
    const c = t.classList.contains('cap-more') ? t.previousElementSibling : t, m = c && c.nextElementSibling;
    if (!c || !m || !m.classList.contains('cap-more') || m.hidden) return;
    c.classList.remove('clamp'); m.remove(); if (window.hkHaptic) hkHaptic('light');
  });
})();

document.addEventListener('click', e => {
  const more = e.target.closest('.more-link');
  if (more) {
    const box = more.closest('[data-full]');
    if (box.classList.contains('caption')) { box.classList.add('open'); box.querySelector('.cap-text').textContent = box.dataset.full; more.remove(); }
    else box.textContent = box.dataset.full;
    return;
  }
  const pf = e.target.closest('[data-pfav]');
  if (pf) { const k = pf.dataset.pfav; FAVP.has(k) ? FAVP.delete(k) : FAVP.add(k); document.querySelectorAll(`[data-pfav="${k}"]`).forEach(b => b.classList.toggle('on', FAVP.has(k))); goodLike(k); favSync(); return; }
  const like = e.target.closest('.like');
  if (like) {
    if (like.dataset.fav) { like.classList.toggle('liked', toggleFav(+like.dataset.fav)); return; }
    const on = like.classList.toggle('liked'), n = like.querySelector('span');
    if (n) n.textContent = (+like.dataset.likes + (on ? 1 : 0)).toLocaleString('en-US');
    const pEl = like.closest('[data-post]');
    if (pEl) {
      POSTS[+pEl.dataset.post].liked = on;
      document.querySelectorAll(`[data-post="${pEl.dataset.post}"] .post-bar .like`).forEach(b => { b.classList.toggle('liked', on); b.querySelector('span').textContent = n.textContent; });
    }
    return;
  }
  const info = e.target.closest('[data-info]');
  if (info) { toast(info.dataset.info); return; }

  const act = e.target.closest('[data-action]');
  if (act && !e.target.closest('.more, [data-unfav]')) {
    const a = act.dataset.action;
    if (a === 'profile') { const d = DOCS.find(x => String(x.id) === act.dataset.doc); if (d) openProfile(d); }
    // Публичная страница врача или медцентра по id на сервере (комментарии, чаты, звонки).
    if (a === 'page-uid') { const d = DOCS.find(x => x.uid && String(x.uid) === act.dataset.uid); if (d) openProfile(d); else toast('Страница пока недоступна'); }
    if (a === 'search') show('search');
    if (a === 'market') show('market');
    if (a === 'chats') show('chats');
    if (a === 'settings') show('settings');
    if (a === 'cab') show(act.dataset.cab);
    if (a === 'fav' && curDoc) act.classList.toggle('liked', toggleFav(curDoc.id));
    if (a === 'home') show('feed');
    if (a === 'back') {
      if (current === 'profile' && pStack.length) { fillProfile(pStack.pop()); $id('profileScroll').scrollTop = 0; }
      else show(current === 'post' ? window.hkPostFrom || 'feed' : CAB.includes(current) ? 'settings' : current === 'settings' ? 'feed' : prev);
    }
    if (a === 'book' && curDoc) openBooking({ doc: curDoc, service: act.closest('.svc')?.querySelector('h3')?.textContent });
    if (a === 'share' || a === 'share-me') {
      // Делимся страницей врача или медцентра: healk.site/ник. В мессенджере у ссылки — фото и имя, их подставляет сервер.
      const d = a === 'share-me' ? myDoc() : current === 'profile' ? curDoc : DOCS[act.closest('article')?.querySelector('[data-doc]')?.dataset.doc];   // карточка поста или врача: его страница
      if (d && d.uid && !d.page) {   // страницу открывает HealKap, до этого ссылка ведёт на «Страница не найдена»
        // Могли опубликовать, пока приложение открыто: сначала спрашиваем сервер.
        loadDirectory(true).then(() => {
          const f = DOCS.find(x => x.uid === d.uid);
          if (f && f.page) sharePage(f);
          else toast(d.uid === myDoc()?.uid ? 'Ваша страница ещё не опубликована. Ссылка заработает, когда HealKap её откроет' : 'Эта страница ещё не опубликована, поделиться ею пока нельзя');
        });
        return;
      }
      sharePage(d);
    }
  }

  const set = e.target.closest('[data-set]');
  if (set && ['lang', 'security', 'devices', 'mfilter', 'logout', 'delete'].includes(set.dataset.set)) return; // открываются в sheets.js
  if (set) {
    const k = set.dataset.set;
    toast(k === 'delete' ? 'Удаление аккаунта пока недоступно' : `Раздел «${k}» в разработке`);
    return;
  }
  const hr = e.target.closest('#hapticRow');
  if (hr) { const on = !window.hkHaptic.enabled(); window.hkHaptic.set(on); hapticPaint(); toast(on ? 'Виброотклик включён' : 'Виброотклик выключен'); return; }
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
    const pid = add.dataset.pid;
    if (CART.has(pid)) CART.delete(pid); else CART.set(pid, 1);
    cartSync();
    return;
  }

  const chip = e.target.closest('.chip[data-spec]');
  if (chip) { activeSpec = specs[+chip.dataset.spec] || 'Все'; renderChips(); renderDoctors(); }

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

if (DOCS[0]) fillProfile(DOCS[0]);

/* marketplace: товары с сервера (/api/public/market). Публикуют только медцентры, каждый товар проверен модератором. */
let PRODUCTS = [];
/* У демо товара тексты на трёх языках: на остальных языках приложения английский. Русское название остаётся для поиска. */
const inLang = p => { const l = window.HK_LANG || 'ru', t = p.tr && l !== 'ru' && p.tr[l === 'hy' ? 'hy' : 'en']; return t ? { ...p, ...t, titleRu: p.title } : p; };
/* Просмотры и лайки есть только у демо товаров. Лайк это «В избранное». */
const goodStats = p => p.views === undefined ? '' : `<span class="p-stats"><span>${icon('eye')} ${p.views}</span><span>${icon('heart')} <i data-p-likes="${p.id}">${p.likes}</i></span></span>`;
const goodLike = id => { const p = pById(id); if (!p || p.likes === undefined) return; p.likes += FAVP.has(id) ? 1 : -1; document.querySelectorAll(`[data-p-likes="${id}"]`).forEach(x => { x.textContent = p.likes; }); };
const pById = id => PRODUCTS.find(p => p.id === id);
const pImg = (p, i = 0) => p && p.photos && p.photos[i] ? '/api/public/market/photo/' + p.photos[i] : '';
const pEsc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* Продавец товара: карточка врача/медцентра из каталога, если есть, иначе — по данным товара. */
const sellerOf = p => (typeof DOCS !== 'undefined' && DOCS.find(d => d.uid === p.seller.uid))
  || { id: [...p.seller.uid].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7), uid: p.seller.uid, short: pEsc(p.seller.name), full: pEsc(p.seller.name), photo: p.seller.avatar || undefined, verified: p.seller.verified, notInCatalog: true };
const sellerAttrs = s => s.notInCatalog ? `data-action="page-uid" data-uid="${s.uid}"` : `data-action="profile" data-doc="${s.id}"`;
/* Бегущая строка HealMarket: товары продавцов на тарифе Pro, не больше трёх от одного. Свободные места, как в рядах «Ленты», занимают демо товары. */
let promoOn = false;
addEventListener('screen', e => { if (e.detail === 'market' && !promoOn) { promoOn = true; renderPromo(); } });
function renderPromo() {
  if (!promoOn) return;   // до первого захода в HealMarket строку не рисуем: её фото зря грузились бы при запуске
  const used = {};
  const list = PRODUCTS.filter(p => p.promo).filter(p => { used[p.seller.uid] = (used[p.seller.uid] || 0) + 1; return used[p.seller.uid] <= 3; });
  const demo = PRODUCTS.filter(p => p.demo), n = Math.min(demo.length, Math.max(0, ROW_MAX - list.length));
  $id('marketStories').innerHTML = list.concat(Array.from({ length: n }, (_, i) => demo[(rowTurn * n + i) % demo.length])).map(p => `
  <button class="story glass promo" data-promo="${p.id}">
    <span class="s-ava"><img src="${pImg(p)}" alt="" loading="lazy"></span>
    <span class="s-txt"><b>${p.demo ? `<span class="nm-demo"><span data-no-i18n>${pEsc(p.title)}</span><i class="me-tag">Демо</i></span>` : `<span data-no-i18n>${pEsc(p.title)}</span>`}</b><small><em>${rub(p.price, p.currency)}</em>${p.oldPrice ? ` <s>${rub(p.oldPrice, p.currency)}</s>` : ''}</small></span>
  </button>`).join('');
}
// Категории маркетплейса приходят с сервера (те же, что в форме товара).
let cats = ['Все', 'Уход за зубами', 'Отбеливание', 'Гигиена', 'Уход за кожей', 'Витамины', 'Ортопедия', 'Приборы', 'Медтехника', 'Чекапы', 'Другое'];
let activeCat = 'Все';
// Порядок товаров. Сервер отдаёт новые первыми, демо товары последними; по цене сравниваем только внутри одной валюты.
const SORTS = { new: 'Сначала новые', low: 'Сначала дешевле', high: 'Сначала дороже' };
let marketSort = 'new';
const marketInput = $id('marketInput');
/** По чему находится товар: название, категория (по-русски и на языке интерфейса), продавец и его город. */
const goodsWords = p => { const d = DOCS.find(x => x.uid === p.seller.uid); return [p.title, p.titleRu || '', p.category, TR(p.category), p.kind === 'checkup' ? 'Чекап Checkup ' + TR('Чекап') : '', p.seller.name, '@' + (p.seller.login || ''), d ? d.city + ' ' + d.cityWords : ''].join(' '); };
function marketList() {
  const q = marketInput.value.trim(), dir = marketSort === 'high' ? -1 : 1;
  const list = PRODUCTS.filter(p => (activeCat === 'Все' || p.category === activeCat) && (!q || matches(q, goodsWords(p))));
  return marketSort === 'new' ? list : list.sort((a, b) => !!a.demo - !!b.demo || String(a.currency).localeCompare(String(b.currency)) || (a.price - b.price) * dir);
}
function resetMarket() { marketInput.value = ''; activeCat = 'Все'; marketSort = 'new'; renderMarket(); }
marketInput.addEventListener('input', () => { renderMarket(); $id('marketScroll').scrollTop = 0; });
marketInput.addEventListener('keydown', e => { if (e.key === 'Enter') marketInput.blur(); });
$id('marketClear').addEventListener('click', e => { e.preventDefault(); marketInput.value = ''; renderMarket(); marketInput.focus(); });
$id('products').addEventListener('click', e => { if (e.target.closest('[data-market-reset]')) resetMarket(); });
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
/* Корзина (id товара -> количество) и избранные товары живут в аккаунте и одинаковы на всех устройствах.
   На устройстве лежит копия для каждого аккаунта (hk_market) и изменения, которые сервер ещё не получил: без сети ничего не теряется. */
const CART = new Map(), FAVP = new Set();
const SAVED = (() => {
  const KEY = 'hk_market', ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, FRESH = 10000;
  let uid = null, todo = {}, old = [], prices = {}, cart0 = new Map(), fav0 = new Set(), busy = null, timer = 0, wait = 0, at = 0;
  const all = () => { const a = lsGet(KEY, {}); return a && typeof a === 'object' ? a : {}; };
  const put = a => { try { Object.keys(a).length ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY); } catch (_) {} };
  const write = () => { if (uid) put({ ...all(), [uid]: { cart: [...CART], fav: [...FAVP], prices, todo, old } }); };
  const snap = () => JSON.stringify([[...CART], [...FAVP], prices]);
  const pending = () => old.length || Object.keys(todo).length;
  /* список = сохранённое на сервере плюс то, что туда ещё не ушло */
  const fill = (cart, fav) => {
    CART.clear(); FAVP.clear();
    cart.forEach(([id, n]) => CART.set(id, n)); fav.forEach(id => FAVP.add(id));
    old.forEach(x => { if (x.qty) CART.set(x.id, Math.max(CART.get(x.id) || 0, x.qty)); if (x.fav) FAVP.add(x.id); });
    for (const id in todo) { const t = todo[id]; if (t.qty !== undefined) t.qty ? CART.set(id, t.qty) : CART.delete(id); if (t.fav !== undefined) t.fav ? FAVP.add(id) : FAVP.delete(id); }
    cart0 = new Map(CART); fav0 = new Set(FAVP);
  };
  const paint = was => {
    if (was === snap()) return;
    cartSync(); favSync();
    document.querySelectorAll('[data-pfav]').forEach(b => b.classList.toggle('on', FAVP.has(b.dataset.pfav)));
    window.dispatchEvent(new Event('hk-saved'));
  };
  const load = id => {
    const r = all()[id] || {};
    todo = r.todo || {}; old = r.old || []; prices = r.prices || {};
    fill(r.cart || [], r.fav || []);
  };
  /* отправленное убираем из очереди, если человек не успел изменить это ещё раз */
  const sent = (r, body) => {
    if (body.merge) r.old = r.old.slice(body.items.length);
    else body.items.forEach(({ id, ...t }) => { if (JSON.stringify(r.todo[id]) === JSON.stringify(t)) delete r.todo[id]; });
  };
  async function send(force) {
    const me = uid;
    if (!me) return;
    clearTimeout(timer);
    for (let first = true; uid === me && (pending() || (first && (force || Date.now() - at > FRESH))); first = false) {
      const body = old.length ? { merge: true, items: old.slice(0, 200) } : { items: Object.keys(todo).slice(0, 200).map(id => ({ id, ...todo[id] })) };
      let r = null, j = null;
      try {
        r = await fetch('/api/app/market/saved', { credentials: 'same-origin', ...(body.items.length ? { method: 'POST', keepalive: true, headers: { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
        if (r.ok) j = await r.json();
      } catch (_) { r = null; }
      if (uid !== me) {   // пока ждали ответ, вошли в другой аккаунт
        const a = all(), x = a[me]; if (j && x) { sent(x, body); a[me] = x; put(a); }
        return;
      }
      if (j || (r && r.status === 400)) { const q = { todo, old }; sent(q, body); old = q.old; }
      if (!j) {
        if (r && r.status === 400) { write(); continue; }
        if (pending() && !(r && [401, 403].includes(r.status))) { wait = Math.min(300000, (wait || 5000) * 2); timer = setTimeout(() => { if (!document.hidden) sync(); }, wait); }
        return;
      }
      const was = snap(); wait = 0; at = Date.now(); prices = Object.fromEntries(j.cart.map(x => [x.id, { price: x.price, currency: x.currency }]));
      fill(j.cart.map(x => [x.id, x.qty]), j.fav); write(); paint(was);
    }
  }
  /* запросы идут строго по очереди */
  function sync(force) { const p = (busy || Promise.resolve()).then(() => send(force)).finally(() => { if (busy === p) busy = null; }); return busy = p; }
  /* вызывается после каждого изменения CART и FAVP: сравнивает с прошлым состоянием и ставит разницу в очередь */
  function save() {
    let n = 0; const mark = (id, t) => { if (ID.test(id)) { const x = { ...todo[id], ...t }; if (!x.qty) { delete x.price; delete x.currency; } todo[id] = x; n++; } };
    for (const id of new Set([...CART.keys(), ...cart0.keys()])) if (CART.get(id) !== cart0.get(id)) {
      const qty = CART.get(id) || 0, p = qty && pById(id);   // вместе с количеством идёт цена, которую человек видел
      if (p) prices[id] = { price: p.price, currency: p.currency };
      mark(id, p ? { qty, ...prices[id] } : { qty });
    }
    for (const id of new Set([...FAVP, ...fav0])) if (FAVP.has(id) !== fav0.has(id)) mark(id, { fav: FAVP.has(id) });
    if (!n) return;
    cart0 = new Map(CART); fav0 = new Set(FAVP); write();
    clearTimeout(timer); timer = setTimeout(sync, 600);
  }
  /* вход в аккаунт. Списки, которые прежняя версия хранила на устройстве, добавляются к списку аккаунта, вошедшего первым. */
  function bind(id) {
    if (!id || id === uid) return;
    const early = uid ? {} : todo; uid = id; at = 0; wait = 0;
    const was = snap(); load(id);
    const c = lsGet('hk_cart', []), f = lsGet('hk_favp', []), m = new Map();
    if (Array.isArray(c)) c.forEach(x => { if (Array.isArray(x) && ID.test(x[0]) && x[1] > 0) m.set(x[0], { id: x[0], qty: Math.min(9, Math.round(x[1]) || 1) }); });
    if (Array.isArray(f)) f.forEach(x => { if (ID.test(x)) m.set(x, { ...m.get(x), id: x, fav: true }); });
    old = [...old, ...m.values()]; for (const k in early) todo[k] = { ...todo[k], ...early[k] };
    fill([...CART], [...FAVP]); write(); paint(was);
    try { if (all()[id]) ['hk_cart', 'hk_favp'].forEach(k => localStorage.removeItem(k)); } catch (_) {}
    sync(true);
  }
  /* выход: копия на устройстве стирается сразу, несохранённые изменения уходят вместе с запросом выхода: post(изменения) → удалось ли.
     Не удалось: на устройстве остаются только они, до следующего входа в этот аккаунт. */
  function out(post) {
    const me = uid, bodies = [];
    if (me) {
      const q = { todo, old }, ids = Object.keys(todo).slice(0, 200);
      if (old.length) bodies.push({ merge: true, items: old.slice(0, 200) });
      if (ids.length) bodies.push({ items: ids.map(id => ({ id, ...todo[id] })) });
      const a = all(); if (pending()) a[me] = q; else delete a[me]; put(a);
      const was = snap(); uid = null; clearTimeout(timer); todo = {}; old = []; prices = {}; fill([], []); paint(was);
    }
    if (!post) return null;
    const gone = Promise.resolve(post(bodies)).then(ok => {
      const a = all(), x = a[me]; if (!ok || !x || !bodies.length) return;
      if (uid === me) { const q = { todo, old }; bodies.forEach(b => sent(q, b)); old = q.old; write(); return; }   // уже вошли снова
      bodies.forEach(b => sent(x, b)); if (x.old.length || Object.keys(x.todo).length) a[me] = x; else delete a[me]; put(a);
    }).catch(() => {});
    /* следующий вход отправляет свои изменения после этого запроса, чтобы старые не легли поверх новых */
    busy = Promise.race([Promise.allSettled([busy, gone]), new Promise(r => setTimeout(r, 8000))]);
    return gone;
  }
  addEventListener('hk-role', () => bind(window.HK_UID));
  addEventListener('online', () => sync());
  addEventListener('screen', e => { if (e.detail === 'market') sync(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden ? pending() : pending() || current === 'market') sync(); });
  addEventListener('storage', e => { if (e.key === KEY && uid) { const was = snap(); load(uid); paint(was); } });   // приложение открыто в двух вкладках
  return { save, sync, out, was: id => prices[id] && (prices[id].price ? prices[id] : { price: prices[id], currency: 'RUB' }), saw: list => list.forEach(([id, n]) => { prices[id] = n; }) };
})();
window.hkMarketOut = SAVED.out;
function cartSync() {
  SAVED.save();
  // Считаем только то, что можно заказать. Снятые с продажи товары из корзины сами не пропадают: их видно в самой корзине.
  const n = [...CART].reduce((a, [id, q]) => { const p = pById(id); return a + (p ? (p.inStock ? q : 0) : window.HK_MARKET_LOADED ? 0 : q); }, 0);
  const c = $id('cartCount');
  c.textContent = n; c.classList.toggle('show', n > 0);   // корзина в шапке рядом с избранным, счётчик виден, когда в ней что-то есть
  document.querySelectorAll('.add-cart').forEach(b => {
    const on = CART.has(b.dataset.pid);
    b.classList.toggle('added', on);
    b.innerHTML = on ? icon('check1') : icon('bag');
    b.setAttribute('aria-label', on ? 'Убрать из корзины' : 'В корзину');
  });
}
function favSync() { SAVED.save(); const n = [...FAVP].filter(pById).length, c = $id('favCount'); c.textContent = n; c.classList.toggle('show', n > 0); }
function renderMarket() {
  { const d = $id('mFilterDot'); if (d) d.classList.toggle('show', activeCat !== 'Все' || marketSort !== 'new'); }
  const q = marketInput.value.trim(), list = marketList();
  $id('marketClear').style.visibility = marketInput.value ? 'visible' : 'hidden';
  $id('marketCount').textContent = q && list.length ? `Найдено: ${list.length}` : '';
  document.getElementById('products').innerHTML = list.map(p => {
    const s = sellerOf(p);
    return `
    <article class="product glass" data-product="${p.id}">
      <div class="p-media">
        <img src="${pImg(p)}" alt="${pEsc(p.title)}" loading="lazy">
        <div class="p-head" ${sellerAttrs(s)}>
          <span class="ava">${avaHTML(s)}</span><b>${nameTag(s, p.demo && (window.HK_LANG || 'ru') === 'ru' ? s.short.replace(/^Медцентр «(.+?)»/, '$1') : s.short)}</b>${badgeOf(s)}
        </div>
        ${p.oldPrice ? `<span class="p-sale">−${Math.round((1 - p.price / p.oldPrice) * 100)}%</span>` : p.kind === 'checkup' ? '<span class="p-sale p-kind">Чекап</span>' : ''}
      </div>
      <div class="p-body">
        <div class="p-price"><b>${rub(p.price, p.currency)}</b>${p.oldPrice ? `<s>${rub(p.oldPrice, p.currency)}</s>` : ''}</div>
        <p class="p-title" data-no-i18n>${pEsc(p.title)}</p>
        ${goodStats(p)}
        <div class="p-foot">
          <button class="p-fav${FAVP.has(p.id) ? ' on' : ''}" data-pfav="${p.id}" aria-label="В избранное">${icon('heart')}</button>
          ${p.inStock ? `<button class="add-cart" data-pid="${p.id}" aria-label="В корзину">${icon('bag')}</button>` : `<span class="p-out">${p.demo ? 'Не продаётся' : 'Нет в наличии'}</span>`}
        </div>
      </div>
    </article>`;
  }).join('') || (q ? `<div class="empty glass"><b>Ничего не нашли</b><small>Попробуйте другое слово или сбросьте фильтры</small><button class="appt-btn glass blue" data-market-reset>Сбросить фильтры</button></div>` : activeCat === 'Все' ? `<div class="empty glass"><b>Пока нет товаров</b><small>Здесь появятся товары и чекапы медцентров. Каждый проверен HealKap</small></div>`
    : `<div class="empty glass"><b>В категории «${activeCat}» пока нет товаров</b><small>Выберите другую категорию в фильтрах</small></div>`);
  cartSync(); favSync();
}
/* Загрузка витрины: при запуске, при открытии маркетплейса и раз в несколько минут. После неудачи повторить можно сразу.
   hk-market приходит и при удаче, и при неудаче: открытая корзина перерисовывается сама. */
let marketAt = 0, marketBusy = null;
function loadMarket(force) {
  if (marketBusy || (!force && Date.now() - marketAt < 60000)) return marketBusy ? (force ? marketBusy.then(() => loadMarket(true)) : marketBusy) : Promise.resolve();
  window.HK_MARKET_BUSY = true;
  return marketBusy = fetchMarket().finally(() => { marketBusy = null; window.HK_MARKET_BUSY = false; window.dispatchEvent(new Event('hk-market')); });
}
async function fetchMarket() {
  const productMap = new Map(), places = {}, seen = new Set();
  let next = null, categories = null;
  try {
    do {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000);
      let j;
      try {
        const r = await fetch('/api/public/market?paged=true&limit=500' + (next ? '&cursor=' + encodeURIComponent(next) : ''), { credentials: 'same-origin', signal: stop.signal });
        if (!r.ok) return;
        j = await r.json();
      } finally { clearTimeout(t); }
      if (!Array.isArray(j.products)) throw new Error('bad_answer');
      for (const p of j.products) productMap.set(p.id,p);
      Object.assign(places,j.places || {});
      categories = j.categories || categories;
      next = j.next || null;
      if (next && (seen.has(next) || !j.products.length)) throw new Error('bad_answer');
      if (next) seen.add(next);
    } while (next);
    // Replace the catalogue only after every page has arrived; partial refresh must not empty carts.
    PRODUCTS = [...productMap.values()].map(inLang); window.HK_PLACES = places; window.HK_MARKET_LOADED = true;
    if (categories) cats = ['Все', ...categories];
    marketAt = Date.now();
    renderPromo(); renderMarket();
  } catch (_) {}
}
addEventListener('online', () => { if (!window.HK_MARKET_LOADED) loadMarket(); });
window.hkLoadMarket = loadMarket;
addEventListener('screen', e => { if (e.detail === 'market') loadMarket(); });
/* Повтор загрузки после обрыва связи: сразу, когда телефон снова в сети, и сам через 5, 10, 20, 40, дальше 60 секунд.
   На скрытом экране не повторяем, ждём возвращения. bad() после неудачи, good() после удачи или когда загрузка больше не нужна. */
window.hkRetry = run => {
  let t = 0, n = 0, need = false;
  const go = () => { if (need && document.visibilityState === 'visible') { clearTimeout(t); run(); } };
  addEventListener('online', go); document.addEventListener('visibilitychange', go);
  return { bad() { need = true; clearTimeout(t); t = setTimeout(go, Math.min(5000 * 2 ** n++, 60000)); }, good() { need = false; n = 0; clearTimeout(t); } };
};
// Сменилась своя подписка: значок у имени и свои товары в витрине.
addEventListener('hk-plan', () => { loadDirectory(true); loadMarket(true); });
renderPromo();
renderMarket();
loadMarket(true);
document.querySelector('.bottom-nav [data-action=home]').classList.add('on');

/* закреплённые шапки: заголовок + истории/чипсы не прокручиваются */
document.querySelectorAll('.scroll > .topbar').forEach(tb => {
  const wrap = document.createElement('div'); wrap.className = 'fixhead';
  tb.before(wrap); wrap.appendChild(tb);
  while (wrap.nextElementSibling && wrap.nextElementSibling.matches('.stories,.chips,.search-row,.online-row')) wrap.appendChild(wrap.nextElementSibling);
});

/* Лента: строки с названием нет, капсулы стоят сразу под часами. */
{ const sc = document.querySelector('#screen-feed > .scroll'), wrap = document.createElement('div');
  wrap.className = 'fixhead feed-top'; sc.prepend(wrap);
  while (wrap.nextElementSibling && wrap.nextElementSibling.matches('.stories')) wrap.appendChild(wrap.nextElementSibling); }

/* Верх экрана при листании не двигается, не прячется и не темнеет (решение владельца от 29.12.2026), на всех экранах одинаково:
   под шапкой лежит тот же фон платформы (копия .bg, совпадает с ним точка в точку), и содержимое уходит под него.
   В самом верху копия не нужна (.hk-under снят), поэтому при оттягивании экрана вниз двойного фона не видно. */
(() => {
  const bg = document.querySelector('.phone > .bg'); if (!bg) return;
  document.querySelectorAll('.screen > .scroll').forEach((sc) => {
    const wrap = sc.querySelector(':scope > .fixhead'); if (!wrap) return;
    const under = document.createElement('div'), copy = document.createElement('div');
    under.className = 'ft-under'; copy.className = 'bg'; under.setAttribute('aria-hidden', 'true'); under.appendChild(copy); wrap.prepend(under);
    // Место экрана (scr, sc) берём без сдвига, через offset: fit работает и пока экран ещё въезжает сбоку.
    const scr = sc.parentElement, fit = () => {
      const s = sc.getBoundingClientRect(), w = wrap.getBoundingClientRect(), b = bg.getBoundingClientRect(), p = bg.parentElement.getBoundingClientRect(); if (!w.width || !b.width) return;
      Object.assign(under.style, { left: s.left - w.left + 'px', width: s.width + 'px' });
      Object.assign(copy.style, { left: b.left - p.left - scr.offsetLeft - scr.clientLeft - sc.offsetLeft + 'px', top: b.top - p.top - scr.offsetTop - scr.clientTop - sc.offsetTop + 'px', width: b.width + 'px', height: b.height + 'px' });
    };
    const upd = () => { if (sc.scrollLeft) sc.scrollLeft = 0; wrap.classList.toggle('hk-under', sc.scrollTop > 0); };   // экран не уезжает вбок
    sc.addEventListener('scroll', upd, { passive: true });
    if (window.ResizeObserver) { const ro = new ResizeObserver(fit); ro.observe(bg); ro.observe(wrap); } else addEventListener('resize', fit);
    addEventListener('screen', () => { if (sc.parentElement.classList.contains('active')) { fit(); upd(); } }); fit();
  });
})();

/* свайп от левого края вправо = назад */
(() => {
  let sx = 0, sy = 0, on = false;
  const ph = document.getElementById('phone');
  ph.addEventListener('touchstart', e => { const t = e.touches[0]; on = t.clientX < 44 && e.touches.length === 1; sx = t.clientX; sy = t.clientY; }, { passive: true });
  ph.addEventListener('touchend', e => {
    if (!on) return; on = false;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
    if (dx < 70 || dy > dx * 0.6) return;
    const pvEl = document.querySelector('.pv:not([hidden])'); if (pvEl) { pvEl.querySelector('#pvBack').click(); return; }
    for (const [box, btn] of [['docView', 'dvClose'], ['sheet', 'shClose'], ['bkSheet', 'bkClose'], ['attachSheet', 'attClose']]) {
      const el = document.getElementById(box) || (btn === 'bkClose' && document.getElementById('bkClose').closest('.bk'));
      if (el && el.classList.contains('open')) { document.getElementById(btn).click(); return; }
    }
    if (document.getElementById('phone').classList.contains('in-chat')) {
      const t = document.createElement('button'); t.dataset.action = 'chats'; t.hidden = true; ph.appendChild(t); t.click(); t.remove(); return;
    }
    const b = document.querySelector('.screen.active [data-action="back"]');
    if (b) b.click();
  }, { passive: true });
})();

/* клавиатура: шапка стоит на месте, строка ввода поднимается над клавиатурой */
(() => {
  const vv = window.visualViewport; if (!vv) return;
  const ph = document.getElementById('phone'), msgs = document.getElementById('messages');
  const isField = el => el && /INPUT|TEXTAREA/.test(el.tagName);
  let raf = 0, last = '', full = 0, fullW = 0;
  // Полная высота экрана без клавиатуры: innerHeight на части iPhone уменьшается вместе с клавиатурой, поэтому помним наибольшую.
  const fullH = () => { if (window.innerWidth !== fullW) { fullW = window.innerWidth; full = 0; } return full = Math.max(full, window.innerHeight, vv.height); };
  const apply = () => {
    const kb = fullH() - vv.height > 100 && isField(document.activeElement);
    if (kb) {
      const key = vv.height + '|' + vv.offsetTop;
      if (key !== last) {
        last = key;
        ph.style.setProperty('--vvh', vv.height + 'px'); ph.style.setProperty('--vvt', vv.offsetTop + 'px');
        if (!ph.classList.contains('kb')) ph.classList.add('kb');
        if (ph.classList.contains('in-chat') && msgs) msgs.scrollTop = msgs.scrollHeight;
      }
      if (window.scrollY) window.scrollTo(0, 0);
    } else if (ph.classList.contains('kb')) { last = ''; ph.classList.remove('kb'); ph.style.removeProperty('--vvh'); ph.style.removeProperty('--vvt'); }
  };
  // Клавиатура открывается и закрывается не сразу: после фокуса и каждого изменения окна следим за ней покадрово
  // около секунды, потом цикл останавливается (раньше он шёл всё время, пока поле в фокусе).
  let until = 0;
  fullH();
  const loop = () => { apply(); if (performance.now() < until && isField(document.activeElement)) raf = requestAnimationFrame(loop); else raf = 0; };
  const watch = () => { until = performance.now() + 1200; if (!raf) loop(); };
  document.addEventListener('focusin', e => { if (isField(e.target)) watch(); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement)) { cancelAnimationFrame(raf); raf = 0; apply(); } }, 200));
  vv.addEventListener('resize', () => { apply(); if (isField(document.activeElement)) watch(); }); vv.addEventListener('scroll', apply);
})();

/* Бегущие капсулы: ряды едут сами и повторяются без шва. Скорость, плавность и движение за пальцем как в двух записях
   владельца от 29.12.2026.
   Медленный ход ведёт браузер через Web Animations, без пересчёта каждый кадр. Палец ведёт свой ряд один к одному, соседние
   сцеплены с ним, как шестерёнки: каждый следующий едет в обратную сторону с долей GEAR. Отпустили: скорость плавно гаснет
   и сама переходит в медленный ход туда, куда толкнули. Кадры считаются только в эти секунды.
   Прокруткой (scrollLeft) ряд не двигаем: Safari округляет её до целой точки, и медленный ряд шёл бы рывками. */
(function(){
  const GROUPS=[{stories:8,storiesDoc:-20/3},{chips:8,chipsDoc:-20/3},{marketStories:10}];   // точек в секунду, минус это вправо
  const GEAR=-.35, FADE=.45, PUSH=20, SLOP=4;   // доля соседа; за сколько секунд гаснет толчок; слабее PUSH направление не меняет; сдвиг пальца, с которого это уже не нажатие
  const calm=matchMedia('(prefers-reduced-motion: reduce)');   // «Уменьшение движения»: сами ряды стоят, листают их пальцем
  const at=x=>`translate3d(${-x}px,0,0)`;
  const all=[];
  let k=1; try{const v=localStorage.getItem('hk_row_speed'); if(v!==null) k=Math.min(5,Math.max(0,+v/100||0))}catch(_){}   // ползунок «Скорость» в панели: доля обычной скорости, 0 строки стоят

  function makeRow(id,speed,group){
    const el=document.getElementById(id); if(!el) return null;
    let track=null, anim=null, n=0, loop=0, end=0, width=0, pad=0, x=0;   // x: сколько точек ряда уехало за левый край; pad: отступ слева, на широком экране под ним меню
    const r={el,base:Math.abs(speed),speed:Math.abs(speed)*k,dir:Math.sign(speed),v:0,seen:false};
    const place=()=>anim?pad+(anim.effect.getComputedTiming().progress||0)*loop:x;
    const set=v=>{x=v; if(track) track.style.transform=x||loop?at(x):''};
    // По кругу место держим не меньше отступа: иначе на стыке слева пусто.
    const put=v=>set(loop?pad+((v-pad)%loop+loop)%loop:Math.min(end,Math.max(0,v)));
    r.stop=()=>{if(anim){const v=place();anim.cancel();anim=null;put(v)}};
    r.move=d=>put(x+d);
    r.run=()=>{   // медленный ход
      if(!loop||!r.speed) return;
      if(anim){ if(anim.playState!=='running') anim.play(); return; }
      const time=loop/r.speed*1000, left=r.dir>0;
      anim=track.animate([{transform:at(pad)},{transform:at(pad+loop)}],{duration:time,iterations:Infinity,direction:left?'normal':'reverse'});
      const done=((x-pad)%loop+loop)%loop; anim.currentTime=(left?done:loop-done)/loop*time;
    };
    r.pause=()=>{if(anim&&anim.playState==='running') anim.pause()};
    // Раз в 10 секунд отдаём браузеру текущее место: по нему он готовит капсулы, которые скоро выедут.
    r.mark=()=>{if(anim&&anim.playState==='running') track.style.transform=at(place())};
    // С клавиатуры капсула может быть за краем: подводим ряд к ней.
    r.show=b=>{ const o=b.offsetLeft-track.firstElementChild.offsetLeft; el.scrollLeft=0; if(o<x||o+b.offsetWidth>x+width-pad-14) set(o); };
    function build(){
      const was=place(), fresh=!track||track.parentNode!==el||el.children.length!==1;
      if(fresh){
        if(anim){anim.cancel();anim=null} x=was; track=null; loop=0; ro.disconnect(); ro.observe(el);
        const kids=[...el.children]; if(!(n=kids.length)) return;
        track=document.createElement('div'); track.className='s-track'; track.append(...kids); el.append(track);
        kids.forEach(k=>ro.observe(k));
      }
      if(!el.clientWidth) return;   // экран скрыт, мерить нечего: размер придёт, когда его откроют
      const orig=[...track.children].slice(0,n), last=orig[n-1], full=last.offsetLeft+last.offsetWidth-orig[0].offsetLeft;
      let len=n>1?full+(parseFloat(getComputedStyle(el).columnGap)||0):0;
      if(full<=el.clientWidth) len=0;   // слишком короткий ряд не зацикливаем: одинаковых капсул рядом нет
      if(!fresh&&len===loop&&width===el.clientWidth) return;
      if(anim){anim.cancel();anim=null}
      track.querySelectorAll('[data-clone]').forEach(k=>k.remove());
      if(len) track.append(...orig.map(k=>{const c=k.cloneNode(true);c.setAttribute('data-clone','1');c.setAttribute('aria-hidden','true');c.tabIndex=-1;return c}));
      width=el.clientWidth; pad=parseFloat(getComputedStyle(el).paddingLeft)||0; loop=len; end=Math.max(0,full+pad+14-width); put(was); group.sync();
    }
    // Ширина у капсул разная: после перевода, загрузки шрифта и поворота экрана длину ряда меряем заново.
    const ro=new ResizeObserver(build);
    new MutationObserver(()=>{ if(el.children.length!==(track?1:0)||el.firstElementChild!==track) build(); }).observe(el,{childList:true});
    el.addEventListener('click',e=>{
      if(group.eaten&&e.detail){e.stopPropagation();e.preventDefault();return}   // это было листание, а не нажатие
      const c=e.target.closest('[data-clone]'); if(!c) return;
      const o=track.children[[...track.children].indexOf(c)%n];
      if(o){e.stopPropagation(); o.click();}
    },true);
    // Экранный диктор и поиск по странице сами прокручивают ряд к капсуле: переводим прокрутку в сдвиг.
    el.addEventListener('scroll',()=>{const d=el.scrollLeft; if(!d) return; group.halt(); el.scrollLeft=0; if(group.focus) return; put(x+d); if(!group.drag) group.coast(r,0);},{passive:true});
    r.start=()=>{ro.observe(el);build()};
    return r;
  }

  for(const ids of GROUPS){
    const g={drag:null,eaten:false,focus:false}, rows=[]; let raf=0, wheel=0, hover=false;
    const far=(a,b)=>GEAR**Math.abs(rows.indexOf(a)-rows.indexOf(b));
    const push=(lead,d)=>rows.forEach(r=>{ if(r===lead) r.move(d); else if(!calm.matches) r.move(d*far(r,lead)); });
    // Едет, только пока ряд на экране и приложение открыто.
    g.sync=()=>{
      if(raf||g.drag||wheel) return;
      rows.forEach(r=>{ if(!hover&&!g.focus&&r.seen&&!document.hidden&&!calm.matches&&r.el.closest('.screen.active')) r.run(); else r.pause(); });
    };
    g.halt=()=>{cancelAnimationFrame(raf);raf=0;clearTimeout(wheel);wheel=0;rows.forEach(r=>r.stop())};
    // Отпустили ряд lead со скоростью v: она гаснет до медленного хода.
    g.coast=(lead,v)=>{
      g.halt();
      rows.forEach(r=>{ const k=far(r,lead); if(Math.abs(v)>=PUSH) r.dir=Math.sign(v*k); r.v=r===lead?v:calm.matches?0:v*k; });
      let last=performance.now();
      const step=now=>{
        const dt=Math.min(.1,Math.max(0,now-last)/1000), e=Math.exp(-dt/FADE); last=now; raf=0;
        let more=false;
        rows.forEach(r=>{ const goal=calm.matches||hover||g.focus?0:r.dir*r.speed, d=r.v-goal; r.move(goal*dt+d*FADE*(1-e)); r.v=goal+d*e; if(Math.abs(d*e)>.5) more=true; });
        if(more) raf=requestAnimationFrame(step); else g.sync();
      };
      raf=requestAnimationFrame(step);
    };
    g.pace=()=>{ if(raf||g.drag||wheel) return; rows.forEach(r=>r.stop()); g.sync(); };   // новая скорость с того же места; палец и толчок не прерываем
    const reset=()=>{g.halt();g.drag=null;hover=g.focus=false;g.sync()};
    for(const id in ids){
      const r=makeRow(id,ids[id],g); if(!r) continue; rows.push(r); const el=r.el;
      el.addEventListener('pointerdown',e=>{
        if(e.pointerType==='mouse'||!e.isPrimary) return;
        g.eaten=!!raf&&Math.abs(r.v)>60;   // ряд ещё летит от толчка: касание его только останавливает
        g.halt(); g.drag={id:e.pointerId,row:r,x:e.clientX,from:e.clientX,on:false,way:[[e.timeStamp,e.clientX]]};
      });
      el.addEventListener('pointermove',e=>{
        const d=g.drag; if(!d||d.id!==e.pointerId||d.row!==r) return;
        d.way.push([e.timeStamp,e.clientX]); while(d.way.length>2&&e.timeStamp-d.way[0][0]>100) d.way.shift();
        if(!d.on){ if(Math.abs(e.clientX-d.from)<SLOP) return; d.on=g.eaten=true; d.x=e.clientX; return; }
        push(r,d.x-e.clientX); d.x=e.clientX;
      });
      const up=e=>{
        const d=g.drag; if(!d||d.id!==e.pointerId||d.row!==r) return; g.drag=null;
        const a=d.way[0], b=d.way[d.way.length-1], t=b[0]-a[0];
        g.coast(r,d.on&&t>0&&e.timeStamp-b[0]<80?(a[1]-b[1])/t*1000:0);   // палец замер перед тем, как отпустить: толчка нет
      };
      addEventListener('pointerup',up,true); addEventListener('pointercancel',up,true);   // ряд могли перерисовать под пальцем
      // Мышь над рядом: ряды стоят, чтобы успеть нажать. Касание тоже присылает pointerenter, поэтому смотрим на тип.
      el.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'){hover=true;if(!raf)g.halt()}});
      el.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&hover){hover=false;g.coast(r,0)}});
      el.addEventListener('wheel',e=>{
        const d=(e.shiftKey&&!e.deltaX?e.deltaY:e.deltaX)*(e.deltaMode===1?16:1); if(!d||!e.shiftKey&&Math.abs(d)<=Math.abs(e.deltaY)) return;   // вниз и вверх листается страница
        e.preventDefault(); g.halt(); push(r,d);
        wheel=setTimeout(()=>{wheel=0;const s=Math.sign(d);rows.forEach(q=>q.dir=s*Math.sign(far(q,r)));g.coast(r,0)},150);
      },{passive:false});
      el.addEventListener('focusin',e=>{ const b=e.target.closest('.story'); if(!b||b.dataset.clone||!b.matches(':focus-visible')) return; g.focus=true; g.halt(); r.show(b); });
      el.addEventListener('focusout',()=>{if(g.focus){g.focus=false;g.coast(r,0)}});
      new IntersectionObserver(es=>{r.seen=es[es.length-1].isIntersecting;g.sync()}).observe(el);
    }
    rows.forEach(r=>r.start());
    all.push({sync:g.sync,pace:g.pace,reset,rows});
  }
  window.hkRowSpeed=pct=>{
    const v=Math.min(5,Math.max(0,+pct/100||0)); if(v===k) return; k=v;
    all.forEach(g=>{ g.rows.forEach(r=>{r.speed=r.base*k}); g.pace(); });
  };
  // Вернулись на экран: пауза от прошлого касания снята, ряд едет с того же места.
  addEventListener('screen',()=>all.forEach(g=>g.reset()));
  document.addEventListener('visibilitychange',()=>all.forEach(g=>g.sync()));
  if(calm.addEventListener) calm.addEventListener('change',()=>all.forEach(g=>g.sync()));
  setInterval(()=>{if(!document.hidden) all.forEach(g=>g.rows.forEach(r=>r.mark()))},10000);
})();

/* ползунок переключателей теперь в slide.js (общий с панелью); здесь только запасная заглушка */
window.segSync = window.segSync || function () {};

/* Аватарка в строках-«таблетках» (врачи, чаты): её размер = высота строки минус одинаковые отступы,
   поэтому слева, сверху и снизу промежуток всегда одинаковый, а аватарка остаётся круглой. */
(() => {
  if (!window.ResizeObserver) return;
  const fit = el => { const h = el.offsetHeight; if (h) el.style.setProperty('--avs', Math.max(56, h - 20) + 'px'); };
  const ro = new ResizeObserver(es => es.forEach(e => fit(e.target)));
  const seen = new WeakSet();
  const scan = root => root.querySelectorAll && root.querySelectorAll('.doc,.chat-item').forEach(el => { if (!seen.has(el)) { seen.add(el); ro.observe(el); } });
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches('.doc,.chat-item')) scan(n.parentNode); else scan(n); } }))).observe(document.body, { childList: true, subtree: true });
  scan(document);
})();

/* Касание по картинке открывает её на весь экран — везде: фото в чатах, постах, профилях, товарах.
   Не трогаем картинки-кнопки (аватар в списке ведёт в профиль) и мелкие значки. Ждём 280 мс: второе касание — это ❤️, а не просмотр. */
(() => {
  let wait = null;
  // Приватное (переписка, звонки, документы, фото пациентов) нельзя сохранить; фото врачей, медцентров и посты — можно.
  const isPriv = img => !!img.closest('#screen-chat,#screen-chats,.call,.priv,[data-priv],#cabDocs,#screen-personal');
  const SKIP = 'button,a,label,[data-action],[data-open-chat],[role="button"],.chat-item,.doc,.fav-row,.bottom-nav,#docView,.media-head,[data-noview],.pv,.att,.call';
  document.addEventListener('click', e => {
    const img = e.target.closest('img'); if (!img || !img.src || img.closest('#docView')) return;
    if (wait && wait.img === img) { clearTimeout(wait.t); wait = null; return; }   // двойное касание
    const r = img.getBoundingClientRect();
    if (r.width < 56 || r.height < 56) return;
    if (!img.matches('.m-photo,.post .media img') && img.closest(SKIP)) return;
    if (Date.now() < (window.hkLpMute || 0)) return;   // палец отпустили после долгого нажатия (меню сообщения)
    clearTimeout(wait && wait.t);
    wait = { img, t: setTimeout(() => { wait = null; if (window.openViewer && img.isConnected && !document.querySelector('.sheet.open')) window.openViewer({ src: img.currentSrc || img.src, cap: img.alt && !/^(Фото|Фото HealKap|)$/.test(img.alt) ? img.alt : '', priv: isPriv(img) }); }, 280) };
  }, true);
})();

/* Приватность. Запретить снимок экрана или запись экрана сайт в браузере не может: на iPhone и Android это умеют только
   отдельные приложения из App Store / Google Play. Поэтому делаем то, что возможно:
   — фото, видео и документы переписки, звонков, медицинских документов и фото пациентов нельзя сохранить долгим нажатием,
     перетащить или скопировать (фото врачей, медцентров и посты — можно);
   — когда приложение уходит в фон, экран закрывается размытием: в списке открытых приложений переписки не видно;
   — печать страницы выдаёт пустой лист. */
(() => {
  const PRIV = '#screen-chat,#screen-chats,.call,#docView.priv,.priv,[data-priv],#cabDocs,#screen-personal';
  const guard = e => { const t = e.target; if (t && t.closest && (t.matches('img,video') || t.closest('.m-doc,.voice')) && t.closest(PRIV)) e.preventDefault(); };
  document.addEventListener('contextmenu', guard, true);
  document.addEventListener('dragstart', guard, true);
  document.addEventListener('copy', e => { const s = getSelection(); const n = s && s.anchorNode; const el = n && (n.nodeType === 1 ? n : n.parentElement);
    if (el && el.closest && el.closest('#screen-chat .messages,.call')) e.preventDefault(); }, true);
  const shield = on => document.documentElement.classList.toggle('hk-shield', on);
  document.addEventListener('visibilitychange', () => shield(document.visibilityState === 'hidden'));
  addEventListener('pagehide', () => shield(true));
  addEventListener('pageshow', () => shield(false));
  addEventListener('focus', () => { if (document.visibilityState === 'visible') shield(false); });
})();
