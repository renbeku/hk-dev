// Консоль сервера в панели владельца: служба healkap-console (Python, pty) + API панели.
// Проверяем: без службы — понятная ошибка; открытие только владельцем с подтверждением ключом (без кода из аутентификатора);
// ввод доходит до bash, вывод приходит потоком; после обрыва потока вывод дочитывается с нужного места; закрытие.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, writeFileSync, readFileSync, mkdirSync, statSync, chmodSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, Client, Authenticator, cli, tokenFrom, ORIGIN } from './helpers.js';

const dir = mkdtempSync(path.join(tmpdir(), 'hkcon-')), sock = path.join(dir, 'c.sock');
process.env.HK_CONSOLE_SOCKET = sock;
const daemonPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../deploy/console.py');
let app, db, owner, admin, daemon, base, ownerKey;

before(async () => {
  process.env.HK_BACKUP_DIR = path.join(dir, 'bk');   // итог отката API читает из папки копий
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k = new Authenticator(); const c0 = new Client(app); await c0.enroll(token, k); await c0.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k); await owner.stepup(k); ownerKey = k;
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Adm', permissions: ['stats'] });
  admin = new Client(app); const ak = new Authenticator(); await admin.enroll(tokenFrom(inv.json.inviteLink), ak); await admin.login(ak);
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { daemon?.kill(); await app.close(); await db.end(); });

const startDaemon = async () => {
  const bk = path.join(dir, 'bk'); mkdirSync(bk);
  const fake = path.join(dir, 'fake-backup.sh');
  writeFileSync(fake, `#!/bin/sh\nprintf 'DUMP' > ${bk}/healkap-backup-$(date +%s%N).tar.gz.enc\necho done\n`); chmodSync(fake, 0o755);
  // Поддельный healkap-s3: одна копия в «хранилище»; get пишет её в указанный файл.
  const s3 = path.join(dir, 'fake-s3.sh');
  writeFileSync(s3, `#!/bin/sh\ncase "$1" in\n list-json) echo '{"enabled":true,"bucket":"b","items":[{"name":"healkap-backup-2026-01-01-000000.tar.gz.enc","size":5,"at":"2026-01-01T00:00:00.000Z"}]}' ;;\n get) [ "$2" = healkap-backup-2026-01-01-000000.tar.gz.enc ] && printf 'S3DMP' > "$3" || { echo 'ОШИБКА S3: S3 ответил 404 NoSuchKey'; exit 1; } ;;\nesac\n`); chmodSync(s3, 0o755);
  // Поддельный откат: проверяет, что ключ передан файлом, стирает его и пишет итог, как scripts/rollback.sh.
  const rb = path.join(dir, 'fake-rollback.sh');
  writeFileSync(rb, `#!/bin/sh\ngrep -q FAKEKEY "$2" || { printf '{"id":"r1","state":"failed","step":"decrypt","name":"%s","error":"bad_key","at":"2026-01-02T00:00:00Z"}' "$(basename "$1")" > "$3"; rm -f "$2"; exit 0; }\nrm -f "$2"\nprintf '{"id":"r1","state":"ok","step":"done","name":"%s","error":"","at":"2026-01-02T00:00:00Z"}' "$(basename "$1")" > "$3"\n`); chmodSync(rb, 0o755);
  const keys = path.join(dir, 'keys'); mkdirSync(keys);
  daemon = spawn('python3', [daemonPath], { env: { ...process.env, HK_CONSOLE_SOCKET: sock, HK_CONSOLE_CWD: dir, HK_CONSOLE_ALLOW_USER: 'nobody-such-user', HK_CONSOLE_BACKUP_DIR: bk, HK_CONSOLE_BACKUP_CMD: fake, HK_CONSOLE_S3_CMD: s3, HK_CONSOLE_ROLLBACK_CMD: rb, HK_CONSOLE_KEY_DIR: keys }, stdio: 'ignore' });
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
  await owner.stepup(ownerKey);   // каждое открытие консоли — свежее подтверждение ключом
  const r = await owner.post('/api/panel/console/open', { cols: 80, rows: 24 });
  assert.equal(r.status, 503); assert.equal(r.json.error, 'console_off');
});

test('консоль: только владелец, ввод и вывод, дочитывание после обрыва, закрытие', async () => {
  await startDaemon();
  assert.equal((await owner.get('/api/panel/console/status')).json.enabled, true);
  assert.equal((await admin.post('/api/panel/console/open', { cols: 80, rows: 24 })).status, 403);

  // Код из аутентификатора больше не нужен: достаточно владельца с подтверждением ключом.
  await owner.stepup(ownerKey);   // каждое открытие консоли — свежее подтверждение ключом
  const o = await owner.post('/api/panel/console/open', { cols: 100, rows: 30 });
  // подтверждение одноразовое: второе открытие без нового Face ID не проходит
  assert.equal((await owner.post('/api/panel/console/open', { cols: 100, rows: 30 })).json.error, 'stepup_required');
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
  await owner.stepup(ownerKey);   // каждое открытие консоли — свежее подтверждение ключом
  const o2 = await owner.post('/api/panel/console/open', { cols: 80, rows: 24 });
  assert.equal((await owner.post(`/api/panel/console/${o2.json.token}/close`, {})).status, 200);
  const e = await read(o2.json.token, 0, () => false);
  assert.ok(e.exit);
  const acts = (await db.query(`SELECT action FROM audit_log WHERE action LIKE 'console.%' ORDER BY id`)).rows.map((r) => r.action);
  assert.deepEqual(acts, ['console.open', 'console.open', 'console.close']);
  assert.equal((await owner.post('/api/panel/console/zz/input', { data: 'x' })).status, 400);
});

