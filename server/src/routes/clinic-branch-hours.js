// Кабинет медцентра: часы работы, выходные и особые дни каждого филиала. Меняет тот, у кого есть право на график этого филиала.
// Заведующий видит только своих врачей, поэтому часы всего филиала ему закрыты.
import { tx, HttpError } from '../lib.js';
import { branchScope, clinicAudit, doctorScope, viewScope } from '../clinic.js';
import { lockAppts } from '../clinic-book.js';
import { clinicChanged } from '../clinic-hours.js';
import { daysOf, saveDay, saveWeek, weekOf } from '../branch-hours.js';
import { ranges } from './schedule.js';
import { addDays, localDay, validDay } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const DAY = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const LIST = { type: 'array', maxItems: 6, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string' } } };
const WD = ['0', '1', '2', '3', '4', '5', '6'];
const text = (list) => list.map((r) => r.join(' ')).join(', ');
/** Для истории: часы словами. Обычный день ничего не добавляет, выходной это пустая строка. */
const words = (h) => ({ hours: WD.map((k) => [k, text(h.week[k] || [])]).filter((x) => x[1]), breaks: text(h.breaks) });
const dayWords = (s) => (s ? { time: s.off ? '' : text(s.ranges) } : {});

export default async function (app) {
  const { db } = app;
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const cid = (req) => req.auth.member.clinic_id;
  const list = async (q, req, ids) => (await q.query(`SELECT b.id, b.clinic_id, b.main, b.name, coalesce(b.timezone, c.timezone) AS tz FROM clinic_branches b JOIN clinics c ON c.user_id = b.clinic_id
    WHERE b.clinic_id = $1 AND b.archived_at IS NULL AND ($2::uuid[] IS NULL OR b.id = ANY($2)) ORDER BY b.main DESC, b.number`, [cid(req), ids])).rows;
  /** Филиалы, часы которых сотрудник меняет. */
  const own = async (q, req, ids) => {
    if (doctorScope(req)) throw new HttpError(403, 'missing_permission');
    const all = branchScope(req), found = all && ids.some((id) => !all.includes(id)) ? [] : await list(q, req, ids);
    if (found.length !== ids.length) throw new HttpError(404, 'branch_not_found');
    return found;
  };

  // Часы филиалов сотрудника. Особые дни с from на days дней, без from все предстоящие.
  app.get('/branch-hours', staff({ schema: { querystring: obj({ branch: uuid, from: DAY, days: { type: 'integer', minimum: 1, maximum: 62 } }) } }), async (req) => {
    const { from } = req.query; if (from && !validDay(from)) throw new HttpError(400, 'bad_day');
    const out = [];
    for (const b of await list(db, req, viewScope(req))) {
      const today = localDay(new Date(), b.tz);
      out.push({ id: b.id, name: b.name, main: b.main, today, tz: b.tz, ...await weekOf(db, b), special: (await daysOf(db, b, from || today, from ? addDays(from, (req.query.days || 7) - 1) : null)).map((d) => ({ ...d, ranges: d.ranges || [] })) });
    }
    return out;
  });
  app.put('/branch-hours/:id', staff({ schema: { params: obj({ id: uuid }), body: obj({ week: obj(Object.fromEntries(WD.map((k) => [k, LIST]))), breaks: LIST }, ['week', 'breaks']) } }), (req) => tx(db, async (q) => {
    await lockAppts(q, [cid(req)]);
    const [b] = await own(q, req, [req.params.id]), was = await weekOf(q, b), next = { week: Object.fromEntries(WD.map((k) => [k, ranges(req.body.week[k] || [])])), breaks: ranges(req.body.breaks) };
    const outside = await clinicChanged(q, cid(req), [b.id], () => saveWeek(q, b, next));
    await clinicAudit(q, { req, action: 'schedule.rules', target: b.name, branch: b.id, before: words(was), after: words(next) });
    return { ...next, outside };
  }));
  // Один день сразу в нескольких филиалах: выходной, другие часы или снова обычный (usual).
  app.put('/branch-days/:day', staff({ schema: { params: obj({ day: DAY }), body: obj({ branchIds: { type: 'array', minItems: 1, maxItems: 50, uniqueItems: true, items: uuid }, off: { type: 'boolean' }, usual: { type: 'boolean' }, ranges: LIST }, ['branchIds']) } }), (req) => tx(db, async (q) => {
    const { day } = req.params, { off = false, usual = false } = req.body;
    if (!validDay(day)) throw new HttpError(400, 'bad_day');
    const special = usual ? null : { off, ranges: off ? [] : ranges(req.body.ranges || []) };
    if (special && !off && !special.ranges.length) throw new HttpError(400, 'bad_schedule');
    await lockAppts(q, [cid(req)]);
    const branches = await own(q, req, req.body.branchIds);
    const outside = await clinicChanged(q, cid(req), branches.map((b) => b.id), async () => { for (const b of branches) {
      if (day < localDay(new Date(), b.tz)) throw new HttpError(400, 'bad_day');
      const [was] = await daysOf(q, b, day, day);
      await saveDay(q, b, day, special);
      await clinicAudit(q, { req, action: 'schedule.day', target: `${b.name}, ${day.split('-').reverse().join('.')}`, branch: b.id, before: dayWords(was), after: dayWords(special) });
    } });
    return { outside };
  }));
}
