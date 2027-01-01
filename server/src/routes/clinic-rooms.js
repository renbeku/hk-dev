// Кабинет медцентра, раздел «Кабинеты»: кто и когда занимает каждый кабинет и закрытие кабинета на время.
// Закрывает и открывает тот, кто ведёт записи. На закрытое время в кабинет не записать, врач при этом может принять в другом.
import { tx, HttpError } from '../lib.js';
import { branchScope as scope, clinicAudit, closedName, seesDoctor, viewScope } from '../clinic.js';
import { ACTIVE_SQL, lockAppts, secret } from '../clinic-book.js';
import { taken } from '../clinic-hours.js';
import { addDays, localDay, localTime, momentOf, exactMomentOf, toMin, validDay } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const HM = { type: 'string', pattern: '^(([01]\\d|2[0-3]):[0-5]\\d|24:00)$' };
const DAYS = 366;   // дольше года кабинет не закрывают: его убирают из списка
const when = (d, tz) => new Date(d).toLocaleString('ru-RU', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default async function (app) {
  const { db, cfg } = app, box = secret(cfg);
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const cid = (req) => req.auth.member.clinic_id;
  const ROOM = `SELECT r.id, r.name, r.branch_id, b.name AS branch, coalesce(b.timezone, c.timezone) AS tz FROM clinic_rooms r JOIN clinic_branches b ON b.id = r.branch_id JOIN clinics c ON c.user_id = b.clinic_id
    WHERE b.clinic_id = $1 AND r.archived_at IS NULL AND b.archived_at IS NULL`;
  const roomOf = async (q, req, id) => {
    const r = (await q.query(`${ROOM} AND r.id = $2`, [cid(req), id])).rows[0];
    if (!r || (scope(req) && !scope(req).includes(r.branch_id))) throw new HttpError(404, 'room_not_found');
    return r;
  };
  const APPTS = `SELECT a.id, a.room_id, a.branch_id, a.doctor_id, a.starts_at, a.minutes, a.status, cp.name AS patient, cp.closed_at IS NOT NULL AS card_closed, hk_pub_name(coalesce(d.display_name, e.name), coalesce(d.role, 'doctor')) AS doctor FROM appointments a LEFT JOIN users d ON d.id = a.doctor_id LEFT JOIN clinic_ex_doctors e ON e.id = a.ex_doctor_id LEFT JOIN clinic_patients cp ON cp.id = a.clinic_patient_id
    WHERE a.clinic_id = $1 AND a.starts_at < $4 AND a.starts_at > $3::timestamptz - interval '1 day' AND a.starts_at + make_interval(mins => a.minutes) > $3 AND a.room_id = ANY($2)`;
  /** Запись к врачу, которого сотрудник не видит: только занятое время. */
  const shown = (req, a) => (seesDoctor(req, a.doctor_id) ? { id: a.id, patient: (a.card_closed ? closedName(req, a.patient) : a.patient) || '', ...(a.card_closed ? { cardClosed: true } : {}), doctor: a.doctor, status: a.status } : {});

  // День по кабинетам: часы врачей, записи и закрытое время. Минуты местные для филиала.
  app.get('/rooms', staff({ schema: { querystring: obj({ day: DAY, branch: uuid }, ['day']) } }), async (req) => {
    const { day } = req.query, one = viewScope(req); if (!validDay(day)) throw new HttpError(400, 'bad_day');
    const rooms = (await db.query(`${ROOM} AND ($2::uuid[] IS NULL OR b.id = ANY($2)) ORDER BY b.main DESC, b.name, b.id, r.name, r.id`, [cid(req), one])).rows, ids = rooms.map((r) => r.id);
    const from = new Date(addDays(day, -1) + 'T00:00:00Z'), to = new Date(addDays(day, 2) + 'T00:00:00Z');   // у филиалов бывают разные пояса
    const shifts = await taken(db, cid(req), day, day), names = new Map((await db.query(`SELECT id, hk_pub_name(display_name, role) AS name FROM users WHERE id = ANY($1) UNION ALL SELECT id, hk_pub_name(name, 'doctor') FROM clinic_ex_doctors WHERE id = ANY($1)`, [shifts.map((s) => s.doctor_id || s.ex_doctor_id)])).rows.map((u) => [u.id, u.name]));
    const away = new Set((await db.query('SELECT doctor_id FROM clinic_absences WHERE clinic_id = $1 AND $2::date BETWEEN from_day AND to_day', [cid(req), day])).rows.map((x) => x.doctor_id));
    const appts = (await db.query(`${APPTS} AND (a.status IN ${ACTIVE_SQL} OR a.status = 'done') ORDER BY a.starts_at`, [cid(req), ids, from, to])).rows;
    const blocks = (await db.query('SELECT * FROM clinic_room_blocks WHERE room_id = ANY($1) AND starts_at < $3 AND ends_at > $2 ORDER BY starts_at', [ids, from, to])).rows;
    return { rooms: rooms.map((r) => {
      const a0 = +momentOf(day, 0, r.tz), b0 = +momentOf(day, 1440, r.tz);
      /** Часть промежутка, которая попала в этот день: минуты от его начала. */
      const part = (a, b) => (a < b0 && b > a0 ? { from: a <= a0 ? 0 : toMin(localTime(a, r.tz)), to: b >= b0 ? 1440 : toMin(localTime(b, r.tz)) } : null);
      const list = (rows, span, body) => rows.filter((x) => x.room_id === r.id).flatMap((x) => { const p = part(...span(x)); return p ? [{ ...p, ...body(x) }] : []; });
      return { id: r.id, name: r.name, branchId: r.branch_id, branch: r.branch, tz: r.tz, today: localDay(new Date(), r.tz),
        shifts: list(shifts.filter((s) => s.day === day && !away.has(s.doctor_id)), (s) => [s.a, s.b], (s) => (seesDoctor(req, s.doctor_id) ? { doctor: names.get(s.doctor_id || s.ex_doctor_id) } : {})),
        appts: list(appts, (a) => [+a.starts_at, +a.starts_at + a.minutes * 60000], (a) => shown(req, a)),
        blocks: list(blocks, (b) => [+b.starts_at, +b.ends_at], (b) => ({ id: b.id, at: b.starts_at, till: b.ends_at, reason: box.open(b.reason_enc, `room_block|${b.id}`), who: b.who })) };
    }) };
  });

  // Закрыть кабинет. Если на это время уже есть записи, сначала показываем их; keep: закрыть и так, записи останутся, их переносят сами.
  app.post('/rooms/:id/blocks', staff({ schema: { params: obj({ id: uuid }), body: obj({ day: DAY, from: HM, till: DAY, to: HM, reason: { type: 'string', maxLength: 200 }, keep: { type: 'boolean' } }, ['day', 'from', 'till', 'to', 'reason']) } }), (req) => tx(db, async (q) => {
    const b = req.body, reason = b.reason.trim();
    if (!validDay(b.day) || !validDay(b.till) || b.till > addDays(b.day, DAYS)) throw new HttpError(400, 'bad_day');
    if (!reason) throw new HttpError(400, 'reason_required');
    await lockAppts(q, [cid(req)]);
    const r = await roomOf(q, req, req.params.id), a = exactMomentOf(b.day, toMin(b.from), r.tz), z = exactMomentOf(b.till, toMin(b.to), r.tz);
    if (!a || !z || +a >= +z || +z <= Date.now()) throw new HttpError(400, 'bad_room_time');
    if ((await q.query('SELECT 1 FROM clinic_room_blocks WHERE room_id = $1 AND starts_at < $3 AND ends_at > $2 LIMIT 1', [r.id, a, z])).rowCount) throw new HttpError(409, 'room_closed');
    const left = (await q.query(`${APPTS} AND a.status IN ${ACTIVE_SQL} AND a.starts_at + make_interval(mins => a.minutes) > now() ORDER BY a.starts_at LIMIT 100`, [cid(req), [r.id], a, z])).rows;
    if (left.length && !b.keep) throw new HttpError(409, 'room_has_appts', { count: left.length, appts: left.slice(0, 20).map((x) => ({ ...shown(req, x), at: x.starts_at, minutes: x.minutes, day: localDay(x.starts_at, r.tz), t: localTime(x.starts_at, r.tz) })) });
    const m = req.auth.member, id = (await q.query('INSERT INTO clinic_room_blocks(clinic_id, room_id, starts_at, ends_at, member_id, who) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [cid(req), r.id, a, z, m.id, m.full_name])).rows[0].id;
    await q.query('UPDATE clinic_room_blocks SET reason_enc = $2 WHERE id = $1', [id, box.seal(reason, `room_block|${id}`)]);
    await clinicAudit(q, { req, action: 'room.block', target: `${r.branch}, ${r.name}, ${when(a, r.tz)} до ${when(z, r.tz)}`, branch: r.branch_id });
    return { id, left: left.length };
  }));
  app.post('/rooms/blocks/:id/remove', staff({ schema: { params: obj({ id: uuid }) } }), (req) => tx(db, async (q) => {
    await lockAppts(q, [cid(req)]);
    const b = (await q.query('SELECT * FROM clinic_room_blocks WHERE id = $1 AND clinic_id = $2 FOR UPDATE', [req.params.id, cid(req)])).rows[0]; if (!b) throw new HttpError(404, 'block_not_found');
    const r = await roomOf(q, req, b.room_id);
    await q.query('DELETE FROM clinic_room_blocks WHERE id = $1', [b.id]);
    await clinicAudit(q, { req, action: 'room.unblock', target: `${r.branch}, ${r.name}, ${when(b.starts_at, r.tz)} до ${when(b.ends_at, r.tz)}`, branch: r.branch_id });
    return { ok: true };
  }));
}
