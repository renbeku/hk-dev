// Ключи доступа пациентов и врачей: создание, вход, удаление, подтверждение опасных действий ключом, паролем и кодом из письма.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setup, Client, Authenticator } from './helpers.js';
import { hotp, stepNow } from '../src/totp.js';

let app, db, smtp, n = 0;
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
});
after(async () => { delete process.env.HK_SMTP_URL; smtp.close(); await app.close(); await db.end(); });

const A = '/api/app', good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); assert.equal(r.json.error, error); return r.json; };
const at = () => { const c = new Client(app); c.del = (u) => c.req('DELETE', u); c.ip = '10.40.0.' + ++n; return c; };
const person = async (login) => { const c = at(); good(await c.post(A + '/auth/register', { login, password: 'Secret12', last: 'Petrosyan', first: 'Aram', mid: '', birth: '1990-06-05', sex: 'Мужской', city: 'Ереван', email: login + '@example.com' })); c.id = good(await c.get(A + '/me')).id; return c; };
const add = async (c, k = new Authenticator()) => { const o = good(await c.post(A + '/me/passkeys/options', {})); good(await c.post(A + '/me/passkeys', { challengeId: o.challengeId, response: k.create(o.options) })); return k; };
const login = async (k, c = at()) => { const o = good(await c.post(A + '/auth/passkey/options', {})); return [await c.post(A + '/auth/passkey', { challengeId: o.challengeId, response: k.get(o.options) }), c]; };
const old = (c) => db.query(`UPDATE sessions SET created_at = now() - interval '1 hour', stepup_until = NULL WHERE user_id = $1`, [c.id]);
const textOf = (m) => Buffer.from(m.split('\n\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString();
const letter = async (to, re) => { const f = () => mails.filter((m) => m.includes(`To: ${to}\n`)).map(textOf).findLast((t) => re.test(t)); for (let i = 0; i < 60 && !f(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(f(), 'письмо'); return f(); };

test('ключ: создание, вход, письмо и уведомление, удаление; чужой ключ и повтор не проходят', async () => {
  const c = await person('keyed'), k = await add(c);
  assert.equal(good(await c.get(A + '/me/passkeys')).keys.length, 1);
  await letter('keyed@example.com', /добавлен новый ключ/); assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'account_passkey'`, [c.id])).rows[0].n, 1);
  const [r, d] = await login(k); assert.equal(good(r).me.login, 'keyed'); assert.equal(good(await d.get(A + '/me')).login, 'keyed');
  bad((await login(new Authenticator()))[0], 401, 'passkey_failed');
  const e = at(), o = good(await e.post(A + '/auth/passkey/options', {})), x = k.get(o.options); good(await e.post(A + '/auth/passkey', { challengeId: o.challengeId, response: x }));
  bad(await e.post(A + '/auth/passkey', { challengeId: o.challengeId, response: x }), 400, 'challenge_expired');
  // Ключ приложения не открывает панель.
  const g = at(), p = good(await g.post('/api/panel/auth/login/options', {})); bad(await g.post('/api/panel/auth/login/verify', { challengeId: p.challengeId, response: k.get(p.options) }), 401, 'login_failed');
  const other = await person('keyed2'); assert.equal((await other.del(A + '/me/passkeys/' + good(await c.get(A + '/me/passkeys')).keys[0].id)).status, 404);
  good(await c.del(A + '/me/passkeys/' + good(await c.get(A + '/me/passkeys')).keys[0].id)); bad((await login(k))[0], 401, 'passkey_failed');
});

test('старый сеанс: ключ не добавить и не удалить без подтверждения; подтверждает ключ, пароль, письмо', async () => {
  const c = await person('stale'), k = await add(c), url = A + '/me/passkeys/options';
  const again = async (body) => { await old(c); assert.deepEqual(bad(await c.post(url, {}), 403, 'fresh_required').ways, { passkey: true, password: true, mail: true, twofa: false }); return c.post(A + '/me/confirm', body ? await body() : {}); };
  good(await again(async () => { const o = good(await c.post(A + '/me/confirm/options', {})); return { challengeId: o.challengeId, response: k.get(o.options) }; })); good(await c.post(url, {}));
  bad(await again(async () => ({ password: 'Wrong123' })), 401, 'bad_password'); bad(await c.post(url, {}), 403, 'fresh_required');
  good(await again(async () => ({ password: 'Secret12' }))); assert.equal(good(await c.get(A + '/me/confirm')).fresh, true);
  let ticket, code;
  good(await again(async () => { ticket = good(await c.post(A + '/me/confirm/code', {})).ticket; code = /(\d{6})/.exec(await letter('stale@example.com', /Ваш код/))[1]; return { ticket, code }; }));
  bad(await again(async () => ({ ticket, code })), 401, 'ticket_expired');
  bad(await c.post(A + '/me/confirm/code', {}), 429, 'code_wait');
  bad(await again(), 400, 'bad_request');
});

test('код подтверждения не годится для входа и для другого человека, код входа не подтверждает', async () => {
  const c = await person('crossa'), d = await person('crossb');
  const a = good(await c.post(A + '/me/confirm/code', {})), code = /(\d{6})/.exec(await letter('crossa@example.com', /Ваш код/))[1];
  bad(await at().post(A + '/auth/code/verify', { ticket: a.ticket, code }), 401, 'ticket_expired');
  bad(await d.post(A + '/me/confirm', { ticket: a.ticket, code }), 401, 'ticket_expired');
  good(await c.post(A + '/me/confirm', { ticket: a.ticket, code }));
  const l = good(await at().post(A + '/auth/code/request', { id: 'crossb', role: 'patient' })), lc = /(\d{6})/.exec(await letter('crossb@example.com', /вход или регистрацию/))[1];
  bad(await d.post(A + '/me/confirm', { ticket: l.ticket, code: lc }), 401, 'ticket_expired');
});

test('2FA: пароль и письмо без кода не подтверждают, ключ подтверждает и входит сам', async () => {
  const c = await person('twokey'), k = await add(c), secret = good(await c.post(A + '/me/2fa/setup', { password: 'Secret12' })).secret.replace(/ /g, '');
  good(await c.post(A + '/me/2fa/enable', { code: hotp(secret, stepNow()) })); await old(c);
  bad(await c.post(A + '/me/confirm', { password: 'Secret12' }), 400, 'code_required');
  bad(await c.post(A + '/me/confirm', { password: 'Secret12', totp: '000000' }), 401, 'bad_2fa_code');
  await db.query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [c.id]);
  good(await c.post(A + '/me/confirm', { password: 'Secret12', totp: hotp(secret, stepNow()) }));
  assert.equal(good((await login(k))[0]).me.login, 'twokey');
});

test('без пароля: удаление аккаунта, почта и 2FA только после подтверждения; последний ключ без почты не удалить', async () => {
  const c = await person('nopass'); await add(c); await db.query('UPDATE users SET pw_hash = NULL WHERE id = $1', [c.id]); await old(c);
  bad(await c.post(A + '/me/deletion-request', {}), 403, 'fresh_required');
  bad(await c.post(A + '/me/profile-change', { email: 'new@example.com' }), 403, 'fresh_required');
  bad(await c.post(A + '/me/2fa/setup', {}), 403, 'fresh_required');
  good(await c.post(A + '/me/profile-change', { city: 'Гюмри' }));
  await db.query('UPDATE sessions SET stepup_until = now() + interval \'5 minutes\' WHERE user_id = $1', [c.id]);
  good(await c.post(A + '/me/2fa/setup', {}));
  await db.query('UPDATE users SET email_owner_enc = NULL WHERE id = $1', [c.id]);
  bad(await c.del(A + '/me/passkeys/' + good(await c.get(A + '/me/passkeys')).keys[0].id), 409, 'last_key');
});

test('заблокированный ключом не входит, чужой роли ключи недоступны', async () => {
  const c = await person('blocked'), k = await add(c); await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [c.id]);
  bad((await login(k))[0], 403, 'account_blocked');
  assert.equal((await at().get(A + '/me/passkeys')).status, 401);
});
