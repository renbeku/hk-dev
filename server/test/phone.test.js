// Телефон с кодом страны: таблица кодов одна в приложении, панели и на сервере; номер принимается в международном виде.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, Client } from './helpers.js';
import { PHONE_CC, PHONE_PATTERN, maskPhone } from '../src/lib.js';

let app, db;
before(async () => { ({ app, db } = await setup()); });
after(async () => { await app.close(); await db.end(); });

test('таблица кодов в phonecc.js (приложение и панель) совпадает с серверной', () => {
  const src = readFileSync(new URL('../../phonecc.js', import.meta.url), 'utf8');
  const list = JSON.parse(src.slice(src.indexOf('const LIST = [') + 13, src.indexOf('];', src.indexOf('const LIST = [')) + 1).replace(/'/g, '"'));
  assert.deepEqual(list, PHONE_CC);
  assert.equal(readFileSync(new URL('../../admin/phonecc.js', import.meta.url), 'utf8'), src, 'admin/phonecc.js — копия (python3 build.py)');
});

test('шаблон номера: код страны и длина номера', () => {
  const re = new RegExp(PHONE_PATTERN);
  for (const ok of ['+37477123456', '+79161234567', '+995555123456', '+12025550123', '+4915112345678', '+442071234567']) assert.ok(re.test(ok), ok);
  for (const bad of ['+3747712345', '+374771234567', '+7916123456', '+99912345678', '37477123456', '+0123456789', '+37477-12345']) assert.ok(!re.test(bad), bad);
  assert.equal(maskPhone('+37477123456'), '+374 77 *** *56');
  assert.equal(maskPhone('+79161234567'), '+7 91 *** *67');
  assert.equal(maskPhone('+995555123456'), '+995 55 *** *56');
});

test('регистрация с номером другой страны; неверный номер отклоняется; маска с кодом страны', async () => {
  const c = new Client(app);
  const base = { role: 'patient', password: 'Secret12', last: 'Ivanov', first: 'Ivan', mid: '', birth: '1990-06-05', sex: 'Мужской', city: 'Ереван' };
  assert.equal((await c.post('/api/app/auth/register', { ...base, login: 'ru_user', email: 'ru@example.com', phone: '+7916123456' })).status, 400);
  const r = await c.post('/api/app/auth/register', { ...base, login: 'ru_user', email: 'ru@example.com', phone: '+79161234567' });
  assert.equal(r.status, 200);
  assert.equal(r.json.me.phoneMask, '+7 91 *** *67');
  const again = await new Client(app).post('/api/app/auth/register', { ...base, login: 'ru_user2', email: 'ru2@example.com', phone: '+79161234567' });
  assert.equal(again.status, 409);
});
