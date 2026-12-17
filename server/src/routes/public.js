// Публичные эндпоинты и эндпоинты приложения (сеанс приложения, не панели).
import { scrypt as scryptCb, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { hmac, encrypt, safeEqual } from '../crypto.js';
import { audit, tx, HttpError, createSession , maskPhone, maskEmail } from '../lib.js';
import { APP_COOKIE } from '../guards.js';
import { entitlements } from './billing.js';
import { makeCaptcha, captchaHash } from '../captcha.js';
import { RESERVED, nickAllowed } from './profiles.js';
import { AVATAR_URL } from './app-avatar.js';

const uuid = { type: 'string', format: 'uuid' };

// Пароли приложения: scrypt (N=2^15, r=8, p=1) с солью 16 байт. Формат: scrypt$N$r$p$соль$хеш (base64url).
const scrypt = promisify(scryptCb);
const SC = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const h = await scrypt(pw, salt, 32, SC);
  return `scrypt$${SC.N}$${SC.r}$${SC.p}$${salt.toString('base64url')}$${h.toString('base64url')}`;
}
async function verifyPassword(pw, stored) {
  const [alg, N, r, p, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(hash, 'base64url');
  const got = await scrypt(pw, Buffer.from(salt, 'base64url'), want.length, { N: +N, r: +r, p: +p, maxmem: SC.maxmem });
  return got.length === want.length && timingSafeEqual(got, want);
}
// Для несуществующего логина считаем такой же хеш: время ответа не выдаёт, есть ли логин.
const DUMMY_HASH = hashPassword('dummy-password-for-timing');
const LOGIN_MAX_FAILS = 10, LOGIN_LOCK_MIN = 15;

export default async function (app) {
  const { db, cfg } = app;
  const appCookie = () => ({ httpOnly: true, secure: cfg.secureCookies, sameSite: 'lax', path: '/api', maxAge: cfg.appSessionDays * 86400 });

  app.get('/health', async () => { await db.query('SELECT 1'); return { ok: true }; });

  app.get('/public/config', async () => {
    const s = Object.fromEntries((await db.query('SELECT key, value FROM platform_settings')).rows.map((r) => [r.key, r.value]));
    const ann = (await db.query('SELECT id, title, body, created_at FROM announcements WHERE active ORDER BY created_at DESC LIMIT 5')).rows;
    return { maintenance: s.maintenance, platform: s.platform ?? { enabled: true, message: '' }, disabledFeatures: s.disabled_features, authMethods: s.auth_methods ?? { phoneRegistration: true }, theme: s.theme, announcements: ann };
  });

  // Фоновое изображение платформы (то, что загружено в панели). Адрес содержит случайный id, поэтому кэш безопасен.
  app.get('/public/background/:id', { schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req, reply) => {
    const r = (await db.query('SELECT mime, data FROM background_images WHERE id = $1', [req.params.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', r.mime).header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'cross-origin').header('Cache-Control', 'public, max-age=31536000, immutable').send(r.data);
  });

  // Скрытые отзывы в публичный профиль не попадают.
  app.get('/public/profiles/:id/reviews', { schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) =>
    (await db.query(`SELECT id, rating, body, created_at FROM reviews WHERE profile_id = $1 AND status = 'published' ORDER BY created_at DESC LIMIT 100`, [req.params.id])).rows);

  // Бегущая строка капсул: аккаунты с возможностью capsule.priority идут первыми. Тариф на отметку проверки не влияет.
  app.get('/public/capsules', async () => {
    const off = (await db.query(`SELECT value FROM platform_settings WHERE key='disabled_features'`)).rows[0].value.includes('capsule.priority');
    return (await db.query(
      `WITH cur AS (SELECT DISTINCT ON (user_id) user_id, plan_id FROM subscriptions WHERE effective_at <= now() ORDER BY user_id, effective_at DESC)
       SELECT p.user_id AS id, u.display_name, p.kind, p.verified,
              (NOT $1 AND coalesce(o.value, pf.value) = 'true'::jsonb) AS priority
         FROM profiles p JOIN users u ON u.id = p.user_id AND u.status = 'active'
         LEFT JOIN cur ON cur.user_id = p.user_id
         LEFT JOIN plan_features pf ON pf.plan_id = coalesce(cur.plan_id, 'free') AND pf.feature_key = 'capsule.priority'
         LEFT JOIN account_feature_overrides o ON o.user_id = p.user_id AND o.feature_key = 'capsule.priority' AND (o.until IS NULL OR o.until > now())
        ORDER BY priority DESC, p.created_at DESC LIMIT 100`, [off])).rows;
  });

  // ---- Капча: нужна при любой регистрации. Картинка PNG, ответ проверяется один раз, живёт 10 минут. ----
  app.get('/app/auth/captcha', { config: { rateLimit: { max: Math.max(30, cfg.loginRateMax), timeWindow: '1 minute' } } }, async (req, reply) => {
    await db.query('DELETE FROM captchas WHERE expires_at < now()');
    const c = makeCaptcha();
    const id = (await db.query("INSERT INTO captchas(answer_hash, expires_at) VALUES('', now() + interval '10 minutes') RETURNING id")).rows[0].id;
    await db.query('UPDATE captchas SET answer_hash = $2 WHERE id = $1', [id, captchaHash(cfg.hmacKey, id, c.text)]);
    reply.header('Cache-Control', 'no-store');
    return { id, image: 'data:image/png;base64,' + c.png.toString('base64') };
  });
  const captchaFields = { captchaId: uuid, captchaAnswer: { type: 'string', minLength: 1, maxLength: 12 } };
  const checkCaptcha = async (b) => {
    if (!b.captchaId || !b.captchaAnswer) throw new HttpError(400, 'captcha_required');
    const c = (await db.query('DELETE FROM captchas WHERE id = $1 RETURNING answer_hash, expires_at', [b.captchaId])).rows[0];   // одна попытка
    if (!c || new Date(c.expires_at) < new Date() || !safeEqual(c.answer_hash, captchaHash(cfg.hmacKey, b.captchaId, b.captchaAnswer))) throw new HttpError(400, 'captcha_failed');
  };

  // ---- Вход в приложение по SMS (пока не подключён). Новый аккаунт здесь — только пациент и только с капчей;
  // врачи и медцентры регистрируются через анкету с проверкой модератором. ----
  const phoneSchema = { type: 'string', pattern: '^\\+374\\d{8}$' };
  app.post('/app/auth/sms/request', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['phone'], properties: { phone: phoneSchema } } } }, async () => {
    if (!cfg.testSmsCode) throw new HttpError(501, 'sms_provider_not_configured');
    return { ok: true };
  });
  app.post('/app/auth/sms/verify', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['phone', 'code'], additionalProperties: false, properties: { phone: phoneSchema, code: { type: 'string', maxLength: 10 }, role: { enum: ['patient'] }, name: { type: 'string', maxLength: 80 }, email: { type: 'string', format: 'email', maxLength: 120 }, city: { type: 'string', maxLength: 80 }, ...captchaFields } } },
  }, async (req, reply) => {
    if (!cfg.testSmsCode) throw new HttpError(501, 'sms_provider_not_configured');
    if (!safeEqual(req.body.code, cfg.testSmsCode)) {
      await audit(db, { req, action: 'app.login', reason: 'bad_code', result: 'failed' });
      throw new HttpError(401, 'bad_code');
    }
    const ph = hmac(cfg.hmacKey, req.body.phone);
    let u = (await db.query('SELECT id, status FROM users WHERE phone_hash = $1', [ph])).rows[0];
    if (!u) {
      const am = (await db.query("SELECT value FROM platform_settings WHERE key = 'auth_methods'")).rows[0]?.value;
      if (am && am.phoneRegistration === false) throw new HttpError(403, 'phone_registration_disabled');
      await checkCaptcha(req.body);
      const role = 'patient';
      const em = req.body.email ? req.body.email.trim().toLowerCase() : null;
      u = await tx(db, async (q) => {
        const r = (await q.query(`INSERT INTO users(role, display_name, phone_hash, phone_enc, email_hash, email_enc, city, phone_mask, email_mask) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, status`, [role, req.body.name || '', ph, encrypt(req.body.phone, cfg.encPublicKey, 'users.phone'), em ? hmac(cfg.hmacKey, 'email:' + em) : null, em ? encrypt(em, cfg.encPublicKey, 'users.email') : null, (req.body.city || '').trim(), maskPhone(req.body.phone), maskEmail(em)])).rows[0];
        return r;
      });
    }
    await statusGate(u);
    const s = await createSession(db, cfg, req, u.id, 'app');
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true };
  });

  // ---- Вход в приложение по логину и паролю (пока нет SMS). Аккаунт — пациент; врачей и клиники заводит панель. ----
  // Ник: латинские буквы, цифры и _, от 3 до 16 символов (без учёта регистра: хранится строчными).
  // Пароль: от 8 символов, только латинские буквы и цифры, хотя бы одна цифра и одна заглавная буква.
  // Старые аккаунты (с точкой в нике или коротким паролем) входят как раньше: правила действуют только при регистрации.
  const loginSchema = { type: 'string', pattern: '^[A-Za-z0-9_]{3,16}$' };
  const pwSchema = { type: 'string', minLength: 8, maxLength: 64, pattern: '^(?=.*[0-9])(?=.*[A-Z])[A-Za-z0-9]+$' };
  const nameSchema = { type: 'string', maxLength: 40, pattern: "^[A-Za-z]+(?:[ '\\-][A-Za-z]+)*$" };
  // Простые запросы с другого сайта не пройдут: нужен нестандартный заголовок (браузер требует предварительную проверку CORS).
  const csrf = async (req) => { if (req.headers['x-hk-csrf'] !== '1') throw new HttpError(403, 'csrf'); };
  const meOf = (u) => ({ id: u.id, login: u.login, name: u.display_name, city: u.city, birth: u.birth ? new Date(u.birth).toISOString().slice(0, 10) : null, sex: u.sex, role: u.role, photo: u.photo || null, phoneMask: u.phone_mask || (u.has_phone ? '•••' : null), emailMask: u.email_mask || (u.has_email ? '•••' : null) });
  const ME_COLS = `id, login, display_name, city, birth, sex, role, status, phone_mask, email_mask, phone_hash IS NOT NULL AS has_phone, email_hash IS NOT NULL AS has_email, ${AVATAR_URL('users')} AS photo`;
  // Вход только для активных. Заявка врача или медцентра на проверке / отклонена — понятная причина вместо «заблокирован».
  async function statusGate(u) {
    if (u.status === 'active') return;
    if (u.status === 'pending') throw new HttpError(403, 'pending_review');
    if (u.status === 'rejected') {
      const note = (await db.query('SELECT note FROM registration_requests WHERE user_id = $1', [u.id])).rows[0]?.note || '';
      throw new HttpError(403, 'registration_rejected', { note });
    }
    throw new HttpError(403, 'account_blocked');
  }

  // Регистрация: пациент — сразу входит; врач и медцентр — заявка на проверку (status 'pending'), войти можно после одобрения.
  const anyName = { type: 'string', minLength: 2, maxLength: 120, pattern: '^[^<>{}\\[\\]\\\\]+$' };
  const text = (n) => ({ type: 'string', maxLength: n });
  const plain = (n) => ({ type: 'string', maxLength: n, pattern: '^[^<>{}\\[\\]\\\\]*$' });   // без символов разметки
  // Логин — он же ник (адрес страницы врача или медцентра /p/ник), поэтому занят, если есть такой логин или такой ник страницы.
  const loginBusy = async (q, l) => !!(await q.query('SELECT 1 FROM users WHERE login = $1 UNION ALL SELECT 1 FROM profiles WHERE lower(nick) = $1 LIMIT 1', [l])).rows[0];
  // Проверка ника при вводе в форме регистрации: свободен или занят. Ответ тот же, что даёт и сама регистрация (login_taken).
  app.get('/app/auth/login-available', {
    config: { rateLimit: { max: Math.max(60, cfg.loginRateMax), timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', required: ['login'], properties: { login: loginSchema } } },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const l = req.query.login.toLowerCase();
    if (RESERVED.has(l)) return { available: false, reason: 'reserved' };
    return { available: !(await loginBusy(db, l)) };
  });

  app.post('/app/auth/register', {
    preHandler: csrf,
    config: { rateLimit: { max: Math.max(5, Math.floor(cfg.loginRateMax / 2)), timeWindow: '1 minute' } },   // 5 в минуту при обычных настройках
    schema: { body: { type: 'object', required: ['login', 'password', 'city', 'email'], additionalProperties: false, properties: {
      role: { enum: ['patient', 'doctor', 'clinic'] },
      login: loginSchema, password: pwSchema, last: nameSchema, first: nameSchema, mid: { anyOf: [nameSchema, { type: 'string', maxLength: 0 }] },
      birth: { type: 'string', format: 'date' }, sex: { enum: ['Женский', 'Мужской'] }, city: { type: 'string', minLength: 1, maxLength: 80 },
      email: { type: 'string', format: 'email', maxLength: 120 }, phone: { anyOf: [phoneSchema, { type: 'string', maxLength: 0 }] },
      specialty: plain(80), experience: { type: 'integer', minimum: 0, maximum: 70 }, license: plain(80), about: text(1000),
      clinicName: anyName, address: plain(200), contact: plain(80), ...captchaFields } } },
  }, async (req, reply) => {
    const b = { ...req.body, login: req.body.login.toLowerCase() }, role = b.role || 'patient', pro = role !== 'patient';
    // Тот же переключатель панели «Регистрация в приложении», что и для входа по телефону: выключен — новых аккаунтов нет.
    const am = (await db.query("SELECT value FROM platform_settings WHERE key = 'auth_methods'")).rows[0]?.value;
    if (am && am.phoneRegistration === false) throw new HttpError(403, 'registration_disabled');
    const need = (ok, code = 'bad_request') => { if (!ok) throw new HttpError(400, code); };
    if (role === 'patient') {
      need(b.last && b.first && b.birth && b.sex);
      const bd = new Date(b.birth + 'T00:00:00Z'), lim = new Date(); lim.setUTCFullYear(lim.getUTCFullYear() - 14);
      if (isNaN(bd) || bd > lim || bd.getUTCFullYear() < 1900) throw new HttpError(400, 'bad_birth');
    } else if (role === 'doctor') {
      need(b.last && b.first && b.specialty?.trim() && b.phone && b.birth, 'bad_request');
      // Врач регистрируется только с 18 лет.
      const bd = new Date(b.birth + 'T00:00:00Z'), lim = new Date(); lim.setUTCFullYear(lim.getUTCFullYear() - 18);
      if (isNaN(bd) || bd > lim || bd.getUTCFullYear() < 1900) throw new HttpError(400, 'bad_birth_doctor');
    }
    else need(b.clinicName?.trim() && b.address?.trim() && b.phone, 'bad_request');
    await checkCaptcha(b);
    const em = b.email.trim().toLowerCase(), eh = hmac(cfg.hmacKey, 'email:' + em);
    const ph = b.phone ? hmac(cfg.hmacKey, b.phone) : null;
    const pwHash = await hashPassword(b.password);
    const u = await tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['app-register']);
      if (RESERVED.has(b.login)) throw new HttpError(400, 'login_reserved');
      if (await loginBusy(q, b.login)) throw new HttpError(409, 'login_taken');
      if ((await q.query('SELECT 1 FROM users WHERE email_hash = $1', [eh])).rows[0]) throw new HttpError(409, 'email_taken');
      if (ph && (await q.query('SELECT 1 FROM users WHERE phone_hash = $1', [ph])).rows[0]) throw new HttpError(409, 'phone_taken');
      const name = role === 'clinic' ? b.clinicName.trim() : [b.last, b.first, b.mid].filter(Boolean).join(' ');
      const r = (await q.query(
        `INSERT INTO users(role, status, display_name, login, pw_hash, birth, sex, city, email_hash, email_enc, phone_hash, phone_enc, email_mask, phone_mask)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING ${ME_COLS}`,
        [role, pro ? 'pending' : 'active', name, b.login, pwHash, role !== 'clinic' ? b.birth : null, role === 'patient' ? b.sex : null, b.city.trim(),
          eh, encrypt(em, cfg.encPublicKey, 'users.email'), ph, ph ? encrypt(b.phone, cfg.encPublicKey, 'users.phone') : null, maskEmail(em), ph ? maskPhone(b.phone) : null])).rows[0];
      if (pro) {
        // «О себе» из анкеты сразу становится описанием в профиле; телефон и лицензия — только для модератора.
        await q.query('INSERT INTO profiles(user_id, kind, specialty, experience_years, address, nick, bio) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [r.id, role, role === 'doctor' ? b.specialty.trim() : '', role === 'doctor' && Number.isInteger(b.experience) ? b.experience : null, role === 'clinic' ? b.address.trim() : '', nickAllowed(b.login) ? b.login : null, (b.about || '').trim()]);
        const data = { name, city: b.city.trim(), phone: b.phone, email: em, ...(role === 'doctor' ? { birth: b.birth } : {}), license: (b.license || '').trim(), about: (b.about || '').trim(),
          ...(role === 'doctor' ? { specialty: b.specialty.trim(), experience: b.experience ?? null } : { address: b.address.trim(), contact: (b.contact || '').trim() }) };
        await q.query('INSERT INTO registration_requests(user_id, role, data) VALUES($1,$2,$3)', [r.id, role, JSON.stringify(data)]);
      }
      await audit(q, { req, actor: r.id, action: 'app.register', targetType: 'user', targetId: r.id, after: { login: b.login, method: 'login', role, pending: pro } });
      return r;
    });
    if (pro) return { ok: true, pending: true };   // сеанса нет: войти можно после одобрения
    const s = await createSession(db, cfg, req, u.id, 'app');
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true, me: meOf(u) };
  });

  app.post('/app/auth/login', {
    preHandler: csrf,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['login', 'password'], additionalProperties: false, properties: { login: { type: 'string', maxLength: 40 }, password: { type: 'string', maxLength: 128 } } } },
  }, async (req, reply) => {
    const login = req.body.login.trim().toLowerCase();
    const u = (await db.query(`SELECT ${ME_COLS}, pw_hash, login_locked_until FROM users WHERE login = $1`, [login])).rows[0];
    if (u && u.login_locked_until && new Date(u.login_locked_until) > new Date()) {
      await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, reason: 'locked', result: 'failed' });
      throw new HttpError(429, 'login_locked', { until: u.login_locked_until });
    }
    const ok = u && u.pw_hash ? await verifyPassword(req.body.password, u.pw_hash) : (await verifyPassword(req.body.password, await DUMMY_HASH), false);
    if (!ok) {
      if (u) {
        // После LOGIN_MAX_FAILS неудач подряд вход по этому логину закрыт на LOGIN_LOCK_MIN минут, счётчик сбрасывается.
        await db.query(`UPDATE users SET
          login_locked_until = CASE WHEN login_failures + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE login_locked_until END,
          login_failures = CASE WHEN login_failures + 1 >= $2 THEN 0 ELSE login_failures + 1 END WHERE id = $1`, [u.id, LOGIN_MAX_FAILS, LOGIN_LOCK_MIN]);
        await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, reason: 'bad_password', result: 'failed' });
      } else await audit(db, { req, action: 'app.login', reason: 'unknown_login', result: 'failed' });
      throw new HttpError(401, 'bad_credentials');
    }
    await statusGate(u);
    await db.query('UPDATE users SET login_failures = 0, login_locked_until = NULL WHERE id = $1', [u.id]);
    await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, after: { method: 'login' } });
    const s = await createSession(db, cfg, req, u.id, 'app');
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true, me: meOf(u) };
  });

  const auth = () => ({ preHandler: app.appAuth() });
  app.get('/app/me', auth(), async (req) => {
    const u = (await db.query(`SELECT ${ME_COLS} FROM users WHERE id = $1`, [req.auth.user.id])).rows[0];
    return meOf(u);
  });
  app.post('/app/auth/logout', auth(), async (req, reply) => {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [req.auth.session.id]);
    reply.clearCookie(APP_COOKIE, { path: '/api' });
    return { ok: true };
  });
  app.get('/app/me/entitlements', auth(), async (req) => entitlements(db, req.auth.user.id));

  app.post('/app/reviews', { ...auth(), schema: { body: { type: 'object', required: ['profileId', 'rating', 'body'], additionalProperties: false, properties: { profileId: uuid, rating: { type: 'integer', minimum: 1, maximum: 5 }, body: { type: 'string', minLength: 1, maxLength: 3000 } } } } }, async (req) => {
    // Один отзыв от человека на профиль (скрытый модератором тоже считается), себе отзыв оставить нельзя.
    const { profileId } = req.body, me = req.auth.user.id;
    if (profileId === me) throw new HttpError(400, 'own_profile');
    return tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`review:${me}:${profileId}`]);
      const p = (await q.query(`SELECT 1 FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = $1 AND u.status = 'active'`, [profileId])).rows[0];
      if (!p) throw new HttpError(404, 'not_found');
      if ((await q.query('SELECT 1 FROM reviews WHERE profile_id = $1 AND author_id = $2 LIMIT 1', [profileId, me])).rows[0]) throw new HttpError(409, 'already_reviewed');
      const r = await q.query('INSERT INTO reviews(profile_id, author_id, rating, body) VALUES($1,$2,$3,$4) RETURNING id', [profileId, me, req.body.rating, req.body.body]);
      return { id: r.rows[0].id };
    });
  });
  // Жалоба содержит только то, что пользователь сам передал.
  app.post('/app/complaints', { ...auth(), schema: { body: { type: 'object', required: ['targetType', 'targetId'], additionalProperties: false, properties: { targetType: { enum: ['review', 'profile', 'message', 'content', 'product'] }, targetId: { type: 'string', maxLength: 100 }, severity: { enum: ['normal', 'serious'] }, text: { type: 'string', maxLength: 3000 }, materials: { type: 'array', maxItems: 10, items: { type: 'object', additionalProperties: false, properties: { kind: { enum: ['text', 'screenshot'] }, content: { type: 'string', maxLength: 5000 } } } } } } } }, async (req) => {
    const r = await db.query('INSERT INTO complaints(reporter_id, target_type, target_id, severity, text, submitted_materials) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [req.auth.user.id, req.body.targetType, req.body.targetId, req.body.severity || 'normal', req.body.text || '', JSON.stringify(req.body.materials || [])]);
    return { id: r.rows[0].id };
  });
  app.post('/app/verification-request', auth(), async (req) => {
    const r = await db.query(`UPDATE profiles SET verify_status = 'requested' WHERE user_id = $1 AND verified = false AND verify_status <> 'requested' RETURNING user_id`, [req.auth.user.id]);
    return { ok: !!r.rows[0] };
  });
  app.post('/app/me/deletion-request', auth(), async (req) => {
    // Пока прежняя заявка не закрыта (отклонена или исполнена), новая не создаётся: возвращается действующая.
    return tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`deletion:${req.auth.user.id}`]);
      const open = (await q.query(`SELECT id, due_at FROM deletion_requests WHERE user_id = $1 AND status IN ('received','verifying','approved') ORDER BY received_at DESC LIMIT 1`, [req.auth.user.id])).rows[0];
      if (open) throw new HttpError(409, 'deletion_already_requested', open);
      const r = await q.query(`INSERT INTO deletion_requests(user_id, due_at) VALUES($1, now() + make_interval(days => $2)) RETURNING id, due_at`, [req.auth.user.id, cfg.deletionDueDays]);
      await audit(q, { req, action: 'deletion.received', targetType: 'deletion_request', targetId: r.rows[0].id });
      return r.rows[0];
    });
  });
  app.get('/app/broadcasts', auth(), async (req) =>
    (await db.query(
      `SELECT id, body, created_at FROM broadcasts WHERE audience = 'all'
          OR (audience = 'patients' AND $1 = 'patient') OR (audience = 'doctors' AND $1 = 'doctor') OR (audience = 'clinics' AND $1 = 'clinic')
        ORDER BY created_at DESC LIMIT 20`, [req.auth.user.role])).rows);
}
