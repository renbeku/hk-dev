// Дипломы и сертификаты с фото: врач загружает, модератор проверяет; одобренные видны на странице врача.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';

let app, db;
const S = {};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0300050001ff0ad1a3b50000000049454e44ae426082', 'hex');
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  const k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  const owner = new Client(app); await owner.login(k1); await owner.stepup(k1);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Mod', permissions: ['verify_review'] });
  const k = new Authenticator(); S.mod = new Client(app); await S.mod.enroll(tokenFrom(inv.json.inviteLink), k); await S.mod.login(k);
  for (const [name, phone] of [['dr', '+37499620001'], ['pt', '+37499620002']]) {
    const u = new Client(app);
    assert.equal((await u.post('/api/app/auth/sms/verify', { phone, code: '123456' })).status, 200);
    S[name] = { c: u, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id };
  }
  await db.query(`UPDATE users SET role = 'doctor' WHERE id = $1`, [S.dr.id]);
  await db.query(`INSERT INTO profiles(user_id, kind, nick, published, education) VALUES($1, 'doctor', 'dr_diploma', true, '[{"title":"Запись HealKap","place":"","year":null}]')`, [S.dr.id]);
});
after(async () => { await app.close(); await db.end(); });

test('дипломы: врач загружает, модератор одобряет — диплом с фото виден на странице; отклонение с причиной', async () => {
  const dr = S.dr.c;
  const up = await dr.upload('/api/app/me/diplomas?title=' + encodeURIComponent('Диплом терапевта') + '&place=' + encodeURIComponent('ЕГМУ') + '&year=2012', PNG);
  assert.equal(up.status, 200); assert.equal(up.json.status, 'pending');
  assert.equal((await dr.upload('/api/app/me/diplomas?title=x', Buffer.from('не картинка'))).status, 400);
  assert.equal((await dr.upload('/api/app/me/diplomas?title=x&year=1800', PNG)).status, 400);
  assert.equal((await S.pt.c.upload('/api/app/me/diplomas?title=x', PNG)).status, 403, 'пациент не загружает дипломы');
  assert.equal((await S.pt.c.get(up.json.url)).status, 404, 'чужой не видит файл на проверке');
  // пока на проверке — на странице нет
  let pub = (await new Client(app).get('/api/public/profile/dr_diploma')).json;
  assert.deepEqual(pub.education.map((e) => e.title), ['Запись HealKap']);
  // модератор видит заявку и файл, одобряет
  const q = (await S.mod.get('/api/panel/diplomas')).json;
  assert.equal(q.length, 1); assert.equal(q[0].title, 'Диплом терапевта');
  assert.equal((await S.mod.get(`/api/panel/diplomas/${q[0].id}/file`)).status, 200);
  assert.equal((await S.mod.post(`/api/panel/diplomas/${q[0].id}/approve`, {})).status, 200);
  pub = (await new Client(app).get('/api/public/profile/dr_diploma')).json;
  const d = pub.education.find((e) => e.title === 'Диплом терапевта');
  assert.ok(d && d.place === 'ЕГМУ' && d.year === 2012 && d.photo === '/api/public/diplomas/' + up.json.id);
  assert.equal((await new Client(app).get(d.photo)).status, 200, 'фото одобренного диплома открывается на сайте');
  const dir = (await S.pt.c.get('/api/app/directory')).json.find((x) => x.id === S.dr.id);
  assert.ok(dir.education.some((e) => e.photo === '/api/app/diplomas/' + up.json.id), 'в приложении диплом с фото');
  assert.equal((await S.pt.c.get('/api/app/diplomas/' + up.json.id)).status, 200);
  assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'diploma_approved'`, [S.dr.id])).rows[0].n, 1);
  // второй — отклонён с причиной; его фото никому, кроме врача, не видно
  const up2 = await dr.upload('/api/app/me/diplomas?title=' + encodeURIComponent('Сертификат'), PNG);
  assert.equal((await S.mod.post(`/api/panel/diplomas/${up2.json.id}/reject`, { reason: 'Фото нечитаемое' })).status, 200);
  const mine = (await dr.get('/api/app/me/diplomas')).json.items;
  assert.equal(mine.find((x) => x.id === up2.json.id).note, 'Фото нечитаемое');
  assert.equal((await S.pt.c.get('/api/app/diplomas/' + up2.json.id)).status, 404);
  assert.equal((await new Client(app).get('/api/public/diplomas/' + up2.json.id)).status, 404);
  // удаление врачом убирает диплом со страницы
  assert.equal((await dr.req('DELETE', '/api/app/me/diplomas/' + up.json.id)).status, 200);
  pub = (await new Client(app).get('/api/public/profile/dr_diploma')).json;
  assert.ok(!pub.education.some((e) => e.photo));
});
