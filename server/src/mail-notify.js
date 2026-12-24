// Письма людям на почту (в дополнение к уведомлениям в приложении и push).
// Какие письма: безопасность (смена и восстановление пароля, вход с нового устройства, смена почты),
// записи и отзывы (новая запись врачу, подтверждение и напоминание пациенту, новый отзыв, решения модерации),
// важные сообщения от HealKap. Адрес — копия почты, зашифрованная ключом сервера (users.email_owner_enc);
// у старых аккаунтов врачей и медцентров — из анкеты регистрации. Нет адреса или почта не настроена — письма нет.
// Отправка никогда не ломает основное действие: ошибки только в журнал сервера.
import { sendMail, mailEnabled } from './mail.js';
import { openServer } from './crypto.js';
import { requestEmail } from './request-email.js';
import { TZ } from './zone.js';

export const whenRu = (d, tz = TZ) => new Date(d).toLocaleString('ru-RU', { timeZone: tz, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Полный адрес пользователя или null. */
export async function emailOf(db, cfg, userId) {
  const r = (await db.query(`SELECT u.status, u.email_owner_enc, (SELECT rr.data->>'email' FROM registration_requests rr WHERE rr.user_id = u.id) AS reg
    FROM users u WHERE u.id = $1`, [userId])).rows[0];
  if (!r || r.status === 'deleted') return null;
  return openServer(r.email_owner_enc, cfg.hmacKey, 'users.email') || requestEmail(cfg, userId, r.reg);
}

const site = (cfg) => `https://${cfg.domain}/`;
const letter = (cfg, text) => `Здравствуйте!\n\n${text.trim()}\n\nHealKap · ${site(cfg)}\nЭто автоматическое письмо, отвечать на него не нужно.\n`;

/** Письмо одному пользователю. Не бросает исключений. */
export async function mailUser(app, userId, { subject, text }) {
  const { db, cfg } = app;
  if (!userId || !mailEnabled(cfg)) return false;
  try {
    const to = await emailOf(db, cfg, userId);
    if (!to) return false;
    await sendMail(cfg, { to, subject: 'HealKap: ' + subject, text: letter(cfg, text) });
    return true;
  } catch (e) { app.log.warn({ err: e.message, kind: subject }, 'mail failed'); return false; }
}
/** То же на явно указанный адрес (например, прежняя почта после смены). */
export async function mailAddress(app, to, { subject, text }) {
  if (!to || !mailEnabled(app.cfg)) return false;
  try { await sendMail(app.cfg, { to, subject: 'HealKap: ' + subject, text: letter(app.cfg, text) }); return true; }
  catch (e) { app.log.warn({ err: e.message }, 'mail failed'); return false; }
}
/** Письмо после ответа на запрос (не задерживает его). */
export const mailLater = (app, userId, m) => { if (mailEnabled(app.cfg)) setImmediate(() => mailUser(app, userId, m)); };

// Уведомления приложения, которые дублируются письмом: записи, отзывы, решения модерации, безопасность.
const MAIL_KINDS = new Set(['appt_new', 'appt_cancelled', 'appt_moved', 'appt_free', 'review_new', 'review_published', 'review_rejected',
  'registration_approved', 'registration_rejected', 'twofa_reset', 'account_unblocked', 'verified', 'diploma_approved', 'diploma_rejected',
  'workplace_invite', 'workplace_request', 'order_new', 'order_cancelled']);
export const mailForKind = (kind) => MAIL_KINDS.has(kind);

/** Важное сообщение от HealKap многим: по очереди, по 4 письма одновременно. */
export async function mailMany(app, ids, m) {
  if (!mailEnabled(app.cfg)) return 0;
  let i = 0, sent = 0;
  const worker = async () => { while (i < ids.length) { const id = ids[i++]; if (await mailUser(app, id, m)) sent++; } };
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
  return sent;
}

/** Напоминания пациентам о записи за сутки (вызывается раз в 10 минут). */
export async function remindTick(app) {
  const { db } = app;
  const r = (await db.query(`UPDATE appointments a SET reminded_at = now()
      WHERE a.status = 'confirmed' AND a.patient_id IS NOT NULL AND a.reminded_at IS NULL AND a.starts_at BETWEEN now() + interval '2 hours' AND now() + interval '24 hours'
      RETURNING a.patient_id, a.starts_at, a.service, (SELECT hk_pub_name(u.display_name, u.role) FROM users u WHERE u.id = a.doctor_id) AS doctor,
        coalesce((SELECT b.address FROM clinic_branches b WHERE b.id = a.branch_id AND NOT b.main), (SELECT p.address FROM profiles p WHERE p.user_id = coalesce(a.clinic_id, a.doctor_id))) AS address,
        coalesce((SELECT b.timezone FROM clinic_branches b WHERE b.id = a.branch_id), (SELECT c.timezone FROM clinics c WHERE c.user_id = coalesce(a.clinic_id, a.doctor_id))) AS tz`)).rows;
  for (const a of r) {
    await mailUser(app, a.patient_id, { subject: 'напоминание о записи',
      text: `Напоминаем: вы записаны к ${a.doctor} на ${whenRu(a.starts_at, a.tz || TZ)}.` + (a.service ? `\nУслуга: ${a.service}.` : '') + (a.address ? `\nАдрес: ${a.address}.` : '') +
        '\n\nЕсли планы изменились, отмените или перенесите запись в приложении: так время освободится для других.' });
  }
  return r.length;
}

/** «iPhone · Safari» по строке браузера (для письма о входе). */
export function deviceOf(ua = '') {
  const d = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'устройство';
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return b ? `${d} · ${b}` : d;
}

/** Вход в приложение с устройства, с которого этот человек раньше не входил: письмо «Новый вход». Первый вход (регистрация) — без письма. */
export async function mailIfNewDevice(app, req, userId) {
  if (!mailEnabled(app.cfg)) return;
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  const r = (await app.db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE user_agent = $2)::int AS same FROM sessions WHERE user_id = $1 AND kind = 'app'`, [userId, ua])).rows[0];
  if (!r.n || r.same) return;
  mailLater(app, userId, { subject: 'вход с нового устройства',
    text: `В ваш аккаунт вошли с нового устройства.\n\nУстройство: ${deviceOf(ua)}\nIP: ${req.ip}\nВремя: ${whenRu(new Date())}\n\n` +
      'Если это были вы, ничего делать не нужно.\nЕсли нет, сразу смените пароль в приложении (Настройки → Пароль и безопасность) и завершите другие сеансы.' });
}
