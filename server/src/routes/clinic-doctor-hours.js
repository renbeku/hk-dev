// Кабинет медцентра: врачи и график каждого. Обычные часы по дням недели, правила записи и часы отдельного дня.
// Меняют их владелец, управляющий, главврач и заведующий, каждый для своих врачей и филиалов. Сами правила в ../clinic-hours.js.
import { tx, HttpError } from '../lib.js';
import { branchScope, clinicAudit, seesDoctor, viewScope } from '../clinic.js';
import { ACTIVE_SQL, AWAY, CONSULT, notAway, stranded } from '../clinic-book.js';
import { rulesOf } from '../booking.js';
import { HORIZON, applyHours, branchOf, clash, branchHours, cut, insertShifts, needRoom, pin, refuse, taken, text, within } from '../clinic-hours.js';
import { AVATAR_URL } from './app-avatar.js';
import { scheduleChanged } from '../schedule-notice.js';
import { addDays, dowOf, hmOf, localDay, momentOf, toMin, validDay } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, HM = { type: 'string', pattern: '^(([01]\\d|2[0-3]):[0-5]\\d|24:00)$' };
const RANGES = { type: 'array', maxItems: 6, items: obj({ from: HM, to: HM, roomId: { anyOf: [uuid, { type: 'null' }] } }, ['from', 'to']) };
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const WD = [0, 1, 2, 3, 4, 5, 6], one = obj({ id: uuid }), oneDay = obj({ id: uuid, day: DAY });

