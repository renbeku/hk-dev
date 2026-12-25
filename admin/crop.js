/* HealKap — кадрирование фото перед публикацией. Одно окно для приложения, панелей и кабинета медцентра
   (в admin/ файл копирует build.py, кабинет берёт его из корня сайта, стили в crop.css).
   hkCrop(файлы, { ratios, circle, size, words, bad }) открывает фото по очереди и отдаёт готовые JPEG:
     ratios  список форм: 1 (квадрат), 0.8 (4:5), 0 (как в самом фото). Одна форма: выбора нет. С подписью: [0.5, 'Телефон'];
     circle  рамка кругом, на выходе всё равно квадрат;
     size    предел длинной стороны в точках; bad  вызывается в конце, если какой-то файл не открылся как фото.
   «Отмена» убирает это и следующие фото, уже готовые остаются. Файл собирается заново, поэтому места съёмки
   и других данных камеры в нём нет. Документы и вложения чата сюда не отдавать: им нужен целый файл. */
(function () {
  'use strict';
  if (window.hkCrop) return;
  const WORK = 3200, LIMIT = 1.8e6, MAX = 4;   // рабочая копия, предел веса (сервер принимает до 2 МБ), наибольшее увеличение
  const WORDS = { title: 'Кадрирование', hint: 'Переместите и увеличьте', zoom: 'Масштаб', rotate: 'Повернуть', original: 'Оригинал', cancel: 'Отмена', done: 'Готово' };
  const NAMES = { 1: '1:1', 0.8: '4:5' };
  const canvas = (w, h) => {
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // у прозрачной картинки фон белый, а не чёрный
    g.imageSmoothingQuality = 'high';
    return [c, g];
  };
  // Image сам поворачивает снимок так, как держали телефон.
  const open = file => new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, WORK / Math.max(img.naturalWidth, img.naturalHeight)), [c, g] = canvas(img.naturalWidth * k, img.naturalHeight * k);
      g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c);
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('bad_photo')); };
    img.src = url;
  });
  const jpeg = (c, q) => new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; if (tag === 'button') n.type = 'button'; return n; };

  function ask(src, o, count) {
    return new Promise(done => {
      const w = Object.assign({}, WORDS, o.words), ratios = (o.ratios || [1]).map(r => (Array.isArray(r) ? r : [r, NAMES[r] || w.original]));
      const box = el('dialog', 'hkc'), head = el('div', 'hkc-head'), stage = el('div', 'hkc-stage'), frame = el('div', 'hkc-frame' + (o.circle ? ' hkc-circle' : ''));
      box.setAttribute('aria-label', w.title); box.tabIndex = -1;
      head.append(el('b', '', w.title)); if (count) head.append(el('span', '', count));
      const forms = el('div', 'hkc-forms'), row = el('div', 'hkc-row'), zoom = el('input', 'hkc-zoom'), turn = el('button', 'hkc-turn'), bar = el('div', 'hkc-bar'), no = el('button', 'hkc-btn', w.cancel), yes = el('button', 'hkc-btn main', w.done);
      Object.assign(zoom, { type: 'range', min: 1, max: MAX, step: 0.01, value: 1 }); zoom.setAttribute('aria-label', w.zoom);
      turn.setAttribute('aria-label', w.rotate); turn.title = w.rotate;
      turn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h9.5a6.5 6.5 0 1 1-6.3 8.1M4 9l4-4M4 9l4 4"/></svg>';
      row.append(zoom, turn); bar.append(no, yes);
      let pic = src, ratio = ratios[0][0], fw = 1, fh = 1, base = 1, sc = 1, x = 0, y = 0, busy = false;

      const draw = () => {
        const mx = Math.max(0, (pic.width * base * sc - fw) / 2), my = Math.max(0, (pic.height * base * sc - fh) / 2);
        x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y));
        pic.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px) scale(${base * sc})`;
        zoom.value = sc; zoom.style.setProperty('--p', (sc - 1) / (MAX - 1) * 100 + '%');
      };
      const layout = keep => {
        const W = Math.max(80, stage.clientWidth - 40), H = Math.max(80, stage.clientHeight - 24), r = ratio || pic.width / pic.height, old = fw;
        fw = Math.min(W, H * r, r === 1 ? 420 : Infinity); fh = fw / r;
        frame.style.width = fw + 'px'; frame.style.height = fh + 'px';
        base = Math.max(fw / pic.width, fh / pic.height);
        if (keep) { x *= fw / old; y *= fw / old; } else { sc = 1; x = y = 0; }
        draw();
      };
      const zoomTo = (v, px, py) => { const n = Math.min(MAX, Math.max(1, v)); x = px - (px - x) * n / sc; y = py - (py - y) * n / sc; sc = n; draw(); };
      const show = c => { if (pic !== c) pic.remove(); pic = c; pic.className = 'hkc-pic'; stage.prepend(pic); layout(); };

      if (ratios.length > 1) ratios.forEach(([r, name]) => {
        const b = el('button', r === ratio ? 'on' : '', name); b.setAttribute('aria-pressed', r === ratio);
        b.onclick = () => { ratio = r; for (const n of forms.children) { n.classList.toggle('on', n === b); n.setAttribute('aria-pressed', n === b); } layout(); };
        forms.append(b);
      });
      zoom.oninput = () => zoomTo(+zoom.value, 0, 0);
      turn.onclick = () => { const [c, g] = canvas(pic.height, pic.width); g.translate(0, c.height); g.rotate(-Math.PI / 2); g.drawImage(pic, 0, 0); show(c); };

      // Один палец или мышь двигает, два пальца увеличивают вокруг точки между ними.
      const pts = new Map(), at = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
      const mid = () => { const p = [...pts.values()]; return p.length < 2 ? [...p[0], 0] : [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2, Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1])]; };
      stage.onpointerdown = e => { if (pts.size > 1 || e.button) return; pts.set(e.pointerId, at(e)); try { stage.setPointerCapture(e.pointerId); } catch (_) {} };
      stage.onpointermove = e => {
        if (!pts.has(e.pointerId)) return;
        const a = mid(); pts.set(e.pointerId, at(e)); const b = mid();
        x += b[0] - a[0]; y += b[1] - a[1];
        if (a[2] && b[2]) zoomTo(sc * b[2] / a[2], b[0], b[1]); else draw();
      };
      stage.onpointerup = stage.onpointercancel = e => pts.delete(e.pointerId);
      stage.addEventListener('wheel', e => { e.preventDefault(); zoomTo(sc * Math.exp(-e.deltaY / 400), ...at(e)); }, { passive: false });

      const fit = () => layout(true);
      const close = v => { window.removeEventListener('resize', fit); if (box.close) box.close(); box.remove(); done(v); };
      no.onclick = () => close(null);
      box.addEventListener('cancel', e => { e.preventDefault(); if (!busy) close(null); });
      box.addEventListener('keydown', e => {   // клавиши этого окна не должны закрыть окно под ним
        e.stopPropagation();
        const d = e.target !== zoom && { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
        if (d) { e.preventDefault(); x += d[0]; y += d[1]; draw(); }
      });
      // Движения пальца остаются в окне: под ним свайп вправо означает «назад».
      for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel']) box.addEventListener(t, e => e.stopPropagation(), { passive: true });
      yes.onclick = async () => {
        if (busy) return; busy = yes.disabled = no.disabled = true;
        const k = base * sc, cw = fw / k, ch = fh / k, s = Math.min(1, (o.size || 1600) / Math.max(cw, ch)), [c, g] = canvas(cw * s, ch * s);
        g.drawImage(pic, (pic.width - cw) / 2 - x / k, (pic.height - ch) / 2 - y / k, cw, ch, 0, 0, c.width, c.height);
        let b = await jpeg(c, 0.88);
        for (const q of [0.78, 0.66, 0.5]) { if (!b || b.size <= LIMIT) break; b = await jpeg(c, q); }
        close(b);
      };

      stage.append(frame); box.append(head, stage, el('p', 'hkc-hint', w.hint)); if (ratios.length > 1) box.append(forms); box.append(row, bar);
      document.body.append(box);
      if (box.showModal) box.showModal(); else box.setAttribute('open', '');
      box.focus(); show(src); window.addEventListener('resize', fit);
    });
  }

  window.hkCrop = async (files, o = {}) => {
    const list = [...files], out = []; let bad = 0;
    for (let i = 0; i < list.length; i++) {
      let c; try { c = await open(list[i]); } catch (_) { bad++; continue; }
      const b = await ask(c, o, list.length > 1 ? `${i + 1} / ${list.length}` : '');
      if (!b) break;
      out.push(b);
    }
    if (bad && o.bad) o.bad();   // после окна: под ним сообщение не видно
    return out;
  };

  // Лента: высота блока по самому высокому фото поста, от 4:5 до широкого. Форму фото присылает сервер, поэтому место
  // занято до загрузки и лента не прыгает. Видео и фото без размера занимают 4:5.
  window.hkFrame = media => Math.min(2, Math.max(0.8, Math.min(...media.map(m => (m.kind === 'image' && m.ratio) || 0.8))));
  // Фото другой формы, чем блок (рядом с более высоким, очень высокое или очень широкое), видно целиком на чёрном.
  document.addEventListener('load', e => {
    const i = e.target;
    if (i.tagName !== 'IMG' || !i.closest('.slides,.fp-slides')) return;
    const k = i.naturalWidth / i.naturalHeight / (i.clientWidth / i.clientHeight);
    i.classList.toggle('hk-whole', k > 1.12 || k < 0.88);
  }, true);
})();
