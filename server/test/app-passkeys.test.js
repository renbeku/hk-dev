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

test('подбор при подтверждении: после 10 неудач закрыто на 15 минут, ключ работает; ошибка в 2FA не сжигает письмо', async () => {
  const c = await person('guess'), k = await add(c), locked = async () => (await db.query('SELECT login_locked_until > now() AS l, step_failures AS n FROM users WHERE id = $1', [c.id])).rows[0];
  // Чужие неверные пароли на входе не приближают замок.
  await db.query('UPDATE users SET login_failures = 15 WHERE id = $1', [c.id]); bad(await c.post(A + '/me/confirm', { password: 'Wrong123' }), 401, 'bad_password'); assert.equal((await locked()).l, null); good(await c.post(A + '/me/confirm', { password: 'Secret12' }));
  for (let i = 0; i < 9; i++) { c.ip = '10.41.0.' + i; bad(await c.post(A + '/me/confirm', { password: 'Wrong123' }), 401, 'bad_password'); }
  assert.equal((await locked()).n, 9); good(await c.post(A + '/me/confirm', { password: 'Secret12' })); assert.equal((await locked()).n, 0);
  for (let i = 0; i < 10; i++) { c.ip = '10.42.0.' + i; bad(await c.post(A + '/me/confirm', { password: 'Wrong123' }), 401, 'bad_password'); }
  assert.equal((await locked()).l, true); bad(await c.post(A + '/me/confirm', { password: 'Secret12' }), 429, 'login_locked');
  const o = good(await c.post(A + '/me/confirm/options', {})); good(await c.post(A + '/me/confirm', { challengeId: o.challengeId, response: k.get(o.options) }));
  await db.query('UPDATE users SET login_locked_until = NULL WHERE id = $1', [c.id]);
  const secret = good(await c.post(A + '/me/2fa/setup', { password: 'Secret12' })).secret.replace(/ /g, ''); good(await c.post(A + '/me/2fa/enable', { code: hotp(secret, stepNow()) }));
  const { ticket } = good(await c.post(A + '/me/confirm/code', {})), code = /(\d{6})/.exec(await letter('guess@example.com', /Ваш код/))[1];
  bad(await c.post(A + '/me/confirm', { ticket, code, totp: '000000' }), 401, 'bad_2fa_code'); assert.equal((await locked()).n, 1);
  await db.query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [c.id]);
  good(await c.post(A + '/me/confirm', { ticket, code, totp: hotp(secret, stepNow()) }));
});

test('код из прежнего ящика не подтверждает; нулевой знак в ключе это просто неизвестный ключ', async () => {
  const c = await person('moved'), { ticket } = good(await c.post(A + '/me/confirm/code', {})), code = /(\d{6})/.exec(await letter('moved@example.com', /Ваш код/))[1];
  await db.query(`UPDATE users SET email_hash = 'другая' WHERE id = $1`, [c.id]);
  bad(await c.post(A + '/me/confirm', { ticket, code }), 401, 'ticket_expired');
  for (const [url, error, body] of [[A + '/auth/passkey', 'passkey_failed', {}], ['/api/panel/auth/login', 'login_failed', {}]]) {
    const e = at(), o = good(await e.post(url + '/options', body));
    bad(await e.post(url + (url.includes('panel') ? '/verify' : ''), { challengeId: o.challengeId, response: { id: 'a\u0000b' } }), 401, error);
  }
});

test('обслуживание: человек из списка входит ключом и кодом из письма, остальные нет', async () => {
  const c = await person('allowed'), k = await add(c), d = await person('stranger'), kd = await add(d);
  await db.query(`INSERT INTO platform_settings(key, value) VALUES('maintenance', $1) ON CONFLICT (key) DO UPDATE SET value = $1`, [JSON.stringify({ enabled: true, message: '', allow: [c.id] })]);
  await new Promise((r) => setTimeout(r, 3100));   // настройка обслуживания помнится 3 секунды
  try {
    good((await login(k))[0]); bad((await login(kd))[0], 503, 'maintenance');
    const e = at(), { ticket } = good(await e.post(A + '/auth/code/request', { id: 'allowed', role: 'patient' })), code = /(\d{6})/.exec(await letter('allowed@example.com', /вход или регистрацию/))[1];
    good(await e.post(A + '/auth/code/verify', { ticket, code })); good(await e.get(A + '/me/passkeys'));
    bad(await d.get(A + '/me/passkeys'), 503, 'maintenance');
  } finally { await db.query(`UPDATE platform_settings SET value = '{"enabled":false}' WHERE key = 'maintenance'`); await new Promise((r) => setTimeout(r, 3100)); }
});

test('заблокированный ключом не входит, чужой роли ключи недоступны', async () => {
  const c = await person('blocked'), k = await add(c); await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [c.id]);
  bad((await login(k))[0], 403, 'account_blocked');
  assert.equal((await at().get(A + '/me/passkeys')).status, 401);
});

test('новый ключ переписки: вход по Passkey или по коду сам по себе не подтверждает; ключ и код из письма подтверждают один раз', async () => {
  const K = (x) => x.repeat(88), put = (c, x) => c.req('PUT', A + '/e2ee/key', { encPub: K(x), sigPub: K(x), replace: true });
  const c = await person('chatkey'), k = await add(c); good(await put(c, 'A'));
  await db.query('UPDATE users SET pw_hash = NULL WHERE id = $1', [c.id]);   // аккаунт без пароля
  const [r, d] = await login(k); good(r); bad(await put(d, 'B'), 403, 'stepup_required');
  assert.deepEqual(good(await d.get(A + '/me/confirm')).ways, { passkey: true, password: false, mail: true, twofa: false });
  bad(await d.post(A + '/me/confirm', {}), 400, 'bad_request');
  const o = good(await d.post(A + '/me/confirm/options', {})); good(await d.post(A + '/me/confirm', { challengeId: o.challengeId, response: k.get(o.options) }));
  bad(await put(c, 'B'), 403, 'stepup_required');   // подтверждён только этот сеанс
  good(await put(d, 'B')); bad(await put(d, 'C'), 403, 'stepup_required');
  const { ticket } = good(await d.post(A + '/me/confirm/code', {})), code = /(\d{6})/.exec(await letter('chatkey@example.com', /Ваш код/))[1];
  bad(await d.post(A + '/me/confirm', { ticket, code: code === '000000' ? '111111' : '000000' }), 401, 'bad_code'); bad(await put(d, 'C'), 403, 'stepup_required');
  good(await d.post(A + '/me/confirm', { ticket, code })); good(await put(d, 'C'));
  assert.equal((await db.query('SELECT enc_pub FROM e2ee_keys WHERE user_id = $1', [c.id])).rows[0].enc_pub, K('C'));
  await letter('chatkey@example.com', /переписк/);
});

test('общий вход медцентра подтверждает себя паролем, но ключей Passkey приложения не заводит', async () => {
  const c = await person('centre'); await db.query(`UPDATE users SET role = 'clinic' WHERE id = $1`, [c.id]);
  good(await c.post(A + '/me/confirm', { password: 'Secret12' })); bad(await c.post(A + '/me/passkeys/options', {}), 403, 'forbidden');
});
