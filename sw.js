/* HealKap — сервис-воркер: работает офлайн, но код всегда берёт свежим из сети */
const SHELL = 'hk-shell-v424', RUNTIME = 'hk-runtime-v3';
const FILES = ['./', 'index.html', 'style.css', 'liquid.css', 'figma.css', 'responsive.css', 'crop.css', 'i18n-run.js', 'i18n-en.js', 'boot.js', 'phonecc.js', 'crop.js', 'app.js', 'e2ee.js', 'messenger.js', 'cabinet.js', 'mypage.js', 'sheets.js', 'schedule.js', 'notifs.js', 'seller.js', 'posts.js', 'subs.js', 'coins.js', 'legal.js', 'readonly.js', 'auth.js', 'liquid.js', 'pwa.js', 'blur.js', 'maint.js', 'haptics.js', 'callsound.js', 'tapguard.js', 'slide.js',
  'assets/healkap.webmanifest', 'assets/icons/heart-192.png', 'assets/icons/heart-512.png', 'assets/icons/logo.svg', 'assets/icons/heart-live.webp', 'assets/icons/heart-line.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(FILES.map(f => c.add(f).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL && k !== RUNTIME).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const isCode = u => /\.(html|css|js|webmanifest)$/.test(u.pathname) || u.pathname.endsWith('/');
async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
  }
}
async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName), hit = await cache.match(req);
  const net = fetch(req).then(res => { if (res.ok || res.type === 'opaque') cache.put(req, res.clone()); return res; }).catch(() => hit);
  return hit || net;
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    if (u.pathname.includes('/api/')) return; // ответы API (приложения и панели) не кэшируем: личные данные и всегда свежие
    if (req.mode === 'navigate' && !/^\/(index\.html|me|dr)?$/.test(u.pathname)) return; // публичные страницы /ник и панель — мимо приложения
    // Только файлы самого приложения (корень сайта и /assets/). Панель (/garant/, /master/) и публичные страницы (/p/app/)
    // этот сервис-воркер не трогает: файлы панели не кэшируются, у публичных страниц свои стили.
    if (!/^\/([^/]*|assets\/.*)$/.test(u.pathname)) return;
    e.respondWith(req.mode === 'navigate' || isCode(u) ? networkFirst(req, SHELL) : staleWhileRevalidate(req, RUNTIME));
  }
});

/* Push-уведомления от HealKap: приходят, даже когда приложение закрыто. Текст зашифрован для этого устройства. */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  const open = /^(feed|call|notifications|personal|schedule|appointments|orders|sales|myproducts|myposts|mypage|diplomas|profile|subscription|coins)$/.test(d.open || '') || /^(chat:[0-9a-f-]{36}|post:[0-9a-f-]{36}(:[0-9a-f-]{36})?)$/.test(d.open || '') ? d.open : 'hk';
  // Как в iMessage со скрытым текстом: имя (или «HealKap»), под ним «1 сообщение HealKap» / «1 уведомление HealKap».
  // Push от суперадмина (kind admin) показывает свой заголовок и текст целиком.
  // Уведомления одного чата (и все системные) собираются в одно, счётчик растёт: «3 сообщения HealKap».
  const icon = typeof d.icon === 'string' && /^\/api\/app\/(profile-media|user-avatar)\//.test(d.icon) ? d.icon : 'assets/icons/heart-192.png';
  const word = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c;
  // Язык человека приходит в самом push (d.lang); без него русский.
  const count = (n, kind) => d.lang === 'en' ? `${n} HealKap ${kind === 'chat' ? 'message' : 'notification'}${n === 1 ? '' : 's'}`
    : d.lang === 'hy' ? `${n} HealKap ${kind === 'chat' ? 'հաղորդագրություն' : 'ծանուցում'}`
    : `${n} ${kind === 'chat' ? word(n, 'сообщение', 'сообщения', 'сообщений') : word(n, 'уведомление', 'уведомления', 'уведомлений')} HealKap`;
  const grouped = d.kind === 'chat' || d.kind === 'system';
  const tag = grouped ? (d.group || d.tag || 'hk') : (d.tag || 'hk');
  const jobs = [self.registration.getNotifications({ tag }).catch(() => []).then(prev => {
    const n = grouped ? ((prev[0] && prev[0].data && prev[0].data.count) || 0) + 1 : 1;
    const body = grouped ? count(n, d.kind) : d.body || ({ en: 'New message', hy: 'Նոր հաղորդագրություն' }[d.lang] || 'Новое сообщение');
    return self.registration.showNotification(d.title || 'HealKap', {
      body, tag, renotify: true, requireInteraction: open === 'call',
      icon, badge: 'assets/icons/heart-192.png', data: { open, count: n }, timestamp: Date.now(),
    });
  })];
  // Уведомление дошло до телефона — у отправителя две серые галочки «Доставлено».
  if (d.kind === 'chat' && open !== 'hk') jobs.push(fetch('/api/app/chats/delivered', { method: 'POST', credentials: 'include', headers: { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: '{}' }).catch(() => {}));
  e.waitUntil(Promise.all(jobs));
});
/* Открыли переписку — её уведомления больше не нужны. */
self.addEventListener('message', e => {
  const m = e.data || {};
  // On the first visit, the selected dictionary may have loaded before this worker
  // took control. Cache it explicitly; avoid pulling all 25 languages onto the phone.
  if (m.type === 'hk-cache-lang' && /^(af|ar|az|be|bg|cs|de|el|en|es|fr|he|hy|it|ka|kk|nl|pl|pt|ro|sq|sr|tr|uk|uz)$/.test(m.lang || '')) {
    e.waitUntil(caches.open(SHELL).then(c => c.add('i18n-' + m.lang + '.js')).catch(() => {}));
  }
  if (m.type === 'hk-clear' && /^(chat-hk|system)$/.test(m.tag || ''))
    e.waitUntil(self.registration.getNotifications({ tag: m.tag }).then(list => list.forEach(n => n.close())));
  if (m.type === 'hk-clear' && /^chat:[0-9a-f-]{36}$/.test(m.open || ''))
    e.waitUntil(self.registration.getNotifications().then(list => list.forEach(n => { if (n.data && n.data.open === m.open) n.close(); })));
});
/* Нажатие на уведомление: открываем приложение (или переходим в уже открытое) сразу в чат HealKap или ленту. */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const open = (e.notification.data && e.notification.data.open) || 'hk';
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = list.find(w => new URL(w.url).origin === location.origin && /^\/(index\.html)?$/.test(new URL(w.url).pathname));
    if (c) { await c.focus(); c.postMessage({ type: 'hk-open', open }); return; }
    await self.clients.openWindow('./?open=' + open);
  })());
});