test('файлы: список, чтение, правка, переименование, папка, удаление, скачивание — только при открытом сеансе', async () => {
  await owner.stepup(ownerKey);   // каждое открытие консоли — свежее подтверждение ключом
  const tok = (await owner.post('/api/panel/console/open', { cols: 80, rows: 24 })).json.token;
  const fs = (body) => owner.post(`/api/panel/console/${tok}/fs`, body);
  const f = path.join(dir, 'app.conf'); writeFileSync(f, 'port=1\n'); chmodSync(f, 0o640);
  const ls = await fs({ op: 'list', path: dir });
  assert.equal(ls.status, 200); assert.ok(ls.json.items.some((i) => i.name === 'app.conf' && i.type === 'file' && i.mode === '-rw-r-----'));
  const rd = await fs({ op: 'read', path: f });
  assert.equal(rd.json.text, 'port=1\n'); assert.equal(typeof rd.json.mtime, 'string');
  const wr = await fs({ op: 'write', path: f, text: 'port=2\nпривет\n', mtime: rd.json.mtime });
  assert.equal(wr.status, 200); assert.equal(readFileSync(f, 'utf8'), 'port=2\nпривет\n'); assert.equal(statSync(f).mode & 0o777, 0o640);
  // правка поверх чужого изменения не проходит
  assert.equal((await fs({ op: 'write', path: f, text: 'x', mtime: rd.json.mtime })).json.error, 'fs_changed');
  assert.equal((await fs({ op: 'rename', path: f, name: 'new.conf' })).status, 200);
  assert.ok(existsSync(path.join(dir, 'new.conf')));
  assert.equal((await fs({ op: 'rename', path: path.join(dir, 'new.conf'), name: '../x' })).json.error, 'fs_bad_name');
  assert.equal((await fs({ op: 'mkdir', path: dir, name: 'sub' })).status, 200);
  assert.equal((await fs({ op: 'newfile', path: path.join(dir, 'sub'), name: 'a.txt' })).status, 200);
  assert.equal((await fs({ op: 'newfile', path: path.join(dir, 'sub'), name: 'a.txt' })).json.error, 'fs_exists');
  writeFileSync(path.join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 3]));
  assert.equal((await fs({ op: 'read', path: path.join(dir, 'bin.dat') })).json.binary, true);
  // скачивание потоком
  const big = Buffer.alloc(3 * 1024 * 1024 + 7, 7); writeFileSync(path.join(dir, 'big.bin'), big);
  const dl = await fetch(`${base}/api/panel/console/${tok}/download?path=${encodeURIComponent(path.join(dir, 'big.bin'))}`, { headers: { cookie: cookie(owner), 'x-hk-csrf': '1', origin: ORIGIN } });
  assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /big\.bin/);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(big));
  const miss = await fetch(`${base}/api/panel/console/${tok}/download?path=${encodeURIComponent(dir + '/nope')}`, { headers: { cookie: cookie(owner), 'x-hk-csrf': '1', origin: ORIGIN } });
  assert.equal(miss.status, 404);
  assert.equal((await fs({ op: 'delete', path: path.join(dir, 'sub') })).status, 200); assert.ok(!existsSync(path.join(dir, 'sub')));
  assert.equal((await fs({ op: 'delete', path: '/etc' })).json.error, 'fs_protected');
  assert.equal((await admin.post(`/api/panel/console/${tok}/fs`, { op: 'list', path: '/' })).status, 403);
  // без сеанса консоли файлы недоступны
  await owner.post(`/api/panel/console/${tok}/close`, {}); await new Promise((r) => setTimeout(r, 300));
  assert.equal((await fs({ op: 'list', path: dir })).json.error, 'fs_no_session');
  const acts = (await db.query(`SELECT after->>'op' AS op FROM audit_log WHERE action = 'console.file' ORDER BY ts, id`)).rows.map((r) => r.op);
  assert.deepEqual(acts, ['write', 'rename', 'mkdir', 'newfile', 'delete']);
});

