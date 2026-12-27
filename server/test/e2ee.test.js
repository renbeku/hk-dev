// Сквозное шифрование переписки: сервер хранит только открытые ключи и зашифрованные данные.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';

let app, db;
const U = {};
const K = (ch) => ch.repeat(88);               // похоже на base64 открытого ключа
const ENC = 'eyJ2IjoxfQ' + 'A'.repeat(60);     // «зашифрованное» сообщение: серверу всё равно, что внутри
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0300050001ff0ad1a3b50000000049454e44ae426082', 'hex');
before(async () => {
  ({ app, db } = await setup());
  const mk = async (name, phone, role) => {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query(`SELECT id FROM users WHERE phone_hash = $1`, [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    U[name] = { c, id };
  };
  await mk('P', '+37499700001');
  await mk('D', '+37499700003', 'doctor');
  await mk('X', '+37499700002');
  await mk('D2', '+37499700004', 'doctor');
});
after(async () => { await app.close(); await db.end(); });

const sure = async (c) => assert.equal((await c.post('/api/app/me/confirm', {})).status, 200);

test('ключи: публикация, без перезаписи по ошибке, ключ собеседника только при общей переписке, резервная копия', async () => {
  const P = U.P.c, D = U.D.c, X = U.X.c;
  { const me0 = (await P.get('/api/app/e2ee/me')).json; assert.equal(me0.key, null); assert.equal(me0.userId, U.P.id); }
  assert.equal((await P.put('/api/app/e2ee/key', { encPub: K('a'), sigPub: K('b') })).status, 200);
  assert.equal((await P.put('/api/app/e2ee/key', { encPub: K('a'), sigPub: K('b') })).json.same, true);
  assert.equal((await P.put('/api/app/e2ee/key', { encPub: K('c'), sigPub: K('d') })).json.error, 'key_exists');
  assert.equal((await P.get('/api/app/e2ee/me')).json.key.encPub, K('a'));
  assert.equal((await P.get('/api/app/e2ee/backup')).status, 404);
  assert.equal((await P.put('/api/app/e2ee/backup', { encPub: K('z'), backup: 'B'.repeat(100) })).json.error, 'key_changed');
  assert.equal((await P.put('/api/app/e2ee/backup', { encPub: K('a'), backup: 'B'.repeat(100) })).status, 200);
  assert.equal((await P.get('/api/app/e2ee/me')).json.key.hasBackup, true);
  assert.equal((await P.get('/api/app/e2ee/backup')).json.backup, 'B'.repeat(100));

  assert.equal((await X.get(`/api/app/e2ee/keys/${U.P.id}`)).status, 404, 'чужой без переписки ключ не видит');
  const cid = (await D.post('/api/app/chats', { to: U.P.id })).json?.id || (await P.post('/api/app/chats', { to: U.D.id })).json.id;
  assert.ok(cid);
  assert.equal((await D.get(`/api/app/e2ee/keys/${U.P.id}`)).json.key.encPub, K('a'));
  assert.equal((await P.get(`/api/app/e2ee/keys/${U.D.id}`)).json.key, null, 'у врача ключа ещё нет');

  // новый ключ (replace) — старая резервная копия больше не подходит и стирается
  assert.equal((await P.put('/api/app/e2ee/key', { encPub: K('c'), sigPub: K('d'), replace: true })).json.error, 'stepup_required');
  assert.equal((await P.get('/api/app/e2ee/me')).json.key.hasBackup, true, 'без подтверждения ничего не стёрто');
  await sure(P);
  assert.equal((await P.put('/api/app/e2ee/key', { encPub: K('c'), sigPub: K('d'), replace: true })).status, 200);
  assert.equal((await P.get('/api/app/e2ee/me')).json.key.hasBackup, false);
});

test('подключение нового устройства: запрос, ответ подключённого устройства, выдача один раз', async () => {
  const P = U.P.c, X = U.X.c;
  const l = await P.post('/api/app/e2ee/link', { pub: K('t') });
  assert.equal(l.status, 200);
  assert.deepEqual((await X.get('/api/app/e2ee/link')).json, [], 'чужой не видит');
  const list = (await P.get('/api/app/e2ee/link')).json;
  assert.equal(list.length, 1); assert.equal(list[0].pub, K('t'));
  assert.equal((await P.get(`/api/app/e2ee/link/${l.json.id}`)).json.box, null);
  assert.equal((await X.post(`/api/app/e2ee/link/${l.json.id}`, { box: 'Q'.repeat(60) })).status, 404);
  assert.equal((await P.post(`/api/app/e2ee/link/${l.json.id}`, { box: 'Q'.repeat(60) })).status, 200);
  const g = (await P.get(`/api/app/e2ee/link/${l.json.id}`)).json;
  assert.equal(g.box, 'Q'.repeat(60)); assert.equal(g.parts, 0);
  assert.equal((await P.req('DELETE', `/api/app/e2ee/link/${l.json.id}`)).status, 200);
  assert.equal((await P.get(`/api/app/e2ee/link/${l.json.id}`)).status, 404, 'после удаления не выдаётся');

  // перенос истории частями: части загружаются до ответа, после ответа — нельзя
  const l2 = (await P.post('/api/app/e2ee/link', { pub: K('u') })).json.id;
  assert.equal((await P.put(`/api/app/e2ee/link/${l2}/part/0`, { blob: 'part-zero' })).status, 200);
  assert.equal((await P.put(`/api/app/e2ee/link/${l2}/part/1`, { blob: 'part-one' })).status, 200);
  assert.equal((await X.put(`/api/app/e2ee/link/${l2}/part/2`, { blob: 'x' })).status, 404, 'чужой не может');
  assert.equal((await P.post(`/api/app/e2ee/link/${l2}`, { box: 'Q'.repeat(60), parts: 2 })).status, 200);
  assert.equal((await P.put(`/api/app/e2ee/link/${l2}/part/3`, { blob: 'late' })).status, 404);
  assert.equal((await P.get(`/api/app/e2ee/link/${l2}`)).json.parts, 2);
  assert.equal((await P.get(`/api/app/e2ee/link/${l2}/part/1`)).json.blob, 'part-one');
  assert.equal((await X.get(`/api/app/e2ee/link/${l2}/part/1`)).status, 404);
  await P.req('DELETE', `/api/app/e2ee/link/${l2}`);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM e2ee_transfer WHERE link_id = $1', [l2])).rows[0].n, 0, 'части стёрты вместе с запросом');
});

test('зашифрованные сообщения, вложения, пересылка и шифрование старых сообщений', async () => {
  const P = U.P.c, D = U.D.c;
  const cid = (await P.post('/api/app/chats', { to: U.D.id })).json.id;
  const cid2 = (await P.post('/api/app/chats', { to: U.D2.id })).json.id;

  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', body: 'открыто', enc: ENC })).json.error, 'plain_with_enc');
  const m = await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: ENC });
  assert.equal(m.status, 200); assert.equal(m.json.enc, ENC); assert.equal(m.json.body, '');
  const g = await P.post(`/api/app/chats/${cid}/messages`, { type: 'geo', enc: ENC });
  assert.equal(g.status, 200); assert.equal(g.json.location, null);
  assert.equal((await D.get('/api/app/chats')).json.find((c) => c.id === cid).last.enc, ENC);

  // зашифрованный файл: сервер не проверяет содержимое, вид называет телефон
  const up = await P.upload(`/api/app/chats/${cid}/media?enc=1&kind=image`, Buffer.from('not-a-real-image-just-bytes'));
  assert.equal(up.status, 200); assert.equal(up.json.enc, true);
  assert.equal((await P.upload(`/api/app/chats/${cid}/media?enc=1`, Buffer.from('x'))).status, 400, 'без вида нельзя');
  assert.equal((await P.post(`/api/app/chats/${cid}/messages`, { type: 'photo', mediaId: up.json.id })).json.error, 'e2ee_required', 'открытых сообщений больше нет');
  const ph = await P.post(`/api/app/chats/${cid}/messages`, { type: 'photo', mediaId: up.json.id, enc: ENC });
  assert.equal(ph.status, 200); assert.equal(ph.json.media.enc, true);
  const f = await D.get(`/api/app/chats/media/${up.json.id}`);
  assert.equal(f.status, 200); assert.equal(f.headers['content-type'], 'application/octet-stream');

  // пересылка зашифрованного: нужен enc для каждой переписки
  assert.equal((await P.post(`/api/app/chats/${cid}/messages/${ph.json.id}/forward`, { to: [cid2] })).json.results[0].error, 'enc_required');
  const fw = await P.post(`/api/app/chats/${cid}/messages/${ph.json.id}/forward`, { to: [cid2], enc: { [cid2]: ENC + 'B' } });
  assert.equal(fw.json.sent, 1); assert.equal(fw.json.results[0].message.enc, ENC + 'B'); assert.equal(fw.json.results[0].message.media.enc, true);

  // старое открытое сообщение с фото: врач (второй участник) шифрует его, открытые копии стираются
  assert.equal((await P.upload(`/api/app/chats/${cid}/media?name=a.png`, PNG)).json.error, 'e2ee_required');
  const row1 = async (sql, args) => ({ json: (await db.query(sql + ' RETURNING id', args)).rows[0] });
  const pu = await row1(`INSERT INTO chat_media(chat_id, owner_id, kind, mime, name, size, data) VALUES($1,$2,'image','image/png','a.png',$3,$4)`, [cid, U.P.id, PNG.length, PNG]);
  const old = await row1(`INSERT INTO chat_messages(chat_id, sender_id, type, body, media_id) VALUES($1,$2,'photo','подпись',$3)`, [cid, U.P.id, pu.json.id]);
  const oldT = await row1(`INSERT INTO chat_messages(chat_id, sender_id, type, body, reply) VALUES($1,$2,'text','старый текст','{"who":"Я","text":"x"}')`, [cid, U.P.id]);
  assert.equal((await D.post(`/api/app/chats/${cid}/messages/${oldT.json.id}/seal`, { enc: ENC })).status, 200);
  assert.equal((await D.post(`/api/app/chats/${cid}/messages/${oldT.json.id}/seal`, { enc: ENC })).json.error, 'already_sealed');
  assert.equal((await D.post(`/api/app/chats/${cid}/messages/${old.json.id}/seal`, { enc: ENC })).json.error, 'media_required');
  const eu = await D.upload(`/api/app/chats/${cid}/media?enc=1&kind=image`, Buffer.from('ciphertext-bytes'));
  assert.equal((await D.post(`/api/app/chats/${cid}/messages/${old.json.id}/seal`, { enc: ENC, mediaId: eu.json.id })).status, 200);
  const row = (await db.query('SELECT body, reply, enc, media_id FROM chat_messages WHERE id = $1', [old.json.id])).rows[0];
  assert.equal(row.body, ''); assert.equal(row.enc, ENC); assert.equal(row.media_id, eu.json.id);
  assert.equal((await db.query('SELECT 1 FROM chat_media WHERE id = $1', [pu.json.id])).rowCount, 0, 'открытый файл стёрт');
  const t = (await db.query('SELECT body, reply FROM chat_messages WHERE id = $1', [oldT.json.id])).rows[0];
  assert.equal(t.body, ''); assert.equal(t.reply, null);
  // повторная попытка (собеседник уже зашифровал) — загруженная копия удаляется
  const eu2 = await P.upload(`/api/app/chats/${cid}/media?enc=1&kind=image`, Buffer.from('ciphertext-bytes-2'));
  assert.equal((await P.post(`/api/app/chats/${cid}/messages/${old.json.id}/seal`, { enc: ENC, mediaId: eu2.json.id })).status, 409);
  assert.equal((await db.query('SELECT 1 FROM chat_media WHERE id = $1', [eu2.json.id])).rowCount, 0);
  // чужой не может
  assert.equal((await U.X.c.post(`/api/app/chats/${cid}/messages/${oldT.json.id}/seal`, { enc: ENC })).status, 404);
});

