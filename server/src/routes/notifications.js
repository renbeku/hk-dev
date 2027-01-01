// Уведомления. Приложение (все роли): список «Уведомлений» у колокольчика — решения модерации, записи, тариф и т. п.
// Панель (админы и владелец): колокольчик со всем, что ждёт решения по их правам.
import { audit, tx, HttpError, ADMIN_PERMISSIONS } from '../lib.js';
import { langOf, lineOf, localize, userLang } from '../lang.js';
import { AVATAR_URL } from './app-avatar.js';
import { endpointAllowed, pushToUsers } from '../push.js';
import { OWNER_KINDS } from '../ops-push.js';
import { panelTr } from '../panel-lang.js';

const uuid = { type: 'string', format: 'uuid' };

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();

  // lang — язык экрана, с которого смотрят; без него язык человека (старые версии программы медцентра).
  app.get('/app/notifications', { preHandler: auth(), schema: { querystring: { type: 'object', properties: { lang: { type: 'string', pattern: '^[a-z]{2}$' } } } } }, async (req) => {
    const uid = req.auth.user.id;
    // Фото автора видит лишь тот, кому оно и так видно: врач и медцентр показаны всем, фото под комментарием видно всем под постом,
    // стороны заказа видят друг друга, остальные только в принятой переписке. Иначе фото нет, приложение рисует букву.
    const items = (await db.query(`SELECT n.id, n.kind, n.title, n.body, n.open, n.who, n.created_at AS at, n.read_at IS NOT NULL AS read,
        CASE WHEN n.kind = 'clinic_greeting' THEN json_build_object('id', n.actor_id, 'off', EXISTS (SELECT 1 FROM clinic_greeting_offs o WHERE o.user_id = n.user_id AND o.clinic_id = n.actor_id)) END AS clinic,
        CASE WHEN a.status = 'active' AND (a.role IN ('doctor','clinic') OR n.kind IN ('post_comment','comment_reply') OR n.kind LIKE 'order%'
          OR EXISTS (SELECT 1 FROM chats c WHERE n.user_id IN (c.starter_id, c.pro_id) AND a.id IN (c.starter_id, c.pro_id) AND (c.kind <> 'peer' OR c.accepted_at IS NOT NULL)))
          THEN ${AVATAR_URL('a')} END AS avatar,
        coalesce(
          (SELECT '/api/public/market/photo/' || ph.id FROM product_photos ph JOIN products p ON p.id = ph.product_id WHERE p.id = n.product_id AND ph.live AND p.status = 'published' ORDER BY ph.pos LIMIT 1),
          (SELECT '/api/app/market/photo/' || ph.id FROM product_photos ph WHERE ph.product_id = n.product_id AND ph.owner_id = n.user_id ORDER BY ph.live DESC, ph.pos LIMIT 1),
          (SELECT '/api/app/hk/media/' || m.id FROM hk_post_media pm JOIN hk_media m ON m.id = pm.media_id WHERE pm.post_id = coalesce(n.post_id, CASE WHEN n.open ~ '^post:[0-9a-f-]{36}' THEN substr(n.open, 6, 36)::uuid END) AND m.kind = 'image' ORDER BY pm.pos LIMIT 1)) AS pic
      FROM notifications n LEFT JOIN users a ON a.id = n.actor_id WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 100`, [uid])).rows;
    const unread = (await db.query('SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [uid])).rows[0].n;
    const lang = req.query.lang ? langOf(req.query.lang) : await userLang(db, uid);
    return { items: items.map((n) => { const t = localize(n, lang); return { ...t, ...lineOf(t, lang) }; }), unread };
  });
  app.get('/app/notifications/count', { preHandler: auth() }, async (req) =>
    ({ unread: (await db.query('SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.auth.user.id])).rows[0].n }));
  app.post('/app/notifications/read', { preHandler: auth(), schema: { body: { type: 'object', properties: { ids: { type: 'array', maxItems: 100, items: uuid } } } } }, async (req) => {
    const ids = req.body?.ids;
    await db.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`, [req.auth.user.id, ids && ids.length ? ids : null]);
    return { ok: true };
  });
  // Очистить: одно или несколько уведомлений (свайп влево), без списка — все сразу (кнопка «Очистить»).
  app.post('/app/notifications/delete', { preHandler: auth(), schema: { body: { type: 'object', additionalProperties: true, properties: { ids: { type: 'array', minItems: 1, maxItems: 100, items: uuid } } } } }, async (req) => {
    // Не даём AJV молча убрать опечатку в имени поля и превратить её в команду «очистить всё».
    if (Object.keys(req.body || {}).some(k => k !== 'ids')) throw new HttpError(400, 'bad_request');
    const ids = req.body?.ids || null;
    const r = await db.query(`DELETE FROM notifications WHERE user_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`, [req.auth.user.id, ids]);
    return { ok: true, removed: r.rowCount };
  });

  // Настройки уведомлений в приложении («Настройки», «Уведомления»): что можно выключить и что приходит всегда.
  app.get('/app/push/prefs', { preHandler: auth() }, async (req) => {
    const off = (await db.query('SELECT off FROM user_push_prefs WHERE user_id = $1', [req.auth.user.id])).rows[0]?.off || [];
    return { groups: appPushKinds(req.auth.user.role).map((g) => ({ title: g.title, locked: g.locked, items: g.items.map(([key, label, hint]) => ({ key, label, hint, locked: g.locked, on: g.locked || !off.includes(key) })) })) };
  });
  app.put('/app/push/prefs', { preHandler: auth(), schema: { body: { type: 'object', required: ['off'], additionalProperties: false, properties: {
    off: { type: 'array', maxItems: 20, uniqueItems: true, items: { type: 'string', maxLength: 40 } } } } } }, async (req) => {
    const can = new Set(appPushKinds(req.auth.user.role).filter((g) => !g.locked).flatMap((g) => g.items.map((i) => i[0])));
    if (req.body.off.some((k) => !can.has(k))) throw new HttpError(400, 'bad_kind');
    await db.query(`INSERT INTO user_push_prefs(user_id, off) VALUES($1, $2) ON CONFLICT (user_id) DO UPDATE SET off = EXCLUDED.off, updated_at = now()`, [req.auth.user.id, req.body.off]);
    return { ok: true };
  });

  // Панель: что ждёт решения. Владелец видит всё, админ — только по своим правам.
  app.get('/panel/inbox', { preHandler: app.panel() }, async (req) => {
    const owner = req.auth.user.role === 'superadmin', items = await inboxItems(db, owner, req.auth.perms || [], owner || !!req.auth.head);
    const off = owner ? await inboxCleared(db, req.auth.user.id, items) : new Set();
    const left = items.map(({ key, ids, ...it }) => ({ ...it, ids: ids.filter((i) => !off.has(i)) })).filter((it) => (it.n = it.ids.length));
    return { items: left.map(({ ids, ...it }) => it), total: left.reduce((s, x) => s + x.n, 0), ...(owner && { ids: left.flatMap((it) => it.ids), hidden: off.size }) };
  });
  // «Очистить» у владельца: убирает из колокольчика ровно то, что было на экране. Заявки ждут в своих разделах, новые появятся снова.
  app.post('/panel/inbox/clear', { preHandler: app.panel({ owner: true }), schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: {
    ids: { type: 'array', maxItems: 10000, items: { type: 'string', pattern: '^[0-9a-f]{16}$' } } } } } }, async (req) => {
    await db.query(`INSERT INTO panel_inbox_cleared(user_id, ids) VALUES($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET ids = ARRAY(SELECT unnest(panel_inbox_cleared.ids) UNION SELECT unnest(EXCLUDED.ids)), updated_at = now()`, [req.auth.user.id, req.body.ids]);
    return { ok: true };
  });

  // ---- Push-уведомления панели: телефон админа сообщает адрес подписки. ----
  app.get('/panel/push/key', { preHandler: app.panel() }, async () => ({ key: app.cfg.vapidPublicKey || null }));
  const b64 = { type: 'string', minLength: 10, maxLength: 200, pattern: '^[A-Za-z0-9_-]+=*$' };
  app.post('/panel/push/subscribe', { preHandler: app.panel(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['endpoint', 'keys'], properties: {
    lang: { enum: ['ru', 'en', 'hy'] },   // язык панели на этом телефоне: на нём придут push
    endpoint: { type: 'string', maxLength: 1000 }, keys: { type: 'object', required: ['p256dh', 'auth'], properties: { p256dh: b64, auth: { ...b64, minLength: 16, maxLength: 64 } } } } } } }, async (req) => {
    if (!endpointAllowed(req.body.endpoint)) throw new HttpError(400, 'bad_endpoint');
    if (Buffer.from(req.body.keys.p256dh, 'base64url').length !== 65) throw new HttpError(400, 'bad_key');
    const uid = req.auth.user.id;
    await tx(db, async (q) => {
      const fresh = (await q.query(`INSERT INTO panel_push_subscriptions(user_id, endpoint, p256dh, auth, lang) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, lang = EXCLUDED.lang
        RETURNING (xmax = 0) AS inserted`, [uid, req.body.endpoint, req.body.keys.p256dh, req.body.keys.auth, req.body.lang || null])).rows[0].inserted;
      await q.query(`DELETE FROM panel_push_subscriptions WHERE user_id = $1 AND id NOT IN (SELECT id FROM panel_push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5)`, [uid]);
      // Панель обновляет подписку при каждом открытии: в журнал пишем только новое устройство.
      if (fresh) await audit(q, { req, action: 'panel.push.on', targetType: 'user', targetId: uid, after: { host: new URL(req.body.endpoint).hostname } });
    });
    // Запоминаем, что уже ждёт решения: уведомления придут только о новом.
    await panelPushTick(app, uid).catch(() => {});
    return { ok: true };
  });
  // Какие push приходят (шестерёнка в «Уведомлениях»): список видов по правам человека и отключённые им.
  app.get('/panel/push/prefs', { preHandler: app.panel() }, async (req) => {
    const kinds = pushKinds(req.auth.user.role === 'superadmin', req.auth.perms || [], !!req.auth.head);
    const off = (await db.query('SELECT off FROM panel_push_prefs WHERE user_id = $1', [req.auth.user.id])).rows[0]?.off || [];
    return { groups: kinds.map((g) => ({ title: g.title, items: g.items.map(([key, label, hint]) => ({ key, label, hint, on: !off.includes(key) })) })) };
  });
  app.put('/panel/push/prefs', { preHandler: app.panel(), schema: { body: { type: 'object', required: ['off'], additionalProperties: false, properties: {
    off: { type: 'array', maxItems: 40, uniqueItems: true, items: { type: 'string', maxLength: 40 } } } } } }, async (req) => {
    const allowed = new Set(pushKinds(req.auth.user.role === 'superadmin', req.auth.perms || [], !!req.auth.head).flatMap((g) => g.items.map((i) => i[0])));
    if (req.body.off.some((k) => !allowed.has(k))) throw new HttpError(400, 'bad_kind');
    await db.query(`INSERT INTO panel_push_prefs(user_id, off) VALUES($1, $2) ON CONFLICT (user_id) DO UPDATE SET off = EXCLUDED.off, updated_at = now()`, [req.auth.user.id, req.body.off]);
    return { ok: true };
  });

  // Проверка: через 10 секунд придёт пробное уведомление — можно успеть закрыть панель и убедиться, что push приходит.
  app.post('/panel/push/test', { preHandler: app.panel(), config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const uid = req.auth.user.id;
    const n = (await db.query('SELECT count(*)::int n FROM panel_push_subscriptions WHERE user_id = $1', [uid])).rows[0].n;
    if (!n) throw new HttpError(409, 'no_subscription');
    setTimeout(() => pushToUsers(app, [uid], (lang) => ({ title: panelTr(lang)('Проверка уведомлений'), body: panelTr(lang)('Push работает: уведомления панели приходят на этот телефон.'), tag: 'panel-test', open: 'home', kind: 'panel' }), { table: 'panel_push_subscriptions' }).catch(() => {}), 10e3).unref();
    return { ok: true, devices: n };
  });
  app.post('/panel/push/unsubscribe', { preHandler: app.panel(), schema: { body: { type: 'object', required: ['endpoint'], properties: { endpoint: { type: 'string', maxLength: 1000 } } } } }, async (req) => {
    await db.query('DELETE FROM panel_push_subscriptions WHERE endpoint = $1 AND user_id = $2', [req.body.endpoint, req.auth.user.id]);
    return { ok: true };
  });
}

/** Что ждёт решения: [{ key, n, ids, title, page, sub }]; ids: короткие отметки заявок, по ним работает «Очистить». Владелец видит всё, админ — только по своим правам. */
export async function inboxItems(db, owner, perms, staff = owner) {
  const can = (p) => owner || perms.includes(p);
  const marks = async (mark, from) => (await db.query(`SELECT coalesce(array_agg(left(md5(concat_ws(' ', ${mark})), 16)), '{}') ids FROM ${from}`)).rows[0].ids;
  const items = [];
  const add = (ids, title, page, sub) => { if (ids.length) items.push({ key: sub || page, n: ids.length, ids, title, page, sub: sub || null }); };
  if (can('verify_review')) {
    add(await marks('user_id, created_at', `registration_requests WHERE status = 'pending'`), 'Новые регистрации врачей', 'moderation', 'registrations');
    add(await marks('id, created_at', `profile_change_requests WHERE status = 'pending'`), 'Изменения данных и фото на проверку', 'moderation', 'changes');
    add(await marks('user_id', `profiles WHERE verify_status = 'requested'`), 'Заявки на верификацию', 'moderation', 'profiles');
    add(await marks('id, created_at', `clinic_links WHERE status = 'moderation'`), 'Место работы врачей на проверку', 'moderation', 'workplaces');
    add(await marks('id, created_at', `diplomas WHERE status = 'pending'`), 'Дипломы на проверку', 'moderation', 'diplomas');
  }
  if (can('moderate')) add(await marks('id, created_at', `reviews WHERE status = 'pending'`), 'Отзывы на проверку', 'moderation', 'reviews');
  if (can('moderate')) add(await marks('id, submitted_at', `products WHERE status = 'pending' OR draft IS NOT NULL`), 'Товары HealMarket на проверку', 'moderation', 'market');
  if (can('moderate')) add(await marks('id, submitted_at', `user_posts WHERE status = 'pending'`), 'Посты на проверку', 'moderation', 'posts');
  if (can('complaints')) add(await marks('id, status', `complaints WHERE status IN ('open','appeal')`), 'Открытые жалобы', 'moderation', 'complaints');
  if (can('licenses')) add(await marks('id, created_at', `license_docs WHERE status = 'pending'`), 'Лицензии и документы на проверку', 'licenses');
  if (staff) add(await marks('m.id', `clinic_members m JOIN clinics c ON c.user_id = m.clinic_id WHERE m.role = 'owner' AND m.status = 'invited' AND c.status IN ('created','pending','review','active')`), 'Владельцы медцентров ждут ключ', 'clinics');
  if (staff) add(await marks('user_id, status', `clinics WHERE status IN ('pending','review')`), 'Медцентры ждут подтверждения', 'clinics', 'confirm');
  if (owner) add(await marks('id', `recovery_requests WHERE status = 'pending'`), 'Запросы на восстановление доступа', 'security');
  // Заявка на удаление ждёт владельца, пока он её не отклонит или не отметит исполненной.
  if (owner) add(await marks('id', `deletion_requests WHERE status IN ('received','verifying','approved')`), 'Заявки на удаление аккаунта', 'moderation', 'deletion');
  return items;
}

/** У заявки на верификацию нет своего номера, только аккаунт. Подали снова: прежнее «Очистить» к ней уже не относится. */
export const inboxAgain = (q, userId) => q.query('UPDATE panel_inbox_cleared SET ids = array_remove(ids, left(md5($1::text), 16)) WHERE left(md5($1::text), 16) = ANY(ids)', [userId]);

/** Что владелец уже убрал кнопкой «Очистить». Отметки решённых заявок стираем: если заявка вернётся, её снова видно. */
async function inboxCleared(db, uid, items) {
  const had = (await db.query('SELECT ids FROM panel_inbox_cleared WHERE user_id = $1', [uid])).rows[0]?.ids || [], now = new Set(items.flatMap((it) => it.ids));
  const gone = had.filter((i) => !now.has(i));
  if (gone.length) await db.query('UPDATE panel_inbox_cleared SET ids = ARRAY(SELECT unnest(ids) EXCEPT SELECT unnest($2::text[])) WHERE user_id = $1', [uid, gone]);
  return new Set(had.filter((i) => now.has(i)));
}

/** Виды push в приложении по роли. locked — приходят всегда (записи, заказы, аккаунт, важное от HealKap). */
export function appPushKinds(role) {
  const pro = role === 'doctor' || role === 'clinic';
  return [
    { title: 'Можно выключить', locked: false, items: [
      ['chat', 'Сообщения в чатах', pro ? 'Новые сообщения от пациентов и коллег.' : 'Новые сообщения от врачей и медцентров.'],
      ['hk', 'Новости и сообщения HealKap', 'Обычные сообщения и новости от HealKap.'],
      pro ? ['comments', 'Комментарии', 'Новые комментарии к вашим постам и ответы на ваши.'] : ['comments', 'Ответы на комментарии', ''],
      ...(pro ? [['likes', 'Лайки', 'Когда понравился ваш пост.']] : []),
      ['reviews', 'Отзывы', pro ? 'Новые отзывы о вас и решения по вашим отзывам.' : 'Решения HealKap по вашим отзывам.'],
      ...(pro ? [] : [['greetings', 'Поздравления от медцентров', 'С днём рождения и праздниками.']]),
      ['moderation', 'Решения HealKap', pro ? 'Данные, фото, дипломы, товары, место работы, отметка проверки.' : 'Изменения данных и фото, скрытые комментарии.'],
    ] },
    { title: 'Приходят всегда', locked: true, items: [
      ['appt', 'Записи на приём и звонки', 'Новые, перенесённые и отменённые записи, звонки врача.'],
      ['orders', 'Заказы', pro ? 'Новые заказы ваших товаров и их статус.' : 'Статус ваших заказов.'],
      ['account', 'Аккаунт и безопасность', 'Блокировка, сброс защиты, тариф.'],
      ['hk_important', 'Важные сообщения HealKap', ''],
    ] },
  ];
}

// Виды push о заявках: ключ, подпись, право (null — только владелец).
const INBOX_KINDS = [
  ['registrations', 'Регистрации врачей', 'verify_review'], ['changes', 'Изменения данных и фото', 'verify_review'],
  ['diplomas', 'Дипломы', 'verify_review'], ['profiles', 'Заявки на верификацию', 'verify_review'], ['workplaces', 'Место работы врачей', 'verify_review'],
  ['reviews', 'Отзывы', 'moderate'], ['market', 'Товары HealMarket', 'moderate'], ['complaints', 'Жалобы', 'complaints'],
  ['licenses', 'Лицензии и документы', 'licenses'], ['clinics', 'Ключи владельцев медцентров', 'staff'], ['confirm', 'Подтверждение медцентров', 'staff'], ['security', 'Восстановление доступа', null], ['deletion', 'Удаление аккаунтов', null],
];
export function pushKinds(owner, perms, staff = false) {
  const groups = [{ title: 'Заявки на проверку', items: INBOX_KINDS.filter(([, , p]) => owner || (p === 'staff' ? staff : p && perms.includes(p))).map(([k, l]) => [k, l, '']) }];
  if (owner) groups.push({ title: 'Сервер и панель', items: OWNER_KINDS });
  return groups.filter((g) => g.items.length);
}

// Последние известные заявки у каждого админа с подпиской: { userId: { key: Set<id> } }.
const seen = new Map();
const NEW_RU = { registrations: 'Новая регистрация', changes: 'Новая заявка на изменение данных', profiles: 'Новая заявка на верификацию', workplaces: 'Новое место работы на проверку',
  diplomas: 'Новый диплом на проверку', reviews: 'Новый отзыв на проверку', market: 'Новый товар на проверку', complaints: 'Новая жалоба', licenses: 'Новые документы на проверку', clinics: 'Владелец медцентра ждёт ключ', confirm: 'Медцентр ждёт подтверждения', security: 'Запрос на восстановление доступа',
  deletion: 'Новая заявка на удаление аккаунта' };

/**
 * Проверяет, появилось ли новое в «Уведомлениях» панели, и шлёт push на телефоны админов (и при закрытой панели).
 * Первый проход для админа только запоминает текущие числа. onlyUser — проверить одного (сразу после подписки).
 */
export async function panelPushTick(app, onlyUser = null) {
  const { db } = app;
  const admins = (await db.query(`SELECT DISTINCT u.id, u.role, coalesce(a.permissions, '{}') perms, coalesce(a.head, false) head, coalesce(pp.off, '{}') off
      FROM panel_push_subscriptions s JOIN users u ON u.id = s.user_id LEFT JOIN admin_profiles a ON a.user_id = u.id
      LEFT JOIN panel_push_prefs pp ON pp.user_id = u.id
     WHERE u.status = 'active' AND u.role IN ('admin','superadmin') AND a.deleted_at IS NULL AND ($1::uuid IS NULL OR u.id = $1)`, [onlyUser])).rows;
  for (const k of seen.keys()) if (!onlyUser && !admins.some((a) => a.id === k)) seen.delete(k);
  for (const a of admins) {
    const owner = a.role === 'superadmin', perms = a.role === 'admin' && a.head ? [...ADMIN_PERMISSIONS] : a.perms;
    const items = await inboxItems(db, owner, perms, owner || a.head);
    const prev = seen.get(a.id), now = Object.fromEntries(items.map((it) => [it.key, new Set(it.ids)]));
    seen.set(a.id, now);
    if (!prev || onlyUser) continue;
    const fresh = items.filter((it) => it.ids.some((id) => !prev[it.key]?.has(id)) && !a.off.includes(it.key));
    for (const it of fresh) {
      await pushToUsers(app, [a.id], (lang) => ({ title: panelTr(lang)(NEW_RU[it.key] || it.title), body: `${panelTr(lang)(it.title)}: ${it.n}`, tag: 'panel-' + it.key, open: it.page + (it.sub ? ':' + it.sub : ''), kind: 'panel' }), { table: 'panel_push_subscriptions' });
    }
  }
}
