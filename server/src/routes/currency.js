// Панель, только супер админ: валюта маркетплейса и зарплат, перевод действующих цен и окладов по введённому курсу, отмена перевода.
// Заменить знак без пересчёта нельзя: сумма меняет валюту только вместе с курсом, остальные остаются в прежней.
// Оформленные заказы и начисленные зарплаты не меняются никогда. Курс сервер сам нигде не берёт.
import { createHash } from 'node:crypto';
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { notify } from '../notify.js';
import { CURRENCIES, fmtMoney, platformCurrency, roundTo } from '../currency.js';

const code = { enum: CURRENCIES };
const rate = { type: 'number', exclusiveMinimum: 0, maximum: 1000000 };
const plan = { to: code, rates: { type: 'object', additionalProperties: false, properties: Object.fromEntries(CURRENCIES.map((c) => [c, rate])) }, salaries: { type: 'boolean' } };
const SHOWN = 300;

export default async function (app) {
  const { db } = app;
  const owner = (o = {}) => app.panel({ owner: true, ...o });
  const LOCK = `SELECT pg_advisory_xact_lock(hashtext('currency'))`;
  const putCurrency = (q, c, by) => q.query(`INSERT INTO platform_settings(key, value, updated_by) VALUES('currency', $1, $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify({ code: c }), by]);

  /** Что изменится: [{ product | staff, name, seller, before, after }]. Уже переведённое в эту валюту не попадает сюда второй раз. */
  async function changes(q, { to, rates = {}, salaries }) {
    const from = CURRENCIES.filter((c) => c !== to && rates[c]), list = [];
    const conv = (n, cur, name, unit = 1) => {
      const v = roundTo(n / unit / rates[cur], to);
      if (v <= 0 || v > 100000000) throw new HttpError(400, 'bad_rate', { title: name });
      return Math.round(v * unit * 100) / 100;
    };
    const price = (x, name) => {
      const p = conv(+x.price, x.currency, name), o = x.old_price ? conv(+x.old_price, x.currency, name) : null;
      return { price: p, old_price: o > p ? o : null, currency: to };
    };
    const pick = (x) => ({ price: +x.price, old_price: x.old_price ? +x.old_price : null, currency: x.currency });
    const rows = (await q.query(`SELECT id, seller_id, title, price, old_price, currency, draft FROM products
      WHERE currency = ANY($1) OR draft->>'currency' = ANY($1) ORDER BY created_at, id FOR UPDATE`, [from])).rows;
    for (const p of rows) {
      const live = from.includes(p.currency), dr = p.draft && from.includes(p.draft.currency);
      list.push({ product: p.id, seller: p.seller_id, name: p.title,
        before: { ...pick(p), ...(dr ? { draft: pick(p.draft) } : {}) }, after: { ...(live ? price(p, p.title) : pick(p)), ...(dr ? { draft: price(p.draft, p.title) } : {}) } });
    }
    if (salaries) {
      const st = (await q.query(`SELECT a.user_id, a.salary_minor, a.salary_currency, u.display_name FROM admin_profiles a JOIN users u ON u.id = a.user_id
        WHERE a.salary_minor > 0 AND a.deleted_at IS NULL AND a.salary_currency = ANY($1) ORDER BY u.display_name, u.id FOR UPDATE OF a`, [from])).rows;
      for (const s of st) list.push({ staff: s.user_id, name: s.display_name, before: { minor: +s.salary_minor, currency: s.salary_currency }, after: { minor: Math.round(conv(+s.salary_minor, s.salary_currency, s.display_name, 100)), currency: to } });
    }
    return list;
  }
  const checkOf = (to, list) => createHash('sha256').update(JSON.stringify([to, list.map((x) => [x.product || x.staff, x.before, x.after])])).digest('hex').slice(0, 32);
  const text = (x) => (x.minor === undefined ? fmtMoney(x.price, x.currency) : fmtMoney(x.minor / 100, x.currency));
  async function write(q, x, v) {
    if (x.staff) return q.query('UPDATE admin_profiles SET salary_minor = $2, salary_currency = $3, updated_at = now() WHERE user_id = $1', [x.staff, v.minor, v.currency]);
    return q.query(`UPDATE products SET price = $2, old_price = $3, currency = $4, draft = CASE WHEN $5::jsonb IS NULL THEN draft ELSE draft || $5::jsonb END, updated_at = now() WHERE id = $1`,
      [x.product, v.price, v.old_price, v.currency, v.draft ? JSON.stringify(v.draft) : null]);
  }
  /** Одно уведомление каждому продавцу: новые цены его товаров. */
  async function tellSellers(q, list) {
    const by = new Map();
    for (const x of list) if (x.product) by.set(x.seller, [...(by.get(x.seller) || []), `«${x.name}»: ${text(x.from.draft || x.from)} → ${text(x.to.draft || x.to)}`]);
    for (const [uid, t] of by) await notify(q, app, uid, { kind: 'product_currency', title: 'Цены ваших товаров переведены в другую валюту', body: t.slice(0, 5).join('; ').slice(0, 290) + (t.length > 5 ? ' …' : ''), open: 'myproducts' });
  }

  app.get('/currency', { preHandler: owner() }, async () => ({
    currency: await platformCurrency(db), all: CURRENCIES,
    products: (await db.query('SELECT currency, count(*)::int AS n FROM products GROUP BY 1 ORDER BY 1')).rows,
    salaries: (await db.query('SELECT salary_currency AS currency, count(*)::int AS n FROM admin_profiles WHERE salary_minor > 0 AND deleted_at IS NULL GROUP BY 1 ORDER BY 1')).rows,
    runs: (await db.query('SELECT id, from_code AS "from", to_code AS "to", rates, items, created_at, reverted_at FROM currency_runs ORDER BY created_at DESC LIMIT 10')).rows,
  }));

  // «Было и станет» до подтверждения. check сверяется при сохранении: применяется ровно то, что показано.
  app.post('/currency/preview', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', additionalProperties: false, required: ['to'], properties: plan } } }, async (req) => tx(db, async (q) => {
    const list = await changes(q, req.body);
    return { count: list.length, check: checkOf(req.body.to, list), items: list.slice(0, SHOWN).map((x) => ({ kind: x.staff ? 'salary' : 'product', name: x.name, before: text(x.before), after: text(x.after) })) };
  }));

  app.put('/currency', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', additionalProperties: false, required: ['to', 'check', 'reason'], properties: { ...plan, check: { type: 'string', maxLength: 64 }, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason), { to, rates = {} } = req.body;
    return tx(db, async (q) => {
      await q.query(LOCK);
      const from = await platformCurrency(q), list = await changes(q, req.body);
      if (checkOf(to, list) !== req.body.check) throw new HttpError(409, 'preview_stale');
      if (from === to && !list.length) throw new HttpError(409, 'nothing_to_change');
      await putCurrency(q, to, req.auth.user.id);
      const run = (await q.query('INSERT INTO currency_runs(from_code, to_code, rates, items, created_by) VALUES($1,$2,$3,$4,$5) RETURNING id', [from, to, JSON.stringify(rates), list.length, req.auth.user.id])).rows[0].id;
      for (const x of list) {
        await write(q, x, x.after);
        await q.query('INSERT INTO currency_run_items(run_id, product_id, staff_id, before, after) VALUES($1,$2,$3,$4,$5)', [run, x.product || null, x.staff || null, JSON.stringify(x.before), JSON.stringify(x.after)]);
      }
      await tellSellers(q, list.map((x) => ({ ...x, from: x.before, to: x.after })));
      await audit(q, { req, action: 'settings.currency', targetType: 'setting', targetId: 'currency', before: { currency: from }, after: { currency: to, rates, items: list.length, run }, reason });
      return { ok: true, currency: to, items: list.length };
    });
  });

  // Отменить последнюю смену: возвращаются прежняя валюта и прежние суммы. То, что после перевода поправили вручную, не трогаем.
  app.post('/currency/revert', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', additionalProperties: false, required: ['id', 'reason'], properties: { id: { type: 'string', format: 'uuid' }, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      await q.query(LOCK);
      const run = (await q.query('SELECT * FROM currency_runs WHERE reverted_at IS NULL ORDER BY created_at DESC LIMIT 1')).rows[0];
      if (!run || run.id !== req.body.id) throw new HttpError(409, 'not_last_run');
      const items = (await q.query(`SELECT i.product_id AS product, i.staff_id AS staff, i.before, i.after, p.seller_id AS seller, p.title AS name, p.price, p.old_price, p.currency, p.draft, a.salary_minor, a.salary_currency
        FROM currency_run_items i LEFT JOIN products p ON p.id = i.product_id LEFT JOIN admin_profiles a ON a.user_id = i.staff_id WHERE i.run_id = $1`, [run.id])).rows;
      const same = (a, b) => a.price === b.price && a.old_price === b.old_price && a.currency === b.currency;
      const now = (r) => ({ price: +r.price, old_price: r.old_price ? +r.old_price : null, currency: r.currency });
      const back = items.filter((r) => (r.staff ? +r.salary_minor === r.after.minor && r.salary_currency === r.after.currency
        : same(now(r), r.after) && (r.after.draft ? !!r.draft && same(now(r.draft), r.after.draft) : !r.draft)));
      for (const x of back) await write(q, x, x.before);
      await putCurrency(q, run.from_code, req.auth.user.id);
      await q.query('UPDATE currency_runs SET reverted_at = now() WHERE id = $1', [run.id]);
      await tellSellers(q, back.map((x) => ({ ...x, from: x.after, to: x.before })));
      await audit(q, { req, action: 'settings.currency_revert', targetType: 'setting', targetId: 'currency', before: { currency: run.to_code }, after: { currency: run.from_code, items: back.length, skipped: items.length - back.length, run: run.id }, reason });
      return { ok: true, currency: run.from_code, items: back.length, skipped: items.length - back.length };
    });
  });
}
