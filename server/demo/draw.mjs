// Рисует картинки демо данных: лица, эмблемы, интерьеры, товары, обложки постов. Все рисунки свои, фото людей нет.
// Нужен только когда меняются сами картинки: node server/demo/draw.mjs (понадобится Playwright). Готовые файлы лежат в media/, сервер берёт их оттуда.
// На каждом товаре, обложке и интерьере справа внизу стоит «ДЕМО»: метка остаётся и на снимке экрана.
import { createRequire } from 'node:module';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { PEOPLE, CLINICS, PRODUCTS, COVERS, rng, pick } from './data.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = new URL('./media/', import.meta.url);
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Liberation Sans, Arial, sans-serif">${body}</svg>`;
const grad = (id, a, b, v = 'x2="0" y2="1"') => `<linearGradient id="${id}" ${v}><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const mark = (w, h, s = 1) => `<g transform="translate(${w - 104 * s - 46} ${h - 38 * s - 30}) scale(${s})"><rect width="104" height="38" rx="19" fill="#000" opacity=".62"/><text x="52" y="26" font-size="20" font-weight="700" fill="#fff" text-anchor="middle" letter-spacing="1.5">ДЕМО</text></g>`;
const dark = (c, k = .8) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
const lite = (c, k = .5) => '#' + [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16); return Math.round(v + (255 - v) * k).toString(16).padStart(2, '0'); }).join('');

/* ---------- лица ---------- */
const SKIN = ['#f3cfb3', '#eabf9f', '#dfae8a', '#cf9a75', '#f6d9c4'], HAIR = ['#1d1714', '#2b1d16', '#3d281c', '#573722', '#7a5230', '#15161a', '#8d8a87'];
const BACK = [['#8fb8e8', '#5a86c4'], ['#a9d3c4', '#6ba893'], ['#d8c3ec', '#9d84c4'], ['#f0cdbd', '#d0978a'], ['#c7d0da', '#8b98a8'], ['#b9dcec', '#74a9c4'], ['#e6d8b8', '#b9a277'], ['#cfd8c0', '#94a581']];
const CLOTH = ['#2f4a6d', '#7a3b46', '#3f6b57', '#4b4a63', '#a35d3e', '#d9d4cb', '#26292f', '#5d7fa6', '#b98aa0', '#6d7d4a'];
function face(p) {
  const r = rng('face' + p.i), w = p.sex === 'Женский', skin = pick(r, SKIN), old = p.age > 58, hair = old && r() < .7 ? pick(r, ['#8d8a87', '#b5b1ad', '#6d6a68']) : pick(r, HAIR.slice(0, 6)), [b1, b2] = pick(r, BACK), sh = dark(skin, .86), c = pick(r, CLOTH);
  const fw = w ? 62 + r() * 6 : 66 + r() * 8, jaw = w ? 78 + r() * 5 : 82 + r() * 6, cx = 160, cy = 142, style = Math.floor(r() * 5), iris = pick(r, ['#3b2618', '#2a1b12', '#4b5a3a', '#3f5a74']);
  let back = '', front = '';
  if (w) {
    if (style === 0) back = `<path d="M${cx - fw - 20} 130C${cx - fw - 24} 40 ${cx + fw + 24} 40 ${cx + fw + 20} 130L${cx + fw + 26} 262Q${cx} 292 ${cx - fw - 26} 262Z" fill="${hair}"/>`;
    if (style === 1) back = `<path d="M${cx - fw - 14} 132C${cx - fw - 20} 44 ${cx + fw + 20} 44 ${cx + fw + 14} 132Q${cx + fw + 20} 196 ${cx + fw - 10} 208H${cx - fw + 10}Q${cx - fw - 20} 196 ${cx - fw - 14} 132Z" fill="${hair}"/>`;
    if (style === 2) back = `<circle cx="${cx}" cy="50" r="30" fill="${hair}"/><ellipse cx="${cx}" cy="116" rx="${fw + 9}" ry="70" fill="${hair}"/>`;
    if (style === 3) back = `<path d="M${cx - fw - 16} 130C${cx - fw - 20} 42 ${cx + fw + 20} 42 ${cx + fw + 16} 130Q${cx + fw + 44} 170 ${cx + fw + 22} 206Q${cx + fw + 46} 240 ${cx + fw + 8} 268H${cx - fw - 8}Q${cx - fw - 46} 240 ${cx - fw - 22} 206Q${cx - fw - 44} 170 ${cx - fw - 16} 130Z" fill="${hair}"/>`;
    if (style === 4) back = `<ellipse cx="${cx}" cy="118" rx="${fw + 10}" ry="72" fill="${hair}"/><path d="M${cx + fw - 14} 120Q${cx + fw + 52} 180 ${cx + fw + 12} 262Q${cx + fw} 190 ${cx + fw - 20} 170Z" fill="${hair}"/>`;
    const part = r() < .5 ? -18 : 18;
    front = `<path d="M${cx - fw - 3} 138C${cx - fw - 8} 62 ${cx - 24} 52 ${cx} 53S${cx + fw + 8} 62 ${cx + fw + 3} 138Q${cx + fw - 12} 100 ${cx + part} 82Q${cx - fw + 12} 100 ${cx - fw - 3} 138Z" fill="${hair}"/>`;
  } else {
    const bald = p.age > 50 && r() < .25;
    front = bald ? `<path d="M${cx - fw - 3} 146Q${cx - fw - 6} 112 ${cx - fw + 6} 100Q${cx - fw + 6} 124 ${cx - fw + 4} 146ZM${cx + fw + 3} 146Q${cx + fw + 6} 112 ${cx + fw - 6} 100Q${cx + fw - 6} 124 ${cx + fw - 4} 146Z" fill="${hair}"/>`
      : [`<path d="M${cx - fw - 4} 140C${cx - fw - 14} 54 ${cx - 20} 44 ${cx + 8} 46S${cx + fw + 12} 60 ${cx + fw + 4} 140Q${cx + fw - 4} 112 ${cx + fw - 12} 98Q${cx} 84 ${cx - fw + 12} 100Q${cx - fw + 4} 114 ${cx - fw - 4} 140Z" fill="${hair}"/>`,
        `<path d="M${cx - fw - 4} 138C${cx - fw - 12} 60 ${cx - 40} 40 ${cx + 20} 38S${cx + fw + 14} 66 ${cx + fw + 4} 138Q${cx + fw - 2} 112 ${cx + fw - 10} 100Q${cx + 20} 104 ${cx - 30} 84Q${cx - fw + 6} 96 ${cx - fw - 4} 138Z" fill="${hair}"/>`,
        `<path d="M${cx - fw - 2} 134C${cx - fw - 6} 72 ${cx - 30} 58 ${cx} 57S${cx + fw + 6} 72 ${cx + fw + 2} 134Q${cx + fw - 4} 110 ${cx + fw - 14} 96Q${cx} 88 ${cx - fw + 14} 96Q${cx - fw + 4} 110 ${cx - fw - 2} 134Z" fill="${hair}"/>`][style % 3];
  }
  const beard = !w && r() < .45, bw = beard ? `<path d="M${cx - fw + 1} 152Q${cx - fw + 4} ${cy + jaw + 4} ${cx} ${cy + jaw + 5}Q${cx + fw - 4} ${cy + jaw + 4} ${cx + fw - 1} 152Q${cx + fw - 14} 178 ${cx + 26} 176Q${cx} 168 ${cx - 26} 176Q${cx - fw + 14} 178 ${cx - fw + 1} 152Z" fill="${hair}" opacity="${r() < .5 ? .95 : .55}"/>` : '';
  const glasses = r() < (p.age > 45 ? .4 : .2) ? `<g fill="none" stroke="${pick(r, ['#1c1d20', '#54402c', '#6d7480'])}" stroke-width="3.6"><rect x="${cx - 47}" y="128" width="38" height="29" rx="11"/><rect x="${cx + 9}" y="128" width="38" height="29" rx="11"/><path d="M${cx - 9} 139q9-6 18 0M${cx - 47} 138l-${fw - 47} -4M${cx + 47} 138l${fw - 47} -4"/></g>` : '';
  const eye = (x) => `<ellipse cx="${x}" cy="142" rx="10" ry="${w ? 6.6 : 5.6}" fill="#fff"/><circle cx="${x}" cy="142" r="5.4" fill="${iris}"/><circle cx="${x + 1.6}" cy="140" r="1.6" fill="#fff"/><path d="M${x - 11} 140q11-${w ? 11 : 8} 22 0" fill="none" stroke="${dark(hair, .8)}" stroke-width="${w ? 3 : 2.2}" stroke-linecap="round"/>`;
  const brow = (x, s) => `<path d="M${x - 13} ${125 + s}q13-8 26 ${-2 * s}" fill="none" stroke="${old ? dark(hair, .85) : hair}" stroke-width="${w ? 3.4 : 5}" stroke-linecap="round"/>`;
  const lip = w ? pick(r, ['#c0675f', '#b5545c', '#c97b6c']) : dark(skin, .72), smile = 9 + r() * 7;
  const mouth = r() < .45 ? `<path d="M${cx - 19} 184Q${cx} ${184 + smile * 2} ${cx + 19} 184Z" fill="#fff" stroke="${lip}" stroke-width="3" stroke-linejoin="round"/>` : `<path d="M${cx - 18} 186q18 ${smile} 36 0" fill="none" stroke="${lip}" stroke-width="${w ? 5 : 4}" stroke-linecap="round"/>`;
  const doc = p.role === 'doctor', scrub = pick(r, ['#2f7f8f', '#3a6fb0', '#3f8a6b', '#54618f', '#7a4f7d']), coat = r() < .7;
  const body = doc ? `<path d="M30 340Q32 256 118 240L160 262 202 240Q288 256 290 340Z" fill="${coat ? '#f4f6f8' : scrub}"/>` + (coat ? `<path d="M122 239L160 300 198 239 160 262Z" fill="${scrub}"/><path d="M118 240L104 262 128 276 120 292 158 336M202 240L216 262 192 276 200 292 162 336" fill="none" stroke="#cfd6dd" stroke-width="3.4" stroke-linejoin="round"/>` : `<path d="M124 239L160 286 196 239" fill="none" stroke="${dark(scrub, .75)}" stroke-width="7"/>`) +
    (r() < .65 ? `<path d="M112 244Q104 306 140 306M208 244Q216 292 206 304" fill="none" stroke="#30343a" stroke-width="5.5" stroke-linecap="round"/><circle cx="206" cy="309" r="9" fill="#9aa3ad" stroke="#30343a" stroke-width="3"/>` : '')
    : `<path d="M30 340Q34 258 118 241Q160 274 202 241Q286 258 290 340Z" fill="${c}"/>` + (w ? '' : r() < .5 ? `<path d="M120 240L142 272 160 256 178 272 200 240 186 234H134Z" fill="${lite(c, .25)}"/>` : '');
  return svg(320, 320, `<defs>${grad('b', b1, b2)}</defs><rect width="320" height="320" fill="url(#b)"/>${back}${body}<path d="M132 196h56v46q-28 32-56 0z" fill="${sh}"/>
    <ellipse cx="${cx - fw}" cy="146" rx="9" ry="15" fill="${sh}"/><ellipse cx="${cx + fw}" cy="146" rx="9" ry="15" fill="${sh}"/>
    <path d="M${cx - fw} 122C${cx - fw} 62 ${cx + fw} 62 ${cx + fw} 122Q${cx + fw + 1} 176 ${cx + fw * .58} ${cy + jaw - 14}Q${cx} ${cy + jaw + 14} ${cx - fw * .58} ${cy + jaw - 14}Q${cx - fw - 1} 176 ${cx - fw} 122Z" fill="${skin}"/>
    ${w ? `<circle cx="${cx - 40}" cy="170" r="11" fill="#e58f86" opacity=".28"/><circle cx="${cx + 40}" cy="170" r="11" fill="#e58f86" opacity=".28"/>` : ''}
    ${bw}${brow(cx - 28, 1)}${brow(cx + 28, -1)}${eye(cx - 28)}${eye(cx + 28)}<path d="M${cx + 1} 146q7 17 1 20q-6 3-10-1" fill="none" stroke="${dark(skin, .74)}" stroke-width="3" stroke-linecap="round"/>${mouth}${front}${glasses}${old ? `<path d="M${cx - 48} 158q8 6 14 3M${cx + 48} 158q-8 6-14 3" stroke="${sh}" stroke-width="2.6" fill="none"/>` : ''}`);
}
/* Часть пациентов вместо лица ставит вид, питомца или цветок, как в жизни. */
function scene(i) {
  const r = rng('scene' + i), k = i % 6, [a, b] = pick(r, [['#f7c59f', '#e07a7a'], ['#9ad0f5', '#4a86c9'], ['#c9e4b4', '#5e9c76'], ['#d9c7f0', '#7a68b0'], ['#ffd9a0', '#e8925a']]);
  const m = `<path d="M0 ${220 + r() * 20}L${70 + r() * 30} ${120 + r() * 30} 150 205 ${210 + r() * 20} ${95 + r() * 40} 320 215V320H0Z" fill="${dark(b, .62)}"/><path d="M0 262Q90 222 170 256T320 244V320H0Z" fill="${dark(b, .42)}"/>`;
  const petal = pick(r, ['#fff', '#f2a0b8', '#f6d36b', '#c79be8']), fur = pick(r, ['#8a6242', '#4a4d55', '#d9a566', '#e9e2d6', '#2a2727']);
  const art = [`<circle cx="${220 - r() * 120}" cy="86" r="32" fill="#fff" opacity=".85"/>${m}`,
    `<g>${[...Array(8)].map((_, j) => `<ellipse cx="160" cy="98" rx="30" ry="56" fill="${petal}" transform="rotate(${j * 45} 160 160)"/>`).join('')}<circle cx="160" cy="160" r="32" fill="#f0b63e"/></g>`,
    `<path d="M92 118L98 48 142 92ZM228 118L222 48 178 92Z" fill="${fur}"/><ellipse cx="160" cy="160" rx="82" ry="74" fill="${fur}"/><path d="M52 320Q60 222 160 222T268 320Z" fill="${fur}"/><g fill="#dfe86a"><ellipse cx="128" cy="150" rx="15" ry="17"/><ellipse cx="192" cy="150" rx="15" ry="17"/></g><g fill="#111"><ellipse cx="128" cy="150" rx="5" ry="14"/><ellipse cx="192" cy="150" rx="5" ry="14"/></g><path d="M150 180h20l-10 11z" fill="#e08a8a"/><path d="M160 191q-12 15-24 6M160 191q12 15 24 6M100 182l-46-8M100 192l-44 8M220 182l46-8M220 192l44 8" stroke="${fur === '#e9e2d6' ? '#6b6258' : '#f3ede4'}" stroke-width="3" fill="none"/>`,
    `<path d="M82 92Q54 100 58 188Q82 198 98 160ZM238 92Q266 100 262 188Q238 198 222 160Z" fill="${dark(fur, .7)}"/><ellipse cx="160" cy="150" rx="78" ry="82" fill="${fur}"/><path d="M58 320Q70 232 160 232T262 320Z" fill="${fur}"/><ellipse cx="160" cy="190" rx="42" ry="34" fill="${lite(fur, .55)}"/><circle cx="130" cy="142" r="10" fill="#15110f"/><circle cx="190" cy="142" r="10" fill="#15110f"/><ellipse cx="160" cy="176" rx="15" ry="11" fill="#15110f"/><path d="M160 187v12q-14 12-24 2M160 199q14 12 24 2" stroke="#15110f" stroke-width="3.6" fill="none"/>`,
    `<rect y="180" width="320" height="140" fill="${dark(b, .7)}"/><circle cx="160" cy="180" r="56" fill="#fff" opacity=".85"/><rect y="180" width="320" height="140" fill="${dark(b, .7)}"/>${[...Array(6)].map((_, j) => `<rect x="${110 - j * 8 + r() * 14}" y="${192 + j * 18}" width="${92 + j * 14}" height="6" rx="3" fill="#fff" opacity="${.7 - j * .1}"/>`).join('')}`,
    `<rect x="116" y="206" width="88" height="82" rx="10" fill="#c06b48"/><g fill="${dark('#6fbf7e', .8 + r() * .2)}"><path d="M160 210Q90 180 96 96Q160 120 160 210Z"/><path d="M160 210Q230 180 224 96Q160 120 160 210Z"/><path d="M160 210Q124 120 160 50Q196 120 160 210Z"/></g>`][k];
  return svg(320, 320, `<defs>${grad('b', a, b)}</defs><rect width="320" height="320" fill="url(#b)"/>${art}`);
}
/* ---------- медцентры ---------- */
const SIGN = {
  heart: '<path d="M0 44C-62 4-46-46-14-42Q-3-40 0-28Q3-40 14-42C46-46 62 4 0 44Z"/>', tooth: '<path d="M-38-34C-28-52-10-40 0-38S28-52 38-34 34 4 28 20 20 50 12 48 8 14 0 14-4 46-12 48-24 36-28 20-48-16-38-34Z"/>',
  eye: '<path fill-rule="evenodd" d="M-54 0Q0-58 54 0Q0 58-54 0ZM0-22a22 22 0 1 0 .1 0ZM0-9a9 9 0 1 1-.1 0Z"/>', plus: '<path d="M-15-46h30v31h31v30h-31v31h-30v-31h-31v-30h31z"/>',
  drop: '<path d="M0-52C22-22 38-6 38 14A38 38 0 0 1-38 14C-38-6-22-22 0-52Z"/>', leaf: '<path d="M-40 40C-52-20-6-52 48-46C52 8 20 52-26 34L-40 52Z"/>', sun: '<g><circle r="22"/>' + [...Array(8)].map((_, i) => `<rect x="-4.500" y="-52" width="9" height="20" rx="4.500" transform="rotate(${i * 45})"/>`).join('') + '</g>',
  bone: '<path d="M-30-14a14 14 0 1 0-18 4a14 14 0 1 0 14 22L22 14a14 14 0 1 0 26-8a14 14 0 1 0-10-22Z" transform="rotate(-35)"/>', wave: '<path d="M-54 6h26l10-34 18 62 14-42 8 14h32" fill="none" stroke="currentColor" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>',
  star: '<path d="M0-50L14-16 50-14 22 9 32 46 0 25-32 46-22 9-50-14-14-16Z"/>',
};
const sign = (k, x, y, s, c) => `<g transform="translate(${x} ${y}) scale(${s})" fill="${c}" color="${c}">${SIGN[k]}</g>`;
const logo = (c) => svg(400, 400, `<defs>${grad('b', c.color, dark(c.color, .62), 'x2="1" y2="1"')}</defs><rect width="400" height="400" fill="url(#b)"/><circle cx="200" cy="172" r="98" fill="#fff" opacity=".14"/>${sign(c.sign, 200, 172, 1.25, '#fff')}<text x="200" y="326" font-size="${c.name.split(' ')[0].length > 9 ? 40 : 46}" font-weight="700" fill="#fff" text-anchor="middle">${c.name.split(' ')[0]}</text>`);
function room(c, k) {
  const w = 720, h = 540, col = c.color, wall = lite(col, .82), floor = ['#d9cdbb', '#c8c3ba', '#cdbfa6'][k % 3];
  const plant = (x, y) => `<rect x="${x - 20}" y="${y - 40}" width="40" height="42" rx="6" fill="#f3f3f1"/><g fill="#5c9a6c"><path d="M${x} ${y - 38}Q${x - 52} ${y - 70} ${x - 44} ${y - 128}Q${x - 4} ${y - 100} ${x} ${y - 38}Z"/><path d="M${x} ${y - 38}Q${x + 52} ${y - 70} ${x + 44} ${y - 128}Q${x + 4} ${y - 100} ${x} ${y - 38}Z"/><path d="M${x} ${y - 38}Q${x - 24} ${y - 110} ${x} ${y - 158}Q${x + 24} ${y - 110} ${x} ${y - 38}Z" fill="#79b487"/></g>`;
  const art = [
    `${sign(c.sign, 360, 140, 1, col)}<text x="360" y="226" font-size="30" font-weight="700" fill="${dark(col, .7)}" text-anchor="middle">${c.name}</text><rect x="170" y="290" width="380" height="130" rx="16" fill="#fff"/><rect x="170" y="290" width="380" height="22" rx="11" fill="${col}"/><rect x="420" y="236" width="82" height="54" rx="6" fill="#2a2f36"/><rect x="196" y="334" width="328" height="62" rx="10" fill="${lite(col, .7)}"/>${plant(96, 430)}${plant(630, 430)}${[240, 360, 480].map((x) => `<path d="M${x} 0v36" stroke="#888" stroke-width="3"/><path d="M${x - 26} 60q26-44 52 0z" fill="${col}"/>`).join('')}`,
    `<rect x="60" y="70" width="190" height="190" rx="8" fill="#cfe6f5"/><path d="M155 70v190M60 165h190" stroke="#fff" stroke-width="9"/><rect x="300" y="330" width="330" height="34" rx="17" fill="${col}"/><rect x="560" y="288" width="76" height="60" rx="22" fill="${lite(col, .25)}"/><path d="M340 364v66M590 364v66" stroke="#8d949c" stroke-width="12"/><path d="M470 0v96" stroke="#9aa1a9" stroke-width="8"/><ellipse cx="470" cy="112" rx="72" ry="22" fill="#eef1f4" stroke="#b9c0c8" stroke-width="4"/><path d="M404 130L350 320H596L538 130Z" fill="#fff" opacity=".32"/><rect x="74" y="320" width="150" height="110" rx="10" fill="#fff"/><path d="M74 356h150M74 393h150" stroke="#d5dae0" stroke-width="4"/>`,
    `${[0, 1, 2].map((i) => `<g transform="translate(${110 + i * 180} 0)"><rect y="300" width="140" height="66" rx="18" fill="${i === 1 ? lite(col, .25) : col}"/><rect y="226" width="140" height="92" rx="20" fill="${i === 1 ? lite(col, .4) : lite(col, .15)}"/><path d="M18 366v60M122 366v60" stroke="#8b7a63" stroke-width="9"/></g>`).join('')}<rect x="110" y="70" width="180" height="116" rx="8" fill="#fff"/>${sign(c.sign, 200, 128, .7, lite(col, .2))}<rect x="330" y="70" width="110" height="116" rx="8" fill="${lite(col, .55)}"/><circle cx="560" cy="126" r="46" fill="#fff" stroke="${dark(col, .7)}" stroke-width="7"/><path d="M560 100v28l18 12" stroke="${dark(col, .7)}" stroke-width="6" fill="none" stroke-linecap="round"/>${plant(662, 430)}`][k];
  return svg(w, h, `<rect width="${w}" height="${h}" fill="${wall}"/><rect y="424" width="${w}" height="116" fill="${floor}"/><path d="M0 424h${w}" stroke="#fff" stroke-width="10"/>${art}${mark(w, h)}`);
}
/* ---------- товары ---------- */
const label = (p, x, y, w, c, big = 34) => { const s = p.brand; return `<text x="${x}" y="${y}" font-size="${Math.min(big, w / s.length * 1.6)}" font-weight="700" fill="${c}" text-anchor="middle">${s}</text>`; };
const SHAPE = {
  tube: (p, c) => `<path d="M196 120H304L330 470H170Z" fill="#fff"/><path d="M182 300H318L330 470H170Z" fill="${c}"/><rect x="206" y="64" width="88" height="62" rx="10" fill="${dark(c)}"/><rect x="164" y="464" width="172" height="18" rx="5" fill="#dfe4e9"/>${label(p, 250, 236, 110, dark(c, .7))}${sign(p.sign, 250, 380, .8, '#fff')}`,
  bottle: (p, c) => `<rect x="206" y="50" width="88" height="64" rx="10" fill="${dark(c)}"/><path d="M212 110h76q4 40 34 56v290q0 24-24 24H202q-24 0-24-24V166q30-16 34-56z" fill="${lite(c, .35)}"/><rect x="178" y="220" width="144" height="170" fill="#fff"/>${label(p, 250, 268, 132, dark(c, .7))}${sign(p.sign, 250, 332, .8, c)}`,
  jar: (p, c) => `<rect x="140" y="150" width="220" height="74" rx="16" fill="${dark(c)}"/><rect x="152" y="216" width="196" height="240" rx="30" fill="${lite(c, .25)}"/><rect x="152" y="270" width="196" height="130" fill="#fff"/>${label(p, 250, 318, 180, dark(c, .7), 38)}${sign(p.sign, 250, 362, .55, c)}`,
  pump: (p, c) => `<path d="M238 60h70q14 0 14 14v8h-60v52h-24z" fill="${dark(c)}"/><rect x="212" y="130" width="76" height="34" rx="6" fill="${dark(c)}"/><rect x="170" y="160" width="160" height="322" rx="30" fill="#fff"/><path d="M170 340h160v112q0 30-30 30H200q-30 0-30-30z" fill="${c}"/>${label(p, 250, 252, 144, dark(c, .7))}${sign(p.sign, 250, 412, .75, '#fff')}`,
  box: (p, c) => `<path d="M130 130L330 110V460L130 478Z" fill="#fff"/><path d="M330 110L386 140V440L330 460Z" fill="${dark(c, .8)}"/><path d="M130 330L330 314V460L130 478Z" fill="${c}"/>${label(p, 230, 210, 176, dark(c, .7), 40)}${sign(p.sign, 230, 270, .6, c)}<path d="M156 392h120M156 420h84" stroke="#fff" stroke-width="10" stroke-linecap="round" opacity=".85"/>`,
  brush: (p, c) => `${[0, 1].map((i) => { const k = i ? lite(c, .45) : c; return `<g transform="translate(${i * 86} ${i * 14}) rotate(9 200 280)"><rect x="186" y="190" width="32" height="290" rx="16" fill="${k}"/><rect x="190" y="70" width="24" height="140" rx="12" fill="${k}"/><rect x="162" y="78" width="32" height="82" rx="6" fill="#fff"/><path d="M162 98h32M162 120h32M162 140h32" stroke="${k}" stroke-width="4"/></g>`; }).join('')}`,
  ebrush: (p, c) => `<rect x="238" y="64" width="24" height="140" rx="10" fill="#e8edf2"/><ellipse cx="238" cy="88" rx="16" ry="28" fill="${lite(c, .4)}"/><rect x="206" y="196" width="88" height="262" rx="40" fill="#fff"/><rect x="206" y="330" width="88" height="128" rx="40" fill="${c}"/><circle cx="250" cy="258" r="19" fill="${c}"/><circle cx="250" cy="258" r="8" fill="#fff"/><rect x="180" y="450" width="140" height="32" rx="14" fill="${dark(c)}"/>`,
  device: (p, c) => `<rect x="106" y="150" width="288" height="236" rx="34" fill="#f7f9fb"/><rect x="136" y="180" width="170" height="150" rx="14" fill="#1f2a2f"/><text x="221" y="248" font-size="58" font-weight="700" fill="#9ff0c8" text-anchor="middle">${p.num || '120'}</text><text x="221" y="306" font-size="46" font-weight="700" fill="#9ff0c8" text-anchor="middle">${p.num2 || '80'}</text><circle cx="350" cy="222" r="27" fill="${c}"/><circle cx="350" cy="298" r="19" fill="#cfd6dd"/>${label(p, 250, 366, 200, dark(c, .7), 26)}<path d="M394 300q60 30 20 100T300 452" fill="none" stroke="#46505a" stroke-width="12" stroke-linecap="round"/>`,
  meter: (p, c) => `<rect x="170" y="90" width="160" height="300" rx="56" fill="${c}"/><rect x="194" y="130" width="112" height="110" rx="14" fill="#1f2a2f"/><text x="250" y="202" font-size="50" font-weight="700" fill="#9ff0c8" text-anchor="middle">${p.num || '5.4'}</text><circle cx="250" cy="300" r="26" fill="#fff" opacity=".9"/><rect x="232" y="390" width="36" height="76" rx="4" fill="#fff"/><rect x="240" y="440" width="20" height="26" fill="#c94a4a"/>`,
  thermo: (p, c) => `<g transform="rotate(28 250 270)"><rect x="212" y="70" width="76" height="300" rx="36" fill="#fff"/><rect x="226" y="120" width="48" height="110" rx="10" fill="#1f2a2f"/><text x="250" y="184" font-size="24" font-weight="700" fill="#9ff0c8" text-anchor="middle">36.6</text><circle cx="250" cy="282" r="20" fill="${c}"/><rect x="238" y="364" width="24" height="96" rx="12" fill="#b9c2cb"/></g>`,
  inhaler: (p, c) => `<rect x="120" y="260" width="250" height="186" rx="38" fill="#fff"/><rect x="120" y="376" width="250" height="70" rx="34" fill="${c}"/><circle cx="184" cy="318" r="22" fill="${c}"/>${label(p, 276, 330, 140, dark(c, .7), 30)}<path d="M330 262q0-80 40-86" stroke="#8c96a0" stroke-width="12" fill="none"/><path d="M344 84h74q22 0 22 44t-40 60q-60 0-70-50z" fill="${lite(c, .4)}"/>`,
  sole: (p, c) => `${[0, 1].map((i) => `<g transform="translate(${i ? 500 : 0} 0) scale(${i ? -1 : 1} 1)"><path d="M150 90Q220 60 234 150Q240 210 218 270Q206 320 220 390Q226 470 168 472Q112 470 118 390Q124 330 112 260Q90 130 150 90Z" fill="${c}"/><path d="M152 118Q204 100 210 160Q214 210 196 258Q160 236 134 256Q116 150 152 118Z" fill="${lite(c, .45)}"/><ellipse cx="170" cy="420" rx="32" ry="36" fill="${lite(c, .45)}"/></g>`).join('')}`,
  brace: (p, c) => `<path d="M178 70H322Q340 160 318 250Q340 360 312 480H188Q160 360 182 250Q160 160 178 70Z" fill="${c}"/><ellipse cx="250" cy="262" rx="50" ry="62" fill="${lite(c, .35)}"/><ellipse cx="250" cy="262" rx="27" ry="37" fill="${dark(c, .65)}"/><path d="M174 130h152M172 160h154M182 400h136M184 430h132" stroke="${dark(c, .65)}" stroke-width="13"/>`,
  corset: (p, c) => `<path d="M110 150Q250 190 390 150L372 390Q250 420 128 390Z" fill="${c}"/><path d="M180 166v236M250 174v236M320 166v236" stroke="${dark(c, .7)}" stroke-width="13"/><path d="M104 220Q250 262 396 220M116 320Q250 356 384 320" stroke="${lite(c, .4)}" stroke-width="28" fill="none"/>`,
  pillow: (p, c) => `<path d="M90 230Q110 170 180 200Q250 226 320 200Q390 170 410 230V340Q390 390 250 384Q110 390 90 340Z" fill="${lite(c, .5)}"/><path d="M90 230Q110 170 180 200Q250 226 320 200Q390 170 410 230Q390 280 250 276Q110 280 90 230Z" fill="#fff"/><path d="M96 330Q250 372 404 330" stroke="${c}" stroke-width="7" fill="none"/>`,
  mask: (p, c) => `<path d="M130 190Q250 140 370 190V320Q250 420 130 320Z" fill="${lite(c, .4)}"/><path d="M136 222Q250 180 364 222M134 258Q250 222 366 258M134 294Q250 266 366 294" stroke="#fff" stroke-width="7" fill="none"/><path d="M130 200Q40 210 66 290T132 310M370 200Q460 210 434 290T368 310" stroke="#dfe5ea" stroke-width="9" fill="none"/>`,
  gun: (p, c) => `<rect x="120" y="110" width="250" height="118" rx="56" fill="#fff"/><circle cx="110" cy="169" r="38" fill="${c}"/><rect x="250" y="210" width="86" height="250" rx="38" fill="${c}"/><rect x="190" y="142" width="110" height="52" rx="14" fill="#1f2a2f"/><circle cx="293" cy="280" r="15" fill="#fff"/>`,
  roller: (p, c) => `<g transform="rotate(-24 250 270)"><rect x="96" y="200" width="308" height="140" rx="70" fill="${c}"/>${[...Array(5)].map((_, i) => `<rect x="${134 + i * 50}" y="206" width="22" height="128" rx="11" fill="${lite(c, .35)}"/>`).join('')}<ellipse cx="396" cy="270" rx="30" ry="68" fill="${dark(c, .6)}"/></g>`,
  sheet: (p, c) => `<rect x="128" y="90" width="244" height="380" rx="22" fill="#fff"/><rect x="196" y="66" width="108" height="52" rx="16" fill="${dark(c)}"/>${sign(p.sign, 250, 196, 1, c)}${[0, 1, 2, 3].map((i) => `<circle cx="172" cy="${296 + i * 42}" r="13" fill="${c}"/><path d="M166 ${296 + i * 42}l5 5 8-10" stroke="#fff" stroke-width="4" fill="none"/><rect x="200" y="${289 + i * 42}" width="${134 - i * 16}" height="13" rx="6" fill="#d8dee4"/>`).join('')}`,
};
function product(p) {
  const c = p.color, bg = lite(c, .78);
  return svg(500, 540, `<defs>${grad('b', lite(c, .9), bg)}</defs><rect width="500" height="540" fill="url(#b)"/><ellipse cx="250" cy="486" rx="150" ry="18" fill="${dark(c, .5)}" opacity=".18"/>${SHAPE[p.shape](p, c)}${mark(500, 540, .92)}`);
}
/* ---------- обложки постов ---------- */
function cover(k) {
  const r = rng('cover' + k.key), c = k.color, w = 720, h = 720;
  const dots = [...Array(7)].map(() => `<circle cx="${r() * w}" cy="${120 + r() * 460}" r="${24 + r() * 90}" fill="#fff" opacity="${.05 + r() * .07}"/>`).join('');
  const words = k.title.split(' '), lines = ['']; for (const x of words) { if ((lines.at(-1) + ' ' + x).trim().length > 21) lines.push(x); else lines[lines.length - 1] = (lines.at(-1) + ' ' + x).trim(); }
  return svg(w, h, `<defs>${grad('b', c, dark(c, .5), 'x2="1" y2="1"')}</defs><rect width="${w}" height="${h}" fill="url(#b)"/>${dots}<circle cx="360" cy="290" r="136" fill="#fff" opacity=".16"/><circle cx="360" cy="290" r="106" fill="#fff"/>${sign(k.sign, 360, 290, 1.3, c)}${lines.map((l, i) => `<text x="360" y="${496 + i * 54}" font-size="46" font-weight="700" fill="#fff" text-anchor="middle">${l}</text>`).join('')}${mark(w, h)}`);
}

const jobs = [];
for (const p of PEOPLE) if (p.pic) jobs.push([p.pic, p.pic.startsWith('v') ? scene(+p.pic.slice(1)) : face(p), p.role === 'doctor' ? 1.1 : .7]);
for (const c of CLINICS) { jobs.push([`${c.login}_logo`, logo(c), .9]); for (const k of [0, 1, 2]) jobs.push([`${c.login}_${k}`, room(c, k), .9]); }
for (const p of PRODUCTS) jobs.push([p.pic, product(p), .9]);
for (const k of COVERS) jobs.push([k.key, cover(k), 1]);
const uniq = new Map(jobs.map((j) => [j[0], j]));
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const b = await chromium.launch(), page = await b.newPage(); let size = 0;
for (const [name, body, k] of uniq.values()) {
  const url = await page.evaluate(async ([s, k]) => { const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s); await im.decode(); const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/webp', .8); }, [body, k]);
  const buf = Buffer.from(url.split(',')[1], 'base64'); size += buf.length; writeFileSync(new URL(name + '.webp', out), buf);
}
await b.close();
console.log(`Картинок: ${uniq.size}, всего ${(size / 1048576).toFixed(1)} МБ`);
