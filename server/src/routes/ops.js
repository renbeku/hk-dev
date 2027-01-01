import { readMirroredBlob, copyBlobIfEnabled } from '../blob-storage.js';
// Этап 2: аккаунты, роли админов, записи, тарифы услуг и акции, статистика, лицензии, экстренные действия.
// Все права проверяются на сервере при каждом запросе (app.panel). Содержимого приёмов, чатов и файлов здесь нет.
import { cityName } from '../../../clinic/words-dict.mjs';   // город всегда латиницей
import { afterCommit, audit, tx, HttpError, ADMIN_PERMISSIONS, revokeUserSessions, validateReason, personSearch, maskEmail, PHONE_PATTERN, claimEmail } from '../lib.js';
import { requireConfirm } from '../guards.js';
import { hmac, encrypt, sealServer, openServer } from '../crypto.js';
import { emailOf, mailAddress } from '../mail-notify.js';
import { userLang } from '../lang.js';
import { MAIL } from '../mail-texts.js';
import { requestEmail } from '../request-email.js';
import { purgeUser, softDeleteUser } from '../purge.js';
import { notify } from '../notify.js';
import { apptLog, lockAppt, placesOf, unconfirmed } from '../clinic-book.js';
import { createAppt, moveTime, offer, openFor, target, when } from '../booking.js';
import { lockUserAppts, pauseAppts, resumeAppts } from '../appt-care.js';
import { localDay, TODAY_SQL, TZ, TZ_SQL, validDay, zoneOf } from '../zone.js';
import { byCur, platformCurrency } from '../currency.js';
import { AUDIT_COLS, AUDIT_FROM, describeAudit } from '../audit-view.js';
import { DEMO, careName } from '../names.js';
import { PANEL_PHOTO } from './app-avatar.js';
import { ORG } from '../org.js';
import { endOnClose } from './chat-calls.js';
import { STEPS, tryOpen } from '../read-only.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { type: 'object', properties: { id: uuid } };
const str = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max });
const permsSchema = { type: 'array', maxItems: 20, items: { type: 'string', enum: ADMIN_PERMISSIONS }, uniqueItems: true };
const like = (s) => `%${String(s || '').replace(/[\\%_]/g, '\\$&')}%`;

/** Расчёт выплаты врачу. Комиссия — % от цены; НДС — % от остатка после комиссии (как в макете: 1500 → 300 → 1200 → 960). */
export function payout(priceMinor, commissionPct, vatPct) {
  const commission = Math.round((priceMinor * commissionPct) / 100);
  const afterCommission = priceMinor - commission;
  const vat = Math.round((afterCommission * vatPct) / 100);
  return { price: priceMinor, commission, vat, doctor: afterCommission - vat };
}

// Имя, город, специальность: без угловых и фигурных скобок и обратной косой (как в заявках на изменение профиля).
const SAFE_TEXT = "^[^<>{}\\[\\]\\\\]+$";
const SAFE_OPT = "^[^<>{}\\[\\]\\\\]*$";

