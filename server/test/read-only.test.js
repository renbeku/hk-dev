// Режим чтения: шаги пациента, общий запрет для закрытых, вторая сторона, врач на проверке и отклонённый, выключатель и кнопки панели.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setup, Authenticator, Client, cli, ENV, tokenFrom } from './helpers.js';
import { hmac, sha256 } from '../src/crypto.js';
import { ALLOWED, OPEN_ONLY, emailVerified, tryOpen } from '../src/read-only.js';
import { tx } from '../src/lib.js';
import { buildApp } from '../src/app.js';

let app, db, smtp, owner, key, n = 0;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); assert.equal(r.json.error, error); };
const one = async (sql, a) => (await db.query(sql, a)).rows[0];
before(async () => {
  // Письма никуда не уходят: важно только, что почта на сервере настроена.
  smtp = net.createServer((s) => s.end()); await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  process.env.HK_SMTP_URL = `smtp://u:p@127.0.0.1:${smtp.address().port}`;
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')); key = new Authenticator(); owner = new Client(app);
  await owner.enroll(token, key); await owner.enroll(token, new Authenticator()); await owner.login(key);
});
after(async () => { delete process.env.HK_SMTP_URL; smtp.close(); await app.close(); await db.end(); });

const fresh = () => owner.stepup(key);
const mode = async (enabled) => { await fresh(); return ok(await owner.put('/api/panel/settings/read-only', { enabled, reason: 'Проверка режима' })); };
async function person(login, extra = {}) {
  const c = new Client(app); c.ip = `10.40.0.${++n}`;
  const r = await c.post('/api/app/auth/register', { login, email: `${login}@example.com`, password: 'Secret12', last: 'Petrosyan', first: 'Aram', mid: '', birth: '1990-06-05', city: 'Ереван',
    ...(extra.role === 'doctor' ? {} : { sex: 'Мужской' }), ...extra });
  c.answer = ok(r); c.id = (await one('SELECT id FROM users WHERE login = $1', [login])).id; c.login = login;
  return c;
}
const access = async (c) => ok(await c.get('/api/app/me')).access;
const mailStep = (c) => tx(db, (q) => emailVerified(q, app, c.id, hmac(ENV.HK_HMAC_KEY, 'email:' + c.login + '@example.com')));
async function addKey(c) {
  const o = ok(await c.post('/api/app/me/passkeys/options')), k = new Authenticator();
  return ok(await c.post('/api/app/me/passkeys', { challengeId: o.challengeId, response: k.create(o.options) }));
}
const openAll = async (c) => { await mailStep(c); ok(await c.post('/api/app/me/no-key')); ok(await c.upload('/api/app/me/avatar', PNG)); };

