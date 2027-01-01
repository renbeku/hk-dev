// Время в часовом поясе: у платформы один (HK_TZ), у медцентра и его филиалов могут быть свои.
export const TZ = process.env.HK_TZ || 'Asia/Yerevan';
const cache = new Map();
const fmt = (tz) => {
  let f = cache.get(tz);
  if (!f) cache.set(tz, f = {
    day: new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }),
    parts: new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  });
  return f;
};
/** Пояс и сегодняшний день платформы для SQL: current_date считает день по поясу базы (обычно UTC). */
export const TZ_SQL = `'${TZ.replace(/'/g, "''")}'`;
export const TODAY_SQL = `(now() AT TIME ZONE ${TZ_SQL})::date`;
export const validZone = (tz) => { try { fmt(tz); return true; } catch { return false; } };
export const localDay = (d = new Date(), tz = TZ) => fmt(tz).day.format(d);
/** Время HH:MM в поясе. */
export const localTime = (d, tz = TZ) => fmt(tz).parts.format(new Date(d)).slice(-8, -3);
function offsetMin(d, tz) {
  const p = Object.fromEntries(fmt(tz).parts.formatToParts(d).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - d.getTime()) / 60000);
}
/** Момент времени: день YYYY-MM-DD и минуты от полуночи по местному времени. */
export function momentOf(day, m, tz = TZ) {
  const [y, mo, d] = day.split('-').map(Number), guess = Date.UTC(y, mo - 1, d, 0, m);
  // Второй проход нужен в сутки перевода часов: сдвиг берём в найденный момент, а не в приблизительный.
  const first = guess - offsetMin(new Date(guess), tz) * 60000;
  return new Date(guess - offsetMin(new Date(first), tz) * 60000);
}
export const addDays = (day, n) => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const dowOf = (day) => new Date(day + 'T00:00:00Z').getUTCDay();
export const toMin = (hm) => +hm.slice(0, 2) * 60 + +hm.slice(3);
export const hmOf = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
/** Local wall-clock time, or null when the requested minute does not exist (DST gap).
 * 24:00 means midnight of the following day. Ambiguous autumn times follow momentOf's existing policy.
 */
export function exactMomentOf(day, m, tz = TZ) {
  const at = momentOf(day, m, tz);
  const expectedDay = m === 1440 ? addDays(day, 1) : day;
  const expectedTime = m === 1440 ? '00:00' : hmOf(m);
  return localDay(at, tz) === expectedDay && localTime(at, tz) === expectedTime ? at : null;
}
export const validDay = (s) => { const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
/** Пояс графика аккаунта: у медцентра с кабинетом свой, у остальных общий. */
export const zoneOf = async (q, uid) => (await q.query('SELECT timezone FROM clinics WHERE user_id = $1', [uid])).rows[0]?.timezone || TZ;
