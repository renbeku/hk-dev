import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { setup, Client, Authenticator, ENV, cli, tokenFrom } from './helpers.js';
import { encrypt, decrypt } from '../src/crypto.js';

let app, db, cfg;
const S = {}; // общее состояние сценария
before(async () => { ({ app, db, cfg } = await setup()); });
after(async () => { await app.close(); await db.end(); });

const audit = async (action, result) => (await db.query('SELECT * FROM audit_log WHERE action = $1 AND ($2::text IS NULL OR result = $2) ORDER BY id', [action, result ?? null])).rows;

test('настройка владельца: нужны два ключа, коды восстановления выдаются один раз', async () => {
  const out = cli('owner-init', 'Gor');
  const token = tokenFrom(out);
  S.k1 = new Authenticator(); S.k2 = new Authenticator();
  const c = new Client(app);
  let r = await c.enroll(token, S.k1);
  assert.equal(r.status, 200); assert.equal(r.json.done, false); assert.equal(r.json.need, 2);
  assert.equal((await c.login(S.k1)).status, 403, 'с одним ключом настройка не завершена, вход закрыт');
  r = await c.enroll(token, S.k2);
  assert.equal(r.json.done, true);
  assert.equal(r.json.recoveryCodes.length, 10);
  S.codes = r.json.recoveryCodes;
  assert.equal((await db.query('SELECT count(*)::int n FROM recovery_codes WHERE code_hash = $1', [S.codes[0]])).rows[0].n, 0, 'коды хранятся только как хеш');
  assert.equal((await c.enroll(token, new Authenticator())).status, 400, 'ссылка одноразовая');
});

test('приёмка 2: владелец входит основным и резервным ключом; вход только по SMS не работает', async () => {
  for (const k of [S.k1, S.k2]) {
    const c = new Client(app);
    assert.equal((await c.login(k)).status, 200);
    const me = await c.get('/api/panel/me');
    assert.equal(me.json.role, 'superadmin');
  }
  // SMS даёт сеанс приложения, но не панели.
  const sms = new Client(app);
  assert.equal((await sms.post('/api/app/auth/sms/verify', { phone: '+37499123456', code: '123456' })).status, 200);
  assert.equal((await sms.get('/api/panel/me')).status, 401);
  sms.jar.hk_panel = sms.jar.hk_app; // подмена: токен приложения в cookie панели
  assert.equal((await sms.get('/api/panel/me')).status, 401);
  // Чужой ключ и неверная подпись — отказ, и это записано в журнал.
  const stranger = new Client(app);
  assert.equal((await stranger.login(new Authenticator())).status, 401);
  const bad = new Client(app);
  const o = await bad.post('/api/panel/auth/login/options');
  const resp = S.k1.get(o.json.options); resp.response.signature = Buffer.from('x'.repeat(70)).toString('base64url');
  assert.equal((await bad.post('/api/panel/auth/login/verify', { challengeId: o.json.challengeId, response: resp })).status, 401);
  assert.ok((await audit('panel.login', 'failed')).length >= 2);
});

