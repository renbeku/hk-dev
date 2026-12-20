/* HealKap Glass — «капля» под выбранной вкладкой нижнего меню, как таб-бар в iOS 26. Один файл для приложения и панели.
   Капля перетекает между кнопками: передний край догоняет новую вкладку быстро, задний — с отставанием, поэтому по пути
   она вытягивается и становится чуть ниже, а на месте собирается обратно (пружины, без резких остановок).
   Каплю можно тянуть пальцем вдоль меню — отпустили, и она встаёт на ближайшую вкладку и открывает её.
   «Уменьшение движения» в iOS — капля переставляется сразу. Без бликов и теней. */
(() => {
  const app = document.querySelector('.bottom-nav');
  const find = () => app || document.querySelector('nav.tabs');
  let box = null;
  const calm = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)'); } catch (_) { return { matches: false }; } })();
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // В панели капля только когда меню внизу (телефон); на компьютере меню слева — там выделение обычное.
  const bottom = () => app ? true : getComputedStyle(box).position === 'fixed';

  class Spring {
    constructor() { this.v = this.t = this.vel = 0; this.k = 300; this.c = 30; }
    step(dt) { this.vel += ((this.t - this.v) * this.k - this.vel * this.c) * dt; this.v += this.vel * dt; }
    get rest() { return Math.abs(this.t - this.v) < .05 && Math.abs(this.vel) < .5; }
    snap(v) { this.v = this.t = v; this.vel = 0; }
  }
  const L = new Spring(), R = new Spring(), P = new Spring();   // левый и правый край, «нажатие» (рост капли)
  const drop = document.createElement('span'); drop.className = 'nav-drop'; drop.setAttribute('aria-hidden', 'true');
  const rim = document.createElement('span'); rim.className = 'nav-rim'; rim.setAttribute('aria-hidden', 'true');   // обводка меню

  let y = 0, h = 0, w0 = 0, ready = false, running = false, last = 0, drag = false, down = null, mute = 0;
  const active = () => box.querySelector('button.on');
  // Размер капли: в приложении — капсула по центру кнопки (74×62 при 16 px шрифта), в панели — по кнопке.
  function geom(b) {
    if (app) {
      const k = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16, w = Math.min(74 * k, b.offsetWidth + 10), hh = Math.min(62 * k, box.clientHeight - 6);
      return { x: b.offsetLeft + b.offsetWidth / 2 - w / 2, y: b.offsetTop + b.offsetHeight / 2 - hh / 2, w, h: hh };
    }
    return { x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight };
  }
  function draw() {
    const w = Math.max(4, R.v - L.v), st = clamp(w / (w0 || w) - 1, 0, 1);        // насколько капля вытянута
    const sy = (1 - st * .16) * (1 + P.v * .06), sx = 1 + P.v * .06;
    drop.style.width = w.toFixed(2) + 'px'; drop.style.height = h.toFixed(2) + 'px';
    drop.style.transform = `translate3d(${L.v.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`;
  }
  function frame(now) {
    const dt = Math.min(.032, (now - last) / 1000) / 2; last = now;
    for (let i = 0; i < 2; i++) { L.step(dt); R.step(dt); P.step(dt); }
    draw();
    if (!drag && L.rest && R.rest && P.rest) { L.snap(L.t); R.snap(R.t); P.snap(P.t); draw(); running = false; return; }
    requestAnimationFrame(frame);
  }
  const run = () => { if (running) return; running = true; last = performance.now(); requestAnimationFrame(frame); };
  // Передний край — быстрый и жёсткий, задний — мягкий: капля тянется за пальцем/вкладкой и догоняет себя.
  function aim(x, w) {
    const right = x > L.t;
    (right ? R : L).k = 520; (right ? R : L).c = 38;
    (right ? L : R).k = 170; (right ? L : R).c = 24;
    L.t = x; R.t = x + w; w0 = w;
  }
  function sync(hard) {
    if (drag) return;
    const a = active();
    if (!bottom() || !a || !a.offsetWidth) { drop.style.opacity = '0'; return; }
    drop.style.opacity = '1';
    const g = geom(a); y = g.y; h = g.h;
    if (!ready || hard || calm.matches) { L.snap(g.x); R.snap(g.x + g.w); w0 = g.w; ready = true; draw(); }
    else { aim(g.x, g.w); run(); }
  }
  // Панель перерисовывает меню при каждом переходе: капля переезжает в новое меню и перетекает с прежнего места.
  let mo = null;
  function attach(nb) {
    if (mo) mo.disconnect();
    box = nb; box.prepend(drop); box.append(rim); box.classList.add('has-drop');
    mo = new MutationObserver((m) => { if (m.some((r) => r.target !== drop && r.target !== rim)) sync(); });
    mo.observe(box, { attributes: true, subtree: true, attributeFilter: ['class'] });
    box.addEventListener('pointerdown', onDown); box.addEventListener('pointermove', onMove);
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
    sync();
  }
  function check() { const nb = find(); if (nb && nb !== box) attach(nb); }
  if (!app) new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
  addEventListener('resize', () => box && sync(true));
  setTimeout(() => box && sync(true), 150); setTimeout(() => box && sync(true), 800);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => box && sync(true));

  // Палец: нажали — капля чуть набухает; повели вдоль меню — капля едет за пальцем; отпустили — встаёт на ближайшую вкладку.
  addEventListener('click', (e) => { if (e.isTrusted && performance.now() < mute) { e.stopPropagation(); e.preventDefault(); } }, true);
  function onDown(e) {
    if (e.button || !bottom() || !ready) return;
    down = { x: e.clientX, id: e.pointerId };
    if (!calm.matches) { P.t = 1; run(); }
  }
  function onMove(e) {
    if (!down || e.pointerId !== down.id) return;
    if (!drag && Math.abs(e.clientX - down.x) > 8) { drag = true; try { box.setPointerCapture(e.pointerId); } catch (_) {} }
    if (drag) { const r = box.getBoundingClientRect(), w = w0 || (R.v - L.v); aim(clamp(e.clientX - r.left - w / 2, 2, box.clientWidth - w - 2), w); run(); }
  }
  function end(e) {
    if (!down || e.pointerId !== down.id) return;
    const was = drag; down = null; drag = false; P.t = 0;
    if (was) {
      const c = (L.t + R.t) / 2; let best = null, bd = 1e9;
      box.querySelectorAll('button').forEach((b) => { if (!b.offsetWidth) return; const d = Math.abs(b.offsetLeft + b.offsetWidth / 2 - c); if (d < bd) { bd = d; best = b; } });
      mute = performance.now() + 150;
      if (best && !best.classList.contains('on')) best.click();
      sync();
    }
    run();
  }
  check();
})();
