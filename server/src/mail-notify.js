// Письма людям на почту (в дополнение к уведомлениям в приложении и push).
// Какие письма: безопасность (смена и восстановление пароля, вход с нового устройства, смена почты),
// записи и отзывы (новая запись врачу, подтверждение и напоминание пациенту, новый отзыв, решения модерации),
// важные сообщения от HealKap. Адрес — копия почты, зашифрованная ключом сервера (users.email_owner_enc);
// у старых аккаунтов врачей и медцентров — из анкеты регистрации. Нет адреса или почта не настроена — письма нет.
// Отправка никогда не ломает основное действие: ошибки только в журнал сервера.
import { afterCommit } from './lib.js';
import { sendMail, mailEnabled } from './mail.js';
import { openServer } from './crypto.js';
import { requestEmail } from './request-email.js';
import { TZ } from './zone.js';
import { userLang } from './lang.js';
import { MAIL } from './mail-texts.js';

/** Полный адрес пользователя или null. */
export async function emailOf(db, cfg, userId) {
  const r = (await db.query(`SELECT u.status, u.email_owner_enc, (SELECT rr.data->>'email' FROM registration_requests rr WHERE rr.user_id = u.id) AS reg
    FROM users u WHERE u.id = $1`, [userId])).rows[0];
  if (!r || r.status === 'deleted') return null;
  return openServer(r.email_owner_enc, cfg.hmacKey, 'users.email') || requestEmail(cfg, userId, r.reg);
}

const site = (cfg) => `https://${cfg.domain}/`;
const letter = (cfg, text, lang) => MAIL[lang].letter(text.trim(), site(cfg));

/** Отправка одному пользователю: 'sent', 'none' (писать некуда, повторять незачем) или 'fail' (временный сбой). Не бросает исключений. */
async function deliver(app, userId, write) {
  const { db, cfg } = app;
  let subject;
  if (!userId || !mailEnabled(cfg)) return 'none';
  try {
    const to = await emailOf(db, cfg, userId);
    if (!to) return 'none';
    const lang = await userLang(db, userId), m = write(lang);
    subject = m.subject;
    await sendMail(cfg, { to, subject: 'HealKap: ' + subject, text: letter(cfg, m.text, lang) });
    return 'sent';
  } catch (e) { app.log.warn({ err: e.message, kind: subject }, 'mail failed'); return 'fail'; }
}
/** Письмо одному пользователю на его языке: write(язык) => { subject, text } (mail-texts.js). Не бросает исключений. */
export const mailUser = async (app, userId, write) => (await deliver(app, userId, write)) === 'sent';
/** То же на явно указанный адрес (например, прежняя почта после смены). */
export async function mailAddress(app, to, { subject, text }, lang = 'ru') {
  if (!to || !mailEnabled(app.cfg)) return false;
  try { await sendMail(app.cfg, { to, subject: 'HealKap: ' + subject, text: letter(app.cfg, text, lang) }); return true; }
  catch (e) { app.log.warn({ err: e.message }, 'mail failed'); return false; }
}
/** Письмо после сохранения операции (q: соединение транзакции или пул). Ответ на запрос не задерживает. */
export const mailLater = (q, app, userId, m) => { if (mailEnabled(app.cfg)) afterCommit(q, () => mailUser(app, userId, m)); };

// Уведомления приложения, которые дублируются письмом: записи, отзывы, решения модерации, безопасность.
const MAIL_KINDS = new Set(['appt_new', 'appt_cancelled', 'appt_moved', 'appt_free', 'appt_paused', 'appt_resumed', 'review_new', 'review_published', 'review_rejected',
  'registration_approved', 'registration_rejected', 'twofa_reset', 'account_e2ee_reset', 'account_e2ee_cut', 'account_unblocked', 'verified', 'diploma_approved', 'diploma_rejected',
  'workplace_invite', 'workplace_request', 'order_new', 'order_cancelled', 'result_ready']);
export const mailForKind = (kind) => MAIL_KINDS.has(kind);

