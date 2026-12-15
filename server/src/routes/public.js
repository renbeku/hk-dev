// Публичные эндпоинты и эндпоинты приложения (сеанс приложения, не панели).
import { sha256, hmac, encrypt, safeEqual } from '../crypto.js';
import { audit, tx, HttpError, createSession } from '../lib.js';
import { APP_COOKIE } from '../guards.js';
import { entitlements } from './billing.js';

const uuid = { type: 'string', format: 'uuid' };
const PHONE = /^\+374\d{8}$/; // вход по телефону для Армении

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

  // ---- Вход в приложение по SMS (пациент/врач/клиника). К панели отношения не имеет. ----
  const phoneSchema = { type: 'string', pattern: '^\\+374\\d{8}$' };
  app.post('/app/auth/sms/request', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['phone'], properties: { phone: phoneSchema } } } }, async () => {
    if (!cfg.testSmsCode) throw new HttpError(501, 'sms_provider_not_configured');
    return { ok: true };
  });
  app.post('/app/auth/sms/verify', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['phone', 'code'], additionalProperties: false, properties: { phone: phoneSchema, code: { type: 'string', maxLength: 10 }, role: { enum: ['patient', 'doctor', 'clinic'] }, name: { type: 'string', maxLength: 80 }, email: { type: 'string', format: 'email', maxLength: 120 }, city: { type: 'string', maxLength: 80 }, specialty: { type: 'string', maxLength: 80 } } } },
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
      // Роль суперадмина/админа через регистрацию получить нельзя: схема допускает только три роли.
      const role = req.body.role || 'patient';
      const em = req.body.email ? req.body.email.trim().toLowerCase() : null;
      u = await tx(db, async (q) => {
        const r = (await q.query(`INSERT INTO users(role, display_name, phone_hash, phone_enc, email_hash, email_enc, city) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id, status`, [role, req.body.name || '', ph, encrypt(req.body.phone, cfg.encPublicKey, 'users.phone'), em ? hmac(cfg.hmacKey, 'email:' + em) : null, em ? encrypt(em, cfg.encPublicKey, 'users.email') : null, (req.body.city || '').trim()])).rows[0];
        if (role !== 'patient') await q.query('INSERT INTO profiles(user_id, kind, specialty) VALUES($1,$2,$3)', [r.id, role, (req.body.specialty || '').trim()]);
        return r;
      });
    }
    if (u.status !== 'active') throw new HttpError(403, 'account_blocked');
    const s = await createSession(db, cfg, req, u.id, 'app');
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true };
  });

  const auth = () => ({ preHandler: app.appAuth() });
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
  app.post('/app/complaints', { ...auth(), schema: { body: { type: 'object', required: ['targetType', 'targetId'], additionalProperties: false, properties: { targetType: { enum: ['review', 'profile', 'message', 'content'] }, targetId: { type: 'string', maxLength: 100 }, severity: { enum: ['normal', 'serious'] }, text: { type: 'string', maxLength: 3000 }, materials: { type: 'array', maxItems: 10, items: { type: 'object', additionalProperties: false, properties: { kind: { enum: ['text', 'screenshot'] }, content: { type: 'string', maxLength: 5000 } } } } } } } }, async (req) => {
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
