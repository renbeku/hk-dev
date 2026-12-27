// Переписка пациента с врачом: только участники видят сообщения, вложения и отметки «прочитано»; панель её не читает.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV } from './helpers.js';
import { randomBytes } from 'node:crypto';
import { hmac } from '../src/crypto.js';
import { PART } from '../src/media.js';

let app, db;
const U = {};
const E = (s) => s.padEnd(40, '·');   // сервер содержимое не читает, ему важна только длина
/** Сообщение, отправленное до шифрования: такие остались только в базе. */
const old = async (chat, who, type, body, x = {}) => (await db.query('INSERT INTO chat_messages(chat_id, sender_id, type, body, location, media_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [chat, U[who].id, type, body, x.location || null, x.media || null])).rows[0].id;
const oldFile = async (chat, who, kind, mime, name, data) => (await db.query('INSERT INTO chat_media(chat_id, owner_id, kind, mime, name, size, data) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id', [chat, U[who].id, kind, mime, name, data.length, data])).rows[0].id;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0300050001ff0ad1a3b50000000049454e44ae426082', 'hex');
before(async () => {
  ({ app, db } = await setup());
  const mk = async (name, phone, role) => {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query(`SELECT id FROM users WHERE phone_hash = $1`, [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]);
    U[name] = { c, id };
  };
  await mk('Пациент', '+37499600001');
  await mk('Чужой', '+37499600002');
  await mk('Врач', '+37499600003', 'doctor');
  await mk('Клиника', '+37499600004', 'clinic');
});
after(async () => { await app.close(); await db.end(); });

test('переписка: пациент пишет врачу, врач отвечает, отметки прочитано, список чатов', async () => {
  const P = U['Пациент'].c, D = U['Врач'].c;
  const s = await P.post('/api/app/chats', { to: U['Врач'].id });
  assert.equal(s.status, 200); const cid = s.json.id;
  assert.equal((await P.post('/api/app/chats', { to: U['Врач'].id })).json.id, cid, 'одна переписка на пару');
  assert.equal((await D.post('/api/app/chats', { to: U['Пациент'].id })).json.id, cid, 'врач находит ту же переписку');
  assert.equal((await P.get('/api/app/chats')).json.length, 0, 'пустая переписка в списке не показывается');

  const m1 = await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('  Здравствуйте, болит голова  ') });
  assert.equal(m1.status, 200); assert.equal(m1.json.enc, E('  Здравствуйте, болит голова  ')); assert.equal(m1.json.body, ''); assert.equal(m1.json.me, true);
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', body: 'открыто' })).json.error, 'e2ee_required', 'открытый текст сервер не принимает');

  const dl = (await D.get('/api/app/chats')).json;
  assert.equal(dl.length, 1); assert.equal(dl[0].unread, 1); assert.equal(dl[0].iAmPro, true);
  assert.equal(dl[0].peer.name, 'Пациент'); assert.equal(dl[0].peer.role, 'patient'); assert.equal(dl[0].last.enc, m1.json.enc);
  assert.equal(dl[0].peer.phone, undefined);

  const dm = (await D.get(`/api/app/chats/${cid}/messages`)).json;
  assert.equal(dm.messages.length, 1); assert.equal(dm.messages[0].me, false); assert.equal(dm.peerId, U['Пациент'].id);
  assert.equal((await D.post(`/api/app/chats/${cid}/read`, {})).json.read, 1);
  assert.equal((await D.get('/api/app/chats')).json[0].unread, 0);
  const pm = (await P.get(`/api/app/chats/${cid}/messages`)).json;
  assert.ok(pm.peerReadAt, 'пациент видит, что врач прочитал');

  const r = await D.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Опишите подробнее') });
  assert.equal(r.status, 200);
  const after1 = (await P.get(`/api/app/chats/${cid}/messages?after=${encodeURIComponent(m1.json.created_at)}`)).json.messages;
  assert.equal(after1.length, 1); assert.equal(after1[0].enc, E('Опишите подробнее'));
  const pl = (await P.get('/api/app/chats')).json[0];
  assert.equal(pl.peer.name, 'Dr Врач', 'врач в переписке — «Dr Имя Фамилия»'); assert.equal(pl.unread, 1); assert.equal(pl.iAmPro, false);

  const point = { lat: 40.1792, lng: 44.4991, label: 'Ереван' };
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'geo', location: point })).json.error, 'e2ee_required');
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'geo', enc: E('точка') })).status, 200);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM chat_messages WHERE chat_id = $1 AND (enc IS NULL OR body <> '' OR location IS NOT NULL)`, [cid])).rows[0].n, 0, 'открытого содержимого в базе нет');
  // Прежние открытые сообщения читаются как раньше.
  await old(cid, 'Врач', 'text', 'Старый ответ'); await old(cid, 'Врач', 'geo', '', { location: point });
  const hist = (await P.get(`/api/app/chats/${cid}/messages`)).json.messages; assert.ok(hist.some((m) => m.body === 'Старый ответ' && !m.enc)); assert.ok(hist.some((m) => m.location?.label === 'Ереван'));
});

test('переписка: посторонний не видит чужую переписку и файлы; врач пишет незнакомому пациенту только запросом, никто не пишет самому себе', async () => {
  const P = U['Пациент'].c, X = U['Чужой'].c, D = U['Врач'].c;
  const cid = (await P.post('/api/app/chats', { to: U['Врач'].id })).json.id;
  assert.equal((await X.get(`/api/app/chats/${cid}/messages`)).status, 404);
  assert.equal((await X.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('привет') })).status, 404);
  assert.equal((await X.post(`/api/app/chats/${cid}/read`, {})).status, 404);
  // Врач и медцентр могут написать пациенту первыми, но это запрос: имя видно после принятия.
  const dq = await D.post('/api/app/chats', { to: U['Чужой'].id });
  assert.equal(dq.status, 200);
  assert.equal((await D.get(`/api/app/chats/${dq.json.id}/messages`)).json.kind, 'peer');
  assert.equal((await P.post('/api/app/chats', { to: U['Пациент'].id })).json.error, 'self_chat');
  assert.equal((await new Client(app).get('/api/app/chats')).status, 401);
  const noCsrf = await app.inject({ method: 'POST', url: '/api/app/chats', payload: { to: U['Врач'].id }, headers: { cookie: Object.entries(P.jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
  assert.equal(noCsrf.statusCode, 403, 'без заголовка CSRF нельзя');

  // Вложение: загрузка, отправка, скачивание только участниками.
  const up = await P.upload(`/api/app/chats/${cid}/media?enc=1&kind=image`, PNG);
  assert.equal(up.status, 200); assert.equal(up.json.kind, 'image');
  assert.equal((await X.upload(`/api/app/chats/${cid}/media?enc=1&kind=image`, PNG)).status, 404);
  assert.equal((await P.upload(`/api/app/chats/${cid}/media?name=x.png`, PNG)).json.error, 'e2ee_required', 'открытый файл сервер не принимает');
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'voice', mediaId: up.json.id, duration: 3, enc: E('звук') })).json.error, 'bad_media', 'картинка — не голосовое');
  const ph = await P.post(`/api/app/chats/${cid}/messages`, { type: 'photo', mediaId: up.json.id, enc: E('фото') });
  assert.equal(ph.status, 200); assert.equal(ph.json.media.kind, 'image');
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'photo', mediaId: up.json.id, enc: E('фото') })).json.error, 'bad_media', 'один файл — одно сообщение');
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'photo', enc: E('фото') })).json.error, 'media_required');
  const get = (c) => app.inject({ method: 'GET', url: `/api/app/chats/media/${up.json.id}`, headers: { cookie: Object.entries(c.jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
  const own = await get(D);
  assert.equal(own.statusCode, 200); assert.equal(own.headers['content-type'], 'application/octet-stream'); assert.match(own.headers['content-security-policy'], /sandbox/);
  assert.equal((await get(X)).statusCode, 404);
});

test('переписка: врач без возможности «Переписка с пациентами» не отвечает; медцентру тоже можно написать', async () => {
  const P = U['Пациент'].c, D = U['Врач'].c;
  const cid = (await P.post('/api/app/chats', { to: U['Врач'].id })).json.id;
  await db.query(`INSERT INTO account_feature_overrides(user_id, feature_key, value) VALUES($1, 'chat.reply', 'false')`, [U['Врач'].id]);
  assert.equal((await D.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('ответ') })).json.error, 'reply_not_in_plan');
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('ещё вопрос') })).status, 200, 'пациент пишет как прежде');
  await db.query(`DELETE FROM account_feature_overrides WHERE user_id = $1`, [U['Врач'].id]);
  assert.equal((await D.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('ответ') })).status, 200);

  const k = await P.post('/api/app/chats', { to: U['Клиника'].id });
  assert.equal(k.status, 200);
  assert.equal((await U['Клиника'].c.post(`/api/app/chats/${k.json.id}/messages`, { type: 'text', enc: E('Запишем на завтра') })).status, 200);
  assert.equal((await P.get('/api/app/chats')).json.length, 2);

  // Заблокированному врачу написать нельзя, и новую переписку с ним не начать.
  await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [U['Врач'].id]);
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('алло') })).json.error, 'peer_unavailable');
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [U['Врач'].id]);
});

test('пересылка: текст, фото с подписью, голосовое и геолокация копируются в другие свои переписки; чужие и звонки — нет', async () => {
  const P = U['Пациент'].c, K = U['Клиника'].c, X = U['Чужой'].c;
  const cd = (await P.post('/api/app/chats', { to: U['Врач'].id })).json.id, ck = (await P.post('/api/app/chats', { to: U['Клиника'].id })).json.id;
  const t = (await P.post(`/api/app/chats/${cd}/messages`, { type: 'text', enc: E('Анализы готовы') })).json;
  const up = (await P.upload(`/api/app/chats/${cd}/media?enc=1&kind=image`, PNG)).json;
  const ph = (await P.post(`/api/app/chats/${cd}/messages`, { type: 'photo', enc: E('Снимок'), mediaId: up.id })).json;

  const f1 = await P.post(`/api/app/chats/${cd}/messages/${t.id}/forward`, { to: [ck], enc: { [ck]: E('Анализы') } });
  assert.equal(f1.status, 200); assert.equal(f1.json.sent, 1);
  assert.equal(f1.json.results[0].message.enc, E('Анализы')); assert.equal(f1.json.results[0].message.fwd, true);
  const f2 = (await P.post(`/api/app/chats/${cd}/messages/${ph.id}/forward`, { to: [ck, cd], enc: { [ck]: E('к'), [cd]: E('в') } })).json;
  assert.equal(f2.sent, 2, 'можно переслать и в ту же переписку');
  const copy = f2.results[0].message;
  assert.equal(copy.type, 'photo'); assert.notEqual(copy.media.id, up.id, 'у копии своё вложение');
  // Клиника видит пересланное фото и может его открыть; исходный файл ей недоступен.
  const km = (await K.get(`/api/app/chats/${ck}/messages`)).json.messages;
  assert.ok(km.some((m) => m.fwd && m.type === 'photo' && m.media.id === copy.media.id));
  assert.equal((await K.get(`/api/app/chats/media/${copy.media.id}`)).status, 200);
  assert.equal((await K.get(`/api/app/chats/media/${up.id}`)).status, 404);
  // Прежнее открытое сообщение: без шифрования не пересылается, а с ним уходит уже закрытым. Открытый файл сначала шифруют в своём чате.
  const ot = await old(cd, 'Пациент', 'text', 'Старый текст'), op = await old(cd, 'Пациент', 'photo', '', { media: await oldFile(cd, 'Пациент', 'image', 'image/png', 'old.png', PNG) });
  const fwd = async (id, enc) => (await P.post(`/api/app/chats/${cd}/messages/${id}/forward`, { to: [ck], ...(enc ? { enc: { [ck]: E(enc) } } : {}) })).json.results[0];
  assert.equal((await fwd(ot)).error, 'enc_required'); assert.equal((await fwd(op, 'фото')).error, 'enc_required');
  const sent = (await fwd(ot, 'заново')).message; assert.equal(sent.enc, E('заново')); assert.equal(sent.body, '');

  // Посторонний не может переслать чужое сообщение и не может переслать в чужую переписку.
  assert.equal((await X.post(`/api/app/chats/${cd}/messages/${t.id}/forward`, { to: [ck], enc: { [ck]: E('x') } })).status, 404);
  const xc = (await X.post('/api/app/chats', { to: U['Врач'].id })).json.id;
  const r = (await P.post(`/api/app/chats/${cd}/messages/${t.id}/forward`, { to: [xc], enc: { [xc]: E('x') } })).json;
  assert.equal(r.sent, 0); assert.equal(r.results[0].error, 'not_found');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM chat_messages WHERE chat_id = $1', [xc])).rows[0].n, 0);
  // Звонок не пересылается.
  const call = (await db.query(`INSERT INTO chat_messages(chat_id, sender_id, type, call) VALUES($1,$2,'call','{"video":false}') RETURNING id`, [cd, U['Пациент'].id])).rows[0].id;
  assert.equal((await P.post(`/api/app/chats/${cd}/messages/${call}/forward`, { to: [ck] })).json.error, 'cannot_forward');
});

test('галочки: отправлено → доставлено (получатель открыл приложение или пришло уведомление) → прочитано; «в сети»', async () => {
  const P = U['Пациент'].c, K = U['Клиника'].c;
  const ck = (await P.post('/api/app/chats', { to: U['Клиника'].id })).json.id;
  assert.ok((await db.query('SELECT last_seen_at FROM users WHERE id = $1', [U['Клиника'].id])).rows[0].last_seen_at, 'обращения к приложению отмечают «был в сети»');
  await db.query(`UPDATE users SET last_seen_at = now() - interval '10 minutes' WHERE id = $1`, [U['Клиника'].id]);
  const m = (await P.post(`/api/app/chats/${ck}/messages`, { type: 'text', enc: E('Проверка галочек') })).json;
  let pl = (await P.get('/api/app/chats')).json.find((x) => x.id === ck);
  assert.equal(pl.last.delivered_at, null, 'одна серая: получатель ещё не получил');
  assert.equal(pl.peer.online, false);
  let st = (await P.get(`/api/app/chats/${ck}/messages`)).json;
  assert.ok(!st.peerDeliveredAt || new Date(st.peerDeliveredAt) < new Date(m.created_at), 'не доставлено позже отправки'); assert.equal(st.peerOnline, false);
  // Уведомление дошло до телефона клиники.
  assert.equal((await K.post('/api/app/chats/delivered', {})).json.delivered >= 1, true);
  await db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [U['Клиника'].id]);   // приложение клиники открыто
  pl = (await P.get('/api/app/chats')).json.find((x) => x.id === ck);
  assert.ok(pl.last.delivered_at, 'две серые: доставлено'); assert.equal(pl.last.read_at, null);
  assert.equal(pl.peer.online, true, 'клиника только что обращалась к приложению — в сети');
  // Новое сообщение доставляется, когда получатель просто открывает список чатов.
  await P.post(`/api/app/chats/${ck}/messages`, { type: 'text', enc: E('Ещё одно') });
  assert.equal((await db.query('SELECT count(*)::int n FROM chat_messages WHERE chat_id = $1 AND delivered_at IS NULL', [ck])).rows[0].n, 1);
  await K.get('/api/app/chats');
  assert.equal((await db.query('SELECT count(*)::int n FROM chat_messages WHERE chat_id = $1 AND delivered_at IS NULL', [ck])).rows[0].n, 0);
  await K.post(`/api/app/chats/${ck}/read`, {});
  st = (await P.get(`/api/app/chats/${ck}/messages`)).json;
  assert.ok(st.peerReadAt && st.peerDeliveredAt, 'две синие: прочитано');
  // Давно не заходил — не в сети.
  await db.query(`UPDATE users SET last_seen_at = now() - interval '10 minutes' WHERE id = $1`, [U['Клиника'].id]);
  assert.equal((await P.get(`/api/app/chats/${ck}/messages`)).json.peerOnline, false);
  // «Печатает…»: клиника набирает текст — пациент видит; после отправки — нет.
  assert.equal((await P.get(`/api/app/chats/${ck}/messages`)).json.peerTyping, false);
  assert.equal((await K.post(`/api/app/chats/${ck}/typing`, {})).status, 200);
  assert.equal((await P.get(`/api/app/chats/${ck}/messages`)).json.peerTyping, true);
  assert.equal((await K.get(`/api/app/chats/${ck}/messages`)).json.peerTyping, false, 'себя не видно');
  await K.post(`/api/app/chats/${ck}/messages`, { type: 'text', enc: E('Готово') });
  assert.equal((await P.get(`/api/app/chats/${ck}/messages`)).json.peerTyping, false);
  assert.equal((await U['Чужой'].c.post(`/api/app/chats/${ck}/typing`, {})).status, 404);
  // «Записывает аудио…»: тот же сигнал с kind voice; stop — запись удалена.
  await K.post(`/api/app/chats/${ck}/typing`, { kind: 'voice' });
  let ty = (await P.get(`/api/app/chats/${ck}/messages`)).json;
  assert.equal(ty.peerTyping, true); assert.equal(ty.peerTypingKind, 'voice');
  await K.post(`/api/app/chats/${ck}/typing`, { kind: 'stop' });
  ty = (await P.get(`/api/app/chats/${ck}/messages`)).json;
  assert.equal(ty.peerTyping, false); assert.equal(ty.peerTypingKind, null);
  assert.equal((await K.post(`/api/app/chats/${ck}/typing`, { kind: 'x' })).status, 400);
  // «Прослушано»: отмечает только получатель голосового.
  const vm = (await db.query(`INSERT INTO chat_messages(chat_id, sender_id, type, body, duration) VALUES($1, $2, 'voice', '', 3) RETURNING id`, [ck, U['Пациент'].id])).rows[0].id;
  const tm = (await db.query(`SELECT id FROM chat_messages WHERE chat_id = $1 AND type = 'text' AND sender_id = $2 LIMIT 1`, [ck, U['Пациент'].id])).rows[0].id;
  assert.deepEqual((await P.get(`/api/app/chats/${ck}/messages`)).json.listened, []);
  assert.equal((await P.post(`/api/app/chats/${ck}/messages/${vm}/listened`, {})).status, 404, 'своё не отмечают');
  assert.equal((await K.post(`/api/app/chats/${ck}/messages/${tm}/listened`, {})).status, 404, 'текст не слушают');
  assert.equal((await U['Чужой'].c.post(`/api/app/chats/${ck}/messages/${vm}/listened`, {})).status, 404);
  assert.equal((await K.post(`/api/app/chats/${ck}/messages/${vm}/listened`, {})).status, 200);
  const ls = (await P.get(`/api/app/chats/${ck}/messages`)).json;
  assert.deepEqual(ls.listened, [vm]); assert.ok(ls.messages.find((x) => x.id === vm).listened_at);
  assert.ok(m.id);
});

test('переписка: панель её не читает, а удаление аккаунта стирает переписку', async () => {
  for (const u of ['/api/panel/chats/x', '/api/panel/messages/x']) assert.equal((await app.inject({ method: 'GET', url: u })).statusCode, 403);
  const n0 = (await db.query('SELECT count(*)::int n FROM chats WHERE starter_id = $1', [U['Пациент'].id])).rows[0].n;
  assert.ok(n0 >= 2);
  const { purgeUser } = await import('../src/purge.js');
  const c = await db.connect();
  try { await c.query('BEGIN'); assert.equal(await purgeUser(c, U['Пациент'].id), true); await c.query('COMMIT'); } finally { c.release(); }
  assert.equal((await db.query('SELECT count(*)::int n FROM chats WHERE starter_id = $1 OR pro_id = $1', [U['Пациент'].id])).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*)::int n FROM chat_media')).rows[0].n, 0);
});

test('фото профиля из приложения: видно собеседнику в списке чатов, в /app/me и в поиске врачей', async () => {
  const P = new Client(app), D = new Client(app);
  await P.post('/api/app/auth/sms/verify', { phone: '+37499600011', code: '123456' });
  await D.post('/api/app/auth/sms/verify', { phone: '+37499600013', code: '123456', role: 'doctor' });
  const did = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, '+37499600013')])).rows[0].id;
  assert.equal((await P.upload('/api/app/me/avatar', Buffer.from('<svg onload=alert(1)>xxxxxxxxxx</svg>'))).json.error, 'bad_media');
  const pu = await P.upload('/api/app/me/avatar', PNG);
  assert.equal(pu.status, 200); assert.equal(pu.json.pending, true, 'фото пациента — тоже через модерацию');
  const pid = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, '+37499600011')])).rows[0].id;
  assert.equal((await P.get('/api/app/me')).json.photo, null, 'до одобрения фото пациента не меняется');
  await db.query(`INSERT INTO user_avatars(user_id, mime, data) SELECT user_id, photo_mime, photo FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [pid]);
  const up = { json: { url: (await P.get('/api/app/me')).json.photo } };
  assert.match(up.json.url, /^\/api\/app\/user-avatar\/[0-9a-f-]{36}\?v=\d+$/);
  const dup = await D.upload('/api/app/me/avatar', PNG);
  assert.equal(dup.status, 200); assert.equal(dup.json.pending, true, 'фото врача — через модерацию');
  assert.equal((await db.query('SELECT count(*)::int n FROM user_avatars WHERE user_id = $1', [did])).rows[0].n, 0, 'до одобрения фото не меняется');
  // одобрение модератором (как в панели)
  await db.query(`INSERT INTO user_avatars(user_id, mime, data) SELECT user_id, photo_mime, photo FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [did]);
  const cid = (await P.post('/api/app/chats', { to: did })).json.id;
  await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Привет') });
  assert.equal((await D.get('/api/app/chats')).json[0].peer.avatar, up.json.url, 'врач видит фото пациента');
  assert.match((await P.get('/api/app/chats')).json[0].peer.avatar, /user-avatar/, 'пациент видит фото врача');
  assert.match((await D.get('/api/app/directory')).json.find((d) => d.id === did).avatar, /user-avatar/);
  const img = await app.inject({ method: 'GET', url: up.json.url, headers: { cookie: Object.entries(D.jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
  assert.equal(img.statusCode, 200); assert.equal(img.headers['content-type'], 'image/png');
  assert.equal((await app.inject({ method: 'GET', url: up.json.url })).statusCode, 401, 'без входа не отдаётся');
  // фото страницы профиля (из панели) у врача главнее
  await db.query(`INSERT INTO profile_media(profile_id, kind, mime, size, data, pos) VALUES($1, 'avatar', 'image/png', $3, $2, 0)`, [did, PNG, PNG.length]);
  assert.match((await P.get('/api/app/chats')).json[0].peer.avatar, /profile-media/);
  assert.equal((await P.post('/api/app/me/avatar/delete', {})).json.error, 'photo_cannot_remove', 'удалить фото нельзя, только заменить');
  assert.equal((await D.get('/api/app/chats')).json[0].peer.avatar, up.json.url, 'фото на месте');
});

test('реакция ❤️: ставят оба участника, видят оба, посторонний не может', async () => {
  const mk = async (phone, role) => {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    return { c, id: (await db.query(`SELECT id FROM users WHERE phone_hash = $1`, [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id };
  };
  const [p, d, x, k] = [await mk('+37499600071'), await mk('+37499600072', 'doctor'), await mk('+37499600073'), await mk('+37499600074', 'clinic')];
  const P = p.c, D = d.c, X = x.c;
  const cid = (await P.post('/api/app/chats', { to: d.id })).json.id;
  const mid = (await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: E('Хорошо, жду') })).json.id;
  assert.deepEqual((await D.post(`/api/app/chats/${cid}/messages/${mid}/heart`, { on: true })).json, { id: mid, me: true, peer: false });
  assert.deepEqual((await P.get(`/api/app/chats/${cid}/messages`)).json.hearts.find((x) => x.id === mid), { id: mid, me: false, peer: true });
  // Опрос только новых сообщений тоже приносит реакции на старые.
  const after = new Date(Date.now() + 60000).toISOString();
  assert.equal((await P.get(`/api/app/chats/${cid}/messages?after=${encodeURIComponent(after)}`)).json.hearts.length >= 1, true);
  assert.deepEqual((await P.post(`/api/app/chats/${cid}/messages/${mid}/heart`, { on: true })).json, { id: mid, me: true, peer: true });
  assert.deepEqual((await D.post(`/api/app/chats/${cid}/messages/${mid}/heart`, { on: false })).json, { id: mid, me: false, peer: true });
  assert.equal((await X.post(`/api/app/chats/${cid}/messages/${mid}/heart`, { on: true })).status, 404);
  const other = (await P.post('/api/app/chats', { to: k.id })).json.id;
  assert.equal((await P.post(`/api/app/chats/${other}/messages/${mid}/heart`, { on: true })).status, 404, 'сообщение из другой переписки');
});

test('видео отдаётся по частям (Range → 206), как требует Safari на iPhone', async () => {
  const p = U['Чужой'], d = U['Клиника'];
  const cid = (await p.c.post('/api/app/chats', { to: d.id })).json.id;
  const mp4 = Buffer.concat([Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'), Buffer.alloc(1000, 7)]);
  const mid = await oldFile(cid, 'Чужой', 'video', 'video/mp4', 'v.mp4', mp4);
  const get = (range) => app.inject({ method: 'GET', url: `/api/app/chats/media/${mid}`, headers: { cookie: Object.entries(p.c.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(range ? { range } : {}) } });
  const full = await get();
  assert.equal(full.statusCode, 200); assert.equal(full.headers['accept-ranges'], 'bytes'); assert.equal(full.rawPayload.length, mp4.length);
  const part = await get('bytes=0-1');
  assert.equal(part.statusCode, 206); assert.equal(part.headers['content-range'], `bytes 0-1/${mp4.length}`); assert.equal(part.rawPayload.length, 2);
  const tail = await get('bytes=1000-');
  assert.equal(tail.statusCode, 206); assert.equal(tail.rawPayload.length, mp4.length - 1000);
  assert.equal((await get('bytes=99999-')).statusCode, 416);
});

test('большое видео уходит частями: ни один запрос к базе не читает файл целиком, байты те же', async () => {
  const p = U['Чужой'], d = U['Клиника'];
  const cid = (await p.c.post('/api/app/chats', { to: d.id })).json.id;
  const mp4 = Buffer.concat([Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'), randomBytes(2 * PART + 500)]);
  const mid = await oldFile(cid, 'Чужой', 'video', 'video/mp4', 'big.mp4', mp4);
  const cookie = Object.entries(p.c.jar).map(([k, v]) => `${k}=${v}`).join('; ');
  const sizes = [], real = db.query;
  db.query = async function (...a) { const r = await real.apply(this, a); for (const x of r?.rows || []) for (const v of Object.values(x)) if (Buffer.isBuffer(v)) sizes.push(v.length); return r; };
  try {
    const get = (range, method = 'GET') => app.inject({ method, url: `/api/app/chats/media/${mid}`, headers: { cookie, ...(range ? { range } : {}) } });
    const open = await get('bytes=0-');
    assert.equal(open.statusCode, 206); assert.equal(open.headers['content-range'], `bytes 0-${mp4.length - 1}/${mp4.length}`);
    assert.equal(open.headers['content-length'], String(mp4.length)); assert.ok(open.rawPayload.equals(mp4));
    const mid2 = await get(`bytes=10-${PART + 20}`);
    assert.equal(mid2.statusCode, 206); assert.ok(mid2.rawPayload.equals(mp4.subarray(10, PART + 21)));
    const full = await get();
    assert.equal(full.statusCode, 200); assert.ok(full.rawPayload.equals(mp4));
    assert.ok(sizes.length >= 8 && Math.max(...sizes) <= PART, 'из базы читаются только части');
    sizes.length = 0;
    const head = await get(undefined, 'HEAD');
    assert.equal(head.statusCode, 200); assert.equal(head.headers['content-length'], String(mp4.length)); assert.equal(sizes.length, 0, 'HEAD не читает файл');
  } finally { db.query = real; }
});
