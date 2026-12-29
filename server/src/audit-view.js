// Записи журнала действий для показа владельцу: кто, с кем или с чем и что стало с удалёнными аккаунтами.
// Имена берутся из базы в момент просмотра и в журнал не пишутся. Имя стёртого аккаунта не восстанавливается:
// вместо него отдаём роль, кто стёр и почему, а личные данные из «было» и «стало» убираем.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-9a-f][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuids = (list) => [...new Set(list.filter((x) => typeof x === 'string' && UUID.test(x)))];

/** Колонки и связь с автором действия. Владелец подписан как GARANT, остальные своими именами. */
export const AUDIT_COLS = `a.id, a.ts, a.actor_id, CASE WHEN a.actor_role = 'superadmin' THEN 'GARANT' ELSE u.display_name END AS actor_name,
  a.actor_role, a.action, a.target_type, a.target_id, a.before, a.after, a.reason, a.result, a.ip`;
export const AUDIT_FROM = 'audit_log a LEFT JOIN users u ON u.id = a.actor_id';

// Объект журнала -> запрос по списку id: title — название, starts_at — время приёма, остальные колонки — люди.
const TARGETS = {
  review: 'SELECT id, profile_id AS about, author_id AS author FROM reviews',
  complaint: 'SELECT id, target_type AS kind, reporter_id AS author FROM complaints',
  license: 'SELECT id, holder_name AS title FROM license_docs',
  product: 'SELECT id, title, seller_id AS seller FROM products',
  user_post: 'SELECT id, author_id AS author FROM user_posts',
  hk_post: 'SELECT id, author_id AS author FROM hk_posts',
  hk_comment: 'SELECT id, CASE WHEN from_hk THEN NULL ELSE user_id END AS author FROM hk_post_comments',
  deletion_request: 'SELECT id, user_id AS owner FROM deletion_requests',
  session: 'SELECT id, user_id AS owner FROM sessions',
  recovery_request: 'SELECT id, user_id AS owner FROM recovery_requests',
  appointment: 'SELECT id, starts_at, doctor_id AS doctor, patient_id AS patient, clinic_id AS clinic FROM appointments',
  tariff: 'SELECT id, name AS title FROM service_tariffs',
  promo: 'SELECT id, title FROM promos',
  role: 'SELECT id, name AS title FROM admin_roles',
  announcement: 'SELECT id, title FROM announcements',
  specialty: `SELECT id, coalesce(names->>'ru', slug) AS title FROM specialties`,
  category: `SELECT id, coalesce(names->>'ru', slug) AS title FROM service_categories`,
};
const PEOPLE = ['owner', 'about', 'author', 'seller', 'doctor', 'patient', 'clinic'];
const PERSON = ['user', 'profile', 'clinic'];               // сам объект — аккаунт
const LINKED = [...PERSON, 'license', 'review', 'complaint', 'product', 'user_post', 'deletion_request', 'session', 'appointment'];   // объект принадлежит человеку
const PERSONAL = new Set(['name', 'login', 'nick', 'city', 'birth', 'sex', 'holder', 'legalName', 'licenseNo', 'body', 'text', 'title', 'place']);

