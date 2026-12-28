// Регистрация врачей и медцентров с проверкой модератором и капча при любой регистрации.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom, solveCaptcha } from './helpers.js';
import { makeCaptcha } from '../src/captcha.js';
import { requestEmail, encryptOldRequestEmails } from '../src/request-email.js';
import { emailOf } from '../src/mail-notify.js';
import { upsertChange } from '../src/routes/profile-changes.js';

let app, db;
const S = {};
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  S.k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, S.k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(S.k1); await S.owner.stepup(S.k1);
  for (const [name, perms] of [['mod', ['verify_review']], ['rec', ['records']]]) {
    const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin ' + name, permissions: perms });
    const k = new Authenticator(); S[name] = new Client(app);
    await S[name].enroll(tokenFrom(inv.json.inviteLink), k); await S[name].login(k);
  }
});
after(async () => { await app.close(); await db.end(); });

const base = { password: 'Secret12', city: 'Ереван' };   // телефона у пациентов и врачей нет
const doctor = (over = {}) => ({ ...base, role: 'doctor', login: 'dr_house', email: 'dr@example.com', last: 'House', first: 'Greg', mid: '', specialty: 'Терапевт', experience: 12, license: 'AM-123', about: 'Терапия', birth: '1980-04-02', ...over });
// Заявка медцентра, поданная до того, как самостоятельную регистрацию закрыли: её по-прежнему можно рассмотреть.
async function oldClinicRequest() {
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ login: 'med_city', email: 'clinic@example.com' }))).json.pending, true);
  const { id } = (await db.query(`UPDATE users SET role = 'clinic', display_name = 'Мед Сити', birth = NULL WHERE login = 'med_city' RETURNING id`)).rows[0];
  await db.query(`UPDATE profiles SET kind = 'clinic', specialty = '', address = 'Абовяна 1' WHERE user_id = $1`, [id]);
  await db.query(`UPDATE registration_requests SET role = 'clinic' WHERE user_id = $1`, [id]);
}

test('капча: картинка PNG, без неё и с неверным ответом регистрации нет, каждая картинка — одна попытка', async () => {
  const { text, png } = makeCaptcha();
  assert.match(text, /^[A-Z0-9]{5}$/); assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const r = await app.inject({ method: 'GET', url: '/api/app/auth/captcha' });
  assert.equal(r.statusCode, 200); assert.match(r.json().image, /^data:image\/png;base64,/); assert.equal(r.headers['cache-control'], 'no-store');
  assert.ok(!JSON.stringify(r.json()).includes((await db.query('SELECT answer_hash FROM captchas WHERE id = $1', [r.json().id])).rows[0].answer_hash), 'ответ не отдаётся');

  const form = { login: 'cap_user', password: 'Secret12', last: 'Cap', first: 'User', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: 'cap@example.com', phone: '+37477500001' };
  assert.equal((await new Client(app).post('/api/app/auth/register', { ...form, noCaptcha: true })).json.error, 'captcha_required');
  const cap = await solveCaptcha(app);
  assert.equal((await new Client(app).post('/api/app/auth/register', { ...form, captchaId: cap.captchaId, captchaAnswer: 'WRONG' })).json.error, 'captcha_failed');
  assert.equal((await new Client(app).post('/api/app/auth/register', { ...form, ...cap })).json.error, 'captcha_failed', 'после неудачной попытки картинка уже не действует');
  const ok = await solveCaptcha(app);
  assert.equal((await new Client(app).post('/api/app/auth/register', { ...form, captchaId: ok.captchaId, captchaAnswer: ' test ' })).status, 200, 'регистр и пробелы не важны');
  assert.equal((await db.query('SELECT count(*)::int n FROM captchas WHERE id = $1', [ok.captchaId])).rows[0].n, 0, 'решённая капча удалена');
  // SMS-вход нового пользователя тоже с капчей; уже зарегистрированному капча не нужна
  assert.equal((await new Client(app).post('/api/app/auth/sms/verify', { phone: '+37499555099', code: '123456', noCaptcha: true })).json.error, 'captcha_required');
  assert.equal((await new Client(app).post('/api/app/auth/sms/verify', { phone: '+37499555099', code: '123456' })).status, 200);
  assert.equal((await new Client(app).post('/api/app/auth/sms/verify', { phone: '+37499555099', code: '123456', noCaptcha: true })).status, 200);
  assert.equal((await new Client(app).req('POST', '/api/app/auth/sms/verify', { phone: '+37499555098', code: '123456', role: 'doctor' })).status, 400, 'врачом через SMS не стать');
});

