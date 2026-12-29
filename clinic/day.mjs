// Время на шкале дня: перевод между моментом и местными минутами филиала. Общее для смен и записей.
import { $$ } from './core.mjs';
export const min = (hm) => +hm.slice(0, 2) * 60 + +hm.slice(3);
export const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
/** Местные день и минуты момента времени. */
export function local(d, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
/** Обратно: момент времени по местному дню и минутам. Второй проход нужен в сутки перевода часов. */
export function moment(day, m, tz) {
  const want = Date.parse(day + 'T00:00:00Z') + m * 60000;
  let t = want;
  for (let i = 0; i < 2; i++) { const l = local(t, tz); t += want - (Date.parse(l.day + 'T00:00:00Z') + l.min * 60000); }
  return new Date(t).toISOString();
}
/** Записи, которые идут одновременно, встают рядом. list: [{ a, b }] одного столбца. Ответ: запись → часть стиля с местом. */
export function lanes(list, key = (x) => x.id) {
  const out = new Map(), all = [...list].sort((x, y) => x.a - y.a || x.b - y.b); let group = [], end = -1;
  const flush = () => { const n = Math.max(0, ...group.map((g) => g.lane)) + 1; if (n > 1) for (const g of group) out.set(key(g.x), `;left:calc(${(g.lane * 100) / n}% + 4px);right:auto;width:calc(${100 / n}% - 6px)`); group = []; };
  for (const x of all) {
    if (x.a >= end) flush();
    let lane = 0; while (group.some((g) => g.lane === lane && g.x.b > x.a)) lane++;
    group.push({ x, lane }); end = Math.max(end, x.b);
  }
  flush(); return out;
}
/** Размеры из data-css: атрибут style запрещён политикой страницы, правка из кода разрешена. */
export const place = (el) => { for (const n of $$('[data-css]', el)) n.style.cssText = n.dataset.css; };
