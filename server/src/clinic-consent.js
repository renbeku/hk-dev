// Разрешение пациента медцентру видеть дату рождения, пол и город из его аккаунта. Даёт его только сам пациент при записи, отзывает в «Конфиденциальности».
// До 16 лет разрешения не спрашиваем и данные не отдаём; если дата рождения неизвестна, тоже.
import { HttpError } from './lib.js';
import { TODAY_SQL } from './zone.js';

export const CONSENT = { type: 'object', required: ['version', 'lang'], additionalProperties: false, properties: { version: { type: 'string', format: 'date' }, lang: { enum: ['ru', 'en', 'hy'] } } };
/** Редакция документов из приложения: далёкой будущей быть не может. Два дня запаса: на часовой пояс и на редакцию, датированную завтрашним днём. */
export const validConsent = (c) => !!c && c.version <= new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
/** Условие SQL: аккаунту u уже есть 16 лет. */
export const ADULT = `u.birth <= ${TODAY_SQL} - interval '16 years'`;
/** Условие SQL: пациент u разрешил медцентру видеть данные аккаунта. clinic: выражение с id медцентра. */
export const SHARED = (clinic) => `(${ADULT} AND EXISTS (SELECT 1 FROM clinic_consents x WHERE x.user_id = u.id AND x.clinic_id = ${clinic} AND x.revoked_at IS NULL))`;

/** Разрешение вместе с записью: для какого медцентра человек поставил галочку. */
export const SHARE = { ...CONSENT, required: [...CONSENT.required, 'clinicId'], properties: { ...CONSENT.properties, clinicId: { type: 'string', format: 'uuid' } } };
/** Спросить ли разрешение при записи в этот медцентр. */
export const askShare = async (q, user, clinic) => (await q.query(`SELECT ${ADULT} AND NOT ${SHARED('$2')} AS ask FROM users u WHERE u.id = $1`, [user, clinic])).rows[0]?.ask === true;
export async function grantShare(q, user, clinic, c) {
  if (!validConsent(c)) throw new HttpError(400, 'consent_required');
  await q.query(`INSERT INTO clinic_consents(user_id, clinic_id, version, lang) SELECT u.id, $2, $3, $4 FROM users u WHERE u.id = $1 AND ${ADULT}
    ON CONFLICT (user_id, clinic_id) WHERE revoked_at IS NULL DO NOTHING`, [user, clinic, c.version, c.lang]);
}
