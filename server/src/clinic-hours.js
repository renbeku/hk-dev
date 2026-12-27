// График врача в медцентре. Обычные часы по дням недели (clinic_doctor_hours) превращаются в смены на HORIZON дней вперёд,
// отдельный день можно поменять (clinic_doctor_days). Записи, расписание и свободное время по-прежнему считаются по сменам.
// Часы врача всегда внутри графика своего филиала (branch-hours.js): его рабочих часов, особых дней и перерывов. Время местное для филиала.
import { tx, HttpError } from './lib.js';
import { daysOf, weekOf } from './branch-hours.js';
import { ACTIVE_SQL } from './clinic-book.js';
import { branchScope, seesDoctor } from './clinic.js';
import { scheduleChanged } from './schedule-notice.js';
import { addDays, dowOf, hmOf, localDay, localTime, momentOf, toMin } from './zone.js';

export const HORIZON = 90;
const mins = (list) => (list || []).map(([a, b]) => [toMin(a), toMin(b)]);

/** Рабочее время филиала с from по to: open(day) часы без вычета перерывов, breaks перерывы. br: { id, clinic_id, main }. */
export async function branchHours(q, br, from, to) {
  const rules = await weekOf(q, br), special = new Map((await daysOf(q, br, from, to)).map((r) => [r.day, r]));
  const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, join(mins(rules.week[d]))]));
  return { week, breaks: mins(rules.breaks), open: (day) => { const s = special.get(day); return s ? (s.off ? [] : join(mins(s.ranges))) : week[dowOf(day)]; } };
}
/** Соседние промежутки одним: 09:00 до 13:00 и 13:00 до 18:00 это 09:00 до 18:00. */
function join(list) {
  const out = [];
  for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) { const l = out.at(-1); if (l && a <= l[1]) l[1] = Math.max(l[1], b); else out.push([a, b]); }
  return out;
}
export const within = (open, a, b) => open.some(([x, y]) => x <= a && b <= y);
/** Часы врача внутри часов медцентра без перерывов. Куски короче пяти минут не нужны. */
export function cut(list, open, breaks) {
  let out = list.flatMap((s) => open.map(([x, y]) => ({ ...s, from: Math.max(s.from, x), to: Math.min(s.to, y) })));
  for (const [x, y] of breaks) out = out.flatMap((s) => (s.from < y && x < s.to ? [{ ...s, to: x }, { ...s, from: y }] : [s]));
  return out.filter((s) => s.to - s.from >= 5);
}

/** Смены внутри нынешних часов своих филиалов, без перерывов. shifts: строки по возрастанию дня с branch_id, clinic_id и main. */
export async function openShifts(q, shifts) {
  const hours = new Map();
  for (const s of shifts) if (!hours.has(s.branch_id)) hours.set(s.branch_id, await branchHours(q, { id: s.branch_id, clinic_id: s.clinic_id, main: s.main }, shifts[0].day, shifts.at(-1).day));
  return shifts.flatMap((s) => {
    const h = hours.get(s.branch_id);
    return cut([{ from: s.from_min, to: s.to_min }], h.open(s.day), h.breaks).map((x) => ({ ...s, from_min: x.from, to_min: x.to }));
  });
}

/** Филиал: пояс и действующие кабинеты. */
export const branchOf = async (q, id) => (await q.query(`SELECT b.id, b.clinic_id, b.main, b.name, coalesce(b.timezone, c.timezone) AS tz, ARRAY(SELECT r.id FROM clinic_rooms r WHERE r.branch_id = b.id AND r.archived_at IS NULL) AS rooms
  FROM clinic_branches b JOIN clinics c ON c.user_id = b.clinic_id WHERE b.id = $1`, [id])).rows[0];
/** Кабинет обязателен, если они в филиале есть: иначе двух врачей можно посадить в один. */
export function needRoom(br, room) {
  if (room && !br.rooms.includes(room)) throw new HttpError(400, 'room_not_found');
  if (!room && br.rooms.length) throw new HttpError(400, 'room_required');
  return room || null;
}

