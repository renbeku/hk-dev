// Ключи доступа (Passkey) пациентов и врачей: вход, список, создание и удаление; подтверждение опасных действий.
// Опасное действие проходит, если человек вошёл или подтвердил себя не больше FRESH_MIN минут назад: украденного открытого сеанса мало.
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { audit, createSession, HttpError, keyId, tx } from '../lib.js';
import { APP_COOKIE } from '../guards.js';
import { FRESH_MIN, isFresh, needFresh, waysOf } from '../fresh.js';
import { deviceOf, mailLater } from '../mail-notify.js';
import { MAIL } from '../mail-texts.js';
import { notify } from '../notify.js';
import { emailVerified, tryOpen } from '../read-only.js';

const MAX_KEYS = 10;
const uuid = { type: 'string', format: 'uuid' };
const assertion = { challengeId: uuid, response: { type: 'object' } };

export function passkeyRoutes(app, { csrf, statusGate, useCode, countFail, verifyPassword, appCookie, meOf, ME_COLS, codes }) {
  const { db, cfg } = app;
  const limit = { rateLimit: { max: cfg.loginRateMax, timeWindow: '1 minute' } };
  const person = [app.appAuth(), async (req) => { if (!['patient', 'doctor'].includes(req.auth.user.role)) throw new HttpError(403, 'forbidden'); }];
  // Подтвердить себя может и медцентр с общим входом: от этого зависит новый ключ переписки. Сотрудники подтверждают себя в кабинете.
  const self = [app.appAuth(), async (req) => { if (req.auth.member || !['patient', 'doctor', 'clinic'].includes(req.auth.user.role)) throw new HttpError(403, 'forbidden'); }];
  const ua = (req) => deviceOf(String(req.headers['user-agent'] || '')) || 'HealKap';

  const saveChallenge = async (purpose, challenge, req) => (await db.query(`INSERT INTO webauthn_challenges(user_id, purpose, challenge, session_id, expires_at) VALUES($1,$2,$3,$4, now() + interval '5 minutes') RETURNING id`,
    [req.auth?.user.id ?? null, purpose, challenge, req.auth?.session.id ?? null])).rows[0].id;
  async function takeChallenge(id, purpose, req) {
    const r = (await db.query('DELETE FROM webauthn_challenges WHERE id = $1 AND purpose = $2 AND session_id IS NOT DISTINCT FROM $3 AND expires_at > now() RETURNING challenge', [id, purpose, req.auth?.session.id ?? null])).rows[0];
    if (!r) throw new HttpError(400, 'challenge_expired');
    return r.challenge;
  }
  const keysOf = async (q, userId) => (await q.query('SELECT id, credential_id, transports, label, created_at, last_used_at FROM app_credentials WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at', [userId])).rows;
  /** Подпись ключа верна: строка ключа. Иначе null. */
  async function checkKey(response, challenge, userId = null) {
    const c = (await db.query('SELECT * FROM app_credentials WHERE credential_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR user_id = $2)', [keyId(response), userId])).rows[0];
    if (!c) return null;
    try {
      const v = await verifyAuthenticationResponse({ response, expectedChallenge: challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: true,
        credential: { id: c.credential_id, publicKey: new Uint8Array(Buffer.from(c.public_key, 'base64url')), counter: Number(c.counter), transports: c.transports } });
      if (!v.verified) return { user_id: c.user_id, bad: true };
      await db.query('UPDATE app_credentials SET counter = $2, last_used_at = now() WHERE id = $1', [c.id, v.authenticationInfo.newCounter]);
      return c;
    } catch { return { user_id: c.user_id, bad: true }; }
  }

  // ---- Вход ключом. Ключ сам проверяет лицо, палец или код устройства, поэтому код 2FA уже не нужен. ----
  app.post('/app/auth/passkey/options', { preHandler: csrf, config: limit }, async (req) => {
    const options = await generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'required', allowCredentials: [] });
    return { options, challengeId: await saveChallenge('app-login', options.challenge, req) };
  });
  app.post('/app/auth/passkey', { preHandler: csrf, config: limit, schema: { body: { type: 'object', required: ['challengeId', 'response'], additionalProperties: false, properties: assertion } } }, async (req, reply) => {
    const c = await checkKey(req.body.response, await takeChallenge(req.body.challengeId, 'app-login', req));
    if (!c || c.bad) {
      await audit(db, { req, action: 'app.login', ...(c ? { targetType: 'user', targetId: c.user_id } : {}), reason: c ? 'bad_signature' : 'unknown_key', result: 'failed' });
      throw new HttpError(401, 'passkey_failed');
    }
    const u = (await db.query(`SELECT ${ME_COLS} FROM users WHERE id = $1`, [c.user_id])).rows[0];
    await statusGate(u);
    const s = await createSession(db, cfg, req, u.id, 'app');
    await db.query('UPDATE users SET login_failures = 0, step_failures = 0, login_locked_until = NULL WHERE id = $1', [u.id]);
    await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, after: { method: 'passkey' } });
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true, me: meOf(u) };
  });

  // ---- Подтверждение личности внутри приложения ----
  app.get('/app/me/confirm', { preHandler: self }, async (req) => ({ fresh: await isFresh(app, req), ways: await waysOf(app, req.auth.user.id) }));
  app.post('/app/me/confirm/options', { preHandler: self, config: limit }, async (req) => {
    const keys = await keysOf(db, req.auth.user.id);
    if (!keys.length) throw new HttpError(409, 'no_passkey');
    const options = await generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'required', allowCredentials: keys.map((c) => ({ id: c.credential_id, transports: c.transports })) });
    return { options, challengeId: await saveChallenge('app-confirm', options.challenge, req) };
  });
  app.post('/app/me/confirm/code', { preHandler: self, config: limit }, async (req) => codes.confirmCode(req));
  // Ключом; паролем; кодом из письма. При включённой 2FA паролю и письму нужен ещё код из приложения аутентификатора (totp).
  app.post('/app/me/confirm', { preHandler: self, config: limit, schema: { body: { type: 'object', additionalProperties: false, properties: {
    ...assertion, password: { type: 'string', maxLength: 128 }, ticket: { type: 'string', maxLength: 100 }, code: { type: 'string', maxLength: 12 }, totp: { type: 'string', maxLength: 20 } } } } }, async (req) => {
    const b = req.body, me = req.auth.user.id;
    const fail = async (reason, error = reason) => { await audit(db, { req, action: 'app.confirm', targetType: 'user', targetId: me, reason, result: 'failed' }); throw new HttpError(401, error); };
    const u = (await db.query('SELECT pw_hash, totp_secret IS NOT NULL AS twofa, login_locked_until > now() AS locked FROM users WHERE id = $1', [me])).rows[0];
    let method, mail;
    if (b.response) {
      const c = await checkKey(b.response, await takeChallenge(b.challengeId, 'app-confirm', req), me);
      if (!c || c.bad) return fail('bad_signature', 'passkey_failed');
      method = 'passkey';
    } else {
      if (u.twofa && !b.totp) throw new HttpError(400, 'code_required', { twofa: true });
      if (u.locked) throw new HttpError(429, 'login_locked');
      if (b.password) {
        if (!u.pw_hash) throw new HttpError(409, 'no_password');
        if (!(await verifyPassword(b.password, u.pw_hash))) { await countFail(me); return fail('bad_password'); }
        method = 'password';
      } else if (b.ticket && b.code) { mail = await codes.check(req, b.ticket, b.code, 'confirm', me); method = 'mail_code'; } else {
        // Нет ни ключа, ни пароля, ни почты: подтверждением служит только что выполненный вход.
        const w = await waysOf(app, me); if (w.passkey || w.password || w.mail) throw new HttpError(400, 'bad_request');
        if (!(await db.query('SELECT 1 FROM sessions WHERE id = $1 AND created_at > now() - make_interval(mins => $2)', [req.auth.session.id, FRESH_MIN])).rowCount) return fail('relogin_required');
        method = 'login';
      }
      if (u.twofa && !(await tx(db, (q) => useCode(q, me, b.totp)))) { await countFail(me); return fail('bad_2fa_code'); }
      if (mail) {   // письмо гасим последним: ошибка в коде 2FA не заставит ждать новое
        await codes.use(mail);
        await tx(db, (q) => emailVerified(q, app, me, mail.email_hash, req));
      }
      await db.query('UPDATE users SET login_failures = 0, step_failures = 0, login_locked_until = NULL WHERE id = $1', [me]);
    }
    await db.query(`UPDATE sessions SET stepup_until = now() + make_interval(mins => $2) WHERE id = $1`, [req.auth.session.id, FRESH_MIN]);
    await audit(db, { req, action: 'app.confirm', targetType: 'user', targetId: me, after: { method } });
    return { ok: true, minutes: FRESH_MIN };
  });

  // ---- Ключи аккаунта ----
  app.get('/app/me/passkeys', { preHandler: person }, async (req) => ({ keys: (await keysOf(db, req.auth.user.id)).map((k) => ({ id: k.id, label: k.label, createdAt: k.created_at, usedAt: k.last_used_at })), max: MAX_KEYS }));
  app.post('/app/me/passkeys/options', { preHandler: person, config: limit }, async (req) => {
    await needFresh(app, req);
    const me = req.auth.user, keys = await keysOf(db, me.id);
    if (keys.length >= MAX_KEYS) throw new HttpError(409, 'too_many_keys');
    const u = (await db.query('SELECT login, display_name FROM users WHERE id = $1', [me.id])).rows[0];
    const options = await generateRegistrationOptions({ rpName: cfg.rpName, rpID: cfg.rpId, userName: u.login || u.display_name, userDisplayName: u.display_name || u.login,
      userID: new Uint8Array(Buffer.from(me.id.replace(/-/g, ''), 'hex')), attestationType: 'none', excludeCredentials: keys.map((c) => ({ id: c.credential_id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
    return { options, challengeId: await saveChallenge('app-register', options.challenge, req) };
  });
  app.post('/app/me/passkeys', { preHandler: person, config: limit, schema: { body: { type: 'object', required: ['challengeId', 'response'], additionalProperties: false, properties: assertion } } }, async (req) => {
    await needFresh(app, req);
    const challenge = await takeChallenge(req.body.challengeId, 'app-register', req), me = req.auth.user.id;
    let c;
    try {
      const v = await verifyRegistrationResponse({ response: req.body.response, expectedChallenge: challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: true });
      if (!v.verified) throw new Error('no');
      c = v.registrationInfo.credential;
    } catch { throw new HttpError(400, 'passkey_failed'); }
    const id = await tx(db, async (q) => {
      await q.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [me]);
      if ((await keysOf(q, me)).length >= MAX_KEYS) throw new HttpError(409, 'too_many_keys');
      const r = await q.query('INSERT INTO app_credentials(user_id, credential_id, public_key, counter, transports, label) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (credential_id) DO NOTHING RETURNING id',
        [me, c.id, Buffer.from(c.publicKey).toString('base64url'), c.counter, c.transports || [], ua(req)]);
      if (!r.rowCount) throw new HttpError(400, 'passkey_failed');
      await audit(q, { req, action: 'app.passkey_add', targetType: 'user', targetId: me, after: { device: ua(req) } });
      await notify(q, app, me, { kind: 'account_passkey', title: 'Добавлен ключ для входа', body: `${ua(req)}. Если это были не вы, удалите ключ в настройках.`, open: 'settings' });
      await q.query('UPDATE users SET no_key_at = NULL WHERE id = $1 AND no_key_at IS NOT NULL', [me]);
      await tryOpen(q, app, me, req);
      return r.rows[0].id;
    });
    mailLater(db, app, me, (lang) => MAIL[lang].newPasskey({ device: ua(req), ip: req.ip }));
    return { ok: true, id };
  });
  // Устройство не умеет создать ключ (решение владельца от 29.12.2026): шаг засчитан без него. Сервер верит приложению, панель показывает «без ключа».
  app.post('/app/me/no-key', { preHandler: person, config: limit }, async (req) => tx(db, async (q) => {
    const me = req.auth.user.id;
    await q.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [me]);
    if (!(await keysOf(q, me)).length && (await q.query('UPDATE users SET no_key_at = now() WHERE id = $1 AND no_key_at IS NULL AND opened_at IS NULL', [me])).rowCount) {
      await audit(q, { req, action: 'account.no_key', targetType: 'user', targetId: me, after: { device: ua(req) } });
      await tryOpen(q, app, me, req);
    }
    return { ok: true };
  }));
  app.delete('/app/me/passkeys/:id', { preHandler: person, config: limit, schema: { params: { type: 'object', required: ['id'], properties: { id: uuid } } } }, async (req) => {
    await needFresh(app, req);
    const me = req.auth.user.id, ways = await waysOf(app, me);
    return tx(db, async (q) => {
      await q.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [me]);
      const keys = await keysOf(q, me), k = keys.find((x) => x.id === req.params.id);
      if (!k) throw new HttpError(404, 'not_found');
      // Без пароля и без почты последний ключ это единственный вход.
      if (keys.length === 1 && !ways.password && !ways.mail) throw new HttpError(409, 'last_key');
      await q.query('UPDATE app_credentials SET revoked_at = now() WHERE id = $1', [k.id]);
      await audit(q, { req, action: 'app.passkey_remove', targetType: 'user', targetId: me, after: { device: k.label } });
      return { ok: true };
    });
  });
}
