// Лист ожидания медцентра. Раз в минуту сервер ищет каждому ожидающему ближайшее свободное время по сменам врачей,
// поэтому неважно, как оно освободилось: отменили запись, перенесли её или врачу добавили смену.
import { tx, HttpError, maskPhone } from '../lib.js';
import { booksAny, branchScope as scope, clinicAudit, doctorScope, patientScope, seesDoctor, viewScope } from '../clinic.js';
import { ACTIVE_SQL, blocked, secret, shiftsOf } from '../clinic-book.js';
import { notify } from '../notify.js';
import { addDays, localDay, momentOf, validDay } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const minute = { type: 'integer', minimum: 0, maximum: 1440 };
const LIMIT = 500, HORIZON = 90, STEP = 5 * 60000;
const ROW = `SELECT w.*, to_char(w.from_day, 'YYYY-MM-DD') AS d1, to_char(w.till_day, 'YYYY-MM-DD') AS d2 FROM clinic_waits w`;

/** Ближайшее время, подходящее ожидающему: { at, doctor, branch, tz } или null. */
export async function findPlace(q, w, now = new Date()) {
  const doctors = (await q.query(`SELECT s.doctor_id AS id FROM clinic_staff s JOIN users u ON u.id = s.doctor_id AND u.status = 'active' WHERE s.clinic_id = $1 AND ($2::uuid IS NULL OR s.doctor_id = $2)`, [w.clinic_id, w.doctor_id])).rows;
  const start = [w.d1, addDays(localDay(now), -1)].sort()[1], list = [];
  if (start > w.d2) return null;
  for (const { id } of doctors) {
    for (const s of await shiftsOf(q, id, [w.clinic_id], start, addDays(w.d2, 1))) {
      if (w.branch_id && s.branch_id !== w.branch_id) continue;
      const a = Math.max(s.a, +momentOf(s.day, w.from_min, s.tz), +now), b = Math.min(s.b, +momentOf(s.day, w.to_min, s.tz));
      if (b - a >= w.minutes * 60000) list.push({ doctor: id, branch: s.branch_id, room: s.room_id, tz: s.tz, day: s.day, a, b });
    }
  }
  list.sort((x, y) => x.a - y.a);
  let best = null;
  for (const s of list) {
    if (best && s.a >= best.at) break;   // смены по порядку: раньше найденного уже не будет
    const busy = (await q.query(`SELECT starts_at, minutes FROM appointments WHERE status IN ${ACTIVE_SQL} AND (doctor_id = $1 OR room_id = $2)
        AND starts_at < $4 AND starts_at > $3::timestamptz - interval '1 day' AND starts_at + make_interval(mins => minutes) > $3
      UNION ALL SELECT starts_at, (extract(epoch FROM ends_at - starts_at) / 60)::int FROM clinic_room_blocks WHERE room_id = $2 AND starts_at < $4 AND ends_at > $3 ORDER BY 1`, [s.doctor, s.room, new Date(s.a), new Date(s.b)])).rows;
    let t = s.a;
    for (const x of busy) { if (+x.starts_at - Math.ceil(t / STEP) * STEP >= w.minutes * 60000) break; t = Math.max(t, +x.starts_at + x.minutes * 60000); }
    t = Math.ceil(t / STEP) * STEP;
    if (t + w.minutes * 60000 <= s.b && (!best || t < +best.at)) best = { at: new Date(t), doctor: s.doctor, branch: s.branch, tz: s.tz, day: s.day, room: s.room };
  }
  // Последнее слово за общим правилом записи: им же пользуются кабинет и приложение.
  return best && !(await blocked(q, { ...best, clinic: w.clinic_id, minutes: w.minutes })) ? best : null;
}

