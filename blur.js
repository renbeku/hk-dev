/* Размытие и затемнение блоков, кнопок и окон на всех страницах платформы. Силу задаёт суперадмин ползунком в панели
   («Настройки» → «Размытие»), сервер отдаёт её в /api/public/config (поле blur, 0–40 px).
   0 — глянец: глобальное правило в стилях снимает размытие (класса hk-blur нет).
   1–40 — у всех правил стилей, где есть размытие, сила заменяется на выбранную; прежнее значение запоминается.
   Последнее значение хранится на устройстве, чтобы при запуске сразу показать нужный вид. */
(function () {
  var KEY = 'hk_blur', orig = new WeakMap();
  function walk(rules, px) {
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.cssRules) walk(r.cssRules, px);
      if (!r.style) continue;
      var o = orig.get(r);
      if (!o) {
        o = {};
        ['backdrop-filter', '-webkit-backdrop-filter'].forEach(function (p) {
          var v = r.style.getPropertyValue(p);
          if (v && /blur\(/.test(v)) o[p] = [v, r.style.getPropertyPriority(p)];
        });
        orig.set(r, o);
      }
      for (var p in o) r.style.setProperty(p, px > 0 ? o[p][0].replace(/blur\([^)]*\)/g, 'blur(' + px + 'px)') : o[p][0], o[p][1]);
    }
  }
  function apply(px) {
    px = Math.max(0, Math.min(40, Math.round(Number(px) || 0)));
    document.documentElement.classList.toggle('hk-blur', px > 0);
    for (var i = 0; i < document.styleSheets.length; i++) {
      var rules; try { rules = document.styleSheets[i].cssRules; } catch (_) { continue; }
      if (rules) walk(rules, px);
    }
    try { px ? localStorage.setItem(KEY, String(px)) : localStorage.removeItem(KEY); } catch (_) {}
    return px;
  }
  window.hkBlur = apply;
  try { var v = Number(localStorage.getItem(KEY)); if (v > 0) apply(v); } catch (_) {}
  /* Затемнение блоков (ползунок «Затемнение» в панели, поле dim в /api/public/config, 0–100 %, по умолчанию 58 %).
     Все тёмные заливки блоков, меню, окон и кнопок считаются от переменной --pm-a. */
  function dim(pct) {
    pct = Number(pct); if (!(pct >= 0)) pct = 58; pct = Math.min(100, Math.round(pct));
    document.documentElement.style.setProperty('--pm-a', String(pct / 100));
    try { pct === 58 ? localStorage.removeItem('hk_dim') : localStorage.setItem('hk_dim', String(pct)); } catch (_) {}
    return pct;
  }
  window.hkDim = dim;
  try { var d = localStorage.getItem('hk_dim'); if (d !== null) dim(d); } catch (_) {}
})();
