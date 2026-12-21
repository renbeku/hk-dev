// Двухфакторная защита через приложение-аутентификатор: включение, вход в два шага, резервные коды, выключение, сброс супер админом.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { hotp, stepNow, unbase32, base32 } from '../src/totp.js';

let app, db;
const S = {};
const PW = 'Secret12';
let secret;
const code = (d = 0) => hotp(secret, stepNow() + d);
before(async () => {
  ({ app, db } = await setup());
  const r = await new Client(app).post('/api/app/auth/register', { login: 'two_fa', password: PW, last: 'Petrosyan', first: 'Aram', mid: '', birth: '1990-06-05', sex: 'Мужской', city: 'Ереван', email: 'twofa@example.com', phone: '+37477100105' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  S.u = new Client(app); S.u.ip = '10.9.0.1';
  assert.equal((await S.u.post('/api/app/auth/login', { login: 'two_fa', password: PW })).status, 200);
  const token = tokenFrom(cli('owner-init', 'Gor'));
  S.k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, S.k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(S.k1);
});
after(async () => { await app.close(); await db.end(); });

const loginStep1 = async (ip) => { const c = new Client(app); c.ip = ip; const r = await c.post('/api/app/auth/login', { login: 'two_fa', password: PW }); return { c, r }; };

test('включение: пароль → QR → код из приложения → резервные коды', async () => {
  assert.equal((await S.u.get('/api/app/me/2fa')).json.enabled, false);
  assert.equal((await S.u.post('/api/app/me/2fa/setup', { password: 'Wrong123' })).json.error, 'bad_password');
  const st = await S.u.post('/api/app/me/2fa/setup', { password: PW });
  assert.equal(st.status, 200);
  assert.match(st.json.uri, /^otpauth:\/\/totp\/HealKap%3Atwo_fa\?secret=[A-Z2-7]+&issuer=HealKap/);
  assert.match(st.json.qr, /^data:image\/svg\+xml;base64,/);
  secret = st.json.secret.replace(/\s/g, '');
  assert.equal(base32(unbase32(secret)), secret);
  assert.equal((await S.u.post('/api/app/me/2fa/enable', { code: '000000' === code() ? '111111' : '000000' })).json.error, 'bad_code');
  const en = await S.u.post('/api/app/me/2fa/enable', { code: code() });
  assert.equal(en.status, 200);
  assert.equal(en.json.backupCodes.length, 10);
  S.backup = en.json.backupCodes;
  const me = (await S.u.get('/api/app/me/2fa')).json;
  assert.equal(me.enabled, true); assert.equal(me.backupLeft, 10);
  const raw = (await db.query(`SELECT totp_secret FROM users WHERE login = 'two_fa'`)).rows[0].totp_secret;
  assert.ok(!raw.includes(secret), 'секрет хранится зашифрованным');
});

test('вход в два шага: без кода сеанса нет; код одноразовый; резервный код срабатывает один раз', async () => {
  const { c, r } = await loginStep1('10.9.0.2');
  assert.equal(r.json.twofa, true); assert.ok(r.json.ticket); assert.equal(r.json.me, undefined);
  assert.equal((await c.get('/api/app/me')).status, 401, 'после пароля сеанса ещё нет');
  assert.equal((await c.post('/api/app/auth/login/2fa', { ticket: r.json.ticket, code: '12345x' })).json.error, 'bad_code');
  // Код, уже использованный при включении, второй раз не проходит (его шаг уже принят) — берём следующий шаг.
  const c1 = code(1);   // один и тот же код: если между вызовами начнутся новые 30 секунд, code(1) дал бы уже другой код
  const ok = await c.post('/api/app/auth/login/2fa', { ticket: r.json.ticket, code: c1 });
  assert.equal(ok.status, 200, JSON.stringify(ok.json)); assert.equal(ok.json.me.login, 'two_fa');
  assert.equal((await c.get('/api/app/me')).status, 200);
  assert.equal((await c.post('/api/app/auth/login/2fa', { ticket: r.json.ticket, code: c1 })).json.error, 'ticket_expired', 'билет одноразовый');
  const s2 = await loginStep1('10.9.0.3');
  assert.equal((await s2.c.post('/api/app/auth/login/2fa', { ticket: s2.r.json.ticket, code: c1 })).json.error, 'bad_code', 'тот же код дважды не проходит');
  const b = await s2.c.post('/api/app/auth/login/2fa', { ticket: s2.r.json.ticket, code: S.backup[0].toUpperCase() });
  assert.equal(b.status, 200); assert.equal(b.json.backupLeft, 9);
  const s3 = await loginStep1('10.9.0.4');
  assert.equal((await s3.c.post('/api/app/auth/login/2fa', { ticket: s3.r.json.ticket, code: S.backup[0] })).json.error, 'bad_code', 'резервный код одноразовый');
});

test('билет: не больше 5 попыток', async () => {
  const { c, r } = await loginStep1('10.9.0.5');
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/app/auth/login/2fa', { ticket: r.json.ticket, code: '000001' })).json.error, 'bad_code');
  assert.equal((await c.post('/api/app/auth/login/2fa', { ticket: r.json.ticket, code: code(1) })).json.error, 'ticket_expired');
  await db.query(`UPDATE users SET login_failures = 0 WHERE login = 'two_fa'`);
});

test('выключение — пароль и код; сброс супер админом', async () => {
  assert.equal((await S.u.post('/api/app/me/2fa/disable', { password: PW, code: '000002' })).json.error, 'bad_code');
  assert.equal((await S.u.post('/api/app/me/2fa/disable', { password: PW, code: S.backup[1] })).status, 200);
  assert.equal((await S.u.get('/api/app/me/2fa')).json.enabled, false);
  const s = await loginStep1('10.9.0.6');
  assert.ok(s.r.json.me, 'без защиты — вход по паролю');
  // снова включаем и сбрасываем из панели
  const st = await S.u.post('/api/app/me/2fa/setup', { password: PW }); secret = st.json.secret.replace(/\s/g, '');
  assert.equal((await S.u.post('/api/app/me/2fa/enable', { code: code() })).status, 200);
  const uid = (await db.query(`SELECT id FROM users WHERE login = 'two_fa'`)).rows[0].id;
  const acc = (await S.owner.get('/api/panel/accounts?q=two_fa')).json;
  assert.ok(Array.isArray(acc));
  await S.owner.stepup(S.k1);
  assert.equal((await S.owner.post(`/api/panel/accounts/${uid}/2fa-reset`, { reason: 'Потерял телефон, личность подтверждена' })).status, 200);
  assert.equal((await S.u.get('/api/app/me/2fa')).json.enabled, false);
  assert.ok((await S.u.get('/api/app/notifications')).json.items.some((n) => n.kind === 'twofa_reset'));
});

test('смена пароля при включённой защите: нужен код (из приложения или резервный)', async () => {
  const st = await S.u.post('/api/app/me/2fa/setup', { password: PW }); secret = st.json.secret.replace(/\s/g, '');
  const en = await S.u.post('/api/app/me/2fa/enable', { code: code() }); assert.equal(en.status, 200);
  const backup = en.json.backupCodes;
  const no = await S.u.post('/api/app/me/password', { old: PW, password: 'Newpass12' });
  assert.equal(no.status, 400); assert.equal(no.json.error, 'code_required'); assert.equal(no.json.twofa, true);
  assert.equal((await S.u.post('/api/app/me/password', { old: PW, password: 'Newpass12', code: 'ABCD-EFGH' })).json.error, 'bad_code');
  assert.equal((await S.u.post('/api/app/me/password', { old: PW, password: 'Newpass12', code: backup[0] })).status, 200);
  assert.equal((await S.u.post('/api/app/me/password', { old: 'Newpass12', password: PW, code: backup[0] })).json.error, 'bad_code', 'резервный код второй раз не проходит');
});
