// Языки кабинета: русский в коде, английский и армянский в dict.mjs. Переводятся только наши тексты:
// строки в tr(…) и неизменяемые части шаблонов html`…`. Имена, сообщения и другие данные сюда не попадают.
export const LANGS = { ru: 'Русский', en: 'English', hy: 'Հայերեն' };
const KEY = 'hk_clinic_lang';
const saved = globalThis.localStorage?.getItem(KEY);
const system = String(globalThis.navigator?.language || 'ru').slice(0, 2);
/** Выбранный язык, иначе язык компьютера, иначе русский. */
export const LANG = LANGS[saved] ? saved : LANGS[system] ? system : 'ru';
export const setLang = (l) => { localStorage.setItem(KEY, l); location.reload(); };
if (globalThis.document) document.documentElement.lang = LANG;

const dict = new Map(), words = new Map();
if (LANG !== 'ru') {
  const i = LANG === 'en' ? 1 : 2;
  for (const row of (await import('./dict.mjs')).default) dict.set(row[0], row[i]);
  for (const row of (await import('./words-dict.mjs')).default) words.set(row[0], row[i]);
}
/** Стандартное слово из данных: специальность, город, «Основной филиал». Своё название остаётся как есть. */
export const word = (s) => words.get(s) ?? s ?? '';

export const CYR = /[А-Яа-яЁё]/;
const join = (parts) => parts.reduce((s, p, i) => s + (i ? `{${i}}` : '') + p, '');
/** Разобрать «Осталось {1}» обратно на части и порядок подстановок: в переводе он бывает другим. */
const split = (s) => { const parts = [], order = []; let at = 0; for (const m of s.matchAll(/\{(\d+)\}/g)) { parts.push(s.slice(at, m.index)); order.push(m[1] - 1); at = m.index + m[0].length; } return { parts: [...parts, s.slice(at)], order }; };

/** Русские тексты шаблона разметки: между тегами и в подписях полей. */
export const markup = (src, fn) => src
  .replace(/(\s(?:placeholder|aria-label|title|alt)=")([^"]*)(")/g, (all, a, s, b) => (CYR.test(s) ? a + fn(s) + b : all))
  .replace(/(^|>)([^<>]+)(?=<|$)/g, (all, a, s) => { const k = s.trim(); return CYR.test(k) ? a + s.replace(k, () => fn(k)) : all; });
const one = (k) => dict.get(k) ?? k;

const cache = new WeakMap();
/** Части шаблона html`…` на выбранном языке. */
export function parts(p) {
  if (LANG === 'ru') return null;
  let r = cache.get(p);
  if (!r) cache.set(p, r = split(markup(join(p), one)));
  return r;
}
/** Перевод строки: tr('Сегодня') или tr`Осталось ${n}`. */
export function tr(s, ...vals) {
  if (typeof s === 'string') return one(s);
  if (LANG === 'ru') return s.reduce((r, p, i) => r + vals[i - 1] + p);
  return one(join(s)).replace(/\{(\d+)\}/g, (_, n) => vals[n - 1]);
}

// ---- Даты и числа. Армянских названий в Chromium нет, поэтому они здесь. ----
export const LOCALE = { ru: 'ru-RU', en: 'en-GB', hy: 'ru-RU' }[LANG];
const HY = {
  weekday: { long: ['կիրակի', 'երկուշաբթի', 'երեքշաբթի', 'չորեքշաբթի', 'հինգշաբթի', 'ուրբաթ', 'շաբաթ'], short: ['կիր', 'երկ', 'երք', 'չրք', 'հնգ', 'ուրբ', 'շբթ'] },
  month: { long: ['հունվարի', 'փետրվարի', 'մարտի', 'ապրիլի', 'մայիսի', 'հունիսի', 'հուլիսի', 'օգոստոսի', 'սեպտեմբերի', 'հոկտեմբերի', 'նոյեմբերի', 'դեկտեմբերի'], short: ['հնվ', 'փտվ', 'մրտ', 'ապր', 'մյս', 'հնս', 'հլս', 'օգս', 'սեպ', 'հոկ', 'նոյ', 'դեկ'] },
};
/** Дата словами. d это полдень нужного дня по UTC. */
export function dateText(d, o) {
  if (LANG !== 'hy') return new Intl.DateTimeFormat(LOCALE, { ...o, timeZone: 'UTC' }).format(d);
  const day = o.month && `${HY.month[o.month][d.getUTCMonth()]} ${d.getUTCDate()}`, w = o.weekday && HY.weekday[o.weekday][d.getUTCDay()];
  return [w, day].filter(Boolean).join(', ');
}
/** Число со словом. Формы для русского: 1 запись, 2 записи, 5 записей. В английском две формы, в армянском после числа одна. */
export function plural(n, one_, few, many) {
  if (LANG === 'ru') { const a = n % 10, b = n % 100; return n + ' ' + (a === 1 && b !== 11 ? one_ : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many); }
  return n + ' ' + (n === 1 ? one_ : many);
}
