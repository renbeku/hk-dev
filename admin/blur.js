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
        var names = ['backdrop-filter', '-webkit-backdrop-filter'];
        // переменные с размытием (например --card-blur у карточек) — тоже, иначе такие блоки всегда размыты сильнее выбранного
        for (var k = 0; k < r.style.length; k++) if (r.style[k].indexOf('--') === 0 && /blur/.test(r.style[k])) names.push(r.style[k]);
        names.forEach(function (p) {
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

/* Одна тема на всей платформе — тёмная, в стиле настроек iPhone: чёрный фон, тёмно-серые блоки #1c1c1e, белый текст.
   Дневной темы и выбора темы нет. Класс hk-light не ставится никогда; прежний выбор на устройстве стирается. */
(function () {
  var root = document.documentElement;
  root.classList.add('hk-ios'); root.classList.remove('hk-light');
  var tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.setAttribute('content', '#000000');
  window.hkThemeMode = function () { return 'dark'; };
  window.hkTheme = function () {};
  try { localStorage.removeItem('hk_theme'); localStorage.removeItem('hk_theme_mode'); } catch (_) {}
})();

/* Читаемость на фото-фоне: один фон для дневной и ночной темы. Поверх фото кладётся подложка — ночью тёмная,
   днём светлая. Её сила считается по яркости самого фото: светлое фото ночью затемняется сильнее, тёмное днём —
   сильнее осветляется, чтобы белый (ночью) и чёрный (днём) текст читались везде. Значения: --scrim-n и --scrim-d
   (0–1) на <html>; запоминаются на устройстве для этого фото, чтобы при запуске сразу показать нужное. */
(function () {
  var root = document.documentElement, KEY = 'hk_scrim:' + location.pathname.split('/')[1]; // своё для приложения и панели
  function set(n, d) { root.style.setProperty('--scrim-n', String(n)); root.style.setProperty('--scrim-d', String(d)); }
  function calc(img) {
    var c = document.createElement('canvas'); c.width = c.height = 32; var x = c.getContext('2d'); x.drawImage(img, 0, 0, 32, 32);
    var d = x.getImageData(0, 0, 32, 32).data, L = [];
    for (var i = 0; i < d.length; i += 4) {
      var f = function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      L.push(0.2126 * f(d[i]) + 0.7152 * f(d[i + 1]) + 0.0722 * f(d[i + 2]));
    }
    L.sort(function (a, b) { return a - b; });
    var hi = L[Math.floor(L.length * 0.9)], lo = L[Math.floor(L.length * 0.1)];
    var clamp = function (v, a, b) { return Math.round(Math.min(b, Math.max(a, v)) * 100) / 100; };
    // ночь: самые светлые места фото после подложки — не ярче 0.18 (белый текст читается);
    // день: самые тёмные места — не темнее 0.55 (чёрный текст читается)
    return { n: clamp(1 - 0.18 / Math.max(hi, 0.001), 0.25, 0.75), d: clamp((0.55 - lo) / (1 - lo), 0.25, 0.85) };
  }
  // Ручная сила (ползунок «Затемнение фона» в панели, 0–100 %) — тогда авто не считается; null — снова авто.
  var manual = null, lastUrl = null;
  try { var m0 = localStorage.getItem(KEY + ':m'); if (m0 !== null && m0 !== '') { manual = Number(m0) / 100; set(manual, manual); } } catch (_) {}
  window.hkScrimPct = function (pct) {
    manual = pct === null || pct === undefined || pct === '' ? null : Math.max(0, Math.min(100, Number(pct))) / 100;
    try { manual === null ? localStorage.removeItem(KEY + ':m') : localStorage.setItem(KEY + ':m', String(Math.round(manual * 100))); } catch (_) {}
    if (manual !== null) set(manual, manual); else if (lastUrl) window.hkScrim(lastUrl);
  };
  window.hkScrim = function (url, img) {
    lastUrl = url;
    if (manual !== null) return set(manual, manual);
    function done(im) { if (manual !== null) return; try { var r = calc(im); set(r.n, r.d); localStorage.setItem(KEY, JSON.stringify({ url: url, n: r.n, d: r.d })); } catch (_) {} }
    if (img && img.complete && img.naturalWidth) return done(img);
    var im = new Image(); im.onload = function () { done(im); }; im.src = url;
  };
  try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && manual === null) set(s.n, s.d); } catch (_) {}
})();

