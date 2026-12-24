/* Служба панели: только push уведомления (новые заявки, жалобы и т. п.), даже когда панель закрыта.
   Файлы панели не кэшируются — панель всегда открывается свежей. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  const open = /^[a-z]+(:[a-z]+)?$/.test(d.open || '') ? d.open : 'home';
  e.waitUntil(self.registration.showNotification(d.title || 'HealKap', {
    body: d.body || '', tag: d.tag || 'panel', renotify: true,
    icon: 'assets/icon-192.png?v=3', badge: 'assets/icon-192.png?v=3', data: { open }, timestamp: Date.now(),
  }));
});
/* Нажатие: открываем панель (или переходим в уже открытую) сразу на нужной странице. */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const open = (e.notification.data && e.notification.data.open) || 'home';
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = list.find(w => new URL(w.url).pathname.startsWith(new URL(self.registration.scope).pathname));
    if (c) { await c.focus(); c.postMessage({ type: 'hk-open', open }); return; }
    await self.clients.openWindow(self.registration.scope + '?open=' + encodeURIComponent(open));
  })());
});
