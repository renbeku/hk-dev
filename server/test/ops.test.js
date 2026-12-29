import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { payout, csvSafe } from '../src/routes/ops.js';

let app, db;
const S = {};
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  S.k1 = new Authenticator(); S.k2 = new Authenticator();
  const c = new Client(app); await c.enroll(token, S.k1); await c.enroll(token, S.k2);
  S.owner = new Client(app); await S.owner.login(S.k1); await S.owner.stepup(S.k1);
  // Админ только с правом «записи»
  const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin Rec', permissions: ['records'] });
  S.admin = new Client(app); S.ak = new Authenticator();
  await S.admin.enroll(tokenFrom(inv.json.inviteLink), S.ak); await S.admin.enroll(tokenFrom(inv.json.inviteLink), new Authenticator()).catch(() => {});
  await S.admin.login(S.ak);
  // Участники
  for (const [phone, role, name] of [['+37499000011', 'doctor', 'Dr Ivanov'], ['+37499000012', 'patient', 'Pat Petrov']]) {
    const cl = new Client(app); await cl.post('/api/app/auth/sms/verify', { phone, code: '123456', role, name });
    S[role] = (await db.query('SELECT id FROM users WHERE display_name = $1', [name])).rows[0].id;
  }
});
after(async () => { await app.close(); await db.end(); });

test('расчёт выплаты как в макете: 1500 − 20% − 20% = 960', () => {
  assert.deepEqual(payout(1500, 20, 20), { price: 1500, commission: 300, vat: 240, doctor: 960 });
  assert.equal(csvSafe('=HYPERLINK("x")'), `'=HYPERLINK("x")`);
});

test('обычный админ не может управлять тарифами, ролями, аккаунтами и экстренными действиями (403)', async () => {
  assert.equal((await S.admin.get('/api/panel/me')).json.role, 'admin');
  const denied = [
    ['GET', '/api/panel/tariffs'], ['POST', '/api/panel/tariffs', {}], ['GET', '/api/panel/roles'], ['POST', '/api/panel/roles', {}],
    ['POST', '/api/panel/accounts', {}], ['POST', `/api/panel/accounts/${S.doctor}/block`, { reason: 'тест' }],
    ['GET', '/api/panel/emergency/log'], ['POST', '/api/panel/emergency/rollback', {}], ['GET', '/api/panel/audit/export'],
    ['GET', '/api/panel/stats'], ['GET', '/api/panel/licenses'], ['GET', '/api/panel/accounts'],
  ];
  for (const [m, u, b] of denied) assert.equal((await S.admin.req(m, u, b)).status, 403, `${m} ${u}`);
});

