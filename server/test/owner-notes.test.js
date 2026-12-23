// «Заметки» владельца (HealKap Secure): только владелец, всё зашифровано, файлы по частям, отдача по Range, удаление.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db, owner, admin;
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(); const c0 = new Client(app); await c0.enroll(token, k); await c0.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Adm', permissions: ['stats'] });
  admin = new Client(app); const ak = new Authenticator(); await admin.enroll(tokenFrom(inv.json.inviteLink), ak); await admin.login(ak);
});
after(async () => { await app.close(); await db.end(); });

test('заметки: создание, правка, файл по частям, Range, шифрование, удаление', async () => {
  // nginx: путь заметок без «/» на конце, иначе список и создание (/notes) уходят в 301 и дают 404.
  assert.match(readFileSync(new URL('../deploy/install.sh', import.meta.url), 'utf8'), /location \^~ \/\$1\/api\/panel\/notes \{/);
  assert.equal((await admin.get('/api/panel/notes')).status, 403);
  assert.equal((await admin.post('/api/panel/notes', { title: 'x' })).status, 403);

  const c = await owner.post('/api/panel/notes', { title: 'Пароли от роутера', body: 'секретный текст заметки' });
  assert.equal(c.status, 200);
  const id = c.json.id;
  assert.equal((await owner.patch(`/api/panel/notes/${id}`, { body: 'новый секретный текст' })).status, 200);

  // Файл чуть больше двух частей по 1 МБ: начало как у PNG, чтобы тип определился по содержимому.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(2 * 1024 * 1024 + 12345)]);
  const up = await owner.upload(`/api/panel/notes/${id}/files?name=${encodeURIComponent('снимок.png')}`, png);
  assert.equal(up.status, 200, JSON.stringify(up.json));
  assert.equal(up.json.kind, 'image');
  assert.equal(up.json.size, png.length);
  assert.equal((await admin.upload(`/api/panel/notes/${id}/files?name=a.bin`, Buffer.from('x'.repeat(20)))).status, 403);

  const list = await owner.get('/api/panel/notes');
  assert.equal(list.json.length, 1);
  assert.equal(list.json[0].title, 'Пароли от роутера');
  assert.equal(list.json[0].body, 'новый секретный текст');
  assert.deepEqual(list.json[0].files.map((f) => [f.name, f.kind, f.size]), [['снимок.png', 'image', png.length]]);

  const fid = up.json.id;
  const full = await owner.get(`/api/panel/notes/files/${fid}`);
  assert.equal(full.status, 200);
  assert.ok(full.raw.equals(png));
  assert.equal(full.headers['content-type'], 'image/png');
  // Кусок на стыке первой и второй части.
  const from = 1024 * 1024 - 10, to = 1024 * 1024 + 20;
  const part = await owner.req('GET', `/api/panel/notes/files/${fid}`, undefined, undefined, { range: `bytes=${from}-${to}` });
  assert.equal(part.status, 206);
  assert.equal(part.headers['content-range'], `bytes ${from}-${to}/${png.length}`);
  assert.ok(part.raw.equals(png.subarray(from, to + 1)));
  assert.equal((await admin.get(`/api/panel/notes/files/${fid}`)).status, 403);

  // В базе нет открытого текста: ни заголовка, ни текста, ни имени файла, ни содержимого.
  const n = (await db.query('SELECT title_enc, body_enc FROM owner_notes WHERE id = $1', [id])).rows[0];
  assert.ok(!n.title_enc.includes('роутер') && !n.body_enc.includes('секрет'));
  assert.ok(n.title_enc.startsWith('fk1.'));
  const f = (await db.query('SELECT name_enc, chunks FROM owner_note_files WHERE id = $1', [fid])).rows[0];
  assert.ok(!f.name_enc.includes('снимок'));
  assert.equal(f.chunks, 3);
  const ch = (await db.query('SELECT data FROM owner_note_chunks WHERE file_id = $1 AND idx = 0', [fid])).rows[0].data;
  assert.ok(!ch.includes(png.subarray(0, 64)));

  // Пустой файл не принимается и не оставляет строк.
  assert.equal((await owner.upload(`/api/panel/notes/${id}/files?name=empty.txt`, Buffer.alloc(0))).status, 400);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM owner_note_files WHERE note_id = $1', [id])).rows[0].n, 1);

  assert.equal((await owner.req('DELETE', `/api/panel/notes/files/${fid}`)).status, 200);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM owner_note_chunks WHERE file_id = $1', [fid])).rows[0].n, 0);
  assert.equal((await owner.req('DELETE', `/api/panel/notes/${id}`)).status, 200);
  assert.equal((await owner.get('/api/panel/notes')).json.length, 0);
});
