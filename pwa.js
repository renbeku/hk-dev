if (window.navigator.standalone || matchMedia("(display-mode: standalone)").matches) document.documentElement.classList.add("standalone");
/* Установка как приложение: сервис-воркер, подсказка установки, режим standalone */
(() => {
  const root = document.documentElement;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone()) root.classList.add('standalone');

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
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
      ? `<p class="sh-note">Откройте сайт в Safari и добавьте его на экран «Домой» — он будет открываться как обычное приложение.</p>` +
        steps([['Нажмите «Поделиться»', 'Значок квадрата со стрелкой внизу экрана'], ['Выберите «На экран «Домой»»', 'Пролистайте список вниз, если не видите пункт'], ['Нажмите «Добавить»', 'Иконка HealKap появится на экране']])
      : `<p class="sh-note">Добавьте сайт на главный экран или в список приложений — он будет открываться в отдельном окне.</p>` +
        steps([['Откройте меню браузера', 'Три точки в углу окна'], ['Выберите «Установить приложение»', 'Или «Добавить на главный экран»'], ['Подтвердите установку', 'Иконка HealKap появится среди приложений']]),
      'install');
  });
})();

/* Фон платформы: его меняет GARANT в панели («Настройки» → «Фон платформы»). Новый фон заменяет прежнюю картинку
   во всех слоях (переменная --platform-bg и класс platform-bg на <html>), а не ложится поверх неё.
   Последний фон запоминается на устройстве, чтобы при следующем запуске сразу показать его, без мелькания прежнего. */
(() => {
  const root = document.documentElement, KEY = 'hk_platform_bg';
  const BG_URL = /^\/api\/public\/background\/[0-9a-f-]{36}$/, COLOR = /^#[0-9a-f]{3,8}$/i;
  const set = (v) => {
    if (v) { root.style.setProperty('--platform-bg', v); root.classList.add('platform-bg'); }
    else { root.style.removeProperty('--platform-bg'); root.classList.remove('platform-bg'); }
    try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (_) {}
  };
  try { const v = localStorage.getItem(KEY); if (v) { root.style.setProperty('--platform-bg', v); root.classList.add('platform-bg'); } } catch (_) {}
  fetch('/api/public/config', { credentials: 'omit' }).then((r) => (r.ok ? r.json() : null)).then((c) => {
    if (!c) return; // сервер не ответил: остаётся то, что было
    const t = c.theme && c.theme.night; // оформление тёмное — берём ночной вариант
    // Картинку сначала загружаем: если она не открылась (удалена, нет сети), остаётся стандартный фон, а не прозрачный экран.
    if (t && t.type === 'image' && BG_URL.test(t.value)) { const im = new Image(); im.onload = () => set(`url("${t.value}") center top/cover no-repeat`); im.onerror = () => set(null); im.src = t.value; }
    else if (t && t.type === 'color' && COLOR.test(t.value) && t.value.toLowerCase() !== '#0b1220') set(t.value); // #0b1220 — значение по умолчанию
    else set(null);
  }).catch(() => {});
})();
