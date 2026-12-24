// Звонки между пациентом и врачом: вызов, ответ, отклонение, занято, пропущенный, итог в переписке.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';

let app, db;
const U = {};
const OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n', ANSWER = 'v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\ns=-\r\n';
before(async () => {
  ({ app, db } = await setup());
  const mk = async (name, phone, role) => {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]);
    U[name] = { c, id };
  };
  await mk('Пациент', '+37499700001');
  await mk('Чужой', '+37499700002');
  await mk('Врач', '+37499700003', 'doctor');
  U.chat = (await U['Пациент'].c.post('/api/app/chats', { to: U['Врач'].id })).json.id;
});
after(async () => { await app.close(); await db.end(); });
const calls = async () => (await U['Пациент'].c.get(`/api/app/chats/${U.chat}/messages`)).json.messages.filter((m) => m.type === 'call');

test('звонок: пациент звонит, врач видит входящий и отвечает, ответ доходит до звонящего, итог в переписке', async () => {
  const P = U['Пациент'].c, D = U['Врач'].c;
  assert.ok(Array.isArray((await P.get('/api/app/ice')).json.iceServers));
  const r = await P.post(`/api/app/chats/${U.chat}/calls`, { video: true, offer: OFFER });
  assert.equal(r.status, 200);
  const inc = (await D.get('/api/app/calls/incoming')).json;
  assert.equal(inc.id, r.json.id); assert.equal(inc.video, true); assert.equal(inc.offer, OFFER); assert.equal(inc.from.name, 'Пациент'); assert.equal(inc.chatId, U.chat);
  assert.deepEqual((await P.get('/api/app/calls/incoming')).json, {}, 'у звонящего входящего нет');
  assert.equal((await U['Чужой'].c.get(`/api/app/calls/${r.json.id}`)).status, 404);
  assert.equal((await U['Чужой'].c.post(`/api/app/calls/${r.json.id}/answer`, { answer: ANSWER })).status, 409);
  assert.equal((await P.get(`/api/app/calls/${r.json.id}`)).json.status, 'ringing');
  assert.equal((await D.post(`/api/app/calls/${r.json.id}/answer`, { answer: ANSWER })).status, 200);
  const s = (await P.get(`/api/app/calls/${r.json.id}`)).json;
  assert.equal(s.status, 'active'); assert.equal(s.answer, ANSWER);
  assert.equal((await D.get(`/api/app/calls/${r.json.id}`)).json.answer, null, 'ответ нужен только звонящему');
  // занято: третий не дозвонится — здесь тот же пациент звонит повторно, его прежний вызов закрывается
  await db.query(`UPDATE chat_calls SET answered_at = now() - interval '65 seconds' WHERE id = $1`, [r.json.id]);
  assert.equal((await D.post(`/api/app/calls/${r.json.id}/end`, {})).status, 200);
  assert.equal((await P.get(`/api/app/calls/${r.json.id}`)).json.status, 'ended');
  const m = (await calls()).at(-1);
  assert.equal(m.me, true); assert.deepEqual(m.call, { video: true, result: 'answered' }); assert.ok(m.duration >= 64);
  assert.equal((await D.get('/api/app/chats')).json[0].last.type, 'call');
  assert.equal((await D.post(`/api/app/calls/${r.json.id}/end`, {})).status, 200, 'повторное завершение не ошибка');
  assert.equal((await calls()).length, 1, 'итог пишется один раз');
});

