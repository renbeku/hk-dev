// Удаление аккаунта владельцем (сразу неактивен, через 30 дней стирается; можно восстановить),
// безвозвратное удаление (стирается всё, кроме записи в журнале), карточка профиля и звонок от HealKap.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { purgeExpired } from '../src/purge.js';

let app, db, owner;
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(); const c0 = new Client(app); await c0.enroll(token, k); await c0.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k); await owner.stepup(k);
});
after(async () => { await app.close(); await db.end(); });

let n = 0;
async function patient() {
  const c = new Client(app), login = 'del_user' + ++n;
  const r = await c.post('/api/app/auth/register', { login, password: 'Secret12', last: 'Del', first: 'User', mid: '', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: `del${n}@example.com`, phone: '+37477200' + String(n).padStart(3, '0') });
  assert.equal(r.status, 200);
  const id = (await db.query('SELECT id FROM users WHERE login = $1', [login])).rows[0].id;
  return { c, id, login };
}
const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';

test('удалить: аккаунт сразу неактивен, восстановление возвращает его', async () => {
  const p = await patient();
  assert.equal((await p.c.get('/api/app/hk/inbox')).status, 200);
  const r = await owner.post(`/api/panel/accounts/${p.id}/delete`, { reason: 'Просьба пользователя' });
  assert.equal(r.status, 200);
  const days = (new Date(r.json.purgeAt) - Date.now()) / 864e5;
  assert.ok(days > 29.9 && days <= 30, 'стирание через 30 дней');
  assert.equal((await p.c.get('/api/app/hk/inbox')).status, 401, 'сеансы завершены');
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: p.login, password: 'Secret12' })).status, 403, 'войти нельзя');
  const list = (await owner.get('/api/panel/accounts?kind=patient')).json.find((a) => a.id === p.id);
  assert.equal(list.status, 'deleted'); assert.ok(list.purge_at);

  assert.equal((await owner.post(`/api/panel/accounts/${p.id}/restore`, { reason: 'Передумал' })).status, 200);
  const u = (await db.query('SELECT status, purge_at FROM users WHERE id = $1', [p.id])).rows[0];
  assert.equal(u.status, 'active'); assert.equal(u.purge_at, null);
  assert.equal((await new Client(app).post('/api/app/auth/login', { login: p.login, password: 'Secret12' })).status, 200, 'после восстановления вход работает');
});

test('заявка на удаление: одобрение удаляет аккаунт, отказ — нет, уже удалённый и одобренный раньше тоже закрываются', async () => {
  const ask = async (p) => (await p.c.post('/api/app/me/deletion-request')).json.id;
  const to = (id, status) => owner.post(`/api/panel/deletion-requests/${id}/transition`, { status, note: 'Просьба пользователя' });
  const user = async (p) => (await db.query('SELECT status, purge_at FROM users WHERE id = $1', [p.id])).rows[0];
  const req = async (id) => (await db.query('SELECT status FROM deletion_requests WHERE id = $1', [id])).rows[0].status;

  const a = await patient(), ra = await ask(a);
  assert.equal((await to(ra, 'approved')).status, 409, 'сначала проверка');
  assert.equal((await to(ra, 'verifying')).status, 200); assert.equal((await user(a)).status, 'active');
  assert.equal((await to(ra, 'approved')).status, 200);
  assert.equal((await user(a)).status, 'deleted'); assert.equal(await req(ra), 'executed');
  assert.equal((await a.c.get('/api/app/hk/inbox')).status, 401, 'сеансы завершены');
  assert.equal((await db.query(`SELECT 1 FROM audit_log WHERE action = 'account.delete' AND target_id = $1`, [a.id])).rowCount, 1);

  const b = await patient(), rb = await ask(b);
  assert.equal((await to(rb, 'rejected')).status, 200);
  assert.equal((await user(b)).status, 'active');

  // Аккаунт уже удалили в «Аккаунтах»: срок стирания не сдвигается, заявка закрывается.
  const c = await patient(), rc = await ask(c);
  await to(rc, 'verifying'); await owner.post(`/api/panel/accounts/${c.id}/delete`, { reason: 'Просьба пользователя' });
  const before = (await user(c)).purge_at;
  assert.equal((await to(rc, 'approved')).status, 200);
  assert.deepEqual((await user(c)).purge_at, before); assert.equal(await req(rc), 'executed');

  // Отозванный аккаунт удалить нельзя, заявка остаётся открытой. Заявка, одобренная по старым правилам, удаляет при «executed».
  const d = await patient(), rd = await ask(d);
  await db.query(`UPDATE deletion_requests SET status = 'approved' WHERE id = $1`, [rd]);
  await db.query(`UPDATE users SET status = 'revoked' WHERE id = $1`, [d.id]);
  assert.equal((await to(rd, 'executed')).json.error, 'account_not_deletable'); assert.equal(await req(rd), 'approved');
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [d.id]);
  assert.equal((await to(rd, 'executed')).status, 200); assert.equal((await user(d)).status, 'deleted');
});

