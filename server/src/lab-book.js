// Запись на анализы в лабораторию. Врача здесь нет: на его месте в записи стоит сама лаборатория (doctor_id = clinic_id),
// поэтому карточка, журнал, напоминания и отзывы общие с записью к врачу. Время даёт график филиала, а сколько человек
// принимают одновременно, задаёт филиал (clinic_branches.capacity). Кабинет выбирает лаборатория при подтверждении.
import { HttpError } from './lib.js';
import { notDemo } from './demo.js';
import { ACTIVE_SQL, PLACE, apptLog, lockAppts } from './clinic-book.js';
import { bookedTo, bookingOn, patientFree, rulesOf, when } from './booking.js';
import { branchHours, cut } from './clinic-hours.js';
import { costOf, services } from './catalog.js';
import { notify } from './notify.js';
import { addDays, dowOf, hmOf, localDay, momentOf, exactMomentOf } from './zone.js';

export const STEP = 15, MAX_TESTS = 30;
/** Запись в лабораторию: a строка appointments. */
export const toLab = (a) => !!a.clinic_id && a.doctor_id === a.clinic_id;

/** Сколько человек самое большее одновременно в этом промежутке. list: [начало, конец]. */
export function peak(list, a, b) {
  const hit = list.filter(([x, y]) => x < b && y > a);
  return Math.max(0, ...hit.map(([x]) => Math.max(x, a)).map((t) => hit.filter(([x, y]) => x <= t && t < y).length));
}
const busyIn = async (q, branch, from, to, except = null, firm = false) => (await q.query(`SELECT starts_at, minutes FROM appointments WHERE branch_id = $1 AND doctor_id = clinic_id AND status IN ${ACTIVE_SQL} AND starts_at < $3 AND starts_at > $2::timestamptz - interval '1 day' AND starts_at + make_interval(mins => minutes) > $2 AND ($4::uuid IS NULL OR id <> $4) AND NOT ($5 AND status IN ('new', 'pending'))`,
  [branch, new Date(from), new Date(to), except, firm])).rows.map((r) => [+r.starts_at, +r.starts_at + r.minutes * 60000]);
/** Мест на это время больше нет. firm: ждущих подтверждения не считаем. Так подтверждают: если мест стало меньше, чем ждёт людей, сотрудник сам решает, кого принять. */
export async function labFull(q, { branch, at, minutes, except = null, firm = false }) {
  const a = +at, b = a + minutes * 60000, cap = (await q.query('SELECT capacity FROM clinic_branches WHERE id = $1', [branch])).rows[0].capacity;
  return peak(await busyIn(q, branch, a, b, except, firm), a, b) >= cap;
}

