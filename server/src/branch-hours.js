// Часы работы филиалов: обычная неделя, перерывы и особые дни. Единственное место, где их читают и меняют.
// У основного филиала это график самого медцентра (doctor_schedules, doctor_schedule_days): его же видит и меняет общий вход.
// У остальных филиалов свои таблицы. Времени в чужом поясе здесь нет: день и часы местные для филиала.
import { DEFAULT_RULES, rulesOf } from './booking.js';

const DAY = `to_char(day, 'YYYY-MM-DD') AS day, off, ranges`;
const clear = (q, b, days) => (b.main ? q.query('DELETE FROM doctor_schedule_days WHERE user_id = $1 AND day = ANY($2::date[])', [b.clinic_id, days]) : q.query('DELETE FROM clinic_branch_days WHERE branch_id = $1 AND day = ANY($2::date[])', [b.id, days]));

/** Обычные часы. b: { id, clinic_id, main }. */
export async function weekOf(q, b) {
  const r = b.main ? await rulesOf(q, b.clinic_id) : (await q.query('SELECT week, breaks FROM clinic_branch_hours WHERE branch_id = $1', [b.id])).rows[0] || DEFAULT_RULES;
  return { week: r.week, breaks: r.breaks || [] };
}
/** Особые дни с from по to: [{ day, off, ranges }]. Без to: все с этого дня. */
export const daysOf = async (q, b, from, to = null) => (b.main
  ? await q.query(`SELECT ${DAY} FROM doctor_schedule_days WHERE user_id = $1 AND day >= $2 AND ($3::date IS NULL OR day <= $3) ORDER BY doctor_schedule_days.day`, [b.clinic_id, from, to])
  : await q.query(`SELECT ${DAY} FROM clinic_branch_days WHERE branch_id = $1 AND day >= $2 AND ($3::date IS NULL OR day <= $3) ORDER BY clinic_branch_days.day`, [b.id, from, to])).rows;

export async function saveWeek(q, b, { week, breaks }) {
  // Остальные правила графика медцентра (длина окна, на сколько дней вперёд) остаются как были.
  if (b.main) await q.query('INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2) ON CONFLICT (user_id) DO UPDATE SET rules = EXCLUDED.rules, updated_at = now()', [b.clinic_id, JSON.stringify({ ...await rulesOf(q, b.clinic_id), week, breaks })]);
  else await q.query('INSERT INTO clinic_branch_hours(branch_id, clinic_id, week, breaks) VALUES($1,$2,$3,$4) ON CONFLICT (branch_id) DO UPDATE SET week = EXCLUDED.week, breaks = EXCLUDED.breaks, updated_at = now()', [b.id, b.clinic_id, JSON.stringify(week), JSON.stringify(breaks)]);
}
/** Особый день. special: { off, ranges } или null, если день снова обычный. */
export async function saveDay(q, b, day, special) {
  await clear(q, b, [day]);
  if (!special) return;
  const v = [day, special.off, special.off ? null : JSON.stringify(special.ranges)];
  if (b.main) await q.query('INSERT INTO doctor_schedule_days(user_id, day, off, ranges) VALUES($1,$2,$3,$4)', [b.clinic_id, ...v]);
  else await q.query('INSERT INTO clinic_branch_days(branch_id, clinic_id, day, off, ranges) VALUES($1,$2,$3,$4,$5)', [b.id, b.clinic_id, ...v]);
}
/** Новый филиал начинает с часов основного, дальше у него свои. */
export async function copyHours(q, main, to, from) {
  await saveWeek(q, to, await weekOf(q, main));
  for (const d of await daysOf(q, main, from)) await saveDay(q, to, d.day, d);
}