/** Дополняет строки журнала: target (название и люди), names (люди и роли по id из «было» и «стало»), actor_erased. */
export async function describeAudit(db, rows) {
  if (!rows.length) return rows;
  const found = new Map();   // «тип:id» -> строка
  await Promise.all(Object.entries(TARGETS).map(async ([type, sql]) => {
    const ids = uuids(rows.filter((r) => r.target_type === type).map((r) => r.target_id));
    if (ids.length) for (const x of (await db.query(`${sql} WHERE id = ANY($1::uuid[])`, [ids])).rows) found.set(`${type}:${x.id}`, x);
  }));
  // Люди каждой строки: сам объект, связанные с ним и упомянутые в «было» и «стало».
  const linksOf = (r) => {
    if (PERSON.includes(r.target_type)) {
      const out = UUID.test(r.target_id || '') ? { user: r.target_id } : {};
      if (r.action.startsWith('workplace.') && r.after) for (const k of ['doctor', 'clinic']) if (r.after[k] && r.after[k] !== out.user) out[k] = r.after[k];
      return out;
    }
    const x = found.get(`${r.target_type}:${r.target_id}`);
    if (x) return Object.fromEntries(PEOPLE.filter((k) => x[k]).map((k) => [k, x[k]]));
    if (r.action === 'market.delete' && r.before) return { seller: r.before.seller };
    if (r.action === 'review.delete' && r.before) return { about: r.before.profile_id, author: r.before.author_id };   // отзыв стёрт, но известно, чей он
    return {};
  };
  const inside = (r) => ['before', 'after'].flatMap((k) => Object.values(r[k] && typeof r[k] === 'object' ? r[k] : {}).flat());
  const all = uuids(rows.flatMap((r) => [r.actor_id, ...Object.values(linksOf(r)), ...inside(r)]));
  const users = new Map(), roles = new Map();
  if (all.length) {
    for (const u of (await db.query(`SELECT id, CASE WHEN role = 'superadmin' THEN 'GARANT' ELSE display_name END AS name, role, status FROM users WHERE id = ANY($1::uuid[])`, [all])).rows) users.set(u.id, u);
    for (const x of (await db.query('SELECT id, name FROM admin_roles WHERE id = ANY($1::uuid[])', [all])).rows) roles.set(x.id, x.name);
  }
  const gone = uuids(rows.flatMap((r) => [r.actor_id, ...Object.values(linksOf(r))])).filter((id) => !users.has(id));
  const erased = await erasedInfo(db, gone);
  const person = (id) => {
    const u = users.get(id);
    return u ? { id, name: u.name, role: u.role, deleted: u.status === 'deleted' || undefined } : { id, name: null, ...erased.get(id) };
  };
  return rows.map((r) => {
    const x = found.get(`${r.target_type}:${r.target_id}`), links = linksOf(r);
    const people = Object.entries(links).filter(([, id]) => id).map(([as, id]) => ({ as, ...person(id) }));
    const hide = LINKED.includes(r.target_type) && (people.some((p) => p.name === null) || (!PERSON.includes(r.target_type) && !x));
    const names = Object.fromEntries(uuids(inside(r)).map((id) => [id, users.get(id)?.name ?? roles.get(id)]).filter(([, n]) => n));
    return { ...r, before: hide ? strip(r.before) : r.before, after: hide ? strip(r.after) : r.after,
      actor_erased: r.actor_id && !users.has(r.actor_id) ? erased.get(r.actor_id) : undefined,
      target: { title: x?.title && !hide ? x.title : undefined, kind: x?.kind, starts_at: x?.starts_at, people },
      names };
  });
}

function strip(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const out = Object.fromEntries(Object.entries(v).filter(([k]) => !PERSONAL.has(k)));
  return Object.keys(out).length ? out : null;
}

/** Стёртые аккаунты: роль, когда, кто и почему. Всё из самого журнала. */
async function erasedInfo(db, ids) {
  const out = new Map(ids.map((id) => [id, { role: null, erased: null }]));
  if (!ids.length) return out;
  const log = (await db.query(`SELECT a.ts, a.action, a.actor_id, a.actor_role, a.reason, a.target_id, coalesce(a.before->>'role', a.after->>'role') AS role, CASE WHEN a.actor_role = 'superadmin' THEN 'GARANT' ELSE u.display_name END AS by_name
      FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.target_type = 'user' AND a.target_id = ANY($1::text[]) AND a.action IN ('account.create','app.register','registration.approve','registration.reject','account.delete','account.purge','account.purge_auto') ORDER BY a.id`, [ids])).rows;
  for (const l of log) {
    const o = out.get(l.target_id);
    if (l.role) o.role = l.role;
    const who = { at: l.ts, by: l.actor_role ? l.by_name : null, by_role: l.actor_role, reason: l.reason };
    if (l.action === 'account.delete') o.asked = who;
    else if (l.action === 'account.purge') o.erased = who;
    // Стёрла система по истечении 30 дней, но решение принял тот, кто удалил аккаунт.
    else if (l.action === 'account.purge_auto') o.erased = o.asked ? { ...o.asked, at: l.ts, auto: true } : { ...who, auto: true };
  }
  const need = ids.filter((id) => !out.get(id).role);
  if (need.length) for (const x of (await db.query('SELECT DISTINCT actor_id, actor_role FROM audit_log WHERE actor_id = ANY($1::uuid[]) AND actor_role IS NOT NULL', [need])).rows) out.get(x.actor_id).role = x.actor_role;
  for (const o of out.values()) delete o.asked;
  return out;
}