test('врач: заявка на проверке, войти нельзя; одобрение открывает вход', async () => {
  const r = await new Client(app).post('/api/app/auth/register', doctor());
  assert.equal(r.status, 200); assert.equal(r.json.pending, true); assert.equal(r.json.me, undefined, 'сеанса нет');
  const u = (await db.query(`SELECT id, role, status, display_name, birth FROM users WHERE login = 'dr_house'`)).rows[0];
  assert.deepEqual([u.role, u.status, u.display_name, new Date(u.birth).getFullYear()], ['doctor', 'pending', 'House Greg', 1980]);
  const p = (await db.query('SELECT kind, specialty, experience_years FROM profiles WHERE user_id = $1', [u.id])).rows[0];
  assert.deepEqual(p, { kind: 'doctor', specialty: 'Терапевт', experience_years: 12 });

  const l = await new Client(app).post('/api/app/auth/login', { login: 'dr_house', password: 'Secret12' });
  assert.equal(l.status, 403); assert.equal(l.json.error, 'pending_review');
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ email: 'x@example.com' }))).json.error, 'login_taken');
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ login: 'dr_nospec', email: 'y@example.com', specialty: '' }))).status, 400, 'специальность обязательна');
  const young = new Date(); young.setFullYear(young.getFullYear() - 17);
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ login: 'dr_young', email: 'yo@example.com', birth: young.toISOString().slice(0, 10) }))).json.error, 'bad_birth_doctor', 'врач — только с 18 лет');
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ login: 'dr_nobirth', email: 'nb@example.com', birth: undefined }))).status, 400, 'дата рождения врача обязательна');

  // Счётчики и список у модератора; админ без права проверки не видит
  assert.equal((await S.owner.get('/api/panel/dashboard')).json.pendingRegistrations, 1);
  assert.equal((await S.mod.get('/api/panel/dashboard')).json.queue.registrations, 1);
  assert.equal((await S.rec.get('/api/panel/registrations')).status, 403);
  const list = (await S.mod.get('/api/panel/registrations?status=pending')).json;
  assert.equal(list.length, 1);
  assert.equal(list[0].id, u.id); assert.equal(list[0].login, 'dr_house');
  assert.deepEqual(list[0].data, { name: 'House Greg', city: 'Yerevan', email: 'dr@example.com', birth: '1980-04-02', license: 'AM-123', about: 'Терапия', specialty: 'Терапевт', experience: 12 });

  // В базе почта анкеты только зашифрована; чужая заявка этим шифром не откроется
  const raw = (await db.query('SELECT data FROM registration_requests WHERE user_id = $1', [u.id])).rows[0].data;
  assert.ok(!JSON.stringify(raw).includes('dr@example.com')); assert.match(raw.email, /^s1\./);
  assert.equal(requestEmail(app.cfg, u.id, raw.email), 'dr@example.com');
  assert.equal(requestEmail(app.cfg, '00000000-0000-0000-0000-000000000000', raw.email), null);
  assert.equal((await S.mod.post(`/api/panel/registrations/${u.id}/approve`, {})).status, 200);
  assert.equal((await S.mod.post(`/api/panel/registrations/${u.id}/approve`, {})).status, 404, 'повторно не одобряется');
  const ok = await new Client(app).post('/api/app/auth/login', { login: 'dr_house', password: 'Secret12' });
  assert.equal(ok.status, 200); assert.equal(ok.json.me.role, 'doctor');
  const a = (await db.query(`SELECT action, target_id FROM audit_log WHERE action = 'registration.approve'`)).rows;
  assert.equal(a.length, 1); assert.equal(a[0].target_id, u.id);
  assert.equal((await S.owner.get('/api/panel/dashboard')).json.pendingRegistrations, 0);
});

