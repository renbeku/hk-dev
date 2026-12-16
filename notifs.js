/* Уведомления: колокольчик вверху «Сообщений». Сюда приходит всё от системы — решения модерации, записи на приём,
   тариф, блокировка, ответы на комментарии — у пациента, врача и медцентра. Красная точка с числом — непрочитанные. */
(() => {
  const btn = document.getElementById('notifBtn'), badge = document.getElementById('notifBadge');
  if (!btn) return;
  const H = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = (method, url, data) => fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined })
    .then(r => r.ok ? r.json() : Promise.reject(r.status));
  const signedIn = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch (_) { return false; } };
  const ICO = {
    profile_approved: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], registration_approved: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], verified: ['ok', 'M5 12.5l4.5 4.5L19 7.5'], account_unblocked: ['ok', 'M5 12.5l4.5 4.5L19 7.5'],
    profile_rejected: ['bad', 'M7 7l10 10M17 7L7 17'], registration_rejected: ['bad', 'M7 7l10 10M17 7L7 17'], account_blocked: ['bad', 'M7 7l10 10M17 7L7 17'], comment_hidden: ['bad', 'M7 7l10 10M17 7L7 17'], unverified: ['bad', 'M7 7l10 10M17 7L7 17'],
    appt_new: ['blue', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'], appt_moved: ['blue', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'], appt_cancelled: ['bad', 'M5 7.5h14v11.5H5zM5 11h14M9 4.5v4M15 4.5v4'],
    plan_changed: ['gold', 'M12 4l2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z'],
    comment_reply: ['blue', 'M5 6h14v9H10l-4 3.5V15H5z'],
  };
  const icon = k => { const [c, d] = ICO[k] || ['blue', 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4']; return `<span class="nf-ico ${c}"><svg viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`; };
  const ago = t => {
    const d = new Date(t), s = (Date.now() - d) / 1000;
    if (s < 60) return 'сейчас';
    if (s < 3600) return Math.floor(s / 60) + ' мин назад';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (d >= today) return 'сегодня, ' + hm;
    if (d >= today - 864e5) return 'вчера, ' + hm;
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ', ' + hm;
  };
  let unread = 0, items = [];
  const paint = () => { badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : unread || ''; btn.setAttribute('aria-label', unread ? `Уведомления: ${unread} новых` : 'Уведомления'); };
  async function count() { if (!signedIn()) { unread = 0; return paint(); } try { unread = (await api('GET', '/app/notifications/count')).unread; paint(); } catch (_) {} }
  const listHTML = () => items.length
    ? `<div class="nf-list">${items.map((n, i) => `
        <button class="nf-row${n.read ? '' : ' new'}" data-nf="${i}">${icon(n.kind)}
          <span class="nf-txt"><b>${H(n.title)}</b>${n.body ? `<small>${H(n.body)}</small>` : ''}<em>${ago(n.at)}</em></span>
        </button>`).join('')}</div>`
    : `<div class="nf-empty"><span class="nf-ico big"><svg><use href="#i-bell"/></svg></span><b>Уведомлений пока нет</b><small>Здесь появятся решения модерации, записи на приём и другие новости от HealKap</small></div>`;
  async function open() {
    if (!window.openSheet) return;
    window.openSheet('Уведомления', '<p class="sh-note">Загрузка…</p>', 'notifs');
    if (window.hkSwClear) window.hkSwClear({ tag: 'system' });   // открыли — системные уведомления с экрана телефона убираем
    try { const r = await api('GET', '/app/notifications'); items = r.items; } catch (_) { document.getElementById('shBody').innerHTML = '<p class="sh-note">Не удалось загрузить. Проверьте интернет.</p>'; return; }
    document.getElementById('shBody').innerHTML = listHTML();
    if (items.some(n => !n.read)) { api('POST', '/app/notifications/read', {}).catch(() => {}); unread = 0; paint(); }
  }
  window.hkNotifOpen = open;
  btn.addEventListener('click', open);
  // Нажатие на уведомление ведёт туда, к чему оно относится.
  document.addEventListener('click', e => {
    const row = e.target.closest('[data-nf]'); if (!row) return;
    const n = items[+row.dataset.nf]; if (!n || !n.open) return;
    document.getElementById('shClose')?.click();
    const cab = { personal: 'personal', schedule: 'schedule', appointments: 'appointments' }[n.open];
    setTimeout(() => {
      if (cab) { const b = document.querySelector(`[data-action="cab"][data-cab="${cab}"]`); if (b) b.click(); }
      else if (n.open === 'feed' && window.show) window.show('feed');
    }, 250);
  });
  addEventListener('screen', e => { if (e.detail === 'chats') count(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') count(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'hk-push') count(); });
  addEventListener('hk-role', count);
  setInterval(() => { if (document.visibilityState === 'visible') count(); }, 60000);
  addEventListener('load', count);
})();
