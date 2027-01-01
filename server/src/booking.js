// Запись на приём: свободное время врача и сама запись. Правила одни для приложения (routes/schedule.js) и панели (routes/ops.js).
import { HttpError } from './lib.js';
import { notDemo } from './demo.js';
import { mailLater } from './mail-notify.js';
import { MAIL } from './mail-texts.js';
import { notify } from './notify.js';
import { ACTIVE_SQL, CONSULT, PLACE, apptLog, blocked, lockAppts, placesOf, roomPicker, shiftsOf, unconfirmed } from './clinic-book.js';
import { careName } from './names.js';
import { TZ, addDays, dowOf, hmOf, localDay, localTime, momentOf, toMin, zoneOf } from './zone.js';

// «17 дек., 10:00» для уведомлений.
export const when = (d, tz) => new Date(d).toLocaleString('ru-RU', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const DEFAULT_RULES = Object.freeze({
  slot: 30,
  week: { 1: [['09:00', '18:00']], 2: [['09:00', '18:00']], 3: [['09:00', '18:00']], 4: [['09:00', '18:00']], 5: [['09:00', '18:00']], 6: [], 0: [] },
  breaks: [['13:00', '14:00']],
  horizon: 30,      // на сколько дней вперёд открыта запись
  notice: 2,        // за сколько часов до приёма ещё можно записаться
  maxPerDay: 0,     // предел записей в день (0 — без предела)
});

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

export const rulesOf = async (q, uid) => (await q.query('SELECT rules FROM doctor_schedules WHERE user_id = $1', [uid])).rows[0]?.rules || DEFAULT_RULES;

/**
 * Календарь врача на days дней с from: каждое окно — free (свободно), booked (занято), closed (закрыто врачом),
 * busy (пересекается с записью на другое время или в филиале нет свободного кабинета),
 * past (время прошло или уже поздно записываться), full (достигнут предел записей за день), later (запись ещё не открыта).
 * base — окна по личному графику; shifts — смены врача в медцентрах, окна идут и по ним. Правила записи у смены свои (их задаёт медцентр),
 * а выходные и окна, которые врач закрыл в личном графике, на смены не действуют.
 * Для врача (own) у занятых окон — кто записан, а время — в его поясе; пациенту время показываем в поясе филиала.
 * Окно в медцентре всегда длится столько же, сколько консультация (CONSULT), в личном графике сколько задал врач.
 * except — запись, которую переносят: сама себе она не мешает.
 */
export async function calendar(q, uid, from, days, { own = false, except = null, base = true, shifts = [], away = [] } = {}) {
  const rules = await rulesOf(q, uid), tz = await zoneOf(q, uid), to = addDays(from, days), rulesAt = (sh) => (sh?.slot ? sh : rules), lenAt = (sh) => (sh ? CONSULT.minutes : rules.slot) * 60000;
  const t0 = new Date(+momentOf(from, 0, tz) - 864e5), t1 = new Date(+momentOf(to, 0, tz) + 864e5);   // сутки запаса: у филиала может быть другой пояс
  const special = new Map((await q.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, off, ranges FROM doctor_schedule_days WHERE user_id = $1 AND day >= $2 AND day < $3`, [uid, from, to])).rows.map((r) => [r.day, r]));
  const blocks = new Set((await q.query('SELECT starts_at FROM doctor_slot_blocks WHERE user_id = $1 AND starts_at >= $2 AND starts_at < $3', [uid, t0, t1])).rows.map((r) => +r.starts_at));
  const taken = (await q.query(`SELECT a.id, a.doctor_id, a.room_id, a.starts_at, a.minutes, a.service, a.clinic_id, a.member_id, a.status, coalesce(cp.name, u.display_name) AS patient, a.branch_id, b.id IS NOT NULL AS placed, ${PLACE} AS place, (SELECT name FROM clinic_rooms WHERE id = a.room_id) AS room,
        (SELECT k.at FROM clinic_asks k WHERE k.appt_id = a.id AND k.done_at IS NULL) AS ask,
        a.clinic_id IS NOT NULL AND a.starts_at < now() AND NOT EXISTS (SELECT 1 FROM clinic_staff s WHERE s.clinic_id = a.clinic_id AND s.doctor_id = a.doctor_id) AS gone
      FROM appointments a LEFT JOIN clinic_branches b ON b.id = a.branch_id LEFT JOIN users u ON u.id = a.patient_id LEFT JOIN clinic_patients cp ON cp.id = a.clinic_patient_id
     WHERE a.doctor_id = $1 AND a.status IN ${ACTIVE_SQL} AND a.starts_at >= $2 AND a.starts_at < $3
       AND ($4::uuid IS NULL OR a.id <> $4)`, [uid, t0, t1, except])).rows, roomAt = await roomPicker(q, uid, shifts, except);
  const appts = taken.filter((a) => !(own && a.gone)), seen = own ? appts.filter((a) => !unconfirmed(a)) : appts, byTime = new Map(seen.map((a) => [+a.starts_at, a]));
  // Записи разложены по суткам UTC, поэтому окно сверяется только с соседними, а не со всеми за полгода.
  const near24 = new Map();
  for (const a of appts) for (let k = Math.floor(+a.starts_at / 864e5); k * 864e5 < +a.starts_at + a.minutes * 60000; k++) near24.set(k, [...(near24.get(k) || []), a]);
  const hits = (at, len) => { for (let k = Math.floor(at / 864e5); k * 864e5 < at + len; k++) if (near24.get(k)?.some((a) => +a.starts_at < at + len && +a.starts_at + a.minutes * 60000 > at)) return true; return false; };
  const now = Date.now();
  const grid = new Map();   // начало окна -> { day, t, sh: смена }
  if (base) for (let i = 0; i < days; i++) {
    const day = addDays(from, i);
    for (const m of dayTimes(rules, day, special.get(day))) {
      const start = momentOf(day, m, tz), t = hmOf(m);
      // При переводе часов вперёд местного начала может не быть. Для повторного часа сохраняем выбор momentOf.
      if (localTime(start, tz) !== t || localDay(start, tz) !== day) continue;
      const at = +start;
      if (!away.some((s) => s.a < at + lenAt() && s.b > at)) grid.set(at, { day, t });   // в это время врач на смене в медцентре
    }
  }
  for (const sh of shifts) {
    const z = own ? tz : sh.tz, step = lenAt(sh);
    for (let at = sh.a; at + lenAt(sh) <= sh.b; at += step) grid.set(at, { day: localDay(new Date(at), z), t: localTime(at, z), sh });
  }
  // Запись, сделанная до смены правил, остаётся видна врачу в своё время.
  if (own || base) for (const a of seen) if (!grid.has(+a.starts_at)) grid.set(+a.starts_at, { day: localDay(a.starts_at, tz), t: localTime(a.starts_at, tz) });
  // Местный день считается один раз на запись и на срок, а не на каждое окно: дней может быть до 181.
  const out = [], busyOn = new Map(), byDay = new Map(), lastDay = new Map();
  // Лимит сохраняет прежнюю область (врач в данном медцентре), но календарный день
  // для каждого окна и занятых записей считаем в одном и том же поясе его филиала.
  const zonesByClinic = new Map([['', new Set([tz])]]);
  for (const sh of shifts) { const k = sh.clinic_id || ''; if (!zonesByClinic.has(k)) zonesByClinic.set(k, new Set()); zonesByClinic.get(k).add(sh.tz || tz); }
  for (const a of appts) for (const z of zonesByClinic.get(a.clinic_id || '') || []) {
    const k = `${a.clinic_id || ''} ${z} ${localDay(a.starts_at, z)}`;
    busyOn.set(k, (busyOn.get(k) || 0) + 1);
  }
  for (const e of grid) { const l = byDay.get(e[1].day); if (l) l.push(e); else byDay.set(e[1].day, [e]); }
  const until = (horizon) => { if (!lastDay.has(horizon)) lastDay.set(horizon, localDay(new Date(now + horizon * 864e5), tz)); return lastDay.get(horizon); };
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i), sp = (base && special.get(day)) || null;
    const slots = (byDay.get(day) || []).sort((x, y) => x[0] - y[0]).map(([at, g]) => {
      const a = byTime.get(at), r = rulesAt(g.sh), len = lenAt(g.sh), room = g.sh ? roomAt(g.sh, at, len) : null;
      const slotZone = g.sh?.tz || tz, count = busyOn.get(`${g.sh?.clinic_id || ''} ${slotZone} ${localDay(new Date(at), slotZone)}`) || 0;
      const status = a ? 'booked' : hits(at, len) || room === undefined ? 'busy' : !g.sh && blocks.has(at) ? 'closed' : at < now ? 'past' : day > until(r.horizon) ? 'later' : at < now + r.notice * 3600e3 ? 'past'
        : r.maxPerDay && count >= r.maxPerDay ? 'full' : 'free';
      const s = { t: g.t, at: new Date(at).toISOString(), status, sh: g.sh, roomId: room };
      if (own && a) s.appt = { id: a.id, patient: a.patient || 'Пациент', service: a.service, minutes: a.minutes, wait: ['new', 'pending'].includes(a.status), ...(a.ask ? { ask: a.ask } : {}) };
      const at0 = a || g.sh;
      if (own && at0?.clinic_id) Object.assign(s, { clinic: at0.clinic_id, place: at0.place || '', room: at0.room || '', step: CONSULT.minutes });
      return s;
    });
    const works = (base && (rules.week[dowOf(day)] || []).length > 0) || slots.some((s) => s.sh);
    out.push({ day, dow: dowOf(day), off: sp ? sp.off && !slots.some((s) => s.sh) : !works, special: sp ? { off: sp.off, ranges: sp.ranges || [] } : null, slots });
  }
  return { rules, days: out };
}
/** Возможность «Запись на приём»: тариф врача, личная настройка, отключение функции платформой. */
export const bookingOn = async (q, uid) => (await q.query(`SELECT hk_feature($1, 'booking') = 'true'::jsonb AS on`, [uid])).rows[0].on === true;
export const near = (from, days) => [addDays(from, -1), addDays(from, days + 1)];
/** Куда записывают: врач и медцентр, через который к нему идут. Медцентр без кабинета можно выбрать и без врача, если врачи к нему подключены. */
export async function target(q, id, clinicId) {
  const u = (await q.query(`SELECT u.id, u.role FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.status = 'active' AND u.is_open AND u.role IN ('doctor','clinic')`, [id])).rows[0];
  if (!u) throw new HttpError(404, 'not_found');
  await notDemo(q, id, clinicId);
  if (u.role === 'clinic') {
    const org = (await q.query('SELECT kind FROM clinics WHERE user_id = $1', [id])).rows[0];
    if (org) throw new HttpError(409, org.kind === 'clinic' ? 'choose_doctor' : 'no_booking');   // в аптеку не записываются, в лабораторию свой порядок (lab-book.js)
    if (!(await q.query(`SELECT 1 FROM clinic_staff s JOIN users d ON d.id = s.doctor_id AND d.status = 'active' AND d.is_open WHERE s.clinic_id = $1`, [id])).rowCount) throw new HttpError(409, 'not_connected');
    return { id, place: null };
  }
  const places = await placesOf(q, id), place = clinicId ? places.find((x) => x.id === clinicId) : places[0];
  if (!place) throw new HttpError(409, 'not_connected');
  return { id, place };
}
export const openFor = async (q, t) => (await bookingOn(q, t.id)) && (!t.place || (await bookingOn(q, t.place.id)));
/** Окна для пациента: по сменам в кабинете медцентра или по личному графику врача. */
export async function offer(q, t, from, days, except = null) {
  if (t.place?.cabinet) {
    return calendar(q, t.id, from, days, { base: false, shifts: await shiftsOf(q, t.id, [t.place.id], ...near(from, days)), except });
  }
  const cabinets = t.place ? (await placesOf(q, t.id)).filter((x) => x.cabinet).map((x) => x.id) : [];
  return calendar(q, t.id, from, days, { except, away: await shiftsOf(q, t.id, cabinets, ...near(from, days)) });
}
export const freeAt = async (q, t, at, except = null) => {
  if (!(await openFor(q, t))) throw new HttpError(403, 'booking_off');
  const cal = await offer(q, t, addDays(localDay(at, await zoneOf(q, t.id)), -1), 3, except);
  const s = cal.days.flatMap((d) => d.slots).find((x) => +new Date(x.at) === +at);
  if (!s || s.status !== 'free') throw new HttpError(409, 'slot_unavailable');
  return { minutes: s.sh ? CONSULT.minutes : cal.rules.slot, sh: s.sh, room: s.roomId ?? null };
};

/** Предстоящая запись пациента к этому врачу, где бы её ни сделали. Сам пациент записывается к одному врачу один раз (решение владельца от 26.12.2026). */
export const bookedTo = async (q, patient, doctor) => (await q.query(`SELECT id, starts_at, branch_id, clinic_id FROM appointments WHERE patient_id = $1 AND doctor_id = $2 AND status IN ${ACTIVE_SQL} AND starts_at > now() ORDER BY starts_at LIMIT 1`, [patient, doctor])).rows[0];
/** Пациент не может быть в двух местах сразу. */
export async function patientFree(q, patient, at, minutes, except = null) {
  const hit = (await q.query(`SELECT 1 FROM appointments WHERE patient_id = $1 AND status IN ${ACTIVE_SQL} AND ($4::uuid IS NULL OR id <> $4) AND starts_at < $3 AND starts_at > $2::timestamptz - interval '1 day' AND starts_at + make_interval(mins => minutes) > $2 LIMIT 1`,
    [patient, at, new Date(+at + minutes * 60000), except])).rowCount;
  if (hit) throw new HttpError(409, 'patient_busy');
}

/**
 * Записать пациента к врачу. patient: { id, name }. by: 'app' записался сам, 'panel' записал HealKap: тогда уведомление получает и пациент.
 * Вызывать внутри транзакции. Двое на одно время не попадут: место проверяется под замком врача.
 */
export async function createAppt(q, app, { patient, doctorId, clinicId, at, service: text = '', kind = 'offline', price = 0, by = 'app' }) {
  const own = by === 'app';
  await notDemo(q, patient.id);   // демо врача и медцентр не пропускает target
  let t = await target(q, doctorId, clinicId);
  const clinic = t.place?.cabinet ? t.place.id : null;
  await lockAppts(q, clinic ? [clinic] : [], [doctorId, patient.id]);
  // Пока ждали замок, врача могли заблокировать или убрать из медцентра, а пациент мог удалить аккаунт.
  t = await target(q, doctorId, t.place?.id);
  if ((t.place?.cabinet ? t.place.id : null) !== clinic) throw new HttpError(409, 'slot_unavailable');
  if (!(await q.query(`SELECT 1 FROM users WHERE id = $1 AND status = 'active' AND is_open FOR KEY SHARE`, [patient.id])).rowCount) throw new HttpError(400, 'bad_participants');
  // Через медцентр пациент записывается на консультацию, и запись ждёт подтверждения. HealKap может записать и на другое.
  const service = clinic && own ? CONSULT.service : text.trim() || (clinic ? CONSULT.service : ''), status = 'new';
  const { minutes, sh, room } = await freeAt(q, t, at), tz = sh?.tz || (await zoneOf(q, doctorId)), who = patient.name || 'Пациент';
  if (own && (await bookedTo(q, patient.id, doctorId))) throw new HttpError(409, 'already_booked');
  await patientFree(q, patient.id, at, minutes);
  let id;
  if (clinic) {
    if (await blocked(q, { clinic, doctor: doctorId, branch: sh.branch_id, tz, day: sh.day, room, at, minutes })) throw new HttpError(409, 'slot_unavailable');
    // Закрытую по просьбе пациента карточку открывает только он сам.
    if (!own && (await q.query('SELECT 1 FROM clinic_patients WHERE clinic_id = $1 AND user_id = $2 AND closed_at IS NOT NULL', [clinic, patient.id])).rowCount) throw new HttpError(409, 'patient_closed');
    // Пациент попадает в базу медцентра один раз. Имя, которое исправил медцентр, не затираем.
    const pid = (await q.query('UPDATE clinic_patients SET closed_at = NULL, closed_by = NULL WHERE clinic_id = $1 AND user_id = $2 RETURNING id', [clinic, patient.id])).rows[0]?.id
      || (await q.query('INSERT INTO clinic_patients(clinic_id, user_id, name, branch_id) VALUES($1,$2,$3,$4) RETURNING id', [clinic, patient.id, who, sh.branch_id])).rows[0].id;
    const a = (await q.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status, clinic_id, clinic_patient_id, branch_id, room_id, source, price_minor)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, number`, [doctorId, patient.id, at, minutes, service, kind, status, clinic, pid, sh.branch_id, room, own ? 'app' : 'other', price])).rows[0];
    id = a.id;
    await apptLog(q, app.cfg, id, { who: own ? `Пациент ${who}` : 'HealKap', action: 'create', after: { status, at } });
    // Лист ожидания закроется, когда медцентр подтвердит запись: после отказа пациент должен остаться в нём.
    await notify(q, app, clinic, { kind: 'appt_new', title: own ? 'Новая запись ждёт подтверждения' : 'HealKap записал пациента, подтвердите запись', body: `№ ${a.number} · ${who} · ${when(at, tz)}`, open: 'board' });
  } else {
    id = (await q.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status, price_minor) VALUES($1,$2,$3,$4,$5,$6,'confirmed',$7) RETURNING id`, [doctorId, patient.id, at, minutes, service, kind, price])).rows[0].id;
  }
  // Врач узнает о записи, когда медцентр её подтвердит.
  if (!clinic) await notify(q, app, doctorId, { kind: 'appt_new', title: 'Новая запись', body: `${who} · ${when(at, tz)}${service ? ' · ' + service.slice(0, 80) : ''}`, open: 'schedule', actor: patient.id, who });
  const doc = (await q.query('SELECT u.display_name, u.role, hk_pub_name(u.display_name, u.role) AS name, p.address FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1', [doctorId])).rows[0] || {};
  // Пациенту письмо с подтверждением (за сутки придёт ещё напоминание). Из медцентра оно уходит, когда запись подтвердят.
  if (own) { if (!clinic) mailLater(q, app, patient.id, (lang) => MAIL[lang].booked({ doctor: doc.name, at, tz, clinic: '', service, address: doc.address })); }
  else await notify(q, app, patient.id, { kind: 'appt_new', title: clinic ? 'HealKap отправил вашу запись в медцентр' : 'HealKap записал вас на приём', body: `${careName(doc.display_name, doc.role) || 'Врач'} · ${when(at, tz)}`, open: 'appointments', actor: doctorId, who: careName(doc.display_name, doc.role) });
  return { id, minutes, wait: !!clinic };
}

/** Медцентр подтвердил запись пациента: врач узнаёт (время в поясе его графика) о ней, пациенту уходит письмо. a: строка записи с patient_name, patient_user, doctor_name и tz. */
export async function onConfirmed(q, app, a) {
  if (a.doctor_id !== a.clinic_id) await notify(q, app, a.doctor_id, { kind: 'appt_new', title: 'Новая запись', body: `${a.patient_name} · ${when(a.starts_at, TZ)}${a.service ? ' · ' + a.service.slice(0, 80) : ''}`, open: 'schedule', actor: a.patient_user, who: a.patient_name });
  if (!a.patient_user) return;
  await notify(q, app, a.patient_user, { kind: 'appt_confirmed', title: 'Запись подтверждена', body: `${a.doctor_name} · ${when(a.starts_at, a.tz)}`, open: 'appointments', actor: a.doctor_id, who: a.doctor_name });
  const p = (await q.query(`SELECT (SELECT display_name FROM users WHERE id = b.clinic_id) AS clinic, ${PLACE} AS address FROM clinic_branches b WHERE b.id = $1`, [a.branch_id])).rows[0] || {};
  mailLater(q, app, a.patient_user, (lang) => MAIL[lang].booked({ doctor: a.doctor_name, at: a.starts_at, tz: a.tz, clinic: a.doctor_id === a.clinic_id ? '' : p.clinic || '', lab: a.doctor_id === a.clinic_id, service: a.service, address: p.address }));
}
/** Новое время для записи к тому же врачу по его личному графику. Записи через кабинет переносит сам медцентр. a: строка appointments, замок врача уже взят (lockAppt). */
export async function moveTime(q, a, at) {
  if (a.clinic_id) throw new HttpError(409, 'clinic_booking');
  const t = await target(q, a.doctor_id);
  if (t.place?.cabinet) throw new HttpError(409, 'clinic_booking');   // врач теперь принимает по сменам медцентра
  const { minutes } = await freeAt(q, t, at, a.id);
  if (a.patient_id) await patientFree(q, a.patient_id, at, minutes, a.id);
  await q.query('UPDATE appointments SET starts_at = $2, minutes = $3, reminded_at = CASE WHEN starts_at = $2 THEN reminded_at END, remind_tries = CASE WHEN starts_at = $2 THEN remind_tries ELSE 0 END, remind_next_at = CASE WHEN starts_at = $2 THEN remind_next_at END, ver = ver + 1 WHERE id = $1', [a.id, at, minutes]);
  return minutes;
}
