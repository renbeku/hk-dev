// Программу закрыли и открыли снова: node test-reopen.mjs. Настоящее окно программы и сервер с выдуманными данными, который помнит, закрыт ли сеанс.
// Данные нельзя получить, пока сервер не подтвердил блокировку: проверяем после обычного запуска, сбоя, ответа с ошибкой и у общего входа медцентра.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), PORT = 9444, PIN = '482915';
const VERSION = createRequire(import.meta.url)('./package.json').version;
const S = { staff: true, locked: false, shared: false, broken: false }; let log = [];
const ME = { id: '1', login: 'clinic1', name: 'Test Clinic', city: 'Ереван', role: 'clinic', photo: null };
const MEMBER = { id: '1', name: 'Test Owner', position: 'Владелец', role: 'owner', permissions: ['appts.view', 'patients'] };
const ways = { passkey: false, code: true };
function answer(method, url, body) {
  const staff = url.startsWith('/clinic/api/'), key = url.replace(/^.*\/api\/app\//, '');
  if (S.broken) return [503, { error: 'maintenance' }];
  if (key === 'auth/login') { S.shared = body.password === 'right'; return S.shared ? [200, { me: { ...ME, lockMinutes: 5 } }] : [401, { error: 'bad_credentials' }]; }
  if (staff ? !S.staff : !S.shared) return [401, { error: 'unauthorized' }];
  if (key === 'clinic/lock') { S.locked = true; return [200, { ok: true }]; }
  if (key === 'auth/logout') { S.shared = false; return [200, { ok: true }]; }
  if (key === 'clinic/state') return [200, { locked: S.locked, pin: true, ways, name: MEMBER.name, device: 'PC' }];
  if (key === 'clinic/unlock') { if (body.pin !== PIN) return [401, { error: 'bad_pin' }]; S.locked = false; return [200, { ok: true }]; }
  if (staff && S.locked) return [423, { error: 'locked' }];
  if (key === 'me') return [200, { ...ME, lockMinutes: 5 }];
  if (key === 'clinic/me') return [200, { member: MEMBER, device: { id: '1', name: 'PC' }, lockMinutes: 5, pin: true, ways, clinic: { number: 'HK M 000001', status: 'active', plan: 'free' } }];
  if (key === 'clinic/branches') return [200, []];
  if (key === 'notifications') return [200, { items: [], unread: 0 }];
  return [404, { error: 'not_found' }];
}
const server = http.createServer(async (q, r) => {
  let raw = ''; for await (const c of q) raw += c;
  const url = q.url.split('?')[0], [status, out] = answer(q.method, url, raw ? JSON.parse(raw) : {});
  log.push(`${url.replace('/api/app', '')} ${status}`);
  r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(out));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const env = { ...process.env, HK_SERVER: `http://127.0.0.1:${server.address().port}`, HK_USER_DATA: mkdtempSync(path.join(os.tmpdir(), 'hk-reopen-')) };
const electron = createRequire(import.meta.url)('electron'), here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
let child, ws, n = 0; const calls = new Map();
const send = (method, params = {}) => new Promise((ok) => { calls.set(++n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
async function open() {
  log = [];
  child = spawn(electron, ['.', `--remote-debugging-port=${PORT}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { cwd: here, env, stdio: 'ignore' });
  for (let i = 0; ; i++) {
    const t = (await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => [])).find((x) => x.url.startsWith('https://healk.site/clinic/'));
    if (t) { ws = new WebSocket(t.webSocketDebuggerUrl); break; }
    assert.ok(i < 60, 'окно не открылось'); await wait(500);
  }
  await new Promise((ok) => { ws.onopen = ok; });
  ws.onmessage = (m) => { const d = JSON.parse(m.data); calls.get(d.id)?.(d.result ?? {}); };
}
const mark = async (version) => { child = spawn(electron, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'test-mark.cjs', env.HK_USER_DATA, version], { cwd: here, env, stdio: 'ignore' }); await gone(); };
const gone = () => new Promise((ok) => { child.exitCode === null && child.signalCode === null ? child.once('exit', ok) : ok(); });
const close = async () => { send('Page.close'); await gone(); await wait(1000); };           // как крестик: окно закрылось, программа вышла
const crash = async () => { child.kill('SIGKILL'); await gone(); await wait(1500); };
const until = async (what, code) => { for (let i = 0; i < 40; i++) { if (await js(code)) return console.log('OK  ', what); await wait(300); } throw new Error(`${what}: ${await js('document.body.innerText')}\n${log.join('\n')}`); };
const quiet = (what) => { const bad = log.filter((x) => !/(clinic\/(lock|state|unlock)|auth\/logout|\/me 4\d\d)/.test(x)); assert.deepEqual(bad, [], what); assert.match(log[0], /^\/clinic\/clinic\/lock/, log.join()); console.log('OK  ', what); };
const type = (sel, v) => js(`(() => { const i = document.querySelector('${sel}'); i.value = '${v}'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const LOCK = "!!document.querySelector('.login .pin[name=pin]')", HOME = "!!document.querySelector('#nav')";

try {
  await open(); await until('первый запуск с открытым сеансом: просит код пароль', LOCK); quiet('до кода данные не запрашивались');
  await type('.login .pin', '000000'); await until('неверный код не открывает', "!!document.querySelector('.login .error')?.textContent"); assert.equal(await js(HOME), false);
  await type('.login .pin', PIN); await until('код открывает кабинет', HOME);
  await js('location.reload()'); await wait(1500); await until('обновление страницы внутри программы не закрывает', HOME);
  await close(); assert.equal(S.locked, false);
  await open(); await until('после закрытия и открытия снова просит код', LOCK); quiet('и данные не запрашивались');
  await type('.login .pin', PIN); await until('код открывает кабинет', HOME);
  // Обновление: программа сама закрылась и открылась. Код не просит один раз и только на той версии, на которую обновлялась. На Linux без хранилища ключей отметки нет.
  if (process.platform !== 'linux') {
    await close(); await mark(VERSION);
    await open(); await until('после обновления кабинет открыт без кода', HOME); assert.ok(!log.some((x) => x.includes('/clinic/lock')), log.join());
    await close(); await open(); await until('следующее открытие снова просит код', LOCK); quiet('и данные не запрашивались');
    await type('.login .pin', PIN); await until('код открывает кабинет', HOME);
    await close(); await mark('0.0.1');
    await open(); await until('отметка другой версии не действует', LOCK);
    await close(); assert.equal(S.locked, true); await mark(VERSION);
    await open(); await until('экран, закрытый до обновления, остаётся закрытым', LOCK);
    await type('.login .pin', PIN); await until('код открывает кабинет', HOME);
  }
  await crash(); S.broken = true;
  await open(); await until('после сбоя, сервер не подтвердил блокировку: данных нет', "document.querySelectorAll('.login .btn').length === 1"); quiet('и не запрашивались'); assert.equal(await js(HOME), false);
  S.broken = false; await js("document.querySelector('.login .btn').click()"); await until('сервер ответил: просит код', LOCK);
  await close(); Object.assign(S, { staff: false, shared: false });
  await open(); await until('вход для сотрудников', "!!document.querySelector('.login')"); await wait(800);
  await js("[...document.querySelectorAll('.login .link')].find((b) => b.dataset.link === 'shared')?.click()"); await until('общий вход', "!!document.querySelector('[name=password]')");
  await type('[name=login]', 'clinic1'); await type('[name=password]', 'right'); await js("document.querySelector('.login .primary').click()"); await until('общий вход открыт', HOME);
  await close(); assert.equal(S.shared, true);
  await open(); await until('общий вход после открытия снова просит пароль', "document.querySelector('[name=login]')?.value === 'clinic1' && !document.querySelector('[name=password]').value"); quiet('и данные не запрашивались'); assert.equal(S.shared, false);
  await close(); console.log('Проверка повторного открытия прошла'); process.exit(0);
} catch (e) { console.error(e); child?.kill('SIGKILL'); process.exit(1); }
