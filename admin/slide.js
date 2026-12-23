/* HealKap — плавные переключатели во всей платформе (приложение и панель).
   В группах «выбери один» (Предстоящие / Прошедшие, Все / Рентген / Фото / Файлы, вкладки разделов панели и т. п.)
   выбранный пункт отмечает синяя обводка. Она не бегает: при переключении на старом пункте плавно гаснет,
   на новом плавно загорается. Если группа перерисована целиком (панель рисует страницу заново),
   на прежнем месте гаснет копия старой обводки.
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
  // Кольцо на месте: размер и положение без анимации.
  function place(ind, p) { if (ind._p && ind._p.x === p.x && ind._p.y === p.y && ind._p.w === p.w && ind._p.h === p.h) return; ind.style.width = p.w + 'px'; ind.style.height = p.h + 'px'; ind.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px)'; }
  function ring(g, p, on) {
    var ind = document.createElement('i'); ind.className = 'hk-ind'; ind.setAttribute('aria-hidden', 'true');
    place(ind, p); ind.style.opacity = on ? '1' : '0'; g.insertBefore(ind, g.firstChild); return ind;
  }
  // Старое кольцо плавно гаснет и убирается.
  function fadeOut(ind) {
    ind.classList.add('out'); ind.style.opacity = '0';
    setTimeout(function () { if (ind.parentNode) ind.parentNode.removeChild(ind); }, 400);
  }
  // Новое кольцо плавно загорается.
  function fadeIn(ind) { void ind.offsetWidth; ind.style.opacity = '1'; }
  var same = function (a, b) { return Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2; };
  function sync(g, def, i, instant) {
    var items = g.querySelectorAll(':scope > ' + def[1] + ', :scope > * > ' + def[1]);
    var on = null;
    for (var k = 0; k < items.length; k++) if (items[k].classList.contains(def[2])) { on = items[k]; break; }
    var ind = g.querySelector(':scope > .hk-ind:not(.out)');
    if (!on || !on.offsetWidth) { if (ind) fadeOut(ind); return; }
    // класс ставим, только если его нет: повторный add всё равно меняет атрибут, наблюдатель ниже будит себя снова,
    // и переключатели пересчитывались каждый кадр, даже когда на экране ничего не происходит
    if (!g.classList.contains('hk-slide')) { if (getComputedStyle(g).position === 'static') g.style.position = 'relative'; g.classList.add('hk-slide'); }
    var x = on.offsetLeft, y = on.offsetTop, w = on.offsetWidth, h = on.offsetHeight;
    if (on.offsetParent !== g) {   // пункт внутри обёртки — считаем от группы
      var gr = g.getBoundingClientRect(), r = on.getBoundingClientRect();
      x = r.left - gr.left + g.scrollLeft; y = r.top - gr.top + g.scrollTop; w = r.width; h = r.height;
    }
    var p = { x: x, y: y, w: w, h: h }, key = keyOf(g, i);
    if (ind) {
      if (instant || same(ind._p, p)) { place(ind, p); ind._p = p; }          // тот же пункт: только размер
      else { fadeOut(ind); var n = ring(g, p, false); n._p = p; fadeIn(n); }  // другой пункт: старое гаснет, новое загорается
    } else {
      var from = !instant && last[key];
      if (from && !same(from, p)) { var ghost = ring(g, from, true); ghost._p = from; fadeOut(ghost); var m = ring(g, p, false); m._p = p; fadeIn(m); }
      else { var f = ring(g, p, true); f._p = p; }
    }
    last[key] = p;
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
