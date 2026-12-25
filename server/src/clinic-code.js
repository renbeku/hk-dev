// Код из приложения аутентификатора: второй способ входа сотрудника медцентра вместо Passkey.
// Код принимается только вместе с подключённым компьютером или открытым сеансом, сам по себе он ничего не открывает.
import QRCode from 'qrcode';
import { tx, HttpError } from './lib.js';
import { checkTotp, newSecret, openSecret, otpauthUri, sealSecret } from './totp.js';
import { clinicAudit } from './clinic.js';
import { notify } from './notify.js';

export const CODE = { type: 'string', pattern: '^\\d{6}$' };
/** Каждые TRIES неверных кодов подряд закрывают вход по коду, с каждым разом надолго: перебрать шесть цифр не успеть. */
const TRIES = 5, PAUSE = [15, 60, 24 * 60];

/** Чем сотрудник может подтвердить себя. */
export const waysOf = async (q, memberId) => (await q.query(
  `SELECT EXISTS (SELECT 1 FROM clinic_credentials WHERE member_id = $1 AND revoked_at IS NULL) AS passkey, EXISTS (SELECT 1 FROM clinic_codes WHERE member_id = $1) AS code`, [memberId])).rows[0];

/** Новый секрет для приложения. Включается, только когда человек введёт верный код. */
export async function newCode(cfg, account) {
  const secret = newSecret(), svg = await QRCode.toString(otpauthUri(secret, account), { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#000000', light: '#ffffff' } });
  return { sealed: sealSecret(secret, cfg.hmacKey), secret: secret.match(/.{4}/g).join(' '), qr: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') };
}
/** Первый код с новым секретом: приложение настроено верно. Прежний секрет, если был, перестаёт действовать. */
export async function saveCode(q, cfg, memberId, sealed, code) {
  const step = checkTotp(openSecret(sealed, cfg.hmacKey), code);
  if (step == null) throw new HttpError(400, 'bad_code');
  await q.query(`INSERT INTO clinic_codes(member_id, secret, last_step) VALUES($1,$2,$3)
    ON CONFLICT (member_id) DO UPDATE SET secret = EXCLUDED.secret, last_step = EXCLUDED.last_step, failures = 0, locked_until = NULL, created_at = now()`, [memberId, sealed, step]);
}

/** Проверить код сотрудника m. Каждый код действует один раз. action и device: что записать в историю при неудаче. */
export async function useCode(app, req, m, code, action, device) {
  const { db, cfg } = app;
  // Ошибку бросаем после транзакции: иначе вместе с ней откатился бы счёт неверных попыток.
  const err = await tx(db, async (q) => {
    const c = (await q.query('SELECT *, locked_until > now() AS locked FROM clinic_codes WHERE member_id = $1 FOR UPDATE', [m.id])).rows[0];
    if (!c) return [400, 'bad_code'];
    if (c.locked) return [429, 'code_locked'];
    const secret = openSecret(c.secret, cfg.hmacKey), step = checkTotp(secret, code, Number(c.last_step));
    if (step != null) { await q.query('UPDATE clinic_codes SET last_step = $2, failures = 0, locked_until = NULL WHERE member_id = $1', [m.id, step]); return null; }
    if (checkTotp(secret, code) != null) return [409, 'code_used'];
    const n = c.failures + 1, round = Math.floor(n / TRIES), lock = n % TRIES === 0;
    await q.query('UPDATE clinic_codes SET failures = $2, locked_until = CASE WHEN $3 THEN now() + make_interval(mins => $4) ELSE locked_until END WHERE member_id = $1', [m.id, n, lock, PAUSE[Math.min(Math.max(round, 1), PAUSE.length) - 1]]);
    await clinicAudit(q, { req, member: m, device, action: lock ? 'code.locked' : action, result: 'failed' });
    if (!lock) return [400, 'bad_code'];
    await notify(q, app, m.clinic_id, { kind: 'clinic_login', title: 'Вход по коду закрыт на время', body: [m.full_name, (device || req.auth?.device)?.name].filter(Boolean).join(', '), open: 'devices' });
    return [429, 'code_locked'];
  });
  if (err) throw new HttpError(...err);
}