test('фон-изображение: загрузка только владельцем, проверка содержимого, публичная выдача, применение', async () => {
  // PNG 1x1 с добавкой, чтобы пройти минимальный размер
  const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(80)]);
  assert.equal((await S.admin.post('/api/panel/settings/background', { data: png.toString('base64') })).status, 403, 'обычный админ');
  assert.equal((await S.owner.post('/api/panel/settings/background', { data: Buffer.from('<svg onload=alert(1)>'.repeat(10)).toString('base64') })).status, 400, 'SVG и не-картинки отклоняются');
  const up = await S.owner.post('/api/panel/settings/background', { data: png.toString('base64') });
  assert.equal(up.status, 200);
  assert.ok((await S.owner.get('/api/panel/settings/backgrounds')).json.some((x) => x.url === up.json.url), 'загруженный фон виден в истории');
  assert.equal((await S.admin.get('/api/panel/settings/backgrounds')).status, 403, 'история фонов только владельцу');
  const pub = await app.inject({ method: 'GET', url: up.json.url });
  assert.equal(pub.statusCode, 200); assert.equal(pub.headers['content-type'], 'image/png'); assert.equal(pub.headers['x-content-type-options'], 'nosniff');
  const bad = { day: { type: 'image', value: 'https://evil.example/x.png' }, night: { type: 'color', value: '#000' }, reason: 'тест' };
  assert.equal((await S.owner.put('/api/panel/settings/theme', bad)).status, 400, 'внешние ссылки не принимаются');
  const ok = await S.owner.put('/api/panel/settings/theme', { day: { type: 'image', value: up.json.url }, night: { type: 'color', value: '#000000' }, reason: 'новый фон' });
  assert.equal(ok.status, 200);
  assert.equal((await S.admin.post(`/api/panel/settings/backgrounds/${up.json.id}/delete`, { reason: 'тест удаления' })).status, 403, 'удалять фон может только владелец');
  const inUse = await S.owner.post(`/api/panel/settings/backgrounds/${up.json.id}/delete`, { reason: 'тест удаления' });
  assert.equal(inUse.status, 409, 'используемый фон удалить нельзя');
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().theme.day.value, up.json.url);
  // Фон самой панели: только владелец, виден в /me всем админам
  assert.equal((await S.admin.put('/api/panel/settings/panel-background', { url: up.json.url })).status, 403);
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: 'https://evil.example/x.png' })).status, 400);
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: up.json.url })).status, 200);
  assert.equal((await S.admin.get('/api/panel/me')).json.panelBg, up.json.url);
  // Правило: при замене фона прежний удаляется с сервера, а тот, что ещё где-то стоит, остаётся.
  const up2 = await S.owner.post('/api/panel/settings/background', { data: Buffer.concat([png, Buffer.alloc(7)]).toString('base64') });
  assert.equal((await S.owner.put('/api/panel/settings/theme', { day: { type: 'image', value: up2.json.url }, night: { type: 'color', value: '#000000' }, reason: 'замена фона' })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: up.json.url })).statusCode, 200, 'старый фон ещё стоит на панели — не удаляется');
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: up2.json.url })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: up.json.url })).statusCode, 200, 'фото из галереи остаётся на сервере');
  // Галерея: видно, где стоит каждое фото; фото не из галереи удаляется, когда перестаёт где-либо стоять.
  const gal = (await S.owner.get('/api/panel/settings/backgrounds')).json;
  assert.deepEqual(gal.find((b) => b.id === up2.json.id).usedIn, ['app', 'panel']);
  assert.deepEqual(gal.find((b) => b.id === up.json.id).usedIn, []);
  assert.equal((await S.admin.get('/api/panel/settings/backgrounds')).status, 403);
  await db.query('UPDATE background_images SET in_gallery = false WHERE id = $1', [up.json.id]);
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: up2.json.url })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: up.json.url })).statusCode, 404, 'фон не из галереи удалён с сервера');
  // «Без фото»: пустой url — сплошной фон как в iOS; у админов тоже можно убрать фото.
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: '' })).status, 200);
  assert.equal((await S.owner.get('/api/panel/me')).json.panelBg, '');
  assert.equal((await S.owner.put('/api/panel/settings/admin-background', { url: '' })).status, 200);
  assert.equal((await S.admin.get('/api/panel/me')).json.panelBg, '', 'у админов тоже без фото');
  assert.equal((await S.admin.put('/api/panel/settings/admin-background', { url: '' })).status, 403);
  // Два фона: ночной и дневной. Дневной не задан — днём стоит ночной.
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: up2.json.url, mode: 'night' })).status, 200);
  let me = (await S.owner.get('/api/panel/me')).json;
  assert.equal(me.panelBg, up2.json.url); assert.equal(me.panelBgDay, up2.json.url, 'дневной не задан — как ночной');
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: '', mode: 'day' })).status, 200);
  me = (await S.owner.get('/api/panel/me')).json;
  assert.equal(me.panelBg, up2.json.url); assert.equal(me.panelBgDay, '', 'днём — без фото');
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: '', mode: 'evening' })).status, 400);
  assert.equal((await S.owner.put('/api/panel/settings/panel-background', { url: '' })).status, 200);
  // Размытие всей платформы: только владелец, 0–40, видно всем в публичной конфигурации.
  assert.equal((await S.admin.put('/api/panel/settings/blur', { px: 10 })).status, 403);
  assert.equal((await S.owner.put('/api/panel/settings/blur', { px: 41 })).status, 400);
  assert.equal((await S.owner.put('/api/panel/settings/blur', { px: 'x' })).status, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().blur, 0, 'по умолчанию глянец');
  assert.equal((await S.owner.put('/api/panel/settings/blur', { px: 18 })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().blur, 18);
  assert.equal((await S.owner.get('/api/panel/settings')).json.blur, 18);
  assert.equal((await S.owner.put('/api/panel/settings/blur', { px: 0 })).status, 200);
  // Затемнение всей платформы: только владелец, 0–100, по умолчанию 58.
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().dim, 58);
  assert.equal((await S.admin.put('/api/panel/settings/dim', { pct: 30 })).status, 403);
  assert.equal((await S.owner.put('/api/panel/settings/dim', { pct: 101 })).status, 400);
  assert.equal((await S.owner.put('/api/panel/settings/dim', { pct: 0 })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().dim, 0);
  assert.equal((await S.owner.get('/api/panel/me')).json.dim, 0);
  assert.equal((await S.owner.put('/api/panel/settings/dim', { pct: 58 })).status, 200);
  // Вид у каждого места свой: приложение, панель суперадмина, панель админов. Затемнение фона: число или null (авто).
  assert.equal((await S.admin.put('/api/panel/settings/look', { target: 'app', scrim: 30 })).status, 403);
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'x', dim: 1 })).status, 400);
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'app', scrim: 101 })).status, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().scrim, null, 'по умолчанию авто');
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'app', scrim: 30, dim: 40 })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().scrim, 30);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().dim, 40);
  // Блики: 0–100 %, по умолчанию 100
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().glint, 100);
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'app', glint: 101 })).status, 400);
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'app', glint: 40 })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().glint, 40);
  assert.equal((await S.owner.get('/api/panel/me')).json.looks.app.glint, 40);
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'panel', dim: 70, blur: 6 })).status, 200);
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'admins', scrim: 10 })).status, 200);
  const lo = (await S.owner.get('/api/panel/me')).json;
  assert.equal(lo.dim, 70, 'у суперадмина — вид панели'); assert.equal(lo.blur, 6); assert.equal(lo.scrim, 30, 'затемнение фона панели не задано — как у приложения');
  assert.deepEqual(lo.looks.app, { blur: 0, dim: 40, scrim: 30, glint: 40 });
  assert.deepEqual(lo.looks.admins, { blur: 6, dim: 70, scrim: 10, glint: 40 }, 'не заданное у админов — как у панели');
  const la = (await S.admin.get('/api/panel/me')).json;
  assert.equal(la.scrim, 10); assert.equal(la.dim, 70); assert.equal(la.looks, undefined);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().dim, 40, 'панель не меняет приложение');
  assert.equal((await S.owner.put('/api/panel/settings/look', { target: 'app', scrim: null, dim: 58 })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/config' })).json().scrim, null);
  assert.equal((await S.admin.get('/api/panel/me')).json.panelTitle, '', 'старой надписи по умолчанию нет');
  assert.equal((await S.admin.put('/api/panel/settings/panel-title', { text: 'X' })).status, 403);
  assert.equal((await S.owner.put('/api/panel/settings/panel-title', { text: 'x'.repeat(41) })).status, 400);
  assert.equal((await S.owner.put('/api/panel/settings/panel-title', { text: '  <b>Gor</b> A  ' })).json.text, 'bGor/b A');
  // новая надпись полностью заменяет старую: старый текст не остаётся ни в настройках, ни в журнале действий
  assert.equal((await S.owner.put('/api/panel/settings/panel-title', { text: 'Старая надпись' })).status, 200);
  assert.equal((await S.owner.put('/api/panel/settings/panel-title', { text: 'Новая надпись' })).status, 200);
  assert.equal((await S.admin.get('/api/panel/me')).json.panelTitle, 'Новая надпись');
  const leak = (await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'settings.panel_title' AND (coalesce(before::text, '') || coalesce(after::text, '')) LIKE '%надпись%'`)).rows[0].n;
  assert.equal(leak, 0, 'текст надписи не попадает в журнал');
  assert.equal((await db.query(`SELECT count(*)::int n FROM platform_settings WHERE value::text LIKE '%Старая надпись%'`)).rows[0].n, 0);
  assert.equal((await db.query(`SELECT count(*)::int n FROM settings_history WHERE key = 'panel_title'`)).rows[0].n, 0, 'надпись не хранится в истории настроек');
  assert.equal((await S.owner.put('/api/panel/settings/panel-title', { text: '' })).status, 200);
  assert.equal((await db.query(`SELECT count(*)::int n FROM platform_settings WHERE key = 'panel_title'`)).rows[0].n, 0, 'пустая надпись — записи нет');
  assert.equal((await S.admin.get('/api/panel/me')).json.panelBg, '', 'фон остался прежним (без фото)');
});

test('сообщения от HealKap: вложения, аудитория, чат и лента, доступ только адресатам', async () => {
  const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(40)]);
  const anon = new Client(app);
  assert.equal((await anon.upload('/api/panel/hk/media?name=a.png', png)).status, 401);
  assert.equal((await S.admin.upload('/api/panel/hk/media?name=a.png', png)).status, 403, 'обычный админ');
  assert.equal((await S.owner.upload('/api/panel/hk/media?name=x.svg', Buffer.from('<svg onload=alert(1)></svg>'.repeat(5)))).status, 400, 'SVG/HTML не принимаются');
  assert.equal((await S.owner.upload('/api/panel/hk/media?name=x.html', Buffer.from('<html><script>1</script></html>'))).status, 400);
  const up = await S.owner.upload('/api/panel/hk/media?name=photo.png', png);
  assert.equal(up.status, 200); assert.equal(up.json.kind, 'image');
  const pdf = await S.owner.upload('/api/panel/hk/media?name=doc.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(60)]));
  assert.equal(pdf.json.kind, 'document');
  const mp4 = await S.owner.upload('/api/panel/hk/media?name=v.mp4', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(40)]));
  assert.equal(mp4.json.kind, 'video');

  const msg = { channels: ['chat'], body: 'Привет от HealKap', mediaIds: [up.json.id, pdf.json.id], location: { lat: 40.18, lng: 44.51, label: 'Ереван' }, audience: { type: 'users', ids: [S.patient] } };
  assert.equal((await S.admin.post('/api/panel/hk/messages/preview', msg)).status, 403);
  assert.equal((await S.owner.post('/api/panel/hk/messages/preview', { ...msg, body: '', mediaIds: [], location: null })).status, 400, 'пустое сообщение');
  const pv = await S.owner.post('/api/panel/hk/messages/preview', msg);
  assert.equal(pv.json.recipients, 1);
  assert.equal((await S.owner.post('/api/panel/hk/messages', { ...msg, body: 'подмена', confirm: true, confirmToken: pv.json.confirmToken })).status, 409, 'токен привязан к содержимому');
  assert.equal((await S.owner.post('/api/panel/hk/messages', { ...msg, confirm: false, confirmToken: pv.json.confirmToken })).status, 400);
  const sent = await S.owner.post('/api/panel/hk/messages', { ...msg, confirm: true, confirmToken: pv.json.confirmToken });
  assert.equal(sent.status, 200); assert.equal(sent.json.recipients, 1);
  assert.equal((await S.owner.post('/api/panel/hk/messages', { ...msg, confirm: true, confirmToken: pv.json.confirmToken })).status, 400, 'вложения нельзя использовать повторно');

  const pat = new Client(app), doc = new Client(app);
  await pat.post('/api/app/auth/sms/verify', { phone: '+37499000012', code: '123456' });
  await doc.post('/api/app/auth/sms/verify', { phone: '+37499000011', code: '123456' });
  const inbox = await pat.get('/api/app/hk/inbox');
  assert.equal(inbox.json.length, 1); assert.equal(inbox.json[0].sender.name, 'HealKap'); assert.equal(inbox.json[0].media.length, 2);
  assert.equal((await pat.get('/api/app/hk/feed')).json.length, 0, 'в ленту не публиковали');
  assert.equal((await doc.get('/api/app/hk/inbox')).json.length, 0, 'чужое сообщение не видно');
  assert.equal((await pat.get(`/api/app/hk/media/${up.json.id}`)).status, 200);
  assert.equal((await doc.get(`/api/app/hk/media/${up.json.id}`)).status, 404, 'файл чужого сообщения недоступен');
  assert.equal((await anon.get(`/api/app/hk/media/${up.json.id}`)).status, 401);

  // Лента для всех пациентов и врачей
  const f = { channels: ['feed'], body: 'Новость платформы', mediaIds: [mp4.json.id], audience: { type: 'filter', roles: ['patient', 'doctor'] } };
  assert.equal((await S.owner.post('/api/panel/hk/messages/preview', f)).status, 400, 'в ленту только всем');
  f.audience = { type: 'all' };
  const pv2 = await S.owner.post('/api/panel/hk/messages/preview', f);
  assert.ok(pv2.json.recipients >= 2);
  assert.equal((await S.owner.post('/api/panel/hk/messages', { ...f, confirm: true, confirmToken: pv2.json.confirmToken })).status, 200);
  assert.equal((await pat.get('/api/app/hk/feed')).json.length, 1); assert.equal((await doc.get('/api/app/hk/feed')).json.length, 1);
  assert.equal((await pat.get('/api/app/hk/inbox')).json.length, 1, 'лента не попадает в чат');
  assert.equal((await S.owner.get('/api/panel/hk/messages')).json.length, 2);
  // поиск по id и телефону; фильтры по городу и специальности
  assert.equal((await S.owner.get(`/api/panel/hk/recipients?q=${S.patient.slice(0, 8)}`)).json[0].id, S.patient);
  const byPhone = await S.owner.get('/api/panel/hk/recipients?q=%2B37499000012');
  assert.equal(byPhone.json[0]?.id, S.patient, 'поиск по номеру');
  assert.equal((await S.owner.get('/api/panel/hk/facets')).status, 200);
  await db.query(`UPDATE users SET city = 'Ереван' WHERE id = $1`, [S.patient]);
  const pc = await S.owner.post('/api/panel/hk/messages/preview', { channels: ['chat'], body: 'Ереван', audience: { type: 'filter', cities: ['Ереван'] } });
  assert.equal(pc.json.recipients, 1);
  assert.equal((await S.owner.post('/api/panel/hk/messages/preview', { channels: ['feed'], body: 'x', audience: { type: 'filter', cities: ['Ереван'] } })).status, 400);
  assert.equal((await S.owner.post('/api/panel/hk/messages/preview', { channels: ['chat'], body: 'x', audience: { type: 'filter', specialties: ['нет такой'] } })).status, 400);
  assert.equal((await S.admin.get('/api/panel/hk/recipients?q=a')).status, 403);
  // сочетание условий: пациенты в Ереване, врачи в Ереване не должны попасть
  const cnt = async (audience) => (await S.owner.post('/api/panel/hk/audience/count', { audience })).json.recipients;
  assert.equal(await cnt({ type: 'filter', roles: ['patient'], cities: ['Ереван'] }), 1);
  assert.equal(await cnt({ type: 'filter', roles: ['doctor'], cities: ['Ереван'] }), 0);
  assert.equal(await cnt({ type: 'filter', cities: ['Гюмри'] }), 0);
  assert.ok(await cnt({ type: 'filter', roles: ['admin'] }) >= 1, 'все администраторы');
  assert.equal((await S.owner.post('/api/panel/hk/audience/count', { audience: { type: 'filter' } })).status, 400, 'пустой фильтр = «Всем»');
  assert.equal((await S.admin.post('/api/panel/hk/audience/count', { audience: { type: 'all' } })).status, 403);
  assert.equal((await S.owner.get('/api/panel/hk/recipients?q=Ivan')).json[0].name, 'Dr Ivanov');
  assert.equal(JSON.stringify((await S.owner.get('/api/panel/hk/recipients')).json).includes('phone'), false);
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'hk.message.send'`)).rows[0].n, 2);
});