test('через 30 дней удалённый аккаунт стирается автоматически', async () => {
  const p = await patient();
  await owner.post(`/api/panel/accounts/${p.id}/delete`, { reason: 'Просьба пользователя' });
  assert.equal(await purgeExpired(app), 0, 'раньше срока не стирается');
  await db.query(`UPDATE users SET purge_at = now() - interval '1 minute' WHERE id = $1`, [p.id]);
  assert.equal(await purgeExpired(app), 1);
  assert.equal((await db.query('SELECT 1 FROM users WHERE id = $1', [p.id])).rowCount, 0);
  assert.equal((await db.query(`SELECT 1 FROM audit_log WHERE action = 'account.purge_auto' AND target_id = $1`, [p.id])).rowCount, 1);
});

test('удалить безвозвратно: стираются аккаунт и все связанные данные, журнал остаётся', async () => {
  const p = await patient();
  const doc = (await owner.post('/api/panel/accounts', { role: 'doctor', name: 'Врач Удаляемый', specialty: 'Терапевт', email: 'del.doc@example.com', reason: 'Тест' })).json.id;
  await db.query(`INSERT INTO reviews(profile_id, author_id, rating, body) VALUES($1,$2,5,'Отлично')`, [doc, p.id]);
  await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, kind) VALUES($1,$2,now(),'online')`, [doc, p.id]);
  const msg = { channels: ['chat'], body: 'Лично вам', mediaIds: [], location: null, audience: { type: 'users', ids: [p.id, doc] } };
  const pv = await owner.post('/api/panel/hk/messages/preview', msg);
  assert.equal((await owner.post('/api/panel/hk/messages', { ...msg, confirm: true, confirmToken: pv.json.confirmToken })).status, 200);

  assert.equal((await owner.post(`/api/panel/accounts/${doc}/purge`, { reason: 'Тест' })).status, 400, 'нужно подтверждение');
  assert.equal((await owner.post(`/api/panel/accounts/${doc}/purge`, { reason: 'Тест', confirm: false })).json.error, 'confirm_required');
  assert.equal((await owner.post(`/api/panel/accounts/${doc}/purge`, { reason: 'Тест', confirm: true })).status, 200);
  for (const [t, c] of [['users', 'id'], ['profiles', 'user_id'], ['reviews', 'profile_id'], ['appointments', 'doctor_id'], ['hk_deliveries', 'user_id']]) {
    assert.equal((await db.query(`SELECT 1 FROM ${t} WHERE ${c} = $1`, [doc])).rowCount, 0, t);
  }
  assert.equal((await db.query('SELECT 1 FROM users WHERE id = $1', [p.id])).rowCount, 1, 'пациент не пострадал');

  assert.equal((await owner.post(`/api/panel/accounts/${p.id}/purge`, { reason: 'Тест', confirm: true })).status, 200);
  assert.equal((await db.query('SELECT 1 FROM users WHERE id = $1', [p.id])).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM sessions WHERE user_id = $1', [p.id])).rowCount, 0);
  assert.equal((await db.query(`SELECT 1 FROM audit_log WHERE action = 'account.purge' AND target_id = $1`, [p.id])).rowCount, 1, 'запись в журнале осталась');
  assert.equal((await owner.post(`/api/panel/accounts/${p.id}/purge`, { reason: 'Тест', confirm: true })).status, 404);
});

test('владельца и админов удалить нельзя', async () => {
  const me = (await db.query(`SELECT id FROM users WHERE role = 'superadmin' LIMIT 1`)).rows[0].id;
  assert.equal((await owner.post(`/api/panel/accounts/${me}/delete`, { reason: 'Тест' })).status, 404);
  assert.equal((await owner.post(`/api/panel/accounts/${me}/purge`, { reason: 'Тест', confirm: true })).status, 404);
});

test('карточка профиля и звонок от HealKap', async () => {
  const p = await patient();
  const card = await owner.get(`/api/panel/accounts/${p.id}/card`);
  assert.equal(card.status, 200); assert.equal(card.json.name, 'Del User'); assert.equal(card.json.role, 'patient');
  // служебное для владельца: ник, маски контактов, активные сеансы с IP и устройством
  assert.ok(card.json.login); assert.ok('phone_mask' in card.json && 'email_mask' in card.json && 'last_seen_at' in card.json);
  assert.ok(card.json.sessions.length >= 1); assert.ok('ip' in card.json.sessions[0] && 'user_agent' in card.json.sessions[0]);
  assert.match(card.json.email, /^del\d*@example\.com$/);   // почта целиком — только в карточке владельца

  assert.deepEqual((await p.c.get('/api/app/hk/call')).json, {}, 'звонков нет');
  assert.equal((await owner.post('/api/panel/hk/calls', { userId: p.id, offer: 'не sdp' })).status, 400);
  const call = await owner.post('/api/panel/hk/calls', { userId: p.id, video: false, offer: SDP });
  assert.equal(call.status, 200);
  const inc = (await p.c.get('/api/app/hk/call')).json;
  assert.equal(inc.id, call.json.id); assert.equal(inc.offer, SDP); assert.equal(inc.video, false); assert.ok(inc.iceServers.length);
  assert.ok((await owner.get('/api/panel/hk/ice')).json.iceServers.length);
  const other = await patient();
  assert.deepEqual((await other.c.get('/api/app/hk/call')).json, {}, 'чужой звонок не виден');
  assert.equal((await other.c.post(`/api/app/hk/call/${inc.id}/answer`, { answer: SDP })).status, 409, 'чужой не может ответить');

  assert.equal((await owner.get(`/api/panel/hk/calls/${inc.id}`)).json.status, 'ringing');
  assert.equal((await p.c.post(`/api/app/hk/call/${inc.id}/answer`, { answer: SDP })).status, 200);
  const st = (await owner.get(`/api/panel/hk/calls/${inc.id}`)).json;
  assert.equal(st.status, 'active'); assert.equal(st.answer, SDP);
  assert.equal((await owner.post(`/api/panel/hk/calls/${inc.id}/end`)).status, 200);
  assert.equal((await p.c.get(`/api/app/hk/call/${inc.id}`)).json.status, 'ended', 'приложение видит, что звонок завершён');

  // Непринятый звонок через минуту становится пропущенным.
  const c2 = (await owner.post('/api/panel/hk/calls', { userId: p.id, video: true, offer: SDP })).json.id;
  await db.query(`UPDATE hk_calls SET created_at = now() - interval '2 minutes' WHERE id = $1`, [c2]);
  assert.deepEqual((await p.c.get('/api/app/hk/call')).json, {});
  assert.equal((await owner.get(`/api/panel/hk/calls/${c2}`)).json.endReason, 'missed');

  // Разговор дольше часа завершается сам.
  const c4 = (await owner.post('/api/panel/hk/calls', { userId: p.id, offer: SDP })).json;
  assert.equal(c4.maxSeconds, 3600);
  await p.c.post(`/api/app/hk/call/${c4.id}/answer`, { answer: SDP });
  await db.query(`UPDATE hk_calls SET answered_at = now() - interval '61 minutes' WHERE id = $1`, [c4.id]);
  assert.equal((await p.c.get(`/api/app/hk/call/${c4.id}`)).json.endReason, 'limit');
  assert.equal((await owner.get(`/api/panel/hk/calls/${c4.id}`)).json.endReason, 'limit');

  // Отклонение звонка.
  const c3 = (await owner.post('/api/panel/hk/calls', { userId: p.id, offer: SDP })).json.id;
  assert.equal((await p.c.post(`/api/app/hk/call/${c3}/end`, { reason: 'declined' })).status, 200);
  assert.equal((await owner.get(`/api/panel/hk/calls/${c3}`)).json.endReason, 'declined');

  assert.equal((await new Client(app).get('/api/app/hk/call')).status, 401);
});
