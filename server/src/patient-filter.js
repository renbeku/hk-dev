// Пациенты медцентра: дата рождения, пол и город и отбор по ним.
// Сначала берём то, что внёс медцентр. Если он не заполнил, а пациент при записи разрешил, берём из его аккаунта (clinic-consent.js).
// Привязка по нику, которую сделал сотрудник, ничего не открывает: иначе по чужому нику можно было бы узнать возраст и пол.
// В базе медцентра эти поля зашифрованы, поэтому отбор идёт здесь, а не в SQL.
import { cityName } from '../../clinic/words-dict.mjs';   // город всегда латиницей
import { SHARED } from './clinic-consent.js';
import { HttpError } from './lib.js';
import { addDays } from './zone.js';

export const SEX = ['Женский', 'Мужской'];
/** Данные аккаунта u для пациента p, если он разрешил это медцентру. */
export const ACCOUNT = `CASE WHEN ${SHARED('p.clinic_id')}
  THEN json_build_object('birth', to_char(u.birth, 'YYYY-MM-DD'), 'sex', u.sex, 'city', nullif(u.city, '')) END AS account_data`;
const FIELDS = ['birth', 'sex', 'city'];
/** own: расшифрованные поля медцентра. fromAccount: что взято из аккаунта пациента. */
export const personOf = (own, account) => ({ ...Object.fromEntries(FIELDS.map((k) => [k, (k === 'city' ? cityName(own[k] || account?.[k]) : own[k] || account?.[k]) || ''])), fromAccount: FIELDS.filter((k) => !own[k] && account?.[k]) });

/** Полных лет на этот день. */
export const ageOn = (birth, today) => (birth ? +today.slice(0, 4) - +birth.slice(0, 4) - (today.slice(5) < birth.slice(5) ? 1 : 0) : null);
/** Дни рождения за days дней с today: «ММ-ДД». Родившихся 29 февраля в обычный год поздравляют 28 февраля. */
function birthdays(today, days) {
  const out = new Set();
  for (let i = 0; i < days; i++) { const d = addDays(today, i); out.add(d.slice(5)); if (d.slice(5) === '02-28' && addDays(d, 1).slice(5) === '03-01') out.add('02-29'); }
  return out;
}

const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
/** Условия отбора. birthday: сегодня, ближайшие 7 дней или номер месяца. */
export const FILTERS = { sex: { enum: SEX }, city: { type: 'string', maxLength: 80 }, ageFrom: int(0, 130), ageTo: int(0, 130), birthday: { type: 'string', pattern: '^(today|week|([1-9]|1[0-2]))$' },
  visit: { enum: ['month', 'half', 'long', 'never'] }, booked: { enum: ['yes', 'no'] }, account: { enum: ['yes', 'no'] }, doctor: { type: 'string', format: 'uuid' } };
export const filtering = (f) => Object.keys(FILTERS).some((k) => f[k] !== undefined && f[k] !== '');
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Проверка пациента. Условия строгие: подходит только тот, у кого поле заполнено и выполнены все сразу. */
export function matcher(f, today, now = Date.now()) {
  if (f.ageFrom !== undefined && f.ageTo !== undefined && f.ageFrom > f.ageTo) throw new HttpError(400, 'bad_age');
  const days = f.birthday === 'today' ? birthdays(today, 1) : f.birthday === 'week' ? birthdays(today, 7) : null, ago = (d) => now - d * 864e5;
  return (p) => {
    const age = ageOn(p.birth, today), last = p.last && +new Date(p.last);
    if (f.sex && p.sex !== f.sex) return false;
    if (f.city && !same(p.city, cityName(f.city))) return false;
    if (f.ageFrom !== undefined && (age === null || age < f.ageFrom)) return false;
    if (f.ageTo !== undefined && (age === null || age > f.ageTo)) return false;
    if (f.birthday && !(p.birth && (days ? days.has(p.birth.slice(5)) : +p.birth.slice(5, 7) === +f.birthday))) return false;
    if (f.visit === 'never' && last) return false;
    if (f.visit === 'month' && !(last > ago(30))) return false;
    if (f.visit === 'half' && !(last > ago(183))) return false;
    if (f.visit === 'long' && !(last && last <= ago(183))) return false;
    if (f.booked && !!p.next !== (f.booked === 'yes')) return false;
    if (f.account && !!p.nick !== (f.account === 'yes')) return false;
    return true;
  };
}
