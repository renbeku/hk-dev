// Обновление на настоящей Windows: node test-update.mjs <папка с новой версией> <установленный HealKap.exe> <новая версия>
// Прежняя версия настоящая, из Releases, в её app-update.yml вписан адрес http://localhost:8099/. Ставит она тот самый установщик и latest.yml, которые уйдут в Releases.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dir, exe, want] = process.argv.slice(2), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ps = (c) => execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).trim();
const version = () => ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`).split('.').slice(0, 3).join('.');
const asked = []; let broken = true;   // сначала отдаём испорченный файл: программа должна его отвергнуть
http.createServer((req, res) => {
  const name = path.posix.basename(new URL(req.url, 'http://x').pathname), file = path.join(dir, name); asked.push(name);
  if (!['latest.yml', 'HealKap-Setup.exe'].includes(name)) { res.statusCode = 404; return res.end(); }
  if (name.endsWith('.exe') && broken) { const b = readFileSync(file); b[b.length >> 1] ^= 255; return res.end(b); }
  res.setHeader('content-length', statSync(file).size); createReadStream(file).pipe(res);
}).listen(8099);

async function page() {
  for (let i = 0; i < 60; i++) { const t = await fetch('http://127.0.0.1:9333/json').then((r) => r.json()).catch(() => []); const p = t.find((x) => x.url.startsWith('https://healk.site/clinic/')); if (p) return new WebSocket(p.webSocketDebuggerUrl); await wait(1000); }
  throw new Error('окно программы не открылось');
}
const old = version(); assert.notEqual(old, want); console.log('Стоит версия', old);
spawn(exe, ['--remote-debugging-port=9333'], { detached: true, stdio: 'ignore' }).unref();
const ws = await page(); await new Promise((ok) => { ws.onopen = ok; });
let n = 0; const calls = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); calls.get(d.id)?.(d.result); };
const send = (method, params = {}) => new Promise((ok) => { calls.set(++n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
const until = async (what, code, sec) => { for (let i = 0; i < sec * 2; i++) { if (await js(code)) return console.log('OK  ', what); await wait(500); } throw new Error(`${what}: ${await js("JSON.stringify([document.querySelector('#upd')?.innerText])")}`); };
const shot = async (name) => { const r = await send('Page.captureScreenshot'); writeFileSync(path.join('shots', name + '.png'), Buffer.from(r.data, 'base64')); };
const press = (act) => js(`document.querySelector('#upd [data-upd=${act}]').click()`);

await until('плашка о новой версии', `document.querySelector('#upd')?.innerText.includes('${want}')`, 60); await shot('update-1');
assert.ok(!asked.includes('HealKap-Setup.exe'), 'без нажатия ничего не скачивается');
await press('download');
await until('испорченный файл отвергнут', "!!document.querySelector('#upd [data-upd=download]') && /интернет|internet/.test(document.querySelector('#upd').innerText)", 180);
assert.equal(version(), old);
broken = false; await press('download');
await until('файл скачан и проверен', "!!document.querySelector('#upd [data-upd=install]')", 180); await shot('update-2');
// Метка «файл из интернета» включает предупреждение SmartScreen. У файла, который скачала сама программа, её быть не должно.
const saved = ps("(Get-ChildItem \"$env:LOCALAPPDATA\" -Recurse -Filter HealKap-Setup.exe -ErrorAction SilentlyContinue | Where-Object FullName -like '*pending*' | Select-Object -First 1).FullName");
assert.ok(saved && existsSync(saved), 'скачанный файл не найден');
assert.equal(ps(`@(Get-Item -LiteralPath '${saved}' -Stream Zone.Identifier -ErrorAction SilentlyContinue).Count`), '0'); console.log('OK   метки «из интернета» на файле нет');
await wait(3000); assert.equal(version(), old, 'сама не ставится');
await press('install'); await wait(700); await shot('update-3'); await js("document.querySelector('#dlg [data-k=ok]').click()");
for (let i = 0; ; i++) { await wait(2000); let v = ''; try { v = version(); } catch { /* файл заменяется */ } if (v === want) break; assert.ok(i < 90, 'новая версия не встала: ' + v); }
console.log('OK   установлена версия', want);
for (let i = 0; ; i++) { if (ps('@(Get-Process HealKap -ErrorAction SilentlyContinue | Where-Object MainWindowTitle).Count') !== '0') break; assert.ok(i < 40, 'программа не открылась снова'); await wait(2000); }
console.log('OK   программа открылась снова');
process.exit(0);
