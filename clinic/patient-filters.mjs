// Пациенты: поля города и пола, возраст и форма фильтров. Отбирает сервер (server/src/patient-filter.js).
import { html, plural } from './core.mjs';
import { has, tr, word } from './i18n.mjs';
import { CITIES, SEX, cityName } from './words-dict.mjs';

const MONTHS = [tr('Январь'), tr('Февраль'), tr('Март'), tr('Апрель'), tr('Май'), tr('Июнь'), tr('Июль'), tr('Август'), tr('Сентябрь'), tr('Октябрь'), tr('Ноябрь'), tr('Декабрь')];
export const numeric = (day) => day.split('-').reverse().join('.');
export const ageText = (birth, today) => { const n = +today.slice(0, 4) - +birth.slice(0, 4) - (today.slice(5) < birth.slice(5) ? 1 : 0); return plural(n, tr('год'), tr('года'), tr('лет')); };

/** Город и пол в карточке. Город латиницей, как в аккаунтах; своё название можно вписать, а знакомое на любом языке станет латиницей. */
export const cityField = (v) => html`<label>Город<input name="city" maxlength="80" value="${v || ''}" list="cities" autocomplete="off"></label><datalist id="cities">${CITIES.map((c) => html`<option value="${c}"></option>`)}</datalist>`;
export const cityOf = (input) => cityName(input.value);
export const sexField = (v) => html`<label>Пол<select name="sex"><option value="">${tr('Не указан')}</option>${SEX.map((s) => html`<option value="${s}" ${s === v ? 'selected' : ''}>${word(s)}</option>`)}</select></label>`;

const NAMES = { birth: tr('дата рождения'), sex: tr('пол'), city: tr('город') };
/** Что в карточке взято из аккаунта пациента, а не внесено медцентром. */
export const accountNote = (v) => v.fromAccount?.length > 0 && html`<p class="muted small">${tr`Из аккаунта пациента: ${v.fromAccount.map((k) => NAMES[k]).join(', ')}`}</p>`;

const select = (name, label, list) => html`<label>${label}<select name="${name}"><option value="">${tr('Не выбрано')}</option>${list.map(([v, t]) => html`<option value="${v}">${t}</option>`)}</select></label>`;
export const filterForm = (cities, doctors, branches) => html`<div class="pgrid">
    ${branches.length > 1 && select('branch', tr('Филиал'), branches.map((b) => [b.id, b.name]))}
    ${select('birthday', tr('День рождения'), [['today', tr('Сегодня')], ['week', tr('Ближайшие 7 дней')], ...MONTHS.map((m, i) => [i + 1, m])])}
    ${select('sex', tr('Пол'), SEX.map((s) => [s, word(s)]))}
    <div class="two"><label>Возраст от<input type="number" name="ageFrom" min="0" max="130"></label><label>Возраст до<input type="number" name="ageTo" min="0" max="130"></label></div>
    ${select('city', tr('Город'), cities.map((c) => [c.name, `${word(c.name)}, ${c.count}`]))}
    ${doctors.length > 0 && select('doctor', tr('Врач'), doctors.map((d) => [d.id, d.name]))}
    ${has('booking') && select('visit', tr('Последнее посещение'), [['month', tr('За последние 30 дней')], ['half', tr('За последние полгода')], ['long', tr('Больше полугода назад')], ['never', tr('Ещё не был')]])}
    ${has('booking') && select('booked', tr('Предстоящая запись'), [['yes', tr('Есть')], ['no', tr('Нет')]])}
    ${select('account', tr('Аккаунт HealKap'), [['yes', tr('Есть')], ['no', tr('Нет')]])}</div>
  <div class="split"><p class="muted small">Подходят только пациенты, у которых это поле заполнено</p><button type="button" class="btn small" data-reset>Сбросить</button></div>`;