test('звонок: врач отклоняет, звонящий отменяет, пропущенный, занято', async () => {
  const P = U['Пациент'].c, D = U['Врач'].c;
  const a = (await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.id;
  await D.post(`/api/app/calls/${a}/end`, { reason: 'declined' });
  assert.equal((await P.get(`/api/app/calls/${a}`)).json.endReason, 'declined');
  const b = (await D.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.id;
  assert.ok(b, 'врач перезванивает пациенту по переписке');
  await D.post(`/api/app/calls/${b}/end`, { reason: 'cancelled' });
  assert.equal((await D.get(`/api/app/calls/${b}`)).json.endReason, 'cancelled');
  const c = (await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.id;
  await db.query(`UPDATE chat_calls SET created_at = now() - interval '2 minutes', caller_seen = now() WHERE id = $1`, [c]);
  assert.deepEqual((await D.get('/api/app/calls/incoming')).json, {});
  assert.equal((await P.get(`/api/app/calls/${c}`)).json.endReason, 'missed');
  // врач занят звонком HealKap — пациенту «занято», и это видно в переписке
  await db.query(`INSERT INTO hk_calls(user_id, offer) VALUES($1, $2)`, [U['Врач'].id, OFFER]);
  const busy = await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER });
  assert.equal(busy.status, 409); assert.equal(busy.json.error, 'busy');
  await db.query(`UPDATE hk_calls SET status = 'ended' WHERE user_id = $1`, [U['Врач'].id]);
  assert.deepEqual((await calls()).slice(-4).map((m) => [m.me, m.call.result]), [[true, 'declined'], [false, 'cancelled'], [true, 'missed'], [true, 'busy']]);
});

test('звонок: врач вошёл с двух устройств, ответил на одном — второе разговор не обрывает', async () => {
  const P = U['Пациент'].c, D = U['Врач'].c, D2 = new Client(app);
  assert.equal((await D2.post('/api/app/auth/sms/verify', { phone: '+37499700003', code: '123456', role: 'doctor' })).status, 200);
  const id = (await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.id, st = async (c) => (await c.get(`/api/app/calls/${id}`)).json.status;
  assert.equal((await D2.get('/api/app/calls/incoming')).json.id, id, 'звонят оба устройства');
  assert.equal((await D.post(`/api/app/calls/${id}/answer`, { answer: ANSWER })).status, 200);
  assert.equal((await D2.post(`/api/app/calls/${id}/answer`, { answer: ANSWER })).json.error, 'call_ended');
  assert.equal(await st(D2), 'active', 'по этому состоянию второе устройство закрывает экран вызова');
  for (const reason of ['declined', 'failed', 'hangup', 'cancelled']) assert.equal((await D2.post(`/api/app/calls/${id}/end`, { reason })).status, 200);
  assert.equal(await st(P), 'active', 'разговор продолжается');
  await D.post(`/api/app/calls/${id}/end`, { reason: 'declined' });
  assert.equal(await st(P), 'active', 'принятый звонок отклонить нельзя (вторая вкладка с тем же входом)');
  assert.equal((await D.post(`/api/app/calls/${id}/end`, {})).status, 200);
  assert.equal(await st(P), 'ended', 'ответившее устройство завершает');
  // пока никто не ответил, отклонить можно с любого устройства
  const id2 = (await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.id;
  await D2.post(`/api/app/calls/${id2}/end`, { reason: 'declined' });
  assert.equal((await P.get(`/api/app/calls/${id2}`)).json.endReason, 'declined');
  // звонок HealKap устроен так же
  const hk = async () => (await db.query(`INSERT INTO hk_calls(user_id, offer) VALUES($1, $2) RETURNING id`, [U['Врач'].id, OFFER])).rows[0].id;
  const h = await hk(), hs = async (x) => (await D.get(`/api/app/hk/call/${x}`)).json.status;
  assert.equal((await D.post(`/api/app/hk/call/${h}/answer`, { answer: ANSWER })).status, 200);
  for (const reason of ['declined', 'hangup']) await D2.post(`/api/app/hk/call/${h}/end`, { reason });
  assert.equal(await hs(h), 'active');
  await D.post(`/api/app/hk/call/${h}/end`, { reason: 'hangup' }); assert.equal(await hs(h), 'ended');
  const h2 = await hk(); await D2.post(`/api/app/hk/call/${h2}/end`, { reason: 'declined' }); assert.equal(await hs(h2), 'ended');
});

test('звонок: пропавший участник, посторонний не звонит, без возможности тарифа врач не звонит', async () => {
  const P = U['Пациент'].c, D = U['Врач'].c;
  const a = (await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.id;
  await D.post(`/api/app/calls/${a}/answer`, { answer: ANSWER });
  await db.query(`UPDATE chat_calls SET callee_seen = now() - interval '1 minute' WHERE id = $1`, [a]);
  assert.equal((await P.get(`/api/app/calls/${a}`)).json.endReason, 'lost', 'врач пропал — звонок прерван');
  // разговор длится не больше часа — потом звонок завершается, нужно перезвонить
  const h = (await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json;
  assert.equal(h.ringSeconds, 60); assert.equal(h.maxSeconds, 3600);
  await D.post(`/api/app/calls/${h.id}/answer`, { answer: ANSWER });
  await db.query(`UPDATE chat_calls SET answered_at = now() - interval '61 minutes' WHERE id = $1`, [h.id]);
  const hs = (await P.get(`/api/app/calls/${h.id}`)).json;
  assert.equal(hs.status, 'ended'); assert.equal(hs.endReason, 'limit');
  const m = (await db.query(`SELECT duration, call FROM chat_messages WHERE chat_id = $1 AND type = 'call' ORDER BY created_at DESC, id DESC LIMIT 1`, [U.chat])).rows[0];
  assert.equal(m.call.result, 'answered'); assert.ok(m.duration >= 3600);
  // клиент сам кладёт трубку через час — итог тоже «час прошёл»
  const h2 = (await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.id;
  await D.post(`/api/app/calls/${h2}/answer`, { answer: ANSWER });
  await db.query(`UPDATE chat_calls SET answered_at = now() - interval '3599 seconds' WHERE id = $1`, [h2]);
  assert.equal((await D.post(`/api/app/calls/${h2}/end`, { reason: 'limit' })).status, 200);
  assert.equal((await P.get(`/api/app/calls/${h2}`)).json.endReason, 'limit');
  assert.equal((await U['Чужой'].c.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).status, 404);
  assert.equal((await P.post(`/api/app/chats/${U.chat}/calls`, { offer: 'not sdp' })).status, 400);
  await db.query(`INSERT INTO account_feature_overrides(user_id, feature_key, value) VALUES($1, 'chat.reply', 'false')`, [U['Врач'].id]);
  assert.equal((await D.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.error, 'reply_not_in_plan');
  await db.query('DELETE FROM account_feature_overrides WHERE user_id = $1', [U['Врач'].id]);
  await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [U['Врач'].id]);
  assert.equal((await P.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER })).json.error, 'peer_unavailable');
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [U['Врач'].id]);
});

test('TURN: с секретом выдаются временные логин и пароль (HMAC-SHA1), без секрета — только STUN', async () => {
  const { createHmac } = await import('node:crypto');
  const { iceFor } = await import('../src/ice.js');
  const plain = (await U['Пациент'].c.get('/api/app/ice')).json.iceServers;
  assert.ok(plain.length && plain.every((s) => !s.credential), 'без секрета паролей нет');
  const cfg = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], turnSecret: 'test-secret', turnHost: 'healk.site', turnPort: 3478, turnTlsPort: 5349 };
  const ice = iceFor(cfg, U['Пациент'].id);
  const t = ice.find((s) => s.credential);
  assert.deepEqual(t.urls, ['turn:healk.site:3478?transport=udp', 'turn:healk.site:3478?transport=tcp', 'turns:healk.site:5349?transport=tcp']);
  const [exp] = t.username.split(':');
  assert.ok(+exp > Date.now() / 1000 + 3600, 'логин действует несколько часов');
  assert.equal(t.credential, createHmac('sha1', 'test-secret').update(t.username).digest('base64'));
  assert.ok(!JSON.stringify(ice).includes('test-secret'), 'секрет не отдаётся');
  assert.equal(iceFor({ ...cfg, turnTlsPort: 0 }, 'x').find((s) => s.credential).urls.length, 2, 'без TLS — только 3478');
  assert.deepEqual(iceFor({ ...cfg, turnSecret: '' }, 'x'), cfg.iceServers);
});

test('история звонков: все переписки обеих сторон, у каждого свои', async () => {
  const P = (await U['Пациент'].c.get('/api/app/calls')).json, D = (await U['Врач'].c.get('/api/app/calls')).json;
  assert.ok(P.length > 1); assert.equal(P.length, (await calls()).length);
  assert.deepEqual(D.map((x) => [x.id, x.me]), P.map((x) => [x.id, !x.me])); assert.ok(P.every((x) => x.chatId === U.chat && x.call.result));
  assert.ok(new Date(P[0].created_at) >= new Date(P.at(-1).created_at), 'сначала последние');
  assert.deepEqual((await U['Чужой'].c.get('/api/app/calls')).json, []);
});

test('выход из аккаунта: свой звонок завершается сразу, неотвеченный входящий и чужой звонок нет', async () => {
  const phone = async (n) => { const c = new Client(app); assert.equal((await c.post('/api/app/auth/sms/verify', { phone: n, code: '123456' })).status, 200); return c; };
  const status = async (id) => (await db.query('SELECT status, end_reason FROM chat_calls WHERE id = $1', [id])).rows[0];
  await db.query("UPDATE chat_calls SET status = 'ended' WHERE status <> 'ended'");
  const ring = async (c) => { const r = await c.post(`/api/app/chats/${U.chat}/calls`, { offer: OFFER }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.id; };
  let D2 = await phone('+37499700003'), id = await ring(U['Пациент'].c);
  assert.equal((await U['Чужой'].c.post('/api/app/auth/logout', { call: id })).status, 200); assert.equal((await status(id)).status, 'ringing', 'чужой звонок');
  await D2.post('/api/app/auth/logout', { call: id }); assert.equal((await status(id)).status, 'ringing', 'звонит на другом устройстве врача');
  D2 = await phone('+37499700003'); assert.equal((await D2.post(`/api/app/calls/${id}/answer`, { answer: ANSWER })).status, 200);
  await D2.post('/api/app/auth/logout', { call: id }); assert.deepEqual(await status(id), { status: 'ended', end_reason: 'hangup' });
  const P2 = await phone('+37499700001'); id = await ring(P2); await P2.post('/api/app/auth/logout', { call: id });
  assert.deepEqual(await status(id), { status: 'ended', end_reason: 'cancelled' });
});
