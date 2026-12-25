// Перевод разметки кабинета: скобки из самой разметки не путаются с подстановками, поля кода принимают 6 цифр на всех языках.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = { hk_clinic_lang: 'ru' };
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k) => store[k] ?? null, setItem() {} }, configurable: true });

for (const lang of ['en', 'hy']) test(`шаблоны кабинета на языке ${lang}`, async () => {
  store.hk_clinic_lang = lang;
  const { LANG, parts } = await import(`../../clinic/i18n.mjs?${lang}`);
  assert.equal(LANG, lang);
  const quasis = (s) => s;
  const field = parts(quasis`<label>${0}<input name="${1}" pattern="[0-9]{6}" minlength="6"></label>`);
  assert.deepEqual(field.parts, ['<label>', '<input name="', '" pattern="[0-9]{6}" minlength="6"></label>']);
  assert.deepEqual(field.order, [0, 1]);
  const text = parts(quasis`<button>Назад</button><i data-x="{1}">${0}</i>`);
  assert.ok(!/[а-яё]/i.test(text.parts.join('')), 'текст переведён');
  assert.equal(text.parts[1], '</i>');
  assert.ok(text.parts[0].endsWith('<i data-x="{1}">'));
});
