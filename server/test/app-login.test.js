// Вход в приложение по логину и паролю (пока нет SMS): регистрация, вход, перебор, выход, CSRF, видимость в панели.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom, solveCaptcha } from './helpers.js';

let app, db;
before(async () => { ({ app, db } = await setup()); });
after(async () => { await app.close(); await db.end(); });

let formN = 0;
const form = (over = {}) => ({ login: 'aram_p', password: 'Secret12', last: 'Petrosyan', first: 'Aram', mid: '', birth: '1990-06-05', sex: 'Мужской', city: 'Ереван', email: 'aram@example.com', phone: '+37477400' + String(++formN).padStart(3, '0'), ...over });

test('регистрация и вход по логину и паролю', async () => {
  const c = new Client(app);
  const r = await c.post('/api/app/auth/register', form());
  assert.equal(r.status, 200);
  { const { id, ...me } = r.json.me; assert.match(id, /^[0-9a-f-]{36}$/); r.json.me = me; }
  assert.deepEqual(r.json.me, { login: 'aram_p', name: 'Petrosyan Aram', city: 'Yerevan', birth: '1990-06-05', sex: 'Мужской', role: 'patient', photo: null, phoneMask: null, emailMask: 'a***m@example.com' });
  assert.equal((await c.get('/api/app/me')).json.login, 'aram_p', 'сеанс открыт сразу после регистрации');

  const row = (await db.query(`SELECT pw_hash, email_enc, email_hash, phone_hash FROM users WHERE login = 'aram_p'`)).rows[0];
  assert.match(row.pw_hash, /^scrypt\$/); assert.ok(!row.pw_hash.includes('Secret12'), 'пароль не хранится открытым текстом');
  assert.ok(row.email_enc && !row.email_enc.includes('aram@'), 'email зашифрован'); assert.equal(row.phone_hash, null, 'телефон пациента не сохраняется');

  assert.equal((await new Client(app).post('/api/app/auth/register', form({ email: 'other@example.com' }))).json.error, 'login_taken');
  assert.equal((await new Client(app).post('/api/app/auth/register', form({ login: 'aram2', email: 'ARAM@example.com' }))).json.error, 'email_taken');
  assert.equal((await new Client(app).post('/api/app/auth/register', form({ login: 'Bad Login', email: 'x@example.com' }))).status, 400, 'логин только из a-z, 0-9, . и _');
  assert.equal((await new Client(app).post('/api/app/auth/register', form({ login: 'anna', email: 'anna@example.com', phone: '+37499111222', sex: 'Женский', first: 'Anna' }))).status, 200);

  // Правила ника и пароля при регистрации
  const reg = (over) => new Client(app).post('/api/app/auth/register', form({ email: 'rules@example.com', ...over }));
  for (const login of ['ab', 'a'.repeat(17), 'aram.p2', 'арам', 'aram-p', '_aram']) assert.equal((await reg({ login })).status, 400, 'ник: ' + login);
  for (const password of ['Secret1', 'secret12', 'SECRETAB', 'Secret 12', 'Секрет12']) assert.equal((await reg({ login: 'rules_user', password })).status, 400, 'пароль: ' + password);
  const mixed = await reg({ login: 'Rules_User16', password: 'Abc!@#$1' });   // знаки в пароле разрешены
  assert.equal(mixed.status, 200); assert.equal(mixed.json.me.login, 'rules_user16', 'ник хранится строчными');
  assert.equal((await new Client(app).post('/api/app/auth/register', form({ login: 'RULES_user16', email: 'r2@example.com' }))).json.error, 'login_taken', 'регистр не важен');
  const bad = await new Client(app).post('/api/app/auth/login', { login: 'aram_p', password: 'wrong' });
  assert.equal(bad.status, 401); assert.equal(bad.json.error, 'bad_credentials');
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: 'nobody', password: 'Secret12' })).json.error, 'bad_credentials', 'тот же ответ, что и при неверном пароле');
  const d = new Client(app);
  const ok = await d.post('/api/app/auth/login', { login: ' ARAM_P ', password: 'Secret12' });
  assert.equal(ok.status, 200); assert.equal(ok.json.me.name, 'Petrosyan Aram');
  assert.equal((await d.get('/api/app/me')).status, 200);
  assert.equal((await d.post('/api/app/auth/logout')).status, 200);
  assert.equal((await d.get('/api/app/me')).status, 401, 'после выхода сеанс закрыт');

  const log = (await db.query(`SELECT action, result, reason FROM audit_log WHERE action IN ('app.register','app.login') ORDER BY id`)).rows;
  assert.ok(log.some((x) => x.action === 'app.register' && x.result === 'ok'));
  assert.ok(log.some((x) => x.action === 'app.login' && x.reason === 'bad_password'));
  assert.ok(log.some((x) => x.action === 'app.login' && x.reason === 'unknown_login'));
});

