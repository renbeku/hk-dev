// Запись к врачу медцентра: общие правила. Ими пользуются записи (routes/clinic-appts.js) и смены (routes/clinic-branches.js).
import { HttpError } from './lib.js';
import { sealStr, openStr } from './filekey.js';
import { openShifts } from './clinic-hours.js';
import { labFull } from './lab-book.js';
import { localDay, localTime, momentOf, toMin } from './zone.js';

/** Пациент через медцентр записывается только на консультацию, и она всегда длится полчаса. Услугу и длительность дальше меняет медцентр. */
export const CONSULT = { service: 'Консультация', minutes: 30 };

/** Записи, которые занимают время врача и кабинета. */
export const ACTIVE = ['new', 'pending', 'confirmed', 'arrived', 'started'];
export const ACTIVE_SQL = `('${ACTIVE.join("','")}')`;

/** Запись, которую создал сам пациент (или HealKap), а медцентр ещё не подтвердил. Время она держит, но врачу её пока не показываем. a: строка appointments. */
export const unconfirmed = (a) => !!a.clinic_id && !a.member_id && ['new', 'pending'].includes(a.status);

/** SQL: врач (аккаунт u) недоступен: аккаунт не работает или HealKap закрыл ему доступ. Записать к нему и поставить ему смену нельзя, его записи переносят или отменяют. */
export const AWAY = (u) => `(${u}.status IN ('suspended','deleted','revoked') OR NOT ${u}.is_open)`;
export async function notAway(q, doctorId) {
  if ((await q.query(`SELECT 1 FROM users u WHERE u.id = $1 AND ${AWAY('u')}`, [doctorId])).rowCount) throw new HttpError(409, 'doctor_away');
}

const seal = (cfg, s, aad) => { if (!s) return null; if (!cfg.fileKey) throw new HttpError(503, 'file_key_missing'); return sealStr(cfg.fileKey, s, aad); };
const open = (cfg, s, aad) => { if (!s || !cfg.fileKey) return ''; try { return openStr(cfg.fileKey, s, aad); } catch { return ''; } };
export const secret = (cfg) => ({ seal: (s, aad) => seal(cfg, s, aad), open: (s, aad) => open(cfg, s, aad) });

/** Строка истории записи. reason хранится зашифрованной. */
export const apptLog = (q, cfg, id, { who, action, before, after, reason }) => q.query(
  'INSERT INTO clinic_appt_log(appt_id, who, action, before, after, reason_enc) VALUES($1,$2,$3,$4,$5,$6)',
  [id, who, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, seal(cfg, reason, `appt_reason|${id}`)]);

/**
 * Замки на время врачей и пациентов из приложения. Порядок один для всех: сначала медцентры, затем врачи, и только потом строки записей и людей.
 * Иначе два действия ждали бы друг друга.
 */
export async function lockAppts(q, clinics = [], doctors = []) {
  for (const [p, list] of [['clinic:', clinics], ['appt:', doctors]]) for (const id of [...new Set(list.filter(Boolean))].sort()) await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [p + id]);
}
/** То же для одной записи по её id. Пациент тоже под замком: перенос не должен разойтись с его новой записью. */
export async function lockAppt(q, id) {
  const a = (await q.query('SELECT clinic_id, doctor_id, patient_id FROM appointments WHERE id = $1', [id])).rows[0];
  if (a) await lockAppts(q, [a.clinic_id], [a.doctor_id, a.patient_id]);
}

