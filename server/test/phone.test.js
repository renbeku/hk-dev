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

test('медцентр с номером другой страны: неверный номер отклоняется, верный становится номером для связи на странице', async () => {
  const c = new Client(app);
  const base = { role: 'clinic', password: 'Secret12', city: 'Ереван', clinicName: 'Мед Ру', address: 'Абовяна 2' };
  assert.equal((await c.post('/api/app/auth/register', { ...base, login: 'ru_clinic', email: 'ru@example.com', phone: '+7916123456' })).status, 400);
  const r = await c.post('/api/app/auth/register', { ...base, login: 'ru_clinic', email: 'ru@example.com', phone: '+79161234567' });
  assert.equal(r.status, 200); assert.equal(r.json.pending, true);
  const row = (await db.query(`SELECT u.phone_hash, p.public_phone FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.login = 'ru_clinic'`)).rows[0];
  assert.deepEqual(row, { phone_hash: null, public_phone: '+79161234567' }, 'номер на странице, не в аккаунте');
  // пациент с номером: номер не сохраняется
  const p = await new Client(app).post('/api/app/auth/register', { role: 'patient', password: 'Secret12', last: 'Ivanov', first: 'Ivan', mid: '', birth: '1990-06-05', sex: 'Мужской', city: 'Ереван', login: 'ru_user', email: 'ru2@example.com', phone: '+79161234567' });
  assert.equal(p.status, 200); assert.equal(p.json.me.phoneMask, null);
});

test('миграция 053: сохранённые раньше телефоны пациентов и врачей удаляются, номер медцентра на странице остаётся', async () => {
  const mk = async (role, login) => (await db.query(`INSERT INTO users(role, login, display_name, phone_hash, phone_enc, phone_mask) VALUES($1,$2,'X','h_'||$2,'enc','+374 77 *** *01') RETURNING id`, [role, login])).rows[0].id;
  const pat = await mk('patient', 'mig_pat'), doc = await mk('doctor', 'mig_doc'), cl = await mk('clinic', 'mig_cl');
  await db.query(`INSERT INTO profiles(user_id, kind, public_phone) VALUES($1,'doctor','+37477000001'),($2,'clinic','+37477000002')`, [doc, cl]);
  await db.query(readFileSync(new URL('../migrations/053_no_account_phones.sql', import.meta.url), 'utf8'));
  const u = (await db.query(`SELECT count(*)::int n FROM users WHERE id = ANY($1) AND (phone_hash IS NOT NULL OR phone_enc IS NOT NULL OR phone_mask IS NOT NULL)`, [[pat, doc, cl]])).rows[0].n;
  assert.equal(u, 0, 'телефоны аккаунтов удалены');
  const p = (await db.query('SELECT kind, public_phone FROM profiles WHERE user_id = ANY($1) ORDER BY kind', [[doc, cl]])).rows;
  assert.deepEqual(p, [{ kind: 'clinic', public_phone: '+37477000002' }, { kind: 'doctor', public_phone: '' }]);
});