test('перебор пароля: после 5 неудач капча нужна этому адресу, владелец на своём телефоне входит без неё', async () => {
  const c = new Client(app); c.ip = '10.8.0.1';
  for (let i = 0; i < 4; i++) { const r = await c.post('/api/app/auth/login', { login: 'anna', password: 'wrong' + i }); assert.equal(r.status, 401); assert.equal(r.json.captcha, undefined); }
  const fifth = await c.post('/api/app/auth/login', { login: 'anna', password: 'wrong5' });
  assert.equal(fifth.status, 401); assert.equal(fifth.json.captcha, true, 'ответ подсказывает, что дальше нужна капча');
  const noCap = await c.post('/api/app/auth/login', { login: 'anna', password: 'Secret12' });
  assert.equal(noCap.status, 400); assert.equal(noCap.json.error, 'captcha_required', 'с адреса перебора без капчи пароль не проверяется даже верный');
  const badCap = await c.post('/api/app/auth/login', { login: 'anna', password: 'Secret12', ...(await solveCaptcha(app)), captchaAnswer: 'WRONG' });
  assert.equal(badCap.json.error, 'captcha_failed');
  // Владелец с другого адреса: чужие 5 неверных паролей не заставляют его решать капчу.
  const owner = new Client(app); owner.ip = '10.8.0.2';
  assert.equal((await owner.post('/api/app/auth/login', { login: 'anna', password: 'Secret12' })).status, 200, 'владелец входит сразу');
  assert.equal((await db.query(`SELECT login_failures FROM users WHERE login = 'anna'`)).rows[0].login_failures, 0, 'после входа счётчик сброшен');
  // Перебор с многих адресов: после 20 неудач подряд капча нужна всем.
  for (let i = 0; i < 20; i++) { const x = new Client(app); x.ip = `10.9.0.${i + 1}`; await x.post('/api/app/auth/login', { login: 'anna', password: 'bad' + i }); }
  const any = new Client(app); any.ip = '10.10.0.1';
  assert.equal((await any.post('/api/app/auth/login', { login: 'anna', password: 'Secret12' })).json.error, 'captcha_required');
  assert.equal((await any.post('/api/app/auth/login', { login: 'anna', password: 'Secret12', ...(await solveCaptcha(app)) })).status, 200, 'с капчей вход есть, блокировки нет');
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: 'anna', password: 'Secret12' })).status, 200, 'дальше снова без капчи');
});

test('защита от подделки запросов и видимость в панели', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/app/auth/login', payload: { login: 'aram_p', password: 'Secret12' } });
  assert.equal(res.statusCode, 403, 'без заголовка X-HK-CSRF вход не принимается');
  const k1 = new Authenticator(), k2 = new Authenticator(); const t = tokenFrom(cli('owner-init', 'Gor'));
  const o = new Client(app); await o.enroll(t, k1); await o.enroll(t, k2);
  const owner = new Client(app); await owner.login(k1);
  const list = (await owner.get('/api/panel/accounts?kind=patient')).json;
  assert.ok(list.some((a) => a.display_name === 'Petrosyan Aram'), 'новый аккаунт виден во вкладке «Аккаунты»');
});

