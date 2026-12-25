// Правило имён: врач — «Dr Имя Фамилия» (полное ФИО только на его странице), пациент публично — только имя.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { drName, firstName, pubName, careName } from '../src/names.js';

let app, db;
before(async () => { ({ app, db } = await setup()); });
after(async () => { await app.close(); await db.end(); });

test('имена: JS и SQL дают одно и то же', async () => {
  const cases = [['Magomedova Zarema Kamaludinovna', 'doctor'], ['Petrosyan Aram', 'patient'], ['Ren', 'doctor'], ['  Sargsyan   Lilit  ', 'patient'], ['Медцентр Альфа', 'clinic']];
  assert.equal(drName('Magomedova Zarema Kamaludinovna'), 'Dr Zarema Magomedova');
  assert.equal(firstName('Petrosyan Aram'), 'Aram');
  assert.equal(pubName('Медцентр Альфа', 'clinic'), 'Медцентр Альфа');
  assert.equal(careName('Petrosyan Aram', 'patient'), 'Petrosyan Aram');
  for (const [n, r] of cases) {
    const row = (await db.query('SELECT hk_pub_name($1, $2) AS p, hk_care_name($1, $2) AS c', [n, r])).rows[0];
    assert.equal(row.p, pubName(n, r), n); assert.equal(row.c, careName(n, r), n);
  }
});

test('поиск по имени: порядок слов, «Dr», кириллица; таблица букв одна в приложении, кабинете и на сервере', async () => {
  const { nameWords, nameHas } = await import('../src/lib.js'), { readFileSync } = await import('node:fs');
  const lat = (f) => /const LAT = \{([^]*?)\};/.exec(readFileSync(new URL('../../' + f, import.meta.url), 'utf8'))[1].replace(/\s/g, '');
  assert.equal(lat('server/src/lib.js'), lat('app.js')); assert.equal(lat('clinic/i18n.mjs'), lat('app.js'));
  const has = async (q, name = 'Doctorov Petr Sergeevich') => (await db.query(`SELECT coalesce(${nameHas('$2::text', '$1')}, false) AS ok`, [nameWords(q), name])).rows[0].ok;
  for (const q of ['Dr Petr Doctorov', 'petr doctorov', 'Doctorov Petr', 'Доктор Петр', 'Բժիշկ petr', 'Serg']) assert.equal(await has(q), true, q);
  for (const q of ['Dr Anna', 'petr ivanov', '%', '']) assert.equal(await has(q), false, q);
  assert.equal(await has('Клиника север', 'Клиника Север'), true);
  assert.equal(await has('Саргсян', 'Sargsyan Lilit'), true); assert.equal(await has('Սարգսյան', 'Sargsyan Lilit'), true);
});
