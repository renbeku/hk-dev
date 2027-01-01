// Посты ленты и товары HealMarket демо группы (demo776.js). Тексты на трёх языках, фото и начальные счётчики лежат в demo-content/, источники фото рядом в sources-*.csv.
// Видны, только пока группа показана и владелец добавил их кнопкой «Добавить посты и товары». Настоящие посты и товары всегда идут первыми.
// В таблицы постов, товаров, заказов и уведомлений они не попадают, поэтому их нет в статистике, HealKoin и отчётах продавцов.
// Настоящие просмотры и лайки людей (hk_demo_marks) прибавляются к начальным. Комментировать, жаловаться и покупать нельзя.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { HttpError } from './lib.js';
import { userLang } from './lang.js';
import { DEMO, pubName } from './names.js';

export const BATCH = 'HK-20261228-776';
const dir = new URL('./demo-content/', import.meta.url);
const load = (f) => JSON.parse(readFileSync(new URL(f, dir)));
export const POSTS = load('posts.json').sort((a, b) => a.ago - b.ago), GOODS = load('goods.json').sort((a, b) => a.ago - b.ago);
const postById = new Map(POSTS.map((p) => [p.id, p])), goodById = new Map(GOODS.map((g) => [g.id, g]));
const photos = new Map([...POSTS.map((p) => [p.media.id, 'posts']), ...GOODS.map((g) => [g.id, 'goods'])]);   // у товара фото одно, под его же номером
const files = new Map();

export const isDemoItem = (id) => postById.has(id) || goodById.has(id);
export const demoOnly = (id) => { if (isDemoItem(id)) throw new HttpError(403, 'demo_only'); };

/** Когда добавили посты и товары, если их сейчас видно, иначе null. */
async function shownAt(q) {
  return (await q.query('SELECT c.added_at FROM hk_demo_content c JOIN hk_demo_group g USING(batch) WHERE c.batch = $1 AND g.visible', [BATCH])).rows[0]?.added_at || null;
}
const timeOf = (at, x) => new Date(+at - x.ago * 60000);
/** Настоящие просмотры и лайки: Map id → { views, likes, liked }. */
async function marksOf(q, ids, uid = null) {
  const rows = ids.length ? (await q.query(`SELECT item_id, count(*) FILTER (WHERE mark = 'view')::int AS views, count(*) FILTER (WHERE mark = 'like')::int AS likes, coalesce(bool_or(mark = 'like' AND user_id = $2), false) AS liked
    FROM hk_demo_marks WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`, [ids, uid])).rows : [];
  return (x) => { const m = rows.find((r) => r.item_id === x.id); return { views: x.views + (m?.views || 0), likes: x.likes + (m?.likes || 0), liked: !!m?.liked }; };
}
const mark = (q, ids, uid, kind) => ids.length && q.query('INSERT INTO hk_demo_marks(item_id, user_id, mark) SELECT x, $2, $3 FROM unnest($1::uuid[]) x ON CONFLICT DO NOTHING', [ids, uid, kind]);
const unmark = (q, id, uid) => q.query(`DELETE FROM hk_demo_marks WHERE item_id = $1 AND user_id = $2 AND mark = 'like'`, [id, uid]);

// ---- Лента ----
async function shape(q, at, list, uid) {
  if (!list.length) return [];
  const lang = await userLang(q, uid), of = await marksOf(q, list.map((p) => p.id), uid);
  const who = new Map((await q.query('SELECT id, role, name FROM hk_demo_profiles WHERE batch = $1 AND id = ANY($2::uuid[])', [BATCH, list.map((p) => p.by).filter(Boolean)])).rows.map((r) => [r.id, r]));
  // body на языке аккаунта для приложения Android, tr со всеми языками: веб приложение берёт язык своего меню.
  return list.map((p) => {
    const a = p.by && who.get(p.by);
    return { id: p.id, demo: true, channels: ['feed'], body: p.body[lang], tr: p.body, location: null, created_at: timeOf(at, p), feedCursor: `f|${timeOf(at,p).toISOString()}|${p.id}`, ...of(p), comments: 0,
      media: [{ id: p.media.id, kind: 'image', mime: 'image/webp', name: 'photo.webp', size: p.media.size, ratio: p.media.ratio }],
      sender: p.by ? undefined : { name: 'HealKap' + DEMO, official: true },
      author: a ? { id: a.id, name: pubName(a.name + DEMO, a.role), role: a.role, org: a.role === 'clinic' ? 'clinic' : null, avatar: `/api/app/demo776/${a.id}/avatar?v=2` } : undefined };
  });
}
/** Посты после момента before (null: с начала). author: только этого врача или медцентра. */
export async function demoFeed(q, uid, { before = null, beforeId = null, author = null, limit }) {
  const at = limit > 0 && await shownAt(q);
  if (!at) return [];
  const from = beforeId ? POSTS.findIndex(p => p.id === beforeId) : -1;
  if (beforeId && from < 0) return [];
  return shape(q, at, POSTS.slice(from + 1).filter((p) => (!author || p.by === author) && (!before || timeOf(at, p) < before)).slice(0, limit), uid);
}
/** Последний показанный пост был демо: дальше в ленте только демо. */
export async function demoCursor(q, before) {
  const at = before && await shownAt(q);
  return !!at && POSTS.some((p) => +timeOf(at, p) === +new Date(before));
}
export async function demoPost(q, id, uid) {
  const p = postById.get(id), at = p && await shownAt(q);
  return at ? (await shape(q, at, [p], uid))[0] : null;
}
export const demoAuthors = async (q) => new Set(await shownAt(q) ? POSTS.map((p) => p.by).filter(Boolean) : []);
export async function demoLike(q, id, uid, on) {
  const p = postById.get(id);
  if (!p || !await shownAt(q)) return null;
  await (on ? mark(q, [id], uid, 'like') : unmark(q, id, uid));
  const { likes, liked } = (await marksOf(q, [id], uid))(p);
  return { likes, liked };
}
export async function demoViews(q, ids, uid) {
  const own = ids.filter(isDemoItem);
  if (own.length && await shownAt(q)) await mark(q, own, uid, 'view');
}