test('новая ссылка входа админа; админов нет в аккаунтах', async () => {
  const list = (await S.owner.get('/api/panel/accounts?q=')).json;
  assert.equal(list.some((a) => a.role === 'admin' || a.role === 'superadmin'), false);
  const adminId = (await S.owner.get('/api/panel/admins')).json[0].id;
  const first = await S.owner.post(`/api/panel/admins/${adminId}/relink`, { reason: 'ссылка устарела' });
  if (first.json.error === 'stepup_required') await S.owner.stepup(S.k1);
  const r = first.json.error ? await S.owner.post(`/api/panel/admins/${adminId}/relink`, { reason: 'ссылка устарела' }) : first;
  assert.equal(r.status, 200); assert.match(r.json.inviteLink, /#enroll=/);
  await S.owner.stepup(S.k1).catch(() => {});
  assert.equal((await S.owner.post(`/api/panel/admins/${S.doctor}/relink`, { reason: 'не админ' })).status, 404);
});

test('единый поиск: ФИО, ID, почта', async () => {
  const mk = await S.owner.post('/api/panel/accounts', { role: 'patient', name: 'Поисковый Тест', email: 'Find.Me@Example.com', reason: 'тест поиска' });
  if (mk.json.error === 'stepup_required') await S.owner.stepup(S.k1);
  const made = mk.json.error ? await S.owner.post('/api/panel/accounts', { role: 'patient', name: 'Поисковый Тест', email: 'Find.Me@Example.com', reason: 'тест поиска' }) : mk;
  assert.equal(made.status, 200); const id = made.json.id;
  for (const q of ['Поисковый', id, id.slice(0, 8), 'find.me@example.com']) {
    const r = await S.owner.get('/api/panel/accounts?q=' + encodeURIComponent(q));
    assert.equal(r.json.some((a) => a.id === id), true, 'accounts: ' + q);
    assert.equal((await S.owner.get('/api/panel/billing/accounts?q=' + encodeURIComponent(q))).status, 200);
    assert.equal((await S.owner.get('/api/panel/records/participants?role=patient&q=' + encodeURIComponent(q))).json.some((a) => a.id === id), true, 'participants: ' + q);
    assert.equal((await S.owner.get('/api/panel/audit?q=' + encodeURIComponent(q))).status, 200);
  }
  assert.equal((await S.owner.get('/api/panel/accounts?q=' + encodeURIComponent('+37499000000'))).json.some((a) => a.id === id), false);
});

test('своё фото админа; роль финансового админа', async () => {
  const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(40)]);
  // Своё фото админ меняет через заявку: применяется после одобрения (здесь — супер админом).
  const req1 = await S.admin.upload('/api/panel/me/avatar', png); assert.equal(req1.status, 200); assert.equal(req1.json.pending, true);
  assert.equal((await S.owner.post(`/api/panel/staff-changes/${req1.json.id}/approve`, {})).status, 200);
  const up = { json: { url: (await S.admin.get('/api/panel/me')).json.avatarUrl } };
  assert.equal((await S.admin.get(up.json.url)).status, 200);
  assert.equal((await S.admin.get('/api/panel/me')).json.avatarUrl.startsWith('/api/panel/avatar/'), true);
  assert.equal((await S.admin.upload('/api/panel/me/avatar', Buffer.from('<svg onload=1></svg>'.repeat(4)))).status, 400);
  assert.equal((await new Client(app).get(up.json.url)).status, 401);
  const roles = (await S.owner.get('/api/panel/roles')).json.roles;
  assert.deepEqual(roles.find((r) => r.name === 'Финансовый админ').permissions, ['stats']);
});

