// Результаты анализов: общее для кабинета лаборатории и приложения пациента. Файл шифрует компьютер лаборатории (clinic/result-keys.mjs), здесь только шифр.
// Включает супер админ в панели, по умолчанию выключено. Разрешение даёт сам пациент, каждой лаборатории отдельно.
import { HttpError } from './lib.js';
import { ADULT, validConsent } from './clinic-consent.js';

export const MAX_MB = 15, MAX_FILES = 10, MONTHS = 12;
export const resultsOn = async (q) => (await q.query(`SELECT value->>'enabled' = 'true' AS on FROM platform_settings WHERE key = 'lab_results'`)).rows[0]?.on === true;

/** Условие SQL: пациент user разрешил лаборатории lab присылать результаты. До 16 лет и без даты рождения разрешения не бывает. */
export const ALLOWED_BY = (user, lab) => `EXISTS (SELECT 1 FROM lab_result_consents x JOIN users u ON u.id = x.user_id WHERE x.user_id = ${user} AND x.lab_id = ${lab} AND x.revoked_at IS NULL AND ${ADULT})`;
/** Спросить ли разрешение: функция включена, человеку есть 16 лет и он ещё не разрешал. */
export const askResults = async (q, user, lab) => (await resultsOn(q)) && (await q.query(`SELECT ${ADULT} AND NOT ${ALLOWED_BY('u.id', '$2')} AS ask FROM users u WHERE u.id = $1`, [user, lab])).rows[0]?.ask === true;
export async function grantResults(q, user, lab, c) {
  if (!validConsent(c)) throw new HttpError(400, 'consent_required');
  if (!(await resultsOn(q))) throw new HttpError(409, 'results_off');
  if (!(await q.query(`SELECT 1 FROM clinics c JOIN users l ON l.id = c.user_id AND l.status = 'active' WHERE c.user_id = $1 AND c.kind = 'lab'`, [lab])).rowCount) throw new HttpError(404, 'not_found');
  if (!(await q.query(`SELECT 1 FROM users u WHERE u.id = $1 AND u.role = 'patient' AND ${ADULT}`, [user])).rowCount) throw new HttpError(403, 'adults_only');
  await q.query('INSERT INTO lab_result_consents(user_id, lab_id, version, lang) VALUES($1,$2,$3,$4) ON CONFLICT (user_id, lab_id) WHERE revoked_at IS NULL DO NOTHING', [user, lab, c.version, c.lang]);
}

/** Ключ аккаунта и подписанные смены ключа: их проверяет тот, кто спрашивает. */
export async function accountKey(q, id) {
  const key = (await q.query('SELECT enc_pub AS "encPub", sig_pub AS "sigPub" FROM e2ee_keys WHERE user_id = $1', [id])).rows[0] || null;
  const chain = key ? (await q.query(`SELECT old_enc AS "oldEnc", old_sig AS "oldSig", new_enc AS "newEnc", new_sig AS "newSig", proof FROM (SELECT * FROM e2ee_rotations WHERE user_id = $1 ORDER BY id DESC LIMIT 50) r ORDER BY id`, [id])).rows : [];
  return { key, chain };
}

/** То, что подписано под списком ключей результатов. Тот же текст, что RES.keys в e2ee.js. */
export const keysText = (lab, st) => ['hk-res', 'keys', lab, st.signer, st.n, st.keys.map((k) => [k.n, k.sig, k.copy].join(':')).join(','), [...st.members].sort().join(',')].join('|');

export const ROW = `r.id, r.lab_id, r.lab_name, r.patient_id, r.appt_id, r.tests, r.v, r.prev, r.n, r.at, r.env, r.hash, r.sig, r.size, r.created_at, r.opened_at, r.stop, (SELECT z.id FROM lab_results z WHERE z.prev = r.id AND z.stop IS NULL) AS next`;
/** Строка результата в том виде, в каком её подписали. */
export const rowOut = (r) => ({ id: r.id, lab: r.lab_id, appt: r.appt_id, tests: r.tests, v: r.v, prev: r.prev, n: r.n, at: r.at.toISOString(), env: r.env, hash: r.hash, sig: r.sig, size: r.size, createdAt: r.created_at, openedAt: r.opened_at, stop: r.stop, next: r.next });

/** Раз в час: через 12 месяцев ключ лаборатории к файлу стирается; то, что не нужно уже никому, удаляется целиком. */
export async function purgeResults(db) {
  await db.query(`UPDATE lab_results SET lk = NULL, ln = NULL WHERE lk IS NOT NULL AND created_at < now() - interval '${MONTHS} months'`);
  await db.query('DELETE FROM lab_results WHERE hidden_at IS NOT NULL AND lk IS NULL');
}
