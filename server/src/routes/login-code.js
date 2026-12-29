// Вход и регистрация по коду из письма. Человек вводит почту (или логин, он же ник), получает 6 цифр и вводит их на том же устройстве.
// Ответ на запрос кода всегда одинаковый: есть ли такой аккаунт, узнаёт только тот, кто прочитал письмо.
// Верный код: аккаунт есть, значит вход (при включённой 2FA ещё и её код); аккаунта с этой ролью нет, значит билет для регистрации.
import { randomInt } from 'node:crypto';
import { hmac, newToken, safeEqual, sealServer, sha256 } from '../crypto.js';
import { audit, createSession, HttpError, tx } from '../lib.js';
import { APP_COOKIE } from '../guards.js';
import { langOf, userLang } from '../lang.js';
import { MAIL } from '../mail-texts.js';
import { mailEnabled, sendMail } from '../mail.js';
import { emailOf } from '../mail-notify.js';
import { emailVerified } from '../read-only.js';

const CODE_MIN = 10, TRIES = 5, WAIT_SEC = 60;
// На одну почту или логин не больше 5 кодов в час, на один аккаунт (вход и по почте, и по логину) не больше 8.
const PER_TARGET = 5, PER_USER = 8;
// Капча: с третьего запроса с одного адреса за полчаса и для всех, если писем с кодами вдруг стало много (рассылка чужими руками).
const IP_FREE = 2, RUSH = 40;
// Медцентр сюда не входит: его сотрудники подключаются в кабинете по ключу.
const ROLES = ['patient', 'doctor'];
const LOGIN = /^[a-z0-9_.]{3,40}$/;
const EMAIL = /^[^\s\u0000-\u001f@<>()"',;:\\[\]]+@[^\s@<>()"',;:\\[\]]+\.[^\s@<>()"',;:\\[\]]+$/;

const SIGNUP = 'signup_hash = $1 AND email_hash = $2 AND role = $3 AND expires_at > now()';
/** Билет регистрации настоящий? Не гасит его. Проверять до ответов «логин занят» и «почта занята»: билет заменяет капчу. */
export async function checkSignup(q, token, emailHash, role) {
  if (!(await q.query(`SELECT 1 FROM email_codes WHERE ${SIGNUP}`, [sha256(token), emailHash, role])).rowCount) throw new HttpError(400, 'signup_expired');
}
/** Билет «почта подтверждена» для регистрации: одноразовый, только для этой почты и роли. Вызывать внутри транзакции регистрации. */
export async function takeSignup(q, token, emailHash, role) {
  const r = await q.query(`UPDATE email_codes SET signup_hash = NULL WHERE ${SIGNUP}`, [sha256(token), emailHash, role]);
  if (!r.rowCount) throw new HttpError(400, 'signup_expired');
}

