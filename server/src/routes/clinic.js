// Кабинет медцентра: подключение по одноразовому ключу, вход по Passkey (по коду из приложения: clinic-code.js), блокировка экрана,
// сотрудники, наборы прав, устройства, история действий. Права проверяет clinicGuard (src/clinic.js).
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { hmac, sha256, newToken } from '../crypto.js';
import { tx, HttpError, keyId, PHONE_PATTERN, validateReason } from '../lib.js';
import { sealStr, openStr } from '../filekey.js';
import { rotateDue } from './e2ee.js';
import { CLINIC_COOKIE, CLINIC_PERMISSIONS, DEVICE_COOKIE, OPEN_STATUS, branchScope, BY_OWNER, clinicAudit, createClinicSession, viewScope, withoutChats, WHOLE_ONLY, doctorScope, endSessions, fitPost, forRight, needStepup, permsOf, rightsOf } from '../clinic.js';
import { BY_POST, DEPTS, POSTS, POST_REACH, SHARED, WIDE, acting, actions, bossOf, hires, isClinic, over, postNow, postOk, single, stands, under, ENTRY } from '../clinic-posts.js';
import { checkKey, issueKey, takeKey, revokeKeys } from '../clinic-keys.js';
import { endActing, keepActing, staffOf } from '../clinic-acting.js';
import { CODE, saveCode, useCode, waysOf } from '../clinic-code.js';
import clinicCode from './clinic-code.js';
import { PHOTO_V, photoUrl } from './clinic-photos.js';
import { notify } from '../notify.js';
import { addDays, localDay, momentOf, validDay } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
// Required names/positions must still contain two characters after trimming.
const line = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max, ...(min === 2 ? { allOf: [{ type: 'string', pattern: '\\S[\\s\\S]*\\S' }] } : {}), pattern: '^[^<>{}\\[\\]\\\\]*$' });
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const byId = { params: obj({ id: uuid }) };
const phone = { anyOf: [{ type: 'string', pattern: PHONE_PATTERN }, { type: 'string', maxLength: 0 }] };
const email = { anyOf: [{ type: 'string', format: 'email', maxLength: 120 }, { type: 'string', maxLength: 0 }] };
const date = { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] };
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const perms = { type: 'array', maxItems: 40, uniqueItems: true, items: { enum: CLINIC_PERMISSIONS } };
export const contactFields = { phone, email };

/** Телефон и почта сотрудника: в базе только зашифрованными ключом HK_FILE_KEY. */
export async function saveContacts(q, cfg, id, b) {
  for (const f of ['phone', 'email']) {
    if (b[f] === undefined) continue;
    if (b[f] && !cfg.fileKey) throw new HttpError(503, 'file_key_missing');
    await q.query(`UPDATE clinic_members SET ${f}_enc = $2 WHERE id = $1`, [id, b[f] ? sealStr(cfg.fileKey, b[f], `clinic_member|${id}|${f}`) : null]);
  }
}
const contact = (cfg, m, f) => { if (!m[f + '_enc'] || !cfg.fileKey) return ''; try { return openStr(cfg.fileKey, m[f + '_enc'], `clinic_member|${m.id}|${f}`); } catch { return ''; } };
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
/** all: все сотрудники медцентра, по ним находится руководитель. rightsChanged: права отличаются от прав должности. */
export const memberOut = (cfg, m, all) => ({ id: m.id, name: m.full_name, photo: photoUrl(m.id, m.photo_v), position: m.position, role: m.role, post: m.post, roleId: m.role_id, roleName: m.role_name ?? null, branchIds: m.branch_ids, wide: m.wide, reach: m.reach, departmentIds: m.dept_ids, departments: m.dept_names, doctorId: m.doctor_id, boss: bossOf(m, all),
  permissions: permsOf(m), rightsChanged: m.role !== 'owner' && m.post !== 'other' && !same(withoutChats(permsOf(m)), rightsOf(m.post, m.reach, m.wide, m.kind)), status: m.status, phone: contact(cfg, m, 'phone'), email: contact(cfg, m, 'email'),
  startedOn: m.started, accessUntil: m.until_day, createdAt: m.created_at, lastSeenAt: m.last_seen ?? null, keyUntil: m.key_until ?? null,
  acting: m.act_for ? { name: m.act_for, post: m.act_post, until: m.act_until } : null, substitute: m.sub_name ? { name: m.sub_name, until: m.sub_until } : null });
export const MEMBERS = `SELECT m.*, c.kind, m.dept_list AS dept_ids, ARRAY(SELECT d.name FROM clinic_departments d WHERE d.id = ANY(m.dept_list) ORDER BY lower(d.name)) AS dept_names, r.name AS role_name, (SELECT ${PHOTO_V('p.updated_at')} FROM clinic_photos p WHERE p.member_id = m.id) AS photo_v, to_char(m.started_on, 'YYYY-MM-DD') AS started, to_char(m.ended_on, 'YYYY-MM-DD') AS ended, to_char(CASE WHEN EXISTS (SELECT 1 FROM clinic_acting x WHERE x.member_id = m.id AND x.temp) THEN m.access_until AT TIME ZONE c.timezone ELSE m.access_until::timestamp END - interval '1 day', 'YYYY-MM-DD') AS until_day, (SELECT max(last_seen_at) FROM clinic_devices d WHERE d.member_id = m.id) AS last_seen,
    a.post AS act_post, af.full_name AS act_for, to_char(a.until AT TIME ZONE c.timezone - interval '1 day', 'YYYY-MM-DD') AS act_until, sb.full_name AS sub_name, to_char(s.until AT TIME ZONE c.timezone - interval '1 day', 'YYYY-MM-DD') AS sub_until,
    (SELECT max(expires_at) FROM clinic_keys k WHERE k.member_id = m.id AND k.used_at IS NULL AND k.revoked_at IS NULL AND k.expires_at > now()) AS key_until
  FROM (SELECT m.*, ${DEPTS} AS dept_list, ${WIDE} AS wide FROM clinic_members m) m JOIN clinics c ON c.user_id = m.clinic_id LEFT JOIN clinic_roles r ON r.id = m.role_id
  ${acting('member_id', 'a')} LEFT JOIN clinic_members af ON af.id = a.for_id ${acting('for_id', 's')} LEFT JOIN clinic_members sb ON sb.id = s.member_id`;
const DEVICES = `SELECT d.*, m.full_name, m.role, m.post, m.position, r.name AS role_name, s.id AS sid, s.locked_at, d.last_seen_at > now() - interval '75 seconds' AS fresh
  FROM clinic_devices d JOIN clinic_members m ON m.id = d.member_id LEFT JOIN clinic_roles r ON r.id = m.role_id
  LEFT JOIN LATERAL (SELECT id, locked_at FROM sessions s WHERE s.device_id = d.id AND s.revoked_at IS NULL AND s.expires_at > now() ORDER BY created_at DESC LIMIT 1) s ON true
  WHERE d.status <> 'removed' AND d.clinic_id = $1`;
export const listDevices = async (db, clinicId, memberId = null) => (await db.query(`${DEVICES} AND ($2::uuid IS NULL OR d.member_id = $2) ORDER BY d.status = 'pending' DESC, d.last_seen_at DESC`, [clinicId, memberId])).rows
  .map((d) => ({ id: d.id, name: d.name, member: d.full_name, memberId: d.member_id, role: d.role, post: d.post, position: d.position, roleName: d.role_name, ip: d.ip, userAgent: d.user_agent, createdAt: d.created_at, lastSeenAt: d.last_seen_at,
    status: d.status !== 'active' ? d.status : !d.sid ? 'ended' : d.fresh ? (d.locked_at ? 'locked' : 'online') : 'offline' }));

