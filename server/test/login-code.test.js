// Вход и регистрация по коду из письма: одинаковый ответ для чужой почты и логина, 5 попыток, лимиты, капча, 2FA, билет регистрации.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setup, Client } from './helpers.js';
import { hotp, stepNow } from '../src/totp.js';
import { sha256 } from '../src/crypto.js';

let app, db, smtp, ips = 0;
const mails = [];
before(async () => {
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
  const r = await new Client(app).post('/api/app/auth/register', { ...person, login: 'coded', email: 'coded@example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
after(async () => { delete process.env.HK_SMTP_URL; smtp.close(); await app.close(); await db.end(); });

const person = { password: 'Secret12', last: 'Petrosyan', first: 'Aram', mid: '', birth: '1990-06-05', sex: 'Мужской', city: 'Ереван' };
const at = (ip) => { const c = new Client(app); c.ip = ip || `10.30.${++ips >> 8}.${ips & 255}`; return c; };
const ask = (c, id, extra) => c.post('/api/app/auth/code/request', { id, role: 'patient', ...extra });
const enter = (c, ticket, code) => c.post('/api/app/auth/code/verify', { ticket, code });
const textOf = (m) => Buffer.from(m.split('\n\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString();
/** Код из последнего письма на адрес; seen: сколько писем с кодом на него уже было. */
const codes = (to) => mails.filter((m) => m.includes(`To: ${to}\n`)).map((m) => /(?:код|code|կոդը)\S* (\d{6})/.exec(textOf(m))?.[1]).filter(Boolean);
const codeFor = async (to, seen = 0) => { for (let i = 0; i < 60 && codes(to).length <= seen; i++) await new Promise((r) => setTimeout(r, 50)); assert.equal(codes(to).length, seen + 1, 'письмо с кодом'); return codes(to).at(-1); };
const wrong = (code) => String((Number(code) + 1) % 1e6).padStart(6, '0');
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); assert.equal(r.json.error, error); return r.json; };

test('вход по почте и по логину; код один раз и только со своим билетом; в базе только хеши', async () => {
  assert.equal(good(await at().get('/api/public/config')).emailCode, true);
  const c = at(), a = good(await ask(c, ' Coded@Example.com ')); assert.deepEqual(Object.keys(a).sort(), ['minutes', 'ok', 'ticket', 'wait']);
  const code = await codeFor('coded@example.com'), row = (await db.query('SELECT * FROM email_codes WHERE token_hash = $1', [sha256(a.ticket)])).rows[0];
  assert.ok(!JSON.stringify(row).includes(code) && !JSON.stringify(row).includes('coded@'));
  const b = at(), other = good(await ask(b, 'coded')); const code2 = await codeFor('coded@example.com', 1);
  if (code !== code2) bad(await enter(b, other.ticket, code), 401, 'bad_code');
  const me = good(await enter(c, a.ticket, code)).me; assert.equal(me.login, 'coded'); assert.equal(good(await c.get('/api/app/me')).login, 'coded');
  assert.ok((await db.query(`SELECT email_verified_at FROM users WHERE login = 'coded'`)).rows[0].email_verified_at, 'код из письма подтверждает почту');
  bad(await enter(at(), a.ticket, code), 401, 'ticket_expired');
  assert.equal(good(await enter(b, other.ticket, code2)).me.login, 'coded', 'чужой запрос кода прежний билет не гасит');
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'app.login' AND after->>'method' = 'mail_code'`)).rows[0].n, 2);
});

test('чужая почта и логин: ответ тот же, логину без аккаунта письма нет', async () => {
  const n = mails.length, x = good(await ask(at(), 'nobody_here')); assert.deepEqual(Object.keys(x).sort(), ['minutes', 'ok', 'ticket', 'wait']);
  bad(await enter(at(), x.ticket, '123456'), 401, 'bad_code');
  await new Promise((r) => setTimeout(r, 200)); assert.equal(mails.length, n);
  bad(await ask(at(), 'bad@@mail'), 400, 'bad_email');
  assert.equal((await ask(at(), 'coded', { role: 'clinic' })).status, 400);
});

test('пять попыток, срок кода, пауза и лимит на адресата', async () => {
  const before = codes('coded@example.com').length, c = at(), a = good(await ask(c, 'coded@example.com')), code = await codeFor('coded@example.com', before);
  const left = await Promise.all(Array.from({ length: 8 }, () => enter(c, a.ticket, wrong(code))));
  assert.equal(left.filter((r) => r.json.error === 'bad_code').length, 5); bad(await enter(c, a.ticket, code), 401, 'ticket_expired');
  assert.ok(bad(await ask(c, 'coded@example.com'), 429, 'code_wait').wait > 50);
  const d = at(), y = good(await ask(d, 'coded@example.com')), late = await codeFor('coded@example.com', before + 1);
  await db.query(`UPDATE email_codes SET expires_at = now() - interval '1 second' WHERE token_hash = $1`, [sha256(y.ticket)]);
  bad(await enter(d, y.ticket, late), 401, 'ticket_expired');
  // Лимит одинаков для настоящей и чужой почты.
  for (const id of ['coded@example.com', 'ghost@example.com']) { let r; for (let i = 0; i < 6; i++) r = await ask(at(), id); bad(r, 429, 'code_limit'); }
});

test('капча: третий запрос с одного адреса', async () => {
  const c = at(); good(await ask(c, 'one@example.com')); good(await ask(c, 'two@example.com'));
  bad(await ask(c, 'three@example.com'), 400, 'captcha_required');
});

test('капчу не обойти одновременными запросами и выдуманным билетом; почта сменилась, код не впускает; нулевой знак', async () => {
  await db.query('DELETE FROM email_codes');
  const c = at(), all = await Promise.all(Array.from({ length: 9 }, (_, i) => ask(c, `burst${i}@example.com`)));
  assert.equal(all.filter((r) => r.status === 200).length, 2); assert.ok(all.filter((r) => r.status !== 200).every((r) => r.json.error === 'captcha_required'));
  for (const email of ['coded@example.com', 'free@example.com']) for (const login of ['coded', 'freelogin']) bad(await at().post('/api/app/auth/register', { ...person, login, email, signup: 'fake', noCaptcha: true }), 400, 'signup_expired');
  const seen = codes('coded@example.com').length, d = at(), a = good(await ask(d, 'coded')), code = await codeFor('coded@example.com', seen), was = (await db.query(`SELECT email_hash FROM users WHERE login = 'coded'`)).rows[0].email_hash;
  await db.query(`UPDATE users SET email_hash = 'other' WHERE login = 'coded'`); bad(await enter(d, a.ticket, code), 401, 'ticket_expired');
  await db.query(`UPDATE users SET email_hash = $1 WHERE login = 'coded'`, [was]);
  bad(await ask(at(), 'cod\u0000ed'), 400, 'bad_login'); bad(await ask(at(), 'co\u0000ded@example.com'), 400, 'bad_email');
  assert.equal((await at().post('/api/app/auth/login', { login: 'co\u0000ded', password: 'Secret12' })).status, 400);
});

test('новая почта: билет регистрации вместо капчи, только для этой почты и роли, один раз', async () => {
  await db.query('DELETE FROM email_codes');
  const c = at(), a = good(await ask(c, 'fresh@example.com', { lang: 'en' })), code = await codeFor('fresh@example.com');
  assert.match(textOf(mails.at(-1)), /Your code/);
  const r = good(await enter(c, a.ticket, code)); assert.ok(r.signup && !r.me);
  const reg = (extra) => c.post('/api/app/auth/register', { ...person, login: 'fresh1', email: 'fresh@example.com', signup: r.signup, ...extra });
  bad(await reg({ email: 'other@example.com' }), 400, 'signup_expired');
  bad(await reg({ role: 'doctor', specialty: 'Терапевт' }), 400, 'signup_expired');
  bad(await reg({ login: 'coded' }), 409, 'login_taken');
  assert.equal(good(await reg()).me.login, 'fresh1');
  bad(await reg({ login: 'fresh2' }), 400, 'signup_expired');
  assert.equal((await db.query('SELECT count(*)::int n FROM email_codes WHERE signup_hash IS NOT NULL')).rows[0].n, 0);
});

test('без пароля: только с подтверждённой почтой; на одну почту по аккаунту на роль; пароль восстанавливается у каждого', async () => {
  await db.query('DELETE FROM email_codes');
  const { password, ...free } = person, to = 'family@example.com', doc = { role: 'doctor', specialty: 'Терапевт' };
  bad(await at().post('/api/app/auth/register', { ...free, login: 'nopw0', email: to }), 400, 'password_required');
  const join = async (login, role, extra) => { const c = at(), seen = codes(to).length, a = good(await ask(c, to, { role })), v = good(await enter(c, a.ticket, await codeFor(to, seen))); return [c, v, v.signup && await c.post('/api/app/auth/register', { ...free, login, email: to, signup: v.signup, ...extra })]; };
  const [c, , p] = await join('nopw1', 'patient'); assert.equal(good(p).me.login, 'nopw1');
  assert.equal((await db.query(`SELECT pw_hash FROM users WHERE login = 'nopw1'`)).rows[0].pw_hash, null);
  assert.deepEqual(good(await c.get('/api/app/me/confirm')), { fresh: true, ways: { passkey: false, password: false, mail: true, twofa: false } });
  bad(await at().post('/api/app/auth/login', { login: 'nopw1', password: 'Secret12' }), 401, 'bad_credentials');
  const [, , d] = await join('nopw2', 'doctor', doc); assert.equal(good(d).pending, true);
  assert.equal((await join('nopw3', 'patient'))[1].me.login, 'nopw1', 'второй пациент на ту же почту не заводится, код впускает в прежний аккаунт');
  bad(await at().post('/api/app/auth/register', { ...person, ...doc, login: 'nopw4', email: to }), 409, 'email_taken');
  await db.query('DELETE FROM email_codes');
  // Врача одобрили: код открывает врача или пациента, смотря какую страницу открыл человек.
  await db.query(`UPDATE users SET status = 'active' WHERE login = 'nopw2'`); assert.equal((await join('x', 'doctor'))[1].me.login, 'nopw2');
  // Одновременная регистрация той же роли на одну почту даёт один аккаунт.
  const two = await Promise.all(['same1', 'same2'].map((login) => at().post('/api/app/auth/register', { ...person, login, email: 'same@example.com' }))); assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  // Восстановление пароля: по письму каждому, у кого он есть.
  good(await at().post('/api/app/auth/register', { ...person, ...doc, login: 'same3', email: 'same@example.com' })); await db.query(`UPDATE users SET status = 'active' WHERE login = 'same3'`);
  good(await at().post('/api/app/auth/reset/request', { email: 'same@example.com' })); good(await at().post('/api/app/auth/reset/request', { email: to }));
  const links = () => mails.filter((m) => /#reset=/.test(textOf(m))); for (let i = 0; i < 60 && links().length < 2; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 200)); assert.deepEqual(links().map((m) => /@(same\d)/.exec(textOf(m))[1]).filter((x) => x === 'same3').length, 1); assert.equal(links().length, 2);
});

test('2FA остаётся вторым шагом, заблокированный аккаунт не входит', async () => {
  await db.query('DELETE FROM email_codes');
  const p = at(); good(await p.post('/api/app/auth/login', { login: 'fresh1', password: 'Secret12' }));
  const secret = good(await p.post('/api/app/me/2fa/setup', { password: 'Secret12' })).secret.replace(/ /g, '');
  good(await p.post('/api/app/me/2fa/enable', { code: hotp(secret, stepNow()) }));
  let seen = codes('fresh@example.com').length;
  const c = at(), a = good(await ask(c, 'fresh1')), r = good(await enter(c, a.ticket, await codeFor('fresh@example.com', seen)));
  assert.ok(r.twofa && r.ticket && !r.me); assert.equal((await c.get('/api/app/me')).status, 401);
  await db.query('UPDATE users SET totp_last_step = NULL WHERE login = $1', ['fresh1']);
  assert.equal(good(await c.post('/api/app/auth/login/2fa', { ticket: r.ticket, code: hotp(secret, stepNow()) })).me.login, 'fresh1');
  const d = at(), b = good(await ask(d, 'fresh@example.com')), code = await codeFor('fresh@example.com', seen + 1);
  await db.query(`UPDATE users SET status = 'suspended' WHERE login = 'fresh1'`);
  bad(await enter(d, b.ticket, code), 403, 'account_blocked');
  const n = mails.length; good(await ask(at(), 'fresh1')); await new Promise((x) => setTimeout(x, 200)); assert.equal(mails.length, n);
});