export function codeRoutes(app, { csrf, captchaFields, checkCaptcha, statusGate, secondStep, appCookie, meOf, ME_COLS }) {
  const { db, cfg } = app;
  const hash = (kind, v) => hmac(cfg.hmacKey, kind + ':' + v);
  const codeHash = (token, code) => hash('email-code', sha256(token) + ':' + code);
  const newCode = () => String(randomInt(1e6)).padStart(6, '0');
  /** Письмо уходит в фоне: время ответа не выдаёт, нашёлся ли аккаунт. */
  const send = (req, to, code, text) => {
    const m = MAIL[to.lang][text](code, CODE_MIN), note = (extra) => audit(db, { req, action: 'app.code_request', targetType: 'user', targetId: to.user, ...extra });
    sendMail(cfg, { to: to.addr, subject: 'HealKap: ' + m.subject, text: MAIL[to.lang].letter(m.text, `https://${cfg.domain}/`) }).then(() => note({}))
      .catch((e) => { req.log.error({ err: e.message }, 'code mail failed'); return note({ reason: 'mail_failed', result: 'failed' }); }).catch(() => {});
  };

  app.post('/app/auth/code/request', {
    preHandler: csrf, config: { rateLimit: { max: cfg.loginRateMax, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['id', 'role'], additionalProperties: false, properties: {
      id: { type: 'string', minLength: 3, maxLength: 120 }, role: { enum: ROLES }, lang: { type: 'string', maxLength: 8 }, ...captchaFields } } },
  }, async (req) => {
    if (!mailEnabled(cfg)) throw new HttpError(503, 'mail_off');
    const id = req.body.id.trim().toLowerCase().replace(/^@/, ''), role = req.body.role, mail = id.includes('@');
    if (mail ? !EMAIL.test(id) : !LOGIN.test(id)) throw new HttpError(400, mail ? 'bad_email' : 'bad_login');
    const eh = mail ? hash('email', id) : null, target = mail ? hash('code-email', role + ':' + id) : hash('code-login', id), ip = hash('code-ip', req.ip);
    // Присланную капчу проверяем сразу, а нужна ли она, решаем под замком: одновременные запросы её не обойдут.
    const human = !!req.body.captchaId; if (human) await checkCaptcha(req.body);
    const token = newToken(), code = newCode(), ch = codeHash(token, code);
    const to = await tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['email-code']);
      const n = (await q.query(`SELECT count(*) FILTER (WHERE ip_hash = $1)::int AS ip, count(*) FILTER (WHERE created_at > now() - interval '10 minutes')::int AS rush FROM email_codes WHERE created_at > now() - interval '30 minutes'`, [ip])).rows[0];
      if (!human && (n.ip >= IP_FREE || n.rush >= RUSH)) throw new HttpError(400, 'captcha_required');
      const old = (await q.query(`SELECT count(*)::int AS n, ceil(extract(epoch FROM max(created_at) FILTER (WHERE ip_hash = $2) + make_interval(secs => $3) - now()))::int AS wait
        FROM email_codes WHERE target = $1 AND created_at > now() - interval '1 hour'`, [target, ip, WAIT_SEC])).rows[0];
      if (old.wait > 0) throw new HttpError(429, 'code_wait', { wait: old.wait });
      if (old.n >= PER_TARGET) throw new HttpError(429, 'code_limit');
      // Запросы к базе одни и те же, есть аккаунт или нет: время ответа его не выдаёт.
      const u = (await q.query(`SELECT id, lang, status, demo, email_hash FROM users WHERE ${mail ? 'email_hash = $1 AND role = $2' : 'login = $1 AND role = ANY($2)'}`, [mail ? eh : id, mail ? role : ROLES])).rows[0], uid = u?.id ?? null;
      const saved = await emailOf(q, cfg, uid), sent = (await q.query(`SELECT count(*)::int AS n FROM email_codes WHERE user_id = $1 AND created_at > now() - interval '1 hour'`, [uid])).rows[0].n;
      let addr = mail ? id : saved && hash('email', saved) === u.email_hash ? saved : null;
      if (u && (u.demo || !['active', 'pending', 'rejected'].includes(u.status) || sent >= PER_USER)) addr = null;
      await q.query(`INSERT INTO email_codes(token_hash, target, ip_hash, user_id, via, email_hash, role, code_hash, expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(mins => $9))`,
        [sha256(token), target, ip, uid, mail ? 'email' : 'login', mail ? eh : u?.email_hash ?? null, role, addr ? ch : null, CODE_MIN]);
      return addr && { addr, user: uid, lang: langOf(u?.lang || req.body.lang), keep: mail && uid && !saved };
    });
    // Почта совпала с сохранённой: запоминаем её копию для писем (у старых аккаунтов её не было).
    if (to?.keep) db.query('UPDATE users SET email_owner_enc = $2 WHERE id = $1 AND email_owner_enc IS NULL', [to.user, sealServer(to.addr, cfg.hmacKey, 'users.email')]).catch(() => {});
    if (to) send(req, to, code, 'loginCode');
    return { ok: true, ticket: token, wait: WAIT_SEC, minutes: CODE_MIN };
  });

  /** Верный код: строка билета, погасить её нужно через use(). Неверный: ошибка, попытка засчитана. userId: билет этого человека, и почта у него всё ещё та же. */
  async function check(req, ticket, entered, purpose, userId = null) {
    const th = sha256(ticket), code = entered.replace(/\s+/g, '');
    // Попытка считается до проверки: одновременные запросы больше пяти раз не угадают.
    const c = (await db.query(`UPDATE email_codes SET attempts = attempts + 1 WHERE token_hash = $1 AND purpose = $3 AND ($4::uuid IS NULL OR (user_id = $4 AND email_hash IS NOT DISTINCT FROM (SELECT u.email_hash FROM users u WHERE u.id = $4))) AND used_at IS NULL AND attempts < $2 AND expires_at > now() RETURNING *`,
      [th, TRIES, purpose, userId])).rows[0];
    if (!c) throw new HttpError(401, 'ticket_expired');
    if (!c.code_hash || !safeEqual(c.code_hash, codeHash(ticket, code))) {
      if (c.user_id) audit(db, { req, action: purpose === 'login' ? 'app.login' : 'app.confirm', targetType: 'user', targetId: c.user_id, reason: 'bad_mail_code', result: 'failed' }).catch(() => {});   // не ждём: время ответа не выдаёт аккаунт
      throw new HttpError(401, 'bad_code', { left: TRIES - c.attempts });
    }
    return c;
  }
  /** Гасит билет: второй раз тем же кодом не войти, в том числе одновременными запросами. */
  async function use(c) {
    if (!(await db.query('UPDATE email_codes SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL', [c.token_hash])).rowCount) throw new HttpError(401, 'ticket_expired');
  }

  /** Код на почту вошедшего человека: подтвердить опасное действие, когда на устройстве нет ключа. */
  async function confirmCode(req) {
    if (!mailEnabled(cfg)) throw new HttpError(503, 'mail_off');
    const me = req.auth.user.id, token = newToken(), code = newCode();
    const to = await tx(db, async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['email-code:' + me]);
      const old = (await q.query(`SELECT count(*)::int AS n, ceil(extract(epoch FROM max(created_at) + make_interval(secs => $2) - now()))::int AS wait FROM email_codes WHERE user_id = $1 AND purpose = 'confirm' AND created_at > now() - interval '1 hour'`, [me, WAIT_SEC])).rows[0];
      if (old.wait > 0) throw new HttpError(429, 'code_wait', { wait: old.wait });
      if (old.n >= PER_TARGET) throw new HttpError(429, 'code_limit');
      const addr = await emailOf(q, cfg, me);
      if (!addr) throw new HttpError(409, 'no_email');
      await q.query(`INSERT INTO email_codes(token_hash, target, ip_hash, user_id, email_hash, code_hash, purpose, expires_at) SELECT $1,$2,$3,$4, u.email_hash, $5,'confirm', now() + make_interval(mins => $6) FROM users u WHERE u.id = $4`,
        [sha256(token), hash('code-confirm', me), hash('code-ip', req.ip), me, codeHash(token, code), CODE_MIN]);
      return { addr, user: me, lang: await userLang(q, me) };
    });
    send(req, to, code, 'confirmCode');
    return { ok: true, ticket: token, wait: WAIT_SEC, minutes: CODE_MIN };
  }

  app.post('/app/auth/code/verify', {
    preHandler: csrf, config: { rateLimit: { max: cfg.loginRateMax, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['ticket', 'code'], additionalProperties: false, properties: { ticket: { type: 'string', maxLength: 100 }, code: { type: 'string', minLength: 6, maxLength: 12 } } } },
  }, async (req, reply) => {
    const c = await check(req, req.body.ticket, req.body.code, 'login'), th = c.token_hash;
    await use(c);
    // Аккаунт ищем заново: пока письмо шло, его могли создать, удалить или сменить почту. Код из прежнего ящика не впускает.
    const byLogin = c.via === 'login';
    const u = (await db.query(`SELECT ${ME_COLS} FROM users WHERE email_hash = $1 AND ${byLogin ? 'id = $2' : 'role = $2'}`, [c.email_hash, byLogin ? c.user_id : c.role])).rows[0];
    if (!u) {
      if (byLogin) throw new HttpError(401, 'ticket_expired');
      const signup = newToken();
      await db.query(`UPDATE email_codes SET signup_hash = $2, expires_at = now() + interval '1 hour' WHERE token_hash = $1`, [th, sha256(signup)]);
      return { ok: true, signup };
    }
    await statusGate(u);
    await tx(db, (q) => emailVerified(q, app, u.id, c.email_hash, req));   // код из письма доказывает почту
    const t2 = await secondStep(u.id, 'mail_code'); if (t2) return t2;
    const s = await createSession(db, cfg, req, u.id, 'app');
    await audit(db, { req, actor: u, action: 'app.login', targetType: 'user', targetId: u.id, after: { method: 'mail_code' } });
    reply.setCookie(APP_COOKIE, s.token, appCookie());
    return { ok: true, me: meOf((await db.query(`SELECT ${ME_COLS} FROM users WHERE id = $1`, [u.id])).rows[0]) };
  });

  return { check, use, confirmCode };
}
