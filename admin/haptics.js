/* HealKap — тактильный отклик.
   Только Android и другие устройства с navigator.vibrate: короткие рисунки вибрации.
   На iPhone отклика нет: Safari не даёт сайтам управлять Taptic Engine, обходной приём со скрытым
   переключателем на телефонах не срабатывал, поэтому на iPhone функция и пункт «Виброотклик» в настройках убраны.
   Тот же файл копируется в admin/ (build.py), чтобы панель работала с теми же правилами. */
(function () {
  'use strict';
  if (window.hkHaptic) return;
  const KEY = 'hk_haptics';
  const enabled = () => { try { return localStorage.getItem(KEY) !== '0'; } catch (_) { return true; } };
  const ua = navigator.userAgent || '';
  const iOS = /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canVibrate = !iOS && typeof navigator.vibrate === 'function';
  if (!canVibrate) { const off = () => {}; off.enabled = () => false; off.set = () => {}; off.supported = false; window.hkHaptic = off; return; }
  // Рисунки вибрации (мс).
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
  function haptic(kind) {
    if (!enabled()) return;
    const k = KINDS[kind] || KINDS.light, now = Date.now();
    if (now - last < 35 && (kind === 'light' || kind === 'select' || !kind)) return;   // одно касание — один отклик
    last = now;
    try {
      if (canVibrate) navigator.vibrate(k.v);
    } catch (_) {}
  }
  haptic.enabled = enabled;
  haptic.set = on => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (_) {} if (on) haptic('select'); };
  haptic.supported = canVibrate;   // на iPhone пункт «Виброотклик» скрыт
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