export const span = (s) => ({ a: +momentOf(s.day, s.from_min, s.tz), b: +momentOf(s.day, s.to_min, s.tz) });
/** Всё, что может пересечься со сменами с from по to. Соседние дни нужны: у филиалов бывают разные пояса. */
export const taken = async (q, clinic, from, to) => (await q.query(`SELECT s.id, s.doctor_id, s.ex_doctor_id, s.branch_id, s.room_id, to_char(s.day, 'YYYY-MM-DD') AS day, s.from_min, s.to_min, s.auto, coalesce(b.timezone, c.timezone) AS tz
  FROM clinic_shifts s JOIN clinic_branches b ON b.id = s.branch_id JOIN clinics c ON c.user_id = s.clinic_id WHERE s.clinic_id = $1 AND s.day BETWEEN $2::date - 1 AND $3::date + 1`, [clinic, from, to])).rows.map((s) => ({ ...s, ...span(s) }));
/** Почему смену поставить нельзя: врач или кабинет уже заняты. by: смена, которая мешает. */
export function clash(s, list) {
  const x = span(s), hits = list.filter((y) => y.id !== s.id && x.a < y.b && y.a < x.b);
  const own = hits.find((y) => y.doctor_id === s.doctor_id), by = own || (s.room_id && hits.find((y) => y.room_id === s.room_id));
  return by ? { code: own ? 'doctor_busy' : 'room_busy', by } : null;
}
/** Кем и на какое время занято. Имя врача, которого сотрудник не видит, и время в чужом филиале не раскрываем. */
export async function heldBy(q, req, by) {
  const all = branchScope(req); if (all && !all.includes(by.branch_id)) return {};
  if (by.closed) return { busy: { from: hmOf(by.from_min), to: hmOf(by.to_min), closed: true } };
  const name = seesDoctor(req, by.doctor_id) && (await q.query('SELECT hk_pub_name(display_name, role) AS name FROM users WHERE id = $1', [by.doctor_id])).rows[0]?.name;
  return { busy: { from: hmOf(by.from_min), to: hmOf(by.to_min), ...(name ? { name } : {}) } };
}
/** Ошибка для сотрудника: место занято. */
export const refuse = async (q, req, hit, extra) => { throw new HttpError(409, hit.code, { ...extra, ...(await heldBy(q, req, hit.by)) }); };
export async function insertShifts(q, clinic, list, auto = false) {
  if (list.length) await q.query(`INSERT INTO clinic_shifts(clinic_id, doctor_id, branch_id, room_id, day, from_min, to_min, auto)
    SELECT $1::uuid, x.doctor_id, x.branch_id, x.room_id, x.day, x.from_min, x.to_min, $2::boolean FROM json_to_recordset($3::json) AS x(doctor_id uuid, branch_id uuid, room_id uuid, day date, from_min int, to_min int)`, [clinic, auto, JSON.stringify(list)]);
}
/** Будущие записи врача в филиале по дням: их нельзя оставить без смены. */
const booked = async (q, { clinic, doctor, br, from, to }) => (await q.query(`SELECT starts_at, minutes FROM appointments WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND status IN ${ACTIVE_SQL}
    AND starts_at + make_interval(mins => minutes) > now() AND starts_at >= $4 AND starts_at < $5`, [clinic, doctor, br.id, momentOf(from, 0, br.tz), momentOf(to, 1440, br.tz)])).rows
  .map((x) => { const from = toMin(localTime(x.starts_at, br.tz)); return { day: localDay(x.starts_at, br.tz), from, to: from + x.minutes }; });
const covered = (appts, list) => { const open = join(list.map((s) => [s.from, s.to])); return appts.every((a) => within(open, a.from, a.to)); };
const same = (a, b) => a.length === b.length && a.every((x, i) => x.from === b[i].from && x.to === b[i].to && (x.room || null) === (b[i].room || null));

