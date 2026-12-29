// Поздравления пациентов от имени медцентра: поводы, тексты и кому их можно отправить.
// Решение владельца HealKap от 26.12.2026: получают все пациенты с аккаунтом с 16 лет, под каждым поздравлением «Не получать».
// Текст готовый, без рекламы, цен и ссылок. Переводы в lang.js.
import { ADULT, SHARED } from './clinic-consent.js';
import { matcher } from './patient-filter.js';

const WOMAN = 'Женский';
/** Поводы. from и till: дни, когда можно отправить («ММ-ДД», включительно); у дня рождения их нет, он у каждого свой. */
export const OCCASIONS = {
  birthday: { title: 'С днём рождения!', text: 'Желаем вам крепкого здоровья, радости и добрых дней.' },
  new_year: { title: 'С Новым годом!', text: 'Пусть новый год принесёт вам здоровье, спокойствие и радость.', from: '12-25', till: '01-07' },
  women: { title: 'С 8 Марта!', text: 'Желаем вам здоровья, тепла и весеннего настроения.', from: '03-07', till: '03-08' },
  health: { title: 'С Всемирным днём здоровья!', text: 'Берегите себя и своих близких. Желаем вам крепкого здоровья.', from: '04-07', till: '04-07' },
};
export const KIND = 'clinic_greeting';
export const messageOf = (occasion, clinic) => ({ kind: KIND, title: OCCASIONS[occasion].title, body: `${clinic}. ${OCCASIONS[occasion].text}` });
/** Можно ли отправить в этот день. Новый год переходит через конец декабря. */
export function isOpen(occasion, day) {
  const { from, till } = OCCASIONS[occasion], d = day.slice(5);
  return !from || (from <= till ? d >= from && d <= till : d >= from || d <= till);
}
/** За какой год поздравление: в декабре поздравляют уже со следующим. */
export const yearOf = (occasion, day) => +day.slice(0, 4) + (occasion === 'new_year' && day.slice(5) >= OCCASIONS.new_year.from ? 1 : 0);

/** Подходит ли человек под повод. person: { birth, sex }. */
const suits = (occasion, person, day) => (occasion === 'birthday' ? matcher({ birthday: 'today' }, day)(person) : occasion === 'women' ? person.sex === WOMAN : true);
/**
 * Число для медцентра. Меньше пяти точно не называем: по одному человеку можно было бы понять, у кого день рождения или кто отказался.
 * Имя получателя видно, только если он разрешил медцентру видеть данные аккаунта (SHARED в clinic-consent.js).
 */
export const roughly = (n) => (n && n < 5 ? 'few' : n);

/** Пациенты p со всем, что нужно для решения. $1: медцентр, $2: день по времени медцентра; условие границы сотрудника добавляет вызывающий. */
export const PEOPLE = `SELECT p.id, p.birth_enc, p.sex_enc, p.city_enc, u.id AS user_id, u.birth IS NOT NULL AND ${ADULT} AS adult,
    json_build_object('birth', coalesce(to_char(u.birth, 'YYYY-MM-DD'), ''), 'sex', coalesce(u.sex, '')) AS account,
    EXISTS (SELECT 1 FROM appointments a WHERE a.clinic_patient_id = p.id AND a.patient_id = u.id AND a.source = 'app') AS booked,
    EXISTS (SELECT 1 FROM clinic_greeting_offs o WHERE o.user_id = u.id AND o.clinic_id = p.clinic_id)
      OR EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = u.id AND b.blocked_id = p.clinic_id) AS off, ${SHARED('p.clinic_id')} AS shared,
    ARRAY(SELECT g.occasion || g.year FROM clinic_greeting_people g WHERE g.patient_id = p.id) AS had,
    EXISTS (SELECT 1 FROM clinic_greeting_people g WHERE g.patient_id = p.id AND g.day = $2::date) AS today
  FROM clinic_patients p LEFT JOIN users u ON u.id = p.user_id AND u.status = 'active' AND u.is_open WHERE p.clinic_id = $1`;

/**
 * Единственное место, где решается, кому можно отправить. Возвращает 'to' или причину отказа; null: повод не про этого человека.
 * Аккаунт считается своим, только если человек сам записался в медцентр из приложения: ник, который вписал сотрудник, ничего не открывает.
 * own: что внёс медцентр. Дату рождения и пол из аккаунта сервер сверяет сам, медцентру они при этом не видны.
 */
export function verdict(p, occasion, day, own) {
  const linked = p.user_id && p.booked;
  if (!suits(occasion, linked ? p.account : own, day)) return null;
  if (!linked) return 'account';
  if (!p.adult) return 'young';
  if (p.off) return 'off';
  if (p.had.includes(occasion + yearOf(occasion, day))) return 'sent';
  return p.today ? 'today' : 'to';
}