test('приёмка 1: пациент и обычный админ не входят в панель и не выполняют команды владельца (403)', async () => {
  S.owner = new Client(app); await S.owner.login(S.k1);
  // Роль суперадмина через регистрацию получить нельзя.
  const reg = new Client(app);
  assert.equal((await reg.post('/api/app/auth/sms/verify', { phone: '+37499000001', code: '123456', role: 'superadmin' })).status, 400);
  assert.equal((await reg.post('/api/app/auth/sms/verify', { phone: '+37499000001', code: '123456', role: 'admin' })).status, 400);
  // Пациент.
  S.patient = new Client(app);
  await S.patient.post('/api/app/auth/sms/verify', { phone: '+37499000002', code: '123456' });
  for (const u of ['/api/panel/me', '/api/panel/admins', '/api/panel/audit']) assert.equal((await S.patient.get(u)).status, 401);
  // Выдать права superadmin нельзя даже владельцу через приглашение.
  assert.equal((await S.owner.post('/api/panel/admins/invite', { name: 'X', permissions: ['superadmin'] })).status, 400);
  // Админ с правами модерации.
  const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin One', permissions: ['moderate', 'complaints'] });
  assert.equal(inv.status, 200);
  S.ak = new Authenticator(); S.admin = new Client(app);
  assert.equal((await S.admin.enroll(tokenFrom(inv.json.inviteLink), S.ak)).json.done, true);
  S.adminId = inv.json.id;
  assert.equal((await S.admin.login(S.ak)).status, 200);
  assert.equal((await S.admin.get('/api/panel/me')).json.role, 'admin');
  // Прямые запросы админа к командам владельца.
  const probes = [
    ['POST', '/api/panel/admins/invite', { name: 'Evil', permissions: ['moderate'] }],
    ['POST', `/api/panel/admins/${S.adminId}/relink`, { reason: 'x' }],
    ['PATCH', `/api/panel/admins/${S.adminId}/permissions`, { permissions: ['moderate', 'support'], reason: 'self' }],
    ['POST', `/api/panel/admins/${S.adminId}/revoke`, { confirm: true, reason: 'x' }],
    ['PUT', '/api/panel/settings/theme', { day: { type: 'color', value: '#fff' }, night: { type: 'color', value: '#000' }, reason: 'x' }],
    ['POST', '/api/panel/settings/maintenance/enable', { confirm: true, reason: 'x' }],
    ['POST', '/api/panel/settings/broadcast/preview', { body: 'hi', audience: 'all' }],
    ['PUT', '/api/panel/billing/plans/free/features', { features: { booking: true }, reason: 'x' }],
    ['POST', '/api/panel/billing/subscriptions', { userId: '00000000-0000-4000-8000-000000000000', planId: 'pro', reason: 'x' }],
    ['POST', '/api/panel/profiles/00000000-0000-4000-8000-000000000000/verify', { confirm: true, reason: 'x' }],
    ['GET', '/api/panel/deletion-requests'],
    ['GET', '/api/panel/audit/verify'],
  ];
  for (const [m, u, b] of probes) assert.equal((await S.admin.req(m, u, b)).status, 403, `${m} ${u}`);
  assert.ok((await audit('access.denied', 'denied')).length >= probes.length, 'отказы записаны в журнал');
  // Админ без права не видит чужого: у него нет verify_review/support.
  assert.equal((await S.admin.get('/api/panel/profiles')).status, 403);
  // Журнал действий видит только владелец: у админа нет доступа даже к своим записям.
  for (const u of ['/api/panel/audit?limit=200', '/api/panel/audit/count', '/api/panel/audit/export']) assert.equal((await S.admin.get(u)).status, 403, u);
  assert.equal((await S.admin.get('/api/panel/dashboard')).json.mine, undefined, 'на главной админа нет списка его действий');
});

