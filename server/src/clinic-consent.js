// Разрешение пациента медцентру видеть дату рождения, пол и город из его аккаунта. Даёт его только сам пациент при записи, отзывает в «Конфиденциальности».
// До 16 лет разрешения не спрашиваем и данные не отдаём; если дата рождения неизвестна, тоже.
import { readFileSync } from 'node:fs';
import { HttpError } from './lib.js';
import { TODAY_SQL } from './zone.js';

export const CONSENT = { type: 'object', required: ['version', 'lang'], additionalProperties: false, properties: { version: { type: 'string', format: 'date' }, lang: { enum: ['ru', 'en', 'hy'] } } };
/** Действующая редакция документов: та, что лежит рядом с сервером и показывается в приложении. */
const EDITION = readFileSync(new URL('../../legal.js', import.meta.url), 'utf8').match(/const VERSION = '([\d-]+)'/)[1];
/** Все редакции, которые выходили с тех пор, как приложение присылает согласие. Новую добавлять вместе с VERSION в legal.js (сверяет test/consent.test.js). */
export const EDITIONS = ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09'];
/** Редакция из приложения: действующая или одна из прежних (приложение могло быть открыто давно). */
export const validConsent = (c) => !!c && (c.version === EDITION || EDITIONS.includes(c.version));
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
