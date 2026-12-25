// График врача или медцентра и запись пациентов на приём.
// Врач (медцентр) сам задаёт правила графика, выходные и особые дни, закрывает отдельные окна и видит, кто к нему записан.
// Записываться может только пациент: врач и медцентр к другим врачам не записываются.
// К врачу можно записаться, только если он подключён к медцентру. Если у медцентра есть кабинет, свободное время берётся
// из смен врача и запись сразу видна в кабинете; иначе время задаёт личный график врача.
// Время графика — местное (HK_TZ, по умолчанию Ереван; у медцентра с кабинетом его пояс из clinics.timezone); в базе и в ответах — моменты времени в ISO.
import { tx, HttpError } from '../lib.js';
import { onlineServices, priceFor } from './clinic-services.js';
import { notify } from '../notify.js';
import { DEFAULT_RULES, bookingOn, calendar, createAppt, moveTime, near, offer, openFor, pickService, rulesOf, target, when } from '../booking.js';
import { ACTIVE, apptLog, lockAppt, placesOf, shiftsOf } from '../clinic-book.js';
import { careName } from '../names.js';
import { addDays, localDay, localTime, toMin, TZ, validDay, zoneOf } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const HM = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const SLOTS = [5, 10, 15, 20, 30, 40, 45, 60, 90, 120];

