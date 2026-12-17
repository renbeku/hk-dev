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
  // Каждое уведомление можно смахнуть влево (как на iOS): за ним кнопка «Удалить», длинный свайп удаляет сразу.
  const listHTML = () => items.length
    ? `<div class="nf-list">${items.map((n, i) => `
        <div class="nf-item" data-nf-item="${H(n.id)}">
          <button class="nf-del" data-nf-del="${H(n.id)}" tabindex="-1" aria-label="Удалить уведомление"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Удалить</span></button>
          <button class="nf-row${n.read ? '' : ' new'}" data-nf="${i}">${icon(n.kind)}
            <span class="nf-txt"><b>${H(n.title)}</b>${n.body ? `<small>${H(n.body)}</small>` : ''}<em>${ago(n.at)}</em></span>
          </button>
        </div>`).join('')}</div>`
    : `<div class="nf-empty"><span class="nf-ico big"><svg><use href="#i-bell"/></svg></span><b>Уведомлений пока нет</b><small>Здесь появятся решения модерации, записи на приём и другие новости от HealKap</small></div>`;
  async function open() {
    if (!window.openSheet) return;
    window.openSheet('Уведомления', '<p class="sh-note">Загрузка…</p>', 'notifs');
    if (window.hkSwClear) window.hkSwClear({ tag: 'system' });   // открыли — системные уведомления с экрана телефона убираем
    try { const r = await api('GET', '/app/notifications'); items = r.items; } catch (_) { document.getElementById('shBody').innerHTML = '<p class="sh-note">Не удалось загрузить. Проверьте интернет.</p>'; return; }
    render();
    if (items.some(n => !n.read)) { api('POST', '/app/notifications/read', {}).catch(() => {}); unread = 0; paint(); }
  }
  const clearBtn = document.getElementById('shClear');
  function render() {
    const body = document.getElementById('shBody');
    if (!body) return;
    body.innerHTML = listHTML();
    if (clearBtn) clearBtn.hidden = !items.length;
  }
  // Удалить уведомления: ids — выбранные, без ids — все. Список обновляется сразу, сервер — следом.
  async function remove(ids) {
    const all = !ids;
    const gone = new Set(all ? items.map(n => n.id) : ids);
    const rows = [...document.querySelectorAll('[data-nf-item]')].filter(el => gone.has(el.dataset.nfItem));
    rows.forEach((el, k) => { el.style.transitionDelay = all ? Math.min(k * 35, 300) + 'ms' : ''; el.classList.add('gone'); });
    const keep = items;
    items = items.filter(n => !gone.has(n.id));
    setTimeout(render, rows.length ? 280 + (all ? Math.min(rows.length * 35, 300) : 0) : 0);
    try { await api('POST', '/app/notifications/delete', all ? {} : { ids: [...gone] }); }
    catch (_) { items = keep; render(); window.toast && window.toast('Не удалось очистить. Проверьте интернет.'); }
    count();
  }
  if (clearBtn) clearBtn.addEventListener('click', () => { if (items.length) remove(); });

  // Свайп справа налево по уведомлению.
  const OPEN_X = 92;            // ширина кнопки «Удалить»
  let drag = null, opened = null, swiped = false;
  const rowOf = el => el && el.closest('[data-nf-item]');
  const setX = (item, x, anim) => {
    const row = item.querySelector('.nf-row');
    row.style.transition = anim ? 'transform .28s cubic-bezier(.2,.8,.2,1)' : 'none';
    row.style.transform = x ? `translateX(${x}px)` : '';
    item.classList.toggle('swiping', x < 0);
    item.style.setProperty('--nf-x', Math.min(1, -x / OPEN_X));
    item.style.setProperty('--nf-w', Math.max(0, -x - 8) + 'px');   // красная кнопка — только в открывшейся полосе
    item.classList.toggle('anim', !!anim);
  };
  const closeOpened = () => { if (opened) { setX(opened, 0, true); opened = null; } };
  document.addEventListener('pointerdown', e => {
    const item = rowOf(e.target);
    if (opened && opened !== item) closeOpened();
    if (!item || e.target.closest('[data-nf-del]')) return;
    drag = { item, x0: e.clientX, y0: e.clientY, base: opened === item ? -OPEN_X : 0, dx: 0, on: false, id: e.pointerId };
  });
  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }   // это прокрутка списка
      if (Math.abs(dx) < 8) return;
      drag.on = true;
    }
    const w = drag.item.offsetWidth;
    let x = Math.min(0, drag.base + dx);
    if (x < -w * 0.9) x = -w * 0.9;
    drag.dx = x; setX(drag.item, x, false);
  });
  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const { item, on, dx } = drag; drag = null;
    if (!on) return;
    swiped = true; setTimeout(() => { swiped = false; }, 50);
    const w = item.offsetWidth;
    if (dx < -w * 0.5) { setX(item, -w, true); opened = null; remove([item.dataset.nfItem]); try { navigator.vibrate && navigator.vibrate(8); } catch (_) {} }
    else if (dx < -OPEN_X / 2) { setX(item, -OPEN_X, true); opened = item; }
    else { setX(item, 0, true); if (opened === item) opened = null; }
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  document.addEventListener('click', e => {
    const del = e.target.closest('[data-nf-del]');
    if (del) { e.stopPropagation(); opened = null; remove([del.dataset.nfDel]); return; }
    if (swiped && rowOf(e.target)) { e.stopPropagation(); e.preventDefault(); return; }
    if (opened && rowOf(e.target) === opened) { e.stopPropagation(); e.preventDefault(); closeOpened(); }
  }, true);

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
