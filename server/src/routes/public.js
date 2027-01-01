import { readBackground } from '../background-storage.js';
// Публичные эндпоинты и эндпоинты приложения (сеанс приложения, не панели).
import { demoOnly } from '../demo-content.js';
import { notDemo } from '../demo.js';
import { cityName } from '../../../clinic/words-dict.mjs';   // город всегда латиницей
import { CONSENT, validConsent } from '../clinic-consent.js';
import { passwordChanged, sessionsCut } from './e2ee.js';
import { scrypt as scryptCb, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { hmac, encrypt, safeEqual, sha256, newToken, sealServer } from '../crypto.js';
import QRCode from 'qrcode';
import { newSecret, checkTotp, otpauthUri, sealSecret, openSecret, newBackupCodes, backupHash, normBackup } from '../totp.js';
import { inboxAgain } from './notifications.js';
import { audit, tx, HttpError, createSession , maskPhone, maskEmail, PHONE_PATTERN, claimEmail } from '../lib.js';
import { APP_COOKIE } from '../guards.js';
import { entitlements } from './billing.js';
import { makeCaptcha, captchaHash } from '../captcha.js';
import { RESERVED, nickAllowed } from './profiles.js';
import { AVATAR_URL } from './app-avatar.js';
import { sendMail, mailEnabled } from '../mail.js';
import { openRequest, sealRequest } from '../request-email.js';
import { mailLater, deviceOf } from '../mail-notify.js';
import { langOf } from '../lang.js';
import { MAIL } from '../mail-texts.js';
import { SAVED_BODY, savedApply } from '../market-saved.js';
import { endOnLogout } from './chat-calls.js';
import { recordInvite } from '../healkoin.js';
import { checkSignup, codeRoutes, takeSignup } from './login-code.js';
import { passkeyRoutes } from './app-passkeys.js';
import { freshIfNoPw } from '../fresh.js';
import { ACCESS, readOnlyOn } from '../read-only.js';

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
// Капча при входе: LOGIN_CAPTCHA_AFTER неудач по логину С ЭТОГО АДРЕСА за 30 минут — дальше с этого адреса только с капчей.
// Чужой человек, набрав 5 неверных паролей, не заставляет владельца решать капчу на его телефоне.
// Перебор с многих адресов ловит общий счётчик аккаунта: LOGIN_CAPTCHA_GLOBAL неудач подряд — капча для всех.
// Владельца не блокируем никогда: капча — не блокировка.
// LOGIN_MAX_FAILS/LOGIN_LOCK_MIN — блокировка на шаге кода 2FA (туда попадает только тот, кто знает пароль).
const LOGIN_CAPTCHA_AFTER = 5, LOGIN_CAPTCHA_GLOBAL = 20, LOGIN_MAX_FAILS = 10, LOGIN_LOCK_MIN = 15;
const ipFails = new Map();   // "логин|ip" → { n, at }; живёт в памяти, после перезапуска счёт идёт заново (общий — в базе)
const ipKey = (login, ip) => login + '|' + ip;
const ipFailCount = (k) => { const e = ipFails.get(k); return e && Date.now() - e.at < 30 * 60000 ? e.n : 0; };
const ipFailAdd = (k) => {
  const n = ipFailCount(k) + 1; ipFails.set(k, { n, at: Date.now() });
  if (ipFails.size > 50000) { const old = Date.now() - 30 * 60000; for (const [x, e] of ipFails) if (e.at < old) ipFails.delete(x); }
  return n;
};

const OLD_APP = { ru: 'Обновите приложение: закройте его полностью и откройте снова.', en: 'Update the app: close it completely and open it again.', hy: 'Թարմացրեք հավելվածը՝ ամբողջությամբ փակեք այն և նորից բացեք։' };
export default async function (app) {
  const { db, cfg } = app;
  const appCookie = () => ({ httpOnly: true, secure: cfg.secureCookies, sameSite: 'lax', path: '/api', maxAge: cfg.appSessionDays * 86400 });

  app.get('/health', async () => { await db.query('SELECT 1'); return { ok: true }; });

  app.get('/public/config', async () => {
    const s = Object.fromEntries((await db.query('SELECT key, value FROM platform_settings')).rows.map((r) => [r.key, r.value]));
    const ann = (await db.query('SELECT id, title, body, created_at FROM announcements WHERE active ORDER BY created_at DESC LIMIT 5')).rows;
    return { ...(s.healkoin?.enabled ? { coins: true } : {}), passwordReset: mailEnabled(cfg), emailCode: mailEnabled(cfg), maintenance: { enabled: !!s.maintenance?.enabled, message: s.maintenance?.message || '' }, platform: s.platform ?? { enabled: true, message: '' }, disabledFeatures: s.disabled_features, authMethods: s.auth_methods ?? { phoneRegistration: true }, theme: s.theme, scrim: s.scrim?.pct ?? null, blur: Number(s.blur?.px) || 0, dim: s.dim?.pct ?? 58, glint: s.glint?.pct ?? 100, rowSpeed: s.row_speed?.pct ?? 100, announcements: ann };
  });

  // Фоновое изображение платформы (то, что загружено в панели). Адрес содержит случайный id, поэтому кэш безопасен.
  app.get('/public/background/:id', { schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req, reply) => {
    const r = await readBackground(db, app.objectStorage, req.params.id);
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', r.mime).header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'cross-origin').header('Cache-Control', 'public, max-age=31536000, immutable').send(r.data);
  });

  // Скрытые отзывы в публичный профиль не попадают.

  // Бегущая строка капсул: настоящие идут раньше демо, среди них первыми аккаунты с возможностью capsule.priority. Тариф на отметку проверки не влияет.
  app.get('/public/capsules', async () => {
    const off = ((await db.query(`SELECT value FROM platform_settings WHERE key='disabled_features'`)).rows[0]?.value || []).includes('capsule.priority');   // настройки может не быть
    return (await db.query(
      `WITH cur AS (SELECT DISTINCT ON (user_id) user_id, plan_id FROM subscriptions WHERE effective_at <= now() ORDER BY user_id, effective_at DESC)
       SELECT p.user_id AS id, hk_pub_name(u.display_name, u.role) AS display_name, p.kind, p.verified,
              (NOT $1 AND coalesce(o.value, pf.value) = 'true'::jsonb) AS priority
         FROM profiles p JOIN users u ON u.id = p.user_id AND u.status = 'active' AND u.is_open
         LEFT JOIN cur ON cur.user_id = p.user_id
         LEFT JOIN plan_features pf ON pf.plan_id = coalesce(cur.plan_id, 'free') AND pf.feature_key = 'capsule.priority'
         LEFT JOIN account_feature_overrides o ON o.user_id = p.user_id AND o.feature_key = 'capsule.priority' AND (o.until IS NULL OR o.until > now())
        WHERE NOT EXISTS (SELECT 1 FROM clinics hc WHERE hc.user_id = u.id AND hc.status <> 'active')
        ORDER BY u.demo, priority DESC, p.created_at DESC LIMIT 100`, [off])).rows;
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

  // ---- Тестовый вход по номеру (только для автотестов). SMS в HealKap нет: у пациентов и врачей нет телефона,
  // всё общение внутри платформы. Маршруты регистрируются, только если задан HK_TEST_SMS_CODE; install.sh
  // на боевом сервере эту переменную удаляет, поэтому там этих адресов просто нет (404). ----
  const phoneSchema = { type: 'string', pattern: PHONE_PATTERN };
  if (cfg.testSmsCode) {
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
        // Во время обслуживания новые аккаунты не создаются.
        const mt = (await db.query("SELECT value FROM platform_settings WHERE key = 'maintenance'")).rows[0]?.value;
        if (mt?.enabled) throw new HttpError(503, 'maintenance', { message: mt.message || '' });
        const am = (await db.query("SELECT value FROM platform_settings WHERE key = 'auth_methods'")).rows[0]?.value;
        if (am && am.phoneRegistration === false) throw new HttpError(403, 'phone_registration_disabled');
        await checkCaptcha(req.body);
        const role = 'patient';
        const em = req.body.email ? req.body.email.trim().toLowerCase() : null;
        u = await tx(db, async (q) => {
          const r = (await q.query(`INSERT INTO users(role, display_name, phone_hash, phone_enc, email_hash, email_enc, city, phone_mask, email_mask, email_owner_enc) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, status`, [role, req.body.name || '', ph, encrypt(req.body.phone, cfg.encPublicKey, 'users.phone'), em ? hmac(cfg.hmacKey, 'email:' + em) : null, em ? encrypt(em, cfg.encPublicKey, 'users.email') : null, cityName(req.body.city), maskPhone(req.body.phone), maskEmail(em), em ? sealServer(em, cfg.hmacKey, 'users.email') : null])).rows[0];
          return r;
        });
      }
      await statusGate(u);
      const t2 = await secondStep(u.id, 'sms'); if (t2) return t2;
      const s = await createSession(db, cfg, req, u.id, 'app');
      reply.setCookie(APP_COOKIE, s.token, appCookie());
      return { ok: true };
    });
  }

  // ---- Вход в приложение по логину и паролю (пока нет SMS). Аккаунт — пациент; врачей и клиники заводит панель. ----
  // Ник: латинские буквы, цифры и _, от 3 до 16 символов, первый — буква или цифра (как у ника страницы /ник); хранится строчными.
  // Пароль: от 8 символов, латинские буквы, цифры и знаки (!@#… — видимые символы ASCII, без пробела), хотя бы одна цифра и одна заглавная буква.
  // Старые аккаунты (с точкой в нике или коротким паролем) входят как раньше: правила действуют только при регистрации.
  const loginSchema = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_]{2,15}$' };
  const pwSchema = { type: 'string', minLength: 8, maxLength: 64, pattern: '^(?=.*[0-9])(?=.*[A-Z])[!-~]+$' };
  const nameSchema = { type: 'string', maxLength: 40, pattern: "^[A-Za-z]+(?:[ '\\-][A-Za-z]+)*$" };
  // Простые запросы с другого сайта не пройдут: нужен нестандартный заголовок (браузер требует предварительную проверку CORS).
  const csrf = async (req) => { if (req.headers['x-hk-csrf'] !== '1') throw new HttpError(403, 'csrf'); };
  const meOf = (u) => ({ id: u.id, login: u.login, name: u.display_name, city: u.city, birth: u.birth || null, sex: u.sex, role: u.role, photo: u.photo || null, ...(u.access ? { access: u.access } : {}), phoneMask: u.phone_mask || (u.has_phone ? '•••' : null), emailMask: u.email_mask || (u.has_email ? '•••' : null) });
  const ME_COLS = `id, login, display_name, city, to_char(birth, 'YYYY-MM-DD') AS birth, sex, role, status, phone_mask, email_mask, phone_hash IS NOT NULL AS has_phone, email_hash IS NOT NULL AS has_email, ${AVATAR_URL('users')} AS photo, ${ACCESS('users')} AS access`;
  // Вход только для активных. Заявка врача или медцентра на проверке / отклонена — понятная причина вместо «заблокирован».
  async function statusGate(u) {
    await notDemo(db, u.id);   // в демо аккаунт не входят, даже если у него откуда то есть почта, пароль или ключ
    if (u.status === 'active') return;
    if (u.role === 'doctor' && ['pending', 'rejected'].includes(u.status) && await readOnlyOn(db)) return;   // входит и читает
    if (u.status === 'pending') throw new HttpError(403, 'pending_review');
    if (u.status === 'rejected') {
      const note = (await db.query('SELECT note FROM registration_requests WHERE user_id = $1', [u.id])).rows[0]?.note || '';
      throw new HttpError(403, 'registration_rejected', { note });
    }
    throw new HttpError(403, 'account_blocked');
  }

  // Регистрация: пациент — сразу входит; врач и медцентр — заявка на проверку (status 'pending'), войти можно после одобрения.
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

  /** Врач регистрируется только с 18 лет. */
  const doctorAge = (birth) => {
    const bd = new Date(birth + 'T00:00:00Z'), lim = new Date(); lim.setUTCFullYear(lim.getUTCFullYear() - 18);
    if (isNaN(bd) || bd > lim || bd.getUTCFullYear() < 1900) throw new HttpError(400, 'bad_birth_doctor');
  };
  app.post('/app/auth/register', {
    preHandler: csrf,
    config: { rateLimit: { max: Math.max(5, Math.floor(cfg.loginRateMax / 2)), timeWindow: '1 minute' } },   // 5 в минуту при обычных настройках
    schema: { body: { type: 'object', required: ['login', 'city', 'email'], additionalProperties: false, properties: {
      role: { enum: ['patient', 'doctor', 'clinic'] },
      login: loginSchema, password: pwSchema, last: nameSchema, first: nameSchema, mid: { anyOf: [nameSchema, { type: 'string', maxLength: 0 }] },
      birth: { type: 'string', format: 'date' }, sex: { enum: ['Женский', 'Мужской'] }, city: { ...plain(80), minLength: 1 },   // как в форме смены данных: без символов разметки
      // Почта обязательна для всех ролей. Телефона у пациентов и врачей нет: всё общение внутри платформы.
      email: { type: 'string', format: 'email', maxLength: 120 }, phone: { anyOf: [phoneSchema, { type: 'string', maxLength: 0 }] },
      // Согласие на обработку персональных данных: какую редакцию и на каком языке показали при регистрации.
      consent: CONSENT,
      specialty: plain(80), experience: { type: 'integer', minimum: 0, maximum: 70 }, license: plain(80), about: text(1000), ref: { type: 'string', maxLength: 20 }, signup: { type: 'string', maxLength: 100 }, ...captchaFields } } },
  }, async (req, reply) => {
    const b = { ...req.body, login: req.body.login.toLowerCase() }, role = b.role || 'patient', pro = role === 'doctor';
    // Медцентр создаёт HealKap в панели, раздел «Медцентры»: владелец получает одноразовый ключ (routes/panel-clinics.js).
    if (role === 'clinic') throw new HttpError(403, 'clinic_by_healkap');
    // Тот же переключатель панели «Регистрация в приложении», что и для входа по телефону: выключен — новых аккаунтов нет.
    const am = (await db.query("SELECT value FROM platform_settings WHERE key = 'auth_methods'")).rows[0]?.value;
    if (am && am.phoneRegistration === false) throw new HttpError(403, 'registration_disabled');
    const need = (ok, code = 'bad_request') => { if (!ok) throw new HttpError(400, code); };
    // Приложение, открытое ещё до согласия (#292), его не присылает. Текст ошибки оно показывает только с ответом 503, поэтому не 400.
    if (!b.consent) throw new HttpError(503, 'app_old', { message: OLD_APP[langOf((req.headers['accept-language'] || 'ru').slice(0, 2).toLowerCase())] });
    need(validConsent(b.consent), 'consent_required');
    if (role === 'patient') {
      need(b.last && b.first && b.birth && b.sex);
      const bd = new Date(b.birth + 'T00:00:00Z'), lim = new Date(); lim.setUTCFullYear(lim.getUTCFullYear() - 16);   // до 16 лет согласие даёт законный представитель, такой регистрации нет
      if (isNaN(bd) || bd > lim || bd.getUTCFullYear() < 1900) throw new HttpError(400, 'bad_birth');
    } else {
      need(b.last && b.first && b.specialty?.trim() && b.birth, 'bad_request');
      doctorAge(b.birth);
    }
    const em = b.email.trim().toLowerCase(), eh = hmac(cfg.hmacKey, 'email:' + em);
    // Без пароля входят кодом из письма и ключом. Почта не подтверждена или письма выключены: такой человек потом не вошёл бы.
    if (!b.password && !b.signup) throw new HttpError(400, 'password_required');
    if (!b.password && !mailEnabled(cfg)) throw new HttpError(503, 'mail_off');
    if (b.signup) await checkSignup(db, b.signup, eh, role); else await checkCaptcha(b);   // почта подтверждена кодом: человек уже прошёл проверку
    const pwHash = b.password ? await hashPassword(b.password) : null;
    const reading = await readOnlyOn(db);   // режим чтения: пациента откроют шаги, врача проверка
    const u = await tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['app-register']);
      if (RESERVED.has(b.login)) throw new HttpError(400, 'login_reserved');
      if (await loginBusy(q, b.login)) throw new HttpError(409, 'login_taken');
      await claimEmail(q, eh, role);
      if (b.signup) await takeSignup(q, b.signup, eh, role);
      const name = [b.last, b.first, b.mid].filter(Boolean).join(' ');
      const r = (await q.query(
        `INSERT INTO users(role, status, display_name, login, pw_hash, birth, sex, city, email_hash, email_enc, email_mask, email_owner_enc, opened_at, email_verified_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CASE WHEN $13 THEN NULL ELSE now() END,CASE WHEN $14 THEN now() END) RETURNING ${ME_COLS}`,
        [role, pro ? 'pending' : 'active', name, b.login, pwHash, b.birth, role === 'patient' ? b.sex : null, cityName(b.city),
          eh, encrypt(em, cfg.encPublicKey, 'users.email'), maskEmail(em), sealServer(em, cfg.hmacKey, 'users.email'), pro || reading, !!b.signup])).rows[0];
      await q.query('INSERT INTO user_consents(user_id, version, lang) VALUES($1,$2,$3)', [r.id, b.consent.version, b.consent.lang]);
      await recordInvite(q, r.id, b.ref);   // пришёл по приглашению: HealKoin, если функция включена
      if (pro) {
        // «О себе» из анкеты сразу становится описанием в профиле; лицензия только для модератора.
        await q.query('INSERT INTO profiles(user_id, kind, specialty, experience_years, nick, bio) VALUES($1,$2,$3,$4,$5,$6)',
          [r.id, role, b.specialty.trim(), Number.isInteger(b.experience) ? b.experience : null, nickAllowed(b.login) ? b.login : null, (b.about || '').trim()]);
        const data = { name, city: cityName(b.city), email: em, birth: b.birth, license: (b.license || '').trim(), about: (b.about || '').trim(), specialty: b.specialty.trim(), experience: b.experience ?? null };
        await q.query('INSERT INTO registration_requests(user_id, role, data) VALUES($1,$2,$3)', [r.id, role, JSON.stringify(sealRequest(cfg, r.id, data))]);
      }
      await audit(q, { req, actor: r.id, action: 'app.register', targetType: 'user', targetId: r.id, after: { login: b.login, method: 'login', role, pending: pro, consent: b.consent.version, consentLang: b.consent.lang } });
      return r;
    });
    if (pro && !reading) return { ok: true, pending: true };   // сеанса нет: войти можно после одобрения
    const s = await createSession(db, cfg, req, u.id, 'app');
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true, ...(pro ? { pending: true } : {}), me: meOf(u) };
  });

  app.post('/app/auth/login', {
    preHandler: csrf,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['login', 'password'], additionalProperties: false, properties: { login: { type: 'string', maxLength: 40, pattern: '^[^\\u0000]*$' }, password: { type: 'string', maxLength: 128 }, ...captchaFields } } },
  }, async (req, reply) => {
    const login = req.body.login.trim().toLowerCase();
    const u = (await db.query(`SELECT ${ME_COLS}, pw_hash, login_failures FROM users WHERE login = $1`, [login])).rows[0];
    // Много неудач по логину: сначала капча, пароль без неё не проверяем. Блокировки нет — владелец входит сразу с капчей.
    const k = ipKey(login, req.ip);
    if (u && (ipFailCount(k) >= LOGIN_CAPTCHA_AFTER || u.login_failures >= LOGIN_CAPTCHA_GLOBAL)) {
      try { await checkCaptcha(req.body); } catch (e) {
        await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, reason: e.code || 'captcha', result: 'failed' });
        throw e;
      }
    }
    const ok = u && u.pw_hash ? await verifyPassword(req.body.password, u.pw_hash) : (await verifyPassword(req.body.password, await DUMMY_HASH), false);
    if (!ok) {
      if (u) {
        const f = (await db.query('UPDATE users SET login_failures = LEAST(login_failures + 1, 1000) WHERE id = $1 RETURNING login_failures', [u.id])).rows[0].login_failures;
        const fi = ipFailAdd(k);
        await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, reason: 'bad_password', result: 'failed' });
        throw new HttpError(401, 'bad_credentials', fi >= LOGIN_CAPTCHA_AFTER || f >= LOGIN_CAPTCHA_GLOBAL ? { captcha: true } : undefined);
      }
      await audit(db, { req, action: 'app.login', reason: 'unknown_login', result: 'failed' });
      throw new HttpError(401, 'bad_credentials');
    }
    await statusGate(u);
    // Владелец медцентра мог выключить общий вход: сотрудники входят под своими учётными записями.
    if (u.role === 'clinic' && (await db.query('SELECT 1 FROM clinics WHERE user_id = $1 AND NOT shared_login', [u.id])).rowCount) throw new HttpError(403, 'clinic_staff_login');
    // Включена двухфакторная защита — сеанса пока нет: нужен код из приложения аутентификатора (счётчик неудач не сбрасываем).
    const t2 = await secondStep(u.id, 'login'); if (t2) return t2;
    await db.query('UPDATE users SET login_failures = 0, step_failures = 0, login_locked_until = NULL WHERE id = $1', [u.id]); ipFails.delete(k);
    await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, after: { method: 'login' } });
    const s = await createSession(db, cfg, req, u.id, 'app');
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true, me: meOf(u) };
  });

  const codes = codeRoutes(app, { csrf, captchaFields, checkCaptcha, statusGate, secondStep, appCookie, meOf, ME_COLS });
  passkeyRoutes(app, { csrf, statusGate, useCode, countFail, verifyPassword, appCookie, meOf, ME_COLS, codes });

  // ---- Двухфакторная защита (приложение-аутентификатор) ----
  // Второй шаг входа: одноразовый билет на 5 минут и 5 попыток. Неверный код считается неудачей входа (та же блокировка, что и для пароля).
  async function secondStep(userId, method) {
    const on = (await db.query('SELECT totp_secret IS NOT NULL AS on FROM users WHERE id = $1', [userId])).rows[0]?.on;
    if (!on) return null;
    const token = newToken();
    await db.query(`DELETE FROM mfa_tickets WHERE user_id = $1 OR expires_at < now()`, [userId]);
    await db.query(`INSERT INTO mfa_tickets(token_hash, user_id, method, expires_at) VALUES($1,$2,$3, now() + interval '5 minutes')`, [sha256(token), userId, method]);
    return { ok: true, twofa: true, ticket: token };
  }
  /** Проверка кода: 6 цифр из приложения или резервный код. Возвращает 'totp' | 'backup' | null. Использованный код второй раз не пройдёт. */
  async function useCode(q, userId, code) {
    const u = (await q.query('SELECT totp_secret, totp_last_step, totp_backup FROM users WHERE id = $1 FOR UPDATE', [userId])).rows[0];
    if (!u?.totp_secret) return null;
    const c = String(code || '').replace(/\s+/g, '');
    if (/^\d{6}$/.test(c)) {
      const st = checkTotp(openSecret(u.totp_secret, cfg.hmacKey), c, u.totp_last_step == null ? null : Number(u.totp_last_step));
      if (st == null) return null;
      await q.query('UPDATE users SET totp_last_step = $2 WHERE id = $1', [userId, st]);
      return 'totp';
    }
    if (normBackup(c).length !== 8) return null;
    const h = backupHash(cfg.hmacKey, c);
    if (!u.totp_backup.includes(h)) return null;
    await q.query('UPDATE users SET totp_backup = array_remove(totp_backup, $2) WHERE id = $1', [userId, h]);
    return 'backup';
  }
  /** Неудача на шаге кода 2FA или при подтверждении личности. После LOGIN_MAX_FAILS подряд оба шага закрыты на LOGIN_LOCK_MIN минут; вход паролем и ключом открыт. Счёт отдельный от неверных паролей на входе: их может вводить кто угодно, зная только логин. */
  function countFail(userId) {
    return db.query(`UPDATE users SET
      login_locked_until = CASE WHEN step_failures + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE login_locked_until END,
      step_failures = CASE WHEN step_failures + 1 >= $2 THEN 0 ELSE step_failures + 1 END WHERE id = $1`, [userId, LOGIN_MAX_FAILS, LOGIN_LOCK_MIN]);
  }
  const codeSchema = { type: 'string', minLength: 6, maxLength: 20 };
  app.post('/app/auth/login/2fa', {
    preHandler: csrf, config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['ticket', 'code'], additionalProperties: false, properties: { ticket: { type: 'string', maxLength: 100 }, code: codeSchema } } },
  }, async (req, reply) => {
    const th = sha256(req.body.ticket);
    const t = (await db.query(`UPDATE mfa_tickets SET attempts = attempts + 1 WHERE token_hash = $1 AND expires_at > now() RETURNING user_id, method, attempts`, [th])).rows[0];
    if (!t || t.attempts > 5) { if (t) await db.query('DELETE FROM mfa_tickets WHERE token_hash = $1', [th]); throw new HttpError(401, 'ticket_expired'); }
    const u = (await db.query(`SELECT ${ME_COLS}, login_locked_until FROM users WHERE id = $1`, [t.user_id])).rows[0];
    if (u.login_locked_until && new Date(u.login_locked_until) > new Date()) throw new HttpError(429, 'login_locked', { until: u.login_locked_until });
    await statusGate(u);
    const how = await tx(db, (q) => useCode(q, u.id, req.body.code));
    if (!how) {
      await countFail(u.id);
      await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, reason: 'bad_2fa_code', result: 'failed' });
      throw new HttpError(401, 'bad_code', { left: Math.max(0, 5 - t.attempts) });
    }
    await db.query('DELETE FROM mfa_tickets WHERE token_hash = $1', [th]);
    await db.query('UPDATE users SET login_failures = 0, step_failures = 0, login_locked_until = NULL WHERE id = $1', [u.id]);
    await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, after: { method: t.method, second: how } });
    const s = await createSession(db, cfg, req, u.id, 'app');
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    const left = how === 'backup' ? (await db.query('SELECT cardinality(totp_backup) n FROM users WHERE id = $1', [u.id])).rows[0].n : undefined;
    return { ok: true, me: meOf(u), backupLeft: left };
  });

  const auth = () => ({ preHandler: app.appAuth() });
  // Опасное действие подтверждает пароль. У кого пароля нет, тот должен был недавно войти или подтвердить себя ключом либо кодом из письма.
  const checkPw = async (req, pw) => {
    const h = (await db.query('SELECT pw_hash FROM users WHERE id = $1', [req.auth.user.id])).rows[0]?.pw_hash;
    if (!h) return freshIfNoPw(app, req);
    if (!(pw && await verifyPassword(pw, h))) throw new HttpError(401, 'bad_password');
  };
  app.get('/app/me/2fa', auth(), async (req) => {
    const u = (await db.query('SELECT totp_secret IS NOT NULL AS on, totp_enabled_at, cardinality(totp_backup) AS left, pw_hash IS NOT NULL AS has_pw FROM users WHERE id = $1', [req.auth.user.id])).rows[0];
    return { enabled: u.on, since: u.totp_enabled_at, backupLeft: u.on ? u.left : 0, needPassword: u.has_pw };
  });
  // Шаг 1: новый секрет и QR код для приложения аутентификатора. Защита включится только после верного кода.
  app.post('/app/me/2fa/setup', { ...auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: { type: 'object', additionalProperties: false, properties: { password: { type: 'string', maxLength: 128 } } } } }, async (req) => {
    const me = req.auth.user.id;
    await checkPw(req, req.body?.password);
    const u = (await db.query('SELECT login, totp_secret FROM users WHERE id = $1', [me])).rows[0];
    if (u.totp_secret) throw new HttpError(409, 'already_enabled');
    const secret = newSecret(), uri = otpauthUri(secret, u.login || 'account');
    await db.query('UPDATE users SET totp_pending = $2, totp_pending_at = now() WHERE id = $1', [me, sealSecret(secret, cfg.hmacKey)]);
    const qr = await QRCode.toString(uri, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#000000', light: '#ffffff' } });
    return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: 'data:image/svg+xml;base64,' + Buffer.from(qr).toString('base64') };
  });
  // Шаг 2: код из приложения подтверждает, что секрет сохранён. Выдаём резервные коды — показываются один раз.
  app.post('/app/me/2fa/enable', { ...auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['code'], additionalProperties: false, properties: { code: codeSchema } } } }, async (req) => {
    const me = req.auth.user.id;
    return tx(db, async (q) => {
      const u = (await q.query(`SELECT totp_secret, totp_pending, totp_pending_at > now() - interval '30 minutes' AS fresh FROM users WHERE id = $1 FOR UPDATE`, [me])).rows[0];
      if (u.totp_secret) throw new HttpError(409, 'already_enabled');
      if (!u.totp_pending || !u.fresh) throw new HttpError(400, 'setup_expired');
      const st = checkTotp(openSecret(u.totp_pending, cfg.hmacKey), String(req.body.code).replace(/\s+/g, ''));
      if (st == null) throw new HttpError(400, 'bad_code');
      const codes = newBackupCodes();
      await q.query(`UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_pending_at = NULL, totp_enabled_at = now(), totp_last_step = $2, totp_backup = $3 WHERE id = $1`,
        [me, st, codes.map((c) => backupHash(cfg.hmacKey, c))]);
      await audit(q, { req, action: 'app.2fa_enable', targetType: 'user', targetId: me });
      return { ok: true, backupCodes: codes };
    });
  });
  // Новые резервные коды (старые перестают действовать) — по коду из приложения.
  app.post('/app/me/2fa/backup', { ...auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['code'], additionalProperties: false, properties: { code: codeSchema } } } }, async (req) => {
    const me = req.auth.user.id;
    return tx(db, async (q) => {
      if ((await useCode(q, me, req.body.code)) !== 'totp') throw new HttpError(400, 'bad_code');
      const codes = newBackupCodes();
      await q.query('UPDATE users SET totp_backup = $2 WHERE id = $1', [me, codes.map((c) => backupHash(cfg.hmacKey, c))]);
      await audit(q, { req, action: 'app.2fa_backup_regen', targetType: 'user', targetId: me });
      return { ok: true, backupCodes: codes };
    });
  });
  // Выключить: пароль и код (из приложения или резервный).
  app.post('/app/me/2fa/disable', { ...auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['code'], additionalProperties: false, properties: { code: codeSchema, password: { type: 'string', maxLength: 128 } } } } }, async (req) => {
    const me = req.auth.user.id;
    await checkPw(req, req.body.password);
    return tx(db, async (q) => {
      if (!(await useCode(q, me, req.body.code))) throw new HttpError(400, 'bad_code');
      await q.query(`UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_backup = '{}' WHERE id = $1`, [me]);
      await audit(q, { req, action: 'app.2fa_disable', targetType: 'user', targetId: me });
      return { ok: true };
    });
  });

  // Смена пароля: нужен текущий. Новый — по тем же правилам, что при регистрации. Остальные сеансы завершаются, текущий остаётся.
  app.post('/app/me/password', { ...auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['old', 'password'], additionalProperties: false, properties: { old: { type: 'string', maxLength: 128 }, password: pwSchema, code: { type: 'string', maxLength: 20 } } } } }, async (req) => {
    const me = req.auth.user.id;
    const h = (await db.query('SELECT pw_hash FROM users WHERE id = $1', [me])).rows[0]?.pw_hash;
    if (!h) throw new HttpError(409, 'no_password');
    if (!(await verifyPassword(req.body.old, h))) {
      await audit(db, { req, action: 'app.password_change', targetType: 'user', targetId: me, reason: 'bad_password', result: 'failed' });
      throw new HttpError(401, 'bad_password');
    }
    if (req.body.old === req.body.password) throw new HttpError(400, 'same_password');
    const pwHash = await hashPassword(req.body.password);
    return tx(db, async (q) => {
      // Включена двухфакторная защита — без кода (из приложения или резервного) пароль не меняется:
      // иначе тот, кто узнал пароль и украл сеанс, сменил бы пароль и закрыл все остальные сеансы владельца.
      if ((await q.query('SELECT totp_secret IS NOT NULL AS on FROM users WHERE id = $1', [me])).rows[0]?.on) {
        if (!req.body.code) throw new HttpError(400, 'code_required', { twofa: true });
        if (!(await useCode(q, me, req.body.code))) throw new HttpError(400, 'bad_code');
      }
      await q.query('UPDATE users SET pw_hash = $2, login_failures = 0, step_failures = 0, login_locked_until = NULL WHERE id = $1', [me, pwHash]);
      await passwordChanged(q, me);
      const r = await q.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND kind = 'app' AND id <> $2 AND revoked_at IS NULL RETURNING id`, [me, req.auth.session.id]);
      const keyDue = await sessionsCut(q, me, r.rows.map((x) => x.id));   // на вышедших устройствах остался ключ переписки
      await audit(q, { req, action: 'app.password_change', targetType: 'user', targetId: me, after: { revokedSessions: r.rowCount } });
      mailLater(q, app, me, pwMail(req, 'pwChanged'));
      return { ok: true, revokedSessions: r.rowCount, keyDue };
    });
  });

  // Письмо о смене пароля: где и когда это произошло, и что делать, если это были не вы.
  const pwMail = (req, kind) => (lang) => MAIL[lang][kind]({ device: deviceOf(String(req.headers['user-agent'] || '')), ip: req.ip });

  // ---- Восстановление пароля по почте ----
  // Почта на сервере хранится зашифрованной ключом владельца, прочитать её сервер не может. Поэтому человек сам вводит
  // свою почту: сервер сверяет отпечаток и отправляет одноразовую ссылку на введённый адрес. Ответ всегда одинаковый —
  // по нему не узнать, есть ли такая почта. Не больше 3 писем на аккаунт в час. Ссылка живёт 30 минут.
  // Если включена двухфакторная защита — по ссылке нужен ещё и код (иначе доступа к почте хватило бы для захвата).
  const resetLink = (t) => `${cfg.origin}/#reset=${t}`;
  app.post('/app/auth/reset/request', {
    preHandler: csrf, config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['email'], additionalProperties: false, properties: { email: { type: 'string', format: 'email', maxLength: 120 } } } },
  }, async (req) => {
    if (!mailEnabled(cfg)) throw new HttpError(503, 'mail_off');
    const em = req.body.email.trim().toLowerCase();
    // На одной почте могут быть пациент, врач и медцентр: каждому своё письмо, в нём указан логин.
    const us = (await db.query(`SELECT id, login, status, lang, pw_hash IS NOT NULL AS has_pw,
        (SELECT count(*) FROM password_resets r WHERE r.user_id = users.id AND r.created_at > now() - interval '1 hour')::int AS recent
      FROM users WHERE email_hash = $1`, [hmac(cfg.hmacKey, 'email:' + em)])).rows;
    for (const u of us) if (u.status === 'active' && u.has_pw && u.recent < 3) {
      const token = newToken(32);
      await db.query(`INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES($1, $2, now() + interval '30 minutes')`, [u.id, sha256(token)]);
      // Адрес совпал с сохранённым — запоминаем его копию для писем (у старых аккаунтов её не было).
      await db.query('UPDATE users SET email_owner_enc = $2 WHERE id = $1 AND email_owner_enc IS NULL', [u.id, sealServer(em, cfg.hmacKey, 'users.email')]);
      // Письмо уходит в фоне: время ответа не выдаёт, нашёлся ли аккаунт.
      const m = MAIL[langOf(u.lang)].resetLink(u.login, resetLink(token));
      sendMail(cfg, { to: em, subject: 'HealKap: ' + m.subject, text: m.text })
        .then(() => audit(db, { req, action: 'app.password_reset_request', targetType: 'user', targetId: u.id }))
        .catch((e) => { req.log.error({ err: e.message }, 'reset mail failed'); return audit(db, { req, action: 'app.password_reset_request', targetType: 'user', targetId: u.id, reason: 'mail_failed', result: 'failed' }); })
        .catch(() => {});
    }
    return { ok: true };
  });
  app.post('/app/auth/reset/complete', {
    preHandler: csrf, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['token', 'password'], additionalProperties: false, properties: {
      token: { type: 'string', minLength: 20, maxLength: 100 }, password: pwSchema, code: { type: 'string', maxLength: 20 } } } },
  }, async (req) => {
    const pwHash = await hashPassword(req.body.password);
    const res = await tx(db, async (q) => {
      const r = (await q.query(`SELECT r.id, r.user_id, u.status, u.totp_secret IS NOT NULL AS tfa FROM password_resets r JOIN users u ON u.id = r.user_id
        WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now() FOR UPDATE OF r`, [sha256(req.body.token)])).rows[0];
      if (!r || r.status !== 'active') throw new HttpError(400, 'reset_expired');
      if (r.tfa) {
        if (!req.body.code) return { codeRequired: true };
        // Неверный код гасит ссылку: подбирать код по украденной ссылке нельзя, нужна новая (не больше 3 в час).
        if (!(await useCode(q, r.user_id, req.body.code))) { await q.query('UPDATE password_resets SET used_at = now() WHERE id = $1', [r.id]); return { badCode: true }; }
      }
      // Ссылка одна на все: использованная гасит и остальные непросроченные.
      await q.query('UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [r.user_id]);
      await q.query('UPDATE users SET pw_hash = $2, login_failures = 0, step_failures = 0, login_locked_until = NULL WHERE id = $1', [r.user_id, pwHash]);
      await passwordChanged(q, r.user_id);
      const rv = await q.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND kind = 'app' AND revoked_at IS NULL RETURNING id`, [r.user_id]);
      await sessionsCut(q, r.user_id, rv.rows.map((x) => x.id));   // своё устройство снимет отметку, когда человек войдёт на нём
      await audit(q, { req, action: 'app.password_reset', targetType: 'user', targetId: r.user_id, after: { revokedSessions: rv.rowCount } });
      mailLater(q, app, r.user_id, pwMail(req, 'pwReset'));
      return { ok: true };
    });
    if (res.codeRequired) throw new HttpError(400, 'code_required', { twofa: true });
    if (res.badCode) throw new HttpError(400, 'bad_code');
    return res;
  });

  // Сеансы приложения этого пользователя («Связанные устройства»): действующие, текущий первым, остальные — свежие сверху. IP не отдаём.
  app.get('/app/me/sessions', auth(), async (req) => {
    const { rows } = await db.query(`SELECT id, created_at, last_seen_at, user_agent FROM sessions
      WHERE user_id = $1 AND kind = 'app' AND revoked_at IS NULL AND expires_at > now() ORDER BY id = $2 DESC, last_seen_at DESC LIMIT 50`, [req.auth.user.id, req.auth.session.id]);
    return rows.map((r) => ({ id: r.id, current: r.id === req.auth.session.id, createdAt: r.created_at, lastSeenAt: r.last_seen_at, userAgent: r.user_agent || '' }));
  });
  // Завершить один свой сеанс (не текущий: для него есть «Выйти») или все, кроме текущего.
  app.post('/app/me/sessions/:id/revoke', { ...auth(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req) => {
    const me = req.auth.user.id;
    if (req.params.id === req.auth.session.id) throw new HttpError(400, 'current_session');
    return tx(db, async (q) => {
      const r = await q.query(`UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND kind = 'app' AND revoked_at IS NULL`, [req.params.id, me]);
      if (!r.rowCount) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'app.session_revoke', targetType: 'session', targetId: req.params.id });
      return { ok: true, keyDue: await sessionsCut(q, me, [req.params.id]) };   // keyDue: на том устройстве остался ключ переписки
    });
  });
  app.post('/app/me/sessions/revoke-others', { ...auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const me = req.auth.user.id;
    return tx(db, async (q) => {
      const r = await q.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND kind = 'app' AND id <> $2 AND revoked_at IS NULL RETURNING id`, [me, req.auth.session.id]);
      await audit(q, { req, action: 'app.session_revoke_others', targetType: 'user', targetId: me, after: { revoked: r.rowCount } });
      return { ok: true, revoked: r.rowCount, keyDue: await sessionsCut(q, me, r.rows.map((x) => x.id)) };
    });
  });

  app.get('/app/me', auth(), async (req) => {
    const u = (await db.query(`SELECT ${ME_COLS} FROM users WHERE id = $1`, [req.auth.user.id])).rows[0];
    // Общий вход медцентра в кабинете закрывается через столько же минут, что и у сотрудников.
    if (u.role !== 'clinic') return meOf(u);
    return { ...meOf(u), lockMinutes: (await db.query('SELECT lock_minutes FROM clinics WHERE user_id = $1', [u.id])).rows[0]?.lock_minutes ?? 5 };
  });
  // Анкета врача: пока её проверяют, она видна ему, а отклонённую он исправляет и отправляет снова.
  app.get('/app/me/registration', auth(), async (req) => {
    const r = (await db.query('SELECT status, note, data, created_at FROM registration_requests WHERE user_id = $1', [req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    const { email, ...form } = openRequest(cfg, req.auth.user.id, r.data) || {};
    return { status: r.status, note: r.status === 'rejected' ? r.note || '' : '', form, sentAt: r.created_at };
  });
  app.post('/app/me/registration', { ...auth(), config: { rateLimit: { max: 5, timeWindow: '10 minutes' } }, schema: { body: { type: 'object', required: ['last', 'first', 'birth', 'city', 'specialty'], additionalProperties: false, properties: {
    last: nameSchema, first: nameSchema, mid: { anyOf: [nameSchema, { type: 'string', maxLength: 0 }] }, birth: { type: 'string', format: 'date' }, city: { ...plain(80), minLength: 1 },
    specialty: { ...plain(80), minLength: 1 }, experience: { type: 'integer', minimum: 0, maximum: 70 }, license: plain(80), about: text(1000) } } } }, async (req) => {
    const b = req.body, me = req.auth.user.id, city = cityName(b.city), name = [b.last, b.first, b.mid].filter(Boolean).join(' ');
    if (!b.specialty.trim()) throw new HttpError(400, 'bad_request');
    doctorAge(b.birth);
    return tx(db, async (q) => {
      // Замок на анкете: одобрить или отклонить её в это же время нельзя.
      const r = (await q.query(`SELECT r.data FROM registration_requests r JOIN users u ON u.id = r.user_id WHERE r.user_id = $1 AND r.status = 'rejected' AND u.status = 'rejected' FOR UPDATE`, [me])).rows[0];
      if (!r) throw new HttpError(409, 'not_rejected');
      const { email } = r.data;   // почта в анкете уже зашифрована, её отсюда не меняют
      const data = { name, city, email, birth: b.birth, license: (b.license || '').trim(), about: (b.about || '').trim(), specialty: b.specialty.trim(), experience: b.experience ?? null };
      await q.query(`UPDATE users SET status = 'pending', display_name = $2, birth = $3, city = $4 WHERE id = $1`, [me, name, b.birth, city]);
      await q.query('UPDATE profiles SET specialty = $2, experience_years = $3, bio = $4, updated_at = now() WHERE user_id = $1', [me, data.specialty, data.experience, data.about]);
      await q.query(`UPDATE registration_requests SET status = 'pending', note = NULL, decided_by = NULL, decided_at = NULL, created_at = now(), data = $2 WHERE user_id = $1`, [me, JSON.stringify(data)]);
      await audit(q, { req, action: 'registration.resubmit', targetType: 'user', targetId: me });
      return { ok: true, pending: true };
    });
  });
  // Язык, выбранный в приложении: на нём приходят push, уведомления и письма (lang.js).
  app.post('/app/me/lang', { ...auth(), schema: { body: { type: 'object', required: ['lang'], additionalProperties: false, properties: { lang: { type: 'string', pattern: '^[a-z]{2}$' } } } } }, async (req) => {
    await db.query('UPDATE users SET lang = $2 WHERE id = $1 AND lang IS DISTINCT FROM $2', [req.auth.user.id, req.body.lang]);
    return { ok: true };
  });
  // Выход закрывает только сеанс, с которым пришёл запрос. Куку не стираем: опоздавший ответ стёр бы куку нового входа на этом устройстве,
  // а закрытый сеанс и так больше не действует. Одним запросом с выходом приходят отвязка уведомлений (push), завершение звонка (call) и несохранённые изменения
  // корзины (saved): ждать их отдельно нельзя, приложение могут сразу закрыть. Ошибка в них выходу не мешает.
  app.post('/app/auth/logout', { ...auth(), attachValidation: true, schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: {
    push: { type: 'string', maxLength: 1000 }, call: { type: 'string', format: 'uuid' }, saved: { type: 'array', maxItems: 2, items: SAVED_BODY } } } } }, async (req) => {
    const uid = req.auth.user.id, b = (!req.validationError && req.body) || {};
    await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [req.auth.session.id]);
    let saved = !req.validationError;
    try {
      if (b.push) await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [b.push, uid]);
      if (b.call) await tx(db, (q) => endOnLogout(q, uid, req.auth.session.id, b.call));
      if (b.saved) await tx(db, async (q) => { for (const x of b.saved) await savedApply(q, uid, x); });
    } catch (e) { saved = false; req.log.error({ err: e.message }, 'logout extras failed'); }
    return { ok: true, saved };
  });
  app.get('/app/me/entitlements', auth(), async (req) => entitlements(db, req.auth.user.id));

  // Жалоба содержит только то, что пользователь сам передал.
  app.post('/app/complaints', { ...auth(), schema: { body: { type: 'object', required: ['targetType', 'targetId'], additionalProperties: false, properties: { targetType: { enum: ['review', 'profile', 'message', 'content', 'product', 'user'] }, targetId: { type: 'string', maxLength: 100 }, severity: { enum: ['normal', 'serious'] }, text: { type: 'string', maxLength: 3000 }, materials: { type: 'array', maxItems: 10, items: { type: 'object', additionalProperties: false, properties: { kind: { enum: ['text', 'screenshot'] }, content: { type: 'string', maxLength: 5000 } } } } } } } }, async (req) => {
    demoOnly(req.body.targetId);   // на демо посты и товары не жалуются
    const r = await db.query('INSERT INTO complaints(reporter_id, target_type, target_id, severity, text, submitted_materials) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [req.auth.user.id, req.body.targetType, req.body.targetId, req.body.severity || 'normal', req.body.text || '', JSON.stringify(req.body.materials || [])]);
    return { id: r.rows[0].id };
  });
  app.post('/app/verification-request', auth(), async (req) => {
    return tx(db, async (q) => {
      const r = await q.query(`UPDATE profiles SET verify_status = 'requested' WHERE user_id = $1 AND verified = false AND verify_status <> 'requested' RETURNING user_id`, [req.auth.user.id]);
      if (r.rows[0]) await inboxAgain(q, req.auth.user.id);
      return { ok: !!r.rows[0] };
    });
  });
  app.post('/app/me/deletion-request', auth(), async (req) => {
    await freshIfNoPw(app, req);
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
