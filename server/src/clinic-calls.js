// Звонки в медцентр, аптеку и лабораторию: их слышат владелец и сотрудники, которым он включил «Звонки и сообщения от пациентов», и общий вход.
// Место (seat) это один человек: у сотрудника все его окна вместе, у общего входа каждый сеанс отдельно. Занят бывает человек, а не всё учреждение.
import { clinicAudit } from './clinic.js';
import { entitlements } from './routes/billing.js';

const LISTEN_SEC = 20;   // кабинет спрашивает о звонках раз в 3 секунды; если молчит дольше, он закрыт
export const seatOf = (auth) => auth.member?.id || auth.session.id;
export const isOrg = async (q, id) => (await q.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'clinic'`, [id])).rowCount > 0;

/** Это рабочее место открыто и услышит звонок. */
export const heard = (q, auth) => q.query(`UPDATE sessions SET calls_seen_at = now() WHERE id = $1 AND (calls_seen_at IS NULL OR calls_seen_at < now() - interval '5 seconds')`, [auth.session.id]);
/** Чем занят человек: говорит (сам ответил) или звонит и говорит (сам позвонил). seat это место, k это звонок. */
const taken = (org, seat) => `((k.callee_id = ${org} AND k.status = 'active' AND coalesce(k.answered_member, k.answered_session) = ${seat}) OR (k.caller_id = ${org} AND k.status <> 'ended' AND coalesce(k.caller_member, k.caller_session) = ${seat}))`;
/** Говорит ли этот человек сейчас. */
export const talking = async (q, org, seat) => (await q.query(`SELECT 1 FROM chat_calls k WHERE ${taken('$1', '$2')}`, [org, seat])).rowCount > 0;

/** Кто слышит звонок: все открытые места и сколько из них свободны. declined: кто уже отклонил. */
export async function seats(q, org, declined = []) {
  const r = (await q.query(`WITH s AS (SELECT DISTINCT coalesce(member_id, id) AS seat FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() AND calls_seen_at > now() - make_interval(secs => ${LISTEN_SEC}))
    SELECT count(*)::int AS open, count(*) FILTER (WHERE seat <> ALL($2::uuid[]) AND NOT EXISTS (SELECT 1 FROM chat_calls k WHERE ${taken('$1', 'seat')}))::int AS free FROM s`, [org, declined])).rows[0];
  return r;
}
/** Почему звонок в учреждение не начнётся: nobody (никто не слушает или тариф без переписки), busy (все говорят). null: можно звонить. */
export async function cannotRing(q, org) {
  const e = await entitlements(q, org);
  if (e.features['chat.reply'] === false || e.disabledByPlatform.includes('chat.reply')) return 'nobody';
  const s = await seats(q, org);
  return !s.open ? 'nobody' : !s.free ? 'busy' : null;
}
/** Телефоны учреждения для пациента, который не дозвонился: сначала филиал, куда он записан, потом основной. Одинаковые номера один раз. */
export async function phonesOf(q, org, patient) {
  const rows = (await q.query(`SELECT b.name, CASE WHEN b.main THEN coalesce(p.public_phone, '') ELSE b.phone END AS phone
      FROM clinic_branches b LEFT JOIN profiles p ON p.user_id = b.clinic_id WHERE b.clinic_id = $1 AND b.archived_at IS NULL
      ORDER BY b.id = (SELECT a.branch_id FROM appointments a WHERE a.clinic_id = $1 AND a.patient_id = $2 AND a.branch_id IS NOT NULL ORDER BY a.starts_at DESC LIMIT 1) DESC NULLS LAST, b.main DESC, b.number`, [org, patient])).rows;
  if (!rows.length) rows.push(...(await q.query('SELECT \'\' AS name, public_phone AS phone FROM profiles WHERE user_id = $1', [org])).rows);
  const seen = new Set(), out = rows.filter((r) => r.phone && !seen.has(r.phone) && seen.add(r.phone));
  return out.length > 1 ? out : out.map((r) => ({ ...r, name: '' }));
}
/** Звонок в журнал учреждения: кто говорил, с кем и сколько; пропущенный тоже. out: позвонило само учреждение. Видит только владелец. Содержания разговора нет.
 * Вместо имени пациента его номер: журнал не меняется, а имя должно исчезнуть вместе с аккаунтом. Не учреждению звонили: ничего не пишем. */
export async function logCall(q, { org, patient, video, member = null, seconds, why, out = false }) {
  if (!(await q.query('SELECT 1 FROM clinics WHERE user_id = $1', [org])).rowCount) return;
  const m = member && (await q.query('SELECT id, clinic_id, full_name, role, post FROM clinic_members WHERE id = $1', [member])).rows[0];
  await clinicAudit(q, { clinicId: org, member: m || { id: null, full_name: '', role: '' }, action: out ? 'call.out' : seconds === null ? 'call.missed' : 'call.answered', after: { patient, video: !!video, ...(seconds === null ? { why: out ? 'out_' + why : why } : { seconds }) } });
}
