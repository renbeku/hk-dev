// График врача или медцентра и запись пациентов на приём.
// Врач (медцентр) сам задаёт правила графика, выходные и особые дни, закрывает отдельные окна и видит, кто к нему записан.
// Записываться может только пациент: врач и медцентр к другим врачам не записываются.
// К врачу можно записаться, только если он подключён к медцентру. Если у медцентра есть кабинет, свободное время берётся
// из смен врача и запись сразу видна в кабинете; иначе время задаёт личный график врача.
// Время графика — местное (HK_TZ, по умолчанию Ереван; у медцентра с кабинетом его пояс из clinics.timezone); в базе и в ответах — моменты времени в ISO.
import { tx, HttpError } from '../lib.js';
import { mailLater } from '../mail-notify.js';
import { MAIL } from '../mail-texts.js';
import { onlineServices, priceFor } from './clinic-services.js';
import { closeWaits } from './clinic-waits.js';
import { notify } from '../notify.js';
import { ACTIVE, ACTIVE_SQL, apptLog, blocked, placesOf, shiftsOf } from '../clinic-book.js';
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
   * busy (пересекается с записью на другое время или занят кабинет),
   * past (время прошло или уже поздно записываться), full (достигнут предел записей за день), later (запись ещё не открыта).
   * base — окна по личному графику; shifts — смены врача в медцентрах, окна идут и по ним.
   * Для врача (own) у занятых окон — кто записан, а время — в его поясе; пациенту время показываем в поясе филиала.
   * except — запись, которую переносят: сама себе она не мешает.
   * minutes — длительность выбранной услуги: окна начинаются там же, но свободным должно быть всё её время.
   */
  async function calendar(q, uid, from, days, { own = false, except = null, base = true, shifts = [], away = [], minutes = null } = {}) {
    const rules = await rulesOf(q, uid), tz = await zoneOf(q, uid), to = addDays(from, days), step = rules.slot * 60000, len = (minutes || rules.slot) * 60000;
    const t0 = new Date(+momentOf(from, 0, tz) - 864e5), t1 = new Date(+momentOf(to, 0, tz) + 864e5);   // сутки запаса: у филиала может быть другой пояс
    const special = new Map((await q.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, off, ranges FROM doctor_schedule_days WHERE user_id = $1 AND day >= $2 AND day < $3`, [uid, from, to])).rows.map((r) => [r.day, r]));
    const blocks = new Set((await q.query('SELECT starts_at FROM doctor_slot_blocks WHERE user_id = $1 AND starts_at >= $2 AND starts_at < $3', [uid, t0, t1])).rows.map((r) => +r.starts_at));
    const taken = (await q.query(`SELECT a.id, a.doctor_id, a.room_id, a.starts_at, a.minutes, a.service, a.clinic_id, coalesce(cp.name, u.display_name) AS patient
        FROM appointments a LEFT JOIN users u ON u.id = a.patient_id LEFT JOIN clinic_patients cp ON cp.id = a.clinic_patient_id
       WHERE (a.doctor_id = $1 OR a.room_id = ANY($5)) AND a.status IN ${ACTIVE_SQL} AND a.starts_at >= $2 AND a.starts_at < $3
         AND ($4::uuid IS NULL OR a.id <> $4)`, [uid, t0, t1, except, shifts.map((s) => s.room_id).filter(Boolean)])).rows;
    const appts = taken.filter((a) => a.doctor_id === uid), byTime = new Map(appts.map((a) => [+a.starts_at, a]));
    const hits = (list, at) => list.some((a) => +a.starts_at < at + len && +a.starts_at + a.minutes * 60000 > at);
    const now = Date.now(), soon = now + rules.notice * 3600e3;
    const grid = new Map();   // начало окна -> { day, t, sh: смена }
    if (base) for (let i = 0; i < days; i++) {
      const day = addDays(from, i);
      for (const m of dayTimes(rules, day, special.get(day))) {
        const at = +momentOf(day, m, tz);
        if (!away.some((s) => s.a < at + len && s.b > at)) grid.set(at, { day, t: hmOf(m) });   // в это время врач на смене в медцентре
      }
    }
    for (const sh of shifts) {
      const z = own ? tz : sh.tz;
      for (let at = sh.a; at + len <= sh.b; at += step) {
        const day = localDay(new Date(at), z);
        if (!special.get(day)?.off) grid.set(at, { day, t: localTime(at, z), sh });
      }
    }
    // Запись, сделанная до смены правил, остаётся видна врачу в своё время.
    if (own || base) for (const a of appts) if (!grid.has(+a.starts_at)) grid.set(+a.starts_at, { day: localDay(a.starts_at, tz), t: localTime(a.starts_at, tz) });
    const last = localDay(new Date(now + rules.horizon * 864e5), tz), out = [];
    for (let i = 0; i < days; i++) {
      const day = addDays(from, i), sp = special.get(day) || null;
      const count = (clinic) => appts.filter((a) => (a.clinic_id || null) === clinic && localDay(a.starts_at, tz) === day).length;
      const slots = [...grid].filter(([, g]) => g.day === day).sort((x, y) => x[0] - y[0]).map(([at, g]) => {
        const a = byTime.get(at), room = g.sh?.room_id;
        const status = a ? 'booked' : hits(appts, at) || (room && hits(taken.filter((x) => x.room_id === room), at)) ? 'busy' : blocks.has(at) || (minutes && [...blocks].some((b) => b > at && b < at + len)) ? 'closed' : at < now ? 'past' : day > last ? 'later' : at < soon ? 'past'
          : rules.maxPerDay && count(g.sh?.clinic_id || null) >= rules.maxPerDay ? 'full' : 'free';
        const s = { t: g.t, at: new Date(at).toISOString(), status, sh: g.sh };
        if (own && a) s.appt = { id: a.id, patient: a.patient || 'Пациент', service: a.service, minutes: a.minutes };
        return s;
      });
      const works = (base && (rules.week[dowOf(day)] || []).length > 0) || slots.some((s) => s.sh);
      out.push({ day, dow: dowOf(day), off: sp ? sp.off : !works, special: sp ? { off: sp.off, ranges: sp.ranges || [] } : null, slots });
    }
    return { rules, days: out };
  }
  /** Возможность «Запись на приём»: тариф врача, личная настройка, отключение функции платформой. */
  const bookingOn = async (q, uid) => (await q.query(`SELECT hk_feature($1, 'booking') = 'true'::jsonb AS on`, [uid])).rows[0].on === true;
  const near = (from, days) => [addDays(from, -1), addDays(from, days + 1)];
  /** Куда записывают: врач и медцентр, через который к нему идут. Медцентр без кабинета можно выбрать и без врача, если врачи к нему подключены. */
  async function target(q, id, clinicId) {
    const u = (await q.query(`SELECT u.id, u.role FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.status = 'active' AND u.role IN ('doctor','clinic')`, [id])).rows[0];
    if (!u) throw new HttpError(404, 'not_found');
    if (u.role === 'clinic') {
      if ((await q.query('SELECT 1 FROM clinics WHERE user_id = $1', [id])).rowCount) throw new HttpError(409, 'choose_doctor');
      if (!(await q.query(`SELECT 1 FROM clinic_staff s JOIN users d ON d.id = s.doctor_id AND d.status = 'active' WHERE s.clinic_id = $1`, [id])).rowCount) throw new HttpError(409, 'not_connected');
      return { id, place: null };
    }
    const places = await placesOf(q, id), place = clinicId ? places.find((x) => x.id === clinicId) : places[0];
    if (!place) throw new HttpError(409, 'not_connected');
    return { id, place };
  }
  const openFor = async (q, t) => (await bookingOn(q, t.id)) && (!t.place || (await bookingOn(q, t.place.id)));
  /** Окна для пациента: по сменам в кабинете медцентра или по личному графику врача. */
  async function offer(q, t, from, days, except = null) {
    if (t.place?.cabinet) {
      const s = t.service, shifts = (await shiftsOf(q, t.id, [t.place.id], ...near(from, days))).filter((x) => !s?.branches.length || s.branches.includes(x.branch_id));
      return calendar(q, t.id, from, days, { base: false, shifts, except, minutes: s?.minutes });
    }
    const cabinets = t.place ? (await placesOf(q, t.id)).filter((x) => x.cabinet).map((x) => x.id) : [];
    return calendar(q, t.id, from, days, { except, away: await shiftsOf(q, t.id, cabinets, ...near(from, days)) });
  }
  const freeAt = async (q, t, at, except = null) => {
    if (!(await openFor(q, t))) throw new HttpError(403, 'booking_off');
    const cal = await offer(q, t, addDays(localDay(at, await zoneOf(q, t.id)), -1), 3, except);
    const s = cal.days.flatMap((d) => d.slots).find((x) => +new Date(x.at) === +at);
    if (!s || s.status !== 'free') throw new HttpError(409, 'slot_unavailable');
    return { minutes: t.service?.minutes || cal.rules.slot, sh: s.sh };
  };
  /** Услуга из каталога медцентра. Её могли убрать, пока пациент выбирал время. */
  async function pickService(q, t, id) {
    if (!id) return;
    t.service = t.place?.cabinet ? (await onlineServices(q, t.place.id, t.id, id))[0] : null;
    if (!t.service) throw new HttpError(409, 'service_unavailable');
  }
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
        const t = await target(q, doctorId, req.body.clinicId), clinic = t.place?.cabinet ? t.place.id : null;
        await pickService(q, t, req.body.serviceId);
        const s = t.service, service = s ? s.title : (req.body.service || '').trim(), status = s && !s.confirm ? 'confirmed' : 'new';
        // Порядок замков тот же, что в кабинете: сначала медцентр, затем врач.
        if (clinic) await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + clinic]);
        await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['appt:' + doctorId]);
        const { minutes, sh } = await freeAt(q, t, at), tz = sh?.tz || (await zoneOf(q, doctorId)), who = me.display_name || 'Пациент';
        let id;
        if (clinic) {
          if (await blocked(q, { clinic, doctor: doctorId, branch: sh.branch_id, tz, day: sh.day, room: sh.room_id, at, minutes })) throw new HttpError(409, 'slot_unavailable');
          // Пациент попадает в базу медцентра один раз. Имя, которое исправил медцентр, не затираем.
          const pid = (await q.query('SELECT id FROM clinic_patients WHERE clinic_id = $1 AND user_id = $2', [clinic, me.id])).rows[0]?.id
            || (await q.query('INSERT INTO clinic_patients(clinic_id, user_id, name) VALUES($1,$2,$3) RETURNING id', [clinic, me.id, who])).rows[0].id;
          const cost = s ? priceFor(s, doctorId, sh.branch_id) : { price: 0, discount: 0 };
          const a = (await q.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status, clinic_id, clinic_patient_id, branch_id, room_id, source, service_id, clinic_price, clinic_discount)
            VALUES($1,$2,$3,$4,$5,'offline',$6,$7,$8,$9,$10,'app',$11,$12,$13) RETURNING id, number`, [doctorId, me.id, at, minutes, service, status, clinic, pid, sh.branch_id, sh.room_id, s?.id ?? null, cost.price, cost.discount])).rows[0];
          id = a.id;
          await apptLog(q, app.cfg, id, { who: `Пациент ${who}`, action: 'create', after: { status, at } });
          await closeWaits(q, { clinic, patient: pid, doctor: doctorId, day: sh.day });
          await notify(q, app, clinic, { kind: 'appt_new', title: 'Новая запись из приложения', body: `№ ${a.number} · ${when(at, tz)}`, open: 'board' });
        } else {
          id = (await q.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status) VALUES($1,$2,$3,$4,$5,'offline','confirmed') RETURNING id`, [doctorId, me.id, at, minutes, service])).rows[0].id;
        }
        await notify(q, app, doctorId, { kind: 'appt_new', title: 'Новая запись', body: `${who} · ${when(at, tz)}${service ? ' · ' + service.slice(0, 80) : ''}`, open: 'schedule', actor: me.id, who });
        // Пациенту — письмо-подтверждение (за сутки придёт ещё напоминание).
        const doc = (await q.query('SELECT hk_pub_name(u.display_name, u.role) AS name, p.address FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1', [doctorId])).rows[0] || {};
        const address = clinic ? sh.place : doc.address;
        mailLater(app, me.id, (lang) => MAIL[lang].booked({ doctor: doc.name, at, tz, clinic: clinic ? t.place.name : '', service, address }));
        return { id, at: at.toISOString(), minutes };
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
        await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['appt:' + a.doctor_id]);
        const t = await target(q, a.doctor_id);
        if (t.place?.cabinet) throw new HttpError(409, 'clinic_booking');   // врач теперь принимает по сменам медцентра
        const { minutes } = await freeAt(q, t, at, a.id), tz = await zoneOf(q, a.doctor_id);
        await q.query('UPDATE appointments SET starts_at = $2, minutes = $3, reminded_at = CASE WHEN starts_at = $2 THEN reminded_at END, ver = ver + 1 WHERE id = $1', [a.id, at, minutes]);
        await notify(q, app, a.doctor_id, { kind: 'appt_moved', title: 'Запись перенесена', body: `${req.auth.user.display_name || 'Пациент'} · ${when(a.starts_at, tz)} → ${when(at, tz)}`, open: 'schedule', actor: req.auth.user.id, who: req.auth.user.display_name });
        return { id: a.id, at: at.toISOString(), minutes };
      });
  });
}