export default async function (app) {
  const { db } = app;
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const cid = (req) => req.auth.member.clinic_id;
  const lock = (q, id) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + id]);
  const doctorOf = async (q, req) => {
    const d = seesDoctor(req, req.params.id) && (await q.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name, coalesce(p.specialty, '') AS specialty, coalesce(nullif(p.nick, ''), u.login, '') AS nick, ${AVATAR_URL('u')} AS avatar
      FROM clinic_staff s JOIN users u ON u.id = s.doctor_id LEFT JOIN profiles p ON p.user_id = u.id WHERE s.clinic_id = $1 AND s.doctor_id = $2`, [cid(req), req.params.id])).rows[0];
    if (!d) throw new HttpError(404, 'doctor_not_found');
    return d;
  };
  const place = async (q, req, id) => {
    const all = branchScope(req), br = (!all || all.includes(id)) && (await branchOf(q, id));
    if (!br || br.clinic_id !== cid(req) || (await q.query('SELECT 1 FROM clinic_branches WHERE id = $1 AND archived_at IS NOT NULL', [id])).rowCount) throw new HttpError(404, 'branch_not_found');
    return br;
  };
  /** Промежутки дня в минутах: начало раньше конца, не пересекаются, кабинет этого филиала. */
  function ranges(br, list) {
    const out = list.map((r) => ({ from: toMin(r.from), to: toMin(r.to), room: needRoom(br, r.roomId) })).sort((a, b) => a.from - b.from);
    if (out.some((r, i) => r.to - r.from < 5 || (i && r.from < out[i - 1].to))) throw new HttpError(400, 'bad_schedule');
    return out;
  }
  const show = (list) => list.map((r) => ({ from: hmOf(r.from), to: hmOf(r.to), roomId: r.room || null }));

  // Врачи сотрудника. here: врач работает в этих филиалах: там его отделение, часы или смены. days: на сколько из ближайших 14 дней стоят часы приёма; ноль значит, что записаться к врачу нельзя.
  app.get('/doctors', staff({ schema: { querystring: obj({ branch: uuid }) } }), async (req) => (await db.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name, u.display_name AS full, coalesce(p.specialty, '') AS specialty, coalesce(nullif(p.nick, ''), u.login, '') AS nick, ${AVATAR_URL('u')} AS avatar,
      ${AWAY('u')} AS off, (SELECT count(DISTINCT s.day)::int FROM clinic_shifts s WHERE s.clinic_id = x.clinic_id AND s.doctor_id = u.id AND s.day >= current_date AND s.day < current_date + 14 AND ($2::uuid[] IS NULL OR s.branch_id = ANY($2))) AS days,
      ($2::uuid[] IS NULL OR EXISTS (SELECT 1 FROM clinic_staff_departments s WHERE s.clinic_id = x.clinic_id AND s.doctor_id = u.id AND s.branch_id = ANY($2)) OR EXISTS (SELECT 1 FROM clinic_doctor_hours s WHERE s.clinic_id = x.clinic_id AND s.doctor_id = u.id AND s.branch_id = ANY($2) AND s.week::text LIKE '%from%')
        OR EXISTS (SELECT 1 FROM clinic_shifts s WHERE s.clinic_id = x.clinic_id AND s.doctor_id = u.id AND s.branch_id = ANY($2) AND s.day >= current_date)) AS here
    FROM clinic_staff x JOIN users u ON u.id = x.doctor_id LEFT JOIN profiles p ON p.user_id = u.id WHERE x.clinic_id = $1 ORDER BY u.display_name, u.id`, [cid(req), viewScope(req)])).rows.filter((d) => seesDoctor(req, d.id)));

  app.get('/doctors/:id/hours', staff({ schema: { params: one, querystring: obj({ branch: uuid, from: DAY, days: int(1, 62) }, ['branch']) } }), async (req) => {
    const d = await doctorOf(db, req), br = await place(db, req, req.query.branch), today = localDay(new Date(), br.tz), from = req.query.from || today;
    if (!validDay(from)) throw new HttpError(400, 'bad_day');
    const to = addDays(from, (req.query.days || 35) - 1);
    const [h, own, clinic, all, marks, away, appts] = [
      (await db.query('SELECT * FROM clinic_doctor_hours WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3', [cid(req), d.id, br.id])).rows[0], await rulesOf(db, d.id), await branchHours(db, br, from, to), await taken(db, cid(req), from, to),
      new Set((await db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day FROM clinic_doctor_days WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND day BETWEEN $4 AND $5`, [cid(req), d.id, br.id, from, to])).rows.map((r) => r.day)),
      (await db.query(`SELECT kind, to_char(from_day, 'YYYY-MM-DD') AS a, to_char(to_day, 'YYYY-MM-DD') AS b FROM clinic_absences WHERE clinic_id = $1 AND doctor_id = $2 AND from_day <= $4 AND to_day >= $3`, [cid(req), d.id, from, to])).rows,
      new Map((await db.query(`SELECT to_char(starts_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM appointments WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND status IN ${ACTIVE_SQL} AND starts_at >= $5 AND starts_at < $6 GROUP BY 1`,
        [cid(req), d.id, br.id, br.tz, momentOf(from, 0, br.tz), momentOf(to, 1440, br.tz)])).rows.map((r) => [r.day, r.n])),
    ];
    const mine = all.filter((s) => s.doctor_id === d.id), days = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const list = mine.filter((s) => s.day === day && s.branch_id === br.id).sort((a, b) => a.from_min - b.from_min), own = marks.has(day) || list.some((s) => !s.auto), open = clinic.open(day);
      const usual = h && !own && day >= today && cut(h.week[dowOf(day)] || [], open, clinic.breaks).length;
      days.push({ day, open: open.map((r) => r.map(hmOf)), ranges: list.map((s) => ({ from: hmOf(s.from_min), to: hmOf(s.to_min), roomId: s.room_id, ...(within(open, s.from_min, s.to_min) ? {} : { outside: true }) })), own, appts: appts.get(day) || 0,
        away: away.find((a) => a.a <= day && a.b >= day)?.kind || null, other: mine.some((s) => s.day === day && s.branch_id !== br.id),
        ...(usual && !list.length && day <= addDays(today, HORIZON) ? { missing: true } : {}) });   // обычные часы есть, но в этот день был занят врач или кабинет
    }
    return { doctor: d, today, tz: br.tz, set: !!h, week: Object.fromEntries(WD.map((k) => [k, show(h?.week[k] || [])])), rules: h ? { slot: CONSULT.minutes, notice: h.notice, horizon: h.horizon, maxPerDay: h.max_per_day } : { slot: CONSULT.minutes, notice: own.notice, horizon: Math.min(own.horizon, HORIZON), maxPerDay: own.maxPerDay || 0 },
      clinic: { week: Object.fromEntries(WD.map((k) => [k, clinic.week[k].map((r) => r.map(hmOf))])), breaks: clinic.breaks.map((r) => r.map(hmOf)) }, days };
  });

  // Обычные часы и правила записи. Окно для записи всегда равно консультации, slot от прежних версий программы не действует. skip: дни, где занят врач или кабинет, оставить как есть.
  app.put('/doctors/:id/hours', staff({ schema: { params: one, body: obj({ branchId: uuid, week: obj(Object.fromEntries(WD.map((k) => [k, RANGES]))), rules: obj({ slot: int(5, 120), notice: int(0, 72), horizon: int(1, HORIZON), maxPerDay: int(0, 100) }, ['notice', 'horizon', 'maxPerDay']), skip: { type: 'boolean' } }, ['branchId', 'week', 'rules']) } }), (req) => tx(db, async (q) => {
    const b = req.body, r = b.rules;
    await lock(q, cid(req));
    const d = await doctorOf(q, req), br = await place(q, req, b.branchId), today = localDay(new Date(), br.tz), to = addDays(today, HORIZON), hours = await branchHours(q, br, today, to);
    const week = Object.fromEntries(WD.map((k) => [k, ranges(br, b.week[k] || [])]));
    if (WD.some((k) => week[k].length)) await notAway(q, d.id);   // убрать часы можно всегда
    for (const k of WD) if (week[k].some((x) => !within(hours.week[k], x.from, x.to))) throw new HttpError(409, 'outside_hours', { dow: k });
    const was = (await q.query('SELECT week FROM clinic_doctor_hours WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3', [cid(req), d.id, br.id])).rows[0]?.week;
    const h = (await q.query(`INSERT INTO clinic_doctor_hours(clinic_id, doctor_id, branch_id, week, slot, notice, horizon, max_per_day, made_till) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (clinic_id, doctor_id, branch_id) DO UPDATE SET week = EXCLUDED.week, slot = EXCLUDED.slot, notice = EXCLUDED.notice, horizon = EXCLUDED.horizon, max_per_day = EXCLUDED.max_per_day, made_till = EXCLUDED.made_till, updated_at = now() RETURNING *`,
    [cid(req), d.id, br.id, JSON.stringify(week), CONSULT.minutes, r.notice, r.horizon, r.maxPerDay, to])).rows[0];
    const { changed, ...out } = await applyHours(q, h, { from: today, to, skip: !!b.skip, hours, req });
    if (changed) await scheduleChanged(q, cid(req), [d.id]);
    const words = (w) => (w ? WD.map((k) => [k, (w[k] || []).map(text).join(', ')]).filter((x) => x[1]) : []);
    await clinicAudit(q, { req, action: 'hours.edit', target: d.name, doctor: d.id, branch: br.id, before: { hours: words(was) }, after: { hours: words(week) } });
    return out;
  }));

  const dayOf = async (q, req) => {
    await lock(q, cid(req));
    const d = await doctorOf(q, req), br = await place(q, req, req.body.branchId), { day } = req.params;
    if (!validDay(day) || day < localDay(new Date(), br.tz) || day > addDays(localDay(), 366)) throw new HttpError(400, 'bad_day');
    const old = (await taken(q, cid(req), day, day)).filter((s) => s.day === day && s.doctor_id === d.id && s.branch_id === br.id);
    return { d, br, day, old, key: { clinic: cid(req), doctor: d.id, branch: br.id, day } };
  };
  const log = (q, req, x, list) => clinicAudit(q, { req, action: 'hours.day', target: `${x.d.name}, ${x.day.split('-').reverse().join('.')}`, doctor: x.d.id, branch: x.br.id, before: { time: x.old.map((s) => text({ from: s.from_min, to: s.to_min })).join(', ') }, after: { time: list.map(text).join(', ') } });
  /** Врачу пишем, только если день на самом деле стал другим. */
  const tell = async (q, req, x) => {
    const view = (l) => l.map((s) => [s.from_min, s.to_min, s.room_id].join()).sort().join(';'), now = (await taken(q, cid(req), x.day, x.day)).filter((s) => s.day === x.day && s.doctor_id === x.d.id && s.branch_id === x.br.id);
    if (view(now) !== view(x.old)) await scheduleChanged(q, cid(req), [x.d.id]);
  };
  // Часы одного дня. Пустой список: в этот день приёма нет. День с записями вне новых часов сначала освобождают.
  app.put('/doctors/:id/days/:day', staff({ schema: { params: oneDay, body: obj({ branchId: uuid, ranges: RANGES }, ['branchId', 'ranges']) } }), (req) => tx(db, async (q) => {
    const x = await dayOf(q, req), hours = await branchHours(q, x.br, x.day, x.day), want = ranges(x.br, req.body.ranges);
    // Прежние часы вне графика медцентра можно оставить как были, новые ставить нельзя.
    const old = (r) => x.old.some((s) => s.from_min === r.from && s.to_min === r.to);
    if (want.some((r) => !old(r))) await notAway(q, x.d.id);
    if (want.some((r) => !old(r) && !within(hours.open(x.day), r.from, r.to))) throw new HttpError(409, 'outside_hours', { day: x.day });
    const list = want.flatMap((r) => (old(r) ? [r] : cut([r], hours.open(x.day), hours.breaks))), rows = list.map((r) => ({ doctor_id: x.d.id, branch_id: x.br.id, room_id: r.room, day: x.day, from_min: r.from, to_min: r.to, tz: x.br.tz }));
    const rest = (await taken(q, cid(req), x.day, x.day)).filter((s) => !x.old.some((o) => o.id === s.id)), hit = rows.map((s) => clash(s, rest)).find(Boolean); if (hit) await refuse(q, req, hit, { day: x.day });
    await q.query('DELETE FROM clinic_shifts WHERE id = ANY($1)', [x.old.map((s) => s.id)]);
    await insertShifts(q, cid(req), rows);
    const n = await stranded(q, { ...x.key, tz: x.br.tz }); if (n) throw new HttpError(409, 'shift_has_appts', { count: n });
    await pin(q, x.key); await tell(q, req, x);
    await log(q, req, x, list);
    return { ranges: show(list) };
  }));
  // Вернуть дню обычные часы.
  app.post('/doctors/:id/days/:day/reset', staff({ schema: { params: oneDay, body: obj({ branchId: uuid }, ['branchId']) } }), (req) => tx(db, async (q) => {
    const x = await dayOf(q, req), h = (await q.query('SELECT * FROM clinic_doctor_hours WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3', [cid(req), x.d.id, x.br.id])).rows[0];
    if (!h) throw new HttpError(409, 'no_usual_hours');
    await q.query('DELETE FROM clinic_doctor_days WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id = $3 AND day = $4', [cid(req), x.d.id, x.br.id, x.day]);
    await q.query('DELETE FROM clinic_shifts WHERE id = ANY($1)', [x.old.map((s) => s.id)]);
    await applyHours(q, h, { from: x.day, to: x.day, req });
    const n = await stranded(q, { ...x.key, tz: x.br.tz }); if (n) throw new HttpError(409, 'shift_has_appts', { count: n });
    await tell(q, req, x);
    await log(q, req, x, (await taken(q, cid(req), x.day, x.day)).filter((s) => s.day === x.day && s.doctor_id === x.d.id && s.branch_id === x.br.id).map((s) => ({ from: s.from_min, to: s.to_min })));
    return { ok: true };
  }));
}
