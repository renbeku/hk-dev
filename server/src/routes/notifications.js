// Уведомления. Приложение (все роли): список «Уведомлений» у колокольчика — решения модерации, записи, тариф и т. п.
// Панель (админы и владелец): колокольчик со всем, что ждёт решения по их правам.
const uuid = { type: 'string', format: 'uuid' };

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();

  app.get('/app/notifications', { preHandler: auth() }, async (req) => {
    const uid = req.auth.user.id;
    const items = (await db.query(`SELECT id, kind, title, body, open, created_at AS at, read_at IS NOT NULL AS read FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [uid])).rows;
    const unread = (await db.query('SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [uid])).rows[0].n;
    return { items, unread };
  });
  app.get('/app/notifications/count', { preHandler: auth() }, async (req) =>
    ({ unread: (await db.query('SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.auth.user.id])).rows[0].n }));
  app.post('/app/notifications/read', { preHandler: auth(), schema: { body: { type: 'object', properties: { ids: { type: 'array', maxItems: 100, items: uuid } } } } }, async (req) => {
    const ids = req.body?.ids;
    await db.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`, [req.auth.user.id, ids && ids.length ? ids : null]);
    return { ok: true };
  });
  // Очистить: одно или несколько уведомлений (свайп влево), без списка — все сразу (кнопка «Очистить»).
  app.post('/app/notifications/delete', { preHandler: auth(), schema: { body: { type: 'object', additionalProperties: false, properties: { ids: { type: 'array', minItems: 1, maxItems: 100, items: uuid } } } } }, async (req) => {
    const ids = req.body?.ids || null;
    const r = await db.query(`DELETE FROM notifications WHERE user_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`, [req.auth.user.id, ids]);
    return { ok: true, removed: r.rowCount };
  });

  // Панель: что ждёт решения. Владелец видит всё, админ — только по своим правам.
  app.get('/panel/inbox', { preHandler: app.panel() }, async (req) => {
    const owner = req.auth.user.role === 'superadmin', perms = req.auth.perms || [];
    const can = (p) => owner || perms.includes(p);
    const one = async (sql) => (await db.query(sql)).rows[0].n;
    const items = [];
    const add = (n, title, page, sub) => { if (n) items.push({ n, title, page, sub: sub || null }); };
    if (can('verify_review')) {
      add(await one(`SELECT count(*)::int n FROM registration_requests WHERE status = 'pending'`), 'Новые регистрации врачей и медцентров', 'moderation', 'registrations');
      add(await one(`SELECT count(*)::int n FROM profile_change_requests WHERE status = 'pending'`), 'Изменения данных и фото на проверку', 'moderation', 'changes');
      add(await one(`SELECT count(*)::int n FROM profiles WHERE verify_status = 'requested'`), 'Заявки на верификацию', 'moderation', 'profiles');
      add(await one(`SELECT count(*)::int n FROM clinic_links WHERE status = 'moderation'`), 'Место работы врачей на проверку', 'moderation', 'workplaces');
    }
    if (can('moderate')) add(await one(`SELECT count(*)::int n FROM reviews WHERE status = 'pending'`), 'Отзывы на проверку', 'moderation', 'reviews');
    if (can('moderate')) add(await one(`SELECT count(*)::int n FROM products WHERE status = 'pending' OR draft IS NOT NULL`), 'Товары маркетплейса на проверку', 'moderation', 'market');
    if (can('complaints')) add(await one(`SELECT count(*)::int n FROM complaints WHERE status IN ('open','appeal')`), 'Открытые жалобы', 'moderation', 'complaints');
    if (can('licenses')) add(await one(`SELECT count(*)::int n FROM license_docs WHERE status = 'pending'`), 'Лицензии и документы на проверку', 'licenses');
    if (owner) add(await one(`SELECT count(*)::int n FROM recovery_requests WHERE status = 'pending'`), 'Запросы на восстановление доступа', 'security');
    return { items, total: items.reduce((s, x) => s + x.n, 0) };
  });
}
