// Вид учреждения для пациентов: чем оно называется и где его филиалы (clinic/kinds.mjs).
import { KIND_NAME } from '../../clinic/kinds.mjs';
import { weekOf } from './branch-hours.js';

/** Вид учреждения аккаунта u: clinic, pharmacy, lab. У врача и пациента пусто. */
export const ORG = (u) => `(CASE WHEN ${u}.role = 'clinic' THEN coalesce((SELECT k.kind FROM clinics k WHERE k.user_id = ${u}.id), 'clinic') END)`;
/** Подпись под именем: у врача специальность, у учреждения его вид. */
export const orgName = (kind) => KIND_NAME[kind] || KIND_NAME.clinic;

const ALL_DAY = (w) => [0, 1, 2, 3, 4, 5, 6].every((d) => (w.week[d] || []).some(([a, b]) => a === '00:00' && b === '24:00')) && !w.breaks.length;
/** Филиалы аптеки или лаборатории для пациентов: в них приходят сами, поэтому нужны адрес, телефон и часы. У медцентра пусто: пациент видит филиал в записи. */
export async function publicBranches(q, id) {
  const rows = (await q.query(`SELECT b.id, b.clinic_id, b.main, b.name, b.duty, CASE WHEN b.main THEN coalesce(p.address, '') ELSE b.address END AS address, CASE WHEN b.main THEN coalesce(p.public_phone, '') ELSE b.phone END AS phone
    FROM clinic_branches b JOIN clinics c ON c.user_id = b.clinic_id AND c.kind <> 'clinic' LEFT JOIN profiles p ON p.user_id = b.clinic_id WHERE b.clinic_id = $1 AND b.archived_at IS NULL ORDER BY b.main DESC, b.number`, [id])).rows;
  const out = [];
  for (const b of rows) { const w = await weekOf(q, b); out.push({ name: b.name, main: b.main, address: b.address, phone: b.phone, duty: b.duty, allDay: ALL_DAY(w), week: w.week }); }
  return out;
}
