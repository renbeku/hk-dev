import { readMirroredBlob, copyBlobIfEnabled, reserveExternalBlob, confirmExternalBlob } from '../blob-storage.js';
// HealMarket: товары и чекапы медцентров, их модерация и заказы.
//
// Кто публикует: только корпоративный аккаунт (SELLER_ROLES, сейчас медцентр; решение владельца от 29.12.2026), действующий, если тариф (или личная настройка владельца) даёт
// возможность «marketplace.publish», и в пределах «marketplace.items» (по умолчанию Free — 0, Light — 10, Pro — 100; меняется в панели).
// Врачи, пациенты, админы и владелец товары не публикуют. Товар продаётся от имени учреждения: сотрудника, который его выставил, видно только в истории кабинета.
// Прежние заказы врача остаются у него и у покупателя, врач их завершает (/app/sales); его товары удалила миграция 123.
// Модерация: каждый новый товар и каждое изменение проверяет модератор (право «moderate»). Пока изменения
// опубликованного товара на проверке, покупатели видят прежнюю версию. Отказ и блокировка — всегда с причиной.
// Видимость: товар в витрине, только если он одобрен, не снят продавцом, продавец активен, право публикации у него
// есть сейчас и товар входит в лимит тарифа. Потерял право (сменился тариф, блокировка) — товары скрываются, не удаляются.
// Связь продавца и покупателя — только через HealKap: телефоны, ссылки и мессенджеры в товаре не принимаются.
// Валюта у каждого товара своя (currency.js): новые в валюте платформы, прежние в той, в которой заведены.
// Заказ: один продавец и одна валюта — один заказ, позиции хранятся снимком, оплата при получении (онлайн-оплаты на платформе нет).
import { SEEN, checkSeen, versionField } from '../seen.js';
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { hmac } from '../crypto.js';
import { notify } from '../notify.js';
import { requireConfirm } from '../guards.js';
import { sniff } from './hk-messages.js';
import { AVATAR_URL } from './app-avatar.js';
import { ORG } from '../org.js';
import { DEMO } from '../names.js';
import { CURRENCIES, platformCurrency, roundTo } from '../currency.js';
import { branchScope, viewScope } from '../clinic.js';
import { demoGoods, demoOnly, demoPhoto } from '../demo-content.js';
import { SAVED_BODY, savedApply, savedClean, savedOf } from '../market-saved.js';
import { historyQuery, historyPage } from '../history-page.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { type: 'object', properties: { id: uuid } };
const PHOTO_MAX = 2 * 1024 * 1024, PHOTOS = 6;
export const CATEGORIES = ['Уход за зубами', 'Отбеливание', 'Гигиена', 'Уход за кожей', 'Витамины', 'Ортопедия', 'Приборы', 'Медтехника', 'Чекапы', 'Другое'];
export const MARKET_RULES = [
  'Публикуют медицинские центры, аптеки и лаборатории, если это входит в их тариф. Лимит товаров зависит от тарифа.',
  'Аптеки: БАДы, аппараты, ортопедические и другие товары, не требующие специального разрешения на продажу. Лаборатории: товары для лабораторий и чекапы. Клиники: чекапы и разрешённые товары и услуги.',
  'Продажа любых лекарственных препаратов выключена. Запрещены товары, требующие специального разрешения на продажу, товары без обязательных документов, подделки и услуги без необходимых разрешений.',
  'Фото: только настоящие фото товара, без чужих логотипов, водяных знаков и контактов.',
  'В названии и описании нет телефонов, ссылок и мессенджеров: покупатель пишет вам в чат HealKap.',
  'Цена: настоящая. «Старая цена» указывается, только если товар действительно продавался дороже.',
  'Каждый новый товар и каждое изменение проверяет HealKap. Пока изменения на проверке, покупатели видят прежнюю версию.',
];

// Контакты в тексте товара: ссылки, почта, телефоны, мессенджеры.
const CONTACT_RE = [
  /https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(?:ru|am|com|net|org|info|me|io|рф)\b/i,
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/i,
  /(?:\+|\b0|\b8)[\s\-()]*\d(?:[\s\-()]*\d){7,}/,
  /t\.me|telegram|телеграм|whats\s?app|вотсап|ватсап|viber|вайбер|instagram|инстаграм/i,
];
/** Роли аккаунтов, которые могут продавать: только учреждения. Новый вид продавца добавляется сюда. */
export const SELLER_ROLES = ['clinic'];
const POLICY = (p, u) => `(${p}.kind <> 'checkup' OR ${ORG(u)} <> 'pharmacy') AND (${p}.kind = 'checkup' OR ${p}.category <> 'Чекапы')`;
const SELLS = (u) => `${u}.role IN (${SELLER_ROLES.map((r) => `'${r}'`).join(',')})`;
const hasContacts = (...t) => t.some((s) => s && CONTACT_RE.some((re) => re.test(s)));

/** SQL-условие: товар p (продавец u) виден в витрине. */
export const LIVE = (p = 'p', u = 'u') => `${p}.status = 'published' AND NOT ${p}.hidden AND ${u}.status = 'active' AND ${u}.is_open AND ${SELLS(u)} AND ${POLICY(p,u)}
  AND hk_feature(${p}.seller_id, 'marketplace.publish') = 'true'::jsonb
  AND (SELECT count(*) FROM products p2 WHERE p2.seller_id = ${p}.seller_id AND p2.status = 'published' AND NOT p2.hidden AND ${POLICY('p2',u)}
        AND (p2.published_at, p2.id) < (${p}.published_at, ${p}.id))
      < coalesce((hk_feature(${p}.seller_id, 'marketplace.items') #>> '{}')::int, 0)`;

