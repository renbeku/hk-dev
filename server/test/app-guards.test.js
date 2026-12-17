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

test('отзыв: только за свой завершённый приём или заказ, один на приём, параллельные запросы не дублируют', async () => {
  const pid = (await patient.get('/api/app/me')).json.id;
  const appt = async (p) => (await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, kind, status) VALUES($1,$2, now() - interval '3 hours','offline','confirmed') RETURNING id`, [doctorId, p])).rows[0].id;
  const body = (appointmentId) => ({ appointmentId, rating: 4, body: 'Хороший приём, спасибо' });
  const a1 = await appt(pid);
  assert.equal((await patient.post('/api/app/reviews', { rating: 5, body: 'Без приёма и заказа' })).json.error, 'target_required');
  assert.equal((await doctor.post('/api/app/reviews', body(a1))).json.error, 'not_finished', 'чужой приём');
  assert.equal((await patient.post('/api/app/reviews', body('00000000-0000-4000-8000-000000000000'))).json.error, 'not_finished');
  assert.equal((await patient.post('/api/app/reviews', body(a1))).status, 200);
  const again = await patient.post('/api/app/reviews', body(a1));
  assert.equal(again.status, 409); assert.equal(again.json.error, 'already_reviewed');
  const a2 = await appt(pid);
  const race = await Promise.all([patient.post('/api/app/reviews', body(a2)), patient.post('/api/app/reviews', body(a2))]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409], 'одновременные запросы не создают второй отзыв');
  assert.equal((await db.query(`SELECT count(*)::int n FROM reviews WHERE author_id = $1 AND status = 'pending'`, [pid])).rows[0].n, 2, 'все отзывы ждут модерации');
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
