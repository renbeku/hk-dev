// Восстановление пароля по почте: письмо со ссылкой (через тестовый SMTP-сервер), одинаковый ответ для чужой почты,
// одноразовая ссылка, все сеансы закрываются, при двухфакторной защите нужен код, неверный код гасит ссылку.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setup, Client } from './helpers.js';
import { hotp, stepNow } from '../src/totp.js';

let app, db, smtp;
const mails = [];
before(async () => {
  // Простой SMTP-сервер: принимает письмо и складывает его в mails.
  smtp = net.createServer((s) => {
    let data = false, buf = '', msg = '';
    s.write('220 test\r\n');
    s.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; mails.push(msg); msg = ''; s.write('250 ok\r\n'); } else msg += line + '\n'; continue; }
        if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) s.write('235 ok\r\n');
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
        else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  process.env.HK_SMTP_URL = `smtp://u:p@127.0.0.1:${smtp.address().port}`;
  ({ app, db } = await setup());
  const r = await new Client(app).post('/api/app/auth/register', { login: 'forgetful', password: 'Secret12', last: 'Petrosyan', first: 'Aram', mid: '', birth: '1990-06-05', sex: 'Мужской', city: 'Ереван', email: 'forget@example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
after(async () => { delete process.env.HK_SMTP_URL; smtp.close(); await app.close(); await db.end(); });

const waitMail = async (n) => { for (let i = 0; i < 50 && mails.length < n; i++) await new Promise((r) => setTimeout(r, 50)); return mails[n - 1]; };
const textOf = (m) => Buffer.from(m.split('\n\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString();
const tokenOf = (m) => /#reset=([A-Za-z0-9_-]+)/.exec(textOf(m))[1];
// n-е письмо со ссылкой восстановления (кроме них приходят и уведомления: «пароль восстановлен» и др.).
const waitReset = async (n) => {
  const pick = () => mails.filter((m) => /#reset=/.test(textOf(m)))[n - 1];
  for (let i = 0; i < 50 && !pick(); i++) await new Promise((r) => setTimeout(r, 50));
  return pick();
};

test('восстановление: письмо со ссылкой, чужая почта — тот же ответ, ссылка одна, сеансы закрываются', async () => {
  assert.equal((await new Client(app).get('/api/public/config')).json.passwordReset, true);
  const c = new Client(app); c.ip = '10.20.0.1';
  assert.equal((await c.post('/api/app/auth/login', { login: 'forgetful', password: 'Secret12' })).status, 200);
  const none = await new Client(app).post('/api/app/auth/reset/request', { email: 'nobody@example.com' });
  assert.equal(none.status, 200); assert.deepEqual(none.json, { ok: true });
  const r = await new Client(app).post('/api/app/auth/reset/request', { email: 'Forget@Example.com' });
  assert.deepEqual(r.json, { ok: true }, 'ответ одинаковый');
  const m = await waitMail(1); assert.ok(m, 'письмо ушло'); assert.equal(mails.length, 1, 'на чужую почту письма нет');
  assert.match(m, /^To: forget@example.com$/m);
  const subj = /^Subject: (.*(?:\n .*)*)/m.exec(m)[1].split('\n ');
  assert.ok(subj.length > 1 && subj.every((w) => /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(w) && w.length <= 75), 'длинная тема разбита по RFC 2047');
  assert.equal(subj.map((w) => Buffer.from(w.slice(10, -2), 'base64').toString()).join(''), 'HealKap: восстановление пароля');
  const token = tokenOf(m);
  assert.equal((await new Client(app).post('/api/app/auth/reset/complete', { token, password: 'weak' })).status, 400, 'правила пароля те же');
  assert.equal((await new Client(app).post('/api/app/auth/reset/complete', { token: 'x'.repeat(43), password: 'Newpass12' })).json.error, 'reset_expired');
  assert.equal((await new Client(app).post('/api/app/auth/reset/complete', { token, password: 'Newpass12' })).status, 200);
  assert.equal((await new Client(app).post('/api/app/auth/reset/complete', { token, password: 'Other123' })).json.error, 'reset_expired', 'ссылка одноразовая');
  assert.equal((await c.get('/api/app/me')).status, 401, 'старый сеанс закрыт');
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: 'forgetful', password: 'Newpass12' })).status, 200);
  // После восстановления — письмо «пароль восстановлен» на ту же почту (её копия запомнилась при запросе ссылки).
  for (let i = 0; i < 50 && !mails.some((x) => /задан заново/.test(textOf(x))); i++) await new Promise((r) => setTimeout(r, 50));
  const done = mails.find((x) => /задан заново/.test(textOf(x)));
  assert.ok(done, 'письмо о восстановлении'); assert.match(done, /^To: forget@example.com$/m);
  assert.ok(!mails.some((x) => /нового устройства/.test(textOf(x))), 'вход с того же устройства — без письма');
  // Вход с другого устройства — письмо «вход с нового устройства» с устройством и IP.
  const ph = new Client(app); ph.ip = '10.20.0.4';
  ph.ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
  assert.equal((await ph.post('/api/app/auth/login', { login: 'forgetful', password: 'Newpass12' })).status, 200);
  for (let i = 0; i < 50 && !mails.some((x) => /нового устройства/.test(textOf(x))); i++) await new Promise((r) => setTimeout(r, 50));
  const nd = mails.find((x) => /нового устройства/.test(textOf(x)));
  assert.ok(nd, 'письмо о новом входе'); assert.match(textOf(nd), /iPhone · Safari/); assert.match(textOf(nd), /10\.20\.0\.4/);
});

test('восстановление при двухфакторной защите: нужен код, неверный код гасит ссылку', async () => {
  const u = new Client(app); u.ip = '10.20.0.2';
  assert.equal((await u.post('/api/app/auth/login', { login: 'forgetful', password: 'Newpass12' })).status, 200);
  const secret = (await u.post('/api/app/me/2fa/setup', { password: 'Newpass12' })).json.secret.replace(/\s/g, '');
  assert.equal((await u.post('/api/app/me/2fa/enable', { code: hotp(secret, stepNow()) })).status, 200);
  await new Client(app).post('/api/app/auth/reset/request', { email: 'forget@example.com' });
  let t = tokenOf(await waitReset(2));
  const need = await new Client(app).post('/api/app/auth/reset/complete', { token: t, password: 'Third123' });
  assert.equal(need.json.error, 'code_required');
  assert.equal((await new Client(app).post('/api/app/auth/reset/complete', { token: t, password: 'Third123', code: '000000' === hotp(secret, stepNow() + 1) ? '111111' : '000000' })).json.error, 'bad_code');
  assert.equal((await new Client(app).post('/api/app/auth/reset/complete', { token: t, password: 'Third123', code: hotp(secret, stepNow() + 1) })).json.error, 'reset_expired', 'после неверного кода ссылка погашена');
  await new Client(app).post('/api/app/auth/reset/request', { email: 'forget@example.com' });
  t = tokenOf(await waitReset(3));
  assert.equal((await new Client(app).post('/api/app/auth/reset/complete', { token: t, password: 'Third123', code: hotp(secret, stepNow() + 1) })).status, 200);
  await new Client(app).post('/api/app/auth/reset/request', { email: 'forget@example.com' });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(mails.filter((m) => /#reset=/.test(textOf(m))).length, 3, 'больше 3 писем со ссылкой в час на аккаунт не уходит');
});

