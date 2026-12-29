// Демо аккаунты из панели: в приложении это обычные строки справочника с меткой, а фото видны, только пока показ включён.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { setup, Client } from './helpers.js';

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

test('пока группа скрыта, её нет ни в справочнике, ни по прямой ссылке на фото', async () => {
  assert.equal((await dir()).length, 0);
  assert.equal((await ava(clinic)).status, 404);
});

test('показанная группа идёт строками справочника: метка, город латиницей, без тире, врачи у своих медцентров', async () => {
  await db.query('UPDATE hk_demo_group SET visible = true');
  const list = await dir(), clinics = list.filter((x) => x.kind === 'clinic'), docs = list.filter((x) => x.kind === 'doctor');
  assert.deepEqual([clinics.length, docs.length, list.length], [16, 160, 176]);
  assert.ok(!JSON.stringify(list).includes(patient.id), 'пациентов в приложении нет');
  for (const x of list) {
    assert.ok(x.demo && / · Демо$/.test(x.name) && !x.verified && !x.reviews, x.name);
    assert.match(x.city, /^[A-Z][A-Za-z ]+$/);
    assert.doesNotMatch(x.bio + x.hours, /[-–—]|Место работы/, x.name);
  }
  assert.equal(new Set(clinics.flatMap((x) => x.staff)).size, 160);
  assert.ok(clinics.find((x) => x.id === doctor.clinic).staff.includes(doctor.id));
});

test('фото: у каждого медцентра своё, у врача из набора, фото пациента и запись закрыты', async () => {
  for (const x of data.filter((d) => d.role === 'clinic')) assert.ok(existsSync(new URL(`../src/demo776/${x.id}.webp`, import.meta.url)), x.name);
  assert.equal((await ava(clinic)).headers['content-type'], 'image/webp');
  assert.equal((await ava(doctor)).headers['content-type'], 'image/jpeg');
  assert.equal((await ava(patient)).status, 404);
  assert.equal((await new Client(app).get(`/api/app/demo776/${clinic.id}/avatar`)).status, 401);
  assert.ok((await c.get(`/api/app/doctors/${doctor.id}/slots`)).status >= 400);
});