const productBody = {
  type: 'object', additionalProperties: false, required: ['title', 'category', 'price', 'photos'],
  properties: {
    kind: { enum: ['product', 'checkup'] },
    title: { type: 'string', minLength: 3, maxLength: 120 },
    category: { enum: CATEGORIES },
    price: { type: 'number', minimum: 0.01, maximum: 100000000 },
    oldPrice: { type: ['number', 'null'], minimum: 0.01, maximum: 100000000 },
    currency: { enum: CURRENCIES },   // какую валюту видел продавец; прежние версии приложения её не присылают, у них всегда рубли
    descr: { type: 'string', maxLength: 3000 },
    specs: { type: 'array', maxItems: 12, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', minLength: 1, maxLength: 80 } } },
    inStock: { type: 'boolean' }, delivery: { type: 'boolean' }, pickup: { type: 'boolean' },
    photos: { type: 'array', minItems: 1, maxItems: PHOTOS, uniqueItems: true, items: uuid },
  },
};

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const mod = () => app.panel({ perm: 'moderate' });

  /** Может ли аккаунт публиковать и сколько: { can, limit, used, reason }. */
  async function sellerState(q, uid) {
    const u = (await q.query(`SELECT role, status, ${ORG('u')} AS org, hk_feature(id, 'marketplace.publish') AS pub, coalesce((hk_feature(id, 'marketplace.items') #>> '{}')::int, 0) AS lim
      FROM users u WHERE id = $1`, [uid])).rows[0];
    const used = (await q.query('SELECT count(*)::int n FROM products WHERE seller_id = $1', [uid])).rows[0].n;
    let reason = null;
    if (!u || !SELLER_ROLES.includes(u.role)) reason = 'not_pro';
    else if (u.status !== 'active') reason = 'account_inactive';
    else if (u.pub !== true) reason = 'not_in_plan';
    else if (u.lim < 1) reason = 'not_in_plan';
    return { can: !reason, limit: u ? u.lim : 0, used, reason, canCheckups: u?.role === 'clinic' && u.org !== 'pharmacy' };
  }

  /** The type is enforceable without guessing medicine classification from free text.
   * Medicines and other prohibited goods must also be rejected by human moderation.
   */
  async function checkPolicy(q, uid, d) {
    if (d.kind !== 'checkup' && d.category === 'Чекапы') throw new HttpError(400, 'checkup_category');
    if (d.kind === 'checkup' && (await q.query("SELECT kind FROM clinics WHERE user_id=$1",[uid])).rows[0]?.kind === 'pharmacy')
      throw new HttpError(400, 'pharmacy_checkup');
  }

  /** Проверка данных товара; возвращает нормализованный объект. */
  async function clean(q, uid, b) {
    const kind = b.kind || 'product';
    const d = {
      kind, title: b.title.trim().replace(/\s+/g, ' '), category: kind === 'checkup' ? 'Чекапы' : b.category,
      price: b.price, old_price: b.oldPrice || null, currency: b.currency || 'RUB', descr: (b.descr || '').trim(),
      specs: (b.specs || []).map(([k, v]) => [k.trim(), v.trim()]).filter(([k, v]) => k && v),
      in_stock: b.inStock !== false,
      // Чекап проходят у продавца: только «на месте» (самовывоз), без доставки.
      delivery: kind === 'checkup' ? false : b.delivery !== false, pickup: kind === 'checkup' ? true : b.pickup !== false,
      photos: b.photos,
    };
    await checkPolicy(q, uid, d);
    if (b.currency && b.currency !== await platformCurrency(q)) throw new HttpError(409, 'currency_changed');
    if (d.price !== roundTo(d.price, d.currency) || (d.old_price && d.old_price !== roundTo(d.old_price, d.currency))) throw new HttpError(400, 'bad_price');
    if (d.title.length < 3) throw new HttpError(400, 'bad_title');
    if (d.old_price !== null && d.old_price <= d.price) throw new HttpError(400, 'bad_old_price');
    if (!d.delivery && !d.pickup) throw new HttpError(400, 'no_ship_option');
    if (hasContacts(d.title, d.descr, ...d.specs.flat())) throw new HttpError(400, 'contacts_not_allowed');
    const own = (await q.query('SELECT id FROM product_photos WHERE id = ANY($1) AND owner_id = $2', [d.photos, uid])).rows.length;
    if (own !== d.photos.length) throw new HttpError(400, 'bad_photos');
    return d;
  }
  const FIELDS = ['kind', 'title', 'category', 'price', 'old_price', 'descr', 'specs', 'in_stock', 'delivery', 'pickup', 'currency'];
  const setFields = (q, id, d) => q.query(`UPDATE products SET kind=$2, title=$3, category=$4, price=$5, old_price=$6, descr=$7, specs=$8, in_stock=$9, delivery=$10, pickup=$11, currency=coalesce($12, currency), updated_at=now() WHERE id=$1`,
    [id, ...FIELDS.map((k) => (k === 'specs' ? JSON.stringify(d[k]) : d[k]))]);
  /** Привязать фото к товару как текущую версию: лишние стираются, порядок — как в списке. */
  async function setLivePhotos(q, pid, ids) {
    await q.query('DELETE FROM product_photos WHERE product_id = $1 AND NOT (id = ANY($2))', [pid, ids]);
    for (const [i, id] of ids.entries()) await q.query('UPDATE product_photos SET product_id = $1, pos = $2, live = true WHERE id = $3', [pid, i, id]);
  }

  // Карточка товара для витрины и списков.
  const SELLER = `u.id AS seller_uid, hk_pub_name(u.display_name, u.role) AS seller_name, u.login AS seller_login, ${AVATAR_URL('u')} AS seller_avatar,
    coalesce(pr.verified, false) AS seller_verified, u.demo, NOT u.demo AND hk_feature(p.seller_id, 'capsule.priority') = 'true'::jsonb AS promo`;
  const photosOf = (p, live = true) => `coalesce((SELECT json_agg(ph.id ORDER BY ph.pos) FROM product_photos ph WHERE ph.product_id = ${p}.id AND ph.live = ${live}), '[]')`;
  const card = (r) => ({
    id: r.id, kind: r.kind, title: r.title, category: r.category, price: +r.price, oldPrice: r.old_price && +r.old_price, currency: r.currency, descr: r.descr, specs: r.specs,
    inStock: r.in_stock && !r.demo, demo: !!r.demo,   // демо товар купить нельзя, и прежние версии приложений видят его как «Нет в наличии»
    delivery: r.delivery, pickup: r.pickup, photos: r.photos, publishedAt: r.published_at,
    seller: { uid: r.seller_uid, name: r.seller_name, login: r.seller_login, avatar: r.seller_avatar, verified: r.seller_verified }, promo: r.promo,
  });

  /** Филиалы продавцов, у которых их несколько: { продавец: [{ id, name, address }] }. Покупатель выбирает, где забрать заказ. */
  const placesOf = async (q, sellers) => {
    const out = {};
    for (const b of (await q.query(`SELECT b.id, b.clinic_id, b.name, CASE WHEN b.main THEN coalesce(p.address, '') ELSE b.address END AS address
      FROM clinic_branches b LEFT JOIN profiles p ON p.user_id = b.clinic_id WHERE b.clinic_id = ANY($1) AND b.archived_at IS NULL ORDER BY b.main DESC, b.number`, [sellers])).rows) (out[b.clinic_id] ||= []).push({ id: b.id, name: b.name, address: b.address });
    return out;
  };
  const many = (places) => Object.fromEntries(Object.entries(places).filter(([, l]) => l.length > 1));

  // ---- Витрина: видна всем, и без входа ----
  const marketQuery = { ...historyQuery, properties: { ...historyQuery.properties, limit: { type: 'integer', minimum: 1, maximum: 500 } } };
  const marketAt = 'coalesce(p.published_at,p.created_at)';
  const marketRow = `SELECT p.*, ${SELLER}, ${photosOf('p')} AS photos`;
  const marketFrom = `FROM products p JOIN users u ON u.id = p.seller_id LEFT JOIN profiles pr ON pr.user_id = u.id WHERE ${LIVE()}`;
  const marketPlaces = async rows => many(await placesOf(db, [...new Set(rows.filter(r => !r.demo).map(r => r.seller_uid))]));
  app.get('/public/market', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: { querystring: marketQuery } }, async (req) => {
    if (!req.query.paged) {
      const rows = (await db.query(`${marketRow} ${marketFrom} ORDER BY u.demo,p.published_at DESC LIMIT 500`)).rows;
      return { categories: CATEGORIES, products: [...rows.map(card), ...await demoGoods(db)], places: await marketPlaces(rows) };
    }
    const raw = req.query.cursor || '', group = raw ? raw.split('|')[0] : null;
    const tail = raw ? raw.slice(2) : null, limit = req.query.limit || 500;
    if (group && (!['r','d','f'].includes(group) || !tail || raw[1] !== '|')) throw new HttpError(400,'bad_request');
    if (group === 'f') {
      if (tail !== 'start' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tail || '')) throw new HttpError(400,'bad_request');
      const all = await demoGoods(db), from = tail === 'start' ? 0 : all.findIndex(x => x.id === tail) + 1;
      const products = from || tail === 'start' ? all.slice(from, from + limit) : [];
      return { categories: CATEGORIES, products, places: {}, next: from + products.length < all.length && products.length ? 'f|' + products.at(-1).id : null };
    }
    const c = historyPage({ limit, cursor: tail }, 500);
    const rows = (await db.query(`${marketRow}, to_char(${marketAt} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS market_at ${marketFrom}
      AND ($1::boolean IS NULL OR (u.demo AND NOT $1) OR (u.demo=$1 AND (${marketAt},p.id)<($2::timestamptz,$3::uuid)))
      ORDER BY u.demo,${marketAt} DESC,p.id DESC LIMIT $4`, [group ? group === 'd' : null,c.at,c.id,limit+1])).rows;
    const more = rows.length > limit, selected = rows.slice(0,limit), products = selected.map(card);
    let next = null;
    if (more) {
      const last = selected.at(-1); next = (last.demo ? 'd' : 'r') + '|' + last.market_at + '|' + last.id;
    } else {
      const all = await demoGoods(db), free = limit - products.length, demos = all.slice(0,free);
      products.push(...demos);
      if (all.length > demos.length) next = 'f|' + (demos.at(-1)?.id || 'start');
    }
    return { categories: CATEGORIES, products, places: await marketPlaces(selected), next };
  });
  app.get('/public/market/rules', async () => ({ rules: MARKET_RULES, categories: CATEGORIES }));
  const sendPhoto = (reply, r) => reply.header('Content-Type', r.mime).header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'public, max-age=86400, immutable').send(r.data);
  app.get('/public/market/photo/:id', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: { params: idParams } }, async (req, reply) => {
    const r = await readMirroredBlob(db, app.objectStorage, 'product_photos', async () => (await db.query(`SELECT ph.id, ph.mime, ph.data, ph.storage_object_id FROM product_photos ph JOIN products p ON p.id = ph.product_id JOIN users u ON u.id = p.seller_id
      WHERE ph.id = $1 AND ph.live AND ${LIVE()}`, [req.params.id])).rows[0]);
    if (!r && await demoPhoto(db, reply, req.params.id, 'goods')) return reply;
    if (!r) throw new HttpError(404, 'not_found');
    return sendPhoto(reply, r);
  });

  // ---- Продавец ----
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: PHOTO_MAX + 1024 }, (req, body, done) => done(null, body));
  // Фото товара: сначала загружается, потом указывается в товаре. Своё фото продавец видит всегда (и на проверке).
  app.post('/app/market/photos', { onRequest: auth(), bodyLimit: PHOTO_MAX + 1024, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req) => {
    const s = await sellerState(db, req.auth.user.id);
    if (!s.can) throw new HttpError(403, s.reason);
    if (!Buffer.isBuffer(req.body) || req.body.length > PHOTO_MAX) throw new HttpError(400, 'bad_media');
    const t = sniff(req.body, 'x.jpg');
    if (!t || t.kind !== 'image' || t.mime === 'image/gif') throw new HttpError(400, 'bad_media');
    await db.query(`DELETE FROM product_photos WHERE product_id IS NULL AND created_at < now() - interval '1 day'`);
    let prepared=null;
    if(app.cfg.marketS3Only){
      const n=(await db.query('SELECT count(*)::int n FROM product_photos WHERE owner_id=$1 AND product_id IS NULL',[req.auth.user.id])).rows[0].n;
      if(n>=30)throw new HttpError(429,'too_many_photos');
      prepared=await reserveExternalBlob(db,app.objectStorage,'product_photos','market',req.body);
    }
    const id = await tx(db, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['market-photos:' + req.auth.user.id]);
      const n = (await q.query('SELECT count(*)::int n FROM product_photos WHERE owner_id = $1 AND product_id IS NULL', [req.auth.user.id])).rows[0].n;
      if (n >= 30) throw new HttpError(429, 'too_many_photos');
      if(prepared){
        const status=await sellerState(q,req.auth.user.id);if(!status.can)throw new HttpError(403,status.reason);
        const oid=await confirmExternalBlob(q,prepared);
        await q.query('INSERT INTO product_photos(id,owner_id,mime,data,storage_object_id) VALUES($1,$2,$3,NULL,$4)',[prepared.id,req.auth.user.id,t.mime,oid]);
        return prepared.id;
      }
      return (await q.query('INSERT INTO product_photos(owner_id, mime, data) VALUES($1,$2,$3) RETURNING id', [req.auth.user.id, t.mime, req.body])).rows[0].id;
    });
    if(!prepared)await copyBlobIfEnabled(app,req,'product_photos',id);
    return { id };
  });
  app.get('/app/market/photo/:id', { preHandler: auth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, schema: { params: idParams } }, async (req, reply) => {
    const r = await readMirroredBlob(db,app.objectStorage,'product_photos',async () => (await db.query('SELECT id,mime,data,storage_object_id FROM product_photos WHERE id = $1 AND owner_id = $2', [req.params.id, req.auth.user.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', r.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, max-age=3600').send(r.data);
  });

  // Мои товары: все статусы, изменения на проверке, сверх лимита тарифа.
  app.get('/app/market/my', { preHandler: auth() }, async (req) => {
    const uid = req.auth.user.id;
    const state = await sellerState(db, uid);
    const rows = (await db.query(`SELECT p.*, ${photosOf('p')} AS photos, ${photosOf('p', false)} AS draft_photos,
        (SELECT count(*)::int FROM orders o WHERE o.seller_id = p.seller_id AND o.status NOT IN ('done','cancelled') AND o.items @> jsonb_build_array(jsonb_build_object('id', p.id::text))) AS open_orders,
        (p.status = 'published' AND NOT p.hidden AND (SELECT count(*) FROM products p2 WHERE p2.seller_id = p.seller_id AND p2.status = 'published' AND NOT p2.hidden
          AND (p2.published_at, p2.id) < (p.published_at, p.id)) >= $2) AS over_limit
      FROM products p WHERE p.seller_id = $1 ORDER BY p.created_at DESC`, [uid, state.limit])).rows;
    return {
      ...state, currency: await platformCurrency(db), rules: MARKET_RULES, categories: CATEGORIES, checkups: 'Чекапы',
      products: rows.map((r) => ({
        ...card({ ...r, seller_uid: uid }), status: r.status, hidden: r.hidden, note: r.note, overLimit: r.over_limit, openOrders: r.open_orders, policyBlocked: (r.kind === 'checkup' && !state.canCheckups) || (r.kind !== 'checkup' && r.category === 'Чекапы'),
        draft: r.draft ? { ...r.draft, photos: r.draft.photos || r.draft_photos } : null, submittedAt: r.submitted_at, createdAt: r.created_at,
      })),
    };
  });

  app.post('/app/market/products', { preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { body: productBody } }, async (req) => {
    const uid = req.auth.user.id;
    return tx(db, async (q) => {
      await q.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [uid]);   // счётчик лимита без гонок
      const s = await sellerState(q, uid);
      if (!s.can) throw new HttpError(403, s.reason);
      if (s.used >= s.limit) throw new HttpError(403, 'items_limit', { limit: s.limit });
      const d = await clean(q, uid, req.body);
      if ((await q.query('SELECT 1 FROM product_photos WHERE id = ANY($1) AND product_id IS NOT NULL', [d.photos])).rowCount) throw new HttpError(400, 'bad_photos');
      const id = (await q.query('INSERT INTO products(seller_id, title, category, price) VALUES($1,$2,$3,$4) RETURNING id', [uid, d.title, d.category, d.price])).rows[0].id;
      await setFields(q, id, d);
      await setLivePhotos(q, id, d.photos);
      req.clinicTarget = d.title;
      return { id, status: 'pending' };
    });
  });

  // Изменение. Опубликованный товар: изменения ждут проверки отдельно, в витрине прежняя версия.
  // Отклонённый, заблокированный или ещё не проверенный: исправления сразу уходят на (повторную) проверку.
  app.put('/app/market/products/:id', { preHandler: auth(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { params: idParams, body: productBody } }, async (req) => {
    const uid = req.auth.user.id;
    return tx(db, async (q) => {
      const p = (await q.query('SELECT * FROM products WHERE id = $1 AND seller_id = $2 FOR UPDATE', [req.params.id, uid])).rows[0];
      if (!p) throw new HttpError(404, 'not_found');
      const s = await sellerState(q, uid);
      if (!s.can) throw new HttpError(403, s.reason);
      const d = await clean(q, uid, req.body); req.clinicTarget = d.title;
      if ((await q.query('SELECT 1 FROM product_photos WHERE id = ANY($1) AND product_id IS NOT NULL AND product_id <> $2', [d.photos, p.id])).rowCount) throw new HttpError(400, 'bad_photos');
      if (p.status === 'published') {
        // Фото новой версии: уже текущие остаются, новые привязываются как «на проверке».
        await q.query(`DELETE FROM product_photos WHERE product_id = $1 AND NOT live AND NOT (id = ANY($2))`, [p.id, d.photos]);
        await q.query(`UPDATE product_photos SET product_id = $1 WHERE id = ANY($2) AND product_id IS NULL`, [p.id, d.photos]);
        const { photos, ...fields } = d;
        await q.query(`UPDATE products SET draft = $2, note = NULL, submitted_at = now(), updated_at = now() WHERE id = $1`, [p.id, JSON.stringify({ ...fields, photos })]);
        return { id: p.id, status: 'published', draft: true };
      }
      await setFields(q, p.id, d);
      await setLivePhotos(q, p.id, d.photos);
      await q.query(`UPDATE products SET status = 'pending', note = NULL, draft = NULL, submitted_at = now() WHERE id = $1`, [p.id]);
      return { id: p.id, status: 'pending' };
    });
  });
  // Снять с продажи / вернуть в продажу (без новой проверки: товар не менялся).
  app.post('/app/market/products/:id/hide', { preHandler: auth(), schema: { params: idParams, body: { type: 'object', required: ['hidden'], additionalProperties: false, properties: { hidden: { type: 'boolean' } } } } }, async (req) => {
    if (!req.body.hidden && !SELLER_ROLES.includes(req.auth.user.role)) throw new HttpError(403, 'not_pro');
    const r = await db.query('UPDATE products SET hidden = $3, updated_at = now() WHERE id = $1 AND seller_id = $2 RETURNING title', [req.params.id, req.auth.user.id, req.body.hidden]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    req.clinicTarget = r.rows[0].title;
    return { ok: true };
  });
  // Есть ли товар в наличии. Без новой проверки: ни описание, ни цена не меняются.
  app.post('/app/market/products/:id/stock', { preHandler: auth(), schema: { params: idParams, body: { type: 'object', required: ['inStock'], additionalProperties: false, properties: { inStock: { type: 'boolean' } } } } }, async (req) => {
    const r = await db.query(`UPDATE products SET in_stock = $3, draft = CASE WHEN draft IS NULL THEN NULL ELSE jsonb_set(draft, '{in_stock}', to_jsonb($3::boolean)) END, updated_at = now() WHERE id = $1 AND seller_id = $2 RETURNING title`, [req.params.id, req.auth.user.id, req.body.inStock]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    req.clinicTarget = r.rows[0].title;
    return { ok: true };
  });
  // Отменить изменения на проверке — остаётся опубликованная версия.
  app.post('/app/market/products/:id/draft/cancel', { preHandler: auth(), schema: { params: idParams } }, async (req) => tx(db, async (q) => {
    const r = await q.query('UPDATE products SET draft = NULL WHERE id = $1 AND seller_id = $2 AND draft IS NOT NULL RETURNING title', [req.params.id, req.auth.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    req.clinicTarget = r.rows[0].title;
    await q.query('DELETE FROM product_photos WHERE product_id = $1 AND NOT live', [req.params.id]);
    return { ok: true };
  }));
  // Удалить товар. Заказы остаются: в них снимок названия и цены.
  app.post('/app/market/products/:id/delete', { preHandler: auth(), schema: { params: idParams } }, async (req) => {
    const r = await db.query('DELETE FROM products WHERE id = $1 AND seller_id = $2 RETURNING title', [req.params.id, req.auth.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    req.clinicTarget = r.rows[0].title;
    return { ok: true };
  });

  // ---- Корзина и избранные товары: в аккаунте, одинаковы на всех устройствах ----
  // Приложение присылает только изменения, поэтому два устройства не затирают друг друга. Снятые с продажи товары остаются в списке:
  // приложение их не показывает, а когда продавец вернёт товар, он снова виден.
  app.get('/app/market/saved', { preHandler: auth() }, async (req) => savedOf(db, req.auth.user.id));
  app.post('/app/market/saved', { preHandler: auth(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: { body: SAVED_BODY } },
    async (req) => tx(db, async (q) => { await savedApply(q, req.auth.user.id, req.body); return savedOf(q, req.auth.user.id); }));

  // ---- Заказы ----
  const orderBody = {
    type: 'object', additionalProperties: false, required: ['items', 'ship'],
    properties: {
      items: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', additionalProperties: false, required: ['id', 'qty'], properties: { id: uuid, qty: { type: 'integer', minimum: 1, maximum: 9 }, price: { type: 'number' }, currency: { enum: CURRENCIES } } } },
      intent: uuid, // stable client-generated ID for one checkout, optional for older clients
      ship: { enum: ['delivery', 'pickup'] }, addr: { type: 'string', maxLength: 300 }, comment: { type: 'string', maxLength: 500 },
      places: { type: 'array', maxItems: 50, items: { type: 'object', additionalProperties: false, required: ['seller', 'branch'], properties: { seller: uuid, branch: uuid } } },   // где забрать: филиал каждого продавца
    },
  };
  app.post('/app/orders', { preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } }, schema: { body: orderBody } }, async (req) => {
    const uid = req.auth.user.id, b = req.body;
    b.items.forEach((it) => demoOnly(it.id));
    const addr = (b.addr || '').trim(), comment = (b.comment || '').trim() || null;
    const qty = new Map();
    const seen = new Map(b.items.filter((it) => it.price !== undefined).map((it) => [it.id, it]));   // цена, которую видел покупатель
    for (const it of b.items) qty.set(it.id, Math.min(9, (qty.get(it.id) || 0) + it.qty));
    const picked = new Map((b.places || []).map((x) => [x.seller, x.branch]));
    // Store only a keyed fingerprint, never duplicate the delivery address or comment.
    const fingerprint = b.intent && hmac(app.cfg.hmacKey, JSON.stringify({
      domain: 'market-order-intent-v1', buyer: uid, intent: b.intent, ship: b.ship,
      addr: b.ship === 'delivery' ? addr : null, comment,
      items: [...qty].sort(([a], [b]) => a.localeCompare(b)).map(([id, n]) => [id, n, seen.get(id)?.price ?? null, seen.has(id) ? seen.get(id).currency || 'RUB' : null]),
      places: b.ship === 'pickup' ? [...picked].sort(([a], [b]) => a.localeCompare(b)) : [],
    }));
    return tx(db, async (q) => {
      if (b.intent) {
        // The uniqueness constraint serializes concurrent submissions. If the first transaction
        // rolls back, the second is free to create the order; otherwise it returns the first receipt.
        const claim = await q.query('INSERT INTO market_order_intents(buyer_id, intent_id, fingerprint) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING intent_id', [uid, b.intent, fingerprint]);
        if (!claim.rowCount) {
          const prior = (await q.query('SELECT fingerprint, result FROM market_order_intents WHERE buyer_id=$1 AND intent_id=$2', [uid, b.intent])).rows[0];
          if (!prior?.result) throw new Error('market order intent missing committed result');
          if (prior.fingerprint !== fingerprint) throw new HttpError(409, 'order_intent_conflict', prior.result);
          return prior.result;
        }
      }
      if (b.ship === 'delivery' && addr.length < 5) throw new HttpError(400, 'addr_required');
      const rows = (await q.query(`SELECT p.id, p.title, p.price::float8, p.currency, p.kind, p.seller_id, p.in_stock, p.delivery, p.pickup, u.demo, hk_pub_name(u.display_name, u.role) AS seller_name
        FROM products p JOIN users u ON u.id = p.seller_id WHERE p.id = ANY($1) AND ${LIVE()}`, [[...qty.keys()]])).rows;
      if (rows.length !== qty.size) throw new HttpError(409, 'product_unavailable');
      for (const p of rows) {
        if (p.seller_id === uid) throw new HttpError(400, 'own_product', { title: p.title });
        if (p.demo) throw new HttpError(409, 'demo_product', { title: p.title.replace(DEMO, '') });
        if (!p.in_stock) throw new HttpError(409, 'out_of_stock', { title: p.title });
        if (seen.has(p.id) && (seen.get(p.id).price !== p.price || (seen.get(p.id).currency || 'RUB') !== p.currency)) throw new HttpError(409, 'price_changed', { title: p.title });
        if (!p[b.ship]) throw new HttpError(409, b.ship === 'delivery' ? 'no_delivery' : 'no_pickup', { title: p.title });
      }
      const bySeller = new Map();
      for (const p of rows) { const k = p.seller_id + p.currency; if (!bySeller.has(k)) bySeller.set(k, []); bySeller.get(k).push(p); }   // разные валюты: отдельные заказы
      const buyer = (await q.query('SELECT display_name FROM users WHERE id = $1', [uid])).rows[0]?.display_name || 'Покупатель';
      const out = [], places = b.ship === 'pickup' ? await placesOf(q, [...new Set(rows.map((p) => p.seller_id))]) : {};
      for (const ps of bySeller.values()) {
        const sid = ps[0].seller_id, currency = ps[0].currency, own = places[sid] || [], branch = picked.get(sid) || (own.length === 1 ? own[0].id : null);   // прежние версии приложения филиал не присылают: заказ увидят все филиалы
        if (b.ship === 'pickup' && branch && !own.some((x) => x.id === branch)) throw new HttpError(409, 'place_closed', { title: ps[0].seller_name });
        const items = ps.map((p) => ({ id: p.id, title: p.title, kind: p.kind, price: p.price, qty: qty.get(p.id) }));
        const total = roundTo(items.reduce((s, x) => s + x.price * x.qty, 0), currency);
        const o = (await q.query('INSERT INTO orders(buyer_id, seller_id, items, total, ship, addr, comment, currency, branch_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, no',
          [uid, sid, JSON.stringify(items), total, b.ship, b.ship === 'delivery' ? addr : null, comment, currency, b.ship === 'pickup' ? branch : null])).rows[0];
        await notify(q, app, sid, { kind: 'order_new', title: `Новый заказ HK-${o.no}`, body: `${buyer}: ${items.map((x) => x.title + (x.qty > 1 ? ' × ' + x.qty : '')).join(', ')}`.slice(0, 300), open: 'sales', actor: uid, who: buyer, product: items[0].id });
        out.push({ id: o.id, no: o.no, total, currency, seller: ps[0].seller_name });
      }
      await q.query('UPDATE market_saved SET qty = 0, price = NULL, currency = NULL, cart_at = NULL WHERE user_id = $1 AND product_id = ANY($2)', [uid, [...qty.keys()]]);
      await savedClean(q, uid);
      const result = { orders: out };
      if (b.intent) await q.query('UPDATE market_order_intents SET result=$3 WHERE buyer_id=$1 AND intent_id=$2', [uid, b.intent, JSON.stringify(result)]);
      return result;
    });
  });
  // A checkout may have committed just before the app was closed. Reconcile only the
  // signed-in buyer's own pending UUID, without submitting the order a second time.
  app.get('/app/orders/intents/:id', { preHandler: auth(), schema: { params: idParams } }, async (req) => {
    const row = (await db.query('SELECT result FROM market_order_intents WHERE buyer_id=$1 AND intent_id=$2', [req.auth.user.id, req.params.id])).rows[0];
    return row?.result || { orders: [] };
  });
  const ORDER_COLS = (who) => `o.id, o.no, o.items, o.total::float8, o.currency, o.ship, o.status, o.cancel_reason, o.cancelled_by, o.comment, o.created_at, o.updated_at, o.branch_id,
    (SELECT json_build_object('id', b.id, 'name', b.name, 'address', CASE WHEN b.main THEN coalesce(p.address, '') ELSE b.address END, 'only', NOT EXISTS (SELECT 1 FROM clinic_branches y WHERE y.clinic_id = b.clinic_id AND y.id <> b.id AND y.archived_at IS NULL)) FROM clinic_branches b LEFT JOIN profiles p ON p.user_id = b.clinic_id WHERE b.id = o.branch_id) AS place,
    ${who === 'seller' ? 'o.addr,' : ''} x.id AS peer_id, ${who === 'seller' ? 'hk_care_name' : 'hk_pub_name'}(x.display_name, x.role) AS peer_name, ${AVATAR_URL('x')} AS peer_avatar`;
  const orderOut = (r) => ({ id: r.id, no: r.no, items: r.items, total: r.total, currency: r.currency, ship: r.ship, addr: r.addr, comment: r.comment, status: r.status,
    cancelReason: r.cancel_reason, cancelledBy: r.cancelled_by, createdAt: r.created_at, updatedAt: r.updated_at, place: r.place || null,   // place: филиал, где заказ забирают; only: он у продавца один
    peer: r.peer_id ? { uid: r.peer_id, name: r.peer_name, avatar: r.peer_avatar } : null, ...(r.review !== undefined ? { review: r.review } : {}) });
  app.get('/app/orders', { preHandler: auth() }, async (req) => ({ orders: (await db.query(`SELECT ${ORDER_COLS('buyer')}, o.addr,
      (SELECT json_build_object('rating', r.rating, 'status', r.status) FROM reviews r WHERE r.order_id = o.id AND r.status <> 'rejected' LIMIT 1) AS review
    FROM orders o LEFT JOIN users x ON x.id = o.seller_id WHERE o.buyer_id = $1 ORDER BY o.created_at DESC LIMIT 200`, [req.auth.user.id])).rows.map(orderOut) }));
  /** Чьи заказы видит сотрудник: самовывоз своих филиалов, а доставку и заказы без филиала видят все. null: без границы. */
  const salesScope = (req) => (req.auth.member ? viewScope(req) : null);
  app.get('/app/sales', { preHandler: auth(), schema: { querystring: { type: 'object', properties: { branch: uuid } } } }, async (req) => ({ orders: (await db.query(`SELECT ${ORDER_COLS('seller')}
    FROM orders o LEFT JOIN users x ON x.id = o.buyer_id WHERE o.seller_id = $1 AND ($2::uuid[] IS NULL OR o.branch_id IS NULL OR o.branch_id = ANY($2)) ORDER BY o.created_at DESC LIMIT 300`, [req.auth.user.id, salesScope(req)])).rows.map(orderOut) }));

  /** Первый товар заказа, если он ещё есть: его картинка стоит в уведомлении. */
  const goodOf = async (q, o) => (await q.query('SELECT id FROM products WHERE id::text = $1', [String(o.items?.[0]?.id)])).rows[0]?.id;
  const ST_RU = { accepted: 'принят продавцом', sent: 'отправлен', ready: 'готов к получению', done: 'выполнен', cancelled: 'отменён продавцом' };
  // Покупатель отменяет заказ, пока продавец его не принял.
  app.post('/app/orders/:id/cancel', { preHandler: auth(), schema: { params: idParams } }, async (req) => tx(db, async (q) => {
    const o = (await q.query(`UPDATE orders SET status = 'cancelled', cancelled_by = 'buyer', updated_at = now() WHERE id = $1 AND buyer_id = $2 AND status = 'new' RETURNING no, seller_id, items`, [req.params.id, req.auth.user.id])).rows[0];
    if (!o) throw new HttpError(409, 'cannot_cancel');
    await notify(q, app, o.seller_id, { kind: 'order_cancelled', title: `Заказ HK-${o.no} отменён покупателем`, open: 'sales', actor: req.auth.user.id, product: await goodOf(q, o) });
    return { ok: true };
  }));
  // Продавец ведёт заказ: новый → принят → отправлен (доставка) или готов к получению (самовывоз) → выполнен; отменить — с причиной, до выполнения.
  const NEXT = { new: ['accepted', 'cancelled'], accepted: ['sent', 'ready', 'cancelled'], sent: ['done', 'cancelled'], ready: ['done', 'cancelled'] };
  app.post('/app/sales/:id/status', { preHandler: auth(), schema: { params: idParams, body: { type: 'object', required: ['status'], additionalProperties: false, properties: { status: { enum: ['accepted', 'sent', 'ready', 'done', 'cancelled'] }, reason: { type: 'string', maxLength: 500 } } } } }, async (req) => tx(db, async (q) => {
    const o = (await q.query('SELECT * FROM orders WHERE id = $1 AND seller_id = $2 AND ($3::uuid[] IS NULL OR branch_id IS NULL OR branch_id = ANY($3)) FOR UPDATE', [req.params.id, req.auth.user.id, req.auth.member ? branchScope(req) : null])).rows[0];
    if (!o) throw new HttpError(404, 'not_found');
    const to = req.body.status;
    if (!(NEXT[o.status] || []).includes(to)) throw new HttpError(409, 'bad_transition');
    if ((to === 'sent' && o.ship !== 'delivery') || (to === 'ready' && o.ship !== 'pickup')) throw new HttpError(409, 'bad_transition');
    const reason = to === 'cancelled' ? validateReason(req.body.reason) : null;
    await q.query(`UPDATE orders SET status = $2, cancel_reason = coalesce($3, cancel_reason), cancelled_by = CASE WHEN $2 = 'cancelled' THEN 'seller' ELSE cancelled_by END, updated_at = now() WHERE id = $1`, [o.id, to, reason]);
    await notify(q, app, o.buyer_id, { kind: to === 'cancelled' ? 'order_cancelled' : 'order_status', title: `Заказ HK-${o.no} ${ST_RU[to]}`, body: reason ? 'Причина: ' + reason : '', open: 'orders', actor: o.seller_id, product: await goodOf(q, o) });
    return { ok: true };
  }));

  // ---- Панель: модерация товаров (право «moderate») ----
  app.get('/panel/market', { preHandler: mod(), schema: { querystring: { type: 'object', properties: { status: { enum: ['queue', 'published', 'rejected', 'blocked'] } } } } }, async (req) => {
    const st = req.query.status || 'queue';
    const where = st === 'queue' ? `(p.status = 'pending' OR p.draft IS NOT NULL)` : `p.status = $1`;
    const rows = (await db.query(`SELECT p.*, ${SELLER}, u.role AS seller_role, ${ORG('u')} AS seller_org, u.status AS seller_status, ${photosOf('p')} AS photos, ${photosOf('p', false)} AS draft_photos,
        ${SELLS('u')} AND hk_feature(p.seller_id, 'marketplace.publish') = 'true'::jsonb AS seller_can, ${SEEN.products('p')} AS version,
        (SELECT count(*)::int FROM complaints c WHERE c.target_type = 'product' AND c.target_id = p.id::text AND c.status <> 'resolved') AS complaints
      FROM products p JOIN users u ON u.id = p.seller_id LEFT JOIN profiles pr ON pr.user_id = u.id
      WHERE ${where} ORDER BY ${st === 'queue' ? 'p.submitted_at' : 'p.updated_at DESC'} LIMIT 200`, st === 'queue' ? [] : [st])).rows;
    return {
      rules: MARKET_RULES,
      items: rows.map((r) => ({ ...card(r), status: r.status, hidden: r.hidden, note: r.note, version: r.version, submittedAt: r.submitted_at, complaints: r.complaints,
        sellerRole: r.seller_role, sellerOrg: r.seller_org, sellerStatus: r.seller_status, sellerCan: r.seller_can,
        draft: r.draft ? { ...r.draft, photos: r.draft.photos } : null })),
    };
  });
  app.get('/panel/market/photo/:id', { preHandler: mod(), schema: { params: idParams } }, async (req, reply) => {
    const r = await readMirroredBlob(db,app.objectStorage,'product_photos',async () => (await db.query('SELECT id,mime,data,storage_object_id FROM product_photos WHERE id = $1 AND product_id IS NOT NULL', [req.params.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', r.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, no-store').send(r.data);
  });
  const dec = { params: idParams, body: { type: 'object', additionalProperties: false, properties: { version: versionField, reason: { type: 'string', maxLength: 1000 } } } };
  const lock = async (q, id) => {
    const p = (await q.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    return p;
  };
  // Одобрить: новый товар публикуется, изменения опубликованного — применяются.
  app.post('/panel/market/:id/approve', { preHandler: mod(), schema: dec }, async (req) => tx(db, async (q) => {
    const p = await lock(q, req.params.id);
    if (p.draft || p.status === 'pending') {
      await checkSeen(q, 'products', p.id, req.body?.version);
      await checkPolicy(q, p.seller_id, p.draft || p);
    }
    if (p.draft) {
      const { photos, ...d } = p.draft;
      await setFields(q, p.id, d);
      await setLivePhotos(q, p.id, photos);
      await q.query('UPDATE products SET draft = NULL, note = NULL, decided_at = now(), decided_by = $2 WHERE id = $1', [p.id, req.auth.user.id]);
      await notify(q, app, p.seller_id, { kind: 'product_approved', title: 'Изменения товара одобрены', body: `«${d.title}». В витрине новая версия.`, open: 'myproducts', product: p.id });
    } else if (p.status === 'pending') {
      await q.query(`UPDATE products SET status = 'published', note = NULL, published_at = coalesce(published_at, now()), decided_at = now(), decided_by = $2 WHERE id = $1`, [p.id, req.auth.user.id]);
      await notify(q, app, p.seller_id, { kind: 'product_approved', title: 'Товар опубликован', body: `«${p.title}» прошёл проверку и виден покупателям.`, open: 'myproducts', product: p.id });
    } else throw new HttpError(409, 'nothing_to_approve');
    await audit(q, { req, action: 'market.approve', targetType: 'product', targetId: p.id, after: { title: p.draft?.title || p.title, change: !!p.draft } });
    return { ok: true };
  }));
  // Отклонить (с причиной): новый товар — «Не прошёл проверку», изменения — отбрасываются, остаётся прежняя версия.
  app.post('/panel/market/:id/reject', { preHandler: mod(), schema: dec }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const p = await lock(q, req.params.id);
      if (p.draft || p.status === 'pending') await checkSeen(q, 'products', p.id, req.body?.version);
      if (p.draft) {
        await q.query('UPDATE products SET draft = NULL, note = $2, decided_at = now(), decided_by = $3 WHERE id = $1', [p.id, reason, req.auth.user.id]);
        await q.query('DELETE FROM product_photos WHERE product_id = $1 AND NOT live', [p.id]);
        await notify(q, app, p.seller_id, { kind: 'product_rejected', title: 'Изменения товара отклонены', body: `«${p.title}». Причина: ${reason}`, open: 'myproducts', product: p.id });
      } else if (p.status === 'pending') {
        await q.query(`UPDATE products SET status = 'rejected', note = $2, decided_at = now(), decided_by = $3 WHERE id = $1`, [p.id, reason, req.auth.user.id]);
        await notify(q, app, p.seller_id, { kind: 'product_rejected', title: 'Товар не прошёл проверку', body: `«${p.title}». Причина: ${reason}`, open: 'myproducts', product: p.id });
      } else throw new HttpError(409, 'nothing_to_reject');
      await audit(q, { req, action: 'market.reject', targetType: 'product', targetId: p.id, reason });
      return { ok: true };
    });
  });
  // Заблокировать опубликованный товар (например, по жалобе). Продавец может исправить — товар снова уйдёт на проверку.
  app.post('/panel/market/:id/block', { preHandler: mod(), schema: dec }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const p = await lock(q, req.params.id);
      if (p.status !== 'published') throw new HttpError(409, 'not_published');
      await q.query(`UPDATE products SET status = 'blocked', draft = NULL, note = $2, decided_at = now(), decided_by = $3 WHERE id = $1`, [p.id, reason, req.auth.user.id]);
      await q.query('DELETE FROM product_photos WHERE product_id = $1 AND NOT live', [p.id]);
      await notify(q, app, p.seller_id, { kind: 'product_blocked', title: 'HealKap снял товар', body: `«${p.title}». Причина: ${reason}. Исправьте товар, и он снова уйдёт на проверку.`, open: 'myproducts', product: p.id });
      await audit(q, { req, action: 'market.block', targetType: 'product', targetId: p.id, reason });
      return { ok: true };
    });
  });
  app.post('/panel/market/:id/unblock', { preHandler: mod(), schema: dec }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const p = await lock(q, req.params.id);
      if (p.status !== 'blocked') throw new HttpError(409, 'not_blocked');
      await checkSeen(q, 'products', p.id, req.body?.version);
      await q.query(`UPDATE products SET status = 'published', note = NULL, published_at = coalesce(published_at, now()), decided_at = now(), decided_by = $2 WHERE id = $1`, [p.id, req.auth.user.id]);
      await notify(q, app, p.seller_id, { kind: 'product_approved', title: 'Товар снова в продаже', body: `«${p.title}». Блокировка снята.`, open: 'myproducts', product: p.id });
      await audit(q, { req, action: 'market.unblock', targetType: 'product', targetId: p.id, reason });
      return { ok: true };
    });
  });
  // Удалить навсегда: супер админ и главный админ (решение от 29.12.2026), с причиной и свежей проверкой ключом. Заказы остаются, в них снимок названия и цены.
  app.post('/panel/market/:id/delete', { preHandler: app.panel({ staff: true, stepup: true }), schema: { params: idParams, body: { type: 'object', additionalProperties: false, properties: { confirm: { type: 'boolean' }, reason: { type: 'string', maxLength: 1000 } } } } }, async (req) => {
    const reason = requireConfirm(req.body);
    return tx(db, async (q) => {
      const p = await lock(q, req.params.id);
      await q.query('DELETE FROM products WHERE id = $1', [p.id]);   // фото, корзины и избранное стираются вместе с товаром
      await q.query(`UPDATE complaints SET status = 'resolved', resolution = 'Товар удалён' WHERE target_type = 'product' AND target_id = $1 AND status <> 'resolved'`, [p.id]);
      await notify(q, app, p.seller_id, { kind: 'product_deleted', title: 'HealKap удалил товар', body: `«${p.title}». Причина: ${reason}`, open: 'myproducts' });
      await audit(q, { req, action: 'market.delete', targetType: 'product', targetId: p.id, before: { title: p.title, seller: p.seller_id, status: p.status, price: +p.price, currency: p.currency }, reason });
      return { ok: true };
    });
  });
}