test('устройства и предварительные ключи: регистрация, комплект, одноразовый ключ выдаётся один раз, отключение', async () => {
  const P = U.P.c, D = U.D.c, X = U.X.c;
  const dev = '11111111-2222-4333-8444-555555555555', dev2 = '11111111-2222-4333-8444-666666666666';
  assert.equal((await D.post('/api/app/e2ee/devices', { id: dev, ik: K('i'), cert: K('s') })).json.error, 'no_account_key', 'сначала ключ аккаунта');
  assert.equal((await P.post('/api/app/e2ee/devices', { id: dev, ik: K('i'), cert: K('s') })).status, 200);
  assert.equal((await P.post('/api/app/e2ee/devices', { id: dev, ik: K('i'), cert: K('s') })).json.same, true);
  assert.equal((await X.post('/api/app/e2ee/devices', { id: dev, ik: K('i'), cert: K('s') })).status, 409);
  assert.equal((await D.put(`/api/app/e2ee/devices/${dev}/prekeys`, { opks: [{ id: 1, pub: K('o') }] })).status, 404, 'чужое устройство');
  assert.equal((await P.put(`/api/app/e2ee/devices/${dev}/prekeys`, { spk: { id: 1, pub: K('p'), sig: K('g') }, opks: [{ id: 1, pub: K('1') }, { id: 2, pub: K('2') }] })).status, 200);
  const mine = (await P.get(`/api/app/e2ee/devices/${U.P.id}`)).json;
  assert.equal(mine.length, 1); assert.equal(mine[0].opks, 2); assert.equal(mine[0].spk.pub, K('p'));
  const seen = (await D.get(`/api/app/e2ee/devices/${U.P.id}`)).json;
  assert.equal(seen.length, 1); assert.equal(seen[0].opks, undefined, 'собеседнику не показываем служебное');
  assert.equal((await X.get(`/api/app/e2ee/devices/${U.P.id}`)).status, 404, 'без переписки не видно');
  // два запроса одновременно — разные одноразовые ключи, третий — без одноразового
  const [c1, c2] = await Promise.all([D.post(`/api/app/e2ee/devices/${dev}/claim`, {}), D.post(`/api/app/e2ee/devices/${dev}/claim`, {})]);
  assert.ok(c1.json.opk && c2.json.opk); assert.notEqual(c1.json.opk.id, c2.json.opk.id);
  assert.equal((await D.post(`/api/app/e2ee/devices/${dev}/claim`, {})).json.opk, null);
  assert.equal((await X.post(`/api/app/e2ee/devices/${dev}/claim`, {})).status, 404);
  // второе устройство, затем новый ключ аккаунта — все устройства отключаются
  await P.post('/api/app/e2ee/devices', { id: dev2, ik: K('j'), cert: K('t') });
  await P.put(`/api/app/e2ee/devices/${dev2}/prekeys`, { spk: { id: 1, pub: K('q'), sig: K('h') } });
  assert.equal((await P.req('DELETE', `/api/app/e2ee/devices/${dev2}`)).json.error, 'use_rotate', 'отключение только вместе со сменой ключа');
  assert.equal((await P.get(`/api/app/e2ee/devices/${U.P.id}`)).json.length, 2);
  await sure(P);
  const k = (await P.get('/api/app/e2ee/me')).json.key;
  assert.equal((await P.put('/api/app/e2ee/key', { encPub: K('e'), sigPub: K('f'), replace: true })).status, 200);
  assert.equal((await P.get(`/api/app/e2ee/devices/${U.P.id}`)).json.length, 0, 'новый ключ аккаунта — прежние устройства отключены');
  assert.ok(k);
});