export default async function (app) {
  const { db, cfg } = app;
  const owner = (extra = {}) => app.panel({ owner: true, ...extra });
  const perm = (p, extra = {}) => app.panel({ perm: p, ...extra });

  // ============ Аккаунты ============
  /** Режим чтения: открыт ли аккаунт, какие шаги выполнил пациент, кто и почему закрыл доступ. */
  const OPENING = `u.is_open AS open, u.opened_at, u.closed_at, u.closed_reason, (SELECT cb.display_name FROM users cb WHERE cb.id = u.closed_by) AS closed_by, u.no_key_at IS NOT NULL AS no_key,
    CASE WHEN u.role = 'patient' AND NOT u.is_open THEN ${STEPS('u')} END AS steps`;
  app.get('/accounts', { preHandler: perm('accounts'), schema: { querystring: { type: 'object', properties: { kind: { enum: ['doctor', 'patient', 'clinic'] }, access: { enum: ['read_only'] }, q: str(80), limit: { type: 'integer', minimum: 1, maximum: 200 } } } } }, async (req) => {
    const ps = personSearch(cfg.hmacKey, req.query.q, 'u', 2);
    return (await db.query(
      `SELECT u.id, u.display_name, u.role, ${ORG('u')} AS org, u.status, u.demo, u.created_at, u.deleted_at, u.purge_at, p.verified, p.verify_status, u.totp_secret IS NOT NULL AS twofa, ${PANEL_PHOTO('u')} AS photo, ${OPENING},
              (SELECT c.status FROM clinics c WHERE c.user_id = u.id) AS clinic_status,
              CASE WHEN u.role IN ('doctor','clinic') THEN coalesce((SELECT plan_id FROM subscriptions s WHERE s.user_id = u.id AND s.effective_at <= now() ORDER BY s.effective_at DESC LIMIT 1), 'free') END AS plan
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id
        WHERE u.role NOT IN ('superadmin','admin') AND ($1::text IS NULL OR u.role = $1)
          AND ($7::text IS NULL OR (NOT u.is_open AND u.status NOT IN ('deleted', 'invited')))
          AND ${ps.sql}
        ORDER BY u.demo, u.created_at DESC LIMIT $6`,
      [req.query.kind ?? null, ...ps.args, req.query.limit ?? 100, req.query.access ?? null])).rows;
  });

  app.post('/accounts', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['role', 'name', 'email', 'reason'], additionalProperties: false, properties: { role: { enum: ['patient', 'doctor', 'clinic'] }, name: { ...str(80, 2), pattern: SAFE_TEXT }, phone: { type: 'string', pattern: PHONE_PATTERN }, email: { type: 'string', format: 'email', maxLength: 120 }, city: { ...str(80), pattern: SAFE_OPT }, specialty: { ...str(80), pattern: SAFE_OPT }, reason: str(500) } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      // Почта обязательна для всех. Телефона у аккаунтов нет; у медцентра phone — номер для связи на его странице.
      if (req.body.phone && req.body.role !== 'clinic') throw new HttpError(400, 'phone_clinic_only');
      const em = req.body.email.trim().toLowerCase();
      await claimEmail(q, hmac(cfg.hmacKey, 'email:' + em), req.body.role);
      const u = (await q.query('INSERT INTO users(role, display_name, email_hash, email_enc, city, email_mask, email_owner_enc) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id', [req.body.role, req.body.name, hmac(cfg.hmacKey, 'email:' + em), encrypt(em, cfg.encPublicKey, 'users.email'), cityName(req.body.city), maskEmail(em), sealServer(em, cfg.hmacKey, 'users.email')])).rows[0];
      if (req.body.role !== 'patient') await q.query('INSERT INTO profiles(user_id, kind, specialty, public_phone) VALUES($1,$2,$3,$4)', [u.id, req.body.role, req.body.specialty || '', req.body.role === 'clinic' ? req.body.phone || '' : '']);
      await audit(q, { req, action: 'account.create', targetType: 'user', targetId: u.id, after: { role: req.body.role, name: req.body.name }, reason });
      return { id: u.id };
    });
  });

  async function setAccountStatus(req, from, to, action) {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      // У медцентра с кабинетом один статус на обе страницы панели, и меняют его в «Медцентрах».
      if ((await q.query('SELECT 1 FROM clinics WHERE user_id = $1', [req.params.id])).rowCount) throw new HttpError(409, 'clinic_status_page');
      await lockUserAppts(q, req.params.id);
      const r = await q.query(`UPDATE users SET status = $2 WHERE id = $1 AND role IN ('patient','doctor','clinic') AND status = $3 RETURNING id`, [req.params.id, to, from]);
      if (!r.rows[0]) throw new HttpError(404, 'not_found');
      if (to === 'suspended') await revokeUserSessions(q, req.params.id, 'app');
      await audit(q, { req, action, targetType: 'user', targetId: req.params.id, before: { status: from }, after: { status: to }, reason });
      await notify(q, app, req.params.id, to === 'suspended'
        ? { kind: 'account_blocked', title: 'Аккаунт заблокирован', body: 'Причина: ' + reason }
        : { kind: 'account_unblocked', title: 'Аккаунт разблокирован', body: 'Вы снова можете пользоваться HealKap.' });
      // Блокировка бывает временной: записи остаются, а тех, кто записан, предупреждаем.
      if (to === 'active') { await resumeAppts(q, app, req.params.id); return { ok: true }; }
      return { ok: true, appts: await pauseAppts(q, app, req.params.id, req) };
    });
  }
  const accSchema = { params: idParams, body: { type: 'object', required: ['reason'], properties: { reason: str(500) } } };
  app.post('/accounts/:id/block', { preHandler: owner({ stepup: true }), schema: accSchema }, (req) => setAccountStatus(req, 'active', 'suspended', 'account.block'));
  app.post('/accounts/:id/unblock', { preHandler: owner({ stepup: false }), schema: accSchema }, (req) => setAccountStatus(req, 'suspended', 'active', 'account.unblock'));

  // Закрыть доступ: человек входит и читает, но не пишет, не звонит и не записывается. Вернуть: всё как было.
  for (const close of [true, false]) app.post(`/accounts/:id/${close ? 'close' : 'return'}-access`, { preHandler: perm('accounts', { fresh: true, noCooldown: true }), schema: accSchema }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const u = (await q.query(`SELECT closed_at, demo FROM users WHERE id = $1 AND role IN ('patient','doctor') AND status = 'active' FOR UPDATE`, [req.params.id])).rows[0];
      if (!u) throw new HttpError(404, 'not_found');
      if (u.demo) throw new HttpError(409, 'demo_account');
      if (!u.closed_at !== close) throw new HttpError(409, 'already_decided');
      const open = (await q.query(`UPDATE users SET closed_at = CASE WHEN $2 THEN now() END, closed_by = CASE WHEN $2 THEN $3::uuid END, closed_reason = CASE WHEN $2 THEN $4 END WHERE id = $1 RETURNING is_open`, [req.params.id, close, req.auth.user.id, reason])).rows[0].is_open;
      await audit(q, { req, action: close ? 'account.close' : 'account.return', targetType: 'user', targetId: req.params.id, reason });
      if (close) await endOnClose(q, req.params.id);
      if (close) await notify(q, app, req.params.id, { kind: 'account_closed', title: 'Доступ закрыт', body: 'Вы можете читать, но не писать и не записываться. Причина: ' + reason });
      // Доступ закрыли раньше, чем человек выполнил все шаги: их он ещё должен закончить.
      else if (open) await notify(q, app, req.params.id, { kind: 'account_returned', title: 'Доступ возвращён', body: 'Вы снова можете пользоваться HealKap.' });
      return { ok: true, open: open || (await tryOpen(q, app, req.params.id)) };
    });
  });

  // Сбросить двухфакторную защиту (человек потерял телефон и резервные коды) — только супер админ, с проверкой ключом и причиной.
  app.post('/accounts/:id/2fa-reset', { preHandler: owner({ stepup: true }), schema: accSchema }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const r = await q.query(`UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_backup = '{}'
        WHERE id = $1 AND role IN ('patient','doctor','clinic') AND totp_secret IS NOT NULL RETURNING id`, [req.params.id]);
      if (!r.rows[0]) throw new HttpError(404, 'not_found');
      await q.query('DELETE FROM mfa_tickets WHERE user_id = $1', [req.params.id]);
      await audit(q, { req, action: 'account.2fa_reset', targetType: 'user', targetId: req.params.id, reason });
      await notify(q, app, req.params.id, { kind: 'twofa_reset', title: 'Двухфакторная защита выключена', body: 'Администрация HealKap сбросила защиту по вашей просьбе. Включите её снова в разделе «Пароль и безопасность».' });
      return { ok: true };
    });
  });

  // Удалить: аккаунт сразу перестаёт работать и пропадает из приложения; через 30 дней сервер стирает его полностью.
  app.post('/accounts/:id/delete', { preHandler: owner({ stepup: true }), schema: accSchema }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const purgeAt = await softDeleteUser(q, app, req, req.params.id, reason);
      if (!purgeAt) throw new HttpError(404, 'not_found');
      return { ok: true, purgeAt };
    });
  });
  // Восстановить удалённый аккаунт (пока не прошло 30 дней).
  app.post('/accounts/:id/restore', { preHandler: owner(), schema: accSchema }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      await lockUserAppts(q, req.params.id);   // тот же порядок замков, что у стирания: пройдёт либо одно, либо другое
      const r = (await q.query(`UPDATE users SET status = coalesce(status_before_delete, 'active'), status_before_delete = NULL, deleted_at = NULL, purge_at = NULL
        WHERE id = $1 AND status = 'deleted' RETURNING status`, [req.params.id])).rows[0];
      if (!r) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'account.restore', targetType: 'user', targetId: req.params.id, before: { status: 'deleted' }, after: { status: r.status }, reason });
      return { ok: true, status: r.status };
    });
  });
  // Удалить безвозвратно: аккаунт и все его данные стираются сразу. Остаётся только запись в журнале действий.
  app.post('/accounts/:id/purge', { preHandler: owner({ stepup: true }), schema: { params: idParams, body: { type: 'object', required: ['reason', 'confirm'], properties: { reason: str(500), confirm: { type: 'boolean' } } } } }, async (req) => {
    const reason = requireConfirm(req.body);
    return tx(db, async (q) => {
      const u = (await q.query(`SELECT role, status, display_name FROM users WHERE id = $1 AND role IN ('patient','doctor','clinic')`, [req.params.id])).rows[0];
      if (!u) throw new HttpError(404, 'not_found');
      await purgeUser(q, req.params.id, app, req);
      await audit(q, { req, action: 'account.purge', targetType: 'user', targetId: req.params.id, before: { role: u.role, status: u.status }, after: { erased: true }, reason });
      return { ok: true };
    });
  });

  // Профиль так, как его видят участники (для владельца — даже если страница ещё не опубликована).
  app.get('/accounts/:id/card', { preHandler: owner(), schema: { params: idParams } }, async (req) => {
    const u = (await db.query(
      `SELECT u.id, u.role, ${ORG('u')} AS org, u.status, u.display_name AS name, u.city, u.created_at, u.login, u.last_seen_at, u.phone_mask, u.email_mask, u.email_owner_enc, (SELECT rr.data->>'email' FROM registration_requests rr WHERE rr.user_id = u.id) AS reg_email, to_char(u.birth, 'YYYY-MM-DD') AS birth, u.sex, ${OPENING}, p.kind, p.nick, p.published, p.verified, p.celebrity, coalesce(p.specialty, '') AS specialty,
              p.bio, p.experience_years, p.address, p.public_phone, p.hours, p.languages,
              CASE WHEN u.role IN ('doctor','clinic') THEN coalesce((SELECT plan_id FROM subscriptions s WHERE s.user_id = u.id AND s.effective_at <= now() ORDER BY s.effective_at DESC LIMIT 1), 'free') END AS plan,
              (SELECT round(avg(rating)::numeric, 1) FROM reviews r WHERE r.profile_id = u.id AND r.status = 'published') AS rating,
              (SELECT count(*)::int FROM reviews r WHERE r.profile_id = u.id AND r.status = 'published') AS reviews,
              ${PANEL_PHOTO('u')} AS avatar,
              (SELECT count(*)::int FROM push_subscriptions ps WHERE ps.user_id = u.id) AS devices
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.role IN ('patient','doctor','clinic')`, [req.params.id])).rows[0];
    if (!u) throw new HttpError(404, 'not_found');
    const { rating, birth, email_owner_enc, reg_email, ...rest } = u;
    // Почта целиком: копия ключом сервера; у старых аккаунтов врачей и медцентров — из анкеты регистрации.
    const email = openServer(email_owner_enc, cfg.hmacKey, 'users.email') || requestEmail(cfg, u.id, reg_email);
    // Служебное для владельца: активные сеансы приложения — когда вошёл, когда был, IP и устройство (последние 10).
    const sessions = (await db.query(
      `SELECT created_at, last_seen_at, ip, user_agent FROM sessions WHERE user_id = $1 AND kind = 'app' AND revoked_at IS NULL AND expires_at > now()
        ORDER BY last_seen_at DESC LIMIT 10`, [req.params.id])).rows;
    return { ...rest, email, birth: birth || null, sessions, rating: rating ? Number(rating) : null };
  });

  // ============ Данные аккаунта: исправляет только владелец или админ с правом «accounts» ============
  // Сами люди вписывают данные при регистрации, а потом меняют их только через модерацию (дату рождения — никогда).
  // Здесь владелец и админы с правом «accounts» меняют любые данные сразу: логин (ник), ФИО, дату рождения, пол, город, телефон, почту, фото (заменить, но не удалить).
  // Телефон и почта хранятся зашифрованными: в форме видна только маска (+374 99 *** *09). Пустое поле — «не менять».
  app.get('/accounts/:id/data', { preHandler: perm('accounts'), schema: { params: idParams } }, async (req) => {
    const u = (await db.query(`SELECT u.id, u.role, u.login, u.display_name AS name, u.city, to_char(u.birth, 'YYYY-MM-DD') AS birth, u.sex, u.phone_hash IS NOT NULL AS has_phone, u.email_hash IS NOT NULL AS has_email, u.phone_mask, u.email_mask,
        ${PANEL_PHOTO('u')} AS photo
      FROM users u WHERE u.id = $1 AND u.role IN ('patient','doctor','clinic')`, [req.params.id])).rows[0];
    if (!u) throw new HttpError(404, 'not_found');
    return u;
  });
  app.get('/accounts/:id/photo', { preHandler: perm('accounts'), config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: { params: idParams } }, async (req, reply) => {
    const m = await readMirroredBlob(db,app.objectStorage,'profile_media',async () => (await db.query(`SELECT m.id,m.mime,m.data,m.storage_object_id,CASE WHEN p.kind='clinic' THEN 'organizations' ELSE 'profiles' END AS storage_class FROM profile_media m JOIN profiles p ON p.user_id=m.profile_id WHERE m.profile_id=$1 AND m.kind='avatar' ORDER BY m.pos,m.created_at LIMIT 1`,[req.params.id])).rows[0])
      || await readMirroredBlob(db,app.objectStorage,'user_avatars',async () => (await db.query(`SELECT a.user_id AS id,a.mime,a.data,a.storage_object_id,CASE WHEN u.role='clinic' THEN 'organizations' ELSE 'profiles' END AS storage_class FROM user_avatars a JOIN users u ON u.id=a.user_id WHERE a.user_id=$1`, [req.params.id])).rows[0]);
    if (!m) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', m.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, max-age=300').send(m.data);
  });
  const nameRe = SAFE_TEXT;
  app.post('/accounts/:id/edit', {
    preHandler: perm('accounts'), bodyLimit: 3 * 1024 * 1024,
    schema: { params: idParams, body: { type: 'object', required: ['reason'], additionalProperties: false, properties: {
      name: { type: 'string', minLength: 2, maxLength: 120, pattern: nameRe }, city: { type: 'string', minLength: 1, maxLength: 80, pattern: nameRe },
      birth: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, sex: { enum: ['Женский', 'Мужской'] },
      email: { type: 'string', format: 'email', maxLength: 120 },   // телефона у аккаунтов нет
      // логин (ник) администрация не меняет: его меняет только сам владелец аккаунта
      photo: { type: 'string', maxLength: 2800000 }, reason: str(500),
    } } },
  }, async (req) => {
    const reason = validateReason(req.body.reason), b = req.body, uid = req.params.id;
    let img = null;
    if (b.photo) {
      const m = /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)$/.exec(b.photo); const buf = m ? Buffer.from(m[1], 'base64') : null;
      const { sniff } = await import('./hk-messages.js'); const t = buf && sniff(buf, 'x.jpg');
      if (!t || t.kind !== 'image' || t.mime === 'image/gif' || buf.length > 2 * 1024 * 1024) throw new HttpError(400, 'bad_media');
      img = { mime: t.mime, data: buf };
    }
    if (b.birth) { const d = new Date(b.birth + 'T00:00:00Z'); if (!validDay(b.birth) || d > new Date() || d.getUTCFullYear() < 1900) throw new HttpError(400, 'bad_birth'); }
    return tx(db, async (q) => {
      const u = (await q.query(`SELECT role, login, display_name, demo, city, to_char(birth, 'YYYY-MM-DD') AS birth, sex FROM users WHERE id = $1 AND role IN ('patient','doctor','clinic') FOR UPDATE`, [uid])).rows[0];
      if (!u) throw new HttpError(404, 'not_found');
      // По почте восстанавливают общий пароль медцентра: сменивший её админ мог бы войти вместо медцентра.
      if (b.email && u.role === 'clinic' && req.auth.user.role !== 'superadmin' && !req.auth.head) throw new HttpError(403, 'clinic_email_locked');
      if (b.email && u.demo) throw new HttpError(409, 'demo_account');   // с почтой в демо аккаунт можно было бы войти
      if (b.sex && u.role !== 'patient') throw new HttpError(400, 'sex_patient_only');
      if (b.birth && u.role === 'clinic') throw new HttpError(400, 'clinic_no_birth');
      const changed = [];
      const name = b.name && (u.demo ? b.name.replace(DEMO, '').trim() + DEMO : b.name.trim());   // демо аккаунт метку не теряет
      if (name && name !== u.display_name) { await q.query('UPDATE users SET display_name = $2 WHERE id = $1', [uid, name]); changed.push('name'); }
      if (b.city && cityName(b.city) !== u.city) { await q.query('UPDATE users SET city = $2 WHERE id = $1', [uid, cityName(b.city)]); changed.push('city'); }
      if (b.birth) { await q.query('UPDATE users SET birth = $2 WHERE id = $1', [uid, b.birth]); changed.push('birth'); }
      if (b.sex && b.sex !== u.sex) { await q.query('UPDATE users SET sex = $2 WHERE id = $1', [uid, b.sex]); changed.push('sex'); }
      if (b.email) {
        const em = b.email.trim().toLowerCase(), eh = hmac(cfg.hmacKey, 'email:' + em);
        await claimEmail(q, eh, u.role, uid);
        // Письмо о смене почты: на прежний адрес (если он известен) и на новый.
        const was = await emailOf(q, cfg, uid);
        if (was !== em) { const lang = await userLang(q, uid), m = MAIL[lang].emailChanged(maskEmail(em)); afterCommit(q, () => { if (was) mailAddress(app, was, m, lang); mailAddress(app, em, m, lang); }); }
        await q.query('UPDATE users SET email_hash = $2, email_enc = $3, email_mask = $4, email_owner_enc = $5, email_verified_at = CASE WHEN email_hash = $2 THEN email_verified_at END WHERE id = $1', [uid, eh, encrypt(em, cfg.encPublicKey, 'users.email'), maskEmail(em), sealServer(em, cfg.hmacKey, 'users.email')]); changed.push('email');
      }
      if (img) {
        // Фото можно только заменить, удалить нельзя. Главное фото страницы профиля важнее фото из приложения:
        // заменяем и его, чтобы везде было видно новое фото.
        await q.query(`DELETE FROM profile_media WHERE profile_id = $1 AND kind = 'avatar'`, [uid]);
        await q.query(`INSERT INTO user_avatars(user_id, mime, data) VALUES($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()`, [uid, img.mime, img.data]);
        afterCommit(q, () => { void copyBlobIfEnabled(app,req,'user_avatars',uid); });
        changed.push('photo');
      }
      if (!changed.length) throw new HttpError(400, 'nothing_to_change');
      await audit(q, { req, action: 'account.edit', targetType: 'user', targetId: uid, reason,
        before: { login: u.login, name: u.display_name, city: u.city, birth: u.birth || null, sex: u.sex },
        after: { fields: changed, name: b.name, city: b.city, birth: b.birth, sex: b.sex } });
      await tryOpen(q, app, uid);   // HealKap вписал недостающее или поставил фото
      await notify(q, app, uid, { kind: 'profile_approved', title: 'Данные обновлены', body: 'Администрация HealKap обновила данные вашего профиля.', open: 'personal' });
      return { ok: true, changed };
    });
  });

  // ============ Роли админов (шаблоны прав) ============
  app.get('/roles', { preHandler: app.panel({ staff: true }) }, async () => ({
    permissions: ADMIN_PERMISSIONS,
    roles: (await db.query(`SELECT r.id, r.name, r.description, r.permissions, (SELECT count(*)::int FROM admin_profiles a JOIN users u ON u.id = a.user_id WHERE a.role_id = r.id AND u.status <> 'revoked') AS admins FROM admin_roles r ORDER BY r.created_at`)).rows,
  }));
  const roleBody = { type: 'object', required: ['name', 'permissions', 'reason'], additionalProperties: false, properties: { name: str(60, 2), description: str(300), permissions: permsSchema, reason: str(500) } };
  app.post('/roles', { preHandler: app.panel({ staff: true, noCooldown: true }), schema: { body: roleBody } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      let r;
      try { r = (await q.query('INSERT INTO admin_roles(name, description, permissions) VALUES($1,$2,$3) RETURNING id', [req.body.name, req.body.description || '', req.body.permissions])).rows[0]; }
      catch (e) { if (e.code === '23505') throw new HttpError(409, 'name_exists'); throw e; }
      await audit(q, { req, action: 'role.create', targetType: 'role', targetId: r.id, after: { name: req.body.name, permissions: req.body.permissions }, reason });
      return { id: r.id };
    });
  });
  // Изменение роли сразу меняет права всех админов с этой ролью.
  app.put('/roles/:id', { preHandler: app.panel({ staff: true, noCooldown: true }), schema: { params: idParams, body: roleBody } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const cur = (await q.query('SELECT name, permissions FROM admin_roles WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) throw new HttpError(404, 'not_found');
      try { await q.query('UPDATE admin_roles SET name=$2, description=$3, permissions=$4 WHERE id=$1', [req.params.id, req.body.name, req.body.description || '', req.body.permissions]); }
      catch (e) { if (e.code === '23505') throw new HttpError(409, 'name_exists'); throw e; }
      await q.query('UPDATE admin_profiles SET permissions = $2, updated_at = now() WHERE role_id = $1', [req.params.id, req.body.permissions]);
      await audit(q, { req, action: 'role.update', targetType: 'role', targetId: req.params.id, before: cur, after: { name: req.body.name, permissions: req.body.permissions }, reason });
      return { ok: true };
    });
  });
  app.post('/roles/:id/delete', { preHandler: app.panel({ staff: true, noCooldown: true }), schema: { params: idParams, body: { type: 'object', required: ['reason'], properties: { reason: str(500) } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      // Удалять мешают только действующие админы (как и в счётчике «N админ(ов)»). У отозванных роль просто снимается:
      // их права уже не работают, а история остаётся в журнале.
      if ((await q.query(`SELECT 1 FROM admin_profiles a JOIN users u ON u.id = a.user_id WHERE a.role_id = $1 AND u.status <> 'revoked' LIMIT 1`, [req.params.id])).rowCount) throw new HttpError(409, 'role_in_use');
      const freed = await q.query('UPDATE admin_profiles SET role_id = NULL, updated_at = now() WHERE role_id = $1 RETURNING user_id', [req.params.id]);
      const r = await q.query('DELETE FROM admin_roles WHERE id = $1 RETURNING name', [req.params.id]);
      if (!r.rows[0]) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'role.delete', targetType: 'role', targetId: req.params.id, before: { name: r.rows[0].name, revokedAdmins: freed.rowCount }, reason });
      return { ok: true };
    });
  });

  // ============ Записи на приём (только факт приёма) ============
  const recSel = `SELECT a.id, a.starts_at, a.kind, a.status, a.service, a.price_minor,
      d.id doctor_id, coalesce(d.display_name, e.name) doctor_name, coalesce(p.specialty, e.specialty, '') specialty, pt.id patient_id, coalesce(pt.display_name, 'Пациент без аккаунта') patient_name, (SELECT display_name FROM users WHERE id = a.clinic_id) clinic_name
    FROM appointments a LEFT JOIN users d ON d.id = a.doctor_id LEFT JOIN clinic_ex_doctors e ON e.id = a.ex_doctor_id LEFT JOIN profiles p ON p.user_id = d.id LEFT JOIN users pt ON pt.id = a.patient_id`;
  app.get('/records', { preHandler: perm('records'), schema: { querystring: { type: 'object', properties: { kind: { enum: ['online', 'offline'] }, status: { enum: ['waiting', 'new', 'pending', 'confirmed', 'arrived', 'started', 'done', 'cancelled', 'no_show'] }, q: str(80), limit: { type: 'integer', minimum: 1, maximum: 200 } } } } }, async (req) => {
    const pd = personSearch(cfg.hmacKey, req.query.q, 'd', 3), pp = personSearch(cfg.hmacKey, req.query.q, 'pt', 7);
    return (await db.query(`${recSel} WHERE ($1::text IS NULL OR a.kind = $1) AND ($2::text IS NULL OR CASE WHEN $2 = 'waiting' THEN a.status IN ('new', 'pending') AND a.starts_at >= now() ELSE a.status = $2 END) AND (${pd.sql} OR ${pp.sql}) ORDER BY a.starts_at DESC LIMIT $11`,
      [req.query.kind ?? null, req.query.status ?? null, ...pd.args, ...pp.args, req.query.limit ?? 100])).rows;
  });
  // Выбор участников для новой записи: только имена и id активных врачей и пациентов.
  app.get('/records/participants', { preHandler: perm('records'), schema: { querystring: { type: 'object', required: ['role'], properties: { role: { enum: ['doctor', 'patient'] }, q: str(80) } } } }, async (req) => {
    const ps = personSearch(cfg.hmacKey, req.query.q, 'u', 2);
    return (await db.query(`SELECT u.id, u.display_name FROM users u WHERE u.role = $1 AND u.status = 'active' AND u.is_open AND NOT u.demo AND ${ps.sql} ORDER BY u.display_name LIMIT 30`, [req.query.role, ...ps.args])).rows;
  });
  // Свободное время для записи (doctor) или переноса (record): те же окна, что видит пациент в приложении.
  app.get('/records/slots', { preHandler: perm('records'), schema: { querystring: { type: 'object', properties: { doctor: uuid, clinic: uuid, record: uuid, from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } } } } }, async (req) => {
    const { record, clinic, from } = req.query;
    const a = record && (await db.query('SELECT doctor_id, clinic_id FROM appointments WHERE id = $1', [record])).rows[0], doctor = a ? a.doctor_id : req.query.doctor;
    if (!doctor || (record && !a)) throw new HttpError(404, 'not_found');
    const t = await target(db, doctor, clinic), tz = await zoneOf(db, t.id);
    if (a && (a.clinic_id || t.place?.cabinet)) throw new HttpError(409, 'clinic_booking');
    if (from && !validDay(from)) throw new HttpError(400, 'bad_day');
    if (!(await openFor(db, t))) throw new HttpError(403, 'booking_off');
    const { days } = await offer(db, t, from || localDay(new Date(), tz), 31, record);
    return { places: a ? [] : (await placesOf(db, doctor)).map((p) => ({ id: p.id, name: p.name })), place: t.place?.id || null,
      days: days.map((d) => ({ day: d.day, slots: d.slots.filter((s) => s.status === 'free').map((s) => ({ t: s.t, at: s.at, ...(s.sh?.place ? { place: s.sh.place } : {}) })) })).filter((d) => d.slots.length) };
  });
  app.post('/records', { preHandler: perm('records', { noCooldown: true }), schema: { body: { type: 'object', required: ['doctorId', 'patientId', 'startsAt', 'kind', 'reason'], additionalProperties: false, properties: { doctorId: uuid, patientId: uuid, clinicId: uuid, startsAt: { type: 'string', format: 'date-time' }, kind: { enum: ['online', 'offline'] }, service: str(120), priceMinor: { type: 'integer', minimum: 0, maximum: 100000000 }, reason: str(500) } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const b = req.body, people = (await q.query(`SELECT id, role, display_name AS name FROM users WHERE id = ANY($1::uuid[]) AND status = 'active' AND is_open`, [[b.doctorId, b.patientId]])).rows;
      const patient = people.find((u) => u.id === b.patientId && u.role === 'patient');
      if (!patient || !people.some((u) => u.id === b.doctorId && u.role === 'doctor')) throw new HttpError(400, 'bad_participants');
      const r = await createAppt(q, app, { patient, doctorId: b.doctorId, clinicId: b.clinicId, at: new Date(b.startsAt), service: b.service, kind: b.kind, price: b.priceMinor || 0, by: 'panel' });
      await audit(q, { req, action: 'record.create', targetType: 'appointment', targetId: r.id, after: { startsAt: b.startsAt, kind: b.kind }, reason });
      return { id: r.id };
    });
  });
  const recAct = (path, action, apply) => app.post(`/records/:id/${path}`, { preHandler: perm('records', { noCooldown: true }), schema: { params: idParams, body: { type: 'object', required: ['reason'], properties: { reason: str(500), startsAt: { type: 'string', format: 'date-time' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      await lockAppt(q, req.params.id);
      const cur = (await q.query(`SELECT a.id, a.status, a.starts_at, a.clinic_id, a.member_id, a.number, a.doctor_id, a.patient_id, b.timezone AS branch_tz, coalesce(d.display_name, e.name) AS doctor, coalesce(d.role, 'doctor') AS doctor_role, p.display_name AS patient
        FROM appointments a LEFT JOIN clinic_ex_doctors e ON e.id = a.ex_doctor_id LEFT JOIN clinic_branches b ON b.id = a.branch_id LEFT JOIN users d ON d.id = a.doctor_id LEFT JOIN users p ON p.id = a.patient_id WHERE a.id = $1 FOR UPDATE OF a`, [req.params.id])).rows[0];
      if (!cur) throw new HttpError(404, 'not_found');
      if (['done', 'cancelled', 'no_show'].includes(cur.status)) throw new HttpError(409, 'bad_transition');
      // Время врача в медцентре задают его смены, поэтому переносит такую запись сам медцентр.
      if (cur.clinic_id && path === 'reschedule') throw new HttpError(409, 'clinic_booking');
      const after = await apply(q, req, cur);
      const tz = cur.branch_tz || await zoneOf(q, cur.clinic_id || cur.doctor_id), moved = path === 'reschedule';
      const timeIn = (z) => when(cur.starts_at, z) + (moved ? ` → ${when(after.startsAt, z)}` : ''), time = timeIn(tz);   // врачу время в поясе его графика
      const n = moved ? { kind: 'appt_moved', title: 'Запись перенесена' } : { kind: 'appt_cancelled', title: 'HealKap отменил запись' };
      if (cur.patient_id) await notify(q, app, cur.patient_id, { ...n, body: `${careName(cur.doctor, cur.doctor_role) || 'Врач'} · ${time}`, open: 'appointments', actor: cur.doctor_id, who: careName(cur.doctor, cur.doctor_role) });
      if (cur.doctor_id && cur.doctor_id !== cur.clinic_id && !unconfirmed(cur)) await notify(q, app, cur.doctor_id, { ...n, body: `${cur.patient || 'Пациент'} · ${timeIn(TZ)}`, open: 'schedule', actor: cur.patient_id, who: cur.patient });
      if (cur.clinic_id) {
        await apptLog(q, cfg, req.params.id, { who: 'HealKap', action: 'status', before: { status: cur.status }, after, reason });
        await notify(q, app, cur.clinic_id, { kind: 'appt_cancelled', title: 'HealKap отменил запись', body: `№ ${cur.number} · ${time}`, open: 'board' });
      }
      await audit(q, { req, action, targetType: 'appointment', targetId: req.params.id, before: { status: cur.status, startsAt: cur.starts_at }, after, reason });
      return { ok: true };
    });
  });
  recAct('cancel', 'record.cancel', async (q, req) => { await q.query(`UPDATE appointments SET status='cancelled', ver = ver + 1 WHERE id=$1`, [req.params.id]); return { status: 'cancelled' }; });
  recAct('reschedule', 'record.reschedule', async (q, req, cur) => {
    if (!req.body.startsAt) throw new HttpError(400, 'bad_request');
    await moveTime(q, cur, new Date(req.body.startsAt)); return { startsAt: req.body.startsAt };
  });

  // ============ Тарифы услуг и акции ============
  const tariffRow = (t) => ({ ...t, commission_pct: Number(t.commission_pct), vat_pct: Number(t.vat_pct), payout: payout(Number(t.price_minor), Number(t.commission_pct), Number(t.vat_pct)) });
  app.get('/tariffs', { preHandler: owner() }, async () => ({
    tariffs: (await db.query('SELECT * FROM service_tariffs WHERE NOT archived ORDER BY created_at')).rows.map(tariffRow),
    promos: (await db.query('SELECT id, title, code, discount_pct::float, valid_until, active FROM promos ORDER BY created_at DESC')).rows,
  }));
  app.get('/tariffs/calc', { preHandler: owner(), schema: { querystring: { type: 'object', required: ['price'], properties: { price: { type: 'integer', minimum: 0 }, commission: { type: 'number', minimum: 0, maximum: 100 }, vat: { type: 'number', minimum: 0, maximum: 100 } } } } }, async (req) => payout(req.query.price, req.query.commission ?? 0, req.query.vat ?? 0));
  const tBody = { type: 'object', required: ['name', 'kind', 'priceMinor', 'reason'], additionalProperties: false, properties: { name: str(80, 2), kind: { enum: ['online', 'offline', 'other'] }, durationMin: { type: 'integer', minimum: 5, maximum: 600 }, priceMinor: { type: 'integer', minimum: 0, maximum: 100000000 }, currency: { enum: ['RUB', 'AMD', 'USD', 'EUR'] }, commissionPct: { type: 'number', minimum: 0, maximum: 100 }, vatPct: { type: 'number', minimum: 0, maximum: 100 }, description: str(500), restrictions: str(500), active: { type: 'boolean' }, reason: str(500) } };
  const tVals = (b) => [b.name, b.kind, b.durationMin ?? 30, b.priceMinor, b.currency ?? 'RUB', b.commissionPct ?? 15, b.vatPct ?? 0, b.description || '', b.restrictions || '', b.active ?? true];
  app.post('/tariffs', { preHandler: owner({ noCooldown: true }), schema: { body: tBody } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const r = (await q.query('INSERT INTO service_tariffs(name, kind, duration_min, price_minor, currency, commission_pct, vat_pct, description, restrictions, active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id', tVals(req.body))).rows[0];
      await audit(q, { req, action: 'tariff.create', targetType: 'tariff', targetId: r.id, after: req.body, reason });
      return { id: r.id };
    });
  });
  app.put('/tariffs/:id', { preHandler: owner({ noCooldown: true, stepup: true }), schema: { params: idParams, body: tBody } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const cur = (await q.query('SELECT * FROM service_tariffs WHERE id = $1 AND NOT archived FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) throw new HttpError(404, 'not_found');
      await q.query('UPDATE service_tariffs SET name=$2, kind=$3, duration_min=$4, price_minor=$5, currency=$6, commission_pct=$7, vat_pct=$8, description=$9, restrictions=$10, active=$11, updated_at=now() WHERE id=$1', [req.params.id, ...tVals(req.body)]);
      await audit(q, { req, action: 'tariff.update', targetType: 'tariff', targetId: req.params.id, before: { price: cur.price_minor, commission: cur.commission_pct, vat: cur.vat_pct, active: cur.active }, after: { price: req.body.priceMinor, commission: req.body.commissionPct ?? 15, vat: req.body.vatPct ?? 0, active: req.body.active ?? true }, reason });
      return { ok: true };
    });
  });
  // Удаления нет: тариф уходит в архив, история сохраняется.
  app.post('/tariffs/:id/archive', { preHandler: owner({ noCooldown: true }), schema: { params: idParams, body: { type: 'object', required: ['reason'], properties: { reason: str(500) } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const r = await q.query('UPDATE service_tariffs SET archived = true, active = false, updated_at = now() WHERE id = $1 AND NOT archived RETURNING id', [req.params.id]);
      if (!r.rows[0]) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'tariff.archive', targetType: 'tariff', targetId: req.params.id, reason });
      return { ok: true };
    });
  });
  const pBody = { type: 'object', required: ['title', 'discountPct', 'reason'], additionalProperties: false, properties: { title: str(120, 2), code: { type: 'string', pattern: '^[A-Za-z0-9_-]{3,30}$' }, discountPct: { type: 'number', exclusiveMinimum: 0, maximum: 100 }, validUntil: { type: 'string', format: 'date' }, active: { type: 'boolean' }, reason: str(500) } };
  const pVals = (b) => [b.title, b.code ? b.code.toUpperCase() : null, b.discountPct, b.validUntil || null, b.active ?? true];
  const dup = (e) => { if (e.code === '23505') throw new HttpError(409, 'code_exists'); throw e; };
  app.post('/promos', { preHandler: owner({ noCooldown: true }), schema: { body: pBody } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const r = (await q.query('INSERT INTO promos(title, code, discount_pct, valid_until, active) VALUES($1,$2,$3,$4,$5) RETURNING id', pVals(req.body)).catch(dup)).rows[0];
      await audit(q, { req, action: 'promo.save', targetType: 'promo', targetId: r.id, after: req.body, reason });
      return { id: r.id };
    });
  });
  app.put('/promos/:id', { preHandler: owner({ noCooldown: true }), schema: { params: idParams, body: pBody } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const r = await q.query('UPDATE promos SET title=$2, code=$3, discount_pct=$4, valid_until=$5, active=$6 WHERE id=$1 RETURNING id', [req.params.id, ...pVals(req.body)]).catch(dup);
      if (!r.rows[0]) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'promo.save', targetType: 'promo', targetId: req.params.id, after: req.body, reason });
      return { ok: true };
    });
  });

  // ============ Статистика (сводная, без личных данных) ============
  // Цена приёма: у записи через медцентр своя (со скидкой, в его валюте). Если медцентр цену не указал или медцентра нет,
  // берём price_minor: это цена из панели, она в рублях.
  const OWN = 'a.clinic_id IS NOT NULL AND (a.clinic_price > 0 OR a.price_minor = 0)';
  const PAID = `CASE WHEN ${OWN} THEN a.clinic_price - a.clinic_discount ELSE a.price_minor END AS amount, CASE WHEN ${OWN} THEN c.currency ELSE 'RUB' END AS currency`;
  const PERIODS = { week: "interval '7 days'", month: "interval '30 days'", year: "interval '365 days'" };
  app.get('/stats', { preHandler: perm('stats'), schema: { querystring: { type: 'object', properties: { period: { enum: ['week', 'month', 'year', 'all'] } } } } }, async (req) => {
    const iv = PERIODS[req.query.period || 'month'] || null; // значения только из белого списка выше
    const w = `a.status IN ('confirmed','arrived','started','done') ${iv ? `AND a.starts_at >= now() - ${iv}` : ''}`;
    const tot = (await db.query(`SELECT count(*)::int n, count(*) FILTER (WHERE kind='online')::int online, count(*) FILTER (WHERE kind='offline')::int offline FROM appointments a WHERE ${w}`)).rows[0];
    // Выручка и средний чек отдельно по каждой валюте: разные валюты не складываются. Приёмы без цены в средний чек не входят.
    const currency = await platformCurrency(db);
    const money = (await db.query(`SELECT currency, sum(amount)::float8 AS "revenueMinor", round(avg(amount))::float8 AS "avgMinor", count(*)::int AS n
        FROM (SELECT ${PAID} FROM appointments a LEFT JOIN clinics c ON c.user_id = a.clinic_id WHERE ${w} AND a.status = 'done') x WHERE amount > 0 GROUP BY 1`)).rows.sort(byCur(currency));
    const users = (await db.query(`SELECT role, count(*)::int n FROM users WHERE status = 'active' AND NOT demo AND role IN ('patient','doctor','clinic') GROUP BY role`)).rows;
    const popular = (await db.query(`SELECT coalesce(nullif(coalesce(p.specialty, e.specialty),''),'Без специальности') name, count(*)::int n FROM appointments a LEFT JOIN profiles p ON p.user_id = a.doctor_id LEFT JOIN clinic_ex_doctors e ON e.id = a.ex_doctor_id WHERE ${w} GROUP BY 1 ORDER BY n DESC LIMIT 5`)).rows;
    const series = (await db.query(`SELECT to_char(starts_at AT TIME ZONE ${TZ_SQL}, 'YYYY-MM-DD') AS day, count(*)::int n FROM appointments a WHERE a.status IN ('confirmed','arrived','started','done') AND starts_at >= now() - interval '30 days' GROUP BY 1 ORDER BY 1`)).rows;
    return { money, currency, consultations: tot.n, online: tot.online, offline: tot.offline, users: Object.fromEntries(users.map((u) => [u.role, u.n])), popular, series };
  });
  app.get('/stats/report', { preHandler: perm('stats') }, async (req, reply) => {
    const rows = (await db.query(`SELECT to_char(a.starts_at AT TIME ZONE ${TZ_SQL},'YYYY-MM-DD HH24:MI') starts, a.kind, a.status, ${PAID}, coalesce(p.specialty, e.specialty, '') specialty FROM appointments a LEFT JOIN profiles p ON p.user_id = a.doctor_id LEFT JOIN clinic_ex_doctors e ON e.id = a.ex_doctor_id LEFT JOIN clinics c ON c.user_id = a.clinic_id ORDER BY a.starts_at DESC LIMIT 5000`)).rows;
    await audit(db, { req, action: 'stats.report', reason: 'export' });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="healkap-report.csv"');
    return ['Дата;Тип;Статус;Цена (в сотых);Валюта;Специальность', ...rows.map((r) => [r.starts, r.kind, r.status, r.amount, r.currency, csvSafe(r.specialty)].join(';'))].join('\n');
  });

  // ============ Лицензии и юридические данные (без файлов: только реквизиты) ============
  const licSel = `SELECT id, holder_id, holder_name, doc_type, number, valid_until, review_note, created_at,
      CASE WHEN status = 'valid' AND valid_until < ${TODAY_SQL} THEN 'expired' ELSE status END AS status FROM license_docs`;
  app.get('/licenses', { preHandler: perm('licenses'), schema: { querystring: { type: 'object', properties: { status: { enum: ['valid', 'expired', 'pending', 'rejected'] }, q: str(80) } } } }, async (req) => {
    const ps = personSearch(cfg.hmacKey, req.query.q, 'u', 3), like2 = req.query.q ? like(req.query.q) : null;
    return (await db.query(`SELECT * FROM (${licSel}) l WHERE ($1::text IS NULL OR status = $1)
      AND ($2::text IS NULL OR holder_name ILIKE $2 ESCAPE '\\' OR number ILIKE $2 ESCAPE '\\' OR EXISTS (SELECT 1 FROM users u WHERE u.id = l.holder_id AND ${ps.sql})) ORDER BY created_at DESC LIMIT 200`,
      [req.query.status ?? null, like2, ...ps.args])).rows;
  });
  app.post('/licenses', { preHandler: perm('licenses', { noCooldown: true }), schema: { body: { type: 'object', required: ['holderName', 'docType', 'number'], additionalProperties: false, properties: { holderName: str(120, 2), docType: str(80, 2), number: str(60, 1), validUntil: { type: 'string', format: 'date' }, holderId: uuid } } } }, async (req) =>
    tx(db, async (q) => {
      const r = (await q.query('INSERT INTO license_docs(holder_id, holder_name, doc_type, number, valid_until) VALUES($1,$2,$3,$4,$5) RETURNING id', [req.body.holderId || null, req.body.holderName, req.body.docType, req.body.number, req.body.validUntil || null])).rows[0];
      await audit(q, { req, action: 'license.add', targetType: 'license', targetId: r.id, after: { holder: req.body.holderName, type: req.body.docType } });
      return { id: r.id };
    }));
  app.post('/licenses/:id/review', { preHandler: perm('licenses', { noCooldown: true }), schema: { params: idParams, body: { type: 'object', required: ['decision', 'reason'], properties: { decision: { enum: ['approve', 'reject'] }, reason: str(500) } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const to = req.body.decision === 'approve' ? 'valid' : 'rejected';
      const cur = (await q.query('SELECT status FROM license_docs WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) throw new HttpError(404, 'not_found');
      await q.query('UPDATE license_docs SET status=$2, reviewed_by=$3, review_note=$4 WHERE id=$1', [req.params.id, to, req.auth.user.id, reason]);
      await audit(q, { req, action: 'license.review', targetType: 'license', targetId: req.params.id, before: { status: cur.status }, after: { status: to }, reason });
      return { ok: true };
    });
  });

  // ============ Экстренные действия (только владелец) ============
  // Откат касается только настроек платформы (фон, отключённые функции, режим обслуживания), а не данных пользователей.
  async function stateAt(at) {
    const { rows } = await db.query(`SELECT DISTINCT ON (key) key, value FROM settings_history WHERE changed_at <= $1 ORDER BY key, changed_at DESC, id DESC`, [at]);
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }
  // Откат одной строки безопасен только для независимых настроек из раздела экстренных действий.
  // Например, валюта подписки без таблицы plan_prices сделала бы цену неверной; такие параметры меняются только своими операциями.
  const ROLLBACK_KEYS = new Set(['theme', 'panel_bg', 'admin_panel_bg', 'panel_look', 'blur', 'dim', 'scrim', 'glint', 'row_speed', 'disabled_features', 'maintenance', 'platform']);
  async function rollbackDiff(at) {
    const then = await stateAt(at);
    const now = Object.fromEntries((await db.query('SELECT key, value FROM platform_settings')).rows.map((r) => [r.key, r.value]));
    const all = Object.keys(then).filter((k) => JSON.stringify(then[k]) !== JSON.stringify(now[k]));
    return { changes: all.filter((k) => ROLLBACK_KEYS.has(k)).map((k) => ({ key: k, from: now[k], to: then[k] })),
      excluded: all.filter((k) => !ROLLBACK_KEYS.has(k)) };
  }
  const atSchema = { type: 'string', format: 'date-time' };
  app.get('/emergency/rollback/preview', { preHandler: owner(), schema: { querystring: { type: 'object', required: ['at'], properties: { at: atSchema } } } }, async (req) => {
    if (new Date(req.query.at) > new Date()) throw new HttpError(400, 'bad_request');
    return { at: req.query.at, ...await rollbackDiff(req.query.at) };
  });
  app.post('/emergency/rollback', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', required: ['at', 'confirm', 'reason'], properties: { at: atSchema, confirm: { type: 'boolean' }, reason: str(500) } } } }, async (req) => {
    const reason = requireConfirm(req.body);
    if (new Date(req.body.at) > new Date()) throw new HttpError(400, 'bad_request');
    const { changes, excluded } = await rollbackDiff(req.body.at);
    if (!changes.length) return { ok: true, changed: 0, excluded };
    return tx(db, async (q) => {
      for (const c of changes) await q.query('UPDATE platform_settings SET value = $2, updated_by = $3, updated_at = now() WHERE key = $1', [c.key, JSON.stringify(c.to), req.auth.user.id]);
      await audit(q, { req, action: 'emergency.rollback', targetType: 'settings', targetId: req.body.at, before: Object.fromEntries(changes.map((c) => [c.key, c.from])), after: Object.fromEntries(changes.map((c) => [c.key, c.to])), reason });
      return { ok: true, changed: changes.length, excluded };
    });
  });
  app.get('/emergency/log', { preHandler: owner() }, async () =>
    describeAudit(db, (await db.query(`SELECT ${AUDIT_COLS} FROM ${AUDIT_FROM}
       WHERE a.action ~ '^(maintenance|platform|hk\\.post|emergency|admin\\.(suspend|revoke|restore)|recovery|broadcast|account\\.block|key\\.)' OR a.result <> 'ok' ORDER BY a.id DESC LIMIT 100`)).rows));
}

/** Защита от инъекции формул в Excel при выгрузке CSV. */
export function csvSafe(v) {
  const s = String(v ?? '').replace(/[\r\n;]+/g, ' ');
  return /^[=+\-@\t]/.test(s) ? `'${s}` : s;
}
