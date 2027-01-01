// Кабинет медцентра: филиалы, кабинеты, смены врачей и их отсутствия.
// Пересечения проверяет сервер внутри транзакции под одним замком на медцентр: два администратора не займут одного врача или кабинет.
import { tx, HttpError, PHONE_PATTERN } from '../lib.js';
import { branchScope as scope, clinicAudit, doctorScope, seesDoctor } from '../clinic.js';
import { TEMP_OVER } from '../clinic-posts.js';
import { ACTIVE_SQL, AWAY, notAway, stranded } from '../clinic-book.js';
import { branchHours, clash, cut, insertShifts, needRoom, pin, refuse, span, taken, within } from '../clinic-hours.js';
import { copyHours } from '../branch-hours.js';
import { AVATAR_URL } from './app-avatar.js';
import { scheduleChanged } from '../schedule-notice.js';
import { addDays, dowOf, hmOf, localDay, momentOf, toMin, validDay, validZone } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const line = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max, pattern: '^[^<>{}\\[\\]\\\\]*$' });
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const byId = { params: obj({ id: uuid }) };
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const HM = { type: 'string', pattern: '^(([01]\\d|2[0-3]):[0-5]\\d|24:00)$' };
const roomId = { anyOf: [uuid, { type: 'null' }] };
const MAX_SPAN = 366, MAX_NEW = 400;
const SHIFT = `SELECT s.id, s.doctor_id, s.ex_doctor_id, s.branch_id, s.room_id, to_char(s.day, 'YYYY-MM-DD') AS day, s.from_min, s.to_min, coalesce(b.timezone, c.timezone) AS tz
  FROM clinic_shifts s JOIN clinic_branches b ON b.id = s.branch_id JOIN clinics c ON c.user_id = s.clinic_id`;

