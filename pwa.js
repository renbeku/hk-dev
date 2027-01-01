/* Установка как приложение: сервис-воркер, подсказка установки, режим standalone */
(() => {
  const root = document.documentElement;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone()) root.classList.add('standalone');

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(reg => reg.active?.postMessage({ type: 'hk-cache-lang', lang: window.HK_LANG })).catch(() => {}));
  }

  /* быстрые действия с иконки приложения: ?go=appointments, ?go=chats, ?go=market */
  const go = new URLSearchParams(location.search).get('go');
  if (go && document.getElementById('screen-' + go)) show(go);

  /* строка «Установить приложение» в настройках */
  const row = document.getElementById('installRow');
  let deferred = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; });
  addEventListener('appinstalled', () => { deferred = null; if (row) row.hidden = true; toast('Приложение установлено'); });
  if (!row || standalone()) { if (row) row.hidden = true; return; }

  const ua = navigator.userAgent, ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const steps = list => list.map((t, i) => `
    <div class="row frost"><span class="row-ico inst-n">${i + 1}</span><span class="row-text"><b>${t[0]}</b><small>${t[1]}</small></span></div>`).join('');
  row.addEventListener('click', async () => {
    if (deferred) {
      deferred.prompt();
      await deferred.userChoice.catch(() => {});
      deferred = null;
      return;
    }
    openSheet('Установить приложение', ios
      ? `<p class="sh-note">Откройте сайт в Safari и добавьте его на экран «Домой», и он будет открываться как обычное приложение.</p>` +
        steps([['Нажмите «Поделиться»', 'Значок квадрата со стрелкой внизу экрана'], ['Выберите «На экран «Домой»»', 'Пролистайте список вниз, если не видите пункт'], ['Нажмите «Добавить»', 'Иконка HealKap появится на экране']])
      : `<p class="sh-note">Добавьте сайт на главный экран или в список приложений, и он будет открываться в отдельном окне.</p>` +
        steps([['Откройте меню браузера', 'Три точки в углу окна'], ['Выберите «Установить приложение»', 'Или «Добавить на главный экран»'], ['Подтвердите установку', 'Иконка HealKap появится среди приложений']]),
      'install');
  });
})();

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
    if (window.hkGlint) window.hkGlint(c.glint); // сила бликов на обводке стекла (ползунок «Блики» в панели)
    try { localStorage.setItem('hk_row_speed', String(c.rowSpeed ?? 100)); } catch (_) {}
    if (window.hkRowSpeed) window.hkRowSpeed(c.rowSpeed ?? 100); // скорость бегущих строк (ползунок в панели)
    if (window.hkScrimPct) window.hkScrimPct(c.scrim); // затемнение фона: число — вручную, null — авто по яркости фото
    theme = c.theme || {}; show();
  }).catch(() => {});
})();

/* Push-уведомления: переключатель «Уведомления на этот телефон» в «Настройках уведомлений» (строки в «Настройках» больше нет). На iPhone работают в приложении, добавленном на экран «Домой» (iOS 16.4+).
   Разрешение браузер спрашивает только после нажатия, поэтому включение — по кнопке; дальше подписка обновляется сама после входа. */
(() => {
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const signedIn = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch (_) { return false; } };
  const api = (url, body) => fetch('/api' + url, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const keyBytes = k => { const s = atob(k.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((k.length + 3) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); };
  // Переключатель «Уведомления на этот телефон» в «Настройках уведомлений» («Настройки», «Уведомления»).
  const show = (t, on) => {
    const r2 = document.getElementById('nsPush');
    // Как в iOS: уведомления на телефон выключены — список видов уведомлений сворачивается.
    if (r2) { r2.closest('.ns')?.classList.toggle('push-off', !on); r2.setAttribute('aria-checked', !!on); r2.querySelector('.switch')?.classList.toggle('on', !!on); const v = r2.querySelector('.ns-val'); if (v) v.textContent = t || ''; }
  };
  async function state() {
    if (!document.getElementById('nsPush')) return;
    if (!supported()) return show(ios && !standalone() ? 'Нужна установка' : 'Недоступны');
    if (Notification.permission === 'denied') return show('Запрещены');
    const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription();
    show('', !!(sub && Notification.permission === 'granted'));
  }
  let endpoint = null, off = null;   // уведомления этого устройства; off: отвязка при выходе ещё идёт
  async function subscribe(ask) {
    await off;
    if (!supported() || !signedIn()) return false;
    if (Notification.permission !== 'granted') { if (!ask) return false; if (await Notification.requestPermission() !== 'granted') return false; }
    const r = await api('/public/push-key'); const key = r.ok ? (await r.json()).key : null; if (!key) return false;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    endpoint = sub.endpoint; const j = sub.toJSON(); return (await api('/app/push/subscribe', { endpoint: j.endpoint, keys: j.keys })).ok;
  }
  window.hkPushSync = () => subscribe(false).then(state).catch(() => {}); // после входа: тихо привязать устройство к аккаунту
  /* Уведомления включены по умолчанию у всех ролей. Разрешение браузер даёт только в ответ на нажатие, поэтому спрашиваем
     в момент нажатия «Войти» / «Зарегистрироваться», а у уже вошедших — при первом касании после установки приложения.
     Спрашиваем один раз; выключить можно в «Уведомлениях» → настройки уведомлений. */
  const ASKED = 'hk_push_asked';
  window.hkPushAsk = () => {
    try {
      if (!supported() || Notification.permission !== 'default' || localStorage.getItem(ASKED)) return;
      localStorage.setItem(ASKED, '1');
      const pr = Notification.requestPermission(); // вызывается прямо в обработчике нажатия
      if (pr && pr.then) pr.then(p => { if (p === 'granted' && window.hkPushSync) setTimeout(window.hkPushSync, 1500); }).catch(() => {});
    } catch (_) {}
  };
  const firstTap = () => { document.removeEventListener('pointerup', firstTap, true); if (signedIn()) window.hkPushAsk(); };
  document.addEventListener('pointerup', firstTap, true);
  window.hkPushOff = async () => { try { const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); if (sub) { await api('/app/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); } } catch (_) {} state(); };
  /* Выход из аккаунта: адрес уведомлений возвращаем сразу, он уходит вместе с запросом выхода, а подписку на устройстве снимаем следом. */
  window.hkPushForget = () => {
    const was = endpoint; endpoint = null;
    off = (async () => { const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); })().catch(() => {}).finally(() => { off = null; });
    return was;
  };
  window.hkPushGone = () => off;
  window.hkPushState = () => state().catch(() => {});
  window.hkPushToggle = async () => {
    if (!supported()) {
      if (ios && !standalone()) return openSheet('Уведомления', '<p class="sh-note">На iPhone уведомления приходят в приложение HealKap на экране «Домой». Добавьте его: «Поделиться» → «На экран «Домой»», откройте с иконки и включите уведомления здесь.</p>', 'push');
      return toast('Этот браузер не поддерживает уведомления');
    }
    if (Notification.permission === 'denied') return toast(ios ? 'Разрешите уведомления: Настройки iPhone → HealKap → Уведомления' : 'Разрешите уведомления в настройках браузера для этого сайта');
    const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') { show('', false); await window.hkPushOff(); return toast('Уведомления выключены'); }
    show('', true);
    try { toast(await subscribe(true) ? 'Уведомления включены' : 'Не удалось включить уведомления'); } catch (_) { toast('Не удалось включить уведомления'); }
    state();
  };
  addEventListener('load', () => { state(); if (signedIn()) window.hkPushSync(); });
})();