/** Этот день врача теперь меняют только руками. */
export const pin = async (q, { clinic, doctor, branch, day }) => {
  await q.query('INSERT INTO clinic_doctor_days(clinic_id, doctor_id, branch_id, day) SELECT $1::uuid, $2::uuid, $3::uuid, $4::date WHERE EXISTS (SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2) ON CONFLICT DO NOTHING', [clinic, doctor, branch, day]);
  await q.query('UPDATE clinic_shifts SET auto = false WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND day = $4 AND auto', [clinic, doctor, branch, day]);
};

/**
 * Поставить смены по обычным часам с from по to. Дни, изменённые отдельно, не трогаем.
 * День, где по новым часам осталась бы запись без врача, остаётся прежним (kept).
 * skip: день, где занят врач или кабинет, пропустить и вернуть в skipped; иначе ошибка с первым таким днём.
 * Замок медцентра должен быть уже взят. req: сотрудник, которому объяснить, кем занято; без skip он нужен.
 */
export async function applyHours(q, h, { from, to, skip = false, hours, req }) {
  const clinic = h.clinic_id, doctor = h.doctor_id, br = await branchOf(q, h.branch_id), rooms = new Set(br.rooms);
  hours ||= await branchHours(q, br, from, to);
  let list = await taken(q, clinic, from, to);
  const mine = list.filter((s) => s.doctor_id === doctor && s.branch_id === br.id), appts = await booked(q, { clinic, doctor, br, from, to });
  const pinned = new Set((await q.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day FROM clinic_doctor_days WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND day BETWEEN $4 AND $5`, [clinic, doctor, br.id, from, to])).rows.map((r) => r.day));
  for (const s of mine) if (!s.auto) pinned.add(s.day);
  const drop = [], add = [], kept = [], busy = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (pinned.has(day)) continue;
    const was = mine.filter((s) => s.day === day).sort((x, y) => x.from_min - y.from_min);
    // Кабинет убрали: без него этот промежуток не ставим.
    const want = cut((h.week[dowOf(day)] || []).filter((s) => (s.room ? rooms.has(s.room) : !rooms.size)), hours.open(day), hours.breaks).sort((x, y) => x.from - y.from);
    if (same(was.map((s) => ({ from: s.from_min, to: s.to_min, room: s.room_id })), want)) continue;
    if (!covered(appts.filter((a) => a.day === day), want)) { kept.push(day); continue; }
    const fresh = want.map((s) => ({ doctor_id: doctor, branch_id: br.id, room_id: s.room || null, day, from_min: s.from, to_min: s.to, tz: br.tz })), rest = list.filter((s) => !was.includes(s));
    const hit = fresh.map((s) => clash(s, rest)).find(Boolean);
    if (hit) { busy.push({ day, hit }); continue; }
    drop.push(...was.map((s) => s.id)); add.push(...fresh);
    list = [...rest, ...fresh.map((s) => ({ ...s, ...span(s) }))];
  }
  if (busy.length && !skip) await refuse(q, req, busy[0].hit, { day: busy[0].day, count: busy.length, skippable: true });
  if (drop.length) await q.query('DELETE FROM clinic_shifts WHERE id = ANY($1)', [drop]);
  await insertShifts(q, clinic, add, true);
  for (const day of kept) await pin(q, { clinic, doctor, branch: br.id, day });
  return { kept, skipped: busy.map((x) => x.day), changed: drop.length + add.length > 0 };
}

/** Когда врачи на самом деле принимают в этих филиалах: будущие смены внутри часов филиала. Врач и его приём строкой, чтобы сравнить до и после. */
async function working(q, clinic, branches) {
  const from = addDays(localDay(), -1), brs = new Map(); for (const id of branches) brs.set(id, await branchOf(q, id));
  const list = (await taken(q, clinic, from, addDays(from, 372))).filter((s) => brs.has(s.branch_id) && s.day >= localDay(new Date(), s.tz)).sort((x, y) => x.day.localeCompare(y.day) || x.from_min - y.from_min || x.branch_id.localeCompare(y.branch_id));
  const out = new Map();
  for (const s of await openShifts(q, list.map((s) => ({ ...s, clinic_id: clinic, main: brs.get(s.branch_id).main })))) out.set(s.doctor_id, `${out.get(s.doctor_id) || ''}${s.day} ${s.from_min} ${s.to_min} ${s.room_id} ${s.branch_id};`);
  return out;
}

/**
 * Изменить часы филиалов (save): обычные часы врачей в них подстраиваются сами, а то, что поставлено руками или с записями, остаётся.
 * Врачам, у которых изменилось время приёма, придёт уведомление, в том числе если смену поставили руками, а филиал в этот день закрыли.
 * Возвращает, сколько смен и записей осталось вне часов.
 */
export async function clinicChanged(q, clinic, branches, save) {
  const was = await working(q, clinic, branches);
  await save();
  const all = (await q.query('SELECT h.*, coalesce(b.timezone, c.timezone) AS tz FROM clinic_doctor_hours h JOIN clinic_branches b ON b.id = h.branch_id AND b.archived_at IS NULL JOIN clinics c ON c.user_id = h.clinic_id WHERE h.clinic_id = $1 AND h.branch_id = ANY($2) ORDER BY h.doctor_id, h.branch_id', [clinic, branches])).rows;
  for (const h of all) { const today = localDay(new Date(), h.tz); await applyHours(q, h, { from: today, to: addDays(today, HORIZON), skip: true }); }
  const now = await working(q, clinic, branches);
  await scheduleChanged(q, clinic, [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id)));
  return outside(q, clinic, branches);
}
/** Будущие смены вне часов этих филиалов и записи в них. */
export async function outside(q, clinic, branches) {
  const from = addDays(localDay(), -1), to = addDays(from, 372), hours = new Map();   // день запаса: у филиалов бывают разные пояса
  for (const id of branches) hours.set(id, await branchHours(q, await branchOf(q, id), from, to));
  const out = (await taken(q, clinic, from, to)).filter((s) => hours.has(s.branch_id) && s.day >= localDay(new Date(), s.tz) && !within(hours.get(s.branch_id).open(s.day), s.from_min, s.to_min));
  if (!out.length) return { shifts: 0, appts: 0 };
  const n = (await q.query(`SELECT count(*)::int AS n FROM appointments a WHERE a.clinic_id = $1 AND a.status IN ${ACTIVE_SQL} AND a.starts_at > now() AND EXISTS (
      SELECT 1 FROM json_to_recordset($2::json) AS x(doctor_id uuid, branch_id uuid, a timestamptz, b timestamptz) WHERE x.doctor_id = a.doctor_id AND x.branch_id = a.branch_id AND a.starts_at >= x.a AND a.starts_at < x.b)`,
  [clinic, JSON.stringify(out.map((s) => ({ doctor_id: s.doctor_id, branch_id: s.branch_id, a: new Date(s.a), b: new Date(s.b) })))])).rows[0].n;
  return { shifts: out.length, appts: n };
}

/** Каждый день обычные часы продлеваются на день вперёд. */
export async function hoursTick(app, now = new Date()) {
  const due = (await app.db.query(`SELECT clinic_id, doctor_id, branch_id FROM clinic_doctor_hours WHERE made_till IS NULL OR made_till < ($1::timestamptz AT TIME ZONE 'UTC')::date + $2::int LIMIT 500`, [now, HORIZON - 1])).rows;
  for (const k of due) await tx(app.db, async (q) => {
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + k.clinic_id]);
    const h = (await q.query(`SELECT *, to_char(made_till, 'YYYY-MM-DD') AS till FROM clinic_doctor_hours WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3`, [k.clinic_id, k.doctor_id, k.branch_id])).rows[0]; if (!h) return;
    const today = localDay(now, (await branchOf(q, h.branch_id)).tz), to = addDays(today, HORIZON), from = h.till && h.till >= today ? addDays(h.till, 1) : today;
    if (from <= to) await applyHours(q, h, { from, to, skip: true });
    await q.query('UPDATE clinic_doctor_hours SET made_till = greatest(made_till, $4) WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3', [h.clinic_id, h.doctor_id, h.branch_id, to]);
  }).catch((e) => app.log.error({ err: e.message }, 'doctor hours'));
}
export const text = (s) => `${hmOf(s.from)} ${hmOf(s.to)}`;
