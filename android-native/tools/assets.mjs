// Собирает ресурсы приложения из файлов сайта: иконки (index.html), переводы (i18n.js), документы (legal.js), галочки.
// node tools/assets.mjs          собрать
// node tools/assets.mjs --check  проверить, что собрано и что у каждой строки приложения есть английский и армянский перевод
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), ROOT = path.join(APP, '..');
const MAIN = path.join(APP, 'app/src/main'), check = process.argv.includes('--check');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
let stale = 0;
const put = (f, data) => {
  const to = path.join(MAIN, f), same = existsSync(to) && Buffer.compare(readFileSync(to), Buffer.from(data)) === 0;
  if (same) return;
  if (check) { console.error('не собрано:', f); stale++; return; }
  mkdirSync(path.dirname(to), { recursive: true }); writeFileSync(to, data);
};

// ---- Иконки: <symbol> из index.html превращаются в VectorDrawable. ----
const line = (d, w = 1.8) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const EXTRA = {
  close: line('M6 6l12 12M18 6L6 18', 2), heartf: '<path d="M12 20.6s-8.5-5.2-8.5-11.3A4.7 4.7 0 0 1 12 6.5a4.7 4.7 0 0 1 8.5 2.8c0 6.1-8.5 11.3-8.5 11.3z" fill="currentColor"/>',
  haptic: line('M10 3.5h4a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2zM4.5 8.5v7M2 10.5v3M19.5 8.5v7M22 10.5v3', 1.7),
  eyeoff: line('M4 4l16 16M9.9 5.9A10 10 0 0 1 12 5.6c6.5 0 10.2 6.4 10.2 6.4a17 17 0 0 1-3 3.7M6.6 7.4A17 17 0 0 0 1.8 12S5.500 18.4 12 18.4a10 10 0 0 0 4.600-1.100M9.500 9.600a3.500 3.500 0 0 0 4.900 4.900', 1.6),
  copy: line('M9 9h9.500a1.500 1.500 0 0 1 1.500 1.500V19a1.500 1.500 0 0 1-1.500 1.500H9.500A1.500 1.500 0 0 1 8 19V10A1 1 0 0 1 9 9zM5 15.500H4.500A1.500 1.500 0 0 1 3 14V4.500A1.500 1.500 0 0 1 4.500 3H14a1.500 1.500 0 0 1 1.500 1.500V5', 1.7),
  down: line('M12 4v12M7 11l5 5 5-5M5 20h14', 1.9), flip: line('M4 9a8.500 8.500 0 0 1 14.500-3L20 7.500M20 3v4.500h-4.500M20 15a8.500 8.500 0 0 1-14.500 3L4 16.500M4 21v-4.500h4.500', 1.8),
  camoff: line('M3 3l18 18M9.500 6h3a3 3 0 0 1 3 3v1.500l6-3.500v10l-2.500-1.500M15.500 15.500a3 3 0 0 1-3 2.500h-7a3 3 0 0 1-3-3V9a3 3 0 0 1 2.300-2.900', 1.8),
  person: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.8"/><path d="M4.8 20c.6-3.9 3.5-6 7.2-6s6.600 2.100 7.200 6"/></g>',
  steth: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.500H4.800v5a4.700 4.700 0 0 0 9.400 0v-5H13"/><path d="M9.500 13.200v2.300a4.700 4.700 0 0 0 9.400 0v-2"/><circle cx="18.900" cy="11.300" r="2.200"/></g>',
  clinic: line('M5 20.500V6.500A2 2 0 0 1 7 4.500h10a2 2 0 0 1 2 2v14M3 20.500h18M12 8v5M9.500 10.500h5M10 20.500v-3.500h4v3.500', 1.7),
  badge: line('M12 4l2.4 5 5.600.8-4 3.900.9 5.500-4.900-2.600-4.900 2.600.9-5.500-4-3.900 5.600-.8z', 1.7),
  coin: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M9.5 8.5v7M14.5 8.5v7M9.5 12h5"/></g>',
  mail: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="3"/><path d="M4 7.5l8 6 8-6"/></g>',
  key: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4.2"/><path d="M11 12l8.5-8.5M16 7l3 3M13.5 9.5l2 2"/></g>',
  minus: line('M5 12h14', 2.2), back0: line('M9 5H20a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9L2.500 12zM12 9.500l5 5M17 9.500l-5 5', 1.7), finger: line('M7 19c1.500-2 2-4 2-7a3 3 0 0 1 6 0c0 3-.3 5.500-1.500 8.500M4.500 16c.8-1.500 1-2.700 1-4a6.500 6.500 0 0 1 11-4.700M18.300 10c.2.700.2 1.300.2 2 0 2.500-.2 4.800-.8 7M12 12c0 4-.7 6.500-2.200 9', 1.6),
};
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const n = (v) => String(+(+v).toFixed(3));
const shape = (tag, a) => {
  if (tag === 'path') return a.d;
  if (tag === 'circle') { const [x, y, r] = [+a.cx, +a.cy, +a.r]; return `M${n(x - r)} ${n(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`; }
  const [x, y, w, h, r] = [+a.x, +a.y, +a.width, +a.height, +(a.rx || 0)];
  return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${n(-(w - 2 * r))}a${r} ${r} 0 0 1 ${-r} ${-r}v${n(-(h - 2 * r))}a${r} ${r} 0 0 1 ${r} ${-r}z`;
};
const color = (c) => (c === 'currentColor' ? '#FFFFFFFF' : c === '#fff' ? '#00FFFFFF' : c);
function vector(box, body) {
  const out = [], stack = [{}];
  for (const m of body.matchAll(/<(\/?)(g|path|circle|rect)\b([^>]*?)(\/?)>/g)) {
    if (m[1]) { stack.pop(); continue; }
    const a = attrs(m[3]), at = { ...stack.at(-1), ...a };
    if (m[2] === 'g') { stack.push(at); continue; }
    const p = [`android:pathData="${shape(m[2], a)}"`], fill = /fill:var/.test(a.style || '') ? 'none' : at.fill ?? '#FF000000';
    if (fill !== 'none') p.push(`android:fillColor="${color(fill)}"`);
    if (at.stroke && at.stroke !== 'none') {
      p.push(`android:strokeColor="${color(at.stroke)}"`, `android:strokeWidth="${n(at['stroke-width'] || 1)}"`);
      if (at['stroke-linecap']) p.push(`android:strokeLineCap="${at['stroke-linecap']}"`);
      if (at['stroke-linejoin']) p.push(`android:strokeLineJoin="${at['stroke-linejoin']}"`);
    }
    const el = `<path ${p.join(' ')}/>`;
    out.push(a.transform ? `<group android:pivotX="12" android:pivotY="11.6" android:scaleX="1.12" android:scaleY="0.9" android:translateY="0.4">${el}</group>` : el);
  }
  const [, , w, h] = box.split(' ');
  return `<!-- Собрано tools/assets.mjs, не править -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="${w}" android:viewportHeight="${h}">\n  ${out.join('\n  ')}\n</vector>\n`;
}
for (const m of read('index.html').matchAll(/<symbol id="i-([\w-]+)" viewBox="([^"]+)">([\s\S]*?)<\/symbol>/g)) if (!m[3].includes('<image')) put(`res/drawable/ic_${m[1].replace(/-/g, '_')}.xml`, vector(m[2], m[3]));
for (const [k, v] of Object.entries(EXTRA)) put(`res/drawable/ic_${k}.xml`, vector('0 0 24 24', v));
put('res/drawable/logo.xml', vector(...(({ 1: box, 2: body }) => [box, body.replace(/url\(#g\)/g, 'currentColor')])(/viewBox="([^"]+)"[^>]*>([\s\S]*)<\/svg>/.exec(read('assets/icons/logo.svg')))).replace('android:width="24dp" android:height="24dp"', 'android:width="128dp" android:height="31dp"'));
for (const f of ['heart-live', 'heart-line']) put(`res/drawable-nodpi/${f.replace('-', '_')}.webp`, readFileSync(path.join(ROOT, 'assets/icons', f + '.webp')));
for (const b of ['free', 'standard', 'pro', 'media']) put(`res/drawable-nodpi/badge_${b}.png`, readFileSync(path.join(ROOT, 'assets/badges', b + '.png')));

// ---- Строки: русский текст в коде и есть ключ. Перевод берётся с сайта, чего там нет, лежит в tools/strings.json. ----
const src = read('i18n.js'), KEYS = JSON.parse(/^  const KEYS = (\[.*\]);$/m.exec(src)[1]), DATA = JSON.parse(/^  const DATA = (\{.*\});$/m.exec(src)[1]);
const own = JSON.parse(readFileSync(path.join(APP, 'tools/strings.json'), 'utf8')), used = new Set();
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
// Любая русская строка в коде видна человеку, поэтому перевод нужен каждой. Комментарии не считаются.
for (const f of walk(path.join(MAIN, 'kotlin'))) {
  const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$|\s\/\/ .*$/gm, '');
  for (const m of code.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) if (/[А-Яа-яЁё]/.test(m[1])) used.add(JSON.parse(`"${m[1]}"`));
}
for (const k of KEYS) if (/^[А-ЯЁ][а-яё]+( [а-я]+)?$/.test(k) && k.length < 40) used.add(k);   // города, специальности и категории приходят с сервера
let missing = 0;
for (const [i, lang] of ['en', 'hy'].entries()) {
  const out = {};
  for (const k of [...used].sort()) {
    const at = KEYS.indexOf(k), t = own[k]?.[i] ?? (at >= 0 ? DATA[lang][at] : null);
    if (t) out[k] = t; else { console.error(`нет перевода (${lang}): ${k}`); missing++; }
  }
  put(`assets/i18n/${lang}.json`, JSON.stringify(out));
}
for (const k of Object.keys(own)) if (!used.has(k)) console.error('лишняя строка в strings.json:', k);

// ---- «Условия использования» и «Политика конфиденциальности» ----
const w = { document: { addEventListener() {} } }; w.window = w;
vm.runInNewContext(read('legal.js').replace('window.hkLegal = open;', 'window.__docs = { DOCS, DATE, VERSION }; window.hkLegal = open;'), w);
if (!w.__docs) throw new Error('legal.js изменился, документы не найдены');
put('assets/legal.json', JSON.stringify(w.__docs));

if (stale || missing) process.exitCode = 1; else console.log('ресурсы в порядке');
