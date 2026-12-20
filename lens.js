/* HealKap Glass — преломление, как у папок на экране «Домой» в iOS (Liquid Glass). Один файл для приложения и панели.
   Работает, когда фон — фото (обои платформы или панели). Каждый стеклянный блок и кнопка показывают обои под собой:
   размытыми (стекло матовое) и с тем же затемнением, а у краёв — сжатыми к краю, как в толстом стекле: фон «загибается»
   по скруглению. Картинка внутри стекла закреплена на экране (position:fixed), блок вырезает её часть (clip-path):
   при прокрутке она сдвигается, как настоящий фон под стеклом, без пересчётов в скрипте — не отстаёт и не дёргается.
   Размытие считается один раз (уменьшенная копия обоев).
   Без движения света и без теней; на светлой теме и без фото не включается. «Понижение прозрачности» в iOS — выключено.
   Safari не умеет преломлять сам интерфейс под стеклом (ленту, текст) — только обои. */
(() => {
  const root = document.documentElement;
  const isPanel = !!document.querySelector('script[src="panel.js"]') || location.pathname.indexOf('/admin') >= 0 || !document.querySelector('.phone');
  const SEL = isPanel
    ? '.card, .banner, .menu-item, .row-card, header.top .top-btn, .chip:not(.pages > .chip), .btn:not(.primary):not(.danger)'
    : '.glass:not(.bottom-nav):not(.chat-head):not(.toast), .set-group, .empty, .chip, .icon-btn, .round, .att-x, .st-list, .search-field';
  const SKIP = '.modal, .sheet, .bk, .att, nav.tabs, .bottom-nav, .composer, .call, #screen-chat .messages, .toast';
  const noTransp = (() => { try { return matchMedia('(prefers-reduced-transparency: reduce)'); } catch (_) { return { matches: false }; } })();

  let img = null, url = '', iw = 0, ih = 0;           // размытая копия обоев (blob:) и размер оригинала
  const lensed = new Set(), visible = new Set();
  const on = () => !!img && !root.classList.contains('hk-light') && !noTransp.matches;

  // Адрес обоев: в приложении — --platform-bg, в панели — --panel-bg.
  function wallUrl() {
    const v = getComputedStyle(root).getPropertyValue(isPanel ? '--panel-bg' : '--platform-bg');
    const ph = root.classList.contains(isPanel ? 'panel-photo' : 'platform-photo');
    const m = ph && v && v.match(/url\(\s*["']?([^"')]+)["']?\s*\)/);
    return m ? m[1] : '';
  }
  // Размытие: обои уменьшаются в несколько шагов до ~1/24 и растягиваются обратно — мягкое размытие без фильтров.
  function blurCopy(src) {
    return new Promise((ok, no) => {
      const im = new Image(); im.decoding = 'async';
      im.onload = () => {
        try {
          let w = im.naturalWidth, h = im.naturalHeight, c = document.createElement('canvas'), x = c.getContext('2d');
          const tw = Math.max(16, Math.round(w / 24)), th = Math.max(16, Math.round(h / 24));
          c.width = w; c.height = h; x.drawImage(im, 0, 0);
          while (w / 2 > tw) {
            const n = document.createElement('canvas'), nx = n.getContext('2d'); n.width = Math.round(w / 2); n.height = Math.round(h / 2);
            nx.imageSmoothingQuality = 'high'; nx.drawImage(c, 0, 0, n.width, n.height); c = n; w = n.width; h = n.height;
          }
          // обратно до 1/4 — тоже по шагам (×2), чтобы не было «квадратиков»; где браузер умеет, ещё и мягкий blur
          const ow = Math.round(im.naturalWidth / 4), oh = Math.round(im.naturalHeight / 4);
          while (w * 2 < ow) {
            const n = document.createElement('canvas'), nx = n.getContext('2d'); n.width = w * 2; n.height = h * 2;
            nx.imageSmoothingQuality = 'high'; if ('filter' in nx) nx.filter = 'blur(1.5px)';
            nx.drawImage(c, 0, 0, n.width, n.height); c = n; w = n.width; h = n.height;
          }
          const out = document.createElement('canvas'), ox = out.getContext('2d');
          out.width = ow; out.height = oh;
          ox.imageSmoothingQuality = 'high'; if ('filter' in ox) ox.filter = 'blur(3px)'; ox.drawImage(c, 0, 0, ow, oh);
          iw = im.naturalWidth; ih = im.naturalHeight;
          out.toBlob(b => b ? ok(URL.createObjectURL(b)) : no(new Error('blob')), 'image/jpeg', .85);
        } catch (e) { no(e); }
      };
      im.onerror = () => no(new Error('img')); im.src = src;
    });
  }
  async function refresh() {
    const u = wallUrl();
    if (u === url) return; url = u;
    if (img) { URL.revokeObjectURL(img); img = null; }
    if (u) { try { img = await blurCopy(u); } catch (_) { img = null; } }
    root.style.setProperty('--lens-img', img ? `url("${img}")` : 'none');
    root.classList.toggle('lens-on', on());
    scan(); update();
  }

  // Где лежат обои на экране: приложение — .bg (по центру сверху, «cover»), панель — весь экран (по центру, «cover»).
  function wallRect() {
    const bg = !isPanel && document.querySelector('.phone > .bg, .bg');
    const r = bg ? bg.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const s = Math.max(r.width / iw, r.height / ih), w = iw * s, h = ih * s;
    return { x: r.left + (r.width - w) / 2, y: isPanel ? r.top + (r.height - h) / 2 : r.top, w, h };
  }

  // Закреплённое (шапка с капсулами врачей, вкладки, нижние панели) висит над лентой, а не над обоями: там нужно
  // обычное прозрачное стекло, сквозь которое видно посты, — подложка из обоев закрыла бы их.
  function floats(el) {
    for (let p = el; p && p !== document.body && !p.classList.contains('phone'); p = p.parentElement) {
      if (p.classList.contains('fixhead')) return true;
      const ps = getComputedStyle(p).position; if (ps === 'sticky' || ps === 'fixed') return true;
    }
    return false;
  }
  const layer = el => { for (const c of el.children) if (c.classList.contains('lens-l')) return c; return null; };
  function attach(el) {
    if (lensed.has(el)) { if (!layer(el)) el.append(make(el)); return; }   // содержимое блока перерисовали — слой возвращаем
    if (el.closest(SKIP) || floats(el)) return;
    // стекло на стекле не делаем (правило Liquid Glass): внутри уже «линзованного» блока — без линзы
    for (let p = el.parentElement; p; p = p.parentElement) if (lensed.has(p)) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.display === 'contents') return;
    if (cs.position === 'static') el.classList.add('lens-rel');
    el.classList.add('lens-host');
    el.append(make(el)); lensed.add(el); io.observe(el);
  }
  // Слой — последним ребёнком (не первым): правила вида «:first-child» в стилях блоков не меняются.
  function make(el) {
    const l = document.createElement('span'); l.className = 'lens-l'; l.setAttribute('aria-hidden', 'true');
    l.innerHTML = '<i class="lens-c"></i><b class="lens-ew"><i class="lens-e"></i></b>';
    return l;
  }
  const io = new IntersectionObserver(es => { es.forEach(e => { if (e.isIntersecting) { visible.add(e.target); size(e.target); } else visible.delete(e.target); }); }, { rootMargin: '80px' });

  let scanT = 0;
  function scan() {
    if (!on()) return;
    document.querySelectorAll(SEL).forEach(attach);
    for (const el of lensed) if (!el.isConnected) { lensed.delete(el); visible.delete(el); io.unobserve(el); }
  }
  new MutationObserver(() => { clearTimeout(scanT); scanT = setTimeout(scan, 250); }).observe(document.documentElement, { childList: true, subtree: true });

  // Обои внутри стекла — неподвижный слой, закреплённый на экране (position:fixed), а блок вырезает из него свою часть
  // (clip-path). При прокрутке ничего не пересчитывается: двигает только сам браузер, поэтому фон не отстаёт и не дёргается.
  // Скрипт задаёт лишь где лежат обои на экране (при повороте и смене размера) и размеры каждого блока (когда он появился).
  let pend = false;
  function update() {
    if (pend) return; pend = true;
    requestAnimationFrame(() => {
      pend = false; if (!on()) return;
      const W = wallRect(), rs = root.style, cx = innerWidth / 2, cy = innerHeight / 2, k = .86;
      rs.setProperty('--wx', W.x.toFixed(1) + 'px'); rs.setProperty('--wy', W.y.toFixed(1) + 'px');
      rs.setProperty('--ww', W.w.toFixed(1) + 'px'); rs.setProperty('--wh', W.h.toFixed(1) + 'px');
      // край стекла: обои чуть сжаты (×0.86) — у края видно соседнее место фона, фон «загибается»
      rs.setProperty('--ex', (cx + (W.x - cx) * k).toFixed(1) + 'px'); rs.setProperty('--ey', (cy + (W.y - cy) * k).toFixed(1) + 'px');
      rs.setProperty('--ew', (W.w * k).toFixed(1) + 'px'); rs.setProperty('--eh', (W.h * k).toFixed(1) + 'px');
      sizeAll();
    });
  }
  // Размеры блока: скругление для вырезки, ширина края, затемнение (круглые прозрачные кнопки — светлее).
  function size(el) {
    const l = layer(el); if (!l) return;
    const r = el.getBoundingClientRect(); if (!r.width) return;
    const m = Math.min(r.width, r.height), s = l.style, rad = getComputedStyle(el).borderTopLeftRadius || '0px';
    s.setProperty('--lens-r', rad);
    s.setProperty('--lens-w', Math.round(Math.max(7, Math.min(24, m * .2))) + 'px');
    if (m < 70) s.setProperty('--lens-t', '.12'); else s.removeProperty('--lens-t');
  }
  const sizeAll = () => visible.forEach(size);
  addEventListener('resize', update, { passive: true });
  addEventListener('orientationchange', update, { passive: true });

  // Обои меняются (настройки, вход, тема) — пересчитываем копию.
  new MutationObserver(() => { root.classList.toggle('lens-on', on()); refresh(); }).observe(root, { attributes: true, attributeFilter: ['class', 'style'] });
  refresh();
})();
