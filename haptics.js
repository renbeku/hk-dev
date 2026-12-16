/* HealKap — тактильный отклик.
   iPhone: Safari не даёт сайтам прямой доступ к Taptic Engine, но системный переключатель
   (<input type="checkbox" switch>, iOS 17.4+) при нажатии даёт короткий «щелчок» Taptic Engine.
   Поэтому мы держим невидимый переключатель и «нажимаем» его — так работает отклик и в браузере, и в
   приложении на экране «Домой». Срабатывает только в ответ на касание пользователя (так устроен iOS).
   Android и другие: navigator.vibrate с короткими рисунками.
   Тот же файл копируется в admin/ (build.py), чтобы панель работала с теми же правилами. */
(function () {
  'use strict';
  if (window.hkHaptic) return;
  const KEY = 'hk_haptics';
  const enabled = () => { try { return localStorage.getItem(KEY) !== '0'; } catch (_) { return true; } };
  const ua = navigator.userAgent || '';
  const iOS = /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canVibrate = !iOS && typeof navigator.vibrate === 'function';
  // Рисунки вибрации (мс) для Android и число «щелчков» Taptic Engine для iPhone.
  const KINDS = {
    light: { v: [8], t: 1 },          // обычное нажатие кнопки
    select: { v: [5], t: 1 },         // переключатель, вкладка, выбор из вариантов
    medium: { v: [16], t: 1 },        // долгое нажатие, открытие меню
    heavy: { v: [28], t: 2, gap: 40 },
    success: { v: [10, 70, 16], t: 2, gap: 110 },
    warning: { v: [18, 90, 18], t: 2, gap: 160 },
    error: { v: [22, 60, 22, 60, 30], t: 3, gap: 90 },
  };
  let last = 0;
  // Каждый раз — новый скрытый переключатель: «нажимаем» и сразу убираем. Так iOS 18+ надёжно отдаёт щелчок
  // Taptic Engine (постоянный переключатель за краем экрана iOS иногда пропускает).
  function tick() {
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.display = 'none';           // через CSSOM — не нарушает политику CSP панели
    const input = document.createElement('input');
    input.type = 'checkbox'; input.setAttribute('switch', ''); input.tabIndex = -1;
    label.append(input);
    const stop = e => e.stopPropagation();
    label.addEventListener('click', stop); input.addEventListener('click', stop); input.addEventListener('change', stop);
    (document.head || document.documentElement).append(label);
    try { label.click(); } finally { label.remove(); }
  }
  function haptic(kind) {
    if (!enabled()) return;
    const k = KINDS[kind] || KINDS.light, now = Date.now();
    if (now - last < 35 && (kind === 'light' || kind === 'select' || !kind)) return;   // одно касание — один отклик
    last = now;
    try {
      if (canVibrate) { navigator.vibrate(k.v); return; }
      if (!iOS) return;
      tick();
      for (let i = 1; i < k.t; i++) setTimeout(tick, i * (k.gap || 100));
    } catch (_) {}
  }
  haptic.enabled = enabled;
  haptic.set = on => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (_) {} if (on) haptic('select'); };
  haptic.supported = iOS || canVibrate;
  window.hkHaptic = haptic;

  // Лёгкий отклик на каждое нажатие кнопок, ссылок, вкладок и переключателей.
  // Элемент можно исключить атрибутом data-haptic="off" или задать свой вид: data-haptic="medium".
  const TAP = 'button, a[href], [role=button], [data-action], .chat-item, .doc, label, [role=tab], [role=switch], input[type=checkbox], input[type=radio], select, summary, .tg-row, .set-row, .tab, .chip, .mchip';
  document.addEventListener('click', e => {
    if (!e.isTrusted) return;
    const t = e.target.closest && e.target.closest(TAP + ', [data-haptic]');
    if (!t || t.disabled || t.getAttribute('aria-disabled') === 'true') return;
    const own = t.closest('[data-haptic]');
    if (own && own.dataset.haptic === 'off') return;
    if (own && own.dataset.haptic && KINDS[own.dataset.haptic]) return haptic(own.dataset.haptic);
    const choice = t.matches('input[type=checkbox], input[type=radio], [role=switch], [role=tab], select, .tab, .chip, .mchip') || !!t.closest('[role=tablist], [role=radiogroup], .au-seg, .tabsub, .seg');
    haptic(choice ? 'select' : 'light');
  }, true);
  // Долгое нажатие (контекстное меню) — отклик посильнее.
  document.addEventListener('contextmenu', e => { if (e.target.closest && e.target.closest('input, textarea, [contenteditable]')) return; haptic('medium'); }, true);
})();