/* Блики стекла (HealKap Glass, по правилам Liquid Glass). Обводка блоков и кнопок светится на углах (--g-rim, --g-rim-s).
   1) Сила бликов — ползунок «Блики» в панели (поле glint в /api/public/config, 0–100 %, по умолчанию 100 % — как раньше).
   2) Движение — только при прокрутке: блики мягко сдвигаются по краю стекла в сторону прокрутки (не дальше ~30°)
      и пружиной возвращаются в покой (сверху слева). Без гироскопа и без реакции на палец; ничего не вспыхивает.
   «Уменьшение движения» в iOS — блики стоят на месте. */
(function () {
  var root = document.documentElement;
  window.hkGlint = function (pct) {
    pct = Number(pct); if (!(pct >= 0)) pct = 100; pct = Math.min(100, Math.round(pct));
    root.style.setProperty('--gk', String(pct / 100));
    try { pct === 100 ? localStorage.removeItem('hk_glint') : localStorage.setItem('hk_glint', String(pct)); } catch (_) {}
    return pct;
  };
  try { var g = localStorage.getItem('hk_glint'); if (g !== null) window.hkGlint(g); } catch (_) {}

  var reduce; try { reduce = matchMedia('(prefers-reduced-motion: reduce)'); } catch (_) { reduce = { matches: false }; }
  var REST = -45, MAX = 30;                       // покой: свет сверху слева; дальше 30° блик не уходит
  var off = 0, vel = 0, push = 0, running = false, last = 0, shown = null;
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  // точка на краю квадрата 0–100 % в направлении угла от центра (0° — вверх, по часовой)
  function edge(deg) { var r = deg * Math.PI / 180, dx = Math.sin(r), dy = -Math.cos(r), t = .5 / Math.max(Math.abs(dx), Math.abs(dy), 1e-6);
    return [clamp(.5 + dx * t, 0, 1), clamp(.5 + dy * t, 0, 1)]; }
  function write(a) {
    var p = edge(a), q = edge(a + 180), s = root.style, f = function (v) { return (v * 100).toFixed(1) + '%'; };
    s.setProperty('--gx1', f(p[0])); s.setProperty('--gy1', f(p[1])); s.setProperty('--gx2', f(q[0])); s.setProperty('--gy2', f(q[1]));
    // у маленьких кнопок блик стоит чуть внутри угла (18 %/12 % … 82 %/88 %)
    s.setProperty('--sx1', f(.18 + p[0] * .64)); s.setProperty('--sy1', f(.12 + p[1] * .76));
    s.setProperty('--sx2', f(.18 + q[0] * .64)); s.setProperty('--sy2', f(.12 + q[1] * .76));
    shown = a;
  }
  function frame(now) {
    var dt = Math.min(.04, (now - last) / 1000); last = now;
    var target = clamp(push, -MAX, MAX); push *= Math.pow(.05, dt);          // толчок от прокрутки плавно гаснет
    if (Math.abs(push) < .2) push = 0;
    vel += ((target - off) * 60 - vel * 15.5) * dt; off += vel * dt;        // мягкая пружина почти без перелёта
    var a = REST + off;
    if (shown === null || Math.abs(a - shown) > .4) write(a);
    if (push !== 0 || Math.abs(off) > .15 || Math.abs(vel) > .3) requestAnimationFrame(frame);
    else { running = false; off = 0; vel = 0; write(REST); }
  }
  var tops = new WeakMap();
  addEventListener('scroll', function (e) {
    if (reduce.matches) return;
    var t = e.target === document ? document.scrollingElement : e.target;
    if (!t || typeof t.scrollTop !== 'number') return;
    var y = t.scrollTop + t.scrollLeft, prev = tops.get(t); tops.set(t, y);
    if (prev === undefined) return;
    push = clamp(push + (y - prev) * .12, -MAX, MAX);
    if (!running && !document.hidden) { running = true; last = performance.now(); requestAnimationFrame(frame); }
  }, { passive: true, capture: true });
})();