test('публичные страницы врача и медцентра', async () => {
  const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(40)]);
  const doc = S.doctor, page = { reason: 'тест страницы', nick: 'Dr.Test', bio: 'Опыт', experienceYears: 9, address: 'Ереван', hours: '9-18', languages: ['ru'], education: [{ title: 'ЕГМУ', year: 2010 }], services: [{ title: 'Приём', items: [{ name: 'Консультация', price: 15000 }] }], published: true };
  assert.equal((await new Client(app).get('/api/public/profile/dr.test')).status, 404, 'пока не опубликована');
  assert.equal((await S.admin.put(`/api/panel/profiles/${doc}/page`, page)).status, 403);
  assert.equal((await S.owner.put(`/api/panel/profiles/${doc}/page`, { ...page, nick: 'A b' })).status, 400, 'ник с пробелом');
  assert.equal((await S.owner.put(`/api/panel/profiles/${doc}/page`, page)).status, 200);
  const up = await S.owner.upload(`/api/panel/profiles/${doc}/media?kind=avatar`, png); assert.equal(up.status, 200);
  assert.equal((await S.owner.upload(`/api/panel/profiles/${doc}/media?kind=gallery`, Buffer.from('<svg onload=1></svg>'.repeat(4)))).status, 400, 'SVG не принимаем');
  const anon = new Client(app), pub = await anon.get('/api/public/profile/DR.TEST');
  assert.equal(pub.status, 200); assert.equal(pub.json.name.length > 0, true); assert.equal(pub.json.avatar, up.json.url);
  assert.equal(JSON.stringify(pub.json).includes('phone_hash'), false);
  assert.equal((await anon.get(up.json.url)).status, 200);
  // Страница /ник для мессенджеров: превью ссылки с фото и именем врача, а не логотипом платформы.
  const html = await app.inject({ method: 'GET', url: '/api/public/page/DR.TEST' });
  assert.equal(html.statusCode, 200); assert.match(html.headers['content-type'], /text\/html/);
  assert.equal(html.headers['content-security-policy'], undefined, 'политику страницы задаёт nginx');
  assert.ok(html.body.includes(`<meta property="og:image" content="https://healk.site${up.json.url}">`));
  assert.match(html.body, /<meta property="og:url" content="https:\/\/healk.site\/dr.test">/i);
  assert.match(html.body, new RegExp(`<title>${pub.json.name} · HealKap</title>`));
  assert.ok(html.body.includes('<meta property="og:description" content="Опыт">'));
  // Фото страницы убрали, есть только аватарка из приложения — превью берёт её, и она открыта без входа.
  await db.query(`INSERT INTO user_avatars(user_id, mime, data) VALUES($1, 'image/png', $2)`, [doc, png]);
  await db.query(`DELETE FROM profile_media WHERE profile_id = $1 AND kind = 'avatar'`, [doc]);
  const html2 = (await app.inject({ method: 'GET', url: '/api/public/page/dr.test' })).body;
  const og = /<meta property="og:image" content="https:\/\/healk\.site(\/api\/public\/user-avatar\/[0-9a-f-]{36}\?v=\d+)">/.exec(html2);
  assert.ok(og, 'превью — фото из приложения');
  const ua = await app.inject({ method: 'GET', url: og[1] }); assert.equal(ua.statusCode, 200); assert.equal(ua.headers['content-type'], 'image/png');
  // Сама страница показывает то же фото, что и превью, и её скрипт этот адрес принимает.
  const shown = (await anon.get('/api/public/profile/dr.test')).json.avatar; assert.equal(shown, og[1]);
  const media = /const MEDIA = \/(.+)\/i;/.exec(readFileSync(new URL('../../web/p/p.js', import.meta.url), 'utf8')); assert.ok(new RegExp(media[1]).test(shown), 'страница примет адрес фото');
  const none = await app.inject({ method: 'GET', url: '/api/public/page/nobody' });
  assert.equal(none.statusCode, 200); assert.ok(!none.body.includes('og:image'), 'чужой ник — оболочка без превью');
  assert.ok(!(await app.inject({ method: 'GET', url: '/api/public/page/%3Cscript%3E' })).body.includes('<script>alert'));
  await S.owner.put(`/api/panel/profiles/${doc}/page`, { ...page, published: false });
  assert.ok(!(await app.inject({ method: 'GET', url: '/api/public/page/dr.test' })).body.includes('og:image'), 'снятая с публикации — без превью');
  assert.equal((await app.inject({ method: 'GET', url: `/api/public/user-avatar/${doc}` })).statusCode, 404, 'без открытой страницы фото из приложения закрыто');
  assert.equal((await app.inject({ method: 'GET', url: `/api/public/user-avatar/${S.patient}` })).statusCode, 404, 'фото пациента не открывается');
  assert.equal((await anon.get('/api/public/profile/dr.test')).status, 404, 'снята с публикации');
  assert.equal((await anon.get(up.json.url)).status, 404, 'фото тоже скрыто');
});

