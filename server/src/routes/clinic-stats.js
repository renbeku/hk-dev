// Кабинет медцентра, аптеки и лаборатории: статистика за период. Только числа: ни имён, ни телефонов здесь нет.
// Владелец видит всё, управляющий свои филиалы. Отзывы и переписка общие для всех филиалов, поэтому по одному филиалу их не показываем.
// Заказ относится к филиалу самовывоза. Доставка и старые заказы без филиала видны, только когда открыты все филиалы.
import { HttpError } from '../lib.js';
import { viewScope } from '../clinic.js';
import { has } from '../../../clinic/kinds.mjs';
import { addDays, localDay, momentOf, validDay, zoneOf } from '../zone.js';

const DAY = { type: 'string', pattern: '^20\\d{2}-\\d{2}-\\d{2}$' }, MAX = 366;
const APPTS = ['appts', 'done', 'cancelled', 'missed', 'app'], CARDS = ['patients'], ORDERS = ['orders', 'ordersDone', 'ordersCancelled'], SHARED = ['reviews', 'stars', 'chats'];

/** Период запроса: дни включительно, не дальше сегодня. Прошлый период той же длины идёт сразу перед ним. */
export function periodOf({ from, to }, today) {
  to ??= today;
  if (!validDay(to)) throw new HttpError(400, 'bad_period');
  from ??= addDays(to, -29);
  if (!validDay(from) || from > to || to > today) throw new HttpError(400, 'bad_period');
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  if (days > MAX) throw new HttpError(400, 'bad_period');
  return { from, to, days, before: { from: addDays(from, -days), to: addDays(from, -1) } };
}

export default async function (app) {
  const { db } = app;
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }];

  app.get('/stats', { preHandler: guard, schema: { querystring: { type: 'object', properties: { from: DAY, to: DAY, branch: { type: 'string', format: 'uuid' } } } } }, async (req) => {
    const id = req.auth.member.clinic_id, { kind } = req.auth.member, tz = await zoneOf(db, id), today = localDay(new Date(), tz), p = periodOf(req.query, today);
    const scope = viewScope(req), branches = (await db.query('SELECT id, name, archived_at IS NOT NULL AS closed FROM clinic_branches WHERE clinic_id = $1 ORDER BY main DESC, number', [id])).rows;
    if (req.query.branch && !branches.some((b) => b.id === req.query.branch)) throw new HttpError(404, 'branch_not_found');
    const shared = !scope || branches.every((b) => b.closed || scope.includes(b.id));   // открыт единственный филиал: общее целиком его
    const keys = [...(has(kind, 'booking') ? APPTS : []), ...(has(kind, 'patients') ? CARDS : []), ...ORDERS, ...(shared ? SHARED : [])];
    const args = [id, momentOf(p.before.from, 0, tz), momentOf(addDays(p.to, 1), 0, tz), tz], byBranch = [...args, shared ? null : scope];
    const day = (col) => `to_char(${col} AT TIME ZONE $4, 'YYYY-MM-DD') AS day`, within = (col) => `${col} >= $2 AND ${col} < $3`;
    const ask = async (need, sql, a) => (need ? (await db.query(sql, a)).rows : []);
    const rows = (await Promise.all([
      ask(has(kind, 'booking'), `SELECT ${day('starts_at')}, branch_id AS branch, count(*)::int AS appts, count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
          count(*) FILTER (WHERE status = 'no_show')::int AS missed, count(*) FILTER (WHERE source = 'app')::int AS app
        FROM appointments WHERE (clinic_id = $1 OR doctor_id = $1) AND ${within('starts_at')} AND ($5::uuid[] IS NULL OR branch_id = ANY($5)) GROUP BY 1, 2`, byBranch),
      ask(has(kind, 'patients'), `SELECT ${day('created_at')}, branch_id AS branch, count(*)::int AS patients FROM clinic_patients WHERE clinic_id = $1 AND ${within('created_at')} AND ($5::uuid[] IS NULL OR branch_id = ANY($5)) GROUP BY 1, 2`, byBranch),
      ask(true, `SELECT ${day('created_at')}, branch_id AS branch, count(*)::int AS orders, count(*) FILTER (WHERE status = 'done')::int AS "ordersDone", count(*) FILTER (WHERE status = 'cancelled')::int AS "ordersCancelled" FROM orders WHERE seller_id = $1 AND ${within('created_at')} AND ($5::uuid[] IS NULL OR branch_id = ANY($5)) GROUP BY 1, 2`, byBranch),
      ask(shared, `SELECT ${day('created_at')}, count(*)::int AS reviews, sum(rating)::int AS stars FROM reviews WHERE profile_id = $1 AND status = 'published' AND ${within('created_at')} GROUP BY 1`, args),
      ask(shared, `SELECT ${day('created_at')}, count(*)::int AS chats FROM chats WHERE pro_id = $1 AND kind = 'care' AND ${within('created_at')} GROUP BY 1`, args),
    ])).flat();
    const add = (o, r) => { for (const k of keys) if (r[k]) o[k] += r[k]; return o; }, zero = (list = keys) => Object.fromEntries(list.map((k) => [k, 0]));
    const total = zero(), before = zero(), days = new Map(), parts = new Map(), local = keys.filter((k) => !SHARED.includes(k));
    for (let d = p.from; d <= p.to; d = addDays(d, 1)) days.set(d, zero());
    for (const r of rows) {
      if (r.day < p.from) { add(before, r); continue; }
      add(total, r); add(days.get(r.day), r);
      if (local.some((k) => r[k])) { const k = r.branch || ''; if (!parts.has(k)) parts.set(k, zero(local)); for (const x of local) parts.get(k)[x] += r[x] || 0; }
    }
    return { from: p.from, to: p.to, today, before: { ...p.before, ...before }, shared, total, days: [...days].map(([d, v]) => ({ day: d, ...v })),
      branches: local.length ? [...branches.filter((b) => (!scope || scope.includes(b.id)) && (!b.closed || parts.has(b.id))).map((b) => ({ ...b, ...(parts.get(b.id) || zero(local)) })), ...(parts.has('') ? [{ id: null, name: '', closed: false, ...parts.get('') }] : [])] : [] };
  });
}
