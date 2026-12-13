// Переключатель регистрации по телефону (владелец, журнал, публичная настройка).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db, owner;
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  const k1 = new Authenticator(), k2 = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, k2);
  owner = new Client(app); await owner.login(k1); await owner.stepup(k1);
});
after(async () => { await app.close(); await db.end(); });

test('по умолчанию регистрация по телефону включена', async () => {
  const cfg = await new Client(app).get('/api/public/config');
  assert.equal(cfg.json.authMethods.phoneRegistration, true);
});

test('выключение: новые регистрации по телефону закрыты, существующие входят, причина обязательна', async () => {
  const p = new Client(app);
  assert.equal((await p.post('/api/app/auth/sms/verify', { phone: '+37499000031', code: '123456', role: 'patient', name: 'Old' })).status, 200);
  assert.equal((await owner.put('/api/panel/settings/auth-methods', { phoneRegistration: false })).status, 400);
  assert.equal((await owner.put('/api/panel/settings/auth-methods', { phoneRegistration: false, reason: 'только Apple' })).status, 200);
  assert.equal((await new Client(app).get('/api/public/config')).json.authMethods.phoneRegistration, false);
  const neu = await new Client(app).post('/api/app/auth/sms/verify', { phone: '+37499000032', code: '123456', role: 'patient', name: 'New' });
  assert.equal(neu.status, 403);
  assert.equal((await new Client(app).post('/api/app/auth/sms/verify', { phone: '+37499000031', code: '123456' })).status, 200);
  assert.equal((await owner.put('/api/panel/settings/auth-methods', { phoneRegistration: true, reason: 'вернули' })).status, 200);
  assert.equal((await new Client(app).post('/api/app/auth/sms/verify', { phone: '+37499000032', code: '123456', role: 'patient', name: 'New' })).status, 200);
  const a = await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'settings.auth_methods'`);
  assert.equal(a.rows[0].n, 2);
});