export default async function (app) {
  const { db } = app;
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const cid = (req) => req.auth.member.clinic_id;
  const lock = (q, id) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + id]);
  const day = (s) => { if (!validDay(s)) throw new HttpError(400, 'bad_day'); return s; };

  // ---- Филиалы и кабинеты ----
  const BRANCHES = `SELECT b.id, b.clinic_id, b.number::int AS number, b.main, b.duty, b.capacity, c.kind, b.name, coalesce(b.timezone, c.timezone) AS tz,
      CASE WHEN b.main THEN coalesce(p.address, '') ELSE b.address END AS address, CASE WHEN b.main THEN coalesce(p.public_phone, '') ELSE b.phone END AS phone, b.email,
      coalesce((SELECT json_agg(json_build_object('id', r.id, 'name', r.name) ORDER BY r.name) FROM clinic_rooms r WHERE r.branch_id = b.id AND r.archived_at IS NULL), '[]') AS rooms,
      (SELECT count(DISTINCT s.doctor_id)::int FROM clinic_shifts s WHERE s.branch_id = b.id AND s.day >= (now() AT TIME ZONE coalesce(b.timezone, c.timezone))::date) AS doctors
    FROM clinic_branches b JOIN clinics c ON c.user_id = b.clinic_id LEFT JOIN profiles p ON p.user_id = b.clinic_id
    WHERE b.clinic_id = $1 AND b.archived_at IS NULL`;
  const branch = async (q, req, id) => {
    const allowed = scope(req);
    const b = (!allowed || allowed.includes(id)) && (await q.query(`${BRANCHES} AND b.id = $2`, [cid(req), id])).rows[0];
    if (!b) throw new HttpError(404, 'branch_not_found');
    return b;
  };
  const sameName = (e) => { throw e.code === '23505' ? new HttpError(409, 'conflict') : e; };
  const body = { name: line(80, 2), address: line(200), phone: { anyOf: [{ type: 'string', pattern: PHONE_PATTERN }, { type: 'string', maxLength: 0 }] }, email: { anyOf: [{ type: 'string', format: 'email', maxLength: 120 }, { type: 'string', maxLength: 0 }] }, tz: line(60, 2), duty: { type: 'boolean' }, capacity: { type: 'integer', minimum: 1, maximum: 50 } };
  const dutyOf = (kind, on) => { if (on && kind !== 'pharmacy') throw new HttpError(400, 'pharmacy_only'); return !!on; };
  const capOf = (kind, n) => { if (n > 1 && kind !== 'lab') throw new HttpError(400, 'lab_only'); return n || 1; };
  app.get('/branches', staff(), async (req) => (await db.query(`${BRANCHES} AND ($2::uuid[] IS NULL OR b.id = ANY($2)) ORDER BY b.main DESC, b.number`, [cid(req), scope(req)])).rows.map(({ clinic_id, kind, ...b }) => b));
  app.post('/branches', staff({ schema: { body: obj(body, ['name', 'tz']) } }), (req) => tx(db, async (q) => {
    const b = req.body; if (!validZone(b.tz)) throw new HttpError(400, 'bad_timezone');
    await lock(q, cid(req));
    if ((await q.query('SELECT count(*)::int AS n FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL', [cid(req)])).rows[0].n >= 50) throw new HttpError(409, 'too_many');
    const r = await q.query('INSERT INTO clinic_branches(clinic_id, name, address, phone, email, timezone, duty, capacity) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [cid(req), b.name.trim(), (b.address || '').trim(), b.phone || '', b.email || '', b.tz, dutyOf(req.auth.member.kind, b.duty), capOf(req.auth.member.kind, b.capacity)]).catch(sameName);
    const main = (await q.query('SELECT id, clinic_id, main FROM clinic_branches WHERE clinic_id = $1 AND main', [cid(req)])).rows[0];
    await copyHours(q, main, { id: r.rows[0].id, clinic_id: cid(req), main: false }, localDay(new Date(), b.tz));
    await clinicAudit(q, { req, action: 'branch.create', target: b.name.trim() });
    return { id: r.rows[0].id };
  }));
  app.patch('/branches/:id', staff({ schema: { ...byId, body: { ...obj(body), minProperties: 1 } } }), (req) => tx(db, async (q) => {
    const b = req.body, was = await branch(q, req, req.params.id);
    // Адрес, телефон и пояс основного филиала это данные самого медцентра: они меняются на «Странице» и в панели HealKap.
    if (was.main && ['address', 'phone', 'tz'].some((k) => b[k] !== undefined)) throw new HttpError(409, 'main_branch');
    if (b.tz !== undefined && !validZone(b.tz)) throw new HttpError(400, 'bad_timezone');
    const v = { ...was, ...b };
    await q.query(`UPDATE clinic_branches SET name = $2, email = $3, address = CASE WHEN main THEN address ELSE $4 END, phone = CASE WHEN main THEN phone ELSE $5 END, timezone = CASE WHEN main THEN timezone ELSE $6 END, duty = $7, capacity = $8, updated_at = now() WHERE id = $1`,
      [was.id, v.name.trim(), v.email, v.address.trim(), v.phone, v.tz, dutyOf(was.kind, v.duty), capOf(was.kind, v.capacity)]).catch(sameName);
    await clinicAudit(q, { req, action: 'branch.edit', target: was.name, before: { name: was.name }, after: { name: v.name.trim() } });
    return { ok: true };
  }));
  app.post('/branches/:id/archive', staff({ schema: byId }), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    const b = await branch(q, req, req.params.id);
    if (b.main) throw new HttpError(409, 'main_branch');
    if (b.doctors) throw new HttpError(409, 'branch_in_use');
    if ((await q.query(`SELECT 1 FROM appointments WHERE clinic_id = $1 AND branch_id = $2 AND status IN ${ACTIVE_SQL} AND starts_at + make_interval(mins => minutes) > now() LIMIT 1`, [cid(req), b.id])).rowCount) throw new HttpError(409, 'branch_has_appointments');
    // Сотрудник только этого филиала иначе остался бы с пустым списком, то есть с доступом ко всем.
    if ((await q.query(`SELECT 1 FROM clinic_members m WHERE m.clinic_id = $1 AND m.status <> 'dismissed' AND $2 = ANY(m.branch_ids) AND NOT ${TEMP_OVER} LIMIT 1`, [cid(req), b.id])).rowCount) throw new HttpError(409, 'branch_has_staff');
    // Человек без входа тоже числится в филиале, даже если он там не один: иначе он остался бы в закрытом.
    if ((await q.query('SELECT 1 FROM clinic_people WHERE clinic_id = $1 AND plain AND ended_on IS NULL AND $2 = ANY(branch_ids) LIMIT 1', [cid(req), b.id])).rowCount) throw new HttpError(409, 'branch_has_staff');
    if ((await q.query('SELECT 1 FROM clinic_departments WHERE branch_id = $1 AND archived_at IS NULL LIMIT 1', [b.id])).rowCount) throw new HttpError(409, 'branch_has_departments');
    await q.query('DELETE FROM clinic_doctor_hours WHERE branch_id = $1', [b.id]);
    await q.query('UPDATE clinic_branches SET archived_at = now(), updated_at = now() WHERE id = $1', [b.id]);
    await clinicAudit(q, { req, action: 'branch.archive', target: b.name });
    return { ok: true };
  }));

  const room = async (q, req, id) => {
    const r = (await q.query(`SELECT r.id, r.name, r.branch_id FROM clinic_rooms r JOIN clinic_branches b ON b.id = r.branch_id WHERE r.id = $1 AND b.clinic_id = $2 AND r.archived_at IS NULL`, [id, cid(req)])).rows[0];
    if (!r || (scope(req) && !scope(req).includes(r.branch_id))) throw new HttpError(404, 'room_not_found');
    return r;
  };
  app.post('/branches/:id/rooms', staff({ schema: { ...byId, body: obj({ name: line(60, 1) }, ['name']) } }), (req) => tx(db, async (q) => {
    const b = await branch(q, req, req.params.id);
    if (b.rooms.length >= 200) throw new HttpError(409, 'too_many');
    const r = await q.query('INSERT INTO clinic_rooms(branch_id, name) VALUES($1,$2) RETURNING id', [b.id, req.body.name.trim()]).catch(sameName);
    await clinicAudit(q, { req, action: 'room.create', target: `${b.name}, ${req.body.name.trim()}` });
    return { id: r.rows[0].id };
  }));
  app.patch('/rooms/:id', staff({ schema: { ...byId, body: obj({ name: line(60, 1) }, ['name']) } }), (req) => tx(db, async (q) => {
    const r = await room(q, req, req.params.id);
    await q.query('UPDATE clinic_rooms SET name = $2 WHERE id = $1', [r.id, req.body.name.trim()]).catch(sameName);
    await clinicAudit(q, { req, action: 'room.edit', target: r.name, before: { name: r.name }, after: { name: req.body.name.trim() } });
    return { ok: true };
  }));
  app.post('/rooms/:id/archive', staff({ schema: byId }), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    const r = await room(q, req, req.params.id);
    if ((await q.query('SELECT 1 FROM clinic_shifts WHERE room_id = $1 AND day >= $2::date LIMIT 1', [r.id, localDay(new Date(), (await branch(q, req, r.branch_id)).tz)])).rowCount
      || (await q.query(`SELECT 1 FROM appointments WHERE room_id = $1 AND status IN ${ACTIVE_SQL} AND starts_at > now() LIMIT 1`, [r.id])).rowCount
      || (await q.query('SELECT 1 FROM clinic_doctor_hours WHERE branch_id = $1 AND week::text LIKE $2 LIMIT 1', [r.branch_id, `%${r.id}%`])).rowCount) throw new HttpError(409, 'room_in_use');
    await q.query('UPDATE clinic_rooms SET archived_at = now() WHERE id = $1', [r.id]);
    await clinicAudit(q, { req, action: 'room.archive', target: r.name });
    return { ok: true };
  }));

  // ---- Смены врачей ----
  const doctor = async (q, req, id) => {
    const d = (await q.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name FROM clinic_staff s JOIN users u ON u.id = s.doctor_id WHERE s.clinic_id = $1 AND s.doctor_id = $2`, [cid(req), id])).rows[0];
    if (!d || !seesDoctor(req, id)) throw new HttpError(404, 'doctor_not_found');
    return d;
  };
  /** Филиалы, где врач работает: там его отделение, смены (будущие или недавние) или предстоящие записи. */
  const placesOf = async (q, req, doctors) => (await q.query(`SELECT x.doctor_id, array_agg(DISTINCT x.branch_id) AS branches FROM (
      SELECT doctor_id, branch_id FROM clinic_staff_departments WHERE clinic_id = $1
      UNION SELECT doctor_id, branch_id FROM clinic_shifts WHERE clinic_id = $1 AND day >= current_date - 60
      UNION SELECT doctor_id, branch_id FROM appointments WHERE clinic_id = $1 AND status IN ${ACTIVE_SQL} AND starts_at > now()) x
    WHERE x.branch_id IS NOT NULL AND ($2::uuid[] IS NULL OR x.doctor_id = ANY($2)) GROUP BY 1`, [cid(req), doctors])).rows;
  const worksHere = (req, branches) => { const s = scope(req); return !s || branches.some((b) => s.includes(b)); };
  /** Отсутствие действует во всех филиалах врача, поэтому его ставит и снимает тот, в чьём филиале врач работает. Возвращает эти филиалы для истории. */
  const placed = async (q, req, id) => {
    const branches = (await placesOf(q, req, [id]))[0]?.branches || [];
    if (!worksHere(req, branches)) throw new HttpError(409, 'doctor_other_branch');
    return branches;
  };
  /** Часы внутри графика филиала: перерыв вычитается, а время вне рабочих часов ставить нельзя. */
  const fit = (h, d, list) => {
    const out = list.find((s) => !within(h.open(d), s.from, s.to)); if (out) throw new HttpError(409, 'outside_hours', { day: d });
    return cut(list, h.open(d), h.breaks);
  };
  /** Кабинет этого филиала. Если кабинеты в нём есть, без кабинета смену не поставить. */
  const roomIn = (br, id) => needRoom({ rooms: br.rooms.map((r) => r.id) }, id);
  const row = (s) => ({ doctor_id: s.doctor_id, branch_id: s.branch_id, room_id: s.room_id, day: s.day, from_min: s.from_min, to_min: s.to_min });
  const hours = (from, to) => { const a = toMin(from), b = toMin(to); if (a >= b || b - a < 5) throw new HttpError(400, 'bad_schedule'); return [a, b]; };
  /** Смену с записями пациентов убрать нельзя: сначала записи переносят или отменяют. */
  const keepAppts = async (q, req, s) => { const n = await stranded(q, { clinic: cid(req), doctor: s.doctor_id, branch: s.branch_id, tz: s.tz, day: s.day }); if (n) throw new HttpError(409, 'shift_has_appts', { count: n }); };
  const shiftOf = async (q, req) => {
    const s = (await q.query(`${SHIFT} WHERE s.id = $1 AND s.clinic_id = $2`, [req.params.id, cid(req)])).rows[0], allowed = scope(req);
    if (!s?.doctor_id || !seesDoctor(req, s.doctor_id) || (allowed && !allowed.includes(s.branch_id))) throw new HttpError(404, 'not_found');
    if (s.day < localDay(new Date(), s.tz)) throw new HttpError(400, 'bad_day');   // прошлое не переписываем
    return s;
  };

  app.get('/shifts', staff({ schema: { querystring: obj({ from: DAY, days: { type: 'integer', minimum: 1, maximum: 42 } }, ['from']) } }), async (req) => {
    const from = day(req.query.from), to = addDays(from, (req.query.days || 7) - 1), allowed = scope(req);
    const [docs, rows, away, places, gone] = await Promise.all([
      // off: врач ушёл из медцентра (left) или его аккаунт не работает (away). Ушедший виден, пока на этих днях есть его записи: иначе пациенты потерялись бы.
      db.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name, coalesce(p.specialty, '') AS specialty, ${AVATAR_URL('u')} AS avatar, CASE WHEN s.doctor_id IS NULL THEN 'left' WHEN ${AWAY('u')} THEN 'away' END AS off
        FROM users u LEFT JOIN clinic_staff s ON s.doctor_id = u.id AND s.clinic_id = $1 LEFT JOIN profiles p ON p.user_id = u.id
        WHERE s.doctor_id IS NOT NULL OR u.id IN (SELECT a.doctor_id FROM appointments a WHERE a.clinic_id = $1 AND (a.status = 'done' OR a.status IN ${ACTIVE_SQL}) AND a.starts_at >= $2::date - 1 AND a.starts_at < $3::date + 2)
        ORDER BY s.doctor_id IS NULL, u.display_name`, [cid(req), from, to]),
      db.query(`${SHIFT} WHERE s.clinic_id = $1 AND s.day BETWEEN $2 AND $3 ORDER BY s.day, s.from_min`, [cid(req), from, to]),
      db.query(`SELECT id, doctor_id AS "doctorId", kind, to_char(from_day, 'YYYY-MM-DD') AS "from", to_char(to_day, 'YYYY-MM-DD') AS "to" FROM clinic_absences WHERE clinic_id = $1 AND from_day <= $3 AND to_day >= $2`, [cid(req), from, to]),
      allowed ? placesOf(db, req, null) : [],
      // Аккаунт врача стёрт, а записи в эти дни есть.
      db.query(`SELECT e.id, hk_pub_name(e.name, 'doctor') AS name, e.specialty, NULL AS avatar, 'left' AS off FROM clinic_ex_doctors e WHERE e.clinic_id = $1
        AND EXISTS (SELECT 1 FROM appointments a WHERE a.ex_doctor_id = e.id AND (a.status = 'done' OR a.status IN ${ACTIVE_SQL}) AND a.starts_at >= $2::date - 1 AND a.starts_at < $3::date + 2) ORDER BY e.name`, [cid(req), from, to]),
    ]);
    const open = new Map(); for (const b of (await db.query('SELECT id, clinic_id, main FROM clinic_branches WHERE clinic_id = $1 AND id = ANY($2)', [cid(req), [...new Set(rows.rows.map((s) => s.branch_id))]])).rows) open.set(b.id, await branchHours(db, b, from, to));
    const inBranch = (s) => !allowed || allowed.includes(s.branch_id);
    const here = (id) => worksHere(req, places.find((p) => p.doctor_id === id)?.branches || []);
    // here: врач работает в филиалах сотрудника, значит, ему можно отметить отсутствие.
    return { doctors: [...docs.rows, ...gone.rows].filter((d) => seesDoctor(req, d.id)).map((d) => ({ ...d, here: here(d.id) })), absences: away.rows.filter((a) => seesDoctor(req, a.doctorId)),
      // Чужой филиал: видно только, что врач занят. Врач чужого отделения: только что занят кабинет, без имени.
      shifts: rows.rows.filter((s) => seesDoctor(req, s.doctor_id) || (s.room_id && inBranch(s))).map((s) => { const own = inBranch(s); if (!seesDoctor(req, s.doctor_id)) { s.id = null; s.doctor_id = null; s.ex_doctor_id = null; } return { id: own ? s.id : null, doctorId: s.doctor_id || s.ex_doctor_id, branchId: own ? s.branch_id : null, roomId: own ? s.room_id : null, day: s.day, from: hmOf(s.from_min), to: hmOf(s.to_min), ...(own && !within(open.get(s.branch_id).open(s.day), s.from_min, s.to_min) ? { outside: true } : {}), at: momentOf(s.day, s.from_min, s.tz), till: momentOf(s.day, s.to_min, s.tz) }; }) };
  });
  // Смены на один день или повтором по дням недели до даты. Либо ставятся все, либо ни одной.
  app.post('/shifts', staff({ schema: { body: obj({ doctorId: uuid, branchId: uuid, roomId, from: DAY, until: DAY, dows: { type: 'array', maxItems: 7, uniqueItems: true, items: { type: 'integer', minimum: 0, maximum: 6 } }, start: HM, end: HM, breakStart: HM, breakEnd: HM }, ['doctorId', 'branchId', 'from', 'start', 'end']) } }), (req) => tx(db, async (q) => {
    const b = req.body, first = day(b.from), last = day(b.until || b.from), [x, y] = hours(b.start, b.end);
    await lock(q, cid(req));
    const br = await branch(q, req, b.branchId), d = await doctor(q, req, b.doctorId), rid = roomIn(br, b.roomId);
    await notAway(q, d.id);
    if (first < localDay(new Date(), br.tz) || last < first || last > addDays(first, MAX_SPAN)) throw new HttpError(400, 'bad_day');
    let parts = [[x, y]];
    if (b.breakStart || b.breakEnd) {   // перерыв делит смену на две
      if (!b.breakStart || !b.breakEnd) throw new HttpError(400, 'bad_schedule');
      const [p, r] = hours(b.breakStart, b.breakEnd); if (p <= x || r >= y) throw new HttpError(400, 'bad_schedule');
      parts = [[x, p], [r, y]];
    }
    const list = await taken(q, cid(req), first, last), open = await branchHours(q, br, first, last), fresh = [];
    for (let k = first; k <= last; k = addDays(k, 1)) if (first === last || ((b.dows || []).includes(dowOf(k)) && open.open(k).length)) for (const s of fit(open, k, parts.map(([from, to]) => ({ from, to })))) fresh.push({ doctor_id: d.id, branch_id: br.id, room_id: rid, day: k, from_min: s.from, to_min: s.to, tz: br.tz });
    if (!fresh.length) throw new HttpError(400, 'no_days');
    if (fresh.length > MAX_NEW) throw new HttpError(400, 'too_many');
    for (const s of fresh) { const c = clash(s, list); if (c) await refuse(q, req, c, { day: s.day }); }
    await insertShifts(q, cid(req), fresh.map(row));
    await scheduleChanged(q, cid(req), [d.id]);
    await clinicAudit(q, { req, action: 'shift.create', target: d.name, doctor: d.id, branch: b.branchId, after: { from: first, to: last, count: fresh.length } });
    return { created: fresh.length };
  }));
  app.patch('/shifts/:id', staff({ schema: { ...byId, body: obj({ start: HM, end: HM, roomId }, ['start', 'end']) } }), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    const s = await shiftOf(q, req), [a, b] = hours(req.body.start, req.body.end), br = await branch(q, req, s.branch_id);
    if (a < s.from_min || b > s.to_min) await notAway(q, s.doctor_id);   // сократить смену можно всегда
    const next = { ...s, from_min: a, to_min: b, room_id: roomIn(br, req.body.roomId === undefined ? s.room_id : req.body.roomId) };
    // Перерыв медцентра делит смену: первая часть остаётся этой сменой, остальные добавляются.
    const parts = fit(await branchHours(q, br, s.day, s.day), s.day, [{ from: a, to: b }]).map((x, i) => ({ ...next, ...(i ? { id: undefined } : {}), from_min: x.from, to_min: x.to }));
    if (!parts.length) throw new HttpError(409, 'outside_hours', { day: s.day });
    const list = (await taken(q, cid(req), s.day, s.day)).filter((x) => x.id !== s.id), c = parts.map((x) => clash(x, list)).find(Boolean); if (c) await refuse(q, req, c, { day: s.day });
    await q.query('UPDATE clinic_shifts SET from_min = $2, to_min = $3, room_id = $4, updated_at = now() WHERE id = $1', [s.id, parts[0].from_min, parts[0].to_min, next.room_id]);
    await insertShifts(q, cid(req), parts.slice(1).map(row));
    await pin(q, { clinic: cid(req), doctor: s.doctor_id, branch: s.branch_id, day: s.day });
    await keepAppts(q, req, s);
    await scheduleChanged(q, cid(req), [s.doctor_id]);
    await clinicAudit(q, { req, action: 'shift.edit', target: s.day, doctor: s.doctor_id, branch: s.branch_id, before: { time: `${hmOf(s.from_min)} ${hmOf(s.to_min)}` }, after: { time: `${hmOf(a)} ${hmOf(b)}` } });
    return { ok: true };
  }));
  app.delete('/shifts/:id', staff({ schema: byId }), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    const s = await shiftOf(q, req);
    await q.query('DELETE FROM clinic_shifts WHERE id = $1', [s.id]);
    await pin(q, { clinic: cid(req), doctor: s.doctor_id, branch: s.branch_id, day: s.day });
    await keepAppts(q, req, s);
    await scheduleChanged(q, cid(req), [s.doctor_id]);
    await clinicAudit(q, { req, action: 'shift.delete', target: s.day, doctor: s.doctor_id, branch: s.branch_id, before: { time: `${hmOf(s.from_min)} ${hmOf(s.to_min)}` } });
    return { ok: true };
  }));
  // Повторить неделю филиала на следующие. Занятые места пропускаются, их число возвращается.
  app.post('/shifts/copy', staff({ schema: { body: obj({ branchId: uuid, from: DAY, weeks: { type: 'integer', minimum: 1, maximum: 12 } }, ['branchId', 'from', 'weeks']) } }), (req) => tx(db, async (q) => {
    const { weeks } = req.body, from = day(req.body.from);
    await lock(q, cid(req));
    const br = await branch(q, req, req.body.branchId), today = localDay(new Date(), br.tz);
    const src = (await q.query(`${SHIFT} WHERE s.clinic_id = $1 AND s.branch_id = $2 AND s.day BETWEEN $3::date AND $3::date + 6 AND EXISTS (SELECT 1 FROM clinic_staff x JOIN users u ON u.id = x.doctor_id WHERE x.clinic_id = s.clinic_id AND x.doctor_id = s.doctor_id AND NOT ${AWAY('u')}) AND ($4::uuid[] IS NULL OR s.doctor_id = ANY($4)) ORDER BY s.day, s.from_min`, [cid(req), br.id, from, doctorScope(req)])).rows;
    if (!src.length) throw new HttpError(400, 'nothing_to_copy');
    const rooms = br.rooms.map((r) => r.id), end = addDays(from, 7 * weeks + 6), list = await taken(q, cid(req), from, end), open = await branchHours(q, br, from, end), fresh = [];
    let created = 0, skipped = 0;
    for (let w = 1; w <= weeks; w++) for (const s of src) {
      // Кабинет убрали или его не было, время вне графика медцентра или занято: такую смену не повторяем.
      const n = { ...s, id: undefined, day: addDays(s.day, 7 * w) }, parts = cut([{ from: s.from_min, to: s.to_min }], open.open(n.day), open.breaks).map((x) => ({ ...n, from_min: x.from, to_min: x.to }));
      if (n.day < today || !parts.length || (rooms.length ? !rooms.includes(s.room_id) : s.room_id) || parts.some((x) => clash(x, list))) { skipped++; continue; }
      for (const x of parts) { fresh.push(row(x)); list.push({ ...x, ...span(x) }); created++; }
    }
    await insertShifts(q, cid(req), fresh);
    await scheduleChanged(q, cid(req), fresh.map((s) => s.doctor_id));
    await clinicAudit(q, { req, action: 'shift.copy', target: br.name, branch: br.id, after: { from, weeks, count: created } });
    return { created, skipped };
  }));

  // ---- Отпуск, больничный, выходной. Смены остаются на месте: отсутствие можно отменить. ----
  app.post('/absences', staff({ schema: { body: obj({ doctorId: uuid, kind: { enum: ['off', 'vacation', 'sick'] }, from: DAY, to: DAY }, ['doctorId', 'kind', 'from', 'to']) } }), (req) => tx(db, async (q) => {
    const b = req.body; day(b.from); day(b.to);
    if (b.to < b.from || b.to > addDays(b.from, MAX_SPAN)) throw new HttpError(400, 'bad_day');
    await lock(q, cid(req));
    const d = await doctor(q, req, b.doctorId), branches = await placed(q, req, d.id);
    if ((await q.query('SELECT 1 FROM clinic_absences WHERE clinic_id = $1 AND doctor_id = $2 AND from_day <= $4 AND to_day >= $3', [cid(req), d.id, b.from, b.to])).rowCount) throw new HttpError(409, 'absence_exists');
    const id = (await q.query('INSERT INTO clinic_absences(clinic_id, doctor_id, kind, from_day, to_day) VALUES($1,$2,$3,$4,$5) RETURNING id', [cid(req), d.id, b.kind, b.from, b.to])).rows[0].id;
    await scheduleChanged(q, cid(req), [d.id]);
    await clinicAudit(q, { req, action: 'absence.create', target: d.name, doctor: d.id, branches, after: { from: b.from, to: b.to } });
    // Больничный записей не ждёт: отсутствие ставится всегда, а сколько записей нужно перенести, говорим сразу.
    const appts = (await q.query(`SELECT count(*)::int AS n FROM appointments a LEFT JOIN clinic_branches b ON b.id = a.branch_id JOIN clinics c ON c.user_id = a.clinic_id
      WHERE a.clinic_id = $1 AND a.doctor_id = $2 AND a.status IN ${ACTIVE_SQL} AND a.starts_at > now() AND (a.starts_at AT TIME ZONE coalesce(b.timezone, c.timezone))::date BETWEEN $3 AND $4`, [cid(req), d.id, b.from, b.to])).rows[0].n;
    return { id, appts };
  }));
  app.delete('/absences/:id', staff({ schema: byId }), (req) => tx(db, async (q) => {
    const a = (await q.query(`DELETE FROM clinic_absences a USING users u WHERE a.id = $1 AND a.clinic_id = $2 AND u.id = a.doctor_id AND ($3::uuid[] IS NULL OR a.doctor_id = ANY($3)) RETURNING a.doctor_id, hk_pub_name(u.display_name, u.role) AS name`, [req.params.id, cid(req), doctorScope(req)])).rows[0];
    if (!a) throw new HttpError(404, 'not_found');
    await scheduleChanged(q, cid(req), [a.doctor_id]);
    await clinicAudit(q, { req, action: 'absence.delete', target: a.name, doctor: a.doctor_id, branches: await placed(q, req, a.doctor_id) });   // чужой филиал: ошибка отменит и удаление
    return { ok: true };
  }));
}