/** Действующая лаборатория или 404/409. */
async function labOf(q, id) {
  const r = (await q.query(`SELECT u.display_name AS name, c.kind, c.status, p.services, p.published FROM users u JOIN clinics c ON c.user_id = u.id JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.role = 'clinic' AND u.status = 'active' AND u.is_open`, [id])).rows[0];
  if (!r) throw new HttpError(404, 'not_found');
  await notDemo(q, id);
  if (r.kind !== 'lab' || r.status !== 'active' || !r.published) throw new HttpError(409, 'no_booking');
  return r;
}
const branchesOf = async (q, lab) => (await q.query(`SELECT b.id, b.clinic_id, b.main, b.name, b.capacity, coalesce(b.timezone, c.timezone) AS tz, ${PLACE} AS place FROM clinic_branches b JOIN clinics c ON c.user_id = b.clinic_id WHERE b.clinic_id = $1 AND b.archived_at IS NULL ORDER BY b.main DESC, b.number`, [lab])).rows;
/** Цена анализа в филиале: своя цена филиала, иначе общая со скидкой. */
export function costAt(s, branch) {
  const c = costOf(s), own = c.prices.find((p) => p.branchId === branch && !p.doctorId);
  return own ? { price: own.price, discount: 0 } : { price: c.price, discount: c.sale == null ? 0 : c.price - c.sale };
}
/** Проверенные анализы страницы: пациент видит только то, что прошло проверку, и записывается только на это. */
const shown = (page) => new Map((page || []).flatMap((g) => g.items.filter((i) => i.id).map((i) => [i.id, { ...i, group: g.title }])));
/** Анализы для записи. online: записывается сам пациент. Порядок такой, как их выбрали. */
export async function pickTests(q, lab, ids, branch, page, online) {
  const list = new Map((await services(q, 's.clinic_id = $1 AND s.id = ANY($2) AND s.archived_at IS NULL', [lab, ids])).map((s) => [s.id, s])), ok = shown(page);
  const out = [...new Set(ids)].map((id) => {
    const s = list.get(id), p = ok.get(id);
    if (!s || (online && (!p || !s.online || !s.public))) throw new HttpError(409, 'test_gone');
    if (s.branches.length && !s.branches.includes(branch)) throw new HttpError(409, 'test_elsewhere');
    return { s, test: { id, name: online ? p.name : s.name, price: costAt(s, branch).price - costAt(s, branch).discount, prep: p?.prep || '', ready: p?.ready ?? null } };
  });
  const sum = (f) => out.reduce((n, x) => n + f(costAt(x.s, branch)), 0);
  // Забор крови на несколько анализов один, поэтому времени нужно столько, сколько на самый долгий. Лаборатория меняет длительность сама.
  return { tests: out.map((x) => x.test), service: labels(out.map((x) => x.test.name)), minutes: Math.max(...out.map((x) => x.s.minutes)), price: sum((c) => c.price), discount: sum((c) => c.discount) };
}
/** Названия одной строкой: длинный список сокращается целыми названиями. */
function labels(names) {
  let s = names[0]; for (let i = 1; i < names.length; i++) { const next = s + ', ' + names[i]; if (next.length > 300) return `${s} и ещё ${names.length - i}`; s = next; }
  return s;
}

/** Что нужно пациенту для выбора: анализы и филиалы. */
export async function labMenu(q, id) {
  const lab = await labOf(q, id);
  if (!(await bookingOn(q, id))) return { booking: false, tests: [], branches: [] };
  const page = shown(lab.services), list = await services(q, 's.clinic_id = $1 AND s.public AND s.online AND s.archived_at IS NULL', [id]), all = await branchesOf(q, id), open = new Set(all.map((b) => b.id));
  const byId = new Map(list.map((s) => [s.id, s]));
  const tests = [...page].filter(([k]) => byId.has(k)).map(([k, p]) => ({ id: k, group: p.group, name: p.name, note: p.note || '', price: p.price, cur: p.cur, from: !!p.from, old: p.old ?? null, prep: p.prep || '', ready: p.ready ?? null, walkIn: !!p.walkIn, branches: byId.get(k).branches.filter((b) => open.has(b)), some: byId.get(k).branches.length > 0 }))
    .filter((t) => !t.some || t.branches.length).map(({ some, ...t }) => t);
  return { booking: tests.length > 0, name: lab.name, tests, branches: all.map((b) => ({ id: b.id, name: b.name, place: String(b.place || '').startsWith(b.name) ? b.place.slice(b.name.length).replace(/^, /, '') : b.place || '' })) };
}

