/* HealKap Glass — физика «жидкого стекла» (по правилам Liquid Glass в iOS): один файл для приложения и панели.
   1) Свет. Один источник света на весь экран: наклон телефона (гироскоп), палец и прокрутка двигают его с пружинной
      инерцией. Блики обводки всех блоков и кнопок (--g-rim, --g-rim-s) бегут по краю вслед за светом: точка блика —
      там, где край смотрит на свет, второй (слабее) — напротив. В покое свет сверху слева, как и раньше.
   2) Нажатие. Кнопка под пальцем не вдавливается, а слегка раздувается, тянется за пальцем и пружинит обратно
      с перелётом; в точке касания стекло подсвечивается. Большие блоки (карточки, строки) не растут — только свет.
   3) Правила. «Уменьшение движения» в iOS — без пружин и движения света; «Понижение прозрачности» — без подсветки.
      Без теней, цвета только платформы. Настоящее преломление фона (SVG-линза) Safari не поддерживает,
      поэтому стекло «оживает» за счёт бликов и света, а не искажения фона. */
(() => {
  const root = document.documentElement;
  const mq = q => { try { return matchMedia(q); } catch (_) { return { matches: false, addEventListener() {} }; } };
  const reduceMotion = mq('(prefers-reduced-motion: reduce)'), reduceTransp = mq('(prefers-reduced-transparency: reduce)');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  root.classList.add('lg');

  /* ---------- 1. Свет ---------- */
  const REST = -45;                    // градусы по часовой от «вверх»: свет сверху слева
  let tilt = null, finger = null, fingerT = -1e9, scrollKick = 0;
  const A = { v: REST, vel: 0 };       // угол света (пружина)
  // Точка на краю единичного квадрата в направлении угла от центра — туда ставится блик.
  const edge = deg => { const r = deg * Math.PI / 180, dx = Math.sin(r), dy = -Math.cos(r), t = .5 / Math.max(Math.abs(dx), Math.abs(dy), 1e-6);
    return [clamp(.5 + dx * t, 0, 1) * 100, clamp(.5 + dy * t, 0, 1) * 100]; };
  let wrote = -1e9, lastA = null;
  function write(a) {
    const [x1, y1] = edge(a), [x2, y2] = edge(a + 180), s = root.style;
    s.setProperty('--gx1', x1.toFixed(1) + '%'); s.setProperty('--gy1', y1.toFixed(1) + '%');
    s.setProperty('--gx2', x2.toFixed(1) + '%'); s.setProperty('--gy2', y2.toFixed(1) + '%');
    lastA = a;
  }
  write(REST);

  addEventListener('deviceorientation', e => {
    if (e.gamma == null || e.beta == null) return;
    // наклон вбок поворачивает свет, наклон к себе/от себя — смещает его вверх/вниз
    tilt = REST + clamp(e.gamma, -45, 45) * 1.6 - clamp((e.beta || 45) - 45, -40, 40) * .9;
  }, { passive: true });
  // Доступ к наклону на iPhone спрашивается один раз за всё время (по первому нажатию); ответ запоминается.
  const DOE = window.DeviceOrientationEvent;
  let asked = false; try { asked = localStorage.getItem('hk_motion_asked') === '1'; } catch (_) {}
  if (DOE && typeof DOE.requestPermission === 'function' && !asked)
    addEventListener('click', () => { try { localStorage.setItem('hk_motion_asked', '1'); } catch (_) {} try { DOE.requestPermission().catch(() => {}); } catch (_) {} }, { once: true });

  addEventListener('pointermove', e => {
    if (!e.isPrimary) return;
    const w = innerWidth || 1, h = innerHeight || 1;
    finger = REST + ((e.clientX / w) - .5) * 70 + ((e.clientY / h) - .5) * 30; fingerT = performance.now();
  }, { passive: true });
  // Прокрутка: свет «скользит» по стеклу в сторону движения и возвращается пружиной.
  const lastTop = new WeakMap();
  addEventListener('scroll', e => {
    const t = e.target === document ? document.scrollingElement : e.target;
    if (!t || typeof t.scrollTop !== 'number') return;
    const prev = lastTop.get(t); lastTop.set(t, t.scrollTop);
    if (prev == null) return;
    scrollKick = clamp(scrollKick + (t.scrollTop - prev) * .35, -40, 40); kick();
  }, { passive: true, capture: true });

  let running = false, last = 0;
  function frame(now) {
    const dt = Math.min(.04, (now - last) / 1000); last = now;
    let target = tilt != null ? tilt : REST;
    if (now - fingerT < 2500 && finger != null) target = finger;
    target += scrollKick; scrollKick *= Math.pow(.02, dt);   // толчок от прокрутки быстро гаснет
    if (Math.abs(scrollKick) < .3) scrollKick = 0;
    A.vel += ((target - A.v) * 90 - A.vel * 16) * dt; A.v += A.vel * dt;
    // не чаще ~25 раз в секунду и только при заметном сдвиге: блики перерисовываются на всём экране
    if (now - wrote > 40 && (lastA == null || Math.abs(A.v - lastA) > .8)) { wrote = now; write(A.v); }
    const moving = Math.abs(target - A.v) > .3 || Math.abs(A.vel) > .5 || scrollKick !== 0 || tilt != null || now - fingerT < 2500;
    if (moving && !document.hidden) requestAnimationFrame(frame); else { running = false; write(A.v); }
  }
  function kick() { if (running || reduceMotion.matches) return; running = true; last = performance.now(); requestAnimationFrame(frame); }
  addEventListener('deviceorientation', kick, { passive: true });
  addEventListener('pointermove', kick, { passive: true });
  document.addEventListener('visibilitychange', kick);

  /* ---------- 2. Нажатие ---------- */
  const PRESS = 'button,.btn,[role=button],.chip,.icon-btn,.round,.c-btn,.att-x,.top-btn,.st-btn,.sh-clear,.seg-btn,.au-cta,.appt-btn,.pd-buy,'
    + '.chat-item,.doc,.set-row,.menu-item,.row-card,.inbox-row,.product,.ct-item,[data-action],[data-open-chat]';
  const SKIP = 'input,textarea,select,label,.sw,.switch,.bottom-nav,.composer,.call,.msg,.messages,.lens,[disabled],[aria-disabled=true],.no-lg';
  class Spring { constructor(k, c, v) { this.k = k; this.c = c; this.v = this.t = v; this.vel = 0; }
    step(dt) { this.vel += ((this.t - this.v) * this.k - this.vel * this.c) * dt; this.v += this.vel * dt; }
    get rest() { return Math.abs(this.t - this.v) < .0015 && Math.abs(this.vel) < .02; } }
  const live = new Map();   // элемент -> состояние пружин

  function state(el) {
    let s = live.get(el);
    if (!s) {
      s = { sc: new Spring(520, 26, 1), sx: new Spring(520, 26, 1), sy: new Spring(520, 26, 1), tx: new Spring(380, 24, 0), ty: new Spring(380, 24, 0), glow: null, small: true, neutral: false };
      live.set(el, s);
    }
    return s;
  }
  // Уже существующее «вдавливание» (:active { transform: scale(.95) }) убираем на время нажатия — стекло не сжимается.
  // Только если это чистое масштабирование: у элементов, которые transform ставит на место, его не трогаем.
  function neutralizable(el) {
    const t = getComputedStyle(el).transform;
    if (!t || t === 'none') return true;
    const m = t.match(/^matrix\(([^)]+)\)$/); if (!m) return false;
    const [a, b, c, d, e, f] = m[1].split(',').map(Number);
    return Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3 && Math.abs(a - d) < 1e-3 && Math.abs(e) < .5 && Math.abs(f) < .5;
  }
  let anim = false, aLast = 0;
  function animate(now) {
    const dt = Math.min(.034, (now - aLast) / 1000) / 2; aLast = now;
    for (const [el, s] of live) {
      for (let i = 0; i < 2; i++) { s.sc.step(dt); s.sx.step(dt); s.sy.step(dt); s.tx.step(dt); s.ty.step(dt); }
      const sx = s.sc.v * s.sx.v, sy = s.sc.v * s.sy.v;
      el.style.scale = sx.toFixed(4) + ' ' + sy.toFixed(4);
      el.style.translate = s.tx.v.toFixed(2) + 'px ' + s.ty.v.toFixed(2) + 'px';
      if (!s.down && s.sc.rest && s.sx.rest && s.sy.rest && s.tx.rest && s.ty.rest) {
        el.style.scale = ''; el.style.translate = ''; if (s.neutral) el.classList.remove('lg-p');
        live.delete(el);
      }
    }
    if (live.size) requestAnimationFrame(animate); else anim = false;
  }
  const run = () => { if (!anim) { anim = true; aLast = performance.now(); requestAnimationFrame(animate); } };

  function glowOn(el, s, x, y) {
    if (reduceTransp.matches) return;
    if (getComputedStyle(el).position === 'static') { el.style.position = 'relative'; s.posSet = true; }
    const g = document.createElement('span'); g.className = 'lg-glow'; g.setAttribute('aria-hidden', 'true');
    el.append(g); s.glow = g; glowAt(el, s, x, y);
    requestAnimationFrame(() => g.classList.add('on'));
  }
  function glowAt(el, s, x, y) {
    if (!s.glow) return; const r = el.getBoundingClientRect();
    s.glow.style.setProperty('--px', ((x - r.left) / (r.width || 1) * 100).toFixed(1) + '%');
    s.glow.style.setProperty('--py', ((y - r.top) / (r.height || 1) * 100).toFixed(1) + '%');
  }
  function glowOff(el, s) {
    const g = s.glow; if (!g) return; s.glow = null;
    g.classList.remove('on'); setTimeout(() => { g.remove(); if (s.posSet && !el.querySelector('.lg-glow')) { el.style.position = ''; s.posSet = false; } }, 320);
  }

  let cur = null;
  document.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary) return;
    const el = e.target.closest && e.target.closest(PRESS);
    if (!el || el.closest(SKIP) || e.target.closest('input,textarea,select,.sw')) return;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
    const s = state(el), small = Math.max(r.width, r.height) <= 200;
    cur = { el, s, x0: e.clientX, y0: e.clientY, r, small, started: false, id: e.pointerId };
    // небольшая задержка: при прокрутке списка строки не вспыхивают
    cur.timer = setTimeout(() => start(cur), small ? 0 : 70);
  }, { passive: true, capture: true });
  function start(c) {
    if (!c || c !== cur || c.started) return;
    c.started = true; const { el, s } = c;
    s.down = true;
    if (!reduceMotion.matches && c.small) {
      if (neutralizable(el)) { el.classList.add('lg-p'); s.neutral = true; }
      const k = Math.max(c.r.width, c.r.height);
      s.sc.t = k <= 56 ? 1.14 : k <= 120 ? 1.08 : 1.04;   // маленькие кнопки раздуваются заметнее
      run();
    }
    glowOn(el, s, c.x0, c.y0);
  }
  addEventListener('pointermove', e => {
    const c = cur; if (!c || e.pointerId !== c.id) return;
    const dx = e.clientX - c.x0, dy = e.clientY - c.y0;
    if (!c.started) { if (Math.hypot(dx, dy) > 8) end(); return; }
    glowAt(c.el, c.s, e.clientX, e.clientY);
    if (reduceMotion.matches || !c.small) return;
    // стекло тянется за пальцем: смещение с сопротивлением и растяжение вдоль движения
    const s = c.s, w = c.r.width, h = c.r.height;
    s.tx.t = Math.tanh(dx / 60) * Math.min(10, w * .12); s.ty.t = Math.tanh(dy / 60) * Math.min(10, h * .12);
    const st = clamp(Math.hypot(dx, dy) / 300, 0, .06), ax = Math.abs(dx) >= Math.abs(dy);
    s.sx.t = ax ? 1 + st : 1 - st * .5; s.sy.t = ax ? 1 - st * .5 : 1 + st;
    run();
  }, { passive: true });
  function end() {
    const c = cur; if (!c) return; cur = null; clearTimeout(c.timer);
    const s = c.s; s.down = false;
    if (s.neutral) { c.el.classList.remove('lg-p'); s.neutral = false; }   // после отпускания анимации кнопки (например, «сердечко») работают как обычно
    if (!c.started) { if (!live.get(c.el) || s.sc.rest) live.delete(c.el); return; }
    // отпускание: всё возвращается пружиной с лёгким перелётом
    s.sc.t = 1; s.sx.t = 1; s.sy.t = 1; s.tx.t = 0; s.ty.t = 0;
    if (!reduceMotion.matches && c.small) { s.sc.vel -= 1.2; run(); } else live.delete(c.el);
    glowOff(c.el, s);
  }
  addEventListener('pointerup', end, { passive: true });
  addEventListener('pointercancel', end, { passive: true });
  addEventListener('scroll', () => { if (cur && !cur.started) end(); }, { passive: true, capture: true });
})();