test('резервная копия истории: только при созданном коде, только свои переписки', async () => {
  const P = U.P.c, X = U.X.c;
  const cid = (await P.post('/api/app/chats', { to: U.D.id })).json.id;
  const m = (await P.post(`/api/app/chats/${cid}/messages`, { type: 'text', enc: ENC })).json;
  assert.equal((await P.put('/api/app/e2ee/history', { items: [{ m: m.id, b: 'H'.repeat(40) }] })).json.error, 'no_backup');
  const k = (await P.get('/api/app/e2ee/me')).json.key;
  await P.put('/api/app/e2ee/backup', { encPub: k.encPub, backup: 'B'.repeat(100) });
  assert.equal((await P.put('/api/app/e2ee/history', { items: [{ m: m.id, b: 'H'.repeat(40) }] })).json.saved, 1);
  assert.equal((await P.put('/api/app/e2ee/history', { items: [{ m: m.id, b: 'H'.repeat(40) }, { m: m.id, b: 'H'.repeat(40) }] })).json.saved, 1, 'повтор в одной порции не ломает сохранение');
  assert.deepEqual((await P.get(`/api/app/e2ee/history?chat=${cid}`)).json, [{ m: m.id, b: 'H'.repeat(40) }]);
  await X.put('/api/app/e2ee/key', { encPub: K('x'), sigPub: K('y') });
  await X.put('/api/app/e2ee/backup', { encPub: K('x'), backup: 'B'.repeat(100) });
  assert.equal((await X.put('/api/app/e2ee/history', { items: [{ m: m.id, b: 'H'.repeat(40) }] })).json.saved, 0, 'чужое сообщение не сохраняется');
  assert.deepEqual((await X.get(`/api/app/e2ee/history?chat=${cid}`)).json, []);
});