test('приёмка 4: отзыв — только после приёма, через модерацию; удалить может только супер админ', async () => {
  const doc = await db.query(`INSERT INTO users(role, display_name) VALUES('doctor','Dr. Test') RETURNING id`);
  S.doc = doc.rows[0].id;
  await db.query(`INSERT INTO profiles(user_id, kind) VALUES($1,'doctor')`, [S.doc]);
  const me = (await S.patient.get('/api/app/me')).json.id;
  const ap = (await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, kind, status) VALUES($1,$2, now() + interval '1 day','offline','confirmed') RETURNING id`, [S.doc, me])).rows[0].id;
  const send = (body) => S.patient.post('/api/app/reviews', { appointmentId: ap, rating: 5, body });
  assert.equal((await send('Отличный врач, всё объяснил')).json.error, 'not_finished', 'до окончания приёма отзыв не оставить');
  await db.query(`UPDATE appointments SET starts_at = now() - interval '2 hours' WHERE id = $1`, [ap]);
  assert.deepEqual((await S.patient.get('/api/app/reviews/due')).json.items.map((x) => x.id), [ap], 'приём закончился — просим отзыв');
  assert.equal((await send('Ок')).json.error, 'review_too_short', 'текст обязателен');
  const rev = await send('Отличный врач, всё объяснил');
  assert.equal(rev.status, 200); assert.equal(rev.json.status, 'pending');
  assert.equal((await send('Ещё один отзыв на тот же приём')).json.error, 'already_reviewed');
  assert.deepEqual((await S.patient.get('/api/app/reviews/due')).json.items, []);
  const pub = async () => (await new Client(app).get(`/api/public/profiles/${S.doc}/reviews`)).json;
  assert.equal((await pub()).length, 0, 'до проверки отзыв не виден');
  assert.equal((await S.admin.post(`/api/panel/reviews/${rev.json.id}/publish`, {})).status, 200);
  assert.equal((await S.admin.post(`/api/panel/reviews/${rev.json.id}/publish`, {})).json.error, 'not_pending');
  const list = await pub();
  assert.equal(list.length, 1); assert.equal(list[0].kind, 'appointment');
  // Автор отзыва: имя без фамилии и фото профиля (пока фото нет — null).
  assert.equal(list[0].photo, null);
  const author = (await app.db.query('SELECT author_id FROM reviews WHERE id = $1', [rev.json.id])).rows[0].author_id;
  await app.db.query(`INSERT INTO user_avatars(user_id, mime, data) VALUES($1, 'image/jpeg', '\\xffd8ff')`, [author]);
  assert.match((await pub())[0].photo, new RegExp(`^/api/app/user-avatar/${author}\\?v=\\d+$`));
  assert.ok(!/\s/.test((await pub())[0].author), 'фамилии нет');
  // Удалить: модератор — нет, автор — нет (такого действия нет), супер админ — с ключом, подтверждением и причиной.
  assert.equal((await S.admin.post(`/api/panel/reviews/${rev.json.id}/delete`, { confirm: true, reason: 'удаление' })).status, 403);
  assert.equal((await S.owner.post(`/api/panel/reviews/${rev.json.id}/delete`, { confirm: true, reason: 'удаление' })).json.error, 'stepup_required');
  assert.equal((await S.owner.stepup(S.k1)).status, 200);
  assert.equal((await S.owner.post(`/api/panel/reviews/${rev.json.id}/delete`, { reason: 'удаление' })).json.error, 'confirm_required');
  assert.equal((await S.owner.post(`/api/panel/reviews/${rev.json.id}/delete`, { confirm: true, reason: 'по решению владельца' })).status, 200);
  assert.equal((await pub()).length, 0);
  const log = await audit('review.delete');
  assert.equal(log[0].before.rating, 5);
  await db.query(`UPDATE sessions SET stepup_until = NULL`);
});

test('приёмка 5: смена тарифа не меняет отметку «Проверено»; тариф влияет на капсулы', async () => {
  await db.query(`INSERT INTO users(role, display_name) VALUES('clinic','Clinic B') RETURNING id`).then(async (r) => {
    S.clinic = r.rows[0].id; await db.query(`INSERT INTO profiles(user_id, kind) VALUES($1,'clinic')`, [S.clinic]);
  });
  // Без повторной проверки и подтверждения отметку не поставить.
  assert.equal((await S.owner.post(`/api/panel/profiles/${S.doc}/verify`, { confirm: true, reason: 'документы проверены' })).json.error, 'stepup_required');
  assert.equal((await S.owner.stepup(S.k1)).status, 200);
  assert.equal((await S.owner.post(`/api/panel/profiles/${S.doc}/verify`, { reason: 'документы проверены' })).status, 400);
  assert.equal((await S.owner.post(`/api/panel/profiles/${S.doc}/verify`, { confirm: true, reason: 'документы проверены' })).status, 200);
  const verified = async (id) => (await db.query('SELECT verified FROM profiles WHERE user_id=$1', [id])).rows[0].verified;
  assert.equal(await verified(S.doc), true);
  const prev = await S.owner.post('/api/panel/billing/subscriptions/preview', { userId: S.doc, planId: 'pro' });
  assert.equal(prev.json.currentPlan, 'free'); assert.equal(prev.json.newPlan, 'pro');
  assert.ok(prev.json.changes.some((c) => c.key === 'capsule.priority' && c.to === true));
  assert.ok(prev.json.effectiveAt);
  for (const plan of ['pro', 'free', 'light']) {
    assert.equal((await S.owner.post('/api/panel/billing/subscriptions', { userId: S.doc, planId: plan, reason: 'тест' })).status, 200);
    assert.equal(await verified(S.doc), true, `после тарифа ${plan}`);
    assert.equal(await verified(S.clinic), false);
  }
  await S.owner.post('/api/panel/billing/subscriptions', { userId: S.clinic, planId: 'pro', reason: 'тест' });
  const caps = (await new Client(app).get('/api/public/capsules')).json;
  assert.equal(caps[0].id, S.clinic); assert.equal(caps[0].priority, true); assert.equal(caps[0].verified, false);
  // Переписку с пациентами владелец включает и выключает по тарифам, как другие возможности (с причиной и журналом).
  const ent = await S.owner.get(`/api/panel/billing/accounts/${S.doc}/entitlements`);
  assert.equal(ent.json.features['chat.reply'], true, 'по умолчанию включена');
  await S.owner.stepup(S.k1);
  const docPlan = ent.json.plan;
  assert.equal((await S.owner.put(`/api/panel/billing/plans/${docPlan}/features`, { features: { 'chat.reply': false }, reason: 'причина' })).status, 200);
  assert.equal((await S.owner.get(`/api/panel/billing/accounts/${S.doc}/entitlements`)).json.features['chat.reply'], false);
  assert.equal((await S.owner.put(`/api/panel/billing/plans/${docPlan}/features`, { features: { 'chat.reply': true }, reason: 'вернули' })).status, 200);
  assert.equal((await S.owner.get(`/api/panel/billing/accounts/${S.doc}/entitlements`)).json.features['chat.reply'], true);
  assert.equal((await S.owner.put('/api/panel/billing/plans/free/features', { features: { 'chat.reply': 'да' }, reason: 'причина' })).json.error, 'bad_value');
  // Возможности тарифа настраиваются в панели: Light получает приоритет капсул.
  assert.equal((await S.owner.put('/api/panel/billing/plans/light/features', { features: { 'capsule.priority': true, 'staff.seats': 5 }, reason: 'акция' })).status, 200);
  assert.equal((await S.owner.get(`/api/panel/billing/accounts/${S.doc}/entitlements`)).json.features['capsule.priority'], true);
  assert.equal((await S.owner.put('/api/panel/billing/plans/light/features', { features: { booking: 'yes' }, reason: 'причина' })).status, 400);
});

test('приёмка 6: суперадмин не открывает клинический чат и медфайл; жалоба показывает только переданное', async () => {
  for (const u of ['/api/panel/chats/123', '/api/panel/messages/1', '/api/panel/files/abc', '/api/panel/medical/records']) {
    assert.equal((await S.owner.get(u)).status, 403, u);
    assert.equal((await S.admin.get(u)).status, 403, u);
  }
  assert.ok((await audit('clinical.access_denied', 'denied')).length >= 8);
  const c = await S.patient.post('/api/app/complaints', { targetType: 'message', targetId: 'm-1', severity: 'serious', text: 'Грубое сообщение', materials: [{ kind: 'text', content: 'Цитата, которую я передал' }] });
  const d = await S.admin.get(`/api/panel/complaints/${c.json.id}`);
  assert.equal(d.status, 200);
  assert.deepEqual(Object.keys(d.json).sort(), ['created_at', 'id', 'resolution', 'severity', 'status', 'submitted_materials', 'target_id', 'target_type', 'text']);
  assert.equal(d.json.submitted_materials[0].content, 'Цитата, которую я передал');
  assert.equal((await S.owner.get('/api/panel/dashboard')).json.seriousComplaints.length, 1);
});

test('приёмка 7: режим обслуживания — с подтверждением, отключается из панели владельца', async () => {
  S.owner.jar.hk_panel; // владелец уже вошёл
  const en = (b) => S.owner.post('/api/panel/settings/maintenance/enable', b);
  await db.query(`UPDATE sessions SET stepup_until = NULL`);
  assert.equal((await en({ confirm: true, reason: 'обновление' })).json.error, 'stepup_required');
  await S.owner.stepup(S.k2);
  assert.equal((await en({ reason: 'обновление' })).status, 400);
  assert.equal((await en({ confirm: false, reason: 'обновление' })).json.error, 'confirm_required');
  assert.equal((await en({ confirm: true, reason: 'обновление', message: 'Скоро вернёмся' })).status, 200);
  const anon = new Client(app);
  const closed = await anon.get(`/api/public/profiles/${S.doc}/reviews`);
  assert.equal(closed.status, 503);
  assert.equal((await S.patient.get('/api/app/me/entitlements')).status, 503);
  assert.equal((await anon.get('/api/public/config')).json.maintenance.enabled, true);
  // Доступ во время обслуживания: аккаунт из списка работает как обычно и может войти заново; список в конфигурацию не попадает.
  const pid = (await db.query(`SELECT user_id FROM sessions WHERE token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [S.patient.jar.hk_app])).rows[0].user_id;
  assert.equal((await S.admin.put('/api/panel/settings/maintenance/allow', { ids: [pid] })).status, 403, 'список ведёт только владелец');
  assert.equal((await S.owner.put('/api/panel/settings/maintenance/allow', { ids: [S.doc, '00000000-0000-4000-8000-000000000000'] })).status, 400, 'только существующие аккаунты');
  assert.equal((await S.owner.put('/api/panel/settings/maintenance/allow', { ids: [pid] })).status, 200);
  assert.equal((await anon.get('/api/public/config')).json.maintenance.allow, undefined);
  assert.deepEqual((await S.owner.get('/api/panel/settings')).json.maintenanceAllow.map((x) => x.id), [pid]);
  assert.equal((await S.patient.get('/api/app/me/entitlements')).status, 200, 'аккаунт из списка пользуется приложением');
  const relog = new Client(app);
  assert.equal((await relog.post('/api/app/auth/sms/verify', { phone: '+37499000002', code: '123456' })).status, 200, 'и входит заново');
  const stranger = new Client(app);
  const reg = await stranger.post('/api/app/auth/sms/verify', { phone: '+37499000777', code: '123456' });
  assert.equal(reg.status, 503, 'новые аккаунты не создаются'); assert.equal(reg.json.error, 'maintenance');
  assert.equal((await stranger.post('/api/app/auth/register', { login: 'newbie_x', password: 'Passw0rd1' })).status, 503);
  assert.equal((await S.owner.put('/api/panel/settings/maintenance/allow', { ids: [] })).status, 200);
  assert.equal((await S.patient.get('/api/app/me/entitlements')).status, 503, 'убран из списка — снова экран обслуживания');
  assert.equal((await relog.post('/api/app/auth/sms/verify', { phone: '+37499000002', code: '123456' })).json.error, 'maintenance', 'войти тоже нельзя');
  // Вход и работа в панели не блокируются.
  const again = new Client(app);
  assert.equal((await again.login(S.k2)).status, 200);
  assert.equal((await again.post('/api/panel/settings/maintenance/disable', { reason: 'готово' })).status, 200);
  assert.equal((await anon.get(`/api/public/profiles/${S.doc}/reviews`)).status, 200);
  assert.equal((await audit('maintenance.enable')).length, 1);
  assert.equal((await audit('maintenance.disable')).length, 1);
});

