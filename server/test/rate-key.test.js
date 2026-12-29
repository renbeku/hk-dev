// Ограничение частоты: вошедшие считаются по аккаунту, вход и регистрация — по IP.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client } from './helpers.js';
import { rateKey } from '../src/rate-key.js';

let app, db;
const C = [];
before(async () => {
  ({ app, db } = await setup());
  for (let i = 0; i < 2; i++) {
    const c = new Client(app); c.ip = '10.9.0.' + (i + 1);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone: '+3749980000' + i, code: '123456', role: 'patient' })).status, 200);
    c.ip = '10.9.9.9'; C.push(c);   // дальше оба телефона в одной сети
  }
});
after(async () => { await app.close(); await db.end(); });

test('телефоны в одной сети не расходуют лимит друг друга, но у каждого аккаунта лимит остаётся', async () => {
  const url = '/api/app/calls/incoming';   // 120 запросов в минуту: у сотрудника кабинет бывает открыт в нескольких окнах
  for (let i = 0; i < 120; i++) assert.equal((await C[0].get(url)).status, 200);
  assert.equal((await C[0].get(url)).status, 429, 'лимит аккаунта действует');
  assert.equal((await C[1].get(url)).status, 200, 'второй телефон в той же сети получает звонки');
  const again = new Client(app); again.jar = { ...C[0].jar }; again.ip = '10.9.8.8';
  assert.equal((await again.get(url)).status, 429, 'смена IP лимит аккаунта не обходит');
});

test('поддельная cookie и вход считаются по IP', async () => {
  const st = [];
  for (let i = 0; i < 122; i++) { const c = new Client(app); c.ip = '10.9.7.7'; c.jar = { hk_app: 'fake' + i }; st.push((await c.get('/api/app/calls/incoming')).status); }
  assert.equal(st[0], 401); assert.equal(st.at(-1), 429, 'новая поддельная cookie не даёт нового лимита');
  // Восстановление пароля: 5 запросов за 10 минут с одного IP, даже с разными действующими сеансами.
  const rs = [];
  for (let i = 0; i < 6; i++) rs.push((await C[i % 2].post('/api/app/auth/reset/request', { email: 'a@example.com' })).status);
  assert.notEqual(rs[4], 429); assert.equal(rs[5], 429);
});

test('вход сотрудника медцентра считается по IP даже с действующим сеансом', async () => {
  const key = rateKey(db), req = (url) => ({ url: '/api/app/' + url, ip: '10.9.6.6', cookies: C[0].jar });
  assert.match(await key(req('calls/incoming')), /^u:/, 'сеанс действующий');
  for (const url of ['clinic/activate', 'clinic/activate/code', 'clinic/login/options', 'clinic/code/people', 'clinic/code/login']) assert.equal(await key(req(url)), '10.9.6.6', url);
});
