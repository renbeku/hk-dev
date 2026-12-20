/* HealKap — защита от «сквозного» нажатия после свайпа.
   Правило для всей платформы (приложение и панель): если палец между касанием и отпусканием сдвинулся
   (потянули шторку вниз, смахнули назад, свайпнули строку или сообщение, перетащили окно звонка),
   то нажатие, которое браузер присылает после этого, не срабатывает. Иначе шторка закрывается,
   а касание попадает в кнопку, которая оказалась под пальцем (например, «Уведомления» в настройках).
   Поля ввода и ползунки не трогаем. Программные нажатия (el.click()) проходят как обычно.
   Тот же файл копируется в admin/ (build.py). */
(function () {
  'use strict';
  if (window.hkTapGuard) return;
  var MOVE = 12;          // сдвиг пальца (px), после которого касание считается свайпом, а не нажатием
  var HOLD = 450;         // сколько мс после такого отпускания гасим нажатие
  var pd = null, eatUntil = 0;
  var now = function () { return (window.performance && performance.now()) || Date.now(); };
  document.addEventListener('pointerdown', function (e) {
    eatUntil = 0;   // новое касание — прежний свайп уже не мешает
    pd = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  }, { capture: true, passive: true });
  document.addEventListener('pointermove', function (e) {
    if (!pd || e.pointerId !== pd.id || pd.moved) return;
    var dx = e.clientX - pd.x, dy = e.clientY - pd.y;
    if (dx * dx + dy * dy > MOVE * MOVE) pd.moved = true;
  }, { capture: true, passive: true });
  var up = function (e) {
    if (!pd || e.pointerId !== pd.id) return;
    if (pd.moved) eatUntil = now() + HOLD;
    pd = null;
  };
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  document.addEventListener('click', function (e) {
    if (!e.isTrusted || now() > eatUntil) return;
    var t = e.target;
    if (t && t.closest && t.closest('input, textarea, select, [contenteditable]')) return;
    eatUntil = 0;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }, true);
  window.hkTapGuard = true;
})();