/** Рабочее время врача в филиале вокруг момента: смены без дней отсутствия, соседние склеены. */
async function working(q, { clinic, doctor, branch, tz, day }) {
  const rows = (await q.query(`SELECT to_char(s.day, 'YYYY-MM-DD') AS day, s.from_min, s.to_min FROM clinic_shifts s
     WHERE s.clinic_id = $1 AND s.doctor_id = $2 AND s.branch_id = $3 AND s.day BETWEEN $4::date - 1 AND $4::date + 1
       AND NOT EXISTS (SELECT 1 FROM clinic_absences a WHERE a.clinic_id = s.clinic_id AND a.doctor_id = s.doctor_id AND s.day BETWEEN a.from_day AND a.to_day)`, [clinic, doctor, branch, day])).rows;
  const list = rows.map((s) => [+momentOf(s.day, s.from_min, tz), +momentOf(s.day, s.to_min, tz)]).sort((x, y) => x[0] - y[0]), out = [];
  for (const [a, b] of list) { const last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
}

/** Закрыт ли кабинет в это время: с какого и до какого момента. */
const closedAt = async (q, room, at, minutes) => (await q.query('SELECT starts_at, ends_at FROM clinic_room_blocks WHERE room_id = $1 AND starts_at < $3 AND ends_at > $2 ORDER BY starts_at LIMIT 1', [room, new Date(at), new Date(+at + minutes * 60000)])).rows[0];

/** Почему это время занять нельзя: врач не работает, занят, занят или закрыт кабинет. null, если можно. */
export async function blocked(q, { clinic, doctor, branch, tz, day, room, at, minutes, except = null, firm = false }) {
  const a = +at, b = a + minutes * 60000;
  if (doctor === clinic) return (await labFull(q, { branch, at, minutes, except, firm })) ? 'lab_full' : room && (await closedAt(q, room, at, minutes)) ? 'room_busy' : null;   // лаборатория: врача нет, считаем места
  if (!(await working(q, { clinic, doctor, branch, tz, day })).some(([x, y]) => x <= a && b <= y)) return 'out_of_shift';
  // Учитываются все записи врача, в том числе из приложения и из других медцентров: чья это запись, не раскрываем.
  const hit = (await q.query(`SELECT bool_or(doctor_id = $1) AS doctor FROM appointments
     WHERE status IN ${ACTIVE_SQL} AND (doctor_id = $1 OR room_id = $2) AND ($3::uuid IS NULL OR id <> $3)
       AND starts_at < $5 AND starts_at > $4::timestamptz - interval '1 day' AND starts_at + make_interval(mins => minutes) > $4`, [doctor, room, except, new Date(a), new Date(b)])).rows[0];
  if (hit.doctor !== null) return hit.doctor ? 'doctor_busy' : 'room_busy';
  return room && (await closedAt(q, room, at, minutes)) ? 'room_busy' : null;
}

/** Когда врач занят другой записью: с какого по какое время. Чья она, не раскрываем. null, если свободен. */
export async function doctorHeld(q, { doctor, tz, at, minutes, except = null }) {
  const x = (await q.query(`SELECT min(starts_at) AS a, max(starts_at + make_interval(mins => minutes)) AS b FROM appointments WHERE status IN ${ACTIVE_SQL} AND doctor_id = $1 AND ($2::uuid IS NULL OR id <> $2)
      AND starts_at < $4 AND starts_at > $3::timestamptz - interval '1 day' AND starts_at + make_interval(mins => minutes) > $3`, [doctor, except, new Date(at), new Date(+at + minutes * 60000)])).rows[0];
  return x.a && { from: localTime(x.a, tz), to: localTime(x.b, tz) };
}

/** Кем занят кабинет: он закрыт, в нём запись к другому врачу или его часы приёма. null, если свободен. */
export async function roomHeld(q, { clinic, doctor, branch, tz, room, at, minutes, except = null }) {
  if (!room) return null;
  const a = +at, b = a + minutes * 60000, shut = await closedAt(q, room, at, minutes);
  if (shut) {   // закрыт на несколько дней: показываем часть, которая приходится на этот день
    const day = localDay(at, tz), min = (d, edge) => (localDay(d, tz) === day ? toMin(localTime(d, tz)) : edge);
    return { closed: true, branch_id: branch, from_min: min(shut.starts_at, 0), to_min: min(shut.ends_at, 1440) };
  }
  const x = (await q.query(`SELECT doctor_id, starts_at, minutes FROM appointments WHERE status IN ${ACTIVE_SQL} AND room_id = $1 AND doctor_id <> $2 AND ($3::uuid IS NULL OR id <> $3)
      AND starts_at < $5 AND starts_at > $4::timestamptz - interval '1 day' AND starts_at + make_interval(mins => minutes) > $4 ORDER BY starts_at LIMIT 1`, [room, doctor, except, new Date(a), new Date(b)])).rows[0];
  if (x) { const from = toMin(localTime(x.starts_at, tz)); return { doctor_id: x.doctor_id, branch_id: branch, from_min: from, to_min: (from + x.minutes) % 1440 || 1440 }; }
  const list = (await q.query(`SELECT s.doctor_id, s.branch_id, to_char(s.day, 'YYYY-MM-DD') AS day, s.from_min, s.to_min FROM clinic_shifts s WHERE s.clinic_id = $1 AND s.room_id = $2 AND s.doctor_id <> $3
      AND s.day BETWEEN $4::date - 1 AND $4::date + 1 AND NOT EXISTS (SELECT 1 FROM clinic_absences z WHERE z.clinic_id = s.clinic_id AND z.doctor_id = s.doctor_id AND s.day BETWEEN z.from_day AND z.to_day)`, [clinic, room, doctor, localDay(at, tz)])).rows;
  return list.find((s) => +momentOf(s.day, s.from_min, tz) < b && a < +momentOf(s.day, s.to_min, tz)) || null;
}

/**
 * Свободный кабинет филиала для врача: сначала кабинет его смены, а если он занят или закрыт, любой другой. Нужный кабинет сотрудник выбирает при подтверждении.
 * Возвращает pick(shift, at, ms): id кабинета, null, если в филиале их нет, и undefined, если все заняты.
 */
export async function roomPicker(q, doctor, shifts, except = null) {
  const branches = [...new Set(shifts.map((s) => s.branch_id))]; if (!branches.length) return () => null;
  const rooms = (await q.query('SELECT id, branch_id FROM clinic_rooms WHERE branch_id = ANY($1) AND archived_at IS NULL ORDER BY name, id', [branches])).rows, ids = [...new Set([...rooms.map((r) => r.id), ...shifts.map((s) => s.room_id).filter(Boolean)])];
  const from = new Date(Math.min(...shifts.map((s) => s.a))), to = new Date(Math.max(...shifts.map((s) => s.b))), held = new Map(ids.map((id) => [id, []]));
  const add = (rows) => { for (const x of rows) held.get(x.room_id).push([+x.a, +x.b]); };
  add((await q.query(`SELECT room_id, starts_at AS a, starts_at + make_interval(mins => minutes) AS b FROM appointments WHERE room_id = ANY($1) AND status IN ${ACTIVE_SQL} AND starts_at > $2::timestamptz - interval '1 day' AND starts_at < $3 AND ($4::uuid IS NULL OR id <> $4)`, [ids, from, to, except])).rows);
  add((await q.query('SELECT room_id, starts_at AS a, ends_at AS b FROM clinic_room_blocks WHERE room_id = ANY($1) AND starts_at < $3 AND ends_at > $2', [ids, from, to])).rows);
  add((await q.query(`SELECT s.room_id, to_char(s.day, 'YYYY-MM-DD') AS day, s.from_min, s.to_min, coalesce(b.timezone, c.timezone) AS tz FROM clinic_shifts s JOIN clinic_branches b ON b.id = s.branch_id JOIN clinics c ON c.user_id = s.clinic_id
     WHERE s.room_id = ANY($1) AND s.doctor_id <> $2 AND s.day BETWEEN $3::date - 1 AND $4::date + 1 AND NOT EXISTS (SELECT 1 FROM clinic_absences z WHERE z.clinic_id = s.clinic_id AND z.doctor_id = s.doctor_id AND s.day BETWEEN z.from_day AND z.to_day)`, [ids, doctor, from, to])).rows
    .map((s) => ({ room_id: s.room_id, a: momentOf(s.day, s.from_min, s.tz), b: momentOf(s.day, s.to_min, s.tz) })));
  const free = (id, at, ms) => !held.get(id).some(([a, b]) => a < at + ms && at < b);
  return (s, at, ms) => {
    if (s.room_id ? free(s.room_id, at, ms) : !rooms.some((r) => r.branch_id === s.branch_id)) return s.room_id;
    return rooms.find((r) => r.branch_id === s.branch_id && free(r.id, at, ms))?.id;
  };
}

/** Будущие записи врача, которые больше не попадают в его смены (после правки или удаления смены). */
export async function stranded(q, { clinic, doctor, branch, tz, day }) {
  const list = (await q.query(`SELECT starts_at, minutes FROM appointments WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND status IN ${ACTIVE_SQL} AND starts_at + make_interval(mins => minutes) > now()
     AND starts_at >= $4 AND starts_at < $5`, [clinic, doctor, branch, momentOf(day, 0, tz), momentOf(day, 1440, tz)])).rows;
  if (!list.length) return 0;
  const work = await working(q, { clinic, doctor, branch, tz, day });
  return list.filter((x) => !work.some(([a, b]) => a <= +x.starts_at && +x.starts_at + x.minutes * 60000 <= b)).length;
}

/**
 * Где принимает врач: медцентры, к которым он подключён. Без них к врачу не записаться.
 * cabinet: у медцентра есть кабинет, время врача в нём задают смены. Иначе работает личный график врача.
 */
export const placesOf = async (q, doctor) => (await q.query(`SELECT u.id, u.display_name AS name, c.user_id IS NOT NULL AS cabinet
    FROM clinic_staff s JOIN users u ON u.id = s.clinic_id AND u.status = 'active' AND u.role = 'clinic' LEFT JOIN clinics c ON c.user_id = u.id
   WHERE s.doctor_id = $1 AND (c.user_id IS NULL OR c.status = 'active') ORDER BY c.user_id IS NOT NULL, u.display_name, u.id`, [doctor])).rows;

/** Где это: филиал, если их несколько, и адрес. b: строка clinic_branches. */
export const PLACE = `concat_ws(', ', CASE WHEN (SELECT count(*) FROM clinic_branches x WHERE x.clinic_id = b.clinic_id AND x.archived_at IS NULL) > 1 THEN b.name END, nullif(CASE WHEN b.main THEN (SELECT address FROM profiles WHERE user_id = b.clinic_id) ELSE b.address END, ''))`;
/**
 * Смены врача с day по to (не включая to), кроме дней отсутствия. Только внутри нынешних часов филиала: в выходной, который поставили позже,
 * смена с записями остаётся на месте, но свободного времени в ней уже нет.
 */
export const shiftsOf = async (q, doctor, clinics, from, to) => (!clinics.length ? [] : await openShifts(q, (await q.query(`SELECT to_char(s.day, 'YYYY-MM-DD') AS day, s.from_min, s.to_min, s.clinic_id, s.branch_id, b.main, s.room_id, h.slot, h.notice, h.horizon, h.max_per_day AS "maxPerDay",
      coalesce(b.timezone, c.timezone) AS tz, ${PLACE} AS place, (SELECT name FROM clinic_rooms WHERE id = s.room_id) AS room
    FROM clinic_shifts s JOIN clinic_branches b ON b.id = s.branch_id AND b.archived_at IS NULL JOIN clinics c ON c.user_id = s.clinic_id
      LEFT JOIN clinic_doctor_hours h ON h.clinic_id = s.clinic_id AND h.doctor_id = s.doctor_id AND h.branch_id = s.branch_id
   WHERE s.doctor_id = $1 AND s.clinic_id = ANY($2) AND s.day >= $3 AND s.day < $4
     AND NOT EXISTS (SELECT 1 FROM clinic_absences a WHERE a.clinic_id = s.clinic_id AND a.doctor_id = s.doctor_id AND s.day BETWEEN a.from_day AND a.to_day)
   ORDER BY s.day, s.from_min`, [doctor, clinics, from, to])).rows)).map((s) => ({ ...s, a: +momentOf(s.day, s.from_min, s.tz), b: +momentOf(s.day, s.to_min, s.tz) }));
