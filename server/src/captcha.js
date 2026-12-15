// Капча без внешних сервисов: сервер рисует PNG с пятью символами (свой пиксельный шрифт, поворот, волна, шум).
// В картинке нет текста, который можно прочитать из разметки; в базе хранится только хеш ответа.
// Символы без похожих пар (нет 0/O, 1/I/L, G/6 и т.п.), регистр не важен.
import { deflateSync, crc32 } from 'node:zlib';
import { randomInt, createHmac } from 'node:crypto';

const F = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '01010', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '01010', '00100', '00100', '00100', '01010', '10001'],
  Y: ['10001', '01010', '00100', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00010', '00100', '00100', '01000', '10000', '11111'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};
const CHARS = Object.keys(F);
const W = 220, H = 76;

function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td) >>> 0); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const rnd = (a, b) => a + Math.random() * (b - a);

export function makeCaptcha(len = 5) {
  const text = Array.from({ length: len }, () => CHARS[randomInt(CHARS.length)]).join('');
  const img = Buffer.alloc(W * H * 4);
  // фон: тёмный градиент с пятнами
  const bg = [rnd(14, 30), rnd(18, 34), rnd(26, 44)];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, n = Math.random() * 10, g = x / W * 12;
    img[i] = bg[0] + n + g; img[i + 1] = bg[1] + n; img[i + 2] = bg[2] + n + g; img[i + 3] = 255;
  }
  const plot = (x, y, c, a) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = ((y | 0) * W + (x | 0)) * 4;
    for (let k = 0; k < 3; k++) img[i + k] = img[i + k] * (1 - a) + c[k] * a;
  };
  const color = () => [rnd(170, 255), rnd(170, 255), rnd(170, 255)];
  // символы: масштаб, поворот, волна; сглаживание 3×3 подвыборкой
  const wave = { a: rnd(1.2, 2.2), f: rnd(0.04, 0.07), p: rnd(0, 6) };
  const step = (W - 24) / len;
  const glyphs = [...text].map((ch, i) => ({ ch, cx: 14 + step * (i + 0.5) + rnd(-3, 3), cy: H / 2 + rnd(-6, 6), s: rnd(5.6, 6.3), a: rnd(-0.32, 0.32), c: color() }));
  for (const g of glyphs) {
    const bm = F[g.ch], cos = Math.cos(-g.a), sin = Math.sin(-g.a), rad = 6 * g.s;
    for (let y = Math.max(0, g.cy - rad); y < Math.min(H, g.cy + rad); y++) for (let x = Math.max(0, g.cx - rad); x < Math.min(W, g.cx + rad); x++) {
      let hit = 0;
      for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
        const px = x + sx / 3, py = y + sy / 3 + wave.a * Math.sin(wave.f * px + wave.p);
        const dx = px - g.cx, dy = py - g.cy;
        const u = (dx * cos - dy * sin) / g.s + 2.5, v = (dx * sin + dy * cos) / g.s + 3.5;
        if (u >= 0 && v >= 0 && u < 5 && v < 7 && bm[v | 0][u | 0] === '1') hit++;
      }
      if (hit) plot(x, y, g.c, hit / 9);
    }
  }
  // помехи того же цвета, что и символы: кривые через всю картинку и точки
  for (let k = 0; k < 3; k++) {
    const c = color(), y0 = rnd(10, H - 10), amp = rnd(6, 16), fr = rnd(0.02, 0.06), ph = rnd(0, 6), th = rnd(0.4, 0.8);
    for (let x = 0; x < W; x += 0.5) { const y = y0 + amp * Math.sin(fr * x + ph); for (let t = -th; t <= th; t += 0.5) plot(x, y + t, c, 0.5); }
  }
  for (let k = 0; k < 200; k++) plot(rnd(0, W), rnd(0, H), color(), rnd(0.3, 0.8));
  return { text, png: png(W, H, img) };
}

export const captchaHash = (key, id, answer) => createHmac('sha256', key).update(`captcha:${id}:${String(answer).trim().toUpperCase()}`).digest('hex');