test('медцентр: отказ с причиной, человек видит причину при входе; владелец может одобрить позже', async () => {
  const no = await new Client(app).post('/api/app/auth/register', { ...base, role: 'clinic', login: 'med_city', email: 'clinic@example.com' });
  assert.deepEqual([no.status, no.json.error], [403, 'clinic_by_healkap'], 'медцентр создаёт только HealKap');
  await oldClinicRequest();
  const u = (await db.query(`SELECT id, role, display_name FROM users WHERE login = 'med_city'`)).rows[0];
  assert.deepEqual([u.role, u.display_name], ['clinic', 'Мед Сити']);
  assert.equal((await db.query('SELECT address FROM profiles WHERE user_id = $1', [u.id])).rows[0].address, 'Абовяна 1');
  assert.equal((await S.mod.post(`/api/panel/registrations/${u.id}/reject`, {})).status, 400, 'без причины нельзя');
  assert.equal((await S.mod.post(`/api/panel/registrations/${u.id}/reject`, { reason: 'Нет лицензии' })).status, 200);
  const l = await new Client(app).post('/api/app/auth/login', { login: 'med_city', password: 'Secret12' });
  assert.equal(l.status, 403); assert.equal(l.json.error, 'registration_rejected'); assert.equal(l.json.note, 'Нет лицензии');
  assert.equal((await S.mod.get('/api/panel/registrations?status=rejected')).json.length, 1);
  assert.equal((await S.owner.post(`/api/panel/registrations/${u.id}/approve`, { reason: 'Лицензию прислали' })).status, 200);
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: 'med_city', password: 'Secret12' })).status, 200);
});

test('проверка ника при вводе: свободен / занят, без учёта регистра', async () => {
  const q = async (l) => (await app.inject({ method: 'GET', url: '/api/app/auth/login-available?login=' + encodeURIComponent(l) }));
  assert.equal((await q('dr_house')).json().available, false);
  assert.equal((await q('DR_House')).json().available, false, 'регистр не важен');
  assert.equal((await q('free_nick')).json().available, true);
  assert.deepEqual((await q('admin')).json(), { available: false, reason: 'reserved' }, 'служебные слова заняты');
  assert.equal((await new Client(app).post('/api/app/auth/register', { login: 'admin', password: 'Secret12', last: 'A', first: 'B', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: 'adm@example.com', phone: '+37477500002' })).json.error, 'login_reserved');
});

test('ник — это логин: адрес страницы врача совпадает с логином и не меняется в панели', async () => {
  const q = async (l) => (await app.inject({ method: 'GET', url: '/api/app/auth/login-available?login=' + encodeURIComponent(l) }));
  const id = (await db.query(`SELECT id FROM users WHERE login = 'dr_house'`)).rows[0].id;
  assert.equal((await db.query('SELECT nick FROM profiles WHERE user_id = $1', [id])).rows[0].nick, 'dr_house', 'ник страницы = логин сразу при регистрации');
  const page = (await S.owner.get(`/api/panel/profiles/${id}/page`)).json;
  assert.equal(page.login, 'dr_house'); assert.equal(page.nick, 'dr_house');
  const put = await S.owner.put(`/api/panel/profiles/${id}/page`, { reason: 'правка', nick: 'other_nick', bio: '', address: '', publicPhone: '', hours: '', languages: [], education: [], services: [], published: true });
  assert.equal(put.status, 200);
  assert.equal((await db.query('SELECT nick, published FROM profiles WHERE user_id = $1', [id])).rows[0].nick, 'dr_house', 'другой ник не ставится');
  assert.equal((await app.inject({ method: 'GET', url: '/api/public/profile/dr_house' })).statusCode, 200, 'страница открывается по логину');
  // ник, заданный вручную у аккаунта без логина, тоже нельзя взять логином
  await db.query(`UPDATE profiles SET nick = 'manual_nick' WHERE user_id = (SELECT id FROM users WHERE login = 'med_city')`);
  assert.equal((await app.inject({ method: 'GET', url: '/api/app/auth/login-available?login=manual_nick' })).json().available, false);
  assert.equal((await q('a.b')).statusCode, 400, 'неверный формат не проверяется');
  assert.equal((await q('ab')).statusCode, 400);
});