export async function setDevice(q, { req, clinicId, id, act }) {
  const d = (await q.query('SELECT * FROM clinic_devices WHERE id = $1 AND clinic_id = $2 AND status <> $3 FOR UPDATE', [id, clinicId, 'removed'])).rows[0];
  if (!d) throw new HttpError(404, 'not_found');
  const [from, to] = { approve: ['pending', 'active'], end: [null, d.status], block: [null, 'blocked'], unblock: ['blocked', 'active'], remove: [null, 'removed'] }[act];
  if (from && d.status !== from) throw new HttpError(409, 'bad_state');
  await q.query('UPDATE clinic_devices SET status = $2 WHERE id = $1', [id, to]);
  if (act !== 'approve' && act !== 'unblock') await endSessions(q, 'device_id', id);
  if (act === 'remove' && d.status !== 'pending') await rotateDue(q, clinicId, { device: id });
  await clinicAudit(q, { req, clinicId, action: 'device.' + act, target: d.name });
}
/** Увольнение и сброс входа: сеансы, ключи, Passkey, код из приложения и устройства перестают действовать сразу; запись о человеке и его история остаются. */
export async function cutAccess(q, memberId, { devices = true } = {}) {
  await endSessions(q, 'member_id', memberId);
  await revokeKeys(q, memberId);
  await q.query('DELETE FROM clinic_tickets WHERE member_id = $1', [memberId]);
  if (devices) {
    await q.query('UPDATE clinic_credentials SET revoked_at = now() WHERE member_id = $1 AND revoked_at IS NULL', [memberId]);
    await q.query('DELETE FROM clinic_codes WHERE member_id = $1', [memberId]);
    await q.query(`UPDATE clinic_devices SET status = 'removed' WHERE member_id = $1`, [memberId]);
  }
  // Уволенного больше нет в медцентре, хранить его фото незачем.
  await q.query(`DELETE FROM clinic_photos p USING clinic_members m WHERE p.member_id = $1 AND m.id = p.member_id AND m.status = 'dismissed'`, [memberId]);
  // На компьютере этого человека остался ключ переписки медцентра: его пора сменить.
  await rotateDue(q, (await q.query('SELECT clinic_id FROM clinic_members WHERE id = $1', [memberId])).rows[0].clinic_id, { member: memberId });
}