/** Важное сообщение от HealKap многим: по очереди, по 4 письма одновременно. */
export async function mailMany(app, ids, m) {
  if (!mailEnabled(app.cfg)) return 0;
  let i = 0, sent = 0;
  const worker = async () => { while (i < ids.length) { const id = ids[i++]; if (await mailUser(app, id, m)) sent++; } };
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
  return sent;
}

/**
 * Напоминания пациентам о записи за сутки (вызывается раз в 10 минут). Возвращает, сколько писем ушло.
 * Записи берутся по одной прямо перед отправкой: отменённая уже не попадёт, у перенесённой будет новое время.
 * remind_next_at: до этого времени запись никто больше не берёт (её отправляют или ждём следующей попытки), remind_tries: сколько попыток было.
 * reminded_at ставится только после отправки. Сбой почты повторяем с растущей паузой (от 20 минут до 2 часов) до начала приёма; нет почты или адреса нет: сразу готово.
 */
export async function remindTick(app) {
  const { db } = app;
  if (!mailEnabled(app.cfg)) return 0;
  let sent = 0;
  for (let failed = 0; failed < 3;) {   // три сбоя подряд: почта не отвечает, остальные подождут следующего раза
    const a = (await db.query(`UPDATE appointments a SET remind_tries = a.remind_tries + 1, remind_next_at = now() + least(120, 10 * 2 ^ least(a.remind_tries + 1, 5)) * interval '1 minute'
      WHERE a.id = (SELECT n.id FROM appointments n WHERE n.status = 'confirmed' AND n.patient_id IS NOT NULL AND n.reminded_at IS NULL AND (n.remind_next_at IS NULL OR n.remind_next_at <= now())
          AND n.starts_at > now() + CASE WHEN n.remind_tries = 0 THEN interval '2 hours' ELSE interval '0' END AND n.starts_at <= now() + interval '24 hours'
          AND EXISTS (SELECT 1 FROM users d WHERE d.id = n.doctor_id AND d.status = 'active')   -- врач заблокирован: пациента уже предупредили
        ORDER BY n.starts_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING a.id, a.patient_id, a.starts_at, a.service, a.doctor_id = a.clinic_id AS lab, (SELECT hk_pub_name(u.display_name, u.role) FROM users u WHERE u.id = a.doctor_id) AS doctor,
        coalesce((SELECT b.address FROM clinic_branches b WHERE b.id = a.branch_id AND NOT b.main), (SELECT p.address FROM profiles p WHERE p.user_id = coalesce(a.clinic_id, a.doctor_id))) AS address,
        coalesce((SELECT b.timezone FROM clinic_branches b WHERE b.id = a.branch_id), (SELECT c.timezone FROM clinics c WHERE c.user_id = coalesce(a.clinic_id, a.doctor_id))) AS tz`)).rows[0];
    if (!a) break;
    const res = await deliver(app, a.patient_id, (lang) => MAIL[lang].remind({ ...a, at: a.starts_at, tz: a.tz || TZ }));
    if (res === 'fail') { failed++; continue; }
    failed = 0;
    if (res === 'sent') sent++;
    await db.query(`UPDATE appointments SET reminded_at = now() WHERE id = $1 AND date_trunc('milliseconds', starts_at) = $2`, [a.id, a.starts_at]);   // пока письмо шло, запись перенесли: о новом времени напомним ещё раз
  }
  return sent;
}

/** «iPhone · Safari» по строке браузера (для письма о входе). Неизвестное устройство: пустая строка. */
export function deviceOf(ua = '') {
  const d = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [d, b].filter(Boolean).join(' · ');
}

/** Вход в приложение с устройства, с которого этот человек раньше не входил: письмо «Новый вход». Первый вход (регистрация) — без письма. */
export async function mailIfNewDevice(app, req, userId) {
  if (!mailEnabled(app.cfg)) return;
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  const r = (await app.db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE user_agent = $2)::int AS same FROM sessions WHERE user_id = $1 AND kind = 'app'`, [userId, ua])).rows[0];
  if (!r.n || r.same) return;
  mailLater(app.db, app, userId, (lang) => MAIL[lang].newDevice({ device: deviceOf(ua), ip: req.ip }));
}