test('резервные копии: список, «сделать сейчас», скачивание с подтверждением ключом', async () => {
  await owner.stepup(ownerKey);   // открытие консоли израсходовало подтверждение
  assert.deepEqual((await owner.get('/api/panel/backups')).json.backups, []);
  const r = await owner.post('/api/panel/backups/run', {});
  assert.equal(r.status, 200); assert.equal(r.json.ok, true); assert.equal(r.json.backups.length, 1);
  const name = r.json.backups[0].name;
  assert.equal((await owner.get('/api/panel/backups')).json.backups[0].name, name);
  assert.equal((await admin.post('/api/panel/backups/run', {})).status, 403);
  const dl = await fetch(`${base}/api/panel/backups/download?name=${name}`, { headers: { cookie: cookie(owner), 'x-hk-csrf': '1', origin: ORIGIN } });
  assert.equal(dl.status, 200); assert.equal(await dl.text(), 'DUMP');
  const bad = await fetch(`${base}/api/panel/backups/download?name=${encodeURIComponent('../../etc/passwd')}`, { headers: { cookie: cookie(owner), 'x-hk-csrf': '1', origin: ORIGIN } });
  assert.equal(bad.status, 400);
  const nf = await fetch(`${base}/api/panel/backups/download?name=healkap-backup-1.tar.gz`, { headers: { cookie: cookie(owner), 'x-hk-csrf': '1', origin: ORIGIN } });
  assert.equal(nf.status, 404);
});

test('копии в S3: список и скачивание через сервер', async () => {
  await owner.stepup(ownerKey);   // открытие консоли израсходовало подтверждение
  const l = await owner.get('/api/panel/backups/s3');
  assert.equal(l.status, 200); assert.equal(l.json.enabled, true); assert.equal(l.json.items[0].name, 'healkap-backup-2026-01-01-000000.tar.gz.enc');
  assert.equal((await admin.get('/api/panel/backups/s3')).status, 403);
  const name = l.json.items[0].name;
  const f = await owner.post('/api/panel/backups/s3/fetch', { name });
  assert.equal(f.status, 200); assert.equal(f.json.ok, true);
  const dl = await fetch(`${base}/api/panel/backups/download?name=${name}`, { headers: { cookie: cookie(owner), 'x-hk-csrf': '1', origin: ORIGIN } });
  assert.equal(dl.status, 200); assert.equal(await dl.text(), 'S3DMP');
  assert.equal((await owner.post('/api/panel/backups/s3/fetch', { name: 'healkap-backup-2027-01-01-000000.tar.gz.enc' })).json.error, 'backup_s3_failed');
  assert.equal((await owner.post('/api/panel/backups/s3/fetch', { name: '../x.tar.gz.enc' })).status, 400);
  assert.equal((await admin.post('/api/panel/backups/s3/fetch', { name })).status, 403);
  const acts = (await db.query(`SELECT result FROM audit_log WHERE action = 'backup.s3_fetch' ORDER BY ts, id`)).rows.map((r) => r.result);
  assert.deepEqual(acts, ['ok', 'failed']);
});

test('откат к копии из S3: только владелец со свежим Face ID, ключ не остаётся на диске, итог в журнале', async () => {
  const name = 'healkap-backup-2026-01-01-000000.tar.gz.enc', key = 'FAKEKEY' + 'A'.repeat(60);
  assert.equal((await admin.post('/api/panel/backups/rollback', { name, key })).status, 403);
  assert.equal((await owner.post('/api/panel/backups/rollback', { name: '../x.tar.gz.enc', key })).status, 400);
  await owner.stepup(ownerKey);
  assert.equal((await owner.post('/api/panel/backups/rollback', { name, key: 'короткий' })).status, 400);
  await owner.stepup(ownerKey);
  const r = await owner.post('/api/panel/backups/rollback', { name, key });
  assert.equal(r.status, 200); assert.equal(r.json.ok, true);
  // подтверждение одноразовое: следующий откат снова спросит Face ID
  assert.equal((await owner.post('/api/panel/backups/rollback', { name, key })).json.error, 'stepup_required');
  let st;
  for (let i = 0; i < 50; i++) { st = (await owner.get('/api/panel/backups/rollback')).json; if (st.state === 'ok') break; await new Promise((res) => setTimeout(res, 100)); }
  assert.equal(st.state, 'ok'); assert.equal(st.name, name);
  assert.deepEqual(readdirSync(path.join(dir, 'keys')), []);   // ключ стёрт
  await owner.get('/api/panel/backups/rollback');   // повторный запрос не дублирует запись в журнале
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'backup.rollback'`)).rows[0].n, 1);
  assert.equal((await owner.get('/api/panel/monitor')).json.rollback.state, 'ok');
  // неверный ключ: откат не выполняется, ключ тоже стирается
  await owner.stepup(ownerKey);
  assert.equal((await owner.post('/api/panel/backups/rollback', { name, key: 'B'.repeat(60) })).status, 200);
  for (let i = 0; i < 50; i++) { st = (await owner.get('/api/panel/backups/rollback')).json; if (st.state === 'failed') break; await new Promise((res) => setTimeout(res, 100)); }
  assert.equal(st.error, 'bad_key'); assert.deepEqual(readdirSync(path.join(dir, 'keys')), []);
});
