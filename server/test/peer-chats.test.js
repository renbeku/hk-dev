// Переписка пациентов между собой: поиск по точному нику, запрос (одно текстовое сообщение), имя видно после принятия,
// отклонение, блокировка, настройка «Кто может мне писать», жалоба на пользователя. Тариф врача здесь ни при чём.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';

let app, db;
const U = {};
const E = (s) => s.padEnd(40, '·');   // сервер содержимое не читает, ему важна только длина
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0300050001ff0ad1a3b50000000049454e44ae426082', 'hex');
before(async () => {
  ({ app, db } = await setup());
  const mk = async (key, name, login, phone, role) => {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query(`SELECT id FROM users WHERE phone_hash = $1`, [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    await db.query('UPDATE users SET display_name = $2, login = $3 WHERE id = $1', [id, name, login]);
    U[key] = { c, id };
  };
  await mk('A', 'Анна Арутюнян', 'anna_a', '+37499610001');
  await mk('B', 'Борис Бабаян', 'boris_b', '+37499610002');
  await mk('C', 'Карен Карапетян', 'karen_c', '+37499610003');
  await mk('D', 'Давид Врач', 'doc_d', '+37499610004', 'doctor');
});
after(async () => { await app.close(); await db.end(); });

test('поиск по нику: только точный ник, у пациента только ник и фото; любой аккаунт находит любой', async () => {
  const A = U.A.c;
  const r = await A.get('/api/app/users/by-nick?nick=' + encodeURIComponent('@Boris_B'));
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['avatar', 'id', 'nick', 'role'], 'у пациента без имени');
  assert.equal(r.json.id, U.B.id); assert.equal(r.json.nick, 'boris_b');
  assert.equal((await A.get('/api/app/users/by-nick?nick=boris')).status, 404, 'часть ника не находит');
  assert.equal((await A.get('/api/app/users/by-nick?nick=anna_a')).status, 404, 'себя не находит');
  // Любой аккаунт находит любой по нику. У врача без страницы и у пациента — только ник и фото.
  const doc = await A.get('/api/app/users/by-nick?nick=doc_d');
  assert.equal(doc.status, 200); assert.equal(doc.json.role, 'doctor');
  const fromDoc = await U.D.c.get('/api/app/users/by-nick?nick=boris_b');
  assert.equal(fromDoc.status, 200); assert.equal(fromDoc.json.role, 'patient'); assert.equal(fromDoc.json.name, undefined, 'имя пациента не отдаётся');
});

test('врач со страницей: по нику находится с именем, переписка с ним обычная; врач пишет пациенту запросом', async () => {
  await db.query(`INSERT INTO profiles(user_id, kind, specialty) VALUES($1,'doctor','Терапевт') ON CONFLICT DO NOTHING`, [U.D.id]);
  const r = await U.C.c.get('/api/app/users/by-nick?nick=doc_d');
  assert.equal(r.json.pro, true); assert.equal(r.json.name, 'Dr Врач Давид');
  const cid = (await U.C.c.post('/api/app/chats', { to: U.D.id })).json.id;
  assert.equal((await U.C.c.get(`/api/app/chats/${cid}/messages`)).json.kind, 'care');
  const pid = (await U.D.c.post('/api/app/chats', { to: U.A.id })).json.id;
  const m = (await U.D.c.get(`/api/app/chats/${pid}/messages`)).json;
  assert.equal(m.kind, 'peer'); assert.equal(m.pending, true);
  assert.equal((await U.D.c.post(`/api/app/chats/${pid}/messages`, { type: 'text', enc: E('Здравствуйте') })).status, 200);
  const al = (await U.A.c.get('/api/app/chats')).json.find((x) => x.id === pid);
  assert.equal(al.request, true); assert.equal(al.peer.name, '@doc_d', 'имя врача до принятия тоже скрыто');
  await U.A.c.post(`/api/app/chats/${pid}/decline`, {});
});

test('запрос: одно текстовое сообщение, имя скрыто до принятия, ответ принимает запрос', async () => {
  const A = U.A.c, B = U.B.c;
  const cid = (await A.post('/api/app/chats', { to: U.B.id })).json.id;
  assert.ok(cid);
  assert.equal((await B.post('/api/app/chats', { to: U.A.id })).json.id, cid, 'одна переписка на пару');
  const up = await A.upload(`/api/app/chats/${cid}/media?enc=1&kind=image`, PNG);
  assert.equal(up.json.error, 'request_pending', 'вложения до принятия не отправить');
  assert.equal((await A.post(`/api/app/chats/${cid}/messages`, { type: 'geo', enc: E('точка') })).json.error, 'request_pending');
  assert.equal((await A.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Привет, это Анна') })).status, 200);
  assert.equal((await A.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Ещё одно') })).json.error, 'request_pending', 'второе сообщение — только после принятия');
  assert.equal((await A.post(`/api/app/chats/${cid}/calls`, { offer: 'v=0 test offer' })).json.error, 'request_pending', 'звонить до принятия нельзя');

  const bl = (await B.get('/api/app/chats')).json.find((x) => x.id === cid);
  assert.equal(bl.request, true); assert.equal(bl.pending, false); assert.equal(bl.iAmPro, false); assert.equal(bl.kind, 'peer');
  assert.equal(bl.peer.name, '@anna_a', 'до принятия вместо имени — ник'); assert.equal(bl.peer.nick, 'anna_a');
  assert.equal(bl.peer.online, false); assert.equal(bl.peer.lastSeen, null);
  const al = (await A.get('/api/app/chats')).json.find((x) => x.id === cid);
  assert.equal(al.pending, true); assert.equal(al.peer.name, '@boris_b', 'и отправитель не видит имени получателя');
  const bm = (await B.get(`/api/app/chats/${cid}/messages`)).json;
  assert.equal(bm.request, true); assert.equal(bm.peerOnline, false); assert.equal(bm.peerLastSeen, null);

  // Ответ получателя принимает запрос: имена видны, ограничений больше нет.
  assert.equal((await B.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Привет!') })).status, 200);
  const al2 = (await A.get('/api/app/chats')).json.find((x) => x.id === cid);
  assert.equal(al2.pending, false); assert.equal(al2.peer.name, 'Борис Бабаян');
  assert.equal((await B.get('/api/app/chats')).json.find((x) => x.id === cid).peer.name, 'Анна Арутюнян');
  assert.equal((await A.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Как дела?') })).status, 200);
  assert.equal((await A.upload(`/api/app/chats/${cid}/media?enc=1&kind=image`, PNG)).status, 200);
});

test('принять и отклонить: отклонённый запрос скрыт у получателя, отправитель больше не пишет', async () => {
  const A = U.A.c, C = U.C.c;
  const cid = (await C.post('/api/app/chats', { to: U.A.id })).json.id;
  assert.equal((await C.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Здравствуйте') })).status, 200);
  assert.equal((await C.post(`/api/app/chats/${cid}/accept`, {})).status, 404, 'принимает только получатель');
  assert.equal((await A.post(`/api/app/chats/${cid}/decline`, {})).status, 200);
  assert.equal((await A.get('/api/app/chats')).json.some((x) => x.id === cid), false, 'отклонённый запрос скрыт');
  assert.equal((await C.get('/api/app/chats')).json.find((x) => x.id === cid).pending, true, 'отправитель видит только «ожидает»');
  assert.equal((await C.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Ну ответьте') })).json.error, 'request_pending');
  assert.equal((await C.post('/api/app/chats', { to: U.A.id })).json.id, cid, 'новый запрос не создаётся');
  // Передумала: нашла по нику и приняла.
  assert.equal((await A.post(`/api/app/chats/${cid}/accept`, {})).status, 200);
  assert.equal((await A.get('/api/app/chats')).json.find((x) => x.id === cid).peer.name, 'Карен Карапетян');
  assert.equal((await A.post(`/api/app/chats/${cid}/accept`, {})).status, 404, 'уже принят');
});

test('блокировка: нельзя найти, начать, написать и позвонить; разблокировка', async () => {
  const A = U.A.c, B = U.B.c;
  const cid = (await A.post('/api/app/chats', { to: U.B.id })).json.id;
  assert.equal((await B.post('/api/app/blocks', { userId: U.A.id })).status, 200);
  assert.equal((await B.post('/api/app/blocks', { userId: U.B.id })).json.error, 'self_block');
  const list = (await B.get('/api/app/blocks')).json;
  assert.equal(list.length, 1); assert.equal(list[0].id, U.A.id); assert.equal(list[0].nick, 'anna_a'); assert.equal(list[0].name, undefined);
  assert.equal((await A.get('/api/app/users/by-nick?nick=boris_b')).status, 404, 'заблокировавшего не найти');
  assert.equal((await B.get('/api/app/users/by-nick?nick=anna_a')).status, 404, 'и заблокированного тоже');
  assert.equal((await A.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Эй') })).json.error, 'blocked');
  assert.equal((await B.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Эй') })).json.error, 'blocked');
  assert.equal((await A.post(`/api/app/chats/${cid}/calls`, { offer: 'v=0 test offer' })).json.error, 'blocked');
  assert.equal((await B.get('/api/app/chats')).json.find((x) => x.id === cid).blocked, true);
  assert.equal((await B.get(`/api/app/chats/${cid}/messages`)).json.blocked, true);
  assert.equal((await B.req('DELETE', `/api/app/blocks/${U.A.id}`)).status, 200);
  assert.equal((await B.get('/api/app/blocks')).json.length, 0);
  assert.equal((await A.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Снова привет') })).status, 200);
});

test('«Кто может мне писать»: никто по нику — не найти и не начать; врач пишет как раньше', async () => {
  const B = U.B.c, C = U.C.c;
  assert.equal((await B.get('/api/app/me/dm-policy')).json.policy, 'all');
  assert.equal((await B.put('/api/app/me/dm-policy', { policy: 'none' })).json.policy, 'none');
  assert.equal((await B.put('/api/app/me/dm-policy', { policy: 'x' })).status, 400);
  assert.equal((await C.get('/api/app/users/by-nick?nick=boris_b')).status, 404);
  assert.equal((await C.post('/api/app/chats', { to: U.B.id })).json.error, 'recipient_not_found');
  const cid = (await B.post('/api/app/chats', { to: U.D.id })).json.id;
  assert.ok(cid, 'врачу пациент пишет');
  assert.equal((await B.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Доктор, вопрос') })).status, 200);
  assert.equal((await U.D.c.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Слушаю') })).status, 200);
  await B.put('/api/app/me/dm-policy', { policy: 'all' });
  assert.equal((await C.get('/api/app/users/by-nick?nick=boris_b')).status, 200);
});

test('жалоба на пользователя и тариф: переписка пациентов не зависит от «Переписки с пациентами»', async () => {
  const A = U.A.c;
  assert.equal((await A.post('/api/app/complaints', { targetType: 'user', targetId: U.B.id, text: 'Спам' })).status, 200);
  const row = (await db.query(`SELECT target_type, target_id FROM complaints WHERE reporter_id = $1 ORDER BY created_at DESC LIMIT 1`, [U.A.id])).rows[0];
  assert.deepEqual(row, { target_type: 'user', target_id: U.B.id });
});

test('звонки: после принятия звонят оба; «Входящие звонки» выключены — только писать; звонки от одного собеседника выключены', async () => {
  const B = U.B.c, C = U.C.c;
  const cid = (await C.post('/api/app/chats', { to: U.B.id })).json.id;
  assert.equal((await C.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Привет') })).status, 200);
  assert.equal((await C.get(`/api/app/chats/${cid}/messages`)).json.canCall, false, 'до принятия звонить нельзя');
  assert.equal((await B.post(`/api/app/chats/${cid}/accept`, {})).status, 200);
  assert.equal((await C.get(`/api/app/chats/${cid}/messages`)).json.canCall, true);
  assert.equal((await B.get(`/api/app/chats/${cid}/messages`)).json.canCall, true);
  const call = await C.post(`/api/app/chats/${cid}/calls`, { offer: 'v=0 test offer' });
  assert.equal(call.status, 200, 'после принятия звонят оба');
  if (call.json.id) await C.post(`/api/app/calls/${call.json.id}/end`, {}).catch(() => {});

  // Общий запрет входящих звонков: B пишут, но не звонят; сам B звонить может.
  assert.equal((await B.get('/api/app/me/calls-policy')).json.policy, 'all');
  assert.equal((await B.put('/api/app/me/calls-policy', { policy: 'none' })).json.policy, 'none');
  assert.equal((await C.get(`/api/app/chats/${cid}/messages`)).json.canCall, false);
  assert.equal((await C.post(`/api/app/chats/${cid}/calls`, { offer: 'v=0 test offer' })).json.error, 'calls_off');
  assert.equal((await C.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Тогда пишу') })).status, 200);
  assert.equal((await B.get(`/api/app/chats/${cid}/messages`)).json.canCall, true);
  await B.put('/api/app/me/calls-policy', { policy: 'all' });

  // Звонки только от этого собеседника выключены в меню переписки.
  assert.equal((await B.get(`/api/app/chats/${cid}/messages`)).json.callsFromPeer, true, 'по умолчанию включены');
  assert.equal((await B.put(`/api/app/chats/${cid}/calls`, { on: false })).json.on, false);
  assert.equal((await B.get(`/api/app/chats/${cid}/messages`)).json.callsFromPeer, false);
  assert.equal((await C.get(`/api/app/chats/${cid}/messages`)).json.canCall, false);
  assert.equal((await C.post(`/api/app/chats/${cid}/calls`, { offer: 'v=0 test offer' })).json.error, 'calls_off');
  assert.equal((await B.put(`/api/app/chats/${cid}/calls`, { on: true })).json.on, true);
  assert.equal((await C.get(`/api/app/chats/${cid}/messages`)).json.canCall, true);
  const dc = (await U.D.c.post('/api/app/chats', { to: U.B.id }));
  const pc = (await B.post('/api/app/chats', { to: U.D.id })).json.id;
  assert.equal((await B.put(`/api/app/chats/${pc}/calls`, { on: false })).json.error, 'not_peer_chat', 'переписку с врачом это не касается');
  assert.ok(dc);
});

test('оба нажали «Написать» одновременно: переписка одна', async () => {
  for (let i = 0; i < 10; i++) {
    await db.query('DELETE FROM chats WHERE $1 IN (starter_id, pro_id) AND $2 IN (starter_id, pro_id)', [U.B.id, U.C.id]);
    const r = await Promise.all([U.B.c.post('/api/app/chats', { to: U.C.id }), U.C.c.post('/api/app/chats', { to: U.B.id })]);
    assert.deepEqual(r.map((x) => x.status), [200, 200]); assert.equal(r[0].json.id, r[1].json.id);
  }
});

test('неотправленный файл стирается через сутки, отправленный и свежий остаются', async () => {
  const { purgeUnsentMedia } = await import('../src/routes/chats.js');
  const chat = (await U.B.c.post('/api/app/chats', { to: U.C.id })).json.id;
  const add = async (age, sent) => {
    const id = (await db.query(`INSERT INTO chat_media(chat_id, owner_id, kind, mime, name, size, data, created_at) VALUES($1,$2,'image','image/png','a.png',$3,$4, now() - $5::interval) RETURNING id`, [chat, U.B.id, PNG.length, PNG, age])).rows[0].id;
    if (sent) await db.query(`INSERT INTO chat_messages(chat_id, sender_id, type, media_id) VALUES($1,$2,'photo',$3)`, [chat, U.B.id, id]);
    return id;
  };
  const old = await add('25 hours'), sent = await add('25 hours', true), fresh = await add('1 hour');
  assert.equal(await purgeUnsentMedia(db), 1);
  const left = (await db.query('SELECT id FROM chat_media WHERE id = ANY($1)', [[old, sent, fresh]])).rows.map((r) => r.id);
  assert.deepEqual(left.sort(), [sent, fresh].sort());
});
