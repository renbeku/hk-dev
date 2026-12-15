// Консоль сервера в панели владельца: служба healkap-console (Python, pty) + API панели.
// Проверяем: без службы — понятная ошибка; открытие только владельцем с подтверждением ключом;
// ввод доходит до bash, вывод приходит потоком; после обрыва потока вывод дочитывается с нужного места; закрытие.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, Client, Authenticator, cli, tokenFrom, ORIGIN } from './helpers.js';

const dir = mkdtempSync(path.join(tmpdir(), 'hkcon-')), sock = path.join(dir, 'c.sock');
process.env.HK_CONSOLE_SOCKET = sock;
const daemonPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../deploy/console.py');
let app, db, owner, admin, daemon, base;

before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(); const c0 = new Client(app); await c0.enroll(token, k); await c0.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k); await owner.stepup(k);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Adm', permissions: ['stats'] });
  admin = new Client(app); const ak = new Authenticator(); await admin.enroll(tokenFrom(inv.json.inviteLink), ak); await admin.login(ak);
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { daemon?.kill(); await app.close(); await db.end(); });

const startDaemon = async () => {
  daemon = spawn('python3', [daemonPath], { env: { ...process.env, HK_CONSOLE_SOCKET: sock, HK_CONSOLE_CWD: dir, HK_CONSOLE_ALLOW_USER: 'nobody-such-user' }, stdio: 'ignore' });
  for (let i = 0; i < 50 && !existsSync(sock); i++) await new Promise((r) => setTimeout(r, 100));
};
const cookie = (c) => Object.entries(c.jar).map(([k, v]) => `${k}=${v}`).join('; ');

// Читает поток, пока условие не выполнится; возвращает текст и последнее смещение.
async function read(tok, offset, until, ms = 8000) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms);
  const r = await fetch(`${base}/api/panel/console/${tok}/stream?offset=${offset}`, { headers: { cookie: cookie(owner), 'x-hk-csrf': '1', origin: ORIGIN }, signal: ac.signal });
  assert.equal(r.status, 200);
  let text = '', end = offset, exit = null, rest = '';
  try {
    for await (const chunk of r.body) {
      rest += Buffer.from(chunk).toString();
      const lines = rest.split('\n'); rest = lines.pop();
      for (const l of lines) {
        if (!l) continue;
        const m = JSON.parse(l);
        if (m.x) exit = m.x;
        else { text += Buffer.from(m.d, 'base64').toString(); end = m.o + Buffer.from(m.d, 'base64').length; }
      }
      if (exit || until(text)) break;
    }
  } catch (e) { if (e.name !== 'AbortError') throw e; }
  clearTimeout(timer); ac.abort();
  return { text, end, exit };
}

test('консоль выключена: панель получает console_off', async () => {
  assert.equal((await owner.get('/api/panel/console/status')).json.enabled, false);
  const r = await owner.post('/api/panel/console/open', { cols: 80, rows: 24 });
  assert.equal(r.status, 503); assert.equal(r.json.error, 'console_off');
});

test('консоль: только владелец, ввод и вывод, дочитывание после обрыва, закрытие', async () => {
  await startDaemon();
  assert.equal((await owner.get('/api/panel/console/status')).json.enabled, true);
  assert.equal((await admin.post('/api/panel/console/open', { cols: 80, rows: 24 })).status, 403);

  const o = await owner.post('/api/panel/console/open', { cols: 100, rows: 30 });
  assert.equal(o.status, 200); const tok = o.json.token; assert.match(tok, /^[0-9a-f]{32}$/);
  assert.equal((await admin.post(`/api/panel/console/${tok}/input`, { data: 'id\n' })).status, 403);

  assert.equal((await owner.post(`/api/panel/console/${tok}/input`, { data: 'echo HK$((40+2))OK; stty size\n' })).status, 200);
  const a = await read(tok, 0, (t) => /HK42OK[\s\S]*30 100/.test(t));
  assert.match(a.text, /HK42OK/); assert.match(a.text, /30 100/);

  // Поток оборвался; команда продолжает работать; при переподключении приходит только новое
  assert.equal((await owner.post(`/api/panel/console/${tok}/resize`, { cols: 60, rows: 20 })).status, 200);
  await owner.post(`/api/panel/console/${tok}/input`, { data: 'sleep 0.3; echo AFTER$((1+1)); stty size\n' });
  await new Promise((r) => setTimeout(r, 800));
  const b = await read(tok, a.end, (t) => /AFTER2[\s\S]*20 60/.test(t));
  assert.match(b.text, /AFTER2/); assert.doesNotMatch(b.text, /HK42OK/);

  // exit завершает сеанс: поток получает x, повторное подключение — gone
  await owner.post(`/api/panel/console/${tok}/input`, { data: 'exit 3\n' });
  const c = await read(tok, b.end, () => false);
  assert.deepEqual(c.exit, { code: 3 });
  const d = await read(tok, c.end, () => false);
  assert.deepEqual(d.exit, { code: 3 });
  const g = await read('0'.repeat(32), 0, () => false);
  assert.equal(g.exit.error, 'gone');

  // Закрытие кнопкой и журнал
  const o2 = await owner.post('/api/panel/console/open', { cols: 80, rows: 24 });
  assert.equal((await owner.post(`/api/panel/console/${o2.json.token}/close`, {})).status, 200);
  const e = await read(o2.json.token, 0, () => false);
  assert.ok(e.exit);
  const acts = (await db.query(`SELECT action FROM audit_log WHERE action LIKE 'console.%' ORDER BY id`)).rows.map((r) => r.action);
  assert.deepEqual(acts, ['console.open', 'console.open', 'console.close']);
  assert.equal((await owner.post('/api/panel/console/zz/input', { data: 'x' })).status, 400);
});