test('пациент по-прежнему входит сразу после регистрации', async () => {
  const c = new Client(app);
  const r = await c.post('/api/app/auth/register', { role: 'patient', login: 'pat_one', password: 'Secret12', last: 'Pat', first: 'One', birth: '1995-02-03', sex: 'Женский', city: 'Ереван', email: 'pat1@example.com', phone: '+37477500003' });
  assert.equal(r.status, 200); assert.equal(r.json.me.role, 'patient');
  assert.equal((await c.get('/api/app/me')).status, 200);
});

test('поиск в приложении: одобренные врачи и медцентры видны, заявки на проверке — нет', async () => {
  const pat = new Client(app);
  await pat.post('/api/app/auth/login', { login: 'pat_one', password: 'Secret12' });
  assert.equal((await new Client(app).get('/api/app/directory')).status, 401, 'только для вошедших');
  // ещё одна заявка, пока не одобренная
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ login: 'dr_wait', email: 'wait@example.com' }))).json.pending, true);
  const list = (await pat.get('/api/app/directory')).json;
  const by = Object.fromEntries(list.map((x) => [x.nick === 'manual_nick' ? 'med_city' : x.nick, x]));   // у медцентра ник поменян в тесте выше
  assert.ok(by.dr_house, 'одобренный врач в списке'); assert.ok(by.med_city, 'одобренный медцентр в списке');
  assert.ok(!by.dr_wait, 'заявка на проверке не видна');
  assert.equal(by.dr_house.kind, 'doctor'); assert.equal(by.dr_house.specialty, 'Терапевт'); assert.equal(by.dr_house.name, 'House Greg');
  assert.equal(by.dr_house.reviews, 0); assert.equal(by.dr_house.verified, false); assert.equal(by.dr_house.plan, 'free');
  assert.equal(by.med_city.kind, 'clinic'); assert.deepEqual(by.med_city.staff, []);
  assert.ok(!('login' in by.dr_house) && !('email' in by.dr_house), 'логин и почта не отдаются');
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ login: 'dr_tag', email: 'tag@example.com', specialty: '<b>x</b>' }))).status, 400, 'разметка в специальности не принимается');
  assert.equal((await new Client(app).post('/api/app/auth/register', doctor({ login: 'dr_city', email: 'city@example.com', city: '<img src=x>' }))).status, 400, 'разметка в городе не принимается');
});

