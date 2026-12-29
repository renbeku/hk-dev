// Демо аккаунты из панели: в приложении это обычные строки справочника с меткой, а фото видны, только пока показ включён.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { createDemo, deleteDemo } from '../src/demo.js';

let app, db, c;
const data = JSON.parse(readFileSync(new URL('../src/demo776.json', import.meta.url)));
const dir = async () => { const r = await c.get('/api/app/directory'); assert.equal(r.status, 200); return r.json; };
before(async () => {
  ({ app, db } = await setup());
  c = new Client(app);
  assert.equal((await c.post('/api/app/auth/sms/verify', { phone: '+37499820011', code: '123456', role: 'patient' })).status, 200);
  await db.query("INSERT INTO hk_demo_group(batch) VALUES('HK-20261228-776')");
  await db.query(`INSERT INTO hk_demo_profiles(batch,id,role,name,city,specialty,bio,hours,years,clinic,img)
    SELECT 'HK-20261228-776',d.* FROM jsonb_to_recordset($1::jsonb) d(id uuid,role text,name text,city text,specialty text,bio text,hours text,years int,clinic uuid,img text)`, [JSON.stringify(data)]);
});
after(async () => { await app.close(); });

const clinic = data.find((x) => x.role === 'clinic'), doctor = data.find((x) => x.role === 'doctor'), patient = data.find((x) => x.role === 'patient');
const ava = (p) => c.get(`/api/app/demo776/${p.id}/avatar?v=2`);

test('Pro у демо только для вида: подписок в базе нет, маленькое фото для капсул легче большого', async () => {
  await db.query('UPDATE hk_demo_group SET visible = true');
  const x = (await dir()).find((d) => d.id === clinic.id);
  assert.equal((await db.query('SELECT count(*)::int n FROM subscriptions s JOIN hk_demo_profiles p ON p.id = s.user_id')).rows[0].n, 0);
  const small = await c.get(x.thumb), big = await c.get(x.avatar);
  assert.deepEqual([small.status, big.status], [200, 200]);
  assert.ok(small.raw.length * 3 < big.raw.length);
  await db.query('UPDATE hk_demo_group SET visible = false');
});

test('пока группа скрыта, её нет ни в справочнике, ни по прямой ссылке на фото', async () => {
  assert.equal((await dir()).length, 0);
  assert.equal((await ava(clinic)).status, 404);
});

test('показанная группа идёт строками справочника: метка, город латиницей, без тире, врачи у своих медцентров', async () => {
  await db.query('UPDATE hk_demo_group SET visible = true');
  const list = await dir(), clinics = list.filter((x) => x.kind === 'clinic'), docs = list.filter((x) => x.kind === 'doctor');
  assert.deepEqual([clinics.length, docs.length, list.length], [24, 160, 184]);
  assert.ok(!JSON.stringify(list).includes(patient.id), 'пациентов в приложении нет');
  for (const x of list) {
    assert.ok(x.demo && / · Демо$/.test(x.name) && !x.verified && !x.reviews && x.plan === 'pro', x.name);
    assert.match(x.city, /^[A-Z][A-Za-z ]+$/);
    assert.doesNotMatch(x.bio + x.hours, /[-–—]|Место работы|ториноларинголог/, x.name);
    assert.match(x.hours, x.kind === 'clinic' ? /^((Пн|Вт|Ср|Чт|Пт|Сб|Ежедневно), )+с \d+:\d\d до \d+:\d\d( · Сб, с \d+:\d\d до \d+:\d\d)?( · Вс, с \d+:\d\d до \d+:\d\d)?$/ : /^$/);
  }
  assert.equal(new Set(clinics.flatMap((x) => x.staff)).size, 160);
  assert.ok(clinics.find((x) => x.id === doctor.clinic).staff.includes(doctor.id));
});

test('лаборатории: в справочнике после каждых двух медцентров, с фото и часами, без аккаунта и записи; скрыты вместе с группой', async () => {
  const list = await dir(), labs = list.filter((x) => x.org === 'lab'), l = labs[0];
  assert.equal(labs.length, 8); assert.ok(labs.every((x) => /^Лаборатория «.+» · Демо$/.test(x.name) && !x.staff.length && !x.hasServices));
  assert.deepEqual(list.slice(0, 24).map((x) => x.org === 'lab'), Array.from({ length: 24 }, (_, i) => i % 3 === 2));
  for (const x of labs) for (const u of [x.avatar, x.thumb]) assert.equal((await c.get(u)).headers['content-type'], 'image/webp');
  const page = await c.get(`/api/app/profiles/${l.id}/page`), [b] = page.json.branches;
  assert.equal(page.status, 200); assert.deepEqual(b.week[1], [['07:30', '19:00']]); assert.deepEqual(b.week[0], []);
  assert.equal((await db.query('SELECT 1 FROM users WHERE id = $1', [l.id])).rowCount, 0);
  assert.ok((await c.get(`/api/app/lab/${l.id}/tests`)).status >= 400); assert.equal((await new Client(app).get(l.avatar)).status, 401);
  await db.query('UPDATE hk_demo_group SET visible = false');
  assert.deepEqual([(await c.get(l.avatar)).status, (await c.get(`/api/app/profiles/${l.id}/page`)).status], [404, 404]);
  await db.query('UPDATE hk_demo_group SET visible = true');
});