test('смена пароля: нужен текущий, другие сеансы завершаются', async () => {
  const reg = new Client(app);
  assert.equal((await reg.post('/api/app/auth/register', form({ login: 'pw_user', email: 'pw@example.com' }))).status, 200);
  const other = new Client(app);
  assert.equal((await other.post('/api/app/auth/login', { login: 'pw_user', password: 'Secret12' })).status, 200);

  assert.equal((await new Client(app).post('/api/app/me/password', { old: 'Secret12', password: 'Newpass12' })).status, 401, 'без входа нельзя');
  const wrong = await reg.post('/api/app/me/password', { old: 'Wrong123', password: 'Newpass12' });
  assert.equal(wrong.status, 401); assert.equal(wrong.json.error, 'bad_password');
  assert.equal((await reg.post('/api/app/me/password', { old: 'Secret12', password: 'Secret12' })).json.error, 'same_password');
  for (const password of ['short1A', 'newpass12', 'Newpass 12']) assert.equal((await reg.post('/api/app/me/password', { old: 'Secret12', password })).status, 400, 'правила пароля: ' + password);

  const ok = await reg.post('/api/app/me/password', { old: 'Secret12', password: 'Newpass12' });
  assert.equal(ok.status, 200); assert.equal(ok.json.revokedSessions, 1);
  assert.equal((await reg.get('/api/app/me')).status, 200, 'текущий сеанс остаётся');
  assert.equal((await other.get('/api/app/me')).status, 401, 'другое устройство вышло');
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: 'pw_user', password: 'Secret12' })).status, 401, 'старый пароль не подходит');
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: 'pw_user', password: 'Newpass12' })).status, 200, 'новый подходит');
  const log = (await db.query(`SELECT result, reason FROM audit_log WHERE action = 'app.password_change' ORDER BY id`)).rows;
  assert.deepEqual(log.map((x) => x.result), ['failed', 'ok']);
});

test('связанные устройства: список своих сеансов, выход на другом устройстве и на всех', async () => {
  const a = new Client(app), b = new Client(app), c = new Client(app);
  a.ip = '10.9.0.1'; b.ip = '10.9.0.2'; c.ip = '10.9.0.3';
  assert.equal((await a.post('/api/app/auth/register', form({ login: 'dev_user', email: 'dev@example.com' }))).status, 200);
  for (const x of [b, c]) assert.equal((await x.post('/api/app/auth/login', { login: 'dev_user', password: 'Secret12' })).status, 200);
  const stranger = new Client(app); stranger.ip = '10.9.0.4';
  assert.equal((await stranger.post('/api/app/auth/register', form({ login: 'dev_other', email: 'devo@example.com' }))).status, 200);

  const list = (await a.get('/api/app/me/sessions')).json;
  assert.equal(list.length, 3); assert.equal(list.filter((s) => s.current).length, 1); assert.ok(list[0].current, 'текущий первым');
  assert.ok(list.every((s) => !('ip' in s) && 'userAgent' in s && s.lastSeenAt), 'IP не отдаётся');
  const cur = list.find((s) => s.current), bId = list.find((s) => !s.current).id;
  assert.equal((await a.post(`/api/app/me/sessions/${cur.id}/revoke`)).json.error, 'current_session');
  assert.equal((await stranger.post(`/api/app/me/sessions/${bId}/revoke`)).status, 404, 'чужой сеанс завершить нельзя');
  assert.equal((await a.post('/api/app/me/sessions/not-a-uuid/revoke')).status, 400);

  assert.equal((await a.post(`/api/app/me/sessions/${bId}/revoke`)).status, 200);
  const left = [(await b.get('/api/app/me')).status, (await c.get('/api/app/me')).status].sort();
  assert.deepEqual(left, [200, 401], 'вышло ровно одно устройство');
  const all = await a.post('/api/app/me/sessions/revoke-others');
  assert.equal(all.json.revoked, 1);
  assert.equal((await b.get('/api/app/me')).status, 401); assert.equal((await c.get('/api/app/me')).status, 401);
  assert.equal((await a.get('/api/app/me')).status, 200, 'текущее устройство осталось');
  assert.equal((await a.get('/api/app/me/sessions')).json.length, 1);
  assert.equal((await stranger.get('/api/app/me')).status, 200, 'другие пользователи не затронуты');
});
