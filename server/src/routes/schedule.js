// График врача или медцентра и запись пациентов на приём.
// Врач (медцентр) сам задаёт правила графика, выходные и особые дни, закрывает отдельные окна и видит, кто к нему записан.
// Записываться может только пациент: врач и медцентр к другим врачам не записываются.
// Время графика — местное (HK_TZ, по умолчанию Ереван; у медцентра с кабинетом его пояс из clinics.timezone); в базе и в ответах — моменты времени в ISO.
import { tx, HttpError } from '../lib.js';
import { mailLater, whenRu } from '../mail-notify.js';
import { notify } from '../notify.js';
import { ACTIVE, ACTIVE_SQL, apptLog } from '../clinic-book.js';
import { careName } from '../names.js';
import { addDays, dowOf, hmOf, localDay, localTime, momentOf, toMin, TZ, validDay, zoneOf } from '../zone.js';

// «17 дек., 10:00» — для уведомлений.
const when = (d, tz) => new Date(d).toLocaleString('ru-RU', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const uuid = { type: 'string', format: 'uuid' };
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const HM = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const SLOTS = [5, 10, 15, 20, 30, 40, 45, 60, 90, 120];
export const DEFAULT_RULES = Object.freeze({
  slot: 30,
  week: { 1: [['09:00', '18:00']], 2: [['09:00', '18:00']], 3: [['09:00', '18:00']], 4: [['09:00', '18:00']], 5: [['09:00', '18:00']], 6: [], 0: [] },
  breaks: [['13:00', '14:00']],
  horizon: 30,      // на сколько дней вперёд открыта запись
  notice: 2,        // за сколько часов до приёма ещё можно записаться
  maxPerDay: 0,     // предел записей в день (0 — без предела)
});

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
/** Начала приёмов в день по правилам (минуты от полуночи). */
function dayTimes(rules, day, special) {
  const rs = special ? (special.off ? [] : special.ranges || []) : rules.week[dowOf(day)] || [];
  const out = [];
  for (const [a, b] of rs) {
    for (let t = toMin(a); t + rules.slot <= toMin(b); t += rules.slot) {
      if (rules.breaks.some(([x, y]) => t < toMin(y) && t + rules.slot > toMin(x))) continue;
      out.push(t);
    }
  }
  return out;
}

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const isPro = (u) => u.role === 'doctor' || u.role === 'clinic';
  const pro = () => async (req) => { if (!isPro(req.auth.user)) throw new HttpError(403, 'pro_only'); };
  const rulesOf = async (q, uid) => (await q.query('SELECT rules FROM doctor_schedules WHERE user_id = $1', [uid])).rows[0]?.rules || DEFAULT_RULES;

  /**
   * Календарь врача на days дней с from: каждое окно — free (свободно), booked (занято), closed (закрыто врачом),
   * busy (пересекается с записью на другое время: её сделали при другой длительности приёма),
   * past (время прошло или уже поздно записываться), full (достигнут предел записей за день), later (запись ещё не открыта).
   * Для врача (own) у занятых окон — кто записан. except — запись, которую переносят: сама себе она не мешает.
   */
  async function calendar(q, uid, from, days, own, except = null) {
    const rules = await rulesOf(q, uid), tz = await zoneOf(q, uid), to = addDays(from, days);
    const t0 = momentOf(from, 0, tz), t1 = momentOf(to, 0, tz);
    const special = new Map((await q.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, off, ranges FROM doctor_schedule_days WHERE user_id = $1 AND day >= $2 AND day < $3`, [uid, from, to])).rows.map((r) => [r.day, r]));
    const blocks = new Set((await q.query('SELECT starts_at FROM doctor_slot_blocks WHERE user_id = $1 AND starts_at >= $2 AND starts_at < $3', [uid, t0, t1])).rows.map((r) => +r.starts_at));
    const appts = (await q.query(`SELECT a.id, a.starts_at, a.minutes, a.service, a.patient_id, a.clinic_id, coalesce(cp.name, u.display_name) AS patient
        FROM appointments a LEFT JOIN users u ON u.id = a.patient_id LEFT JOIN clinic_patients cp ON cp.id = a.clinic_patient_id
       WHERE a.doctor_id = $1 AND a.status IN ${ACTIVE_SQL} AND a.starts_at >= $2 AND a.starts_at < $3
         AND ($4::uuid IS NULL OR a.id <> $4)`, [uid, t0, t1, except])).rows;
    const byTime = new Map(appts.map((a) => [+a.starts_at, a]));
    const overlaps = (at) => appts.some((a) => +a.starts_at < at + rules.slot * 60000 && +a.starts_at + a.minutes * 60000 > at);
    const now = Date.now(), soon = now + rules.notice * 3600e3, last = localDay(new Date(now + rules.horizon * 864e5), tz);
    const out = [];
    for (let i = 0; i < days; i++) {
      const day = addDays(from, i), sp = special.get(day) || null;
      const times = new Set(dayTimes(rules, day, sp));
      // Запись, сделанная до смены правил, остаётся видна врачу в своё время.
      for (const a of appts) if (localDay(a.starts_at, tz) === day) times.add(Math.round((+a.starts_at - +momentOf(day, 0, tz)) / 60000));
      const booked = appts.filter((a) => !a.clinic_id && localDay(a.starts_at, tz) === day).length;
      const slots = [...times].sort((a, b) => a - b).map((m) => {
        const at = momentOf(day, m, tz), a = byTime.get(+at);
        const status = a ? 'booked' : overlaps(+at) ? 'busy' : blocks.has(+at) ? 'closed' : +at < now ? 'past' : day > last ? 'later' : +at < soon ? 'past'
          : rules.maxPerDay && booked >= rules.maxPerDay ? 'full' : 'free';
        const s = { t: hmOf(m), at: at.toISOString(), status };
        if (own && a) s.appt = { id: a.id, patient: a.patient || 'Пациент', service: a.service, minutes: a.minutes };
        return s;
      });
      out.push({ day, dow: dowOf(day), off: sp ? sp.off : !(rules.week[dowOf(day)] || []).length, special: sp ? { off: sp.off, ranges: sp.ranges || [] } : null, slots });
    }
    return { rules, days: out };
  }
  /** Возможность «Запись на приём»: тариф врача, личная настройка, отключение функции платформой. */
  const bookingOn = async (q, uid) => (await q.query(`SELECT hk_feature($1, 'booking') = 'true'::jsonb AS on`, [uid])).rows[0].on === true;
  const freeAt = async (q, doctorId, at, except = null) => {
    if (!(await bookingOn(q, doctorId))) throw new HttpError(403, 'booking_off');
    const day = localDay(at, await zoneOf(q, doctorId)), cal = await calendar(q, doctorId, day, 1, false, except);
    const s = cal.days[0].slots.find((x) => +new Date(x.at) === +at);
    if (!s || s.status !== 'free') throw new HttpError(409, 'slot_unavailable');
    return cal.rules;
  };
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
    return { ...(await calendar(db, req.auth.user.id, from, req.query.days || 14, true)), booking: await bookingOn(db, req.auth.user.id) };
  });

  // ---- Пациент: свободные окна врача и запись ----
  const proUser = async (q, id) => (await q.query(`SELECT u.id, u.display_name FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.status = 'active' AND u.role IN ('doctor','clinic')`, [id])).rows[0];
  app.get('/app/doctors/:id/slots', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } }, querystring: rangeQ } }, async (req) => {
    if (!(await proUser(db, req.params.id))) throw new HttpError(404, 'not_found');
    const from = await startDay(req.query.from, req.params.id);
    if (!(await bookingOn(db, req.params.id))) return { booking: false, days: [] };
    const { rules, days } = await calendar(db, req.params.id, from, req.query.days || 14, false);
    // Пациенту — только свободно/занято, без подробностей.
    return { booking: true, slot: rules.slot, horizon: rules.horizon, days: days.map((d) => ({ day: d.day, dow: d.dow, slots: d.slots.map((s) => ({ t: s.t, at: s.at, free: s.status === 'free' })) })) };
  });
  const patientOnly = (u) => { if (u.role !== 'patient') throw new HttpError(403, isPro(u) ? 'pro_cannot_book' : 'forbidden'); };
  const book = { type: 'object', required: ['at'], additionalProperties: false, properties: { at: { type: 'string', format: 'date-time' }, service: { type: 'string', maxLength: 120 } } };
  app.post('/app/appointments', {
    preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { ...book, required: ['doctorId', 'at'], properties: { ...book.properties, doctorId: uuid } } },
  }, async (req) => {
    patientOnly(req.auth.user);
    const at = new Date(req.body.at), doctorId = req.body.doctorId;
    if (!(await proUser(db, doctorId))) throw new HttpError(404, 'not_found');
    return tx(db, async (q) => {
        await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['appt:' + doctorId]);
        const rules = await freeAt(q, doctorId, at), tz = await zoneOf(q, doctorId);
        const r = await q.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status) VALUES($1,$2,$3,$4,$5,'offline','confirmed') RETURNING id`,
          [doctorId, req.auth.user.id, at, rules.slot, (req.body.service || '').trim()]);
        await notify(q, app, doctorId, { kind: 'appt_new', title: 'Новая запись', body: `${req.auth.user.display_name || 'Пациент'} · ${when(at, tz)}${req.body.service ? ' · ' + req.body.service.trim().slice(0, 80) : ''}`, open: 'schedule' });
        // Пациенту — письмо-подтверждение (за сутки придёт ещё напоминание).
        const doc = (await q.query('SELECT hk_pub_name(u.display_name, u.role) AS name, p.address FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1', [doctorId])).rows[0] || {};
        mailLater(app, req.auth.user.id, { subject: 'вы записаны на приём',
          text: `Вы записаны к ${doc.name || 'врачу'} на ${whenRu(at, tz)}.` + (req.body.service ? `\nУслуга: ${req.body.service.trim().slice(0, 120)}.` : '') + (doc.address ? `\nАдрес: ${doc.address}.` : '') +
            '\n\nЗа сутки до приёма пришлём напоминание. Отменить или перенести запись можно в приложении (Записи).' });
        return { id: r.rows[0].id, at: at.toISOString(), minutes: rules.slot };
      });
  });
  // day и t — день и время приёма у врача: пациент в другом часовом поясе должен видеть именно их.
  app.get('/app/appointments', { preHandler: auth() }, async (req) => (await db.query(
    `SELECT a.id, a.starts_at, a.minutes, a.service, a.status, a.doctor_id, hk_pub_name(u.display_name, u.role) AS doctor_name, u.role AS doctor_role, coalesce((SELECT timezone FROM clinic_branches WHERE id = a.branch_id), (SELECT timezone FROM clinics WHERE user_id = coalesce(a.clinic_id, a.doctor_id))) AS tz,
            (SELECT display_name FROM users WHERE id = a.clinic_id) AS clinic,
            (SELECT json_build_object('rating', r.rating, 'status', r.status) FROM reviews r WHERE r.appointment_id = a.id AND r.status <> 'rejected' LIMIT 1) AS review
       FROM appointments a JOIN users u ON u.id = a.doctor_id WHERE a.patient_id = $1 ORDER BY a.starts_at DESC LIMIT 200`, [req.auth.user.id])).rows
    .map((a) => ({ id: a.id, at: a.starts_at, day: localDay(a.starts_at, a.tz || TZ), t: localTime(a.starts_at, a.tz || TZ), minutes: a.minutes, service: a.service, clinic: a.clinic || null, status: ['cancelled', 'no_show'].includes(a.status) ? 'cancelled' : a.status === 'done' ? 'done' : 'booked', past: +a.starts_at < Date.now(), finished: a.status === 'done' || (ACTIVE.includes(a.status) && !a.clinic && +a.starts_at + a.minutes * 60000 < Date.now()), review: a.review || null, doctor: { id: a.doctor_id, name: a.doctor_name, role: a.doctor_role } })));
  const mine = async (q, id, u) => {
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
      ? { kind: 'appt_cancelled', title: 'Запись отменена врачом', body: `${careName(req.auth.user.display_name, req.auth.user.role) || 'Врач'} · ${when(a.starts_at, tz)}`, open: 'appointments' }
      : { kind: 'appt_cancelled', title: 'Пациент отменил запись', body: `${req.auth.user.display_name || 'Пациент'} · ${when(a.starts_at, tz)}`, open: 'schedule' });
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
        await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['appt:' + a.doctor_id]);
        const rules = await freeAt(q, a.doctor_id, at, a.id), tz = await zoneOf(q, a.doctor_id);
        await q.query('UPDATE appointments SET starts_at = $2, minutes = $3 WHERE id = $1', [a.id, at, rules.slot]);
        await notify(q, app, a.doctor_id, { kind: 'appt_moved', title: 'Запись перенесена', body: `${req.auth.user.display_name || 'Пациент'} · ${when(a.starts_at, tz)} → ${when(at, tz)}`, open: 'schedule' });
        return { id: a.id, at: at.toISOString(), minutes: rules.slot };
      });
  });
}