test('фото аккаунтов в панели: список, карточка, медцентры; без права «accounts» фото закрыто', async () => {
  const png = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(40)]);
  const row = async (id) => (await S.owner.get('/api/panel/accounts')).json.find((a) => a.id === id);
  await db.query('DELETE FROM user_avatars WHERE user_id = $1', [S.patient]);
  assert.equal((await row(S.patient)).photo, null, 'нет фото — нет адреса');
  // Фото, которое пациент поставил в приложении.
  await db.query(`INSERT INTO user_avatars(user_id, mime, data) VALUES($1, 'image/png', $2)`, [S.patient, png]);
  const url = (await row(S.patient)).photo;
  assert.match(url, new RegExp(`^/accounts/${S.patient}/photo\\?v=\\d+$`));
  const img = await S.owner.get('/api/panel' + url); assert.equal(img.status, 200);
  assert.equal((await S.owner.get(`/api/panel/accounts/${S.patient}/card`)).json.avatar, url, 'в карточке то же фото');
  assert.equal((await S.owner.get(`/api/panel/accounts/${S.patient}/data`)).json.photo, url);
  // Новое фото — новый адрес, иначе кэш показал бы прежнее.
  await db.query(`UPDATE user_avatars SET updated_at = now() + interval '1 second' WHERE user_id = $1`, [S.patient]);
  assert.notEqual((await row(S.patient)).photo, url);
  // Главное фото страницы врача важнее фото из приложения.
  const pm = (await db.query(`INSERT INTO profile_media(profile_id, kind, mime, size, data) VALUES($1, 'avatar', 'image/png', $2, $3) RETURNING id`, [S.doctor, png.length, png])).rows[0].id;
  assert.equal((await row(S.doctor)).photo, `/accounts/${S.doctor}/photo?v=${pm}`);
  await db.query('DELETE FROM profile_media WHERE id = $1', [pm]);
  assert.ok((await S.owner.get('/api/panel/clinics')).json.every((c) => 'photo' in c));
  assert.equal((await S.admin.get('/api/panel' + url)).status, 403);
  assert.equal((await new Client(app).get('/api/panel' + url)).status, 401);
});

