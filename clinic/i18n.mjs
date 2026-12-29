// Языки кабинета: русский в коде, английский и армянский в dict.mjs. Переводятся только наши тексты:
// строки в tr(…) и неизменяемые части шаблонов html`…`. Имена, сообщения и другие данные сюда не попадают.
import { has as hasIn, isClinic, kindText } from './kinds.mjs';

export const LANGS = { ru: 'Русский', en: 'English', hy: 'Հայերեն' };
const KEY = 'hk_clinic_lang';
const saved = globalThis.localStorage?.getItem(KEY);
const system = String(globalThis.navigator?.language || 'ru').slice(0, 2);
/** Выбранный язык, иначе язык компьютера, иначе русский. */
export const LANG = LANGS[saved] ? saved : LANGS[system] ? system : 'ru';
export const setLang = (l) => { localStorage.setItem(KEY, l); location.reload(); };
if (globalThis.document) document.documentElement.lang = LANG;

// Вид учреждения последнего вошедшего на этом компьютере: тексты про медцентр в аптеке и лаборатории говорят своё слово. Меняется вместе со страницей (main.mjs).
const KIND_KEY = 'hk_clinic_kind', known = globalThis.localStorage?.getItem(KIND_KEY);
export const KIND = ['pharmacy', 'lab'].includes(known) ? known : 'clinic';
/** true: вид другой, и страницу нужно открыть заново. */
export const setKind = (k = 'clinic') => { if (k === KIND) return false; localStorage.setItem(KIND_KEY, k); return localStorage.getItem(KIND_KEY) === k; };
/** Есть ли у этого учреждения врачи, запись, пациенты, услуги. */
export const has = (what) => hasIn(KIND, what);
export const center = isClinic(KIND), LAB = KIND === 'lab';
const plain = LANG === 'ru' && center;   // тексты в коде уже такие, какие нужны

const dict = new Map(), words = new Map();
if (LANG !== 'ru') {
  const i = LANG === 'en' ? 1 : 2;
  for (const row of (await import('./dict.mjs')).default) dict.set(row[0], row[i]);
  for (const row of (await import('./words-dict.mjs')).default) words.set(row[0], row[i]);
}
/** Стандартное слово из данных: специальность, город, «Основной филиал». Своё название остаётся как есть. */
export const word = (s) => words.get(s) ?? s ?? '';

/** Название приёма, которое подставляет приложение: «Консультация: терапевт», «Первичный приём». Своё название услуги не меняется. */
export function serviceText(s) {
  const m = LANG !== 'ru' && /^Консультация: (.+)$/.exec(s || '');
  if (!m) return word(s);
  const spec = word(m[1][0].toUpperCase() + m[1].slice(1));
  return `${word('Консультация')}${LANG === 'hy' ? '՝' : ':'} ${/^\p{L}\p{Lu}/u.test(spec) ? spec : spec[0].toLowerCase() + spec.slice(1)}`;
}

// Поиск по имени: слова в любом порядке, с «Dr» и без него, имя латиницей находится русскими и армянскими буквами (та же таблица в app.js).
const LAT = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
  ա:'a',բ:'b',գ:'g',դ:'d',ե:'e',զ:'z',է:'e',ը:'y',թ:'t',ժ:'zh',ի:'i',լ:'l',խ:'kh',ծ:'ts',կ:'k',հ:'h',ձ:'dz',ղ:'gh',ճ:'ch',մ:'m',յ:'y',ն:'n',շ:'sh',ո:'o',չ:'ch',պ:'p',ջ:'j',ռ:'r',ս:'s',վ:'v',տ:'t',ր:'r',ց:'ts',ւ:'v',փ:'p',ք:'k',և:'ev',օ:'o',ֆ:'f' };
const fold = (s) => String(s || '').toLowerCase().replace(/['’`ʼ]/g, '').replace(/ու/g, 'u').replace(/[а-яёա-և]/g, (c) => LAT[c] ?? c).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}@_]+/gu, ' ').trim();
/** Все слова запроса есть в тексте. */
export const matches = (q, text) => { const t = fold(text), all = fold(q).split(' '), words = all.filter((w) => !/^(dr|doctor|doktor|vrach|bzhishk)$/.test(w)); return (words.length ? words : all).every((w) => t.includes(w)); };

export const CYR = /[А-Яа-яЁё]/;
const join = (parts) => parts.reduce((s, p, i) => s + (i ? `{${i}}` : '') + p, '');
/** Разобрать «Осталось {1}» обратно на части и порядок подстановок: в переводе он бывает другим. */
const split = (s) => { const parts = [], order = []; let at = 0; for (const m of s.matchAll(/\{(\d+)\}/g)) { parts.push(s.slice(at, m.index)); order.push(m[1] - 1); at = m.index + m[0].length; } return { parts: [...parts, s.slice(at)], order }; };

/** Русские тексты шаблона разметки: между тегами и в подписях полей. */
export const markup = (src, fn) => src
  .replace(/(\s(?:placeholder|aria-label|title|alt)=")([^"]*)(")/g, (all, a, s, b) => (CYR.test(s) ? a + fn(s) + b : all))
  .replace(/(^|>)([^<>]+)(?=<|$)/g, (all, a, s) => { const k = s.trim(); return CYR.test(k) ? a + s.replace(k, () => fn(k)) : all; });
const one = (k) => kindText(dict.get(k) ?? k, KIND);

const cache = new WeakMap();
/** Части шаблона html`…` на выбранном языке. */
export function parts(p) {
  if (plain) return null;
  let r = cache.get(p);
  if (!r) {
    // Скобки из самой разметки, например pattern="[0-9]{6}", это не подстановки: прячем их на время разбора.
    r = split(markup(join(p.map((s) => s.replace(/\{(?=\d+\})/g, '\0'))), one));
    r.parts = r.parts.map((s) => s.replaceAll('\0', '{'));
    cache.set(p, r);
  }
  return r;
}
/** Перевод строки: tr('Сегодня') или tr`Осталось ${n}`. */
export function tr(s, ...vals) {
  if (typeof s === 'string') return one(s);
  if (plain) return s.reduce((r, p, i) => r + vals[i - 1] + p);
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
/** Месяц с годом: «декабрь 2026». month в виде «2026-12». */
export function monthText(month) {
  const d = new Date(month + '-15T12:00:00Z');
  if (LANG === 'hy') return `${HY.month.long[d.getUTCMonth()].replace(/ի$/, '')} ${d.getUTCFullYear()}`;
  return new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d).replace(/\s*г\.$/, '');
}
/** Число со словом. Формы для русского: 1 запись, 2 записи, 5 записей. В английском две формы, в армянском после числа одна. */
export function plural(n, one_, few, many) {
  if (LANG === 'ru') { const a = n % 10, b = n % 100; return n + ' ' + (a === 1 && b !== 11 ? one_ : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many); }
  return n + ' ' + (n === 1 ? one_ : many);
}
