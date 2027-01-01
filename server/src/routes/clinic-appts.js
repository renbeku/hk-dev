// Кабинет медцентра: записи к врачам и база пациентов.
// Записи лежат в общей таблице appointments, поэтому врач, пациент с аккаунтом и панель видят их сразу.
import { cityName } from '../../../clinic/words-dict.mjs';   // город всегда латиницей
import { tx, HttpError, PHONE_PATTERN, maskPhone } from '../lib.js';
import { hmac } from '../crypto.js';
import { booksAny, branchScope as scope, clinicAudit, closedName, doctorScope, needStepup, patientScope, seesDoctor, viewScope } from '../clinic.js';
import { ACTIVE, ACTIVE_SQL, AWAY, apptLog, blocked, doctorHeld, lockAppts, notAway, roomHeld, secret, unconfirmed } from '../clinic-book.js';
import { onConfirmed } from '../booking.js';
import { MAX_TESTS, pickTests, toLab } from '../lab-book.js';
import { branchHours, branchOf, heldBy, needRoom, refuse, within } from '../clinic-hours.js';
import { notify } from '../notify.js';
import { OCCASIONS, PEOPLE, isOpen, verdict } from '../greetings.js';
import { ACCOUNT, FILTERS, SEX, filtering, matcher, personOf } from '../patient-filter.js';
import { closeWaits } from './clinic-waits.js';
import { AVATAR_URL } from './app-avatar.js';
import { TZ, addDays, localDay, localTime, momentOf, toMin, validDay } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const line = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max, pattern: '^[^<>{}\\[\\]\\\\]*$' });
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const byId = { params: obj({ id: uuid }) };
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
// Именно список типов: с anyOf пустое значение превратилось бы в 0 или пустую строку.
const orNull = (s) => ({ ...s, type: [s.type, 'null'] });
const sex = { enum: [...SEX, ''] };
const phone = { anyOf: [{ type: 'string', pattern: PHONE_PATTERN }, { type: 'string', maxLength: 0 }] };
const money = { type: 'integer', minimum: 0, maximum: 100000000000 };
const len = { type: 'integer', minimum: 5, maximum: 240 };   // длительность записи, минут
const SOURCES = ['phone', 'visit', 'referral', 'site', 'other'];
const NEXT = { arrived: 1, started: 1, done: 1 };   // эти статусы ставятся только в день приёма или позже
const when = (d, tz) => new Date(d).toLocaleString('ru-RU', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Аккаунт врача могли стереть: тогда doctor_id пуст, имя берётся из clinic_ex_doctors. doctor_key: номер врача для экрана, он есть всегда.
const APPT = `SELECT a.*, coalesce(b.timezone, c.timezone) AS tz, cp.name AS patient_name, cp.user_id AS patient_user, cp.closed_at IS NOT NULL AS card_closed, cp.number::int AS patient_number, c.currency,
    hk_pub_name(coalesce(d.display_name, e.name), coalesce(d.role, 'doctor')) AS doctor_name, coalesce(a.doctor_id, a.ex_doctor_id) AS doctor_key, m.full_name AS member_name, (SELECT name FROM clinic_rooms WHERE id = a.room_id) AS room_name
  FROM appointments a JOIN clinics c ON c.user_id = a.clinic_id JOIN clinic_patients cp ON cp.id = a.clinic_patient_id LEFT JOIN users d ON d.id = a.doctor_id LEFT JOIN clinic_ex_doctors e ON e.id = a.ex_doctor_id
  LEFT JOIN clinic_branches b ON b.id = a.branch_id LEFT JOIN clinic_members m ON m.id = a.member_id`;

export default async function (app) {
  const { db, cfg } = app, box = secret(cfg);
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const cid = (req) => req.auth.member.clinic_id;
  /** Лаборатория: врача в записи нет, на его месте она сама. */
  const lab = (req) => req.auth.member.kind === 'lab';
  const may = (req, p) => req.auth.member.permissions.includes(p);
  // Сначала замок медцентра, затем врача: тем же замком врача пользуется запись из приложения.
  const lock = (q, id, doctors = []) => lockAppts(q, [id], doctors);
  const phoneHash = (clinic, p) => (p ? hmac(cfg.hmacKey, `clinic_patient|${clinic}|${p}`) : null);
  const fieldOf = (p, f) => box.open(p[f + '_enc'], `clinic_patient|${p.id}|${f}`);
  const person = (p) => personOf({ birth: fieldOf(p, 'birth'), sex: fieldOf(p, 'sex'), city: fieldOf(p, 'city') }, p.account_data);

  // ---- Место приёма ----
  async function place(q, req, { doctorId, branchId, roomId, at }) {
    const allowed = scope(req);
    const b = (!allowed || allowed.includes(branchId)) && (await q.query(`SELECT b.id, b.name, coalesce(b.timezone, c.timezone) AS tz FROM clinic_branches b JOIN clinics c ON c.user_id = b.clinic_id WHERE b.id = $1 AND b.clinic_id = $2 AND b.archived_at IS NULL`, [branchId, cid(req)])).rows[0];
    if (!b) throw new HttpError(404, 'branch_not_found');
    if (lab(req) ? doctorId !== cid(req) : !seesDoctor(req, doctorId) || !(await q.query('SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [cid(req), doctorId])).rowCount) throw new HttpError(404, 'doctor_not_found');
    await notAway(q, doctorId);
    if (isNaN(at)) throw new HttpError(400, 'bad_day');
    const day = localDay(at, b.tz);
    if (roomId) {
      if (!(await q.query('SELECT 1 FROM clinic_rooms WHERE id = $1 AND branch_id = $2 AND archived_at IS NULL', [roomId, b.id])).rowCount) throw new HttpError(400, 'room_not_found');
    } else if (roomId === undefined) {   // кабинет не выбран: берём кабинет смены
      const s = (await q.query(`SELECT room_id, from_min FROM clinic_shifts WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND day = $4 ORDER BY from_min`, [cid(req), doctorId, b.id, day])).rows;
      if (lab(req)) roomId = (await q.query(`SELECT id FROM clinic_rooms r WHERE branch_id = $1 AND archived_at IS NULL ORDER BY EXISTS (SELECT 1 FROM clinic_room_blocks x WHERE x.room_id = r.id AND x.starts_at <= $2 AND x.ends_at > $2), name, id LIMIT 1`, [b.id, at])).rows[0]?.id ?? null;
      else roomId = (s.filter((x) => +momentOf(day, x.from_min, b.tz) <= +at).at(-1) || s[0])?.room_id ?? null;
    }
    needRoom(await branchOf(q, b.id), roomId);
    return { clinic: cid(req), doctor: doctorId, branch: b.id, tz: b.tz, day, room: roomId || null, at };
  }
  const free = async (q, req, p, minutes, except, firm = false) => {
    const c = await blocked(q, { ...p, minutes, except, firm }), by = (!c || c === 'room_busy') && (await roomHeld(q, { ...p, minutes, except }));
    if (by) await refuse(q, req, { code: 'room_busy', by }, { day: p.day });
    if (c) throw new HttpError(409, c, { day: p.day, ...(c === 'doctor_busy' ? { busy: await doctorHeld(q, { ...p, minutes, except }) } : {}) });
  };

  /** Новое время только в часы филиала. Прежняя запись в день, который позже закрыли, остаётся: её подтверждают, переносят или отменяют. */
  const inHours = async (q, p, minutes) => {
    const from = toMin(localTime(p.at, p.tz)), h = await branchHours(q, await branchOf(q, p.branch), p.day, addDays(p.day, 1)), late = from + minutes - 1440;
    if (!within(h.open(p.day), from, Math.min(from + minutes, 1440)) || (late > 0 && !within(h.open(addDays(p.day, 1)), 0, late))) throw new HttpError(409, 'outside_hours', { day: p.day });
  };

  // ---- Пациенты ----
  async function savePatient(q, req, id, b) {
    for (const [f, v] of [['phone', b.phone], ['birth', b.birth], ['sex', b.sex], ['city', b.city === undefined ? undefined : cityName(b.city)], ['note', b.note]]) if (v !== undefined) await q.query(`UPDATE clinic_patients SET ${f}_enc = $2, updated_at = now() WHERE id = $1`, [id, box.seal(v, `clinic_patient|${id}|${f}`)]);
    if (b.phone !== undefined) await q.query('UPDATE clinic_patients SET phone_hash = $2 WHERE id = $1', [id, phoneHash(cid(req), b.phone)]);
  }
  /** Аккаунт по точному имени в HealKap. Демо и тех, кто закрыл аккаунт от сообщений или заблокировал медцентр, не находим. */
  async function account(q, req, nick) {
    const u = (await q.query(`SELECT u.id FROM users u WHERE u.login = $1 AND u.role = 'patient' AND u.status = 'active' AND u.is_open AND NOT u.demo AND u.dm_policy = 'all'
      AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = $2 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $2))`, [nick.trim().replace(/^@/, '').toLowerCase(), cid(req)])).rows[0];
    if (!u) throw new HttpError(404, 'user_not_found');
    const s = patientScope(req, 3), known = (await q.query(`SELECT ${s.sql} AS mine, p.closed_at FROM clinic_patients p WHERE p.clinic_id = $1 AND p.user_id = $2`, [cid(req), u.id, ...s.args])).rows[0];
    if (known) throw new HttpError(409, known.closed_at ? 'patient_closed' : known.mine ? 'patient_exists' : booksAny(req) ? 'patient_in_clinic' : 'patient_elsewhere');
    return u.id;
  }
  const newPatient = obj({ name: line(120, 2), phone, birth: DAY, sex, city: line(80), nick: line(40) }, ['name']);
  const checkBirth = (d) => { if (d && (!validDay(d) || d > localDay() || d < '1900-01-01')) throw new HttpError(400, 'bad_birth'); };
  /** Филиал новой карточки: выбранный, а если не выбран, первый из доступных: основной стоит в начале. */
  async function homeOf(q, req, id) {
    const open = (await q.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2)) ORDER BY main DESC, number', [cid(req), scope(req)])).rows.map((r) => r.id);
    if (id && !open.includes(id)) throw new HttpError(404, 'branch_not_found');
    return id || open[0] || null;
  }
  async function addPatient(q, req, b, branch) {
    checkBirth(b.birth);
    const user = b.nick ? await account(q, req, b.nick) : null;
    const id = (await q.query('INSERT INTO clinic_patients(clinic_id, user_id, name, member_id, branch_id) VALUES($1,$2,$3,$4,$5) RETURNING id', [cid(req), user, b.name.trim(), req.auth.member.id, await homeOf(q, req, branch)])).rows[0].id;
    await savePatient(q, req, id, { phone: b.phone || undefined, birth: b.birth, sex: b.sex || undefined, city: b.city?.trim() || undefined });
    await clinicAudit(q, { req, action: 'patient.create', target: id });
    return id;
  }
  const patientOf = async (q, req, id, booking = false) => {
    const s = patientScope(req, 3), p = (await q.query(`SELECT p.*, p.number::int AS number, u.login, u.id AS account, u.is_open AS account_open, ${ACCOUNT}, ${homes(7)} FROM clinic_patients p LEFT JOIN users u ON u.id = p.user_id AND u.status = 'active' WHERE p.id = $1 AND p.clinic_id = $2 AND p.closed_at IS NULL AND ($6 OR ${s.sql})`, [id, cid(req), ...s.args, booking && booksAny(req), scope(req)])).rows[0];
    if (!p) throw new HttpError(404, 'patient_not_found');
    return p;
  };
  /** Филиалы пациента: где завели карточку и куда записывался. Сотрудник видит из них только свои. n: номер значения с границей по филиалам. */
  const homes = (n) => `ARRAY(SELECT b.name FROM clinic_branches b WHERE b.clinic_id = p.clinic_id AND ($${n}::uuid[] IS NULL OR b.id = ANY($${n})) AND (b.id = p.branch_id OR EXISTS (SELECT 1 FROM appointments a WHERE a.clinic_patient_id = p.id AND a.branch_id = b.id)) ORDER BY b.main DESC, b.number) AS branches`;
  const like = (s) => '%' + s.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
  // С правом «База пациентов» видно всех и телефон. Без него доступен только подбор пациента для записи: имя и скрытый номер.
  const LIST = { q: { type: 'string', maxLength: 80 }, before: { type: 'integer', minimum: 1 } };
  async function patients(req, f) {
    // book: поиск из окна записи, находит и пациента другого филиала, но только по целому телефону или нику.
    const s = (f.q || '').trim(), full = may(req, 'patients'), strict = filtering(f);
    if (!full && s.length < 2) return [];
    const mine = patientScope(req, 9, viewScope(req)), own = '($9::uuid[] IS NULL OR a.doctor_id = ANY($9)) AND ($10::uuid[] IS NULL OR a.branch_id = ANY($10))';
    const tel = s.replace(/[^\d+]/g, ''), rows = (await db.query(`SELECT p.*, p.number::int AS number, u.login, ${ACCOUNT}, ${homes(14)}, ${mine.sql} AS mine,
        (SELECT max(a.starts_at) FROM appointments a WHERE a.clinic_patient_id = p.id AND a.status = 'done' AND ${own}) AS last,
        (SELECT min(a.starts_at) FROM appointments a WHERE a.clinic_patient_id = p.id AND a.status IN ${ACTIVE_SQL} AND a.starts_at > now() AND ${own}) AS next,
        (SELECT count(*)::int FROM appointments a WHERE a.clinic_patient_id = p.id AND a.status = 'done' AND ${own}) AS visits
      FROM clinic_patients p LEFT JOIN users u ON u.id = p.user_id AND u.status = 'active'
      WHERE p.clinic_id = $1 AND p.closed_at IS NULL AND ($2 = '' OR lower(p.name) LIKE $3 OR p.phone_hash = $4 OR u.login = $5 OR p.number::text = $6) AND ($7::bigint IS NULL OR p.number < $7) AND (${mine.sql} OR ($12 AND (p.phone_hash = $4 OR u.login = $5)))
        AND ($13::uuid IS NULL OR EXISTS (SELECT 1 FROM appointments a WHERE a.clinic_patient_id = p.id AND a.doctor_id = $13 AND (a.status = 'done' OR a.status IN ${ACTIVE_SQL}) AND ${own}))
      ORDER BY p.number DESC LIMIT $8`, [cid(req), s, like(s), tel.length > 6 ? phoneHash(cid(req), tel.startsWith('+') ? tel : '+' + tel) : null, s.replace(/^@/, '').toLowerCase(), s.replace(/^№?\s*/, ''), f.before ?? null, strict ? null : full ? 50 : 10, ...mine.args, !!f.book && booksAny(req), f.doctor || null, scope(req)])).rows;
    const out = rows.map((p) => { const t = fieldOf(p, 'phone'); return { id: p.id, number: p.number, name: p.name, nick: p.login || null, phone: full && p.mine ? t : maskPhone(t) || '', ...(full ? { last: p.last, next: p.next, visits: p.visits, ...(p.mine ? { ...person(p), branches: p.branches } : {}) } : {}) }; });
    return strict ? out.filter(matcher(f, await today(req))).slice(0, 50) : out;
  }
  app.get('/patients', staff({ schema: { querystring: obj({ ...LIST, book: { type: 'boolean' }, branch: uuid }) } }), (req) => patients(req, req.query));
  // Список с фильтрами. Условия приходят в теле, а не в адресе: адреса запросов попадают в журнал сервера.
  app.post('/patients/search', staff({ schema: { querystring: obj({ branch: uuid }), body: obj({ ...LIST, ...FILTERS }) } }), (req) => patients(req, req.body));
  /** Сегодня в медцентре: от него считаются возраст и дни рождения. */
  const today = async (req) => localDay(new Date(), (await db.query('SELECT timezone FROM clinics WHERE user_id = $1', [cid(req)])).rows[0].timezone);
  // Города пациентов, которых видит сотрудник: для выбора в фильтре.
  app.get('/patients/cities', staff({ schema: { querystring: obj({ branch: uuid }) } }), async (req) => {
    const s = patientScope(req, 2, viewScope(req)), rows = (await db.query(`SELECT p.id, p.city_enc, ${ACCOUNT} FROM clinic_patients p LEFT JOIN users u ON u.id = p.user_id AND u.status = 'active' WHERE p.clinic_id = $1 AND ${s.sql}`, [cid(req), ...s.args])).rows, seen = new Map();
    for (const p of rows) { const c = cityName(fieldOf(p, 'city') || p.account_data?.city), k = c.toLowerCase(); if (c) seen.set(k, { name: seen.get(k)?.name || c, count: (seen.get(k)?.count || 0) + 1 }); }
    return [...seen.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'));
  });
  /** С чем его можно поздравить сегодня. Спрашиваем только о том, кто разрешил показывать данные аккаунта. Отказ кнопку не прячет, иначе её отсутствие его выдало бы: при отправке ответ общий. */
  const canGreet = async (p, day) => { const x = (await db.query(`${PEOPLE} AND p.id = $3`, [p.clinic_id, day, p.id])).rows[0]; return Object.keys(OCCASIONS).filter((k) => isOpen(k, day) && ['to', 'off'].includes(verdict(x, k, day, {}))); };

  // ---- Стирание по просьбе пациента: только владелец и со свежей проверкой личности ----
  const owned = (extra) => { const o = staff(extra); return { ...o, preHandler: [...o.preHandler, async (req) => needStepup(req)] }; };
  /** Убрать имя из уведомлений медцентра, их видят все сотрудники. Ищем по номеру записи, а из листа ожидания, где номера нет, по аккаунту или имени, если оно в медцентре одно. */
  async function forget(q, p, numbers) {
    await q.query(`DELETE FROM notifications WHERE user_id = $1 AND kind LIKE 'appt%' AND (body LIKE ANY($2) OR (kind = 'appt_free' AND (actor_id = $3 OR (starts_with(body, $4 || ' · ') AND NOT EXISTS (SELECT 1 FROM clinic_patients o WHERE o.clinic_id = $1 AND o.name = $4 AND o.id <> $5)))))`,
      [p.clinic_id, numbers.map((n) => `№ ${n} · %`), p.user_id, p.name, p.id]);
  }
  /** Карточка со всем, что к ней относится: записи, лист ожидания и уведомления, где стоит имя. */
  async function erase(q, p) {
    const rows = (await q.query(`SELECT a.number, a.doctor_id, b.timezone AS tz, array_remove(array_agg(DISTINCT l.at) || a.starts_at, NULL) AS times
      FROM appointments a LEFT JOIN clinic_branches b ON b.id = a.branch_id LEFT JOIN LATERAL (SELECT unnest(ARRAY[x.before->>'at', x.after->>'at'])::timestamptz AS at FROM clinic_appt_log x WHERE x.appt_id = a.id) l ON true
      WHERE a.clinic_patient_id = $1 GROUP BY a.id, b.timezone`, [p.id])).rows;
    // Уведомления врача без номера записи: сверяем имя и время, нынешнее и прежние. У однофамильца время другое, его уведомления остаются.
    for (const r of rows) {
      const times = [...new Set(r.times.flatMap((at) => [when(at, TZ), when(at, r.tz || TZ)]))];
      await q.query(`DELETE FROM notifications WHERE user_id = $1 AND kind LIKE 'appt%' AND EXISTS (SELECT 1 FROM unnest($2::text[]) t WHERE starts_with(body, $3 || ' · ' || t) OR (actor_id = $4 AND strpos(body, ' · ' || t) > 0))`, [r.doctor_id, times, p.name, p.user_id]);
    }
    await forget(q, p, rows.map((r) => r.number));
    await q.query('DELETE FROM clinic_patients WHERE id = $1', [p.id]);
  }
  app.get('/patients/closed', staff(), async (req) => (await db.query(`SELECT p.id, p.number::int AS number, p.name, p.closed_at AS "closedAt", p.closed_by AS by, (SELECT max(a.starts_at) FROM appointments a WHERE a.clinic_patient_id = p.id AND a.status = 'done') AS last
    FROM clinic_patients p WHERE p.clinic_id = $1 AND p.closed_at IS NOT NULL ORDER BY p.closed_at DESC LIMIT 500`, [cid(req)])).rows);
  // Приёмов не было: стираем сразу. Были: закрываем, стереть можно, когда закончится срок хранения.
  app.post('/patients/:id/remove', owned({ schema: byId }), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    const p = await patientOf(q, req, req.params.id), n = (await q.query(`SELECT count(*) FILTER (WHERE status IN ${ACTIVE_SQL})::int AS open, count(*) FILTER (WHERE status = 'done')::int AS done FROM appointments WHERE clinic_patient_id = $1`, [p.id])).rows[0];
    if (n.open) throw new HttpError(409, 'patient_booked');
    if (p.user_id) await q.query('UPDATE clinic_consents SET revoked_at = now() WHERE user_id = $1 AND clinic_id = $2 AND revoked_at IS NULL', [p.user_id, cid(req)]);
    if (n.done) {
      await q.query('DELETE FROM clinic_waits WHERE clinic_patient_id = $1', [p.id]);
      await q.query('UPDATE clinic_patients SET closed_at = now(), closed_by = $2 WHERE id = $1', [p.id, req.auth.member.full_name]);
      await forget(q, p, (await q.query('SELECT number FROM appointments WHERE clinic_patient_id = $1', [p.id])).rows.map((r) => r.number));   // у врача уведомления остаются: это его приёмы
    } else await erase(q, p);
    await clinicAudit(q, { req, action: n.done ? 'patient.close' : 'patient.erase', target: '№ ' + p.number });
    return { closed: n.done > 0 };
  }));
  // Срок хранения сервер не знает: его проверяет человек и подтверждает это отдельной галочкой.
  app.post('/patients/:id/erase', owned({ schema: { ...byId, body: obj({ termOver: { const: true } }, ['termOver']) } }), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    const p = (await q.query('SELECT * FROM clinic_patients WHERE id = $1 AND clinic_id = $2 AND closed_at IS NOT NULL', [req.params.id, cid(req)])).rows[0];
    if (!p) throw new HttpError(404, 'patient_not_found');
    await erase(q, p);
    await clinicAudit(q, { req, action: 'patient.erase', target: '№ ' + p.number });
    return { ok: true };
  }));
  app.post('/patients', staff({ schema: { body: { ...newPatient, properties: { ...newPatient.properties, branchId: uuid } } } }), (req) => tx(db, async (q) => { await lock(q, cid(req)); return { id: await addPatient(q, req, req.body, req.body.branchId) }; }));
  app.get('/patients/:id', staff({ schema: byId }), async (req) => {
    const p = await patientOf(db, req, req.params.id), allowed = scope(req);
    const list = (await db.query(`${APPT} WHERE a.clinic_patient_id = $1 AND a.clinic_id = $2 AND ($3::uuid[] IS NULL OR a.branch_id = ANY($3)) AND ($4::uuid[] IS NULL OR a.doctor_id = ANY($4)) ORDER BY a.starts_at DESC LIMIT 200`, [p.id, cid(req), allowed, doctorScope(req)])).rows;
    const greetings = p.account_data ? (await db.query('SELECT g.occasion, g.created_at AS at FROM clinic_greeting_people x JOIN clinic_greetings g ON g.id = x.greeting_id WHERE x.patient_id = $1 ORDER BY g.created_at DESC LIMIT 50', [p.id])).rows : [];
    return { id: p.id, number: p.number, name: p.name, nick: p.login || null, phone: fieldOf(p, 'phone'), ...person(p), branches: p.branches, note: fieldOf(p, 'note'), createdAt: p.created_at,
      greetings, greet: p.account_data && may(req, 'greet') ? await canGreet(p, await today(req)) : [],
      appts: list.map((a) => ({ id: a.id, at: a.starts_at, day: localDay(a.starts_at, a.tz), tz: a.tz, status: a.status, doctor: a.doctor_name, service: a.service })) };
  });
  app.patch('/patients/:id', staff({ schema: { ...byId, body: { ...obj({ name: line(120, 2), phone, birth: { anyOf: [DAY, { type: 'string', maxLength: 0 }] }, sex, city: line(80), note: { type: 'string', maxLength: 2000 }, nick: line(40, 1) }), minProperties: 1 } } }), (req) => tx(db, async (q) => {
    const b = req.body, p = await patientOf(q, req, req.params.id);
    checkBirth(b.birth);
    if (b.nick) {
      if (p.user_id) throw new HttpError(409, 'patient_linked');
      await lock(q, cid(req));
      const u = await account(q, req, b.nick);
      await q.query('UPDATE clinic_patients SET user_id = $2 WHERE id = $1', [p.id, u]);
      // Будущие записи появляются у пациента в приложении, прошлые остаются только в медцентре.
      await q.query(`UPDATE appointments SET patient_id = $2 WHERE clinic_patient_id = $1 AND status IN ${ACTIVE_SQL} AND starts_at > now()`, [p.id, u]);
    }
    if (b.name) await q.query('UPDATE clinic_patients SET name = $2, updated_at = now() WHERE id = $1', [p.id, b.name.trim()]);
    // Форма присылает и то, что взято из аккаунта: эти поля себе не переписываем, пусть обновляются вместе с аккаунтом.
    const seen = { ...b }; for (const k of ['birth', 'sex', 'city']) if (p.account_data?.[k] && (k === 'city' ? cityName(b[k]) === cityName(p.account_data[k]) : b[k] === p.account_data[k]) && !fieldOf(p, k)) delete seen[k];
    await savePatient(q, req, p.id, seen);
    await clinicAudit(q, { req, action: 'patient.edit', target: p.id });   // какие именно данные, в журнал не попадает
    return { ok: true };
  }));

  // ---- Записи ----
  app.get('/rev', staff(), async (req) => ({ rev: (await db.query('SELECT rev::text AS rev FROM clinic_revs WHERE clinic_id = $1', [cid(req)])).rows[0]?.rev || '0' }));
  app.get('/appts', staff({ schema: { querystring: obj({ from: DAY, days: { type: 'integer', minimum: 1, maximum: 42 }, tz: line(60, 2) }, ['from']) } }), async (req) => {
    const { from } = req.query; if (!validDay(from)) throw new HttpError(400, 'bad_day');
    // Сутки запаса с обеих сторон: у филиалов бывают разные пояса.
    const a = new Date(addDays(from, -1) + 'T00:00:00Z'), b = new Date(addDays(from, (req.query.days || 1) + 1) + 'T00:00:00Z'), allowed = scope(req);
    const [own, other] = await Promise.all([
      db.query(`${APPT} WHERE a.clinic_id = $1 AND a.starts_at >= $2 AND a.starts_at < $3 ORDER BY a.starts_at`, [cid(req), a, b]),
      // Врач занят вне медцентра: только время, без подробностей.
      db.query(`SELECT a.doctor_id AS "doctorId", a.starts_at AS at, a.minutes FROM appointments a JOIN clinic_staff s ON s.doctor_id = a.doctor_id AND s.clinic_id = $1
        WHERE a.clinic_id IS DISTINCT FROM $1 AND a.status IN ${ACTIVE_SQL} AND a.starts_at >= $2 AND a.starts_at < $3`, [cid(req), a, b]),
    ]);
    // Чужого отделения здесь нет вовсе; у своего врача чужой филиал и другой медцентр видны только как занятое время.
    own.rows = own.rows.filter((x) => seesDoctor(req, x.doctor_id)); other.rows = other.rows.filter((x) => seesDoctor(req, x.doctorId));
    const mine = (x) => !allowed || allowed.includes(x.branch_id);
    return { appts: own.rows.filter(mine).map((x) => ({ id: x.id, number: Number(x.number), v: x.ver, doctorId: x.doctor_key, branchId: x.branch_id, roomId: x.room_id, at: x.starts_at, minutes: x.minutes, status: x.status, patient: x.card_closed ? closedName(req, x.patient_name) : x.patient_name, ...(x.card_closed ? { cardClosed: true } : {}), doctor: x.doctor_name, service: x.service, ...(toLab(x) ? { tests: x.tests?.length || 0 } : {}) })),
      busy: [...other.rows, ...own.rows.filter((x) => !mine(x) && ACTIVE.includes(x.status)).map((x) => ({ doctorId: x.doctor_id, at: x.starts_at, minutes: x.minutes }))] };
  });
  // Записи пациентов из приложения, которые ждут подтверждения медцентра. Сами они не отменяются: если время прошло, медцентр их переносит или отменяет.
  app.get('/appts/waiting', staff({ schema: { querystring: obj({ branch: uuid }) } }), async (req) => {
    const s = viewScope(req);
    return (await db.query(`${APPT} WHERE a.clinic_id = $1 AND a.member_id IS NULL AND a.status IN ('new','pending') AND ($2::uuid[] IS NULL OR a.branch_id = ANY($2)) AND ($3::uuid[] IS NULL OR a.doctor_id = ANY($3)) ORDER BY a.starts_at < now(), a.starts_at LIMIT 200`, [cid(req), s, doctorScope(req)])).rows
      .map((x) => ({ id: x.id, v: x.ver, number: Number(x.number), at: x.starts_at, tz: x.tz, minutes: x.minutes, branchId: x.branch_id, doctor: x.doctor_name, patient: x.patient_name, service: x.service }));
  });
  // Записи без врача: он ушёл из медцентра или его аккаунт не работает. Их переносят к другому врачу или отменяют.
  app.get('/appts/lost', staff(), async (req) => {
    const allowed = scope(req);
    return (await db.query(`SELECT x.*, s.doctor_id IS NULL AS gone FROM (${APPT} WHERE a.clinic_id = $1 AND a.status IN ${ACTIVE_SQL} AND a.starts_at > now()) x
      LEFT JOIN clinic_staff s ON s.clinic_id = x.clinic_id AND s.doctor_id = x.doctor_id JOIN users u ON u.id = x.doctor_id WHERE x.doctor_id <> x.clinic_id AND (s.doctor_id IS NULL OR ${AWAY('u')}) ORDER BY x.starts_at LIMIT 200`, [cid(req)])).rows
      .filter((x) => seesDoctor(req, x.doctor_id) && (!allowed || allowed.includes(x.branch_id)))
      .map((x) => ({ id: x.id, at: x.starts_at, tz: x.tz, branchId: x.branch_id, doctor: x.doctor_name, patient: x.patient_name, off: x.gone ? 'left' : 'away' }));
  });
  // ---- Просьбы врачей: перенести запись; врач закрыл окно или день ----
  const ASK = `SELECT k.*, to_char(k.day, 'YYYY-MM-DD') AS d, coalesce(b.timezone, c.timezone) AS tz, hk_pub_name(u.display_name, u.role) AS doctor, a.number, a.ver, a.starts_at, a.minutes, cp.name AS patient, a.branch_id AS appt_branch
    FROM clinic_asks k JOIN clinics c ON c.user_id = k.clinic_id JOIN clinic_branches b ON b.id = k.branch_id JOIN users u ON u.id = k.doctor_id JOIN clinic_staff s ON s.clinic_id = k.clinic_id AND s.doctor_id = k.doctor_id
    LEFT JOIN appointments a ON a.id = k.appt_id LEFT JOIN clinic_patients cp ON cp.id = a.clinic_patient_id
    WHERE k.clinic_id = $1 AND k.done_at IS NULL AND (k.kind = 'day' OR k.at > now()) AND k.day >= (now() AT TIME ZONE coalesce(b.timezone, c.timezone))::date`;
  // Просьбу видит тот, кому открыты врач и филиал. При переносе в другой филиал нужны оба: иначе перенести он не сможет.
  const seesAsk = (req, k, allowed) => seesDoctor(req, k.doctor_id) && (!allowed || (allowed.includes(k.branch_id) && (!k.appt_branch || allowed.includes(k.appt_branch))));
  app.get('/asks', staff({ schema: { querystring: obj({ branch: uuid }) } }), async (req) => {
    const all = scope(req), one = viewScope(req), list = (await db.query(`${ASK} ORDER BY k.day, k.at NULLS FIRST LIMIT 200`, [cid(req)])).rows
      .filter((k) => seesAsk(req, k, all) && (!one || one.includes(k.branch_id) || one.includes(k.appt_branch)));
    const out = [];
    for (const k of list) {
      const from = k.at || momentOf(k.d, 0, k.tz), to = k.kind === 'day' ? momentOf(k.d, 1440, k.tz) : new Date(+from + 60000);
      // Записи на закрытое время не отменяются сами: администратор должен о них знать.
      const left = k.kind === 'move' ? 0 : (await db.query(`SELECT count(*)::int AS n FROM appointments WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND status IN ${ACTIVE_SQL} AND starts_at >= now() AND starts_at < $5 AND starts_at + make_interval(mins => minutes) > $4`, [cid(req), k.doctor_id, k.branch_id, from, to])).rows[0].n;
      out.push({ id: k.id, kind: k.kind, branchId: k.branch_id, doctorId: k.doctor_id, doctor: k.doctor, day: k.d, at: k.at, tz: k.tz, left, ...(k.kind === 'move' ? { appt: { id: k.appt_id, v: k.ver, number: Number(k.number), at: k.starts_at, minutes: k.minutes, patient: k.patient, branchId: k.appt_branch } } : {}) });
    }
    return out;
  });
  // Прочитано или не переносим. Сам перенос идёт обычной правкой записи, просьба после него закрывается сама.
  app.post('/asks/:id/close', staff({ schema: byId }), (req) => tx(db, async (q) => {
    const k = (await q.query(`${ASK} AND k.id = $2 FOR UPDATE OF k`, [cid(req), req.params.id])).rows[0];
    if (!k || !seesAsk(req, k, scope(req))) throw new HttpError(404, 'ask_not_found');
    await q.query('UPDATE clinic_asks SET done_at = now() WHERE id = $1', [k.id]);
    if (k.kind === 'move') {
      await apptLog(q, cfg, k.appt_id, { who: req.auth.member.full_name, action: 'ask_no', after: { at: k.at } });
      await notify(q, app, k.doctor_id, { kind: 'appt_ask', title: 'Медцентр оставил прежнее время записи', body: `${k.patient} · ${when(k.starts_at, TZ)}`, open: 'schedule' });
    }
    return { ok: true };
  }));
  const apptOf = async (q, req, id, forUpdate = true) => {
    const a = (await q.query(`${APPT} WHERE a.id = $1 AND a.clinic_id = $2 ${forUpdate ? 'FOR UPDATE OF a' : ''}`, [id, cid(req)])).rows[0], allowed = scope(req);
    if (!a || !seesDoctor(req, a.doctor_id) || (allowed && !allowed.includes(a.branch_id))) throw new HttpError(404, 'appt_not_found');
    return a;
  };
  app.get('/appts/:id', staff({ schema: byId }), async (req) => {
    const a = await apptOf(db, req, req.params.id, false), shut = a.card_closed, p = shut ? null : await patientOf(db, req, a.clinic_patient_id), t = p && fieldOf(p, 'phone');
    // Карточка закрыта по просьбе пациента: приём виден, а имя, комментарий и причины, где его могли назвать, только владельцу. Телефона и ника нет ни у кого.
    const open = !shut || req.auth.member.role === 'owner';
    const log = (await db.query('SELECT ts, who, action, before, after, reason_enc FROM clinic_appt_log WHERE appt_id = $1 ORDER BY id DESC LIMIT 100', [a.id])).rows;
    return { id: a.id, number: Number(a.number), v: a.ver, status: a.status, ...(unconfirmed(a) ? { unconfirmed: true } : {}), at: a.starts_at, minutes: a.minutes, tz: a.tz, doctorId: a.doctor_key, doctor: a.doctor_name, branchId: a.branch_id, roomId: a.room_id,
      service: a.service, ...(toLab(a) ? { tests: a.tests || [] } : {}), serviceId: a.service_id, price: Number(a.clinic_price), discount: Number(a.clinic_discount), currency: a.currency, source: a.source, member: a.member_name, createdAt: a.created_at, comment: open ? box.open(a.comment_enc, `appt_comment|${a.id}`) : '',
      patient: shut ? { closed: true, name: closedName(req, a.patient_name), number: open ? a.patient_number : null } : { id: p.id, number: p.number, name: p.name, nick: p.login || null, phone: may(req, 'patients') ? t : maskPhone(t) || '' },
      log: log.map((l) => ({ ts: l.ts, who: open ? l.who : l.who.replace(/^Пациент .*/s, 'Пациент'), action: l.action, before: l.before, after: l.after, reason: open ? box.open(l.reason_enc, `appt_reason|${a.id}`) : '' })) };
  });

  // Кабинеты филиала на время записи: свободен или кем занят. stop: почему столько времени врач принять не может.
  app.get('/appts/:id/rooms', staff({ schema: { ...byId, querystring: obj({ minutes: len }) } }), async (req) => {
    const a = await apptOf(db, req, req.params.id, false), minutes = req.query.minutes || a.minutes, rooms = [];
    const p = { clinic: a.clinic_id, doctor: a.doctor_id, branch: a.branch_id, tz: a.tz, day: localDay(a.starts_at, a.tz), at: a.starts_at, minutes, except: a.id };
    for (const r of (await db.query('SELECT id, name FROM clinic_rooms WHERE branch_id = $1 AND archived_at IS NULL ORDER BY name, id', [a.branch_id])).rows) {
      const by = await roomHeld(db, { ...p, room: r.id });
      rooms.push({ ...r, ...(by ? { busy: (await heldBy(db, req, by)).busy || {} } : {}) });
    }
    const stop = +a.starts_at <= Date.now() ? 'appt_past' : !a.doctor_id ? 'doctor_not_found' : (!toLab(a) && (await db.query(`SELECT CASE WHEN ${AWAY('u')} THEN 'doctor_away' WHEN s.doctor_id IS NULL THEN 'doctor_not_found' END AS stop
      FROM users u LEFT JOIN clinic_staff s ON s.doctor_id = u.id AND s.clinic_id = $2 WHERE u.id = $1`, [a.doctor_id, a.clinic_id])).rows[0].stop) || (await blocked(db, { ...p, room: null, firm: ['new', 'pending'].includes(a.status) && minutes <= a.minutes }));
    return { rooms, ...(stop ? { stop, day: p.day, ...(stop === 'doctor_busy' ? { busy: await doctorHeld(db, p) } : {}) } : {}) };
  });
  // Записи собеседника из переписки: чтобы открыть нужную, не уходя искать её в расписании.
  app.get('/appts/peer/:id', staff({ schema: byId }), async (req) => (await db.query(`${APPT} WHERE a.clinic_id = $1 AND cp.user_id = $2 AND a.status IN ${ACTIVE_SQL} AND ($3::uuid[] IS NULL OR a.branch_id = ANY($3)) AND ($4::uuid[] IS NULL OR a.doctor_id = ANY($4))
      AND (a.starts_at > now() - interval '1 day' OR (a.member_id IS NULL AND a.status IN ('new','pending'))) ORDER BY a.starts_at LIMIT 50`, [cid(req), req.params.id, scope(req), doctorScope(req)])).rows
    .map((x) => ({ id: x.id, at: x.starts_at, day: localDay(x.starts_at, x.tz), tz: x.tz, minutes: x.minutes, branchId: x.branch_id, room: x.room_name || '', doctor: x.doctor_name, service: x.service, status: x.status })));

  const details = { tests: { type: 'array', maxItems: MAX_TESTS, uniqueItems: true, items: uuid }, service: { type: 'string', maxLength: 120 }, serviceId: orNull(uuid), price: money, discount: money, source: { enum: SOURCES }, comment: { type: 'string', maxLength: 1000 } };
  const slot = { doctorId: uuid, branchId: uuid, roomId: orNull(uuid), at: { type: 'string', format: 'date-time' }, minutes: len };
  /** Пациенту с аккаунтом (время филиала) и врачу (время его графика): уведомление в приложение. О записи, которую ещё не подтвердили, врач не знает. */
  async function tell(q, a, kind, title, tail = '') {
    if (a.patient_user) await notify(q, app, a.patient_user, { kind, title, body: `${a.doctor_name} · ${when(a.starts_at, a.tz)}${tail}`, open: 'appointments', actor: a.doctor_id, who: a.doctor_name });
    if (!unconfirmed(a) && !toLab(a)) await notify(q, app, a.doctor_id, { kind, title, body: `${a.patient_name} · ${when(a.starts_at, TZ)}${tail}`, open: 'schedule', actor: a.patient_user, who: a.patient_name });
  }
  const serviceOf = async (q, req, id) => { if (id && !(await q.query('SELECT 1 FROM clinic_services WHERE id = $1 AND clinic_id = $2', [id, cid(req)])).rowCount) throw new HttpError(404, 'service_not_found'); return id || null; };
  /** Анализы записи в лаборатории: названия и цены берутся из каталога, а не из запроса. Сумму сотрудник может поправить. was: запись, которую правят. */
  async function testsIn(q, req, b, branch, was = null) {
    const { tests, doctorId, serviceId, ...rest } = b;
    if (!lab(req)) { if (tests) throw new HttpError(400, 'lab_only'); if (!was && !doctorId) throw new HttpError(400, 'bad_request'); return {}; }
    if (doctorId && doctorId !== cid(req)) throw new HttpError(404, 'doctor_not_found');
    const out = { doctorId: cid(req), serviceId: undefined, tests: undefined, service: undefined };
    if (!tests?.length && (tests || !was)) throw new HttpError(400, 'tests_required');
    const same = !tests || (was?.tests && tests.length === was.tests.length && tests.every((id) => was.tests.some((t) => t.id === id)));
    // При переносе в другой филиал даже прежний набор анализов должен быть доступен там.
    if (same) {
      if (was && branch !== was.branch_id && was.tests?.length) await pickTests(q, cid(req), was.tests.map(t => t.id), branch, [], false);
      return tests ? { ...out, service: was.service } : out;   // сохраняем цену и подготовку на момент записи
    }
    const page = (await q.query('SELECT services FROM profiles WHERE user_id = $1', [cid(req)])).rows[0]?.services;
    const v = await pickTests(q, cid(req), tests, branch, page, false);
    return { ...out, tests: v.tests, service: v.service, price: rest.price ?? v.price, discount: rest.discount ?? (rest.price === undefined ? v.discount : 0) };
  }
  app.post('/appts', staff({ schema: { body: obj({ ...slot, ...details, patientId: uuid, patient: newPatient, status: { enum: ['new', 'pending', 'confirmed'] } }, ['branchId', 'at', 'minutes']) } }), (req) => tx(db, async (q) => {
    const b = { ...req.body, ...await testsIn(q, req, req.body, req.body.branchId) }, price = b.price || 0, discount = b.discount || 0;
    if (!b.patientId === !b.patient) throw new HttpError(400, 'patient_required');
    if (discount > price) throw new HttpError(400, 'bad_discount');
    await lock(q, cid(req), [b.doctorId]);
    const p = await place(q, req, { ...b, at: new Date(b.at) }); if (lab(req) && !b.tests) throw new HttpError(400, 'tests_required');
    if (p.day < localDay(new Date(), p.tz)) throw new HttpError(400, 'bad_day');
    await free(q, req, p, b.minutes); await inHours(q, p, b.minutes);
    const patient = await patientOf(q, req, b.patientId || (await addPatient(q, req, b.patient, b.branchId)), true);
    const id = (await q.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, kind, status, service, clinic_id, clinic_patient_id, branch_id, room_id, source, clinic_price, clinic_discount, member_id, service_id, tests)
      VALUES($1,$2,$3,$4,'offline',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`, [b.doctorId, patient.account_open ? patient.account : null, p.at, b.minutes, b.status || 'new', (b.service || '').trim(), cid(req), patient.id, p.branch, p.room, b.source || 'other', price, discount, req.auth.member.id, await serviceOf(q, req, b.serviceId), b.tests ? JSON.stringify(b.tests) : null])).rows[0].id;
    if (b.comment?.trim()) await q.query('UPDATE appointments SET comment_enc = $2 WHERE id = $1', [id, box.seal(b.comment.trim(), `appt_comment|${id}`)]);
    const a = await apptOf(q, req, id);
    await apptLog(q, cfg, id, { who: req.auth.member.full_name, action: 'create', after: { status: a.status, at: a.starts_at } });
    await clinicAudit(q, { req, action: 'appt.create', target: '№ ' + a.number, doctor: a.doctor_id, branch: a.branch_id });
    await closeWaits(q, { clinic: cid(req), patient: patient.id, doctor: b.doctorId, day: p.day });
    await tell(q, a, 'appt_new', 'Новая запись');
    return { id, number: Number(a.number) };
  }));
  // Правка и перенос. v: какую версию видел сотрудник. Если запись успели изменить на другом месте, чужая правка не затирается.
  app.patch('/appts/:id', staff({ schema: { ...byId, body: obj({ ...slot, ...details, source: { enum: [...SOURCES, 'app'] }, v: { type: 'integer' }, reason: { type: 'string', maxLength: 300 } }, ['v']) } }), (req) => tx(db, async (q) => {
    const old = await apptOf(q, req, req.params.id, false), doctor = old.doctor_id;
    await lock(q, cid(req), [doctor, req.body.doctorId || doctor]);
    const a = await apptOf(q, req, req.params.id);
    if (a.ver !== req.body.v) throw new HttpError(409, 'changed');
    if (!ACTIVE.includes(a.status)) throw new HttpError(409, 'appt_closed');
    const b = { ...req.body, ...await testsIn(q, req, req.body, req.body.branchId || a.branch_id, a) };
    if (b.source === 'app' && a.source !== 'app') throw new HttpError(400, 'bad_source');   // этот источник ставит только само приложение
    const price = b.price ?? Number(a.clinic_price), discount = b.discount ?? Number(a.clinic_discount);
    if (discount > price) throw new HttpError(400, 'bad_discount');
    const at = b.at ? new Date(b.at) : a.starts_at, minutes = b.minutes ?? a.minutes, doctorId = b.doctorId && b.doctorId !== a.doctor_key ? b.doctorId : a.doctor_id, branchId = b.branchId || a.branch_id;
    const moved = +at !== +a.starts_at || doctorId !== a.doctor_id || branchId !== a.branch_id;
    const roomId = b.roomId !== undefined ? b.roomId : moved && (doctorId !== a.doctor_id || branchId !== a.branch_id) ? undefined : a.room_id;
    if (moved && !b.reason?.trim()) throw new HttpError(400, 'reason_required');
    let room = a.room_id, status = a.status;
    if (moved || minutes !== a.minutes || roomId !== a.room_id) {
      const p = await place(q, req, { doctorId, branchId, roomId, at });
      if (moved && p.day < localDay(new Date(), p.tz)) throw new HttpError(400, 'bad_day');
      await free(q, req, p, minutes, a.id); if (moved) await inHours(q, p, minutes); room = p.room;
      // Приём перенесли на другой день: пациент ещё не пришёл, прежние отметки о приходе и начале снимаются.
      if (['arrived', 'started'].includes(status) && p.day > localDay(new Date(), p.tz)) status = 'confirmed';
    }
    await q.query(`UPDATE appointments SET doctor_id = $2::uuid, ex_doctor_id = CASE WHEN $2::uuid IS NULL THEN ex_doctor_id END, branch_id = $3, room_id = $4, starts_at = $5, minutes = $6, service = $7, clinic_price = $8, clinic_discount = $9, source = $10, service_id = $11, status = $12, tests = coalesce($13, tests),
        reminded_at = CASE WHEN starts_at = $5 THEN reminded_at END, remind_tries = CASE WHEN starts_at = $5 THEN remind_tries ELSE 0 END, remind_next_at = CASE WHEN starts_at = $5 THEN remind_next_at END, ver = ver + 1 WHERE id = $1`, [a.id, doctorId, branchId, room, at, minutes, (b.service ?? a.service).trim(), price, discount, b.source || a.source, b.serviceId === undefined ? a.service_id : await serviceOf(q, req, b.serviceId), status, b.tests ? JSON.stringify(b.tests) : null]);
    if (b.comment !== undefined) await q.query('UPDATE appointments SET comment_enc = $2 WHERE id = $1', [a.id, box.seal(b.comment.trim(), `appt_comment|${a.id}`)]);
    const n = await apptOf(q, req, a.id), pick = (x) => ({ status: x.status, at: x.starts_at, minutes: x.minutes, doctor: x.doctor_name, room: x.room_name || '', service: x.service, price: Number(x.clinic_price), discount: Number(x.clinic_discount) });
    const was = pick(a), now = pick(n), diff = Object.keys(was).filter((k) => String(was[k]) !== String(now[k])), only = (x) => Object.fromEntries(diff.map((k) => [k, x[k]]));
    await apptLog(q, cfg, a.id, { who: req.auth.member.full_name, action: moved ? 'move' : 'edit', before: only(was), after: only(now), reason: b.reason?.trim() });
    await clinicAudit(q, { req, action: moved ? 'appt.move' : 'appt.edit', target: '№ ' + a.number, doctor: n.doctor_id, branch: n.branch_id });
    if (moved) {
      if (n.doctor_id !== a.doctor_id && !unconfirmed(a)) {   // прежнему врачу: запись ушла, новому: появилась
        await notify(q, app, a.doctor_id, { kind: 'appt_moved', title: 'Запись передана другому врачу', body: `${a.patient_name} · ${when(a.starts_at, TZ)}`, open: 'schedule', actor: a.patient_user, who: a.patient_name });
      }
      await tell(q, n, 'appt_moved', 'Запись перенесена');
    }
    return { v: n.ver };
  }));
  // roomId и minutes: кабинет и длительность, которые сотрудник ставит, подтверждая запись. С этого времени врач и кабинет заняты.
  app.post('/appts/:id/status', staff({ schema: { ...byId, body: obj({ v: { type: 'integer' }, status: { enum: [...ACTIVE.slice(1), 'done', 'cancelled', 'no_show'] }, roomId: uuid, minutes: len, reason: { type: 'string', maxLength: 300 } }, ['v', 'status']) } }), (req) => tx(db, async (q) => {
    const b = req.body, doctor = (await apptOf(q, req, req.params.id, false)).doctor_id;
    await lock(q, cid(req), [doctor]);
    const a = await apptOf(q, req, req.params.id), today = localDay(new Date(), a.tz);
    if (a.ver !== b.v) throw new HttpError(409, 'changed');
    if (a.status === b.status) return { v: a.ver };
    if (a.card_closed) throw new HttpError(409, 'patient_closed');
    // Отмена и завершение окончательные. «Не явился» можно исправить: пациент опоздал.
    if (!ACTIVE.includes(a.status) && !(a.status === 'no_show' && b.status === 'arrived')) throw new HttpError(409, 'appt_closed');
    if (NEXT[b.status] && localDay(a.starts_at, a.tz) > today) throw new HttpError(409, 'too_early');
    if (b.status === 'no_show' && +a.starts_at > Date.now()) throw new HttpError(409, 'too_early');
    if (b.status === 'no_show' && unconfirmed(a)) throw new HttpError(409, 'appt_unconfirmed');   // приём не подтверждали: ждать пациента было некому
    if (b.status === 'cancelled' && !b.reason?.trim()) throw new HttpError(400, 'reason_required');
    if (a.status === 'no_show') {   // время могли отдать другому
      if (toLab(a) && (await blocked(q, { clinic: a.clinic_id, doctor: a.doctor_id, branch: a.branch_id, at: a.starts_at, minutes: a.minutes, except: a.id })) === 'lab_full') throw new HttpError(409, 'lab_full', { day: localDay(a.starts_at, a.tz) });
      const hit = !toLab(a) && (await q.query(`SELECT 1 FROM appointments WHERE doctor_id = $1 AND id <> $2 AND status IN ${ACTIVE_SQL} AND starts_at < $3::timestamptz + make_interval(mins => $4) AND starts_at + make_interval(mins => minutes) > $3 LIMIT 1`, [a.doctor_id, a.id, a.starts_at, a.minutes])).rowCount;
      if (hit) throw new HttpError(409, 'doctor_busy', { day: localDay(a.starts_at, a.tz) });
      const by = await roomHeld(q, { clinic: a.clinic_id, doctor: a.doctor_id, branch: a.branch_id, tz: a.tz, room: a.room_id, at: a.starts_at, minutes: a.minutes, except: a.id });
      if (by) await refuse(q, req, { code: 'room_busy', by }, { day: localDay(a.starts_at, a.tz) });
    }
    let room = a.room_id, minutes = a.minutes;
    if (b.status === 'confirmed') {
      if (a.branch_id) needRoom(await branchOf(q, a.branch_id), b.roomId || room);
      // Подтвердить можно только приём, который состоится: время не прошло, врач работает и свободен.
      const first = ['new', 'pending'].includes(a.status);
      if (first && +a.starts_at <= Date.now()) throw new HttpError(409, 'appt_past');
      if (first || (b.roomId && b.roomId !== room) || (b.minutes && b.minutes !== minutes)) {
        const p = await place(q, req, { doctorId: a.doctor_id, branchId: a.branch_id, roomId: b.roomId || room, at: a.starts_at });
        minutes = b.minutes || minutes; await free(q, req, p, minutes, a.id, first && minutes <= a.minutes); room = p.room;
      } else if (room) {   // кабинет закрыли, пока запись ждала
        const by = await roomHeld(q, { clinic: a.clinic_id, doctor: a.doctor_id, branch: a.branch_id, tz: a.tz, room, at: a.starts_at, minutes, except: a.id });
        if (by?.closed) await refuse(q, req, { code: 'room_busy', by }, { day: localDay(a.starts_at, a.tz) });
      }
    }
    await q.query('UPDATE appointments SET status = $2, room_id = $4, minutes = $5, ver = ver + 1, cancelled_by = CASE WHEN $2 = $3 THEN clinic_id ELSE cancelled_by END WHERE id = $1', [a.id, b.status, 'cancelled', room, minutes]);
    const now = room === a.room_id ? a.room_name : (await q.query('SELECT name FROM clinic_rooms WHERE id = $1', [room])).rows[0].name;
    await apptLog(q, cfg, a.id, { who: req.auth.member.full_name, action: 'status', before: { status: a.status, ...(now !== a.room_name ? { room: a.room_name || '' } : {}), ...(minutes !== a.minutes ? { minutes: a.minutes } : {}) },
      after: { status: b.status, ...(b.status === 'confirmed' && now ? { room: now } : {}), ...(minutes !== a.minutes ? { minutes } : {}) }, reason: b.reason?.trim() });
    await clinicAudit(q, { req, action: b.status === 'cancelled' ? 'appt.cancel' : 'appt.status', target: '№ ' + a.number, doctor: a.doctor_id, branch: a.branch_id });
    if (b.status === 'cancelled') await tell(q, a, 'appt_cancelled', 'Запись отменена медцентром');
    if (unconfirmed(a) && b.status !== 'cancelled') {
      await closeWaits(q, { clinic: a.clinic_id, patient: a.clinic_patient_id, doctor: a.doctor_id, day: localDay(a.starts_at, a.tz) });
      await onConfirmed(q, app, a);
    }
    else if (b.status === 'confirmed' && a.patient_user) await notify(q, app, a.patient_user, { kind: 'appt_confirmed', title: 'Запись подтверждена', body: `${a.doctor_name} · ${when(a.starts_at, a.tz)}`, open: 'appointments', actor: a.doctor_id, who: a.doctor_name });
    return { v: a.ver + 1 };
  }));
}