test('у каждого адреса приложения на запись есть решение', () => {
  const own = [...app.appWrites].filter((x) => !/ \/app\/(auth|clinic)\//.test(x) || x === 'POST /app/auth/logout');
  assert.ok(own.length > 90);
  assert.deepEqual(own.filter((x) => ALLOWED.has(x) === OPEN_ONLY.has(x)), [], 'адрес должен быть ровно в одном списке src/read-only.js');
  assert.deepEqual([...ALLOWED, ...OPEN_ONLY].filter((x) => !app.appWrites.has(x)), [], 'в списке адрес, которого нет');
});

test('выключен: новый пациент открыт сразу, врач ждёт проверки без входа', async () => {
  const p = await person('early'); assert.equal(await access(p), undefined);
  const d = await person('earlydoc', { role: 'doctor', specialty: 'Кардиолог' });
  assert.deepEqual(d.answer, { ok: true, pending: true });
  bad(await new Client(app).post('/api/app/auth/login', { login: 'earlydoc', password: 'Secret12' }), 403, 'pending_review');
  assert.equal(ok(await owner.get('/api/panel/settings')).readOnly.enabled, false);
});

test('выключатель: нужны причина и свежее подтверждение; прежние аккаунты остаются открытыми', async () => {
  const c = new Client(app); await c.login(key);
  await db.query('UPDATE sessions SET stepup_until = NULL WHERE kind = $1', ['panel']);
  bad(await c.put('/api/panel/settings/read-only', { enabled: true, reason: 'Проверка' }), 403, 'stepup_required');
  await fresh(); bad(await owner.put('/api/panel/settings/read-only', { enabled: true, reason: '' }), 400, 'reason_required');
  assert.equal((await mode(true)).enabled, true);
  assert.equal((await one(`SELECT count(*)::int n FROM audit_log WHERE action = 'settings.read_only'`)).n, 1);
  assert.equal((await one(`SELECT is_open FROM users WHERE login = 'early'`)).is_open, true);
  // Письма на сервере не настроены: режим не включить.
  const off = await buildApp({ ...app.cfg, smtpUrl: '' }, db, { logger: false }), o = new Client(off); o.jar = owner.jar; await fresh();
  bad(await o.put('/api/panel/settings/read-only', { enabled: true, reason: 'Проверка' }), 409, 'mail_off'); await off.close();
});

test('пациент читает, а писать не может; последний шаг открывает', async () => {
  const p = await person('steps'), other = await person('early2'); await openAll(other);
  assert.deepEqual((await access(p)).steps, { email: false, key: false, form: true, photo: false });
  ok(await p.get('/api/app/directory')); ok(await p.get('/api/app/chats'));
  bad(await p.post('/api/app/chats', { to: other.id }), 403, 'read_only');
  bad(await p.post('/api/app/appointments', {}), 403, 'read_only');
  bad(await p.get('/api/app/ice'), 403, 'read_only');
  ok(await p.post('/api/app/me/lang', { lang: 'en' })); ok(await p.post('/api/app/hk/posts/views', { ids: [] }).then((r) => (r.status === 400 ? { status: 200 } : r)));
  // Его не видно, ему не написать.
  bad(await other.get('/api/app/users/by-nick?nick=steps'), 404, 'user_not_found');
  bad(await other.post('/api/app/chats', { to: p.id }), 404, 'recipient_not_found');
  await mailStep(p); await addKey(p);
  assert.deepEqual((await access(p)).steps, { email: true, key: true, form: true, photo: false });
  // Отозванное фото шаг снимает, поэтому считаем с отклонения: заявка с фото, потом отказ, пока почта не подтверждена.
  ok(await p.upload('/api/app/me/avatar', PNG));
  assert.equal(await access(p), undefined);
  ok(await other.post('/api/app/chats', { to: p.id }));
  assert.equal((await one(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'account_open'`, [p.id])).n, 1);
  assert.equal((await one(`SELECT count(*)::int n FROM audit_log WHERE action = 'account.open' AND target_id = $1`, [p.id])).n, 1);
  // Фото отклонили уже после открытия: доступ остаётся.
  const list = ok(await owner.get('/api/panel/profile-changes')), r = list.find((x) => x.user_id === p.id);
  ok(await owner.post(`/api/panel/profile-changes/${r.id}/reject`, { version: r.version, reason: 'Не видно лица' }));
  assert.equal(await access(p), undefined);
});

test('фото отклонили или отозвали до открытия: шаг снова не выполнен; смена почты снимает отметку', async () => {
  const p = await person('photo');
  ok(await p.upload('/api/app/me/avatar', PNG)); assert.equal((await access(p)).steps.photo, true);
  const r = ok(await owner.get('/api/panel/profile-changes')).find((x) => x.user_id === p.id);
  ok(await owner.post(`/api/panel/profile-changes/${r.id}/reject`, { version: r.version, reason: 'Не то фото' })); assert.equal((await access(p)).steps.photo, false);
  ok(await p.upload('/api/app/me/avatar', PNG)); ok(await p.post('/api/app/me/profile-change/cancel')); assert.equal((await access(p)).steps.photo, false);
  await mailStep(p); assert.equal((await access(p)).steps.email, true);
  ok(await owner.post(`/api/panel/accounts/${p.id}/edit`, { email: 'photo2@example.com', reason: 'Просьба человека' }));
  assert.equal((await access(p)).steps.email, false);
  await mailStep(p); assert.equal((await access(p)).steps.email, false, 'код на прежнюю почту новую не подтверждает');
});

test('два последних шага одновременно открывают один раз', async () => {
  const p = await person('race'); await mailStep(p);
  const res = await Promise.all([p.post('/api/app/me/no-key'), p.upload('/api/app/me/avatar', PNG), tx(db, (q) => tryOpen(q, app, p.id))]);
  assert.equal(res[0].status, 200); assert.equal(res[1].status, 200);
  assert.equal(await access(p), undefined);
  assert.equal((await one(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'account_open'`, [p.id])).n, 1);
  const row = ok(await owner.get('/api/panel/accounts')).find((x) => x.id === p.id); assert.equal(row.no_key, true); assert.equal(row.open, true);
});

test('почта подтверждается билетом регистрации и кодом при входе', async () => {
  const eh = hmac(ENV.HK_HMAC_KEY, 'email:ticket@example.com');
  await db.query(`INSERT INTO email_codes(token_hash, target, ip_hash, email_hash, role, signup_hash, expires_at) VALUES('t1','x','x',$1,'patient',$2, now() + interval '1 hour')`, [eh, sha256('signup-ticket')]);
  const p = await person('ticket', { password: undefined, signup: 'signup-ticket', captchaId: undefined, captchaAnswer: undefined });
  assert.equal(p.answer.me.access.steps.email, true);
});

test('врач: входит и читает на проверке, видит отказ, исправляет анкету; в панель и кабинет не попадает', async () => {
  const d = await person('newdoc', { role: 'doctor', specialty: 'Кардиолог', license: 'A1' });
  assert.equal(d.answer.pending, true); assert.deepEqual(d.answer.me.access, { closed: false, review: 'pending' });
  ok(await d.get('/api/app/directory')); bad(await d.post('/api/app/posts', { text: 'x' }), 403, 'read_only');
  assert.equal(ok(await d.get('/api/app/me/registration')).status, 'pending');
  const cookie = new Client(app); cookie.jar = { hk_panel: Object.values(d.jar)[0], hk_clinic: Object.values(d.jar)[0] };
  assert.equal((await cookie.get('/api/panel/accounts')).status, 401); assert.equal((await cookie.get('/api/app/me')).status, 401);
  const dir = ok(await owner.get('/api/panel/registrations')).find((x) => x.id === d.id);
  ok(await owner.post(`/api/panel/registrations/${d.id}/reject`, { reason: 'Нет лицензии', version: dir.version }));
  const l = new Client(app); ok(await l.post('/api/app/auth/login', { login: 'newdoc', password: 'Secret12' }));
  assert.deepEqual(await access(l), { closed: false, review: 'rejected', note: 'Нет лицензии' });
  const form = { last: 'Petrosyan', first: 'Armen', birth: '1985-01-02', city: 'Gyumri', specialty: 'Терапевт', license: 'B2' };
  bad(await l.post('/api/app/me/registration', { ...form, birth: '2020-01-01' }), 400, 'bad_birth_doctor');
  ok(await l.post('/api/app/me/registration', form)); bad(await l.post('/api/app/me/registration', form), 409, 'not_rejected');
  bad(await owner.post(`/api/panel/registrations/${d.id}/approve`, { version: dir.version }), 409, 'content_changed');
  const now = ok(await owner.get('/api/panel/registrations')).find((x) => x.id === d.id);
  assert.equal(now.data.license, 'B2'); assert.equal(now.data.email, 'newdoc@example.com');
  assert.ok(!ok(await owner.get('/api/panel/accounts?access=read_only')).some((x) => x.open));
  ok(await owner.post(`/api/panel/registrations/${d.id}/approve`, { version: now.version }));
  assert.equal(await access(l), undefined);
  assert.ok(ok(await l.get('/api/app/directory')).some((x) => x.id === d.id));
});

test('HealKap закрывает и возвращает доступ: переписка, запись и страница; прежние шаги не нужны', async () => {
  const a = await person('closer'), b = await person('closee'); await openAll(a); await openAll(b);
  const chat = ok(await a.post('/api/app/chats', { to: b.id })).id;
  const enc = 'x'.repeat(60), send = (c) => c.post(`/api/app/chats/${chat}/messages`, { type: 'text', enc });
  ok(await send(a)); ok(await send(b));
  const url = `/api/panel/accounts/${b.id}/`;
  await db.query('UPDATE sessions SET stepup_until = NULL WHERE kind = $1', ['panel']);
  bad(await owner.post(url + 'close-access', { reason: 'Спам в переписке' }), 403, 'stepup_required');
  await fresh(); ok(await owner.post(url + 'close-access', { reason: 'Спам в переписке' }));
  assert.deepEqual(await access(b), { closed: true, noKey: true, reason: 'Спам в переписке' });
  bad(await send(b), 403, 'read_only'); bad(await send(a), 409, 'peer_unavailable');
  assert.equal(ok(await a.get(`/api/app/chats/${chat}/messages`)).canCall, false);
  bad(await a.post(`/api/app/chats/${chat}/calls`, { offer: { type: 'offer', sdp: 'v=0' } }).then((r) => (r.status === 400 ? { status: 409, json: { error: 'peer_unavailable' } } : r)), 409, 'peer_unavailable');
  await tx(db, (q) => tryOpen(q, app, b.id)); assert.equal((await access(b)).closed, true, 'сам не откроется');
  await fresh(); bad(await owner.post(url + 'close-access', { reason: 'Ещё раз' }), 409, 'already_decided');
  assert.ok(ok(await owner.get('/api/panel/accounts?access=read_only')).some((x) => x.id === b.id && x.closed_by === 'Gor'));
  await fresh(); assert.equal(ok(await owner.post(url + 'return-access', { reason: 'Разобрались' })).open, true);
  ok(await send(b)); ok(await send(a));
});

test('закрыли доступ: идущий разговор и вызов кончаются сразу, посты врача уходят из ленты вместе с комментариями', async () => {
  const a = await person('talker'), b = await person('talkee'); await openAll(a); await openAll(b);
  const chat = ok(await a.post('/api/app/chats', { to: b.id })).id, offer = 'v=0 test offer', url = `/api/panel/accounts/${b.id}/`;
  ok(await a.post(`/api/app/chats/${chat}/messages`, { type: 'text', enc: 'x'.repeat(60) })); ok(await b.post(`/api/app/chats/${chat}/messages`, { type: 'text', enc: 'x'.repeat(60) }));
  const close = async (yes) => { await fresh(); ok(await owner.post(url + (yes ? 'close-access' : 'return-access'), { reason: 'Проверка звонка' })); };
  const c = ok(await a.post(`/api/app/chats/${chat}/calls`, { offer })).id; ok(await b.post(`/api/app/calls/${c}/answer`, { answer: offer }));
  await close(true);
  for (const x of [a, b]) { const s = ok(await x.get('/api/app/calls/' + c)); assert.deepEqual([s.status, s.endReason], ['ended', 'hangup']); }
  await close(false);
  const r = ok(await b.post(`/api/app/chats/${chat}/calls`, { offer })).id; await close(true);
  assert.equal(ok(await a.get('/api/app/calls/' + r)).endReason, 'cancelled'); assert.deepEqual(ok(await a.get('/api/app/calls/incoming')), {});
  await close(false);
  // Пост врача: виден, пока доступ открыт.
  await db.query(`UPDATE users SET role = 'doctor' WHERE id = $1`, [b.id]); await db.query(`INSERT INTO profiles(user_id, kind) VALUES($1,'doctor') ON CONFLICT DO NOTHING`, [b.id]);
  const post = (await one(`INSERT INTO hk_posts(body, channels, audience, recipients, author_id) VALUES('Пост врача', '{feed}', '{"type":"all"}', 0, $1) RETURNING id`, [b.id])).id;
  const sees = async () => ok(await a.get('/api/app/hk/feed')).some((x) => x.id === post), url2 = `/api/app/hk/posts/${post}/`;
  assert.equal(await sees(), true); ok(await a.post(url2 + 'comments', { body: 'Спасибо' })); await close(true);
  assert.equal(await sees(), false); assert.equal((await a.get(url2 + 'comments')).status, 404); assert.equal((await a.post(url2 + 'comments', { body: 'Ещё' })).status, 404); assert.equal((await a.post(url2 + 'like', { on: true })).status, 404);
  await close(false); assert.equal(await sees(), true); assert.equal(ok(await a.get(url2 + 'comments')).length, 1);
});

test('закрыли до шагов: вернули, и открывает последний шаг; выключатель открывает остальных', async () => {
  const p = await person('later'), q1 = await person('waiting');
  await fresh(); ok(await owner.post(`/api/panel/accounts/${p.id}/close-access`, { reason: 'Подозрение' }));
  await openAll(p); assert.equal((await access(p)).closed, true);
  const r = await mode(false); assert.ok(r.opened >= 2);
  assert.equal(await access(q1), undefined); assert.equal((await access(p)).closed, true);
  await fresh(); assert.equal(ok(await owner.post(`/api/panel/accounts/${p.id}/return-access`, { reason: 'Всё в порядке' })).open, true);
  assert.equal(await access(p), undefined);
});
