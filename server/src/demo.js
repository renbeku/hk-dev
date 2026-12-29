// Демо данные (решение владельца от 28.12.2026): вымышленные медцентры, врачи и пациенты с меткой «Демо» в имени.
// Записаться, написать, позвонить, оставить отзыв и купить у них нельзя. Создание, список и удаление: healkap-ctl demo-create | demo-list | demo-delete.
// Сами данные и картинки: server/demo/. Удаление трогает только аккаунты с users.demo, настоящие не меняются.
import { existsSync, readFileSync } from 'node:fs';
import { HttpError, audit, tx } from './lib.js';
import { platformCurrency } from './currency.js';
import { del, foreignKeys } from './purge.js';

/** Ошибка demo_account, если среди аккаунтов есть демо. Пустые номера пропускаются. */
export async function notDemo(q, ...ids) {
  if ((await q.query('SELECT 1 FROM users WHERE id = ANY($1::uuid[]) AND demo LIMIT 1', [ids.filter(Boolean)])).rowCount) throw new HttpError(409, 'demo_account');
}

const LOCK = `SELECT pg_advisory_xact_lock(hashtext('healkap-demo'))`;
const bytes = new Map();
function image(name) {
  if (!bytes.has(name)) bytes.set(name, readFileSync(new URL(`../demo/media/${name}.webp`, import.meta.url)));
  return bytes.get(name);
}
/** Вставка пачками: столбцы берутся из первой строки, типы приводит сама база. */
async function insert(q, table, rows, size = 5000) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]).join(', ');
  for (let i = 0; i < rows.length; i += size) await q.query(`INSERT INTO ${table}(${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(rows.slice(i, i + size))]);
}
/** Строка с картинкой: имя файла меняется на его содержимое. */
const withImage = (sized) => ({ pic, ...row }) => { const b = image(pic); return { ...row, mime: 'image/webp', ...(sized ? { size: b.length } : {}), data: '\\x' + b.toString('hex') }; };

/** Создаёт все демо данные одной транзакцией. Возвращает количество по разделам или null, если демо уже есть. */
export async function createDemo(db, { actor, now = new Date() } = {}) {
  const { build, uid } = await import('../demo/data.mjs');
  if (!existsSync(new URL('../demo/media/', import.meta.url))) throw new Error('Нет папки server/demo/media');
  return tx(db, async (q) => {
    await q.query(LOCK);
    if ((await q.query('SELECT 1 FROM hk_demo_group LIMIT 1')).rowCount)
      throw new Error('В панели уже есть демо-группа. Второй набор не создан.');
    if ((await q.query('SELECT 1 FROM users WHERE demo LIMIT 1')).rowCount) return null;
    const taken = new Set((await q.query('SELECT lower(login) AS n FROM users WHERE login IS NOT NULL UNION SELECT lower(nick) FROM profiles WHERE nick IS NOT NULL')).rows.map((r) => r.n));
    const d = build({ now, currency: await platformCurrency(q), taken });
    await insert(q, 'users', d.users);
    await insert(q, 'profiles', d.profiles);
    await insert(q, 'clinic_staff', d.staff);
    await insert(q, 'subscriptions', d.subscriptions);
    await insert(q, 'user_avatars', d.avatars.map(withImage()), 100);
    await insert(q, 'profile_media', d.media.map(withImage(true)), 100);
    await insert(q, 'products', d.products);
    await insert(q, 'product_photos', d.photos.map(withImage()), 100);
    await insert(q, 'hk_posts', d.posts.map((p) => ({ id: p.id, channels: ['feed'], body: p.body, audience: { type: 'all' }, recipients: 0, author_id: p.author_id, created_at: p.created_at })));
    await insert(q, 'user_posts', d.posts.map((p) => ({ id: uid('own:' + p.id), author_id: p.author_id, body: p.body, status: 'published', post_id: p.id, submitted_at: p.created_at, published_at: p.created_at, decided_at: p.created_at })));
    await insert(q, 'hk_media', d.posts.map((p) => withImage(true)({ id: uid('cover:' + p.id), kind: 'image', name: 'photo', created_at: p.created_at, pic: p.pic })), 100);
    await insert(q, 'hk_post_media', d.posts.map((p) => ({ post_id: p.id, media_id: uid('cover:' + p.id), pos: 0 })));
    await insert(q, 'hk_post_views', d.views);
    await insert(q, 'hk_post_likes', d.likes);
    // Сначала вопросы, потом ответы на них.
    await insert(q, 'hk_post_comments', d.comments.filter((c) => !c.reply_to));
    await insert(q, 'hk_post_comments', d.comments.filter((c) => c.reply_to));
    await insert(q, 'hk_comment_likes', d.commentLikes);
    await insert(q, 'reviews', d.reviews);
    const n = await countDemo(q);
    await audit(q, { actor, action: 'demo.create', targetType: 'demo', after: n });
    return n;
  });
}

const DEMO_IDS = '(SELECT id FROM users WHERE demo)';
/** Сколько демо данных сейчас в базе. */
export async function countDemo(q) {
  return (await q.query(`SELECT
    (SELECT count(*)::int FROM users WHERE demo AND role = 'clinic') AS clinics, (SELECT count(*)::int FROM users WHERE demo AND role = 'doctor') AS doctors, (SELECT count(*)::int FROM users WHERE demo AND role = 'patient') AS patients,
    (SELECT count(*)::int FROM products WHERE seller_id IN ${DEMO_IDS}) AS products, (SELECT count(*)::int FROM hk_posts WHERE author_id IN ${DEMO_IDS}) AS posts,
    (SELECT count(*)::int FROM hk_post_likes WHERE user_id IN ${DEMO_IDS}) AS likes, (SELECT count(*)::int FROM hk_post_views WHERE user_id IN ${DEMO_IDS}) AS views,
    (SELECT count(*)::int FROM hk_post_comments WHERE user_id IN ${DEMO_IDS}) AS comments, (SELECT count(*)::int FROM reviews WHERE author_id IN ${DEMO_IDS}) AS reviews`)).rows[0];
}
export const COUNT_RU = { clinics: 'Медцентры', doctors: 'Врачи', patients: 'Пациенты', products: 'Товары', posts: 'Посты', likes: 'Лайки', views: 'Просмотры', comments: 'Комментарии', reviews: 'Отзывы' };

/** Полный список демо данных прямо из базы: таблица CSV для Excel. Лайки и просмотры показаны числом у каждого поста. */
export async function listDemo(q, origin) {
  const rows = async (sql) => (await q.query(sql)).rows, out = [['Раздел', 'Номер', 'Название', 'Ник', 'Ссылка', 'Подробности']];
  const ROLE = { clinic: 'Медцентр', doctor: 'Врач', patient: 'Пациент' };
  for (const u of await rows(`SELECT u.id, u.role, u.display_name AS name, u.login, u.city, p.specialty FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.demo ORDER BY array_position(ARRAY['clinic','doctor','patient'], u.role), u.display_name, u.id`))
    out.push([ROLE[u.role], u.id, u.name, u.login, u.role === 'patient' ? '' : `${origin}/${u.login}`, [u.specialty, u.city].filter(Boolean).join(', ')]);
  for (const p of await rows(`SELECT p.id, p.title, p.category, p.price::float8 AS price, p.currency, u.display_name AS name, u.login FROM products p JOIN users u ON u.id = p.seller_id WHERE u.demo ORDER BY u.display_name, p.title, p.id`))
    out.push(['Товар', p.id, p.title, p.login, '', `${p.category}, ${p.price} ${p.currency}, продавец ${p.name}`]);
  for (const p of await rows(`SELECT p.id, split_part(p.body, E'\\n', 1) AS title, u.display_name AS name, u.login, (SELECT count(*)::int FROM hk_post_likes l WHERE l.post_id = p.id) AS likes, (SELECT count(*)::int FROM hk_post_views v WHERE v.post_id = p.id) AS views
      FROM hk_posts p JOIN users u ON u.id = p.author_id WHERE u.demo ORDER BY p.created_at DESC, p.id`)) out.push(['Пост', p.id, p.title, p.login, '', `автор ${p.name}, лайков ${p.likes}, просмотров ${p.views}`]);
  for (const c of await rows(`SELECT c.id, c.body, c.post_id, u.login FROM hk_post_comments c JOIN users u ON u.id = c.user_id WHERE u.demo ORDER BY c.created_at, c.id`)) out.push(['Комментарий', c.id, c.body, c.login, '', `к посту ${c.post_id}`]);
  for (const r of await rows(`SELECT r.id, r.body, r.rating, u.login, p.nick FROM reviews r JOIN users u ON u.id = r.author_id JOIN profiles p ON p.user_id = r.profile_id WHERE u.demo ORDER BY p.nick, r.created_at, r.id`)) out.push(['Отзыв', r.id, r.body, r.login, `${origin}/${r.nick}`, `оценка ${r.rating}`]);
  const cell = (v) => /[";\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  return '\ufeff' + out.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

/** Стирает все демо аккаунты и всё, что на них ссылается. Чужие комментарии и лайки под демо постами уходят вместе с постами. Возвращает, сколько стёрто. */
export async function deleteDemo(db, { actor } = {}) {
  return tx(db, async (q) => {
    await q.query(LOCK);
    const ids = (await q.query('SELECT id FROM users WHERE demo FOR UPDATE')).rows.map((r) => r.id);
    if (!ids.length) return null;
    const n = await countDemo(q);
    // Жалобы настоящих людей на демо остаются в истории, но решать по ним больше нечего.
    await q.query(`UPDATE complaints SET status = 'resolved', resolution = 'Демо данные стёрты, жалоба закрыта' WHERE status IN ('open', 'appeal') AND target_id IN (
      SELECT id::text FROM users WHERE demo UNION ALL SELECT id::text FROM products WHERE seller_id IN ${DEMO_IDS} UNION ALL SELECT id::text FROM hk_posts WHERE author_id IN ${DEMO_IDS}
      UNION ALL SELECT id::text FROM user_posts WHERE author_id IN ${DEMO_IDS} UNION ALL SELECT id::text FROM hk_post_comments WHERE user_id IN ${DEMO_IDS} OR post_id IN (SELECT id FROM hk_posts WHERE author_id IN ${DEMO_IDS})
      UNION ALL SELECT id::text FROM reviews WHERE author_id IN ${DEMO_IDS} OR profile_id IN ${DEMO_IDS})`);
    await q.query(`SELECT hk_delete_post(id) FROM hk_posts WHERE author_id IN ${DEMO_IDS}`);
    await q.query('DELETE FROM clinic_staff WHERE clinic_id = ANY($1) OR doctor_id = ANY($1)', [ids]);
    await del(q, await foreignKeys(q), 'users', 'id', ids);
    await audit(q, { actor, action: 'demo.delete', targetType: 'demo', before: n });
    return n;
  });
}