test('рассылка: предпросмотр обязателен, текст и аудитория не подменяются', async () => {
  await S.owner.stepup(S.k1);
  const pv = await S.owner.post('/api/panel/settings/broadcast/preview', { body: 'Привет', audience: 'patients' });
  assert.ok(pv.json.recipients >= 1);
  const send = (b) => S.owner.post('/api/panel/settings/broadcast', { confirm: true, ...b });
  assert.equal((await send({ body: 'Другой текст', audience: 'patients', confirmToken: pv.json.confirmToken })).json.error, 'preview_mismatch');
  assert.equal((await send({ body: 'Привет', audience: 'all', confirmToken: pv.json.confirmToken })).json.error, 'preview_mismatch');
  assert.equal((await send({ body: 'Привет', audience: 'patients', confirmToken: pv.json.confirmToken })).status, 200);
  assert.equal((await S.patient.get('/api/app/broadcasts')).json[0].body, 'Привет');
});

test('приёмка 3: после отзыва админ теряет сеансы, его действия остаются в журнале', async () => {
  const second = new Client(app); await second.login(S.ak);
  assert.equal((await S.admin.get('/api/panel/me')).status, 200);
  await S.owner.stepup(S.k1);
  assert.equal((await S.owner.post(`/api/panel/admins/${S.adminId}/revoke`, { reason: 'увольнение' })).json.error, 'confirm_required');
  assert.equal((await S.owner.post(`/api/panel/admins/${S.adminId}/revoke`, { confirm: true, reason: 'увольнение' })).status, 200);
  assert.equal((await S.admin.get('/api/panel/me')).status, 401);
  assert.equal((await second.get('/api/panel/me')).status, 401);
  assert.equal((await new Client(app).login(S.ak)).status, 401, 'ключ отозван');
  const hist = await db.query(`SELECT count(*)::int n FROM audit_log WHERE actor_id = $1`, [S.adminId]);
  assert.ok(hist.rows[0].n >= 3);
  assert.equal((await db.query('SELECT count(*)::int n FROM sessions WHERE user_id=$1 AND revoked_at IS NULL', [S.adminId])).rows[0].n, 0);
});

