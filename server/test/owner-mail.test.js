// «Отправленные» в панели: только владелец, письмо уходит по SMTP и попадает в «Отправленные» зашифрованным, неудачное не попадает.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db, smtp, owner, admin;
const mails = [];
before(async () => {
  // Простой SMTP-сервер: адреса reject@ отклоняет, остальные письма складывает в mails.
  smtp = net.createServer((s) => {
    let data = false, buf = '', msg = '';
    s.write('220 test\r\n');
    s.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; mails.push(msg); msg = ''; s.write('250 ok\r\n'); } else msg += line + '\n'; continue; }
        if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) s.write('235 ok\r\n');
        else if (/^RCPT TO:<reject@/i.test(line)) s.write('550 no such user\r\n');
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
        else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  process.env.HK_SMTP_URL = `smtp://u:p@127.0.0.1:${smtp.address().port}`;
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(); const c0 = new Client(app); await c0.enroll(token, k); await c0.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Adm', permissions: ['stats'] });
  admin = new Client(app); const ak = new Authenticator(); await admin.enroll(tokenFrom(inv.json.inviteLink), ak); await admin.login(ak);
});
after(async () => { delete process.env.HK_SMTP_URL; smtp.close(); await app.close(); await db.end(); });

const count = async () => (await db.query('SELECT count(*)::int AS n FROM owner_mail')).rows[0].n;

test('«Отправленные»: письмо попадает в список зашифрованным, неудачное не попадает', async () => {
  const to = 'clinic@example.com', send = (c, v) => c.post('/api/panel/monitor/mail-test', { to: v });
  assert.equal((await send(admin, to)).status, 403);
  assert.equal((await admin.get('/api/panel/mail')).status, 403);
  assert.deepEqual((await owner.get('/api/panel/mail')).json, { items: [], more: false });

  const r = await send(owner, to);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.saved, true);
  assert.equal(mails.length, 1);
  assert.match(mails[0], /^To: clinic@example\.com$/m);

  const list = (await owner.get('/api/panel/mail')).json;
  assert.deepEqual(list.items.map((x) => [x.to, x.subject]), [[to, 'HealKap: тестовое письмо']]);
  const id = list.items[0].id;
  assert.match((await owner.get(`/api/panel/mail/${id}`)).json.text, /Это тестовое письмо/);
  assert.equal((await admin.get(`/api/panel/mail/${id}`)).status, 403);

  const row = (await db.query('SELECT to_enc, subject_enc, body_enc FROM owner_mail')).rows[0];
  for (const v of Object.values(row)) assert.ok(v.startsWith('fk1.'));
  const log = (await db.query(`SELECT * FROM audit_log WHERE action = 'mail.send'`)).rows;
  assert.equal(log.length, 1);
  assert.ok(!JSON.stringify(log).includes(to));

  const bad = await send(owner, 'reject@example.com');
  assert.equal(bad.status, 502);
  assert.match(bad.json.message, /550/);
  assert.equal(await count(), 1);
});

test('«Отправленные»: по 30 писем, следующая страница без повторов', async () => {
  const src = (await db.query('SELECT * FROM owner_mail')).rows[0];
  const { sealStr } = await import('../src/filekey.js');
  const { randomUUID } = await import('node:crypto');
  for (let i = 0; i < 34; i++) {
    const id = randomUUID(), f = (v, n) => sealStr(app.cfg.fileKey, v, `owner_mail|${id}|${n}`);
    await db.query('INSERT INTO owner_mail(id, owner_id, to_enc, subject_enc, body_enc, sent_at) VALUES($1,$2,$3,$4,$5,$6)', [id, src.owner_id, f('a@example.com', 'to'), f('n' + i, 'subject'), f('t', 'body'), src.sent_at]);
  }
  const a = (await owner.get('/api/panel/mail')).json, b = (await owner.get(`/api/panel/mail?before=${a.items.at(-1).id}`)).json;
  assert.deepEqual([a.items.length, a.more, b.items.length, b.more], [30, true, 5, false]);
  assert.equal(new Set([...a.items, ...b.items].map((x) => x.id)).size, 35);
});