// ---- Проверка правил ----
const bad = () => new HttpError(400, 'bad_schedule');
function ranges(list, max = 6) {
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
  const rangeQ = { type: 'object', properties: { from: DAY, days: { type: 'integer', minimum: 1, maximum: 62 } } };
  const startDay = async (from, uid) => { if (!from) return localDay(new Date(), await zoneOf(db, uid)); if (!validDay(from)) throw new HttpError(400, 'bad_day'); return from; };

  // ---- Врач или медцентр: свой график ----
  app.get('/app/schedule', { preHandler: [auth(), pro()] }, async (req) => {
    const uid = req.auth.user.id, tz = await zoneOf(db, uid), today = localDay(new Date(), tz);
    const days = (await db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, off, ranges FROM doctor_schedule_days WHERE user_id = $1 AND day >= $2::date ORDER BY day`, [uid, today])).rows;
    return { rules: await rulesOf(db, uid), special: days, tz, today };
  });
  app.put('/app/schedule/rules', { preHandler: [auth(), pro()], schema: { body: { type: 'object', required: ['rules'], properties: { rules: { type: 'object' } } } } }, async (req) => {
    const rules = normRules(req.body.rules);
    await db.query(`INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2) ON CONFLICT (user_id) DO UPDATE SET rules = EXCLUDED.rules, updated_at = now()`, [req.auth.user.id, JSON.stringify(rules)]);
    return { rules };
  });
  // Особый день: выходной (off) или другие часы (ranges). …/reset — день снова по обычному графику.
  app.put('/app/schedule/days/:day', { preHandler: [auth(), pro()], schema: { params: { type: 'object', properties: { day: DAY } }, body: { type: 'object', required: ['off'], properties: { off: { type: 'boolean' }, ranges: { type: 'array' } } } } }, async (req) => {
    const { day } = req.params; if (!validDay(day) || day < localDay(new Date(), await zoneOf(db, req.auth.user.id))) throw new HttpError(400, 'bad_day');
    const rs = req.body.off ? null : ranges(req.body.ranges || []);
    if (!req.body.off && !rs.length) throw bad();
    await db.query(`INSERT INTO doctor_schedule_days(user_id, day, off, ranges) VALUES($1,$2,$3,$4) ON CONFLICT (user_id, day) DO UPDATE SET off = EXCLUDED.off, ranges = EXCLUDED.ranges`,
      [req.auth.user.id, day, req.body.off, rs ? JSON.stringify(rs) : null]);
    return { day, off: req.body.off, ranges: rs || [] };
  });
  app.post('/app/schedule/days/:day/reset', { preHandler: [auth(), pro()], schema: { params: { type: 'object', properties: { day: DAY } } } }, async (req) => {
    await db.query('DELETE FROM doctor_schedule_days WHERE user_id = $1 AND day = $2::date', [req.auth.user.id, req.params.day]);
    return { ok: true };
  });
  // Закрыть или открыть отдельное окно приёма.
  app.post('/app/schedule/blocks', { preHandler: [auth(), pro()], schema: { body: { type: 'object', required: ['at', 'on'], properties: { at: { type: 'string', format: 'date-time' }, on: { type: 'boolean' } } } } }, async (req) => {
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
    for (const d of cal.days) for (const s of d.slots) delete s.sh;
    // managed: часы приёма задают смены в медцентрах, личные часы врача не действуют.
    return { ...cal, booking: await bookingOn(db, uid), connected: !doctor || places.length > 0, managed, clinics: cabinets.map((x) => x.name) };
  });

  // ---- Пациент: свободные окна врача и запись ----
  app.get('/app/doctors/:id/slots', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } }, querystring: { type: 'object', properties: { ...rangeQ.properties, clinic: uuid, service: uuid } } } }, async (req) => {
    const t = await target(db, req.params.id, req.query.clinic).catch((e) => { if (e.status !== 409) throw e; return { no: e.code }; });
    if (t.no) return { booking: false, reason: t.no, days: [] };   // врач не подключён к медцентру или нужно выбрать врача
    const from = await startDay(req.query.from, t.id);
    if (!(await openFor(db, t))) return { booking: false, days: [] };
    await pickService(db, t, req.query.service);
    const { rules, days } = await offer(db, t, from, req.query.days || 14);
    // Пациенту — только свободно/занято, без подробностей.
    return { booking: true, slot: rules.slot, horizon: rules.horizon, days: days.map((d) => ({ day: d.day, dow: d.dow, slots: d.slots.map((s) => ({ t: s.t, at: s.at, free: s.status === 'free', ...(s.sh?.place ? { place: s.sh.place } : {}), ...(t.service?.checked ? { price: total(t.service, t.id, s.sh.branch_id) } : {}) })) })) };
  });
  const total = (s, doctor, branch) => { const c = priceFor(s, doctor, branch); return (c.price - c.discount) / 100; };
  // Услуги медцентра, которые можно выбрать при записи к врачу. price: в обычных единицах, from: в филиалах цены разные.
  app.get('/app/doctors/:id/services', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } }, querystring: { type: 'object', properties: { clinic: uuid } } } }, async (req) => {
    const t = await target(db, req.params.id, req.query.clinic).catch((e) => { if (e.status !== 409) throw e; return null; });
    if (!t?.place?.cabinet || !(await openFor(db, t))) return [];
    const list = await onlineServices(db, t.place.id, t.id), branches = (await db.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL', [t.place.id])).rows.map((b) => b.id);
    return list.map((s) => {
      const all = branches.filter((b) => !s.branches.length || s.branches.includes(b)).map((b) => total(s, t.id, b)), min = Math.min(...all);
      return { id: s.id, name: s.title, minutes: s.minutes, ...(s.checked && all.length ? { price: min, cur: s.cur, from: all.some((x) => x !== min) } : {}) };
    });
  });
  const patientOnly = (u) => { if (u.role !== 'patient') throw new HttpError(403, isPro(u) ? 'pro_cannot_book' : 'forbidden'); };
  const book = { type: 'object', required: ['at'], additionalProperties: false, properties: { at: { type: 'string', format: 'date-time' }, service: { type: 'string', maxLength: 120 } } };
  app.post('/app/appointments', {
    preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { ...book, required: ['doctorId', 'at'], properties: { ...book.properties, doctorId: uuid, clinicId: uuid, serviceId: uuid } } },
  }, async (req) => {
    patientOnly(req.auth.user);
    const at = new Date(req.body.at), doctorId = req.body.doctorId, me = req.auth.user;
    return tx(db, async (q) => {
      const r = await createAppt(q, app, { patient: { id: me.id, name: me.display_name }, doctorId, clinicId: req.body.clinicId, serviceId: req.body.serviceId, service: req.body.service, at });
      return { ...r, at: at.toISOString() };
    });
  });
  // day и t — день и время приёма у врача: пациент в другом часовом поясе должен видеть именно их.
  app.get('/app/appointments', { preHandler: auth() }, async (req) => (await db.query(
    `SELECT a.id, a.starts_at, a.minutes, a.service, a.status, a.doctor_id, hk_pub_name(u.display_name, u.role) AS doctor_name, u.role AS doctor_role, coalesce((SELECT timezone FROM clinic_branches WHERE id = a.branch_id), (SELECT timezone FROM clinics WHERE user_id = coalesce(a.clinic_id, a.doctor_id))) AS tz,
            (SELECT display_name FROM users WHERE id = a.clinic_id) AS clinic, (SELECT nullif(CASE WHEN b.main THEN (SELECT address FROM profiles WHERE user_id = b.clinic_id) ELSE b.address END, '') FROM clinic_branches b WHERE b.id = a.branch_id) AS address,
            a.clinic_id IS NULL AND (u.role = 'clinic' OR EXISTS (SELECT 1 FROM clinic_staff s JOIN users c ON c.id = s.clinic_id AND c.status = 'active' WHERE s.doctor_id = a.doctor_id AND NOT EXISTS (SELECT 1 FROM clinics k WHERE k.user_id = s.clinic_id))) AS movable,
            (SELECT json_build_object('rating', r.rating, 'status', r.status) FROM reviews r WHERE r.appointment_id = a.id AND r.status <> 'rejected' LIMIT 1) AS review
       FROM appointments a JOIN users u ON u.id = a.doctor_id WHERE a.patient_id = $1 ORDER BY a.starts_at DESC LIMIT 200`, [req.auth.user.id])).rows
    .map((a) => ({ id: a.id, at: a.starts_at, day: localDay(a.starts_at, a.tz || TZ), t: localTime(a.starts_at, a.tz || TZ), minutes: a.minutes, service: a.service, clinic: a.clinic || null, address: a.address || null, movable: a.movable, wait: ['new', 'pending'].includes(a.status), status: ['cancelled', 'no_show'].includes(a.status) ? 'cancelled' : a.status === 'done' ? 'done' : 'booked', past: +a.starts_at < Date.now(), finished: a.status === 'done' || (ACTIVE.includes(a.status) && !a.clinic && +a.starts_at + a.minutes * 60000 < Date.now()), review: a.review || null, doctor: { id: a.doctor_id, name: a.doctor_name, role: a.doctor_role } })));
  const mine = async (q, id, u) => {
    await lockAppt(q, id);
    const a = (await q.query('SELECT * FROM appointments WHERE id = $1 AND $2 IN (doctor_id, patient_id) FOR UPDATE', [id, u.id])).rows[0];
    if (!a) throw new HttpError(404, 'not_found');
    return a;
  };
  // Отменить запись может и пациент, и врач, но только до начала приёма: иначе о прошедшем приёме нельзя оставить отзыв.
  app.post('/app/appointments/:id/cancel', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => tx(db, async (q) => {
    const a = await mine(q, req.params.id, req.auth.user);
    if (!ACTIVE.includes(a.status)) return { ok: true };
    if (+a.starts_at <= Date.now()) throw new HttpError(409, 'already_started');
    await q.query(`UPDATE appointments SET status = 'cancelled', cancelled_by = $2, ver = ver + 1 WHERE id = $1`, [a.id, req.auth.user.id]);
    const tz = await zoneOf(q, a.clinic_id || a.doctor_id), byDoc = a.doctor_id === req.auth.user.id;
    await notify(q, app, byDoc ? a.patient_id : a.doctor_id, byDoc
      ? { kind: 'appt_cancelled', title: 'Запись отменена врачом', body: `${careName(req.auth.user.display_name, req.auth.user.role) || 'Врач'} · ${when(a.starts_at, tz)}`, open: 'appointments', actor: req.auth.user.id, who: careName(req.auth.user.display_name, req.auth.user.role) }
      : { kind: 'appt_cancelled', title: 'Пациент отменил запись', body: `${req.auth.user.display_name || 'Пациент'} · ${when(a.starts_at, tz)}`, open: 'schedule', actor: req.auth.user.id, who: req.auth.user.display_name });
    if (a.clinic_id) {
      const who = `${byDoc ? 'Врач' : 'Пациент'} ${req.auth.user.display_name || ''}`.trim();
      await apptLog(q, app.cfg, a.id, { who, action: 'status', before: { status: a.status }, after: { status: 'cancelled' } });
      await notify(q, app, a.clinic_id, { kind: 'appt_cancelled', title: byDoc ? 'Врач отменил запись' : 'Пациент отменил запись', body: `№ ${a.number} · ${when(a.starts_at, tz)}`, open: 'board' });
    }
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
