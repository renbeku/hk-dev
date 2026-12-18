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

/* Тени: на всех экранах платформы (приложение, панель, публичные страницы) нет теней — ни у блоков и кнопок,
   ни у текста, ни у картинок. Остаются только тонкие рамки (внутренние и нулевые без размытия). */
(function () {
  var done = new WeakSet();
  function parts(v) { var out = [], d = 0, cur = ''; for (var i = 0; i < v.length; i++) { var c = v[i]; if (c === '(') d++; if (c === ')') d--; if (c === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += c; } if (cur.trim()) out.push(cur.trim()); return out; }
  function keep(p) {
    if (/\binset\b/.test(p)) return true;
    var n = (p.replace(/rgba?\([^)]*\)|hsla?\([^)]*\)|var\([^)]*\)|#[0-9a-f]+/gi, ' ').match(/-?[\d.]+(px|rem|em)?/gi) || []).map(parseFloat);
    return n.length >= 3 && n[0] === 0 && n[1] === 0 && n[2] === 0; // рамка без смещения и размытия
  }
  function fix(st) {
    ['box-shadow', '-webkit-box-shadow'].forEach(function (k) {
      var v = st.getPropertyValue(k); if (!v || v === 'none' || /var\(--/.test(v) && !/,/.test(v)) return;
      var kept = parts(v).filter(keep); if (kept.length !== parts(v).length) st.setProperty(k, kept.length ? kept.join(', ') : 'none', st.getPropertyPriority(k));
    });
    var t = st.getPropertyValue('text-shadow'); if (t && t !== 'none') st.setProperty('text-shadow', 'none', st.getPropertyPriority('text-shadow'));
    ['filter', '-webkit-filter'].forEach(function (k) {
      var f = st.getPropertyValue(k); if (!f || !/drop-shadow\(/.test(f)) return;
      var r = f.replace(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g, '').trim(); st.setProperty(k, r || 'none', st.getPropertyPriority(k));
    });
    // Переменные с тенями (--pm-shadow, --card-shadow и т. п.): внешние части убираем.
    for (var i = 0; i < st.length; i++) { var name = st[i]; if (name.indexOf('--') !== 0 || !/shadow/.test(name)) continue;
      var vv = st.getPropertyValue(name).trim(); if (!vv || vv === 'none') continue;
      var kk = parts(vv).filter(keep); st.setProperty(name, kk.length ? kk.join(', ') : '0 0 0 0 transparent', st.getPropertyPriority(name)); }
  }
  function walk(rules) { for (var i = 0; i < rules.length; i++) { var r = rules[i]; if (r.cssRules) walk(r.cssRules); if (r.style && !done.has(r)) { done.add(r); fix(r.style); } } }
  function run() { for (var i = 0; i < document.styleSheets.length; i++) { var rr; try { rr = document.styleSheets[i].cssRules; } catch (_) { continue; } if (rr) walk(rr); } }
  window.hkNoShadow = run;
  run();
  document.addEventListener('DOMContentLoaded', run);
  window.addEventListener('load', run);
})();

/* Дневная и ночная тема — по фону, который поставил суперадмин: светлый фон → дневная (светлые блоки, тёмный текст),
   тёмный фон → ночная. Яркость фона считается по уменьшенной копии картинки. Тема запоминается на устройстве,
   чтобы при запуске сразу показать нужную. */
(function () {
  var root = document.documentElement, KEY = 'hk_theme';
  function set(light) { root.classList.toggle('hk-light', !!light); try { light ? localStorage.setItem(KEY, 'light') : localStorage.removeItem(KEY); } catch (_) {} }
  function hexLum(c) {
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(c); if (!m) return null; var h = m[1]; if (h.length === 3) h = h.replace(/./g, '$&$&');
    var n = parseInt(h, 16); return (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255;
  }
  function theme(v) {
    v = String(v || '').trim();
    if (!v) return set(false);
    var l = hexLum(v); if (l !== null) return set(l > 0.6);
    var u = /url\(["']?([^"')]+)["']?\)/.exec(v), src = u ? u[1] : (/^\/api\/public\/background\//.test(v) ? v : null);
    if (!src) return set(false);
    var im = new Image();
    im.onload = function () {
      try {
        var c = document.createElement('canvas'); c.width = c.height = 24; var x = c.getContext('2d'); x.drawImage(im, 0, 0, 24, 24);
        var d = x.getImageData(0, 0, 24, 24).data, s = 0; for (var i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        set(s / (d.length / 4) / 255 > 0.6);
      } catch (_) {}
    };
    im.src = src;
  }
  window.hkTheme = theme;
  try { if (localStorage.getItem(KEY) === 'light') root.classList.add('hk-light'); } catch (_) {}
})();
