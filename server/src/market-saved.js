// Корзина и избранные товары аккаунта (таблица market_saved): маркетплейс и выход из аккаунта (routes/public.js).
import { CURRENCIES } from './currency.js';
import { demoFav, demoFavs } from './demo-content.js';

const SAVED_MAX = 500;

/** merge: список, который раньше хранился только на устройстве. Он добавляется к списку аккаунта и ничего из него не убирает.
 *  price: цена, которую видел человек. Нужна только для строки «Раньше» в корзине, сумму заказа сервер считает по своей цене. */
export const SAVED_BODY = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: { merge: { type: 'boolean' }, items: { type: 'array', maxItems: 200, items: { type: 'object', additionalProperties: false, required: ['id'],
    properties: { id: { type: 'string', format: 'uuid' }, qty: { type: 'integer', minimum: 0, maximum: 9 }, price: { type: 'number', minimum: 0.01, maximum: 100000000 }, currency: { enum: CURRENCIES }, fav: { type: 'boolean' } } } } },
};

export async function savedOf(q, uid) {
  const rows = (await q.query('SELECT product_id AS id, qty, price::float8, currency, fav, cart_at, fav_at FROM market_saved WHERE user_id = $1', [uid])).rows, by = (k) => (a, b) => a[k] - b[k];
  return { cart: rows.filter((r) => r.qty > 0).sort(by('cart_at')).map(({ id, qty, price, currency }) => ({ id, qty, price, currency })), fav: rows.filter((r) => r.fav).sort(by('fav_at')).map((r) => r.id).concat(await demoFavs(q, uid)) };
}
export const savedClean = (q, uid) => q.query('DELETE FROM market_saved WHERE user_id = $1 AND qty = 0 AND NOT fav', [uid]);

/** Записывает изменения списка в переданной транзакции. */
export async function savedApply(q, uid, body) {
  const merge = !!body.merge, items = [...new Map(body.items.map((x) => [x.id.toLowerCase(), x])).values()];
  const pick = (k) => JSON.stringify(items.filter((x) => x[k] !== undefined && !(merge && !x[k])).map((x) => ({ id: x.id, v: x[k], p: x.price, c: x.price && (x.currency || 'RUB') })));
  const LIST = `(SELECT (e->>'id')::uuid AS id, e->>'v' AS v, (e->>'p')::numeric AS seen, e->>'c' AS seen_cur, now() + n * interval '1 microsecond' AS at FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY t(e, n)) x JOIN products p ON p.id = x.id`;
  await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['saved:' + uid]);
  await demoFav(q, items.map((x) => ({ ...x, id: x.id.toLowerCase() })), uid);
  await q.query(`INSERT INTO market_saved AS s (user_id, product_id, qty, price, currency, cart_at) SELECT $1, p.id, x.v::int, coalesce(x.seen, p.price), coalesce(x.seen_cur, p.currency), x.at FROM ${LIST}
    ON CONFLICT (user_id, product_id) DO UPDATE SET
      qty = CASE WHEN $3 THEN greatest(s.qty, EXCLUDED.qty) ELSE EXCLUDED.qty END,
      price = CASE WHEN $3 AND s.qty >= EXCLUDED.qty THEN s.price ELSE EXCLUDED.price END,
      currency = CASE WHEN $3 AND s.qty >= EXCLUDED.qty THEN s.currency ELSE EXCLUDED.currency END,
      cart_at = CASE WHEN s.qty > 0 THEN s.cart_at ELSE EXCLUDED.cart_at END`, [uid, pick('qty'), merge]);
  await q.query(`INSERT INTO market_saved AS s (user_id, product_id, fav, fav_at) SELECT $1, p.id, x.v::boolean, x.at FROM ${LIST}
    ON CONFLICT (user_id, product_id) DO UPDATE SET fav = EXCLUDED.fav, fav_at = CASE WHEN s.fav THEN s.fav_at ELSE EXCLUDED.fav_at END`, [uid, pick('fav')]);
  await savedClean(q, uid);
  await q.query(`DELETE FROM market_saved WHERE user_id = $1 AND product_id IN (SELECT product_id FROM market_saved WHERE user_id = $1 ORDER BY greatest(cart_at, fav_at) DESC OFFSET ${SAVED_MAX})`, [uid]);
}
