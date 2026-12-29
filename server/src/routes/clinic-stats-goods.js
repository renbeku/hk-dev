// Статистика товаров учреждения за период: заказы HealMarket, суммы по валютам и что покупают чаще. Имён и телефонов покупателей здесь нет.
// Товары общие, а у заказа с самовывозом есть филиал: управляющий видит заказы своих филиалов. Доставка и заказы без филиала видны в сводке по всем филиалам.
import { HttpError } from '../lib.js';
import { viewScope } from '../clinic.js';
import { addDays, localDay, momentOf, zoneOf } from '../zone.js';
import { periodOf } from './clinic-stats.js';

const DAY = { type: 'string', pattern: '^20\\d{2}-\\d{2}-\\d{2}$' }, KEYS = ['orders', 'done', 'cancelled'];
const round = (n) => Math.round(n * 100) / 100;

export default async function (app) {
  const { db } = app;
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }];

  app.get('/stats/goods', { preHandler: guard, schema: { querystring: { type: 'object', properties: { from: DAY, to: DAY, branch: { type: 'string', format: 'uuid' } } } } }, async (req) => {
    const id = req.auth.member.clinic_id, tz = await zoneOf(db, id), today = localDay(new Date(), tz), p = periodOf(req.query, today), scope = viewScope(req);
    const open = (await db.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL', [id])).rows.map((b) => b.id);
    const whole = !scope || open.every((b) => scope.includes(b));   // открыты все филиалы: доставка и заказы без филиала тоже здесь
    const args = [id, momentOf(p.before.from, 0, tz), momentOf(addDays(p.to, 1), 0, tz), whole ? null : scope], first = momentOf(p.from, 0, tz);
    const WHERE = 'o.seller_id = $1 AND o.created_at >= $2 AND o.created_at < $3 AND ($4::uuid[] IS NULL OR o.branch_id = ANY($4))';
    const [days, sums, top, goods] = await Promise.all([
      db.query(`SELECT to_char(o.created_at AT TIME ZONE $5, 'YYYY-MM-DD') AS day, count(*)::int AS orders, count(*) FILTER (WHERE o.status = 'done')::int AS done, count(*) FILTER (WHERE o.status = 'cancelled')::int AS cancelled FROM orders o WHERE ${WHERE} GROUP BY 1`, [...args, tz]),
      db.query(`SELECT o.currency, coalesce(sum(o.total) FILTER (WHERE o.created_at >= $5), 0)::float8 AS amount, coalesce(sum(o.total) FILTER (WHERE o.created_at < $5), 0)::float8 AS before FROM orders o WHERE ${WHERE} AND o.status = 'done' GROUP BY 1 ORDER BY 1`, [...args, first]),
      // Название берём из последнего заказа: товар могли переименовать или удалить.
      db.query(`SELECT x.id, o.currency, (array_agg(x.title ORDER BY o.created_at DESC))[1] AS title, sum(x.qty)::int AS qty, count(DISTINCT o.id)::int AS orders, sum(x.price * x.qty)::float8 AS amount
        FROM orders o CROSS JOIN LATERAL jsonb_to_recordset(o.items) AS x(id text, title text, price numeric, qty int) WHERE ${WHERE} AND o.status = 'done' GROUP BY 1, 2 ORDER BY qty DESC, orders DESC, title LIMIT 200`, [id, first, args[2], args[3]]),
      db.query(`SELECT count(*) FILTER (WHERE status = 'published' AND NOT hidden)::int AS "onSale", count(*) FILTER (WHERE status = 'published' AND NOT hidden AND NOT in_stock)::int AS "outOfStock" FROM products WHERE seller_id = $1`, [id]),
    ]);
    const zero = () => Object.fromEntries(KEYS.map((k) => [k, 0])), total = zero(), before = zero(), list = new Map();
    for (let d = p.from; d <= p.to; d = addDays(d, 1)) list.set(d, zero());
    for (const r of days.rows) for (const k of KEYS) { if (r.day < p.from) before[k] += r[k]; else { total[k] += r[k]; list.get(r.day)[k] += r[k]; } }
    return { from: p.from, to: p.to, today, whole, ...goods.rows[0], total, before, sums: sums.rows.map((s) => ({ ...s, amount: round(s.amount), before: round(s.before) })), top: top.rows.map((x) => ({ ...x, amount: round(x.amount) })), days: [...list].map(([day, v]) => ({ day, ...v })) };
  });
}
