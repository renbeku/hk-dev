// Раздел 18 ТЗ: мониторинг, журнал безопасности, справочники, скрытие официальных публикаций,
// включение и отключение платформы, тариф «Платина».
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db;
const S = {};
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  S.k1 = new Authenticator(); S.k2 = new Authenticator();
  const c = new Client(app); await c.enroll(token, S.k1); await c.enroll(token, S.k2);
  S.owner = new Client(app); await S.owner.login(S.k1); await S.owner.stepup(S.k1);
  const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin Mod', permissions: ['moderate'] });
  S.admin = new Client(app); S.ak = new Authenticator();
  await S.admin.enroll(tokenFrom(inv.json.inviteLink), S.ak); await S.admin.enroll(tokenFrom(inv.json.inviteLink), new Authenticator()).catch(() => {});
  await S.admin.login(S.ak);
  S.patient = new Client(app);
  assert.equal((await S.patient.post('/api/app/auth/sms/verify', { phone: '+37499000021', code: '123456', role: 'patient', name: 'Pat Test' })).status, 200);
  S.patientId = (await db.query(`SELECT id FROM users WHERE display_name = 'Pat Test'`)).rows[0].id;
});
after(async () => { await app.close(); await db.end(); });

test('мониторинг: только владелец, есть сервер, база, поток запросов и предупреждения', async () => {
  assert.equal((await S.admin.get('/api/panel/monitor')).status, 403);
  assert.equal((await new Client(app).get('/api/panel/monitor')).status, 401);
  const r = await S.owner.get('/api/panel/monitor');
  assert.equal(r.status, 200);
  const m = r.json;
  assert.ok(['ok', 'warn', 'crit'].includes(m.status));
  assert.equal(m.db.ok, true); assert.ok(m.db.sizeBytes > 0); assert.ok(m.db.connections >= 1);
  assert.ok(m.server.uptimeSec >= 0); assert.ok(m.server.memory.total > 0); assert.ok(m.server.cpus >= 1);
  assert.equal(m.traffic.series.length, 60);
  assert.ok(m.traffic.requests >= 1, 'запросы теста посчитаны');
  assert.ok(m.alerts.some((a) => a.code === 'test_sms' && a.level === 'crit'), 'тестовый SMS код в боевом режиме опасен');
  assert.ok(m.alerts.some((a) => a.code === 'backup_unknown'), 'папка копий не задана');
  assert.ok(!JSON.stringify(m).includes('phone'), 'личных данных в мониторинге нет');
  // Отчёт по нажатию на счётчик ошибок: последние ошибки с шаблоном адреса, без параметров.
  assert.equal((await S.admin.get('/api/panel/monitor/errors')).status, 403);
  await S.owner.get('/api/panel/accounts/00000000-0000-0000-0000-000000000000?secret=1');
  const e = (await S.owner.get('/api/panel/monitor/errors')).json.items;
  assert.ok(e.some((x) => x.status === 403 && x.route === '/api/panel/monitor/errors'), 'отказ админу попал в отчёт');
  assert.ok(!JSON.stringify(e).includes('secret=1') && !JSON.stringify(e).includes('00000000-0000'), 'в отчёте только шаблон адреса');
  assert.equal(m.server.history.length >= 1, true);
});