test('данные врача меняются только через модерацию; дату рождения изменить нельзя', async () => {
  const D = new Client(app); assert.equal((await D.post('/api/app/auth/login', { login: 'dr_house', password: 'Secret12' })).status, 200);
  const id = (await db.query(`SELECT id FROM users WHERE login = 'dr_house'`)).rows[0].id;
  assert.equal((await D.post('/api/app/me/profile-change', { birth: '1999-01-01' })).json.error, 'birth_locked');
  const r = await D.post('/api/app/me/profile-change', { name: 'House Gregory', city: 'Гюмри' });
  assert.equal(r.status, 200); assert.equal(r.json.request.status, 'pending');
  assert.equal((await D.get('/api/app/me')).json.name, 'House Greg', 'до одобрения имя прежнее');
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0300050001ff0ad1a3b50000000049454e44ae426082', 'hex');
  assert.equal((await D.upload('/api/app/me/avatar', PNG)).json.pending, true);
  const list = (await S.owner.get('/api/panel/profile-changes')).json;
  const req = list.find((x) => x.user_id === id);
  assert.deepEqual([req.data.name, req.data.city, req.has_photo], ['House Gregory', 'Gyumri', true], 'фото и данные — в одной заявке');
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${req.id}/approve`, {})).status, 200);
  const me = (await D.get('/api/app/me')).json;
  assert.deepEqual([me.name, me.city, me.birth], ['House Gregory', 'Gyumri', '1980-04-02']);
  assert.match(me.photo, /user-avatar/);
  // отклонение с причиной
  await D.post('/api/app/me/profile-change', { city: 'Ванадзор' });
  const r2 = (await S.owner.get('/api/panel/profile-changes')).json.find((x) => x.user_id === id);
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${r2.id}/reject`, {})).status, 400, 'нужна причина');
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${r2.id}/reject`, { reason: 'Город не подтверждён' })).status, 200);
  const st = (await D.get('/api/app/me/profile-change')).json.request;
  assert.deepEqual([st.status, st.note], ['rejected', 'Город не подтверждён']);
  assert.equal((await D.get('/api/app/me')).json.city, 'Gyumri');
  const nt = (await D.get('/api/app/notifications')).json.items;
  assert.deepEqual(nt.map((n) => n.kind), ['profile_rejected', 'profile_approved', 'registration_approved'], 'решения модерации приходят в уведомления');
  assert.equal(nt[0].body, 'Причина: Город не подтверждён');
  // колокольчик панели: заявка на регистрацию ждёт решения
  const inbox = (await S.owner.get('/api/panel/inbox')).json;
  assert.ok(inbox.items.some((x) => x.page === 'moderation' && x.sub === 'registrations'), 'новые регистрации в колокольчике панели');
  const pat = new Client(app); await pat.post('/api/app/auth/login', { login: 'pat_one', password: 'Secret12' });
  // пациент тоже меняет данные только через модерацию; дату рождения — никогда
  assert.equal((await pat.post('/api/app/me/profile-change', { birth: '1990-01-01' })).json.error, 'birth_locked');
  const pr = await pat.post('/api/app/me/profile-change', { name: 'Petrosyan Aram New', sex: 'Мужской' });
  assert.equal(pr.status, 200); assert.equal(pr.json.pending, true);
  assert.notEqual((await pat.get('/api/app/me')).json.name, 'Petrosyan Aram New', 'до одобрения имя прежнее');
  const preq = (await S.owner.get('/api/panel/profile-changes')).json.find((x) => x.role === 'patient');
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${preq.id}/approve`, {})).status, 200);
  assert.equal((await pat.get('/api/app/me')).json.name, 'Petrosyan Aram New', 'после одобрения имя новое');
  assert.equal((await D.post('/api/app/me/profile-change', { sex: 'Мужской' })).json.error, 'sex_patient_only');
  assert.equal((await pat.get('/api/app/me/education')).status, 403);
  // логин через модерацию: занятый не принимается, свободный — после одобрения; страница врача по новому адресу
  assert.equal((await D.post('/api/app/me/profile-change', { login: 'pat_one' })).json.error, 'login_taken');
  assert.equal((await D.post('/api/app/me/profile-change', { login: 'dr_house_new' })).status, 200);
  const lreq = (await S.owner.get('/api/panel/profile-changes')).json.find((x) => x.user_id === id);
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${lreq.id}/approve`, {})).status, 200);
  assert.equal((await D.get('/api/app/me')).json.login, 'dr_house_new');
  assert.equal((await db.query('SELECT nick FROM profiles WHERE user_id = $1', [id])).rows[0].nick, 'dr_house_new', 'страница переехала на новый ник');
  assert.deepEqual((await D.get('/api/app/me/education')).json, { education: [], verified: false });
});

test('владелец и админ с правом «Аккаунты» меняют данные аккаунта сразу, без модерации, кроме ника', async () => {
  const pat = new Client(app);
  await pat.post('/api/app/auth/register', { login: 'pat_edit', password: 'Secret12', last: 'Sargsyan', first: 'Ani', mid: '', birth: '1995-03-04', sex: 'Женский', city: 'Ереван', email: 'ani@example.com' });
  const id = (await db.query(`SELECT id FROM users WHERE login = 'pat_edit'`)).rows[0].id;
  assert.equal((await S.owner.post(`/api/panel/accounts/${id}/edit`, { name: 'X Y' })).status, 400, 'нужна причина');
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0300050001ff0ad1a3b50000000049454e44ae426082', 'hex');
  const png = 'data:image/png;base64,' + PNG.toString('base64');
  const r = await S.owner.post(`/api/panel/accounts/${id}/edit`, { name: 'Sargsyan Anna', birth: '1994-02-03', sex: 'Женский', city: 'Гюмри', email: 'anna@example.com', photo: png, reason: 'Исправление по документам' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const me = (await pat.get('/api/app/me')).json;
  assert.equal(me.name, 'Sargsyan Anna'); assert.equal(me.birth, '1994-02-03'); assert.equal(me.city, 'Gyumri'); assert.match(me.photo, /user-avatar/);
  const d = (await S.owner.get(`/api/panel/accounts/${id}/data`)).json;
  assert.equal(d.birth, '1994-02-03'); assert.equal(d.has_email, true); assert.ok(d.photo);
  assert.equal((await S.owner.post(`/api/panel/accounts/${id}/edit`, { birth: '2999-01-01', reason: 'Проверка даты' })).json.error, 'bad_birth');
  assert.equal((await S.owner.post(`/api/panel/accounts/${id}/edit`, { removePhoto: true, reason: 'Фото не по правилам' })).status, 400, 'удалить фото нельзя');
  // маска почты как у Apple; телефона у аккаунтов нет, задать его нельзя
  assert.equal(d.email_mask, 'a***a@example.com');
  assert.equal((await S.owner.post(`/api/panel/accounts/${id}/edit`, { phone: '+37499123409', reason: 'Новый номер' })).status, 400, 'телефона у аккаунтов нет');
  const me2 = (await pat.get('/api/app/me')).json;
  assert.equal(me2.phoneMask, null); assert.equal(me2.emailMask, 'a***a@example.com');
  // логин (ник) администрация не меняет: поле отклоняется, ник прежний
  assert.equal((await S.owner.post(`/api/panel/accounts/${id}/edit`, { login: 'anna_s', reason: 'Смена логина' })).status, 400);
  assert.equal((await pat.get('/api/app/me')).json.login, 'pat_edit');
  assert.equal((await new Client(app).post(`/api/panel/accounts/${id}/edit`, { name: 'Hack Er', reason: 'нет доступа' })).status, 401);
});

test('врач меняет основную специальность и добавляет дополнительные — через модерацию', async () => {
  const D = new Client(app); D.ip = '10.36.0.1'; assert.equal((await D.post('/api/app/auth/login', { login: 'dr_house_new', password: 'Secret12' })).status, 200);
  const id = (await db.query(`SELECT id FROM users WHERE login = 'dr_house_new'`)).rows[0].id;
  await D.post('/api/app/me/profile-change/cancel', {});
  const cur = (await D.get('/api/app/me/specialties')).json;
  assert.deepEqual(cur.specialties, ['Терапевт']); assert.ok(cur.catalog.includes('Кардиолог'));
  assert.equal((await D.post('/api/app/me/profile-change', { specialties: ['Знахарь'] })).json.error, 'bad_specialty', 'только из справочника');
  assert.equal((await D.post('/api/app/me/profile-change', { specialties: ['Терапевт'] })).json.error, 'nothing_to_change');
  const r = await D.post('/api/app/me/profile-change', { specialties: ['Кардиолог', 'Терапевт'] });
  assert.equal(r.status, 200); assert.deepEqual(r.json.request.data.specialties, ['Кардиолог', 'Терапевт']);
  assert.deepEqual((await D.get('/api/app/me/specialties')).json.specialties, ['Терапевт'], 'до одобрения — прежние');
  const req = (await S.owner.get('/api/panel/profile-changes')).json.find((x) => x.user_id === id);
  assert.deepEqual(req.specialties, ['Терапевт'], 'модератор видит текущие специальности');
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${req.id}/approve`, {})).status, 200);
  assert.deepEqual((await D.get('/api/app/me/specialties')).json.specialties, ['Кардиолог', 'Терапевт']);
  const pat = new Client(app); await pat.post('/api/app/auth/login', { login: 'pat_edit', password: 'Secret12' });
  const doc = (await pat.get('/api/app/directory')).json.find((x) => x.id === id);
  assert.deepEqual([doc.specialty, doc.specialtiesExtra], ['Кардиолог', ['Терапевт']]);
  const P = new Client(app); P.ip = '10.36.0.2'; await P.post('/api/app/auth/login', { login: 'pat_edit', password: 'Secret12' });
  assert.equal((await P.get('/api/app/me/specialties')).status, 403, 'только для врачей');
  assert.equal((await P.post('/api/app/me/profile-change', { specialties: ['Кардиолог'] })).json.error, 'doctor_only');
});

