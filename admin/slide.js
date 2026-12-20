/* HealKap — плавные переключатели во всей платформе (приложение и панель).
   В группах «выбери один» (Предстоящие / Прошедшие, Все / Рентген / Фото / Файлы, вкладки разделов панели и т. п.)
   выбранный пункт отмечает одна синяя обводка-ползунок. При переключении она плавно переезжает к новому пункту
   и меняет ширину, а не перескакивает. Если группа перерисована целиком (панель рисует страницу заново),
   ползунок стартует с прежнего места и доезжает до нового.
   Группа подключается строкой в GROUPS: [селектор группы, селектор пункта, класс выбранного].
   Тот же файл копируется в admin/ (build.py). */
(function () {
  'use strict';
  if (window.hkSlide) return;
  var GROUPS = [
    // приложение
    ['#apptSeg', '.seg-btn', 'on'],
    ['#schSeg', '.seg-btn', 'on'],
    ['#slSeg', '.seg-btn', 'on'],
    ['.mf-kind', 'button', 'on'],
    ['#cabDocChips', '.chip', 'on'],
    ['#docChips', '.chip', 'on'],
    ['#specChips', '.chip', 'on'],
    ['.au-seg', 'button', 'on'],
    // панель
    ['.tabsub', '.chip', 'on'],
    ['.tabsub', 'button', 'on'],
    ['.shell > .side nav.tabs', 'button', 'on']   // боковое меню панели на широком экране
  ];
  var last = {};                 // прежнее место ползунка по ключу группы — для перерисованных групп
  var keyOf = function (g, i) { return g.id ? '#' + g.id : 'g' + i + ':' + (g.classList[0] || '') + (g.classList.contains('pages') ? '.pages' : ''); };
  function sync(g, def, i, instant) {
    var items = g.querySelectorAll(':scope > ' + def[1] + ', :scope > * > ' + def[1]);
    var on = null;
    for (var k = 0; k < items.length; k++) if (items[k].classList.contains(def[2])) { on = items[k]; break; }
    var ind = g.querySelector(':scope > .hk-ind');
    if (!on || !on.offsetWidth) { if (ind) ind.style.opacity = '0'; return; }
    if (getComputedStyle(g).position === 'static') g.style.position = 'relative';
    g.classList.add('hk-slide');
    var x = on.offsetLeft, y = on.offsetTop, w = on.offsetWidth, h = on.offsetHeight;
    if (on.offsetParent !== g) {   // пункт внутри обёртки — считаем от группы
      var gr = g.getBoundingClientRect(), r = on.getBoundingClientRect();
      x = r.left - gr.left + g.scrollLeft; y = r.top - gr.top + g.scrollTop; w = r.width; h = r.height;
    }
    var key = keyOf(g, i), fresh = !ind;
    if (fresh) {
      ind = document.createElement('i'); ind.className = 'hk-ind'; ind.setAttribute('aria-hidden', 'true');
      g.insertBefore(ind, g.firstChild);
    }
    var pos = 'translate(' + x + 'px,' + y + 'px)';
    if (fresh || instant || ind.style.opacity === '0') {
      var from = !instant && last[key];
      ind.style.transition = 'none';
      ind.style.width = (from ? from.w : w) + 'px'; ind.style.height = (from ? from.h : h) + 'px';
      ind.style.transform = from ? 'translate(' + from.x + 'px,' + from.y + 'px)' : pos;
      ind.style.opacity = '1';
      void ind.offsetWidth; ind.style.transition = '';
    }
    ind.style.width = w + 'px'; ind.style.height = h + 'px'; ind.style.transform = pos;
    last[key] = { x: x, y: y, w: w, h: h };
  }
  function all(instant) {
    GROUPS.forEach(function (def, i) {
      document.querySelectorAll(def[0]).forEach(function (g) { sync(g, def, i, instant); });
    });
  }
  var raf = 0;
  var later = function () { if (!raf) raf = requestAnimationFrame(function () { raf = 0; all(false); }); };
  var sel = GROUPS.map(function (d) { return d[0]; }).join(',');
  new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var t = list[i].target;
      if (t.nodeType === 1 && (t.matches(sel) || t.closest(sel)) && !(list[i].type === 'attributes' && t.classList.contains('hk-ind'))) { later(); return; }
      if (list[i].type === 'childList') {
        var added = list[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType === 1 && (n.matches(sel) || n.querySelector(sel))) { later(); return; }
        }
      }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
  addEventListener('resize', function () { all(true); });
  document.addEventListener('DOMContentLoaded', function () { all(true); });
  window.hkSlide = all;
  // прежняя функция приложения — теперь всё делает этот файл
  window.segSync = function () { later(); };
})();