/** Свободные начала в филиале на days дней с from. */
async function freeTimes(q, lab, br, from, days, minutes) {
  const rules = await rulesOf(q, lab), now = Date.now(), to = addDays(from, days - 1), last = localDay(new Date(now + rules.horizon * 864e5), br.tz), soon = now + rules.notice * 3600e3;
  const h = await branchHours(q, br, from, to), busy = await busyIn(q, br.id, +momentOf(from, 0, br.tz), +momentOf(to, 1440, br.tz)), out = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i), slots = []; if (day > last) break;
    for (const s of cut([{ from: 0, to: 1440 }], h.open(day), h.breaks)) for (let m = Math.ceil(s.from / STEP) * STEP; m + minutes <= s.to; m += STEP) {
      const start = exactMomentOf(day, m, br.tz);
      if (!start) continue;
      const at = +start;
      if (at >= soon && peak(busy, at, at + minutes * 60000) < br.capacity) slots.push({ t: hmOf(m), at: new Date(at).toISOString(), free: true });
    }
    if (slots.length) out.push({ day, dow: dowOf(day), slots });
  }
  return out;
}
const branchIn = async (q, lab, id) => { const b = (await branchesOf(q, lab)).find((x) => x.id === id); if (!b) throw new HttpError(404, 'branch_not_found'); return b; };
/** Дни и время, когда лаборатория примет на выбранные анализы. */
export async function labSlots(q, id, { branch, tests, patient }) {
  const lab = await labOf(q, id), br = await branchIn(q, id, branch);
  if (!(await bookingOn(q, id))) throw new HttpError(403, 'booking_off');
  const { minutes } = await pickTests(q, id, tests, br.id, lab.services, true), rules = await rulesOf(q, id), booked = patient && (await bookedTo(q, patient, id));
  return { minutes, ...(booked ? { booked: booked.starts_at } : {}), days: await freeTimes(q, id, br, localDay(new Date(), br.tz), Math.min(rules.horizon, 180) + 1, minutes) };
}

/** Пациент записался на анализы. Запись ждёт подтверждения лаборатории, время за ней уже занято. */
export async function createLabAppt(q, app, { patient, lab: id, branch, tests, at }) {
  await notDemo(q, patient.id);
  await lockAppts(q, [id], [id, patient.id]);
  const lab = await labOf(q, id), br = await branchIn(q, id, branch);
  if (!(await bookingOn(q, id))) throw new HttpError(403, 'booking_off');
  if (!(await q.query(`SELECT 1 FROM users WHERE id = $1 AND status = 'active' FOR KEY SHARE`, [patient.id])).rowCount) throw new HttpError(400, 'bad_participants');
  const v = await pickTests(q, id, tests, br.id, lab.services, true);
  if (isNaN(at)) throw new HttpError(409, 'slot_unavailable');
  const day = localDay(at, br.tz), free = await freeTimes(q, id, br, day, 1, v.minutes);
  if (!free.some((d) => d.slots.some((s) => +new Date(s.at) === +at))) throw new HttpError(409, 'slot_unavailable');
  if (await bookedTo(q, patient.id, id)) throw new HttpError(409, 'already_booked');
  await patientFree(q, patient.id, at, v.minutes);
  const who = patient.name || 'Пациент', pid = (await q.query('UPDATE clinic_patients SET closed_at = NULL, closed_by = NULL WHERE clinic_id = $1 AND user_id = $2 RETURNING id', [id, patient.id])).rows[0]?.id
    || (await q.query('INSERT INTO clinic_patients(clinic_id, user_id, name, branch_id) VALUES($1,$2,$3,$4) RETURNING id', [id, patient.id, who, br.id])).rows[0].id;
  const a = (await q.query(`INSERT INTO appointments(doctor_id, clinic_id, patient_id, starts_at, minutes, service, kind, status, clinic_patient_id, branch_id, source, clinic_price, clinic_discount, tests)
    VALUES($1,$1,$2,$3,$4,$5,'offline','new',$6,$7,'app',$8,$9,$10) RETURNING id, number`, [id, patient.id, at, v.minutes, v.service, pid, br.id, v.price, v.discount, JSON.stringify(v.tests)])).rows[0];
  await apptLog(q, app.cfg, a.id, { who: `Пациент ${who}`, action: 'create', after: { status: 'new', at } });
  await notify(q, app, id, { kind: 'appt_new', title: 'Новая запись ждёт подтверждения', body: `№ ${a.number} · ${who} · ${when(at, br.tz)}`, open: 'board' });
  return { id: a.id, minutes: v.minutes, wait: true };
}
