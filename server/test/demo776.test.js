// Демо профили из панели: создать, показать, скрыть, удалить; города латиницей и у группы, созданной до этой правки.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { createDemo, deleteDemo } from '../src/demo.js';

let app, db, owner, key, person;
const P = '/api/panel/demo776', D = '/api/app/demo776', batch = 'HK-20261228-776';
const LATIN = ['Kazan', 'Krasnodar', 'Moscow', 'Novosibirsk', 'Rostov on Don', 'Saint Petersburg', 'Sochi', 'Yekaterinburg'];
const list = async () => (await owner.get(P)).json;
const act = async (action, extra = {}) => { await owner.stepup(key); return owner.post(P, { batch, revision: (await list()).revision, action, confirm: true, reason: 'Проверка демо', ...extra }); };
const cities = (rows) => [...new Set(rows.map((p) => p.city))].sort();
/** В текстах для людей нет русских городов, тире и дефисов вместо тире. */
const clean = (rows) => {
  assert.deepEqual(cities(rows), LATIN);
  for (const p of rows) {
    assert.ok(Array.isArray(p.hours));
    for (const h of p.hours) assert.match(h, /^((Пн|Вт|Ср|Чт|Пт|Сб|Вс), )+с \d\d:\d\d до \d\d:\d\d$/);
    assert.doesNotMatch(p.bio, / - |[–—]/);
  }
};

before(async () => {
  ({ app, db } = await setup());
  person = new Client(app); assert.equal((await person.post('/api/app/auth/sms/verify', { phone: '+37499830001', code: '123456' })).status, 200);
  const token = tokenFrom(cli('owner-init', 'Gor')); key = new Authenticator();
  const c = new Client(app); await c.enroll(token, key); await c.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(key);
});
after(async () => { await app.close(); });

test('создать, показать, скрыть и удалить: в поиске только врачи и медцентры', async () => {
  assert.equal((await act('create')).status, 200);
  let d = await list();
  assert.equal(d.profiles.length, 776); assert.equal(d.visible, false); clean(d.profiles);
  assert.deepEqual(cities((await db.query('SELECT city FROM hk_demo_profiles')).rows), LATIN);
  assert.deepEqual((await person.get(D)).json, { revision: null, profiles: [] });
  assert.equal((await act('create')).json.error, 'demo_changed');

  assert.equal((await act('show')).status, 200);
  const seen = (await person.get(D)).json;
  assert.equal(seen.profiles.length, 176); clean(seen.profiles);
  assert.ok(seen.profiles.every((p) => p.role !== 'patient'));
  assert.equal(seen.profiles.find((p) => p.city === 'Moscow').cityWords, 'Москва');
  assert.ok(!seen.profiles.some((p) => p.specialty === 'Оториноларинголог'));
  assert.deepEqual((await person.get(D + '?revision=' + seen.revision)).json, { revision: seen.revision });
  // Список без фото лёгкий; фото отдельно, у пациентов набора его в приложении нет.
  assert.ok(seen.profiles.every((p) => !('img' in p))); assert.ok(JSON.stringify(seen).length < 120000);
  const photo = (id) => person.get(`${D}/${id}/avatar`), doc = seen.profiles.find((p) => p.role === 'doctor').id;
  assert.equal((await photo(doc)).status, 200);
  assert.equal((await photo(d.profiles.find((p) => p.role === 'patient').id)).status, 404);
  assert.equal((await new Client(app).get(`${D}/${doc}/avatar`)).status, 401);

  assert.equal((await act('hide')).status, 200);
  assert.equal((await person.get(D)).json.profiles.length, 0);
  assert.equal((await photo(doc)).status, 404);
  assert.equal((await act('remove')).status, 200);
  assert.equal((await list()).profiles.length, 0);
});

test('группа, созданная раньше с русскими городами: показывается латиницей и удаляется', async () => {
  const old = JSON.parse(await readFile(new URL('../src/demo776.json', import.meta.url)));
  await db.query('INSERT INTO hk_demo_group(batch) VALUES($1)', [batch]);
  await db.query(`INSERT INTO hk_demo_profiles(batch,id,role,name,city,specialty,bio,hours,years,clinic,img)
    SELECT $1,d.* FROM jsonb_to_recordset($2::jsonb) d(id uuid,role text,name text,city text,specialty text,bio text,hours text,years int,clinic uuid,img text)`, [batch, JSON.stringify(old)]);
  assert.ok(cities((await db.query('SELECT city FROM hk_demo_profiles')).rows).includes('Москва'));
  clean((await list()).profiles);
  assert.equal((await act('show')).status, 200);
  clean((await person.get(D)).json.profiles);
  assert.equal((await act('remove')).status, 200);
  assert.equal((await db.query('SELECT count(*)::int n FROM hk_demo_profiles')).rows[0].n, 0);
});

test('демо профили не для всех: без входа и без владельца панели закрыто, без свежей проверки ключом нельзя', async () => {
  assert.equal((await new Client(app).get(D)).status, 401);
  assert.notEqual((await person.get(P)).status, 200);
  const other = new Client(app); await other.login(key);
  assert.notEqual((await other.post(P, { batch, revision: null, action: 'create', confirm: true, reason: 'Проверка демо' })).status, 200);
});

test('две демо группы сразу не создаются: ни панель поверх команды, ни команда поверх панели', async () => {
  const actor = { role: 'superadmin', id: null };
  assert.equal((await act('create')).status, 200);
  await assert.rejects(createDemo(db, { actor, reason: 'Проверка демо' }));
  assert.equal((await db.query('SELECT count(*)::int n FROM users WHERE demo')).rows[0].n, 0);
  assert.equal((await act('remove')).status, 200);
  await createDemo(db, { actor, reason: 'Проверка демо' });
  assert.equal((await act('create')).json.error, 'demo_cli_exists');
  await deleteDemo(db, { actor, reason: 'Проверка демо' });
  assert.equal((await act('create')).status, 200);
  assert.equal((await act('remove')).status, 200);
});
