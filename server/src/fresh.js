// Свежее подтверждение личности пациента или врача: человек вошёл или подтвердил себя (routes/app-passkeys.js) не больше FRESH_MIN минут назад.
import { HttpError } from './lib.js';
import { mailEnabled } from './mail.js';
import { emailOf } from './mail-notify.js';

export const FRESH_MIN = 10;
export const isFresh = async ({ db }, req) => (await db.query('SELECT created_at > now() - make_interval(mins => $2) OR coalesce(stepup_until > now(), false) AS ok FROM sessions WHERE id = $1', [req.auth.session.id, FRESH_MIN])).rows[0]?.ok === true;
/** Чем человек может подтвердить себя. */
export async function waysOf({ db, cfg }, userId) {
  const u = (await db.query(`SELECT pw_hash IS NOT NULL AS pw, totp_secret IS NOT NULL AS twofa, EXISTS (SELECT 1 FROM app_credentials c WHERE c.user_id = users.id AND c.revoked_at IS NULL) AS passkey FROM users WHERE id = $1`, [userId])).rows[0];
  return { passkey: u.passkey, password: u.pw, mail: mailEnabled(cfg) && !!(await emailOf(db, cfg, userId)), twofa: u.twofa };
}
export async function needFresh(app, req) { if (!(await isFresh(app, req))) throw new HttpError(403, 'fresh_required', { ways: await waysOf(app, req.auth.user.id) }); }
/** Для действий, которые у людей с паролем подтверждаются иначе: без пароля нужно свежее подтверждение. Медцентра не касается. */
export async function freshIfNoPw(app, req) {
  if (!['patient', 'doctor'].includes(req.auth.user.role)) return;
  if (!(await app.db.query('SELECT 1 FROM users WHERE id = $1 AND pw_hash IS NOT NULL', [req.auth.user.id])).rowCount) await needFresh(app, req);
}
