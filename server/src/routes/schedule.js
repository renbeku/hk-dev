// График врача или медцентра и запись пациентов на приём.
// Медцентр и врач без кабинета медцентра сами задают правила графика, выходные и особые дни, закрывают отдельные окна.
// Если медцентр ведёт кабинет, часы врача задаёт он (clinic-hours.js), а врач свой график только видит и может попросить перенести запись.
// Записываться может только пациент: врач и медцентр к другим врачам не записываются.
// К врачу можно записаться, только если он подключён к медцентру. Если у медцентра есть кабинет, свободное время берётся
// из смен врача и запись сразу видна в кабинете; иначе время задаёт личный график врача.
// Время графика — местное (HK_TZ, по умолчанию Ереван; у медцентра с кабинетом его пояс из clinics.timezone); в базе и в ответах — моменты времени в ISO.
import { tx, HttpError } from '../lib.js';
import { notify } from '../notify.js';
import { DEFAULT_RULES, bookedTo, bookingOn, calendar, createAppt, moveTime, near, offer, openFor, rulesOf, target, when } from '../booking.js';
import { ACTIVE, CONSULT, PLACE, apptLog, blocked, lockAppt, lockAppts, placesOf, shiftsOf, unconfirmed } from '../clinic-book.js';
import { CONSENT, SHARE, askShare, grantShare } from '../clinic-consent.js';
import { askResults, grantResults, resultsOn } from '../lab-results.js';
import { clinicChanged } from '../clinic-hours.js';
import { MAX_TESTS, createLabAppt, labMenu, labSlots, toLab } from '../lab-book.js';
import { careName } from '../names.js';
import { addDays, localDay, localTime, toMin, TZ, validDay, zoneOf } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const HM = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const SLOTS = [5, 10, 15, 20, 30, 40, 45, 60, 90, 120];

