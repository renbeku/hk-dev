// Город везде латиницей: список одинаков в приложении и кабинете, сервер приводит к нему любой ввод, прежние записи переводит миграция.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './helpers.js';
import ROWS, { CITIES, TOWN, cityInside, cityName, cityWords } from '../../clinic/words-dict.mjs';

const read = (f) => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
let app, db;
before(async () => { ({ app, db } = await setup()); });
after(async () => { await app.close(); await db.end(); });

// Написания, которые миграция 118 пропускала: другой регистр, пробелы, дефис.
const ODD = { 'ереван': 'Yerevan', ' ЕРЕВАН ': 'Yerevan', 'yerevan': 'Yerevan', 'YEREVAN ': 'Yerevan', 'Санкт — Петербург': 'Saint Petersburg', 'ԵՐԵՎԱՆ': 'Yerevan', 'Երեւան': 'Yerevan', 'Санкт Петербург': 'Saint Petersburg', 'САНКТ-ПЕТЕРБУРГ': 'Saint Petersburg', 'Սանկտ-Պետերբուրգ': 'Saint Petersburg', 'Saint-Petersburg': 'Saint Petersburg', 'Էջմիածին': 'Vagharshapat', 'Echmiadzin': 'Vagharshapat', 'эчмиадзин': 'Vagharshapat', 'ԻՋԵՎԱՆ': 'Ijevan' };

test('город: список один, любой язык приводится к латинице', () => {
  const list = eval(/const CITIES = (\[.*?\]);/.exec(read('auth.js'))[1]);
  assert.deepEqual(list, CITIES);
  for (const c of CITIES) { assert.match(c, /^[A-Z][a-z]+$/); const row = ROWS.find((r) => r[1] === c); assert.ok(row, c); for (const w of row) assert.equal(cityName(` ${w} `), c); }
  assert.equal(cityName('Erevan'), 'Yerevan'); assert.equal(cityName(' Абаран '), 'Абаран'); assert.equal(cityName(undefined), '');
  for (const [w, c] of Object.entries(ODD)) assert.equal(cityName(w), c, w);
  assert.ok(cityInside('Ереван, улица Абовяна, 12', 'Yerevan')); assert.ok(!cityInside('улица Абовяна, 12', 'Yerevan')); assert.ok(!cityInside('улица', ''));
});

test('город: в приложении его находят по-русски и по-армянски', () => {
  const src = read('app.js'), take = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
  const fold = new Function(`${take('const LAT = ', '/** Все слова запроса')}\nreturn fold;`)();
  for (const [ru, en, hy] of ROWS.filter((r) => CITIES.includes(r[1]) || r[1] === 'Moscow')) { const t = fold(`${en} ${cityWords(en)}`); for (const w of [ru, en, hy]) assert.ok(fold(w).split(' ').every((x) => t.includes(x)), `${w}: ${fold(w)} нет в «${t}»`); }
});

test('город: миграция переводит прежние записи и не трогает остальные', async () => {
  const add = async (city) => (await db.query("INSERT INTO users(role, display_name, city) VALUES('patient','City Test',$1) RETURNING id", [city])).rows[0].id;
  const ids = await Promise.all(['Ереван', ' Гюмри ', 'Երևան', 'Erevan', 'Абаран', ''].map(add));
  await db.query(read('server/migrations/118_city_latin.sql'));
  const got = []; for (const id of ids) got.push((await db.query('SELECT city FROM users WHERE id = $1', [id])).rows[0].city);
  assert.deepEqual(got, ['Yerevan', 'Gyumri', 'Yerevan', 'Yerevan', 'Абаран', '']);
});

test('город: вторая миграция не смотрит на регистр, пробелы и дефис, незнакомые города не меняет', async () => {
  const sql = read('server/migrations/120_city_spelling.sql');
  assert.deepEqual(Object.fromEntries([...sql.matchAll(/\('([^']+)', '([^']+)'\)/g)].map((m) => [m[1], m[2]])), Object.fromEntries(TOWN));
  const add = async (city) => (await db.query("INSERT INTO users(role, display_name, city) VALUES('patient','City Test',$1) RETURNING id", [city])).rows[0].id;
  const other = [' абаран ', 'Новый Ереван', 'Нью-Йорк', '', 'Yerevan'], want = { ...ODD, ...Object.fromEntries(other.map((c) => [c, c])) }, ids = {};
  for (const c of ROWS.filter((r) => CITIES.includes(r[1]))) for (const w of c) want[w.toUpperCase()] = c[1];
  for (const c of Object.keys(want)) ids[c] = await add(c);
  for (let i = 0; i < 2; i++) { // второй прогон ничего не меняет
    await db.query(sql);
    for (const [c, id] of Object.entries(ids)) assert.equal((await db.query('SELECT city FROM users WHERE id = $1', [id])).rows[0].city, want[c], c);
  }
});