test('телефона у пациентов и врачей нет, почта обязательна; у медцентра номер для связи на его странице', async () => {
  const pat = (over) => ({ login: 'no_phone', password: 'Secret12', last: 'No', first: 'Phone', mid: '', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: 'nophone@example.com', ...over });
  assert.equal((await new Client(app).post('/api/app/auth/register', pat({ email: undefined }))).status, 400, 'пациент без почты');
  // старое приложение ещё присылает телефон: принимается, но не сохраняется
  assert.equal((await new Client(app).post('/api/app/auth/register', pat({ phone: '+37477700001' }))).status, 200);
  const row = (await db.query(`SELECT phone_hash, phone_enc, phone_mask FROM users WHERE login = 'no_phone'`)).rows[0];
  assert.deepEqual(row, { phone_hash: null, phone_enc: null, phone_mask: null }, 'телефон пациента не сохранён');
  // панель: почта обязательна у всех, телефон только номер для связи медцентра
  for (const role of ['patient', 'doctor', 'clinic']) {
    assert.equal((await S.owner.post('/api/panel/accounts', { role, name: 'Без Почты', reason: 'Проверка' })).status, 400, role + ' без почты');
    assert.equal((await S.owner.post('/api/panel/accounts', { role, name: 'Без Телефона', email: `np_${role}@example.com`, reason: 'Проверка' })).status, 200, role + ' без телефона');
  }
  assert.equal((await S.owner.post('/api/panel/accounts', { role: 'doctor', name: 'Врач С Номером', phone: '+37477700011', email: 'dtel@example.com', reason: 'Проверка' })).json.error, 'phone_clinic_only');
  const cl = (await S.owner.post('/api/panel/accounts', { role: 'clinic', name: 'Центр С Номером', phone: '+37477700012', email: 'ctel@example.com', reason: 'Проверка' })).json.id;
  assert.equal((await db.query('SELECT public_phone FROM profiles WHERE user_id = $1', [cl])).rows[0].public_phone, '+37477700012');
  assert.equal((await S.owner.post('/api/panel/accounts', { role: 'patient', name: 'Та Же Почта', email: 'NP_patient@example.com', reason: 'Проверка' })).json.error, 'email_taken');
});