/** Фото поста или товара; kind: 'posts' или 'goods'. false: такого фото здесь нет. */
export async function demoPhoto(q, reply, id, kind) {
  if (photos.get(id) !== kind || !await shownAt(q)) return false;
  if (!files.has(id)) files.set(id, await readFile(new URL(`${kind}/${id}.webp`, dir)));
  reply.type('image/webp').header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox")
    .header('Cache-Control', kind === 'goods' ? 'public, max-age=86400' : 'private, max-age=86400').send(files.get(id));
  return true;
}

// ---- HealMarket ----
/** Карточки товаров в том же виде, что у настоящих. Название, описание и характеристики по-русски, в tr то же на en и hy: язык выбирает приложение. */
export async function demoGoods(q) {
  const at = await shownAt(q);
  if (!at) return [];
  const of = await marksOf(q, GOODS.map((g) => g.id));
  const who = new Map((await q.query('SELECT id, name FROM hk_demo_profiles WHERE batch = $1 AND id = ANY($2::uuid[])', [BATCH, GOODS.map((g) => g.seller)])).rows.map((r) => [r.id, r.name]));
  return GOODS.map((g) => { const { views, likes } = of(g), t = (l) => ({ title: g.title[l], descr: g.descr[l], specs: g.specs[l] }); return {
    id: g.id, kind: g.kind, category: g.category, price: g.price, oldPrice: g.oldPrice, currency: g.currency, ...t('ru'), tr: { en: t('en'), hy: t('hy') },
    inStock: false, demo: true, delivery: g.delivery, pickup: g.pickup, photos: [g.id], publishedAt: timeOf(at, g), views, likes,
    seller: { uid: g.seller, name: (who.get(g.seller) || '') + DEMO, login: '', avatar: `/api/app/demo776/${g.seller}/avatar?v=2`, verified: false }, promo: false }; });
}
/** Избранное: лайк демо товара. В корзину он не попадает. */
export async function demoFav(q, items, uid) {
  const own = items.filter((x) => goodById.has(x.id) && x.fav !== undefined);
  if (!own.length || !await shownAt(q)) return;
  await mark(q, own.filter((x) => x.fav).map((x) => x.id), uid, 'like');
  for (const x of own) if (!x.fav) await unmark(q, x.id, uid);
}
export async function demoFavs(q, uid) {
  return await shownAt(q) ? (await q.query(`SELECT item_id FROM hk_demo_marks WHERE user_id = $1 AND mark = 'like' AND item_id = ANY($2::uuid[]) ORDER BY at`, [uid, GOODS.map((g) => g.id)])).rows.map((r) => r.item_id) : [];
}

// ---- Панель ----
export const contentState = async (q) => { const r = (await q.query('SELECT added_at FROM hk_demo_content WHERE batch = $1', [BATCH])).rows[0]; return { posts: POSTS.length, goods: GOODS.length, addedAt: r?.added_at || null }; };
export const addContent = async (q) => (await q.query('INSERT INTO hk_demo_content(batch) VALUES($1) ON CONFLICT DO NOTHING', [BATCH])).rowCount > 0;
export async function dropContent(q) {
  await q.query('DELETE FROM hk_demo_marks');
  await q.query('DELETE FROM hk_demo_content WHERE batch = $1', [BATCH]);
}
