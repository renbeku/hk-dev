// Ограничения приложения: один отзыв на профиль, нельзя себе; одна открытая заявка на удаление.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client } from './helpers.js';

let app, db, patient, doctor, doctorId;
const login = async (phone, extra = {}) => {
  const c = new Client(app);
  assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', ...extra })).status, 200);
  return c;
};
before(async () => {
  ({ app, db } = await setup());
  patient = await login('+37499000101');
  doctor = await login('+37499000102', { role: 'doctor', name: 'Доктор' });
  doctorId = (await db.query(`SELECT user_id FROM profiles WHERE kind = 'doctor' LIMIT 1`)).rows[0].user_id;
});
after(async () => { await app.close(); await db.end(); });

test('отзыв: один от человека на профиль, себе нельзя, несуществующий профиль — 404', async () => {
  const body = (profileId) => ({ profileId, rating: 5, body: 'Хорошо' });
  assert.equal((await patient.post('/api/app/reviews', body(doctorId))).status, 200);
  const again = await patient.post('/api/app/reviews', body(doctorId));
  assert.equal(again.status, 409); assert.equal(again.json.error, 'already_reviewed');
  assert.equal((await doctor.post('/api/app/reviews', body(doctorId))).json.error, 'own_profile');
  assert.equal((await patient.post('/api/app/reviews', body('00000000-0000-4000-8000-000000000000'))).status, 404);
  const parallel = await Promise.all([1, 2, 3].map(async (i) => (await login(`+3749900020${i}`)).post('/api/app/reviews', body(doctorId))));
  assert.ok(parallel.every((r) => r.status === 200));
  const p4 = await login('+37499000204');
  const race = await Promise.all([p4.post('/api/app/reviews', body(doctorId)), p4.post('/api/app/reviews', body(doctorId))]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409], 'одновременные запросы не создают второй отзыв');
});

test('заявка на удаление: пока открыта прежняя, новая не создаётся', async () => {
  const first = await patient.post('/api/app/me/deletion-request');
  assert.equal(first.status, 200);
  const dup = await patient.post('/api/app/me/deletion-request');
  assert.equal(dup.status, 409); assert.equal(dup.json.error, 'deletion_already_requested'); assert.equal(dup.json.id, first.json.id);
  await db.query(`UPDATE deletion_requests SET status = 'rejected' WHERE id = $1`, [first.json.id]);
  assert.equal((await patient.post('/api/app/me/deletion-request')).status, 200, 'после закрытой заявки можно подать новую');
  const n = (await db.query(`SELECT count(*)::int n FROM deletion_requests`)).rows[0].n;
  assert.equal(n, 2);
});