test('журнал: нельзя изменить или удалить запись, в том числе на уровне базы; цепочка хешей цела', async () => {
  for (const sql of ['UPDATE audit_log SET reason = $1', 'DELETE FROM audit_log WHERE $1::text IS NOT NULL', 'TRUNCATE audit_log']) {
    await assert.rejects(db.query(sql, sql.includes('$1') ? ['x'] : []), /permission denied/);
  }
  // Даже владелец БД (в обход прав приложения) упирается в триггер.
  const owner = new pg.Pool({ connectionString: ENV.HK_MIGRATE_DATABASE_URL });
  await assert.rejects(owner.query(`UPDATE audit_log SET reason = 'x'`), /append-only/);
  await assert.rejects(owner.query(`DELETE FROM audit_log`), /append-only/);
  await assert.rejects(owner.query(`TRUNCATE audit_log`), /append-only/);
  await owner.end();
  assert.equal((await S.owner.get('/api/panel/audit/verify')).json.intact, true);
});

test('удаление данных: заявка со сроком, одобрение удаляет аккаунт с возможностью восстановить', async () => {
  const r = await S.patient.post('/api/app/me/deletion-request');
  assert.equal(r.status, 200);
  await S.owner.stepup(S.k1);
  const list = await S.owner.get('/api/panel/deletion-requests');
  assert.equal(list.json[0].status, 'received');
  const t = (status) => S.owner.post(`/api/panel/deletion-requests/${r.json.id}/transition`, { status, note: 'проверка личности' });
  assert.equal((await t('executed')).status, 409);
  assert.equal((await t('verifying')).status, 200);
  const uid = list.json[0].user_id, ok = await t('approved');
  assert.equal(ok.status, 200); assert.equal(ok.json.status, 'executed', 'одобрение и есть удаление: заявка закрыта');
  const u = (await db.query('SELECT status, purge_at FROM users WHERE id = $1', [uid])).rows[0];
  assert.equal(u.status, 'deleted', 'данные не стираются сразу'); assert.ok(u.purge_at > new Date(Date.now() + 29 * 864e5));
  assert.equal((await S.owner.post(`/api/panel/accounts/${uid}/restore`, { reason: 'Передумал' })).status, 200);
});