test('профиль в приложении: услуги с ценами и галерея видны вошедшему, у пустого профиля отметок нет', async () => {
  const pat = new Client(app); await pat.post('/api/app/auth/login', { login: 'pat_one', password: 'Secret12' });
  const row = async () => (await pat.get('/api/app/directory')).json.find((x) => x.kind === 'doctor');
  const doc = await row();
  const before = (await db.query('SELECT services FROM profiles WHERE user_id = $1', [doc.id])).rows[0].services;
  await db.query(`UPDATE profiles SET services = '[]' WHERE user_id = $1`, [doc.id]);
  assert.equal((await row()).hasServices, false); assert.equal((await row()).hasGallery, false);
  const services = [{ title: 'Приём', items: [{ name: 'Консультация', note: '45 минут', price: 15000 }] }];
  await db.query('UPDATE profiles SET services = $2 WHERE user_id = $1', [doc.id, JSON.stringify(services)]);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const id = (await db.query(`INSERT INTO profile_media(profile_id, kind, mime, size, data) VALUES($1, 'gallery', 'image/png', $2, $3) RETURNING id`, [doc.id, png.length, png])).rows[0].id;
  assert.equal((await row()).hasServices, true); assert.equal((await row()).hasGallery, true);
  const page = await pat.get(`/api/app/profiles/${doc.id}/page`);
  assert.equal(page.status, 200); assert.deepEqual(page.json, { services, gallery: [`/api/app/profile-media/${id}`] });
  assert.equal((await pat.get(page.json.gallery[0])).status, 200);
  assert.equal((await new Client(app).get(`/api/app/profiles/${doc.id}/page`)).status, 401, 'только для вошедших');
  assert.equal((await pat.get(`/api/app/profiles/${(await pat.get('/api/app/me')).json.id}/page`)).status, 404, 'у пациента страницы нет');
  await db.query('DELETE FROM profile_media WHERE id = $1', [id]); await db.query('UPDATE profiles SET services = $2 WHERE user_id = $1', [doc.id, JSON.stringify(before)]);
});