// ---- Проверка правил ----
const bad = () => new HttpError(400, 'bad_schedule');
export function ranges(list, max = 6) {
  if (!Array.isArray(list) || list.length > max) throw bad();
  const out = list.map((r) => {
    if (!Array.isArray(r) || r.length !== 2 || !HM.test(r[0]) || !HM.test(r[1]) || toMin(r[0]) >= toMin(r[1])) throw bad();
    return [r[0], r[1]];
  }).sort((a, b) => toMin(a[0]) - toMin(b[0]));
  for (let i = 1; i < out.length; i++) if (toMin(out[i][0]) < toMin(out[i - 1][1])) throw bad();   // промежутки не пересекаются
  return out;
}
export function normRules(r) {
  if (!r || typeof r !== 'object') throw bad();
  const int = (v, lo, hi) => { if (!Number.isInteger(v) || v < lo || v > hi) throw bad(); return v; };
  if (!SLOTS.includes(r.slot)) throw bad();
  const week = {};
  for (let d = 0; d < 7; d++) week[d] = ranges(r.week?.[d] ?? r.week?.[String(d)] ?? []);
  return { slot: r.slot, week, breaks: ranges(r.breaks || []), horizon: int(r.horizon, 1, 180), notice: int(r.notice, 0, 72), maxPerDay: int(r.maxPerDay ?? 0, 0, 100) };
}

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const isPro = (u) => u.role === 'doctor' || u.role === 'clinic';
  const pro = () => async (req) => { if (!isPro(req.auth.user)) throw new HttpError(403, 'pro_only'); };
  /** Врач, все места работы которого ведут кабинет, свой график не меняет: это делает медцентр. */
  const editor = () => async (req) => { const u = req.auth.user; if (!isPro(u)) throw new HttpError(403, 'pro_only'); if (u.role === 'doctor' && (await managed(db, u.id))) throw new HttpError(403, 'clinic_schedule'); };
  const managed = async (q, uid) => { const l = await placesOf(q, uid); return l.length > 0 && l.every((x) => x.cabinet); };
  /** Изменить график. У медцентра с кабинетом это часы основного филиала (branch-hours.js), вслед за ними подстраиваются часы его врачей; outside: сколько смен и записей осталось вне графика. */
  const change = (u, fn) => tx(db, async (q) => {
    const main = u.role === 'clinic' && (await q.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND main', [u.id])).rows[0]?.id;
    if (main) await lockAppts(q, [u.id]);
    if (main) return { outside: await clinicChanged(q, u.id, [main], () => fn(q)) };
    await fn(q); return {};
  });
  const rangeQ = { type: 'object', properties: { from: DAY, days: { type: 'integer', minimum: 1, maximum: 62 } } };
  const startDay = async (from, uid) => { if (!from) return localDay(new Date(), await zoneOf(db, uid)); if (!validDay(from)) throw new HttpError(400, 'bad_day'); return from; };

  // ---- Врач или медцентр: свой график ----
  app.get('/app/schedule', { preHandler: [auth(), pro()] }, async (req) => {
    const uid = req.auth.user.id, tz = await zoneOf(db, uid), today = localDay(new Date(), tz);
    const days = (await db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, off, ranges FROM doctor_schedule_days WHERE user_id = $1 AND day >= $2::date ORDER BY day`, [uid, today])).rows;
    return { rules: await rulesOf(db, uid), special: days, tz, today };
  });
  app.put('/app/schedule/rules', { preHandler: [auth(), editor()], schema: { body: { type: 'object', required: ['rules'], properties: { rules: { type: 'object' } } } } }, async (req) => {
    const rules = normRules(req.body.rules);
    const r = await change(req.auth.user, (q) => q.query(`INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2) ON CONFLICT (user_id) DO UPDATE SET rules = EXCLUDED.rules, updated_at = now()`, [req.auth.user.id, JSON.stringify(rules)]));
    return { rules, ...r };
  });
  // Особый день: выходной (off) или другие часы (ranges). …/reset — день снова по обычному графику.
  app.put('/app/schedule/days/:day', { preHandler: [auth(), editor()], schema: { params: { type: 'object', properties: { day: DAY } }, body: { type: 'object', required: ['off'], properties: { off: { type: 'boolean' }, ranges: { type: 'array' } } } } }, async (req) => {
    const { day } = req.params; if (!validDay(day) || day < localDay(new Date(), await zoneOf(db, req.auth.user.id))) throw new HttpError(400, 'bad_day');
    const rs = req.body.off ? null : ranges(req.body.ranges || []);
    if (!req.body.off && !rs.length) throw bad();
    const r = await change(req.auth.user, (q) => q.query(`INSERT INTO doctor_schedule_days(user_id, day, off, ranges) VALUES($1,$2,$3,$4) ON CONFLICT (user_id, day) DO UPDATE SET off = EXCLUDED.off, ranges = EXCLUDED.ranges`,
      [req.auth.user.id, day, req.body.off, rs ? JSON.stringify(rs) : null]));
    return { day, off: req.body.off, ranges: rs || [], ...r };
  });
  app.post('/app/schedule/days/:day/reset', { preHandler: [auth(), editor()], schema: { params: { type: 'object', properties: { day: DAY } } } }, async (req) => {
    if (!validDay(req.params.day)) throw new HttpError(400, 'bad_day');
    const r = await change(req.auth.user, (q) => q.query('DELETE FROM doctor_schedule_days WHERE user_id = $1 AND day = $2::date', [req.auth.user.id, req.params.day]));
    return { ok: true, ...r };
  });
  // Закрыть или открыть отдельное окно приёма.
  app.post('/app/schedule/blocks', { preHandler: [auth(), editor()], schema: { body: { type: 'object', required: ['at', 'on'], properties: { at: { type: 'string', format: 'date-time' }, on: { type: 'boolean' } } } } }, async (req) => {
    const at = new Date(req.body.at);
    if (req.body.on) await db.query('INSERT INTO doctor_slot_blocks(user_id, starts_at) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.auth.user.id, at]);
    else await db.query('DELETE FROM doctor_slot_blocks WHERE user_id = $1 AND starts_at = $2', [req.auth.user.id, at]);
    return { at: at.toISOString(), closed: req.body.on };
  });
  app.get('/app/schedule/calendar', { preHandler: [auth(), pro()], schema: { querystring: rangeQ } }, async (req) => {
    const from = await startDay(req.query.from, req.auth.user.id);
    const uid = req.auth.user.id, days = req.query.days || 14, doctor = req.auth.user.role === 'doctor';
    const places = doctor ? await placesOf(db, uid) : [], cabinets = places.filter((x) => x.cabinet), managed = cabinets.length > 0 && cabinets.length === places.length;
    const shifts = await shiftsOf(db, uid, cabinets.map((x) => x.id), ...near(from, days));
    const cal = await calendar(db, uid, from, days, { own: true, base: !managed, shifts, away: shifts });
    for (const d of cal.days) for (const s of d.slots) { delete s.sh; delete s.roomId; }
    // managed: часы приёма задают смены в медцентрах, личные часы врача не действуют.
    return { ...cal, booking: await bookingOn(db, uid), connected: !doctor || places.length > 0, managed, clinics: cabinets.map((x) => ({ id: x.id, name: x.name })) };
  });
  // ---- Прошедшие приёмы врача, время в том же поясе, что и в календаре. После ухода из медцентра его прошлые записи врачу не видны. Телефона пациента здесь нет. ----
  app.get('/app/schedule/past', { preHandler: [auth(), pro()], schema: { querystring: { type: 'object', additionalProperties: false, properties: { before: { type: 'string', format: 'date-time' }, clinic: uuid } } } }, async (req) => {
    const rows = (await db.query(`SELECT a.id, a.starts_at, a.minutes, a.service, a.status, a.clinic_id, coalesce(cp.name, p.display_name) AS patient, ${PLACE} AS place, (SELECT name FROM clinic_rooms WHERE id = a.room_id) AS room, cl.display_name AS clinic
      FROM appointments a LEFT JOIN clinic_branches b ON b.id = a.branch_id LEFT JOIN clinic_patients cp ON cp.id = a.clinic_patient_id LEFT JOIN users p ON p.id = a.patient_id LEFT JOIN users cl ON cl.id = a.clinic_id
     WHERE a.doctor_id = $1 AND a.status <> 'cancelled' AND NOT (a.clinic_id IS NOT NULL AND a.member_id IS NULL AND a.status IN ('new','pending')) AND a.starts_at < least(now(), $2::timestamptz) AND ($3::uuid IS NULL OR a.clinic_id = $3)
       AND (a.status IN ('done','no_show') OR a.starts_at + make_interval(mins => a.minutes) <= now())
       AND (a.clinic_id IS NULL OR EXISTS (SELECT 1 FROM clinic_staff s WHERE s.clinic_id = a.clinic_id AND s.doctor_id = a.doctor_id))
     ORDER BY a.starts_at DESC LIMIT 31`, [req.auth.user.id, req.query.before || new Date(), req.query.clinic || null])).rows, tz = await zoneOf(db, req.auth.user.id);
    return { more: rows.length > 30, items: rows.slice(0, 30).map((a) => ({ id: a.id, at: a.starts_at, day: localDay(a.starts_at, tz), t: localTime(a.starts_at, tz), minutes: a.minutes, service: a.service, patient: a.patient || 'Пациент', missed: a.status === 'no_show', clinic: a.clinic || '', place: a.place || '', room: a.room || '' })) };
  });

  // ---- Пациент: свободные окна врача и запись ----
  app.get('/app/doctors/:id/slots', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } }, querystring: { type: 'object', properties: { ...rangeQ.properties, days: { type: 'integer', minimum: 1, maximum: 181 }, clinic: uuid } } } }, async (req) => {
    const t = await target(db, req.params.id, req.query.clinic).catch((e) => { if (e.status !== 409) throw e; return { no: e.code }; });
    if (t.no) return { booking: false, reason: t.no, days: [] };   // врач не подключён к медцентру или нужно выбрать врача
    const from = await startDay(req.query.from, t.id);
    if (!(await openFor(db, t))) return { booking: false, days: [] };
    // Приложение просит дни с запасом, считаем не дальше, чем открыта запись: у медцентра до 90 дней, у личного графика сколько поставил врач.
    const most = Math.max(90, (await rulesOf(db, t.id)).horizon) + 1, days = Math.min(req.query.days || 14, most), open = (c) => c.days.filter((d) => d.slots.some((s) => s.status === 'free'));
    let cal = await offer(db, t, from, days), list = open(cal);
    const why = reason(cal.days, list[0]?.day, cal.rules);
    const booked = req.auth.user.role === 'patient' && (await bookedTo(db, req.auth.user.id, t.id));   // к одному врачу одна предстоящая запись
    // Ближайшие недели заняты: ищем дальше, пока открыта запись, чтобы сразу показать первый свободный день.
    for (let next = days; !list.length && next < most; next += 31) list = open(await offer(db, t, addDays(from, next), 31));
    // Пациенту только дни со свободным временем и только свободные окна: занятые он всё равно выбрать не может.
    // share: медцентр, которому пациент ещё не разрешал видеть дату рождения, пол и город. Приложение покажет галочку.
    const share = t.place?.cabinet && req.auth.user.role === 'patient' && await askShare(db, req.auth.user.id, t.place.id) ? { share: { id: t.place.id, name: (await db.query('SELECT display_name FROM users WHERE id = $1', [t.place.id])).rows[0].display_name } } : {};
    return { booking: true, ...share, slot: t.place?.cabinet ? CONSULT.minutes : cal.rules.slot, horizon: cal.rules.horizon, ...(why ? { why } : {}), ...(booked ? { booked: booked.starts_at } : {}),
      days: list.map((d) => ({ day: d.day, dow: d.dow, slots: d.slots.filter((s) => s.status === 'free').map((s) => ({ t: s.t, at: s.at, free: true, ...(s.sh?.place ? { place: s.sh.place } : {}) })) })) };
  });
  /** Почему раньше первого свободного дня записаться нельзя: на сегодня запись уже закрыта (notice: за сколько часов) или всё занято. first: этот день, если он есть. */
  function reason(days, first, rules) {
    const d = days.find((x) => x.slots.some((s) => +new Date(s.at) > Date.now())); if (!d || d.day === first) return null;
    const s = d.slots.filter((x) => +new Date(x.at) > Date.now()), late = s.find((x) => x.status === 'past');
    if (late) return { code: 'late', day: d.day, hours: late.sh?.notice ?? rules.notice };
    return s.every((x) => x.status === 'later') ? { code: 'later', day: d.day } : { code: 'full', day: d.day };
  }
  const patientOnly = (u) => { if (u.role !== 'patient') throw new HttpError(403, isPro(u) ? 'pro_cannot_book' : 'forbidden'); };
  const book = { type: 'object', required: ['at'], additionalProperties: false, properties: { at: { type: 'string', format: 'date-time' }, service: { type: 'string', maxLength: 120 } } };
  app.post('/app/appointments', {
    preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { ...book, required: ['doctorId', 'at'], properties: { ...book.properties, doctorId: uuid, clinicId: uuid, share: SHARE } } },
  }, async (req) => {
    patientOnly(req.auth.user);
    const at = new Date(req.body.at), doctorId = req.body.doctorId, me = req.auth.user;
    return tx(db, async (q) => {
      const r = await createAppt(q, app, { patient: { id: me.id, name: me.display_name }, doctorId, clinicId: req.body.clinicId, service: req.body.service, at });
      // Врач мог за это время перейти в другой медцентр: разрешение получает только тот, чьё название человек видел.
      if (req.body.share) { const { place } = await target(q, doctorId, req.body.clinicId); if (place?.cabinet && place.id === req.body.share.clinicId) await grantShare(q, me.id, place.id, req.body.share); }
      return { ...r, at: at.toISOString() };
    });
  });
  // ---- Пациент: запись на анализы в лабораторию. Сначала анализы и филиал, затем время. ----
  const LAB = { type: 'object', properties: { id: uuid } }, IDS = { type: 'array', minItems: 1, maxItems: MAX_TESTS, uniqueItems: true, items: uuid };
  app.get('/app/labs/:id', { preHandler: auth(), schema: { params: LAB } }, async (req) => {
    const m = await labMenu(db, req.params.id), me = req.auth.user;
    const share = m.booking && me.role === 'patient' && await askShare(db, me.id, req.params.id);
    const results = m.booking && me.role === 'patient' && await askResults(db, me.id, req.params.id);
    return { ...m, ...(share ? { share: { id: req.params.id, name: m.name } } : {}), ...(results ? { results: true } : {}) };
  });
  app.post('/app/labs/:id/slots', { preHandler: auth(), schema: { params: LAB, body: { type: 'object', required: ['branchId', 'tests'], additionalProperties: false, properties: { branchId: uuid, tests: IDS } } } }, (req) =>
    labSlots(db, req.params.id, { branch: req.body.branchId, tests: req.body.tests, patient: req.auth.user.role === 'patient' ? req.auth.user.id : null }));
  app.post('/app/labs/:id/appointments', {
    preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { params: LAB, body: { type: 'object', required: ['branchId', 'tests', 'at'], additionalProperties: false, properties: { branchId: uuid, tests: IDS, at: book.properties.at, share: SHARE, results: CONSENT } } },
  }, async (req) => {
    patientOnly(req.auth.user);
    const at = new Date(req.body.at), me = req.auth.user, { branchId, tests, share, results } = req.body;
    return tx(db, async (q) => {
      const r = await createLabAppt(q, app, { patient: { id: me.id, name: me.display_name }, lab: req.params.id, branch: branchId, tests, at });
      if (share && share.clinicId === req.params.id) await grantShare(q, me.id, req.params.id, share);
      if (results && await resultsOn(q)) await grantResults(q, me.id, req.params.id, results);
      return { ...r, at: at.toISOString() };
    });
  });
  // day и t — день и время приёма у врача: пациент в другом часовом поясе должен видеть именно их.
  app.get('/app/appointments', { preHandler: auth() }, async (req) => (await db.query(
    `SELECT a.id, a.starts_at, a.minutes, a.service, a.status, a.doctor_id, a.clinic_id, a.tests, hk_pub_name(coalesce(u.display_name, e.name), coalesce(u.role, 'doctor')) AS doctor_name, coalesce(u.role, 'doctor') AS doctor_role, coalesce((SELECT timezone FROM clinic_branches WHERE id = a.branch_id), (SELECT timezone FROM clinics WHERE user_id = coalesce(a.clinic_id, a.doctor_id))) AS tz,
            (SELECT display_name FROM users WHERE id = a.clinic_id) AS clinic, (SELECT nullif(CASE WHEN b.main THEN (SELECT address FROM profiles WHERE user_id = b.clinic_id) ELSE b.address END, '') FROM clinic_branches b WHERE b.id = a.branch_id) AS address,
            a.clinic_id IS NULL AND (u.role = 'clinic' OR EXISTS (SELECT 1 FROM clinic_staff s JOIN users c ON c.id = s.clinic_id AND c.status = 'active' WHERE s.doctor_id = a.doctor_id AND NOT EXISTS (SELECT 1 FROM clinics k WHERE k.user_id = s.clinic_id))) AS movable,
            (SELECT json_build_object('rating', r.rating, 'status', r.status) FROM reviews r WHERE r.appointment_id = a.id AND r.status <> 'rejected' LIMIT 1) AS review
       FROM appointments a LEFT JOIN users u ON u.id = a.doctor_id LEFT JOIN clinic_ex_doctors e ON e.id = a.ex_doctor_id WHERE a.patient_id = $1 ORDER BY a.starts_at DESC LIMIT 200`, [req.auth.user.id])).rows
    .map((a) => ({ id: a.id, at: a.starts_at, day: localDay(a.starts_at, a.tz || TZ), t: localTime(a.starts_at, a.tz || TZ), minutes: a.minutes, service: a.service, ...(toLab(a) ? { lab: true, tests: (a.tests || []).map(({ name, prep, ready }) => ({ name, prep, ready })) } : {}), clinic: a.clinic || null, address: a.address || null, movable: a.movable, wait: ['new', 'pending'].includes(a.status), status: ['cancelled', 'no_show'].includes(a.status) ? 'cancelled' : a.status === 'done' ? 'done' : 'booked', past: +a.starts_at < Date.now(), finished: a.status === 'done' || (ACTIVE.includes(a.status) && !a.clinic && +a.starts_at + a.minutes * 60000 < Date.now()), review: a.review || null, doctor: { id: a.doctor_id, name: a.doctor_name, role: a.doctor_role } })));
  const mine = async (q, id, u) => {
    await lockAppt(q, id);
    const a = (await q.query('SELECT * FROM appointments WHERE id = $1 AND $2 IN (doctor_id, patient_id) FOR UPDATE', [id, u.id])).rows[0];
    if (!a || (a.doctor_id === u.id && unconfirmed(a))) throw new HttpError(404, 'not_found');   // неподтверждённую запись врач ещё не видит
    return a;
  };
  // Отменить запись может и пациент, и врач, но только до начала приёма: иначе о прошедшем приёме нельзя оставить отзыв.
  // Запись, которую медцентр так и не подтвердил, пациент отменяет и позже: приёма не было.
  app.post('/app/appointments/:id/cancel', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => tx(db, async (q) => {
    const a = await mine(q, req.params.id, req.auth.user);
    if (!ACTIVE.includes(a.status)) return { ok: true };
    if (+a.starts_at <= Date.now() && !unconfirmed(a)) throw new HttpError(409, 'already_started');
    await q.query(`UPDATE appointments SET status = 'cancelled', cancelled_by = $2, ver = ver + 1 WHERE id = $1`, [a.id, req.auth.user.id]);
    const own = await zoneOf(q, a.doctor_id), tz = (a.branch_id && (await q.query('SELECT timezone FROM clinic_branches WHERE id = $1', [a.branch_id])).rows[0]?.timezone) || (await zoneOf(q, a.clinic_id || a.doctor_id)), byDoc = a.doctor_id === req.auth.user.id;
    if (!unconfirmed(a) && a.doctor_id !== a.clinic_id) await notify(q, app, byDoc ? a.patient_id : a.doctor_id, byDoc
      ? { kind: 'appt_cancelled', title: 'Запись отменена врачом', body: `${careName(req.auth.user.display_name, req.auth.user.role) || 'Врач'} · ${when(a.starts_at, tz)}`, open: 'appointments', actor: req.auth.user.id, who: careName(req.auth.user.display_name, req.auth.user.role) }
      : { kind: 'appt_cancelled', title: 'Пациент отменил запись', body: `${req.auth.user.display_name || 'Пациент'} · ${when(a.starts_at, own)}`, open: 'schedule', actor: req.auth.user.id, who: req.auth.user.display_name });
    if (a.clinic_id) {
      const who = `${byDoc ? 'Врач' : 'Пациент'} ${req.auth.user.display_name || ''}`.trim();
      await apptLog(q, app.cfg, a.id, { who, action: 'status', before: { status: a.status }, after: { status: 'cancelled' } });
      await notify(q, app, a.clinic_id, { kind: 'appt_cancelled', title: byDoc ? 'Врач отменил запись' : 'Пациент отменил запись', body: `№ ${a.number} · ${when(a.starts_at, tz)}`, open: 'board' });
    }
    return { ok: true };
  }));
  // ---- Врач просит перенести запись через медцентр. Время там задают смены, поэтому переносит администратор филиала. ----
  const one = { params: { type: 'object', properties: { id: uuid } } };
  const docAppt = async (q, req) => {
    const a = await mine(q, req.params.id, req.auth.user);
    if (a.doctor_id !== req.auth.user.id) throw new HttpError(403, 'pro_only');
    if (!a.clinic_id) throw new HttpError(409, 'not_clinic_booking');
    return a;
  };
  app.post('/app/appointments/:id/ask-move', { preHandler: [auth(), pro()], config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { ...one, body: { type: 'object', required: ['at'], additionalProperties: false, properties: { at: { type: 'string', format: 'date-time' } } } } }, async (req) => {
    const at = new Date(req.body.at), u = req.auth.user;
    return tx(db, async (q) => {
      const a = await docAppt(q, req);
      if (!['new', 'pending', 'confirmed'].includes(a.status) || +a.starts_at <= Date.now()) throw new HttpError(409, 'not_booked');
      if (+at <= Date.now() || +at === +a.starts_at) throw new HttpError(409, 'slot_unavailable');
      const s = (await shiftsOf(q, u.id, [a.clinic_id], ...near(localDay(at, await zoneOf(q, u.id)), 1))).find((x) => x.a <= +at && +at + a.minutes * 60000 <= x.b);
      if (!s || (await blocked(q, { clinic: a.clinic_id, doctor: u.id, branch: s.branch_id, tz: s.tz, day: s.day, room: s.room_id, at, minutes: a.minutes, except: a.id }))) throw new HttpError(409, 'slot_unavailable');
      await q.query('UPDATE clinic_asks SET done_at = now() WHERE appt_id = $1 AND done_at IS NULL', [a.id]);
      await q.query(`INSERT INTO clinic_asks(clinic_id, branch_id, doctor_id, kind, appt_id, at, day) VALUES($1,$2,$3,'move',$4,$5,$6)`, [a.clinic_id, s.branch_id, u.id, a.id, at, localDay(at, s.tz)]);
      const who = careName(u.display_name, u.role);
      await apptLog(q, app.cfg, a.id, { who: `Врач ${u.display_name || ''}`.trim(), action: 'ask', before: { at: a.starts_at }, after: { at } });
      await notify(q, app, a.clinic_id, { kind: 'appt_ask', title: 'Врач просит перенести запись', body: `${who || 'Врач'} · ${when(a.starts_at, s.tz)} → ${when(at, s.tz)}`, open: 'board', actor: u.id, who });
      return { id: a.id, ask: at.toISOString() };
    });
  });
  app.post('/app/appointments/:id/ask-move/cancel', { preHandler: [auth(), pro()], schema: one }, (req) => tx(db, async (q) => {
    const a = await docAppt(q, req);
    await q.query('UPDATE clinic_asks SET done_at = now() WHERE appt_id = $1 AND done_at IS NULL', [a.id]);
    return { ok: true };
  }));
  // Перенос — только пациентом, на свободное окно того же врача.
  app.post('/app/appointments/:id/move', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } }, body: book } }, async (req) => {
    patientOnly(req.auth.user);
    const at = new Date(req.body.at);
    return tx(db, async (q) => {
        const a = await mine(q, req.params.id, req.auth.user);
        if (a.clinic_id) throw new HttpError(409, 'clinic_booking');   // время врача в медцентре задают смены: переносит медцентр
        if (!ACTIVE.includes(a.status) || a.patient_id !== req.auth.user.id) throw new HttpError(409, 'not_booked');
        const minutes = await moveTime(q, a, at), tz = await zoneOf(q, a.doctor_id);
        await notify(q, app, a.doctor_id, { kind: 'appt_moved', title: 'Запись перенесена', body: `${req.auth.user.display_name || 'Пациент'} · ${when(a.starts_at, tz)} → ${when(at, tz)}`, open: 'schedule', actor: req.auth.user.id, who: req.auth.user.display_name });
        return { id: a.id, at: at.toISOString(), minutes };
      });
  });
}