const PIN = { type: 'string', pattern: '^\\d{6}$' }, PIN_TRIES = 5;
export default async function (app) {
  const { db, cfg } = app;
  const auth = { preHandler: app.appAuth() };
  const csrf = async (req) => { if (req.headers['x-hk-csrf'] !== '1') throw new HttpError(403, 'csrf'); };
  const open = { preHandler: csrf, config: { rateLimit: { max: cfg.loginRateMax, timeWindow: '1 minute' } } };
  const cookie = (hours) => ({ httpOnly: true, secure: cfg.secureCookies, sameSite: 'strict', path: '/clinic/api', maxAge: hours * 3600 });
  // Маршруты кабинета работают только в сеансе сотрудника: общему входу медцентра они не отвечают.
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const critical = (extra = {}) => { const o = staff(extra); o.preHandler.push(async (req) => needStepup(req)); return o; };

  async function checkAssertion(response, challenge, memberId = null) {
    const c = (await db.query('SELECT * FROM clinic_credentials WHERE credential_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR member_id = $2)', [keyId(response), memberId])).rows[0];
    if (!c) throw new HttpError(401, 'passkey_failed');
    let v;
    try {
      v = await verifyAuthenticationResponse({ response, expectedChallenge: challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: true,
        credential: { id: c.credential_id, publicKey: new Uint8Array(Buffer.from(c.public_key, 'base64url')), counter: Number(c.counter), transports: c.transports } });
    } catch { throw new HttpError(401, 'passkey_failed'); }
    if (!v.verified) throw new HttpError(401, 'passkey_failed');
    await db.query('UPDATE clinic_credentials SET counter = $2, last_used_at = now() WHERE id = $1', [c.id, v.authenticationInfo.newCounter]);
    return c.member_id;
  }
  const saveChallenge = async (purpose, challenge, sessionId = null) => (await db.query(
    `INSERT INTO webauthn_challenges(purpose, challenge, session_id, expires_at) VALUES($1,$2,$3, now() + interval '5 minutes') RETURNING id`, [purpose, challenge, sessionId])).rows[0].id;
  async function takeChallenge(id, purpose, sessionId = null) {
    const r = (await db.query('DELETE FROM webauthn_challenges WHERE id = $1 AND purpose = $2 AND session_id IS NOT DISTINCT FROM $3 AND expires_at > now() RETURNING challenge', [id, purpose, sessionId])).rows[0];
    if (!r) throw new HttpError(400, 'challenge_expired');
    return r.challenge;
  }
  async function ticket(memberId, extra = {}) {
    const token = newToken();
    await db.query('DELETE FROM clinic_tickets WHERE expires_at < now()');
    await db.query(`INSERT INTO clinic_tickets(token_hash, member_id, key_id, challenge, expires_at) VALUES($1,$2,$3,$4, now() + interval '15 minutes')`,
      [sha256(token), memberId, extra.keyId ?? null, extra.challenge ?? null]);
    return token;
  }
  async function readTicket(token, withKey) {
    const t = (await db.query('UPDATE clinic_tickets SET attempts = attempts + 1 WHERE token_hash = $1 AND expires_at > now() AND (key_id IS NOT NULL) = $2 RETURNING *', [sha256(token), withKey])).rows[0];
    if (!t || t.attempts > 10) { if (t) await dropTicket(token); throw new HttpError(401, 'ticket_expired'); }
    return t;
  }
  const dropTicket = (token) => db.query('DELETE FROM clinic_tickets WHERE token_hash = $1', [sha256(token)]);
  /** Устройство этого браузера; cookie устройства общая для всех, кто в нём работает. */
  const deviceToken = (req, reply) => { const t = req.cookies?.[DEVICE_COOKIE] || newToken(); reply.setCookie(DEVICE_COOKIE, t, cookie(400 * 24)); return t; };
  const addDevice = async (q, req, member, token, name, status) => (await q.query(
    `INSERT INTO clinic_devices(clinic_id, member_id, token_hash, name, status, ip, user_agent) VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (token_hash, member_id) WHERE status <> 'removed' DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status RETURNING id, name, status, ip`,
    [member.clinic_id, member.id, sha256(token), name.trim(), status, req.ip, String(req.headers['user-agent'] || '').slice(0, 200)])).rows[0];

  /** Создание Passkey: параметры для браузера и проверка его ответа. */
  async function regOptions(id, name, clinic) {
    const have = (await db.query('SELECT credential_id FROM clinic_credentials WHERE member_id = $1 AND revoked_at IS NULL', [id])).rows;
    return generateRegistrationOptions({
      rpName: cfg.rpName, rpID: cfg.rpId, userName: `${name}, ${clinic}`, userDisplayName: name, userID: new Uint8Array(Buffer.from(id.replace(/-/g, ''), 'hex')),
      attestationType: 'none', excludeCredentials: have.map((c) => ({ id: c.credential_id })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
  }
  async function newKey(response, challenge) {
    let c;
    try {
      const v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId, requireUserVerification: true });
      if (!v.verified) throw new Error('no');
      c = v.registrationInfo.credential;
    } catch { throw new HttpError(400, 'passkey_failed'); }
    return { save: (q, memberId) => q.query('INSERT INTO clinic_credentials(member_id, credential_id, public_key, counter, transports) VALUES($1,$2,$3,$4,$5)', [memberId, c.id, Buffer.from(c.publicKey).toString('base64url'), c.counter, c.transports || []]) };
  }
  /** Открыть сеанс на подключённом устройстве: запись в истории, cookie, а с нового адреса и уведомление. */
  async function signIn(req, reply, m, d) {
    const token = await tx(db, async (q) => {
      if (d.ip && d.ip !== req.ip) await notify(q, app, m.clinic_id, { kind: 'clinic_login', title: 'Вход с нового адреса', body: `${m.full_name}, ${d.name}`, open: 'devices' });
      await clinicAudit(q, { req, member: m, device: d, action: 'login' });
      return createClinicSession(q, cfg, req, m, d);
    });
    reply.setCookie(CLINIC_COOKIE, token, cookie(cfg.clinicSessionHours));
  }

  // ---- Подключение по одноразовому ключу: первый вход сотрудника или новое рабочее место ----
  app.post('/activate', { ...open, schema: { body: obj({ key: { type: 'string', maxLength: 60 } }, ['key']) } }, async (req) => {
    const k = await checkKey(app, req, req.body.key), first = k.status === 'invited', options = await regOptions(k.id, k.full_name, k.clinic_name);
    return { ticket: await ticket(k.id, { keyId: k.key_id, challenge: options.challenge }), first, clinic: k.clinic_name, name: k.full_name, role: k.role, post: k.post, position: k.position, phone: contact(cfg, k, 'phone'), email: contact(cfg, k, 'email'), code: (await waysOf(db, k.id)).code, options };
  });
  app.post('/activate/finish', { ...open, schema: { body: obj({ ticket: { type: 'string', maxLength: 100 }, response: { type: 'object' }, code: CODE, device: line(60, 2), terms: { type: 'boolean' }, ...contactFields }, ['ticket', 'device']) } }, async (req, reply) => {
    // Способ входа на выбор: Passkey (response) или код из приложения (code). Код бывает первым с новым секретом или из уже настроенного приложения.
    const b = req.body, t = await readTicket(b.ticket, true), cred = b.code ? null : await newKey(b.response, t.challenge);
    if (b.code && !t.code_secret) await useCode(app, req, (await db.query('SELECT * FROM clinic_members WHERE id = $1', [t.member_id])).rows[0], b.code, 'device.add');
    const dev = deviceToken(req, reply);
    const token = await tx(db, async (q) => {
      const m = await takeKey(q, t.key_id), first = m.status === 'invited';
      if (first && !b.terms) throw new HttpError(400, 'terms_required');
      if (cred) await cred.save(q, m.id); else if (t.code_secret) await saveCode(q, cfg, m.id, t.code_secret, b.code);
      if (first) {
        await q.query(`UPDATE clinic_members SET status = 'active', terms_at = now(), activated_at = now(), updated_at = now() WHERE id = $1`, [m.id]);
        await saveContacts(q, cfg, m.id, b);
        // Владелец подключился: медцентр ждёт, когда HealKap проверит его и сделает активным.
        if (m.role === 'owner') await q.query(`UPDATE clinics SET status = 'pending', updated_at = now() WHERE user_id = $1 AND status = 'created'`, [m.clinic_id]);
      }
      const d = await addDevice(q, req, m, dev, b.device, 'active');
      await clinicAudit(q, { req, member: m, device: d, action: first ? 'member.activate' : 'device.add', target: d.name, after: { way: cred ? 'passkey' : 'code' } });
      await notify(q, app, m.clinic_id, { kind: 'account_clinic_device', title: first ? 'Сотрудник подключился к кабинету' : 'Подключено новое устройство', body: `${m.full_name}, ${d.name}`, open: 'devices' });
      return createClinicSession(q, cfg, req, m, d);
    });
    await dropTicket(b.ticket);
    reply.setCookie(CLINIC_COOKIE, token, cookie(cfg.clinicSessionHours));
    return { ok: true };
  });

  // ---- Вход: Passkey. Незнакомое устройство называет себя и ждёт подтверждения владельца. ----
  app.post('/login/options', open, async () => {
    const options = await generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'required', allowCredentials: [] });
    return { options, challengeId: await saveChallenge('clinic-login', options.challenge) };
  });
  const canWork = async (memberId) => (await db.query(
    `SELECT m.* FROM clinic_members m JOIN clinics c ON c.user_id = m.clinic_id JOIN users u ON u.id = c.user_id
      WHERE m.id = $1 AND m.status = 'active' AND ${ENTRY} AND c.status = ANY($2) AND u.status = 'active' AND NOT u.demo`, [memberId, OPEN_STATUS])).rows[0];
  const known = async (req, memberId) => (await db.query(`SELECT * FROM clinic_devices WHERE token_hash = $1 AND member_id = $2 AND status <> 'removed'`, [sha256(req.cookies?.[DEVICE_COOKIE] || ''), memberId])).rows[0];
  app.post('/login', { ...open, schema: { body: obj({ challengeId: uuid, response: { type: 'object' } }, ['challengeId', 'response']) } }, async (req) => {
    const id = await checkAssertion(req.body.response, await takeChallenge(req.body.challengeId, 'clinic-login'));
    const m = await canWork(id);
    if (!m) {
      const x = (await db.query('SELECT * FROM clinic_members WHERE id = $1', [id])).rows[0];
      await clinicAudit(db, { req, member: x, action: 'login', result: 'denied' });
      throw new HttpError(403, 'access_closed');
    }
    return { ticket: await ticket(m.id), name: m.full_name, needDevice: !(await known(req, m.id)) };
  });
  // /login/code: прежний адрес для программ версии 1.7.0 и старше. Они ещё присылают код, сервер его не читает: личность уже подтвердил Passkey.
  for (const path of ['/login/finish', '/login/code']) app.post(path, { ...open, schema: { body: obj({ ticket: { type: 'string', maxLength: 100 }, device: line(60, 2) }, ['ticket']) } }, async (req, reply) => {
    const t = await readTicket(req.body.ticket, false), m = await canWork(t.member_id);
    if (!m) throw new HttpError(403, 'access_closed');
    let d = await known(req, m.id);
    if (!d && !req.body.device) throw new HttpError(400, 'device_required');
    await dropTicket(req.body.ticket);
    if (!d) {
      const dev = deviceToken(req, reply);
      d = await tx(db, async (q) => {
        const x = await addDevice(q, req, m, dev, req.body.device, 'pending');
        await clinicAudit(q, { req, member: m, device: x, action: 'device.request', target: x.name });
        await notify(q, app, m.clinic_id, { kind: 'account_clinic_device', title: 'Новое устройство ждёт подтверждения', body: `${m.full_name}, ${x.name}`, open: 'devices' });
        return x;
      });
    }
    if (d.status !== 'active') { reply.code(403); return { error: d.status === 'blocked' ? 'device_blocked' : 'device_pending' }; }
    await signIn(req, reply, m, d);
    return { ok: true };
  });

  // ---- Свой сеанс ----
  app.get('/state', staff(), async (req) => ({ ways: await waysOf(db, req.auth.member.id), locked: req.auth.session.locked, pin: req.auth.session.pin && req.auth.session.pinTries < PIN_TRIES, name: req.auth.member.full_name, device: req.auth.device.name }));
  // Программа до 1.0.21 сама о новых версиях не знает (в её User-Agent нет «SelfUpdate»): медцентру приходит одна подсказка.
  const oldProgram = async (req) => {
    const ua = String(req.headers['user-agent'] || '');
    if (!ua.includes('HealKapDesktop/') || ua.includes('SelfUpdate')) return;
    const told = async (q) => (await q.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'program_old' LIMIT 1", [req.auth.user.id])).rowCount > 0;
    if (await told(db)) return;
    await tx(db, async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(hashtext('program_old:' || $1))", [req.auth.user.id]);   // несколько компьютеров открылись разом
      if (!await told(q)) await notify(q, app, req.auth.user.id, { kind: 'program_old', title: 'Обновите программу на компьютере', body: 'Откройте healk.site/clinic в браузере, войдите, выберите «Настройки» и нажмите «Скачать для Windows». Новую версию ставьте поверх, дальше программа сама сообщит об обновлениях.', open: 'devices' });
    });
  };
  app.get('/me', staff(), async (req) => {
    const { member: m, device: d, session: s, user } = req.auth;
    await oldProgram(req);
    const c = (await db.query(`SELECT c.number, c.kind, to_char(c.license_until, 'YYYY-MM-DD') AS license, c.status, u.login, coalesce((SELECT plan_id FROM subscriptions s WHERE s.user_id = u.id AND s.effective_at <= now() ORDER BY s.effective_at DESC LIMIT 1), 'free') AS plan, (SELECT r.name FROM clinic_members x JOIN clinic_roles r ON r.id = x.role_id WHERE x.id = $2) AS role_name, (SELECT ${PHOTO_V('p.updated_at')} FROM clinic_photos p WHERE p.member_id = $2) AS photo_v, (SELECT json_build_object('name', f.full_name, 'until', to_char(a.until AT TIME ZONE c.timezone - interval '1 day', 'YYYY-MM-DD')) FROM clinic_members m ${acting('member_id', 'a')} JOIN clinic_members f ON f.id = a.for_id WHERE m.id = $2) AS acting, (SELECT coalesce(json_agg(d.name ORDER BY d.name), '[]') FROM clinic_departments d WHERE d.id = ANY($3)) AS departments FROM clinics c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1`, [user.id, m.id, m.dept_ids])).rows[0];
    return { member: { id: m.id, name: m.full_name, photo: photoUrl(m.id, c.photo_v), position: m.position, role: m.role, post: postNow(m), acting: c.acting, roleName: c.role_name, permissions: m.permissions, reach: m.reach, departments: m.reach === 'departments' ? c.departments : [], departmentIds: m.dept_ids, branchIds: m.branch_ids, wide: m.wide, doctorId: m.doctor_id, bounded: !!(doctorScope(req) || branchScope(req)), somePatients: (({ doctors, wide }) => !!doctors || !wide)(forRight(m, 'patients')) }, device: d, lockMinutes: s.lockMinutes, pin: s.pin, ways: await waysOf(db, m.id), clinic: { number: clinicNumber(c.number), kind: c.kind, licenseUntil: m.role === 'owner' || m.post === 'manager' ? c.license : null, status: c.status, plan: c.plan } };
  });
  app.post('/logout', staff(), async (req, reply) => {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.auth.session.id]);
    await clinicAudit(db, { req, action: 'logout' });
    reply.clearCookie(CLINIC_COOKIE, { path: '/clinic/api' });
    return { ok: true };
  });
  app.post('/lock', staff(), async (req) => {
    await db.query('UPDATE sessions SET locked_at = coalesce(locked_at, now()), stepup_until = NULL WHERE id = $1', [req.auth.session.id]);
    return { ok: true };
  });
  // Код пароль из 6 цифр: только открывает закрытый экран. Важные действия он не подтверждает.
  const pinHash = (id, pin) => hmac(cfg.hmacKey, `clinic_pin|${id}|${pin}`);
  const easy = (p) => /^(\d)\1{5}$/.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p);
  app.put('/pin', critical({ schema: { body: obj({ pin: PIN }, ['pin']) } }), async (req) => {
    if (easy(req.body.pin)) throw new HttpError(400, 'easy_pin');
    await db.query('UPDATE clinic_members SET pin_hash = $2, updated_at = now() WHERE id = $1', [req.auth.member.id, pinHash(req.auth.member.id, req.body.pin)]);
    return { ok: true };
  });
  app.post('/pin/off', critical(), async (req) => { await db.query('UPDATE clinic_members SET pin_hash = NULL, updated_at = now() WHERE id = $1', [req.auth.member.id]); return { ok: true }; });
  async function byPin(req) {
    const { member: m, session: s } = req.auth;
    // Попытка засчитывается до проверки: одновременные запросы не дадут перебрать больше пяти кодов.
    const t = (await db.query('UPDATE sessions SET pin_tries = pin_tries + 1 WHERE id = $1 AND pin_tries < $2 RETURNING pin_tries AS n', [s.id, PIN_TRIES])).rows[0];
    if (!t) throw new HttpError(423, 'pin_blocked');
    const h = (await db.query('SELECT pin_hash FROM clinic_members WHERE id = $1', [m.id])).rows[0]?.pin_hash;
    if (!h || h !== pinHash(m.id, req.body.pin)) {
      await clinicAudit(db, { req, action: 'unlock', result: 'failed' });
      throw t.n >= PIN_TRIES ? new HttpError(423, 'pin_blocked') : new HttpError(401, 'bad_pin');
    }
    await db.query('UPDATE sessions SET locked_at = NULL, pin_tries = 0, last_seen_at = now() WHERE id = $1', [s.id]);
    return { ok: true };
  }
  // Подтверждение личности: снимает блокировку и на несколько минут разрешает важные действия.
  app.post('/unlock/options', staff(), async (req) => {
    const creds = (await db.query('SELECT credential_id, transports FROM clinic_credentials WHERE member_id = $1 AND revoked_at IS NULL', [req.auth.member.id])).rows;
    const options = await generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'required', allowCredentials: creds.map((c) => ({ id: c.credential_id, transports: c.transports })) });
    return { options, challengeId: await saveChallenge('clinic-unlock', options.challenge, req.auth.session.id) };
  });
  app.post('/unlock', { ...staff(), config: open.config, schema: { body: obj({ challengeId: uuid, response: { type: 'object' }, pin: PIN, code: CODE }) } }, async (req) => {
    const b = req.body, { member: m, session: s } = req.auth;
    if (b.pin) return byPin(req);
    if (b.code) await useCode(app, req, m, b.code, 'unlock');
    else if (!b.response || !b.challengeId) throw new HttpError(400, 'passkey_failed');
    else try { await checkAssertion(b.response, await takeChallenge(b.challengeId, 'clinic-unlock', s.id), m.id); }
    catch (e) { await clinicAudit(db, { req, action: 'unlock', result: 'failed' }); throw e; }
    await db.query('UPDATE sessions SET locked_at = NULL, pin_tries = 0, last_seen_at = now(), stepup_until = now() + make_interval(mins => $2) WHERE id = $1', [s.id, cfg.stepUpMinutes]);
    return { ok: true };
  });

  clinicCode(app, { open, critical, uuid, obj, signIn, readTicket, clinicNumber, regOptions, newKey, saveChallenge, takeChallenge });

  // ---- Сотрудники. Кто кем управляет, решает src/clinic-posts.js. Ключ и сброс входа выдаёт владелец, самому владельцу HealKap (панель, раздел «Медцентры»). ----
  const mid = (req) => req.auth.member.clinic_id, lock = (q, req) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + mid(req)]);   // тот же замок, что при закрытии филиала и отделения
  const memberBody = { name: line(120, 2), position: line(80), post: { enum: POSTS }, role: { enum: ['admin', 'custom'] }, roleId: { anyOf: [uuid, { type: 'null' }] }, permissions: perms, branchIds: { type: 'array', maxItems: 50, uniqueItems: true, items: uuid }, everyBranch: { type: 'boolean' }, reach: { enum: ['clinic', 'departments'] }, departmentIds: { type: 'array', maxItems: 50, uniqueItems: true, items: uuid }, doctorId: { anyOf: [uuid, { type: 'null' }] }, startedOn: date, accessUntil: date, ...contactFields };
  /** Каждый видит только своих подчинённых, владелец видит всех и себя. can: что с человеком можно сделать. */
  app.get('/members', staff(), async (req) => {
    const me = req.auth.member, all = (await db.query(`${MEMBERS} WHERE m.clinic_id = $1 ORDER BY m.status = 'dismissed', m.role = 'owner' DESC, m.full_name`, [mid(req)])).rows;
    return all.filter((m) => over(me, m) || (me.role === 'owner' && m.role === 'owner')).map((m) => { const can = actions(me, m); return { ...memberOut(cfg, m, all), can, deputies: can.includes('acting') ? all.filter((x) => over(me, x) && !x.act_for && stands(x, m)).map((x) => x.id) : [] }; });
  });
  /** Должность, граница и права. По умолчанию права должности или набора; переданный список их заменяет. Больше своих прав никто не даёт.
   * Программы версии 1.0.7 и старше должность не присылают: у них роль «Администратор» или «Свои права». */
  async function rights(q, req, b, cur = {}) {
    const me = req.auth.member, owner = me.role === 'owner', post = b.post ?? (b.role && b.role !== cur.role ? (b.role === 'admin' ? 'admin' : 'other') : cur.post ?? (cur.role && (cur.role === 'admin' ? 'admin' : 'other')));
    if (!post) throw new HttpError(400, 'post_required');
    if (!owner && !under(me).includes(post)) throw new HttpError(403, 'not_subordinate');
    if (!postOk(post, me.kind)) throw new HttpError(400, 'post_closed');
    const roleId = post === 'other' ? (b.roleId === undefined ? cur.role_id : b.roleId) ?? null : null, reach = POST_REACH[post] ?? (isClinic(me.kind) ? b.reach : null) ?? (post === cur.post ? cur.reach : 'clinic');
    const place = await placeOf(q, req, b, cur, post, reach);
    let base = rightsOf(post, reach, place.wide, me.kind);
    if (roleId) {
      const r = (await q.query('SELECT permissions FROM clinic_roles WHERE id = $1 AND clinic_id = $2', [roleId, mid(req)])).rows[0];
      if (!r) throw new HttpError(404, 'role_not_found');
      base = r.permissions;
    }
    // Общее для всех филиалов (переписка и подобное) тому, кому открыты не все, даёт только владелец.
    const had = cur.permissions || [], may = (p) => owner || had.includes(p) || p !== BY_OWNER && (BY_POST.includes(p) || (me.permissions.includes(p) && (place.wide || !SHARED.includes(p))));
    if (b.permissions && !b.permissions.every(may)) throw new HttpError(403, 'rights_exceed');
    const changed = post !== cur.post || roleId !== (cur.role_id ?? null);
    // Звонки и сообщения меняет только владелец и только сам: с новой должностью или набором они не появляются и не пропадают.
    const chats = owner && b.permissions ? b.permissions.includes(BY_OWNER) : had.includes(BY_OWNER), list = b.permissions ?? (changed ? base.filter(may) : had);
    return { role: post === 'admin' ? 'admin' : 'custom', roleId, post, reach, ...place, permissions: fitPost([...withoutChats(list), ...(chats ? [BY_OWNER] : [])], post, reach, me.kind) };
  }
  /** Филиалы и отделения сотрудника. Пустой список филиалов означает все, такое бывает у «другой должности» и у прежних сотрудников:
   * остальным филиал назначают всегда, чтобы новый филиал не открылся им сам. Администратору владелец может открыть все филиалы вместе с будущими,
   * но только явно (everyBranch): пустой список без этого выбора отклоняется. У заведующего филиалы те, где его отделения. */
  async function placeOf(q, req, b, cur, post, reach) {
    const active = (await q.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL', [mid(req)])).rows.map((r) => r.id), me = req.auth.member;
    const departmentIds = reach === 'departments' ? b.departmentIds ?? cur.dept_ids ?? [] : [];
    const depts = (await q.query('SELECT head_id, branch_id FROM clinic_departments WHERE clinic_id = $1 AND archived_at IS NULL AND id = ANY($2)', [mid(req), departmentIds])).rows;
    if (depts.length !== departmentIds.length) throw new HttpError(404, 'department_not_found');
    if (reach === 'departments' && !depts.length) throw new HttpError(400, 'department_required');   // без отделения он не увидел бы ничего
    if (post === 'head' && depts.some((d) => d.head_id && d.head_id !== cur.id)) throw new HttpError(409, 'department_has_head');
    let branchIds = post === 'head' ? [...new Set(depts.map((d) => d.branch_id))] : b.branchIds ?? cur.branch_ids ?? (me.wide ? [] : me.branch_ids);
    if (b.branchIds && post !== 'head' && !branchIds.every((x) => active.includes(x))) throw new HttpError(404, 'branch_not_found');
    if (b.everyBranch) {
      if (post !== 'admin' || me.role !== 'owner') throw new HttpError(403, 'rights_exceed');
      branchIds = [];
    } else if (!branchIds.length && post !== 'other' && !(post === cur.post && !cur.branch_ids.length)) {
      if (active.length > 1) throw new HttpError(400, 'branch_required');
      branchIds = active;
    }
    return { branchIds, departmentIds, wide: !branchIds.length || active.every((x) => branchIds.includes(x)) };
  }
  async function setPlace(q, id, r) {
    const head = r.post === 'head';
    await q.query('UPDATE clinic_departments SET head_id = NULL, updated_at = now() WHERE head_id = $1 AND NOT ($2 AND id = ANY($3))', [id, head, r.departmentIds]);
    if (head) await q.query('UPDATE clinic_departments SET head_id = $1, updated_at = now() WHERE id = ANY($2) AND head_id IS DISTINCT FROM $1', [id, r.departmentIds]);
    await q.query('UPDATE clinic_members SET branch_ids = $2, reach = $3, department_ids = $4 WHERE id = $1', [id, r.branchIds, r.reach, head ? [] : r.departmentIds]);
  }
  /** Управляющий, главврач и заведующий могут сами принимать пациентов: связь с их аккаунтом врача. */
  async function setDoctor(q, req, id, r, cur = null) {
    const d = POST_REACH[r.post] ? (req.body.doctorId === undefined ? cur : req.body.doctorId) : r.post === 'other' ? cur : null;   // у временного входа врача связь остаётся
    if (d && !(await q.query('SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [mid(req), d])).rowCount) throw new HttpError(404, 'doctor_not_found');
    await q.query('UPDATE clinic_members SET doctor_id = $2 WHERE id = $1', [id, d]);
  }
  /** Управляющий и главврач в филиале один. Все изменения сотрудников идут под одним замком медцентра, поэтому проверки достаточно. */
  async function seat(q, m) {
    if (!single(m) || !['invited', 'active'].includes(m.status)) return;
    if ((await q.query(`SELECT 1 FROM clinic_members WHERE clinic_id = $1 AND post = $2 AND id <> $3 AND status IN ('invited','active') AND (branch_ids && $4 OR branch_ids = '{}' OR $4 = '{}'::uuid[]) LIMIT 1`, [m.clinic_id, m.post, m.id, m.branch_ids])).rowCount) throw new HttpError(409, m.post + '_exists');
  }
  /** Сотрудник после сохранения обязан остаться подчинённым: нельзя назначить равного, старшего или вывести человека за свою границу. */
  async function still(q, req, id) { const m = await staffOf(q, id); if (!over(req.auth.member, m)) throw new HttpError(403, 'not_subordinate'); await seat(q, m); }
  const save = (fn) => tx(db, fn).catch((e) => { throw e.code === '23505' && e.constraint === 'clinic_members_doctor' ? new HttpError(409, 'doctor_taken') : e; });
  const trace = (m) => ({ post: m.post, permissions: m.permissions, position: m.position, reach: m.reach, ...(m.post === 'admin' ? { everyBranch: !(m.branch_ids ?? m.branchIds).length } : {}) });
  app.post('/members', critical({ schema: { body: obj(memberBody, ['name']) } }), (req) => save(async (q) => {
    await lock(q, req);
    const b = req.body, me = req.auth.member;
    const r = await rights(q, req, b);
    if (me.role !== 'owner' && !hires(me).includes(r.post)) throw new HttpError(403, 'hire_by_manager');
    const id = (await q.query('INSERT INTO clinic_members(clinic_id, role, role_id, permissions, full_name, position, started_on, access_until, post) VALUES($1,$2,$3,$4,$5,$6,$7,$8::date + 1,$9) RETURNING id',
      [mid(req), r.role, r.roleId, r.permissions, b.name.trim(), (b.position || '').trim(), b.startedOn || null, b.accessUntil || null, r.post])).rows[0].id;
    await saveContacts(q, cfg, id, b); await setPlace(q, id, r); await setDoctor(q, req, id, r);
    await still(q, req, id);
    await clinicAudit(q, { req, action: 'member.create', target: b.name.trim(), after: { post: r.post, permissions: r.permissions, reach: r.reach, ...(r.post === 'admin' && !r.branchIds.length ? { everyBranch: true } : {}) } });
    // Ключ выдаёт только владелец, поэтому о новом человеке он должен узнать.
    if (me.role !== 'owner') await notify(q, app, mid(req), { kind: 'account_clinic_device', title: 'Сотрудник ждёт ключ', body: b.name.trim(), open: 'staff' });
    return { id };
  }));
  /** Сотрудник, которым можно управлять, под блокировкой. Чужого не показываем даже ошибкой. */
  const other = async (q, req) => {
    await lock(q, req);
    const m = (await q.query(`SELECT id FROM clinic_members WHERE id = $1 AND clinic_id = $2 AND status <> 'dismissed' FOR UPDATE`, [req.params.id, mid(req)])).rows[0] && await staffOf(q, req.params.id);
    if (m?.role === 'owner' && req.auth.member.role === 'owner') throw new HttpError(403, 'owner_by_healkap');   // владельца меняет только HealKap
    if (!m || !over(req.auth.member, m)) throw new HttpError(404, 'not_found');
    return m;
  };
  app.patch('/members/:id', critical({ schema: { ...byId, body: { ...obj(memberBody), minProperties: 1 } } }), (req) => save(async (q) => {
    const b = req.body, m = await other(q, req), r = await rights(q, req, b, m);
    if (m.permissions.includes('chats') && !r.permissions.includes('chats')) await rotateDue(q, mid(req), { member: m.id });   // ключ переписки остался на его компьютере
    await q.query(`UPDATE clinic_members SET role = $2, role_id = $3, permissions = $4, full_name = $5, position = $6, started_on = $7, access_until = CASE WHEN $8 THEN $9::date + 1 ELSE access_until END, post = $10, updated_at = now() WHERE id = $1`,
      [m.id, r.role, r.roleId, r.permissions, (b.name ?? m.full_name).trim(), (b.position ?? m.position).trim(), b.startedOn === undefined ? m.started_on : b.startedOn, b.accessUntil !== undefined, b.accessUntil ?? null, r.post]);
    await saveContacts(q, cfg, m.id, b); await setPlace(q, m.id, r); await setDoctor(q, req, m.id, r, m.doctor_id);
    await still(q, req, m.id); await keepActing(q, req, m.id);
    await clinicAudit(q, { req, action: 'member.edit', target: m.full_name, before: trace(m), after: { ...trace(r), position: b.position ?? m.position } });
    return { ok: true };
  }));
  app.post('/members/:id/:act', critical({ schema: { params: obj({ id: uuid, act: { enum: ['suspend', 'restore', 'dismiss'] } }) } }), (req) => save(async (q) => {
    const m = await other(q, req), { act } = req.params, me = req.auth.member;
    if ((act === 'restore') !== (m.status === 'suspended') && act !== 'dismiss') throw new HttpError(409, 'bad_state');
    if (!actions(me, m).includes(act)) throw new HttpError(403, act === 'dismiss' ? 'dismiss_by_chief' : 'suspended_above');
    const to = { suspend: 'suspended', restore: m.activated_at ? 'active' : 'invited', dismiss: 'dismissed' }[act];
    await q.query('UPDATE clinic_members SET status = $2, suspended_by = $3, updated_at = now() WHERE id = $1', [m.id, to, act !== 'suspend' ? null : me.role === 'owner' ? 'owner' : postNow(me)]);
    if (act === 'restore') await seat(q, { ...m, status: to });
    if (act === 'dismiss') await endActing(q, m.id);
    if (act === 'dismiss') await q.query('UPDATE clinic_departments SET head_id = NULL, updated_at = now() WHERE head_id = $1', [m.id]);
    if (act !== 'restore') await cutAccess(q, m.id, { devices: act === 'dismiss' });
    await clinicAudit(q, { req, action: 'member.' + act, target: m.full_name });
    return { ok: true };
  }));
  // ---- Замещение: на срок сотрудник получает должность, границу и права другого. Правила в src/clinic-posts.js (stands). ----
  /** Врачу, у которого входа в кабинет нет, создаётся временный. Прежний временный вход открывается снова, и новый ключ не нужен. */
  async function tempEntry(q, req, doctorId, m, until) {
    const d = (await q.query('SELECT hk_pub_name(u.display_name, u.role) AS name FROM clinic_staff s JOIN users u ON u.id = s.doctor_id WHERE s.clinic_id = $1 AND s.doctor_id = $2', [mid(req), doctorId])).rows[0];
    if (!d) throw new HttpError(404, 'doctor_not_found');
    const old = (await q.query(`SELECT m.id, m.status, m.access_until <= now() AND EXISTS (SELECT 1 FROM clinic_acting a WHERE a.member_id = m.id AND a.temp) AS temp FROM clinic_members m WHERE m.clinic_id = $1 AND m.doctor_id = $2 AND m.status <> 'dismissed'`, [mid(req), doctorId])).rows[0];
    if (old && !old.temp) throw new HttpError(409, 'doctor_taken');
    if (old && old.status === 'suspended') throw new HttpError(409, 'bad_state');
    const place = [m.branch_ids, m.reach, m.dept_ids, until];
    if (old) { await q.query('UPDATE clinic_members SET branch_ids = $2, reach = $3, department_ids = $4, access_until = $5, permissions = \'{}\', updated_at = now() WHERE id = $1', [old.id, ...place]); return old.id; }
    const id = (await q.query(`INSERT INTO clinic_members(clinic_id, role, permissions, full_name, position, post, doctor_id, branch_ids, reach, department_ids, access_until) VALUES($1,'custom','{}',$2,'Временный вход врача','other',$3,$4,$5,$6,$7) RETURNING id`, [mid(req), d.name, doctorId, ...place])).rows[0].id;
    if (req.auth.member.role !== 'owner') await notify(q, app, mid(req), { kind: 'account_clinic_device', title: 'Сотрудник ждёт ключ', body: d.name, open: 'staff' });
    return id;
  }
  app.post('/members/:id/acting', critical({ schema: { ...byId, body: obj({ memberId: uuid, doctorId: uuid, until: DAY }, ['until']) } }), (req) => save(async (q) => {
    const m = await other(q, req), me = req.auth.member, owner = me.role === 'owner', b = req.body;
    if (!b.memberId === !b.doctorId) throw new HttpError(400, 'acting_who');
    if (!actions(me, m).includes('acting')) throw new HttpError(403, 'not_subordinate');
    const tz = (await q.query('SELECT timezone FROM clinics WHERE user_id = $1', [mid(req)])).rows[0].timezone, today = localDay(new Date(), tz);
    if (!validDay(b.until) || b.until < today || b.until > addDays(today, 366)) throw new HttpError(400, 'bad_day');
    const until = momentOf(addDays(b.until, 1), 0, tz);
    for (const x of [m.id, b.memberId]) if (x) await keepActing(q, req, x);   // прежнее уже не в силе: новому не мешает
    if ((await q.query('SELECT 1 FROM clinic_acting WHERE ended_at IS NULL AND until > now() AND (for_id = $1 OR member_id = $2)', [m.id, b.memberId ?? null])).rowCount) throw new HttpError(409, 'acting_exists');
    const id = b.memberId || await tempEntry(q, req, b.doctorId, m, until), x = await staffOf(q, id);
    if (!x || x.clinic_id !== mid(req) || (b.memberId && !over(me, x))) throw new HttpError(404, 'not_found');
    if (!stands(x, m)) throw new HttpError(409, 'acting_place');
    // Переписку и зарплаты замещение не открывает. Общее для филиалов и то, чего нет у самого назначающего, тоже не передаётся.
    const permissions = permsOf(m).filter((p) => !['chats', 'pay'].includes(p) && (owner || BY_POST.includes(p) || (me.permissions.includes(p) && (m.wide || !SHARED.includes(p)))));
    await q.query('INSERT INTO clinic_acting(clinic_id, member_id, for_id, post, reach, branch_ids, department_ids, permissions, temp, until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [mid(req), id, m.id, m.post, m.reach, m.branch_ids, m.reach === 'departments' ? m.dept_ids : [], permissions, !b.memberId, until]);
    await clinicAudit(q, { req, action: 'member.acting', target: x.full_name, after: { post: m.post, instead: m.full_name, until: b.until } });
    return { id, status: x.status };
  }));
  app.post('/members/:id/acting/end', critical({ schema: byId }), (req) => save(async (q) => {
    const m = await other(q, req);
    const a = (await q.query('SELECT x.full_name FROM clinic_acting a JOIN clinic_members x ON x.id = a.member_id WHERE a.for_id = $1 AND a.ended_at IS NULL AND a.until > now()', [m.id])).rows[0];
    if (!a || !actions(req.auth.member, m).includes('acting')) throw new HttpError(409, 'bad_state');
    await endActing(q, m.id);
    await clinicAudit(q, { req, action: 'member.acting_end', target: a.full_name, after: { instead: m.full_name } });
    return { ok: true };
  }));
  // Ключ показывается один раз, живёт 30 минут, в базе только его хеш. Подключившемуся сотруднику это ключ нового устройства.
  app.post('/members/:id/key', critical({ schema: byId }), (req) => tx(db, async (q) => {
    const m = await other(q, req);
    if (!['invited', 'active'].includes(m.status)) throw new HttpError(409, 'bad_state');
    const k = await issueKey(q, cfg, m, req.auth.member.id);
    await clinicAudit(q, { req, action: 'member.key', target: m.full_name });
    return k;
  }));
  app.post('/members/:id/key/revoke', critical({ schema: byId }), (req) => tx(db, async (q) => {
    const m = await other(q, req);
    if (!(await revokeKeys(q, m.id)).rowCount) throw new HttpError(409, 'bad_state');
    await clinicAudit(q, { req, action: 'member.key_revoke', target: m.full_name });
    return { ok: true };
  }));
  // Сотрудник потерял Passkey или телефон с кодами: прежние ключи, сеансы и устройства отключаются, подключается он заново по новому ключу.
  app.post('/members/:id/reset', critical({ schema: { ...byId, body: obj({ reason: { type: 'string', maxLength: 500 } }, ['reason']) } }), (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const m = await other(q, req);
      if (m.status !== 'active') throw new HttpError(409, 'bad_state');
      await cutAccess(q, m.id);
      await q.query(`UPDATE clinic_members SET status = 'invited', pin_hash = NULL, updated_at = now() WHERE id = $1`, [m.id]);
      await clinicAudit(q, { req, action: 'member.reset', target: m.full_name, after: { reason } });
      return { ok: true };
    });
  });

  // ---- Наборы прав ----
  const roleBody = obj({ name: line(60, 2), permissions: perms }, ['name', 'permissions']);
  app.get('/roles', staff(), async (req) => (await db.query(`SELECT r.id, r.name, r.permissions, (SELECT count(*)::int FROM clinic_members m WHERE m.role_id = r.id AND m.status <> 'dismissed') AS members FROM clinic_roles r WHERE clinic_id = $1 ORDER BY name`, [mid(req)])).rows);
  app.post('/roles', critical({ schema: { body: roleBody } }), (req) => tx(db, async (q) => {
    const permissions = withoutChats(req.body.permissions);
    const id = (await q.query('INSERT INTO clinic_roles(clinic_id, name, permissions) VALUES($1,$2,$3) RETURNING id', [mid(req), req.body.name.trim(), permissions])).rows[0].id;
    await clinicAudit(q, { req, action: 'role.create', target: req.body.name, after: { permissions } });
    return { id };
  }));
  // Новый состав набора сразу действует для всех, кому он назначен.
  app.put('/roles/:id', critical({ schema: { ...byId, body: roleBody } }), (req) => tx(db, async (q) => {
    const permissions = withoutChats(req.body.permissions);
    const r = (await q.query('SELECT * FROM clinic_roles WHERE id = $1 AND clinic_id = $2 FOR UPDATE', [req.params.id, mid(req)])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    await q.query('UPDATE clinic_roles SET name = $2, permissions = $3 WHERE id = $1', [r.id, req.body.name.trim(), permissions]);
    await q.query(`UPDATE clinic_members SET permissions = CASE reach WHEN 'clinic' THEN $2::text[] ELSE ARRAY(SELECT p FROM unnest($2::text[]) p WHERE p <> ALL($3)) END || CASE WHEN $4 = ANY(permissions) THEN ARRAY[$4::text] ELSE '{}' END, updated_at = now() WHERE role_id = $1`, [r.id, permissions, WHOLE_ONLY, BY_OWNER]);
    await clinicAudit(q, { req, action: 'role.edit', target: req.body.name, before: { permissions: r.permissions }, after: { permissions } });
    return { ok: true };
  }));
  app.delete('/roles/:id', critical({ schema: byId }), (req) => tx(db, async (q) => {
    if ((await q.query(`SELECT 1 FROM clinic_members WHERE role_id = $1 AND status <> 'dismissed'`, [req.params.id])).rowCount) throw new HttpError(409, 'role_in_use');
    const r = (await q.query('DELETE FROM clinic_roles WHERE id = $1 AND clinic_id = $2 RETURNING name', [req.params.id, mid(req)])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    await clinicAudit(q, { req, action: 'role.delete', target: r.name });
    return { ok: true };
  }));

  // ---- Устройства: владелец видит все, сотрудник только свои ----
  app.get('/devices', staff(), async (req) => (await listDevices(db, mid(req), req.auth.member.role === 'owner' ? null : req.auth.member.id)).map((d) => ({ ...d, current: d.id === req.auth.device.id })));
  app.patch('/devices/:id', critical({ schema: { ...byId, body: obj({ name: line(60, 2) }, ['name']) } }), (req) => tx(db, async (q) => {
    const d = (await q.query(`SELECT name FROM clinic_devices WHERE id = $1 AND clinic_id = $2 AND status <> 'removed' FOR UPDATE`, [req.params.id, mid(req)])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    await q.query('UPDATE clinic_devices SET name = $2 WHERE id = $1', [req.params.id, req.body.name.trim()]);
    await clinicAudit(q, { req, action: 'device.rename', target: d.name, before: { name: d.name }, after: { name: req.body.name.trim() } });
    return { ok: true };
  }));
  app.post('/devices/:id/:act', critical({ schema: { params: obj({ id: uuid, act: { enum: ['approve', 'end', 'block', 'unblock', 'remove'] } }) } }), (req) => tx(db, async (q) => {
    if (req.params.id === req.auth.device.id) throw new HttpError(409, 'current_device');
    await setDevice(q, { req, clinicId: mid(req), id: req.params.id, act: req.params.act });
    return { ok: true };
  }));
  app.post('/devices/end-all', critical(), (req) => tx(db, async (q) => {
    const r = await q.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND kind = 'clinic' AND id <> $2 AND revoked_at IS NULL`, [mid(req), req.auth.session.id]);
    await clinicAudit(q, { req, action: 'device.end_all', after: { ended: r.rowCount } });
    return { ended: r.rowCount };
  }));

  // ---- История действий: только чтение. С границей видно действия о своих врачах и филиалах, своих подчинённых и собственные. ----
  // С выбранным филиалом скрыты действия других филиалов; общие, без филиала, остаются.
  app.get('/audit', staff({ schema: { querystring: obj({ before: { type: 'integer', minimum: 1 }, member: uuid, branch: uuid, calls: { type: 'boolean' } }) } }), async (req) => {
    const me = req.auth.member, team = me.wide ? [] : (await db.query(`${MEMBERS} WHERE m.clinic_id = $1`, [mid(req)])).rows.filter((m) => over(me, m)).map((m) => m.id);
    return (await db.query(
    `SELECT id, ts, member_name AS name, role, device_name AS device, ip, action, target, before, after - '{branches,lead,patient}'::text[] AS after, result, CASE WHEN action LIKE 'call.%' THEN (SELECT hk_care_name(u.display_name, u.role) FROM users u WHERE u.id = (a.after->>'patient')::uuid) END AS patient,
        (SELECT array_agg(b.name ORDER BY b.main DESC, b.number) FROM clinic_branches b WHERE b.clinic_id = $1 AND a.action LIKE 'absence.%' AND (b.id = a.branch_id OR a.after->'branches' ? b.id::text) AND ($6::uuid[] IS NULL OR b.id = ANY($6))) AS branches
      FROM clinic_audit a
      WHERE clinic_id = $1 AND (action NOT LIKE 'call.%' OR $9) AND (NOT $11 OR action LIKE 'call.%') AND (action NOT LIKE 'pay.%' OR $9 OR ($10 AND (after->'lead') IS NULL)) AND ($2::bigint IS NULL OR id < $2) AND ($3::uuid IS NULL OR member_id = $3) AND (member_id = $5 OR (($4::uuid[] IS NULL OR doctor_id = ANY($4)) AND ($6::uuid[] IS NULL OR branch_id = ANY($6) OR (branch_id IS NULL AND (member_id = ANY($7) OR after->'branches' ?| $6::text[])))))
        AND ($8::uuid IS NULL OR branch_id = $8 OR (branch_id IS NULL AND (NOT coalesce(after, '{}') ? 'branches' OR after->'branches' ? $8::text))) ORDER BY id DESC LIMIT 50`,
      [mid(req), req.query.before ?? null, req.query.member ?? null, doctorScope(req), me.id, branchScope(req), team, viewScope(req) && (req.query.branch ?? null), me.role === 'owner', me.permissions.includes('pay'), !!req.query.calls])).rows;
  });

  // ---- Безопасность организации ----
  const settings = async (id) => (await db.query(`SELECT c.kind, c.lock_minutes AS "lockMinutes", c.shared_login AS "sharedLogin", u.pw_hash IS NOT NULL AS "hasPassword" FROM clinics c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1`, [id])).rows[0];
  app.get('/settings', staff(), (req) => settings(mid(req)));
  app.put('/settings', critical({ schema: { body: obj({ lockMinutes: { type: 'integer', minimum: 1, maximum: 60 }, sharedLogin: { type: 'boolean' } }, ['lockMinutes', 'sharedLogin']) } }), async (req) => {
    const id = mid(req), before = await settings(id), b = req.body;
    if (b.sharedLogin && !isClinic(before.kind)) throw new HttpError(409, 'no_shared_login');
    await tx(db, async (q) => {
      await q.query('UPDATE clinics SET lock_minutes = $2, shared_login = $3, updated_at = now() WHERE user_id = $1', [id, b.lockMinutes, b.sharedLogin]);
      if (!b.sharedLogin) await q.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND kind = 'app' AND revoked_at IS NULL`, [id]);
      if (before.sharedLogin && !b.sharedLogin) await rotateDue(q, id, { app: true });   // на телефонах с общим входом остался ключ переписки
      await clinicAudit(q, { req, action: 'org.security', before: { lockMinutes: before.lockMinutes, sharedLogin: before.sharedLogin }, after: b });
    });
    return settings(id);
  });
}
export const clinicNumber = (n) => 'HK M ' + String(n).padStart(6, '0');