test('почта в заявках: в базе только шифр, старые записи шифруются при запуске, человек и модератор видят адрес', async () => {
  const { id, login } = (await db.query(`SELECT u.id, u.login FROM users u JOIN registration_requests r ON r.user_id = u.id WHERE r.data->>'license' = 'AM-123' AND u.role = 'doctor' AND u.status = 'active'`)).rows[0];
  const D = new Client(app); assert.equal((await D.post('/api/app/auth/login', { login, password: 'Secret12' })).status, 200);
  const raw = async () => (await db.query(`SELECT id, data FROM profile_change_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [id])).rows[0];
  const r = await D.post('/api/app/me/profile-change', { email: 'New.House@example.com' });
  assert.equal(r.json.request.data.email, 'New.House@example.com', 'человек видит свой новый адрес');
  assert.match((await raw()).data.email, /^s1\./);
  await upsertChange(db, id, { city: 'Гюмри' });   // дополнение заявки почту не портит (напрямую: лимит запросов маршрута уже близко)
  const item = async () => (await S.owner.get('/api/panel/profile-changes')).json.find((x) => x.user_id === id);
  assert.deepEqual([(await item()).data.email, (await item()).data.city], ['New.House@example.com', 'Гюмри']);

  // Повреждённый шифр: заявка не одобряется молча без почты
  const good = (await raw()).data.email, rid = (await raw()).id;
  const put = (v) => db.query(`UPDATE profile_change_requests SET data = jsonb_set(data, '{email}', to_jsonb($2::text)) WHERE id = $1`, [rid, v]);
  await put('s1.AAAA.AAAA');
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${rid}/approve`, {})).json.error, 'email_unreadable');
  await put(good);

  // Записи до шифрования: открытый адрес в обеих таблицах, у аккаунта ещё нет копии для писем
  await put('New.House@example.com');
  await db.query(`UPDATE registration_requests SET data = jsonb_set(data, '{email}', '"dr@example.com"') WHERE user_id = $1`, [id]);
  const copy = (await db.query('UPDATE users u SET email_owner_enc = NULL FROM (SELECT email_owner_enc AS was FROM users WHERE id = $1) o WHERE u.id = $1 RETURNING o.was', [id])).rows[0].was;
  assert.equal(await emailOf(db, app.cfg, id), 'dr@example.com', 'до шифрования адрес читается');
  assert.equal(await encryptOldRequestEmails(db, app.cfg), 2);
  assert.equal(await encryptOldRequestEmails(db, app.cfg), 0, 'повторно не шифрует');
  for (const t of ['registration_requests', 'profile_change_requests']) assert.equal((await db.query(`SELECT count(*)::int n FROM ${t} WHERE data::text LIKE '%@%'`)).rows[0].n, 0, t);
  assert.equal(await emailOf(db, app.cfg, id), 'dr@example.com', 'и после тоже');
  assert.equal((await S.owner.get(`/api/panel/accounts/${id}/card`)).json.email, 'dr@example.com', 'карточка у владельца');
  await db.query('UPDATE users SET email_owner_enc = $2 WHERE id = $1', [id, copy]);

  assert.equal((await S.owner.post(`/api/panel/profile-changes/${rid}/approve`, {})).status, 200);
  assert.equal(await emailOf(db, app.cfg, id), 'new.house@example.com', 'новая почта применена');
});
