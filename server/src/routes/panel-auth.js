// Вход в панель только по passkey (WebAuthn). SMS-входа в панель нет.
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { sha256, newToken } from '../crypto.js';
import { audit, tx, HttpError, createSession, revokeUserSessions } from '../lib.js';
import { PANEL_COOKIE, checkEntry } from '../guards.js';

const b64u = (b) => Buffer.from(b).toString('base64url');
const fromB64u = (s) => new Uint8Array(Buffer.from(s, 'base64url'));

export default async function (app) {
  const { db, cfg } = app;
  const tight = { config: { rateLimit: { max: cfg.loginRateMax, timeWindow: '1 minute' } } };
  const cookieOpts = () => ({ httpOnly: true, secure: cfg.secureCookies, sameSite: 'strict', path: '/', maxAge: cfg.panelSessionHours * 3600 });

  async function saveChallenge(userId, purpose, challenge, sessionId = null) {
    const { rows } = await db.query(
      `INSERT INTO webauthn_challenges(user_id, purpose, challenge, session_id, expires_at) VALUES($1,$2,$3,$4, now() + interval '5 minutes') RETURNING id`,
      [userId, purpose, challenge, sessionId]);
    return rows[0].id;
  }
  async function takeChallenge(id, purpose) {
    const { rows } = await db.query(
      `DELETE FROM webauthn_challenges WHERE id = $1 AND purpose = $2 AND expires_at > now() RETURNING *`, [id, purpose]);
    if (!rows[0]) throw new HttpError(400, 'challenge_expired');
    return rows[0];
  }

  // ---- Регистрация ключа по одноразовой ссылке (владелец, приглашённый админ, восстановление) ----
  // Ссылка действует только для приглашённого или активного аккаунта: приостановленный и отозванный ключ не добавят.
  async function enrollToken(token) {
    const { rows } = await db.query(
      `SELECT t.*, u.role, u.display_name FROM enrollment_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now() AND u.status IN ('invited','active')`, [sha256(String(token || ''))]);
    if (!rows[0]) throw new HttpError(400, 'invalid_token');
    return rows[0];
  }
  const activeKeys = async (q, userId) =>
    (await q.query('SELECT count(*)::int n FROM webauthn_credentials WHERE user_id = $1 AND revoked_at IS NULL', [userId])).rows[0].n;
  const neededKeys = (role) => (role === 'superadmin' ? 2 : 1);

  app.post('/enroll/options', { ...tight, schema: { body: { type: 'object', required: ['token'], properties: { token: { type: 'string', maxLength: 200 } } } } }, async (req) => {
    const t = await enrollToken(req.body.token);
    if (!checkEntry(cfg, req, t.role)) throw new HttpError(403, 'wrong_entry');
    const creds = await db.query('SELECT credential_id FROM webauthn_credentials WHERE user_id = $1 AND revoked_at IS NULL', [t.user_id]);
    const options = await generateRegistrationOptions({
      rpName: cfg.rpName, rpID: cfg.rpId, userName: t.display_name || t.user_id,
      userID: new Uint8Array(Buffer.from(t.user_id.replace(/-/g, ''), 'hex')),
      attestationType: 'none',
      excludeCredentials: creds.rows.map((c) => ({ id: c.credential_id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    const challengeId = await saveChallenge(t.user_id, 'register', options.challenge);
    return { options, challengeId, have: await activeKeys(db, t.user_id), need: neededKeys(t.role) };
  });

  app.post('/enroll/verify', { ...tight, schema: { body: { type: 'object', required: ['token', 'challengeId', 'response'], properties: { token: { type: 'string' }, challengeId: { type: 'string' }, response: { type: 'object' }, label: { type: 'string', maxLength: 60 } } } } }, async (req) => {
    const t = await enrollToken(req.body.token);
    if (!checkEntry(cfg, req, t.role)) throw new HttpError(403, 'wrong_entry');
    const ch = await takeChallenge(req.body.challengeId, 'register');
    if (ch.user_id !== t.user_id) throw new HttpError(400, 'invalid_token');
    let info;
    try {
      info = await verifyRegistrationResponse({
        response: req.body.response, expectedChallenge: ch.challenge, expectedOrigin: cfg.origin,
        expectedRPID: cfg.rpId, requireUserVerification: true,
      });
    } catch { throw new HttpError(400, 'registration_failed'); }
    if (!info.verified) throw new HttpError(400, 'registration_failed');
    const c = info.registrationInfo.credential;

    return tx(db, async (q) => {
      const n0 = await activeKeys(q, t.user_id);
      await q.query(
        `INSERT INTO webauthn_credentials(user_id, credential_id, public_key, counter, transports, label) VALUES($1,$2,$3,$4,$5,$6)`,
        [t.user_id, c.id, b64u(c.publicKey), c.counter, c.transports || [], req.body.label || (n0 === 0 ? 'Основной ключ' : 'Резервный ключ')]);
      const n = n0 + 1;
      await audit(q, { req, actor: { id: t.user_id, role: t.role }, action: 'key.added', targetType: 'user', targetId: t.user_id, after: { total_keys: n } });
      const done = n >= neededKeys(t.role);
      const out = { have: n, need: neededKeys(t.role), done };
      if (done) {
        await q.query('UPDATE enrollment_tokens SET used_at = now() WHERE token_hash = $1', [t.token_hash]);
        await q.query(`UPDATE users SET status = 'active' WHERE id = $1 AND status = 'invited'`, [t.user_id]);
        if (t.role === 'superadmin') {
          // Новые коды восстановления выдаются один раз.
          await q.query('UPDATE recovery_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [t.user_id]);
          out.recoveryCodes = [];
          for (let i = 0; i < 10; i++) {
            const code = `${newToken(4)}-${newToken(4)}-${newToken(4)}`.toUpperCase().replace(/[_]/g, 'X');
            out.recoveryCodes.push(code);
            await q.query('INSERT INTO recovery_codes(user_id, code_hash) VALUES($1,$2)', [t.user_id, sha256(code)]);
          }
          if (t.purpose === 'recovery') {
            await q.query(
              `INSERT INTO owner_state(user_id, global_lock_until) VALUES($1, now() + make_interval(hours => $2))
               ON CONFLICT (user_id) DO UPDATE SET global_lock_until = EXCLUDED.global_lock_until`, [t.user_id, cfg.cooldownHours]);
            await audit(q, { req, actor: { id: t.user_id, role: t.role }, action: 'recovery.keys_replaced', targetType: 'user', targetId: t.user_id, reason: `global changes locked for ${cfg.cooldownHours}h` });
          }
        }
      }
      return out;
    });
  });

  // ---- Вход ----
  app.post('/auth/login/options', tight, async (req) => {
    if (!checkEntry(cfg, req)) throw new HttpError(403, 'wrong_entry');
    const options = await generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'required', allowCredentials: [] });
    return { options, challengeId: await saveChallenge(null, 'login', options.challenge) };
  });

  app.post('/auth/login/verify', { ...tight, schema: { body: { type: 'object', required: ['challengeId', 'response'], properties: { challengeId: { type: 'string' }, response: { type: 'object' } } } } }, async (req, reply) => {
    const fail = async (reason, actor = null, status = 401) => {
      await audit(db, { req, actor, action: 'panel.login', reason, result: 'failed' });
      throw new HttpError(status, 'login_failed');
    };
    let ch;
    try { ch = await takeChallenge(req.body.challengeId, 'login'); } catch { return fail('challenge_expired'); }
    const { rows } = await db.query(
      `SELECT c.*, u.role, u.status FROM webauthn_credentials c JOIN users u ON u.id = c.user_id
        WHERE c.credential_id = $1 AND c.revoked_at IS NULL`, [String(req.body.response.id || '')]);
    const c = rows[0];
    if (!c) return fail('unknown_key');
    const actor = { id: c.user_id, role: c.role };
    if (!['admin', 'superadmin'].includes(c.role) || c.status !== 'active') return fail('not_allowed', actor, 403);
    if (!checkEntry(cfg, req, c.role)) return fail('wrong_entry', actor, 403);
    let v;
    try {
      v = await verifyAuthenticationResponse({
        response: req.body.response, expectedChallenge: ch.challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId,
        credential: { id: c.credential_id, publicKey: fromB64u(c.public_key), counter: Number(c.counter), transports: c.transports },
        requireUserVerification: true,
      });
    } catch { return fail('bad_signature', actor); }
    if (!v.verified) return fail('bad_signature', actor);
    await db.query('UPDATE webauthn_credentials SET counter = $1, last_used_at = now() WHERE id = $2', [v.authenticationInfo.newCounter, c.id]);
    const s = await createSession(db, cfg, req, c.user_id, 'panel');
    await audit(db, { req, actor, action: 'panel.login', targetType: 'session', targetId: s.id });
    reply.setCookie(PANEL_COOKIE, s.token, cookieOpts());
    return { ok: true, role: c.role };
  });

  app.post('/auth/logout', { preHandler: app.panel() }, async (req, reply) => {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.auth.session.id]);
    reply.clearCookie(PANEL_COOKIE, { path: '/' });
    return { ok: true };
  });

  // ---- Повторная проверка личности перед опасным действием ----
  app.post('/auth/stepup/options', { preHandler: app.panel() }, async (req) => {
    const creds = await db.query('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = $1 AND revoked_at IS NULL', [req.auth.user.id]);
    const options = await generateAuthenticationOptions({
      rpID: cfg.rpId, userVerification: 'required',
      allowCredentials: creds.rows.map((c) => ({ id: c.credential_id, transports: c.transports })),
    });
    return { options, challengeId: await saveChallenge(req.auth.user.id, 'stepup', options.challenge, req.auth.session.id) };
  });

  app.post('/auth/stepup/verify', { preHandler: app.panel(), schema: { body: { type: 'object', required: ['challengeId', 'response'], properties: { challengeId: { type: 'string' }, response: { type: 'object' } } } } }, async (req) => {
    const ch = await takeChallenge(req.body.challengeId, 'stepup');
    if (ch.user_id !== req.auth.user.id || ch.session_id !== req.auth.session.id) throw new HttpError(403, 'forbidden');
    const { rows } = await db.query('SELECT * FROM webauthn_credentials WHERE credential_id = $1 AND user_id = $2 AND revoked_at IS NULL', [String(req.body.response.id || ''), req.auth.user.id]);
    const c = rows[0];
    if (!c) throw new HttpError(403, 'stepup_failed');
    try {
      const v = await verifyAuthenticationResponse({
        response: req.body.response, expectedChallenge: ch.challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId,
        credential: { id: c.credential_id, publicKey: fromB64u(c.public_key), counter: Number(c.counter), transports: c.transports },
        requireUserVerification: true,
      });
      if (!v.verified) throw new Error('no');
      await db.query('UPDATE webauthn_credentials SET counter = $1, last_used_at = now() WHERE id = $2', [v.authenticationInfo.newCounter, c.id]);
    } catch {
      await audit(db, { req, action: 'panel.stepup', reason: 'bad_signature', result: 'failed' });
      throw new HttpError(403, 'stepup_failed');
    }
    await db.query(`UPDATE sessions SET stepup_until = now() + make_interval(mins => $1) WHERE id = $2`, [cfg.stepUpMinutes, req.auth.session.id]);
    await audit(db, { req, action: 'panel.stepup' });
    return { ok: true, minutes: cfg.stepUpMinutes };
  });

  app.get('/me', { preHandler: app.panel() }, async (req) => {
    const cd = await db.query('SELECT global_lock_until FROM owner_state WHERE global_lock_until > now() LIMIT 1');
    const av = (await db.query('SELECT extract(epoch FROM updated_at)::bigint AS v FROM admin_avatars WHERE user_id = $1', [req.auth.user.id])).rows[0];
    const ap = (await db.query('SELECT title FROM admin_profiles WHERE user_id = $1', [req.auth.user.id])).rows[0];
    const sc = (await db.query(`SELECT value FROM platform_settings WHERE key = 'staff_chat'`)).rows[0]?.value;
    return { head: !!req.auth.head, title: ap?.title || '', staffChat: sc?.enabled !== false, id: req.auth.user.id, role: req.auth.user.role, name: req.auth.user.display_name, avatarUrl: av ? `/api/panel/avatar/${req.auth.user.id}?v=${av.v}` : null, permissions: req.auth.perms, cooldownUntil: cd.rows[0]?.global_lock_until ?? null,
      panelTitle: (await db.query(`SELECT value->>'text' AS t FROM platform_settings WHERE key = 'panel_title'`)).rows[0]?.t ?? '',
      ...(await (async () => {
        // вид блоков и фона: у приложения, панели суперадмина и панели админов — свой; не задан — как у предыдущего
        const get = async (k) => (await db.query(`SELECT value FROM platform_settings WHERE key = $1`, [k])).rows[0]?.value ?? null;
        const appL = { blur: Number((await get('blur'))?.px) || 0, dim: (await get('dim'))?.pct ?? 58, scrim: (await get('scrim'))?.pct ?? null, glint: (await get('glint'))?.pct ?? 100 };
        const pl = (await get('panel_look')) || {};
        const panel = { ...appL, ...(pl.panel || {}) }, admins = { ...panel, ...(pl.admins || {}) };
        const mine = req.auth.user.role === 'superadmin' ? panel : admins;
        return { blur: mine.blur, dim: mine.dim, scrim: mine.scrim ?? null, glint: mine.glint ?? 100, ...(req.auth.user.role === 'superadmin' ? { looks: { app: appL, panel, admins } } : {}) };
      })()),
      ...(await (async () => {
        // фоны панели: ночной и дневной (дневной не задан — как ночной); у админов — свои, если суперадмин их поставил
        const get = async (k) => (await db.query(`SELECT value FROM platform_settings WHERE key = $1`, [k])).rows[0]?.value ?? null;
        const pair = (v) => (v && (v.url != null || v.day != null) ? { night: v.url ?? '', day: v.day ?? v.url ?? '' } : null); // url null — «как у суперадмина»
        const own = pair(await get('panel_bg')), adm = pair(await get('admin_panel_bg'));
        const mine = req.auth.user.role === 'superadmin' ? own : (adm ?? own);
        return { panelBg: mine?.night ?? null, panelBgDay: mine?.day ?? null,
          ...(req.auth.user.role === 'superadmin' ? { adminPanelBg: adm?.night ?? null, adminPanelBgDay: adm?.day ?? null } : {}) };
      })()) };
  });

  // ---- Сеансы ----
  app.get('/sessions', { preHandler: app.panel() }, async (req) => {
    const owner = req.auth.user.role === 'superadmin';
    const { rows } = await db.query(
      `SELECT s.id, s.user_id, u.display_name, u.role, s.created_at, s.last_seen_at, s.expires_at, s.ip, s.user_agent, (s.id = $2) AS current
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.kind = 'panel' AND s.revoked_at IS NULL AND s.expires_at > now() AND ($3 OR s.user_id = $1)
        ORDER BY s.last_seen_at DESC`, [req.auth.user.id, req.auth.session.id, owner]);
    return rows;
  });
  app.post('/sessions/:id/revoke', { preHandler: app.panel() }, async (req) => {
    const owner = req.auth.user.role === 'superadmin';
    const { rows } = await db.query(
      `UPDATE sessions SET revoked_at = now() WHERE id = $1 AND kind='panel' AND revoked_at IS NULL AND ($3 OR user_id = $2) RETURNING user_id`,
      [req.params.id, req.auth.user.id, owner]);
    if (!rows[0]) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'session.revoke', targetType: 'session', targetId: req.params.id });
    return { ok: true };
  });
  app.post('/sessions/revoke-others', { preHandler: app.panel() }, async (req) => {
    await db.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND kind='panel' AND id <> $2 AND revoked_at IS NULL`, [req.auth.user.id, req.auth.session.id]);
    await audit(db, { req, action: 'session.revoke_others' });
    return { ok: true };
  });

  // ---- Восстановление: отмена заявки из панели ----
  app.get('/recovery/pending', { preHandler: app.panel({ owner: true }) }, async () =>
    (await db.query(`SELECT id, created_at, eligible_at FROM recovery_requests WHERE status = 'pending'`)).rows);
  app.post('/recovery/cancel', { preHandler: app.panel({ owner: true }) }, async (req) => {
    const r = await db.query(`UPDATE recovery_requests SET status = 'cancelled' WHERE status = 'pending' RETURNING id`);
    await audit(db, { req, action: 'recovery.cancel', after: { cancelled: r.rowCount } });
    return { cancelled: r.rowCount };
  });
}
export { revokeUserSessions };
