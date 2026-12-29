// Поиск и сортировка в HealMarket: настоящий код из app.js на выдуманных товарах.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../app.js', import.meta.url), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); assert.ok(i > 0 && j > i, a); return src.slice(i, j); };
const good = (id, title, price, o = {}) => ({ id, title, price, category: 'Приборы', currency: 'USD', kind: 'product', seller: { uid: 'c1', name: 'Nova Clinic', login: 'nova' }, ...o });
const box = vm.createContext({ window: { HK_T: (s) => ({ 'Приборы': 'Devices', 'Чекап': 'Checkup' })[s] || s }, DOCS: [{ uid: 'c1', city: 'Gyumri', cityWords: 'Гюмри Գյումրի' }], activeCat: 'Все', marketInput: { value: '' }, marketSort: 'new',
  PRODUCTS: [good('a', 'Тонометр', 48), good('b', 'Термометр', 9), good('c', 'Чистка', 30, { category: 'Чекапы', kind: 'checkup', seller: { uid: 'c2', name: 'Аптека Астра', login: 'astra' } }), good('d', 'Весы', 100, { currency: 'AMD' }), good('z', 'Демо термометр', 1, { demo: true })] });
vm.runInContext(cut('const LAT = ', '/** Всё, по чему находится врач').replace(/const /g, 'var ') + cut('const goodsWords = ', 'function resetMarket').replace(/const (goodsWords)/, 'var $1'), box);
const ids = (q = '', sort = 'new', cat = 'Все') => { box.marketInput.value = q; box.marketSort = sort; box.activeCat = cat; return vm.runInContext('marketList()', box).map((p) => p.id).join(''); };

test('находит по названию, категории, продавцу, нику и городу на трёх языках', () => {
  assert.equal(ids(), 'abcdz');
  assert.equal(ids('термо'), 'bz'); assert.equal(ids('  ТЕРМОМЕТР  '), 'bz'); assert.equal(ids('devices'), 'abdz'); assert.equal(ids('приборы'), 'abdz');
  assert.equal(ids('астра'), 'c'); assert.equal(ids('@astra'), 'c'); assert.equal(ids('checkup'), 'c');
  for (const q of ['Gyumri', 'гюмри', 'Գյումրի']) assert.equal(ids(q), 'abdz', q);
  assert.equal(ids('тонометр nova'), 'a'); assert.equal(ids('нет такого'), '');
  assert.equal(ids('nova', 'new', 'Чекапы'), '');
});
test('по цене: внутри одной валюты, демо всегда последними, порядок с сервера не портится', () => {
  assert.equal(ids('', 'low'), 'dbcaz'); assert.equal(ids('', 'high'), 'dacbz'); assert.equal(ids('', 'new'), 'abcdz');
});