test('журнал безопасности: только владелец, виды событий, адреса, выгрузка в CSV', async () => {
  // Неудачный вход ключом и отказ админу.
  const bad = new Client(app);
  assert.equal((await bad.login(new Authenticator())).status, 401);
  assert.equal((await S.admin.get('/api/panel/accounts')).status, 403);
  for (const u of ['summary', 'events', 'export']) assert.equal((await S.admin.get(`/api/panel/security/${u}`)).status, 403, u);
  const sum = (await S.owner.get('/api/panel/security/summary')).json;
  assert.ok(sum.byKind.login_failed >= 1); assert.ok(sum.byKind.denied >= 1);
  assert.equal(sum.hourly.length, 24);
  assert.ok(sum.topIps.length >= 1);
  const ev = (await S.owner.get('/api/panel/security/events?kind=login_failed')).json;
  assert.ok(ev.length >= 1 && ev.every((e) => e.kind === 'login_failed' && e.result !== 'ok'));
  const all = (await S.owner.get('/api/panel/security/events?kind=all&limit=5')).json;
  assert.ok(all.length <= 5);
  assert.equal((await S.owner.get('/api/panel/security/events?kind=nope')).status, 400);
  assert.equal((await S.owner.get(`/api/panel/security/events?ip=${encodeURIComponent("1' OR 1=1")}`)).status, 400, 'IP проверяется по шаблону');
  const csv = await app.inject({ method: 'GET', url: '/api/panel/security/export?kind=denied', headers: { cookie: Object.entries(S.owner.jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
  assert.equal(csv.statusCode, 200); assert.match(csv.headers['content-type'], /text\/csv/);
  assert.ok(csv.body.startsWith('\uFEFF№;время (UTC);вид'));
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'audit.export'`)).rows[0].n >= 1, true, 'выгрузка записана в журнал');
});

test('справочники: читают админы, меняет только владелец, архив вместо удаления, публичный список', async () => {
  const base = '/api/panel/catalog/specialties';
  assert.ok((await S.admin.get(base)).json.length >= 12, 'начальные специальности загружены');
  assert.equal((await S.admin.post(base, { slug: 'x-ray', names: { en: 'Radiologist' }, reason: 'тест' })).status, 403);
  assert.equal((await S.owner.post(base, { slug: 'Bad Slug', names: { en: 'X' }, reason: 'тест' })).status, 400, 'адрес-идентификатор по шаблону');
  assert.equal((await S.owner.post(base, { slug: 'x-ray', names: { ru: '<b>Рентгенолог</b>', xx1: 'bad' }, reason: 'тест' })).status, 400, 'код языка — две буквы');
  assert.equal((await S.owner.post(base, { slug: 'x-ray', names: {}, reason: 'тест' })).status, 400, 'нужно хотя бы одно название');
  assert.equal((await S.owner.post(base, { slug: 'x-ray', names: { ru: 'Рентгенолог' } })).status, 400, 'причина обязательна');
  const c = await S.owner.post(base, { slug: 'x-ray', names: { ru: '<b>Рентгенолог</b>', en: 'Radiologist', hy: 'Ռենտգենաբան' }, sort: 130, reason: 'новая специальность' });
  assert.equal(c.status, 200);
  assert.equal((await S.owner.post(base, { slug: 'x-ray', names: { en: 'Dup' }, reason: 'тест' })).status, 409);
  const row = (await S.owner.get(base)).json.find((x) => x.id === c.json.id);
  assert.equal(row.names.ru, 'Рентгенолог', 'разметка вырезана, текст сохранён');
  assert.equal((await S.owner.put(`${base}/${c.json.id}`, { slug: 'other', names: { en: 'Radiologist' }, reason: 'тест' })).status, 400, 'slug не меняется');
  assert.equal((await S.owner.put(`${base}/${c.json.id}`, { names: { en: 'Radiology doctor', ru: 'Рентгенолог' }, reason: 'уточнение' })).status, 200);
  const pub1 = (await app.inject({ method: 'GET', url: '/api/public/catalog' })).json();
  assert.ok(pub1.specialties.some((x) => x.slug === 'x-ray') && pub1.categories.length >= 6);
  assert.equal((await S.owner.post(`${base}/${c.json.id}/archive`, { reason: 'не нужна' })).status, 200);
  assert.equal((await S.owner.post(`${base}/${c.json.id}/archive`, { reason: 'повтор' })).status, 404, 'повторный архив');
  assert.ok(!(await app.inject({ method: 'GET', url: '/api/public/catalog' })).json().specialties.some((x) => x.slug === 'x-ray'), 'архивные не отдаются');
  assert.equal((await S.owner.post(`${base}/${c.json.id}/restore`, { reason: 'вернули' })).status, 200);
  const cat = await S.owner.post('/api/panel/catalog/categories', { slug: 'vaccination', names: { ru: 'Вакцинация' }, reason: 'тест' });
  assert.equal(cat.status, 200);
  assert.ok((await S.owner.get('/api/panel/catalog/categories')).json.some((x) => x.slug === 'vaccination'));
  const acts = (await db.query(`SELECT action FROM audit_log WHERE action LIKE 'catalog.%'`)).rows.map((r) => r.action);
  for (const a of ['catalog.specialty.create', 'catalog.specialty.update', 'catalog.specialty.archive', 'catalog.specialty.restore', 'catalog.category.create']) assert.ok(acts.includes(a), a);
});

test('официальные публикации: скрыть и вернуть, у получателей исчезает и появляется', async () => {
  const p = (await db.query(`INSERT INTO hk_posts(channels, body, audience, recipients, created_by) VALUES (ARRAY['feed','chat'], 'Тест', '{"type":"all"}', 1, (SELECT id FROM users WHERE role='superadmin')) RETURNING id`)).rows[0];
  await db.query('INSERT INTO hk_deliveries(post_id, user_id) VALUES($1,$2)', [p.id, S.patientId]);
  const ids = async (u) => (await S.patient.get(u)).json.map((x) => x.id);
  assert.ok((await ids('/api/app/hk/feed')).includes(p.id));
  const url = `/api/panel/hk/messages/${p.id}`;
  assert.equal((await S.admin.post(`${url}/hide`, { reason: 'ошибка в тексте' })).status, 403);
  assert.equal((await S.owner.post(`${url}/hide`, {})).status, 400, 'причина обязательна');
  assert.equal((await S.owner.post(`${url}/hide`, { reason: 'ошибка в тексте' })).status, 200);
  assert.equal((await S.owner.post(`${url}/hide`, { reason: 'ещё раз' })).status, 409);
  assert.ok(!(await ids('/api/app/hk/feed')).includes(p.id), 'в ленте скрыта');
  assert.ok(!(await ids('/api/app/hk/inbox')).includes(p.id), 'в чате скрыта');
  const row = (await S.owner.get('/api/panel/hk/messages')).json.find((x) => x.id === p.id);
  assert.equal(row.hidden, true); assert.equal(row.hidden_reason, 'ошибка в тексте');
  assert.equal((await S.owner.post(`/api/panel/hk/messages/00000000-0000-4000-8000-000000000000/hide`, { reason: 'тест' })).status, 404);
  assert.equal((await S.owner.post(`${url}/restore`, { reason: 'исправили' })).status, 200);
  assert.ok((await ids('/api/app/hk/feed')).includes(p.id), 'снова в ленте');
  assert.equal((await S.owner.post(`${url}/restore`, { reason: 'повтор' })).status, 409);
  assert.equal((await db.query(`SELECT count(*)::int n FROM hk_posts WHERE id = $1`, [p.id])).rows[0].n, 1, 'сама запись не тронута');
});

test('отключение платформы: пользователи и публичные страницы закрыты, владелец и настройки открыты', async () => {
  const off = '/api/panel/settings/platform/disable';
  assert.equal((await S.admin.post(off, { confirm: true, reason: 'тест' })).status, 403, 'админ не может');
  assert.equal((await S.owner.post(off, { confirm: false, reason: 'тест' })).status, 400, 'нужно подтверждение');
  assert.equal((await S.owner.post(off, { confirm: true })).status, 400, 'нужна причина');
  assert.equal((await S.owner.post(off, { confirm: true, reason: 'плановое отключение', message: 'Скоро вернёмся' })).status, 200);
  const blocked = await S.patient.get('/api/app/me/entitlements');
  assert.equal(blocked.status, 503); assert.equal(blocked.json.error, 'platform_disabled'); assert.equal(blocked.json.message, 'Скоро вернёмся');
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/catalog' })).statusCode, 503);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/profile/nobody1' })).statusCode, 503);
  const cfg = await app.inject({ method: 'GET', url: '/api/public/config' });
  assert.equal(cfg.statusCode, 200); assert.equal(cfg.json().platform.enabled, false, 'настройки видны, чтобы показать сообщение');
  assert.equal((await app.inject({ method: 'GET', url: '/api/health' })).statusCode, 200, 'проверка состояния работает');
  assert.equal((await S.owner.get('/api/panel/me')).status, 200, 'владелец работает');
  assert.equal((await S.owner.get('/api/panel/dashboard')).json.platform.enabled, false);
  const adm = await S.admin.get('/api/panel/dashboard');
  assert.equal(adm.status, 503); assert.equal(adm.json.error, 'platform_disabled');
  assert.equal((await S.admin.post('/api/panel/settings/platform/enable', {})).status, 503, 'админ не включит обратно');
  assert.equal((await S.owner.post('/api/panel/settings/platform/enable', { reason: 'готово' })).status, 200);
  assert.equal((await S.patient.get('/api/app/me/entitlements')).status, 200);
  assert.equal((await S.admin.get('/api/panel/dashboard')).status, 200);
  const acts = (await db.query(`SELECT action, reason FROM audit_log WHERE action LIKE 'platform.%' ORDER BY id`)).rows;
  assert.deepEqual(acts.map((a) => a.action), ['platform.disable', 'platform.enable']);
  assert.equal(acts[0].reason, 'плановое отключение');
});

test('отключение платформы попадает в откат настроек', async () => {
  // Момент «до отключения» берём по часам БД до запроса: так результат не зависит от скорости ответа.
  const at = (await db.query('SELECT clock_timestamp() AS t')).rows[0].t;
  await new Promise((r) => setTimeout(r, 20));
  try {
    assert.equal((await S.owner.post('/api/panel/settings/platform/disable', { confirm: true, reason: 'для отката' })).status, 200);
    const pv = await S.owner.get(`/api/panel/emergency/rollback/preview?at=${encodeURIComponent(at.toISOString())}`);
    assert.equal(pv.status, 200);
    assert.ok(pv.json.changes.some((c) => c.key === 'platform' && c.to.enabled === true && c.from.enabled === false));
  } finally {
    // Включаем платформу при любом исходе, иначе следующие тесты получают 503.
    assert.equal((await S.owner.post('/api/panel/settings/platform/enable', {})).status, 200);
  }
});

test('тариф «Платина»: есть в списке, набор возможностей как у Pro, можно назначить', async () => {
  const plans = (await S.owner.get('/api/panel/billing/plans')).json;
  assert.deepEqual(plans.plans.map((p) => p.id), ['free', 'light', 'pro', 'premium']);
  const val = (plan, key) => plans.values.find((v) => v.plan_id === plan && v.feature_key === key)?.value;
  assert.equal(val('premium', 'capsule.priority'), true); assert.equal(val('premium', 'chat.reply'), true); assert.equal(val('premium', 'staff.seats'), 100);
  const doc = new Client(app); await doc.post('/api/app/auth/sms/verify', { phone: '+37499000022', code: '123456', role: 'doctor', name: 'Dr Plat' });
  const id = (await db.query(`SELECT id FROM users WHERE display_name = 'Dr Plat'`)).rows[0].id;
  assert.equal((await S.owner.post('/api/panel/billing/subscriptions', { userId: id, planId: 'premium', reason: 'платина' })).status, 200);
});