test('запись на приём: создание, перенос, отмена; все действия в журнале; чужие права не нужны', async () => {
  // Правила те же, что в приложении: врач подключён к медцентру, время из его свободных окон.
  const org = (await db.query(`INSERT INTO users(role, status, display_name) VALUES('clinic','active','Медцентр записи') RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO profiles(user_id, kind) VALUES($1,'clinic')`, [org]); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [org, S.doctor]);
  const free = (await S.admin.get(`/api/panel/records/slots?doctor=${S.doctor}`)).json.days.flatMap((d) => d.slots).map((x) => x.at);
  const startsAt = free[0], later = free.at(-1);
  const c = await S.admin.post('/api/panel/records', { doctorId: S.doctor, patientId: S.patient, startsAt, kind: 'online', service: 'Консультация', priceMinor: 150000, reason: 'по звонку' });
  assert.equal(c.status, 200);
  await db.query('UPDATE appointments SET reminded_at = now() WHERE id = $1', [c.json.id]);
  assert.equal((await S.admin.post(`/api/panel/records/${c.json.id}/reschedule`, { startsAt: later, reason: 'просьба пациента' })).status, 200);
  assert.equal((await db.query('SELECT reminded_at FROM appointments WHERE id = $1', [c.json.id])).rows[0].reminded_at, null, 'о новом времени напомним ещё раз');
  const told = async (kind) => (await db.query(`SELECT user_id, title, body FROM notifications WHERE kind = $1 AND user_id = ANY($2)`, [kind, [S.doctor, S.patient]])).rows;
  const mv = await told('appt_moved'); assert.deepEqual(mv.map((n) => n.user_id).sort(), [S.doctor, S.patient].sort()); assert.ok(mv.every((n) => n.title === 'Запись перенесена' && n.body.includes(' → ')));
  assert.equal((await S.admin.post(`/api/panel/records/${c.json.id}/cancel`, {})).status, 400, 'причина обязательна');
  assert.equal((await S.admin.post(`/api/panel/records/${c.json.id}/cancel`, { reason: 'врач заболел' })).status, 200);
  const cn = await told('appt_cancelled'); assert.deepEqual(cn.map((n) => n.user_id).sort(), [S.doctor, S.patient].sort(), 'об отмене узнают пациент и врач'); assert.ok(cn.every((n) => !n.body.includes('врач заболел')), 'причина остаётся в журнале');
  assert.equal((await S.admin.post(`/api/panel/records/${c.json.id}/cancel`, { reason: 'ещё раз' })).status, 409);
  assert.equal((await S.admin.post('/api/panel/records', { doctorId: S.patient, patientId: S.doctor, startsAt, kind: 'online', reason: 'тест' })).status, 400, 'роли перепутаны');
  const list = await S.admin.get('/api/panel/records?status=cancelled');
  assert.equal(list.json.length, 1);
  assert.equal((await S.admin.get('/api/panel/records/participants?role=doctor&q=Ivanov')).json[0].id, S.doctor);
  assert.equal(JSON.stringify(list.json).includes('phone'), false, 'телефоны в записях не отдаются');
  const a = (await db.query(`SELECT action FROM audit_log WHERE action LIKE 'record.%' ORDER BY id`)).rows.map((r) => r.action);
  assert.deepEqual(a, ['record.create', 'record.reschedule', 'record.cancel']);
});

test('роли админов: изменение роли меняет права админов; роль нельзя удалить, пока она назначена', async () => {
  const roles = await S.owner.get('/api/panel/roles');
  assert.equal(roles.json.roles.length, 3);
  const r = await S.owner.post('/api/panel/roles', { name: 'Лицензии', description: 'Проверка документов', permissions: ['licenses'], reason: 'новая роль' });
  assert.equal(r.status, 200);
  const adm = (await S.owner.get('/api/panel/admins')).json[0].id;
  assert.equal((await S.owner.patch(`/api/panel/admins/${adm}/role`, { roleId: r.json.id, reason: 'назначение' })).status, 200);
  assert.equal((await S.admin.get('/api/panel/licenses')).status, 200);
  assert.equal((await S.admin.get('/api/panel/records')).status, 403, 'старое право снято');
  assert.equal((await S.owner.put(`/api/panel/roles/${r.json.id}`, { name: 'Лицензии', permissions: ['stats'], reason: 'правка' })).status, 200);
  assert.equal((await S.admin.get('/api/panel/licenses')).status, 403);
  assert.equal((await S.admin.get('/api/panel/stats')).status, 200);
  assert.equal((await S.owner.post(`/api/panel/roles/${r.json.id}/delete`, { reason: 'тест' })).json.error, 'role_in_use');
  // Роль, которая осталась только у отозванного админа, удаляется: счётчик показывает 0, и удаление не должно мешать.
  const r2 = await S.owner.post('/api/panel/roles', { name: 'Временная', permissions: ['stats'], reason: 'тест' });
  const gone = (await db.query(`INSERT INTO users(role, status, display_name) VALUES('admin','revoked','Бывший') RETURNING id`)).rows[0].id;
  await db.query('INSERT INTO admin_profiles(user_id, permissions, role_id) VALUES($1, $2, $3)', [gone, ['stats'], r2.json.id]);
  assert.equal((await S.owner.get('/api/panel/roles')).json.roles.find((x) => x.id === r2.json.id).admins, 0);
  assert.equal((await S.owner.post(`/api/panel/roles/${r2.json.id}/delete`, { reason: 'тест' })).status, 200);
  assert.equal((await db.query('SELECT role_id FROM admin_profiles WHERE user_id = $1', [gone])).rows[0].role_id, null);
  assert.equal((await S.owner.post('/api/panel/roles', { name: 'X', permissions: ['superadmin'], reason: 'тест' })).status, 400);
});

