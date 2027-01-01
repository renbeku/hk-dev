// «Мои документы»: хранятся на сервере, видны и доступны только владельцу; фото со страницы аккаунта — в общем списке.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';

let app, db;
const U = {};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0300050001ff0ad1a3b50000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
before(async () => {
  ({ app, db } = await setup());
  for (const [name, phone] of [['A', '+37499610001'], ['B', '+37499610002']]) {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456' })).status, 200);
    U[name] = { c, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id };
  }
});
after(async () => { await app.close(); await db.end(); });

test('мои документы: загрузка, список, файл, удаление; чужой не видит', async () => {
  const { c } = U.A;
  assert.equal((await c.get('/api/app/me/documents')).json.items.length, 0);
  const p = await c.upload('/api/app/me/documents?name=' + encodeURIComponent('Снимок.png') + '&kind=xray', PNG);
  assert.equal(p.status, 200); assert.equal(p.json.kind, 'xray'); assert.equal(p.json.name, 'Снимок.png');
  const f = await c.upload('/api/app/me/documents?name=analiz.pdf', PDF);
  assert.equal(f.status, 200); assert.equal(f.json.kind, 'file');
  assert.equal((await c.upload('/api/app/me/documents?name=x.txt', Buffer.from('просто текст, не документ'))).status, 400);
  const list = (await c.get('/api/app/me/documents')).json.items;
  assert.deepEqual(list.map((d) => d.name), ['analiz.pdf', 'Снимок.png']);
  assert.equal((await c.get(p.json.url)).status, 200);
  // чужой: ни списка, ни файла, ни удаления
  assert.equal((await U.B.c.get('/api/app/me/documents')).json.items.length, 0);
  assert.equal((await U.B.c.get(p.json.url)).status, 404);
  assert.equal((await U.B.c.req('DELETE', p.json.url)).status, 404);
  assert.equal((await new Client(app).get('/api/app/me/documents')).status, 401);
  // удаление
  assert.equal((await c.req('DELETE', f.json.url)).status, 200);
  assert.deepEqual((await c.get('/api/app/me/documents')).json.items.map((d) => d.name), ['Снимок.png']);
});

test('мои документы: фото со страницы аккаунта (галерея) в списке, фото профиля — нет', async () => {
  const { c, id } = U.B;
  await db.query(`INSERT INTO profiles(user_id, kind) VALUES($1, 'doctor') ON CONFLICT DO NOTHING`, [id]);
  await db.query(`INSERT INTO profile_media(profile_id, kind, mime, size, data) VALUES($1,'gallery','image/png',$2,$3),($1,'avatar','image/png',$2,$3)`, [id, PNG.length, PNG]);
  const items = (await c.get('/api/app/me/documents')).json.items;
  assert.equal(items.length, 1); assert.equal(items[0].source, 'page'); assert.equal(items[0].own, false);
  assert.match(items[0].url, /^\/api\/app\/profile-media\//);
});

test('мои документы зашифрованы: сервер хранит шифротекст и конверт, имени и типа не знает; старые открытые заменяются', async () => {
  const { c } = U.A, B = U.B.c;
  const env = JSON.stringify({ v: 1, e: 'AAAA', w: 'BBBB', iv: 'CCCC', miv: 'DDDD', m: 'EEEE' });
  const CT = Buffer.from('ШИФРОТЕКСТ не похож на файл');
  const up = (url, body, h, m = 'POST') => c.req(m, url, body, 'application/octet-stream', h);
  // зашифрованный: содержимое не проверяется, имя пустое
  const p = await up('/api/app/me/documents?kind=xray&name=' + encodeURIComponent('МРТ.png'), CT, { 'x-hk-doc-enc': env });
  assert.equal(p.status, 200); assert.equal(p.json.name, ''); assert.equal(p.json.enc, env); assert.equal(p.json.kind, 'xray');
  const row = (await db.query('SELECT name, mime, data, enc FROM user_documents WHERE id = $1', [p.json.id])).rows[0];
  assert.equal(row.name, ''); assert.equal(row.mime, 'application/octet-stream'); assert.deepEqual(row.data, CT); assert.equal(row.enc, env);
  const g = await c.get(p.json.url);
  assert.equal(g.status, 200); assert.equal(g.headers['content-type'], 'application/octet-stream'); assert.equal(g.headers['cache-control'], 'private, no-store');
  assert.ok((await c.get('/api/app/me/documents')).json.items.some((d) => d.id === p.json.id && d.enc === env));
  // неверный конверт отклоняется
  assert.equal((await up('/api/app/me/documents', CT, { 'x-hk-doc-enc': '<script>' })).status, 400);
  // замена старого открытого документа зашифрованным: только свой и только один раз
  const old = await c.upload('/api/app/me/documents?name=analiz.pdf', PDF);
  assert.equal((await B.req('PUT', old.json.url, CT, 'application/octet-stream', { 'x-hk-doc-enc': env })).status, 404);
  assert.equal((await up(old.json.url, CT, {}, 'PUT')).status, 400);
  assert.equal((await up(old.json.url + '?kind=file', CT, { 'x-hk-doc-enc': env }, 'PUT')).status, 200);
  const r2 = (await db.query('SELECT name, data, enc FROM user_documents WHERE id = $1', [old.json.id])).rows[0];
  assert.equal(r2.name, ''); assert.deepEqual(r2.data, CT); assert.equal(r2.enc, env);
  assert.equal((await up(old.json.url, PDF, { 'x-hk-doc-enc': env }, 'PUT')).status, 404);   // уже зашифрован — не перезаписать
});

test('concurrent legacy and encrypted uploads share the 300-document limit', async () => {
  const { c, id } = U.A;
  const env = JSON.stringify({ v: 1, e: 'AAAA', w: 'BBBB', iv: 'CCCC', miv: 'DDDD', m: 'EEEE' });
  const ct = Buffer.from('synthetic ciphertext');
  // Synthetic seed only: reach 299 saved documents before submitting six normal uploads.
  await db.query("DELETE FROM user_documents WHERE user_id=$1", [id]);
  await db.query("INSERT INTO user_documents(user_id,kind,mime,name,size,data) SELECT $1,'file','application/pdf','synthetic.pdf',$2,$3 FROM generate_series(1,299)", [id, PDF.length, PDF]);
  const all = await Promise.all(Array.from({ length: 6 }, (_, n) => n % 2
    ? c.req('POST', '/api/app/me/documents?kind=file', ct, 'application/octet-stream', { 'x-hk-doc-enc': env })
    : c.upload('/api/app/me/documents?name=synthetic.pdf', PDF)));
  const count = (await db.query('SELECT count(*)::int n FROM user_documents WHERE user_id=$1', [id])).rows[0].n;
  assert.equal(count, 300, JSON.stringify(all.map(r => [r.status, r.json?.error])));
  assert.equal(all.filter(r => r.status === 200).length, 1);
  assert.equal(all.filter(r => r.status === 400 && r.json.error === 'too_many_documents').length, 5);
  assert.equal((await c.get('/api/app/me/documents')).json.items.length, 300);
});
