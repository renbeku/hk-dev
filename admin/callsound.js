/* HealKap — звуки звонка, синтезируются в браузере (Web Audio), без аудиофайлов.
   ringback — гудки, пока идёт вызов (мягкий округлый тон, как в мессенджерах вроде WhatsApp):
              «туу» около 1,2 с, пауза около 2,3 с, и так по кругу, пока собеседник не ответит.
   ringtone — мелодия входящего звонка; end — короткий сигнал окончания; busy — «занято».
   Тот же файл копируется в admin/ (build.py), чтобы панель звонила с теми же гудками. */
(function () {
  'use strict';
  if (window.hkCallTone) return;
  let ctx = null, out = null, loop = null, nodes = [];
  function audio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      ctx = new AC();
      out = ctx.createGain(); out.gain.value = 1.9;
      // Мягкая «телефонная» окраска: срезаем верх, чтобы тон не резал слух.
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; lp.Q.value = 0.4;
      out.connect(lp); lp.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  // Один тон: основная частота + тихая октава для округлости, плавное нарастание и затухание, лёгкое «дыхание».
  function tone(freq, start, dur, vol = 0.16, { attack = 0.05, release = 0.22, vibrato = 0 } = {}) {
    const a = ctx, g = a.createGain(), o1 = a.createOscillator(), o2 = a.createOscillator(), g2 = a.createGain();
    o1.type = 'sine'; o2.type = 'sine'; o1.frequency.value = freq; o2.frequency.value = freq * 2; g2.gain.value = 0.18;
    if (vibrato) { const l = a.createOscillator(), lg = a.createGain(); l.frequency.value = 5.5; lg.gain.value = vibrato; l.connect(lg); lg.connect(o1.frequency); l.start(start); l.stop(start + dur + release); nodes.push(l); }
    o1.connect(g); o2.connect(g2); g2.connect(g); g.connect(out);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + attack);
    g.gain.setValueAtTime(vol, start + Math.max(attack, dur - release));
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o1.start(start); o2.start(start); o1.stop(start + dur + 0.05); o2.stop(start + dur + 0.05);
    nodes.push(o1, o2);
    o1.onended = () => { nodes = nodes.filter(n => n !== o1 && n !== o2); };
  }
  function stop() {
    clearInterval(loop); loop = null;
    for (const n of nodes) { try { n.stop(); } catch (_) {} }
    nodes = [];
  }
  // Повтор рисунка: play(t0) рисует один цикл, period — длина цикла в секундах.
  function repeat(play, period) {
    stop(); if (!audio()) return;
    let next = ctx.currentTime + 0.05;
    const plan = () => { while (next < ctx.currentTime + 1.5) { play(next); next += period; } };
    plan(); loop = setInterval(plan, 400);
  }
  const api = {
    ringback() { repeat(t => tone(440, t, 1.25, 0.15, { attack: 0.06, release: 0.35, vibrato: 1.2 }), 3.6); },
    ringtone() {
      repeat(t => { [659.3, 784, 987.8, 784].forEach((f, i) => tone(f, t + i * 0.17, 0.2, 0.13, { attack: 0.01, release: 0.12 })); [659.3, 784, 987.8, 784].forEach((f, i) => tone(f, t + 0.9 + i * 0.17, 0.2, 0.13, { attack: 0.01, release: 0.12 })); }, 3);
    },
    busy() { stop(); if (!audio()) return; const t = ctx.currentTime + 0.03; for (let i = 0; i < 3; i++) tone(440, t + i * 0.5, 0.25, 0.13, { attack: 0.01, release: 0.08 }); },
    end() { stop(); if (!audio()) return; const t = ctx.currentTime + 0.03; tone(620, t, 0.16, 0.12, { attack: 0.01, release: 0.1 }); tone(460, t + 0.2, 0.26, 0.12, { attack: 0.01, release: 0.16 }); },
    stop,
    // Вызвать по касанию пользователя заранее: тогда iOS разрешит звук и для входящего звонка.
    unlock() { const a = audio(); if (a && a.state !== 'running') a.resume().catch(() => {}); },
  };
  window.hkCallTone = api;
  // Первое касание страницы «разблокирует» звук (требование браузеров), чтобы потом прозвучал входящий звонок.
  const once = () => { api.unlock(); document.removeEventListener('pointerdown', once, true); };
  document.addEventListener('pointerdown', once, true);
})();