test('тарифы услуг, акции и расчёт: архив вместо удаления, правка требует повторной проверки', async () => {
  const body = { name: 'Первичный приём', kind: 'offline', priceMinor: 120000, commissionPct: 15, vatPct: 0, reason: 'старт' };
  const t = await S.owner.post('/api/panel/tariffs', body);
  assert.equal(t.status, 200);
  const list = (await S.owner.get('/api/panel/tariffs')).json;
  assert.equal(list.tariffs[0].payout.doctor, 102000);
  assert.equal((await S.admin.get('/api/panel/tariffs')).status, 403);
  assert.equal((await S.owner.post('/api/panel/tariffs', { ...body, commissionPct: 150 })).status, 400);
  const { reason, ...noReason } = body;
  assert.equal((await S.owner.put(`/api/panel/tariffs/${t.json.id}`, { ...noReason, priceMinor: 130000 })).status, 400, 'причина обязательна');
  assert.equal((await S.owner.put(`/api/panel/tariffs/${t.json.id}`, { ...body, priceMinor: 130000, reason: 'индексация' })).status, 200);
  assert.equal((await S.owner.post('/api/panel/promos', { title: '-10%', code: 'med2024', discountPct: 10, reason: 'акция' })).status, 200);
  assert.equal((await S.owner.post('/api/panel/promos', { title: 'дубль', code: 'MED2024', discountPct: 5, reason: 'акция' })).json.error, 'code_exists');
  assert.equal((await S.owner.post(`/api/panel/tariffs/${t.json.id}/archive`, { reason: 'устарел' })).status, 200);
  assert.equal((await S.owner.get('/api/panel/tariffs')).json.tariffs.length, 0);
  assert.equal((await db.query('SELECT count(*)::int n FROM service_tariffs')).rows[0].n, 1, 'строка сохранена');
});

test('выручка: приёмы медцентров в их валюте со скидкой, валюты не складываются', async () => {
  const mk = async (login, cur) => {
    const id = (await db.query(`INSERT INTO users(role, status, display_name, login) VALUES('clinic','active',$1,$1) RETURNING id`, [login])).rows[0].id;
    await db.query(`INSERT INTO clinics(user_id, legal_name, status, currency) VALUES($1,$2,'active',$3)`, [id, login, cur]);
    return { id, pat: (await db.query(`INSERT INTO clinic_patients(clinic_id, name) VALUES($1,'Без аккаунта') RETURNING id`, [id])).rows[0].id };
  };
  const a = await mk('stat_amd', 'AMD'), b = await mk('stat_usd', 'USD');
  const add = (c, status, price, discount = 0) => db.query(`INSERT INTO appointments(doctor_id, clinic_id, clinic_patient_id, starts_at, kind, status, clinic_price, clinic_discount) VALUES($1,$2,$3,now() - interval '1 day','offline',$4,$5,$6)`, [S.doctor, c.id, c.pat, status, price, discount]);
  await add(a, 'done', 1000000, 200000); await add(a, 'done', 400000); await add(a, 'done', 0); await add(a, 'confirmed', 9900000);
  await add(b, 'done', 5050);
  const st = (await S.owner.get('/api/panel/stats?period=month')).json;
  assert.deepEqual(st.money, [{ currency: 'USD', revenueMinor: 5050, avgMinor: 5050, n: 1 }, { currency: 'AMD', revenueMinor: 1200000, avgMinor: 600000, n: 2 }], 'валюта платформы первой, без цены в средний чек не входит');
  const csv = await app.inject({ method: 'GET', url: '/api/panel/stats/report', headers: { cookie: `hk_panel=${S.owner.jar.hk_panel}`, 'x-hk-csrf': '1' } });
  assert.match(csv.body, /;done;800000;AMD;/); assert.match(csv.body, /;done;5050;USD;/);
  // Цена, указанная в панели, у записи медцентра без своей цены: в рублях, как её показывает панель. Своя цена медцентра важнее.
  const panel = (price) => db.query(`INSERT INTO appointments(doctor_id, clinic_id, clinic_patient_id, starts_at, kind, status, clinic_price, price_minor) VALUES($1,$2,$3,now() - interval '1 day','offline','done',$4,1234500)`, [S.doctor, a.id, a.pat, price]);
  await panel(0); await panel(100000);
  const st2 = (await S.owner.get('/api/panel/stats?period=month')).json.money;
  assert.deepEqual(st2.find((m) => m.currency === 'RUB'), { currency: 'RUB', revenueMinor: 1234500, avgMinor: 1234500, n: 1 });
  assert.equal(st2.find((m) => m.currency === 'AMD').revenueMinor, 1300000);
  await db.query('DELETE FROM appointments WHERE clinic_id = ANY($1)', [[a.id, b.id]]);
});