test('гибридное шифрование: телефон в базе зашифрован, расшифровка только приватным ключом', async () => {
  const row = (await db.query(`SELECT phone_enc FROM users WHERE phone_hash IS NOT NULL LIMIT 1`)).rows[0];
  assert.match(row.phone_enc, /^v1\./);
  const phone = decrypt(row.phone_enc, ENV.HK_ENC_PRIVATE_KEY, 'users.phone');
  assert.match(phone, /^\+374\d{8}$/); assert.ok(!row.phone_enc.includes(phone.slice(1)));   // номер целиком: три цифры в шифротексте случайны
  assert.throws(() => decrypt(row.phone_enc, ENV.HK_ENC_PRIVATE_KEY, 'other'));
  const t = encrypt('секрет', ENV.HK_ENC_PUBLIC_KEY);
  const tampered = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');
  assert.throws(() => decrypt(tampered, ENV.HK_ENC_PRIVATE_KEY));
});

test('потеря обоих ключей: восстановление по коду, старые ключи отзываются, 24 часа нельзя менять глобальное', async () => {
  assert.throws(() => cli('recovery-start', 'AAAA-BBBB-CCCC'), /Command failed/);
  cli('recovery-start', S.codes[0]);
  assert.throws(() => cli('recovery-start', S.codes[0]), /Command failed/, 'код одноразовый');
  // Владелец может отменить заявку из панели, пока у него есть ключ.
  assert.equal((await S.owner.get('/api/panel/recovery/pending')).json.length, 1);
  assert.equal((await S.owner.post('/api/panel/recovery/cancel')).json.cancelled, 1);
  assert.throws(() => cli('recovery-complete'), /Command failed/);
  cli('recovery-start', S.codes[1]);
  const out = cli('recovery-complete');
  assert.equal((await new Client(app).login(S.k1)).status, 401, 'старые ключи отозваны');
  assert.equal((await S.owner.get('/api/panel/me')).status, 401, 'старые сеансы завершены');
  const n1 = new Authenticator(), n2 = new Authenticator(), c = new Client(app);
  const token = tokenFrom(out);
  assert.equal((await c.enroll(token, n1)).json.done, false);
  const done = await c.enroll(token, n2);
  assert.equal(done.json.done, true); assert.equal(done.json.recoveryCodes.length, 10);
  assert.equal((await c.login(n2)).status, 200);
  const me = await c.get('/api/panel/me');
  assert.ok(new Date(me.json.cooldownUntil) > new Date(Date.now() + 23 * 3600e3));
  await c.stepup(n2);
  const theme = { day: { type: 'color', value: '#ffffff' }, night: { type: 'color', value: '#000000' }, reason: 'тест' };
  assert.equal((await c.put('/api/panel/settings/theme', theme)).status, 423);
  assert.equal((await c.post('/api/panel/admins/invite', { name: 'Late', permissions: [] })).status, 423);
  // Вернуть платформу в рабочий режим можно и в период охлаждения.
  assert.equal((await c.post('/api/panel/settings/maintenance/disable', {})).status, 200);
  assert.ok((await audit('recovery.keys_replaced')).length === 1);
});