test('фото: у каждого медцентра своё, у врача из набора, фото пациента и запись закрыты', async () => {
  for (const x of data.filter((d) => d.role === 'clinic')) assert.ok(existsSync(new URL(`../src/demo776/${x.id}.webp`, import.meta.url)), x.name);
  assert.equal((await ava(clinic)).headers['content-type'], 'image/webp');
  assert.equal((await ava(doctor)).headers['content-type'], 'image/jpeg');
  assert.equal((await ava(patient)).status, 404);
  assert.equal((await new Client(app).get(`/api/app/demo776/${clinic.id}/avatar`)).status, 401);
  assert.ok((await c.get(`/api/app/doctors/${doctor.id}/slots`)).status >= 400);
});

// Дальше то же через панель. Группа в базе создана «по старому»: города, часы и описания в ней по-русски, как в наборе.
const P = '/api/panel/demo776', batch = 'HK-20261228-776';
let owner, key;
const state = async () => (await owner.get(P)).json;
const act = async (action, over = {}) => { await owner.stepup(key); return owner.post(P, { batch, revision: (await state()).revision, action, confirm: true, reason: 'Проверка демо', ...over }); };

test('панель: группа с русскими городами показывается латиницей, скрывается и удаляется целиком, чужое не трогает', async () => {
  const token = tokenFrom(cli('owner-init', 'Gor')); key = new Authenticator();
  const e = new Client(app); await e.enroll(token, key); await e.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(key);
  const users = (await db.query('SELECT count(*)::int n FROM users')).rows[0].n;
  const d = await state();
  assert.equal(d.profiles.length, 776); assert.equal(d.labs.length, 8); assert.ok(d.profiles.every((p) => /^[A-Z][A-Za-z ]+$/.test(p.city)));
  assert.equal((await act('hide')).status, 200);
  assert.equal((await dir()).length, 0);
  assert.equal((await act('show', { revision: d.revision })).json.error, 'demo_changed');   // страница устарела
  assert.equal((await act('show')).status, 200);
  assert.equal((await dir()).length, 184);
  assert.equal((await act('remove')).status, 200);
  assert.equal((await dir()).length, 0); assert.equal((await state()).labs.length, 0);
  assert.equal((await db.query('SELECT count(*)::int n FROM hk_demo_profiles')).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*)::int n FROM users')).rows[0].n, users);
  assert.deepEqual((await db.query("SELECT action FROM audit_log WHERE action LIKE 'demo.%' ORDER BY id")).rows.map((r) => r.action), ['demo.hide', 'demo.show', 'demo.remove']);
});

test('права: список и действия только у владельца панели, действия только после свежей проверки ключом и с причиной', async () => {
  const body = { batch, revision: null, action: 'create', confirm: true, reason: 'Проверка демо' };
  assert.ok((await c.get(P)).status >= 401); assert.ok((await c.post(P, body)).status >= 401);
  await owner.stepup(key);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Admin', permissions: ['accounts', 'moderate'] }), k = new Authenticator();
  const admin = new Client(app); await admin.enroll(tokenFrom(inv.json.inviteLink), k); await admin.login(k); await admin.stepup(k);
  assert.equal((await admin.get(P)).status, 403); assert.equal((await admin.post(P, body)).status, 403);
  const fresh = new Client(app); await fresh.login(key);
  assert.ok((await fresh.post(P, body)).status >= 400);
  assert.ok((await act('create', { reason: '' })).status >= 400);
  assert.equal((await state()).profiles.length, 0);
});

test('две демо группы сразу не создаются: ни панель поверх команды, ни команда поверх панели', async () => {
  const actor = { role: 'superadmin', id: null };
  assert.equal((await act('create')).status, 200);
  await assert.rejects(createDemo(db, { actor }));
  assert.equal((await db.query('SELECT count(*)::int n FROM users WHERE demo')).rows[0].n, 0);
  assert.equal((await act('remove')).status, 200);
  await createDemo(db, { actor });
  assert.equal((await act('create')).json.error, 'demo_cli_exists');
  await deleteDemo(db, { actor });
  assert.equal((await act('create')).status, 200);
});