test('статистика и лицензии', async () => {
  await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, kind, status, price_minor) VALUES($1,$2,now() - interval '1 day','online','done',360000),($1,$2,now() - interval '2 day','offline','done',360000)`, [S.doctor, S.patient]);
  const st = (await S.owner.get('/api/panel/stats?period=month')).json;
  assert.equal(st.consultations, 2); assert.equal(st.online, 1); assert.deepEqual(st.money, [{ currency: 'RUB', revenueMinor: 720000, avgMinor: 360000, n: 2 }]);
  assert.equal(st.avgCheckMinor, undefined, 'общей суммы без валюты нет');
  const csv = await app.inject({ method: 'GET', url: '/api/panel/stats/report', headers: { cookie: `hk_panel=${S.owner.jar.hk_panel}`, 'x-hk-csrf': '1' } });
  assert.equal(csv.statusCode, 200);
  const l = await S.owner.post('/api/panel/licenses', { holderName: 'Клиника А', docType: 'Медицинская лицензия', number: '123', validUntil: '2020-01-01' });
  assert.equal((await S.owner.post(`/api/panel/licenses/${l.json.id}/review`, { decision: 'approve', reason: 'проверено' })).status, 200);
  assert.equal((await S.owner.get('/api/panel/licenses?status=expired')).json.length, 1, 'просроченная считается истёкшей');
});

test('блокировка аккаунта завершает его сеансы; админов и владельца так заблокировать нельзя', async () => {
  const cl = new Client(app); await cl.post('/api/app/auth/sms/verify', { phone: '+37499000012', code: '123456' });
  assert.equal((await cl.get('/api/app/me/entitlements')).status, 200);
  assert.equal((await S.owner.post(`/api/panel/accounts/${S.patient}/block`, { reason: 'жалобы' })).status, 200);
  assert.equal((await cl.get('/api/app/me/entitlements')).status, 401);
  assert.equal((await new Client(app).post('/api/app/auth/sms/verify', { phone: '+37499000012', code: '123456' })).status, 403);
  const adm = (await S.owner.get('/api/panel/admins')).json[0].id;
  assert.equal((await S.owner.post(`/api/panel/accounts/${adm}/block`, { reason: 'тест' })).status, 404);
  assert.equal((await S.owner.post(`/api/panel/accounts/${S.patient}/unblock`, { reason: 'разобрались' })).status, 200);
});

test('откат настроек на дату: возвращает настройки, не трогает данные; журнал фильтруется и выгружается', async () => {
  const before = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 30));
  await S.owner.stepup(S.k1);
  assert.equal((await S.owner.put('/api/panel/settings/disabled-features', { features: ['booking'], reason: 'сбой' })).status, 200);
  assert.equal((await S.owner.get(`/api/panel/emergency/rollback/preview?at=${before}`)).json.changes.length, 1);
  assert.equal((await S.owner.post('/api/panel/emergency/rollback', { at: before, reason: 'откат' })).status, 400, 'нужно подтверждение');
  assert.equal((await S.owner.post('/api/panel/emergency/rollback', { at: before, confirm: true, reason: 'откат' })).json.changed, 1);
  assert.deepEqual((await db.query(`SELECT value FROM platform_settings WHERE key='disabled_features'`)).rows[0].value, []);
  assert.equal((await db.query('SELECT count(*)::int n FROM users')).rows[0].n >= 3, true);
  await assert.rejects(() => db.query('DELETE FROM settings_history'));
  const ch = (await S.owner.get('/api/panel/audit?group=changes&limit=200')).json;
  assert.ok(ch.length && ch.every((r) => /^(settings|plan|subscription|admin|role|tariff|promo|account|record|license|maintenance|broadcast|announcement|emergency)/.test(r.action)));
  assert.ok((await S.owner.get('/api/panel/audit?q=emergency')).json.length >= 1);
  const ex = await app.inject({ method: 'GET', url: '/api/panel/audit/export', headers: { cookie: `hk_panel=${S.owner.jar.hk_panel}` } });
  assert.equal(ex.statusCode, 200); assert.match(ex.headers['content-type'], /csv/);
  assert.equal((await S.owner.get('/api/panel/audit/verify')).json.intact, true);
  assert.equal((await S.owner.get('/api/panel/emergency/log')).status, 200);
});

test('журнал владельца: фильтры по дате, кто и результат, счётчик, выгрузка CSV с BOM и JSON', async () => {
  const get = (u) => S.owner.get('/api/panel/audit' + u);
  const all = (await get('?limit=200')).json;
  assert.ok(all.length > 0 && all.every((r) => 'actor_name' in r));
  const total = (await get('/count')).json.total;
  assert.ok(total >= all.length);
  const future = new Date(Date.now() + 86400e3).toISOString();
  assert.equal((await get('?from=' + encodeURIComponent(future))).json.length, 0, 'с будущей даты — пусто');
  assert.equal((await get('/count?to=' + encodeURIComponent(future))).json.total, total);
  assert.equal((await get('?from=not-a-date')).status, 400);
  assert.ok((await get('?who=owner&limit=200')).json.every((r) => r.actor_role === 'superadmin' && r.actor_name === 'GARANT'), 'владелец подписан GARANT');
  assert.ok((await get('?who=system&limit=200')).json.every((r) => r.actor_role === null));
  assert.ok((await get('?result=denied&limit=200')).json.every((r) => r.result === 'denied'));
  assert.equal((await get('?q=' + encodeURIComponent("%' OR 1=1 --"))).status, 200);
  const cookie = `hk_panel=${S.owner.jar.hk_panel}`;
  const csv = await app.inject({ method: 'GET', url: '/api/panel/audit/export?who=owner', headers: { cookie } });
  assert.equal(csv.statusCode, 200);
  assert.ok(csv.body.startsWith('﻿№;время (UTC);кто;роль'));
  assert.match(csv.headers['content-disposition'], /healkap-audit-.*\.csv/);
  const json = await app.inject({ method: 'GET', url: '/api/panel/audit/export?format=json&group=errors', headers: { cookie } });
  const body = JSON.parse(json.body);
  assert.equal(json.statusCode, 200); assert.ok(Array.isArray(body.rows)); assert.ok(body.rows.every((r) => r.result !== 'ok'));
  assert.equal((await get('?q=audit.export&limit=5')).json[0].action, 'audit.export', 'выгрузка сама записывается в журнал');
});