const when = (d, tz) => new Date(d).toLocaleString('ru-RU', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Обновляет найденное время. quiet: сотрудник и так смотрит на экран, уведомлять не нужно. */
async function refresh(q, app, w, { now, quiet = false } = {}) {
  const p = await findPlace(q, w, now), same = p ? w.offer_at && +w.offer_at === +p.at && w.offer_doctor === p.doctor && w.offer_branch === p.branch : !w.offer_at;
  if (same) return;
  await q.query('UPDATE clinic_waits SET offer_at = $2, offer_doctor = $3, offer_branch = $4 WHERE id = $1', [w.id, p?.at ?? null, p?.doctor ?? null, p?.branch ?? null]);
  // Сообщаем, только когда места не было и оно появилось, и не чаще раза в час: иначе каждая правка расписания будила бы пациента.
  if (!p || w.offer_at || quiet || (w.notified_at && now - w.notified_at < 3600e3)) return;
  await q.query('UPDATE clinic_waits SET notified_at = $2 WHERE id = $1', [w.id, now]);
  const i = (await q.query(`SELECT cp.name, cp.user_id, hk_pub_name(d.display_name, d.role) AS doctor, hk_pub_name(c.display_name, c.role) AS clinic, k.status
      FROM clinic_patients cp, users d, users c JOIN clinics k ON k.user_id = c.id WHERE cp.id = $1 AND d.id = $2 AND c.id = $3`, [w.clinic_patient_id, p.doctor, w.clinic_id])).rows[0];
  if (!i) return;
  if (i.user_id && i.status === 'active') await notify(q, app, i.user_id, { kind: 'appt_free', title: 'Освободилось время для записи', body: `${i.clinic} · ${i.doctor} · ${when(p.at, p.tz)}`, open: 'appointments', actor: w.clinic_id, who: i.clinic });
  await notify(q, app, w.clinic_id, { kind: 'appt_free', title: 'Есть время для пациента из листа ожидания', body: `${i.name} · ${i.doctor} · ${when(p.at, p.tz)}`, open: 'waits', actor: i.user_id, who: i.name });
}

/** Пациента записали: подходящее ожидание закрывается само, откуда бы ни пришла запись. */
export const closeWaits = (q, { clinic, patient, doctor, day }) => q.query(`UPDATE clinic_waits SET status = 'booked', offer_at = NULL, offer_doctor = NULL, offer_branch = NULL
    WHERE clinic_id = $1 AND clinic_patient_id = $2 AND status = 'waiting' AND (doctor_id IS NULL OR doctor_id = $3) AND $4::date BETWEEN from_day AND till_day`, [clinic, patient, doctor, day]);

export async function waitsTick(app, now = new Date()) {
  const rows = (await app.db.query(`${ROW} WHERE w.status = 'waiting' AND w.till_day >= $1::date - 1 ORDER BY w.created_at, w.id`, [localDay(now)])).rows;
  for (const { id } of rows) {
    await tx(app.db, async (q) => {
      const w = (await q.query(`${ROW} WHERE w.id = $1 AND w.status = 'waiting' FOR UPDATE SKIP LOCKED`, [id])).rows[0];
      if (w) await refresh(q, app, w, { now });
    }).catch((e) => app.log.error({ err: e.message }, 'wait place'));   // одна ошибка не останавливает остальных
  }
}

export default async function (app) {
  const { db, cfg } = app, box = secret(cfg);
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const cid = (req) => req.auth.member.clinic_id;
  const byId = { params: obj({ id: uuid }) };
  const body = obj({ patientId: uuid, doctorId: { type: ['string', 'null'], format: 'uuid' }, branchId: { type: ['string', 'null'], format: 'uuid' }, service: { type: 'string', maxLength: 120 },
    minutes: { type: 'integer', minimum: 5, maximum: 240 }, from: DAY, till: DAY, fromMin: minute, toMin: minute }, ['patientId', 'minutes', 'from', 'till']);

  app.get('/waits', staff({ schema: { querystring: obj({ branch: uuid }) } }), async (req) => {
    const allowed = viewScope(req), full = req.auth.member.permissions.includes('patients');
    const rows = (await db.query(`SELECT x.*, cp.name, cp.phone_enc, u.login, hk_pub_name(d.display_name, d.role) AS doctor, hk_pub_name(o.display_name, o.role) AS offer_name, coalesce(b.timezone, c.timezone) AS tz
      FROM (${ROW} WHERE w.clinic_id = $1 AND w.status = 'waiting') x JOIN clinics c ON c.user_id = x.clinic_id JOIN clinic_patients cp ON cp.id = x.clinic_patient_id
      LEFT JOIN users u ON u.id = cp.user_id AND u.status = 'active' LEFT JOIN users d ON d.id = x.doctor_id LEFT JOIN users o ON o.id = x.offer_doctor LEFT JOIN clinic_branches b ON b.id = x.offer_branch
      WHERE ($2::uuid[] IS NULL OR x.branch_id IS NULL OR x.branch_id = ANY($2)) AND ($3::uuid[] IS NULL OR x.doctor_id = ANY($3)) ORDER BY x.created_at, x.id`, [cid(req), allowed, doctorScope(req)])).rows;
    return rows.map((w) => {
      const t = box.open(w.phone_enc, `clinic_patient|${w.clinic_patient_id}|phone`), offer = w.offer_at && w.offer_at > new Date() && (!allowed || allowed.includes(w.offer_branch));
      return { id: w.id, patient: { id: w.clinic_patient_id, name: w.name, nick: w.login || null, phone: full ? t : maskPhone(t) || '' }, doctorId: w.doctor_id, doctor: w.doctor, branchId: w.branch_id, service: w.service, minutes: w.minutes,
        from: w.d1, till: w.d2, fromMin: w.from_min, toMin: w.to_min, over: w.d2 < localDay(new Date(), w.tz), createdAt: w.created_at, notifiedAt: w.notified_at,
        offer: offer ? { at: w.offer_at, tz: w.tz, doctorId: w.offer_doctor, doctor: w.offer_name, branchId: w.offer_branch } : null };
    });
  });
  app.post('/waits', staff({ schema: { body } }), (req) => tx(db, async (q) => {
    const b = req.body, clinic = cid(req), allowed = scope(req), fromMin = b.fromMin ?? 0, toMin = b.toMin ?? 1440, today = localDay();
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + clinic]);
    if (!validDay(b.from) || !validDay(b.till) || b.from > b.till || b.till < today) throw new HttpError(400, 'bad_day');
    if (b.till > addDays(today, HORIZON)) throw new HttpError(400, 'wait_too_far');
    if (toMin - fromMin < b.minutes) throw new HttpError(400, 'bad_wait_hours');
    const seen = patientScope(req, 3);
    if (!(await q.query(`SELECT 1 FROM clinic_patients p WHERE p.id = $1 AND p.clinic_id = $2 AND p.closed_at IS NULL AND ($6 OR ${seen.sql})`, [b.patientId, clinic, ...seen.args, booksAny(req)])).rowCount) throw new HttpError(404, 'patient_not_found');
    if (!b.doctorId && doctorScope(req)) throw new HttpError(400, 'doctor_required');   // «любой врач» это весь медцентр
    if (b.doctorId && !seesDoctor(req, b.doctorId)) throw new HttpError(404, 'doctor_not_found');
    if (b.doctorId && !(await q.query('SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, b.doctorId])).rowCount) throw new HttpError(404, 'doctor_not_found');
    if (b.branchId ? (allowed && !allowed.includes(b.branchId)) || !(await q.query('SELECT 1 FROM clinic_branches WHERE id = $1 AND clinic_id = $2 AND archived_at IS NULL', [b.branchId, clinic])).rowCount : allowed) throw new HttpError(404, 'branch_not_found');
    const have = (await q.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE clinic_patient_id = $2 AND doctor_id IS NOT DISTINCT FROM $3)::int AS same FROM clinic_waits WHERE clinic_id = $1 AND status = 'waiting'`, [clinic, b.patientId, b.doctorId ?? null])).rows[0];
    if (have.same) throw new HttpError(409, 'already_waiting');
    if (have.n >= LIMIT) throw new HttpError(409, 'waits_full');
    const id = (await q.query(`INSERT INTO clinic_waits(clinic_id, clinic_patient_id, doctor_id, branch_id, service, minutes, from_day, till_day, from_min, to_min, member_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [clinic, b.patientId, b.doctorId ?? null, b.branchId ?? null, (b.service || '').trim(), b.minutes, b.from, b.till, fromMin, toMin, req.auth.member.id])).rows[0].id;
    await refresh(q, app, (await q.query(`${ROW} WHERE w.id = $1`, [id])).rows[0], { now: new Date(), quiet: true });
    await clinicAudit(q, { req, action: 'wait.create', target: id, doctor: b.doctorId, branch: b.branchId });
    return { id };
  }));
  app.post('/waits/:id/remove', staff({ schema: byId }), (req) => tx(db, async (q) => {
    const r = await q.query(`UPDATE clinic_waits SET status = 'removed' WHERE id = $1 AND clinic_id = $2 AND status = 'waiting' AND ($3::uuid[] IS NULL OR branch_id IS NULL OR branch_id = ANY($3)) AND ($4::uuid[] IS NULL OR doctor_id = ANY($4)) RETURNING doctor_id, branch_id`, [req.params.id, cid(req), scope(req), doctorScope(req)]);
    if (!r.rowCount) throw new HttpError(404, 'wait_not_found');
    await clinicAudit(q, { req, action: 'wait.remove', target: req.params.id, doctor: r.rows[0].doctor_id, branch: r.rows[0].branch_id });
    return { ok: true };
  }));
}
