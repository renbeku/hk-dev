// Проверка кабинета медцентра (clinic/) и программы (desktop/) без запуска окна: node check.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const { apiAllowed, resolveFile, cleanHeaders, pickHeaders } = createRequire(import.meta.url)('./proxy.cjs');
const root = path.join(dir, '..'), ui = path.join(root, 'clinic');
const files = [...['main.cjs', 'preload.cjs', 'proxy.cjs', 'update.cjs', 'test-window.cjs', 'test-update.mjs', 'test-reopen.mjs', 'test-download.cjs'].map((f) => path.join(dir, f)), ...readdirSync(ui, { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(ui, f))];
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
execFileSync(process.execPath, [path.join(dir, 'test-download.cjs')], { stdio: 'inherit' });
// Имя из общего модуля кабинета, использованное без import, роняет раздел только при открытии, node --check этого не видит.
const mjs = files.filter((f) => f.startsWith(ui)).map((f) => [path.relative(ui, f), readFileSync(f, 'utf8')]);
const names = new Set(mjs.flatMap(([, s]) => [...s.matchAll(/^export (?:async )?(?:const|let|function\*?) (\w+)/gm)].map((m) => m[1])));
for (const [f, s] of mjs) for (const n of names) {
  if (!new RegExp(`(?:\\$\\{|[(,=?:&|!\\[]|\\breturn|\\bawait|=>)\\s*${n}(?:\\(|\\s+(?:\\?|&&|\\|\\|))`).test(s)) continue;
  assert.match(s, new RegExp(`import\\s*\\{[^}]*\\b${n}\\b|function\\*? ${n}\\(|(?:const|let) [^;\\n]*?\\b${n}\\b\\s*[=,}\\]]|\\(\\{?[\\w\\s,]*\\b${n}\\b[\\w\\s,]*\\}?\\)\\s*(?:=>|\\{)|\\b${n} =>`), `${f}: ${n} без import`);
}

for (const p of ['/api/app/me', '/api/public/config', '/clinic/api/app/clinic/me']) assert.ok(apiAllowed(p), p);
for (const p of ['/api/panel/accounts', '/clinic/api/panel/clinics', '/clinic/api/health', '/api/health', '/garant/', '/api/app']) assert.ok(!apiAllowed(p), p);
assert.equal(resolveFile('/clinic/', root), path.join(ui, 'index.html'));
for (const f of ['e2ee.js', 'callsound.js', 'crop.js', 'crop.css']) assert.equal(resolveFile('/' + f, root), path.join(root, f));
// Картинки, которые просит кабинет, есть на диске, открываются в программе и попадают в установщик.
const packed = JSON.parse(readFileSync(path.join(dir, 'package.json'))).build.extraResources.map((r) => r.from && path.join(dir, r.from));
for (const f of ['e2ee.js', 'callsound.js', 'crop.js', 'crop.css']) assert.ok(packed.includes(path.join(root, f)), `${f}: нет в установщике`);
for (const f of ['subscription.mjs', 'main.mjs', 'app.css', 'pages/calendar.mjs']) for (const [, d, n] of readFileSync(path.join(ui, f), 'utf8').matchAll(/(?:\/assets\/(icons|badges)\/|')([a-z0-9-]+\.(?:png|svg))/g)) {
  const file = path.join(root, 'assets', d || 'badges', n);
  assert.equal(resolveFile(`/assets/${d || 'badges'}/${n}`, root), file); assert.ok(readFileSync(file).length); assert.ok(packed.includes(file), `${n}: нет в установщике`);
}
for (const p of ['/', '/app.js', '/server/src/config.js', '/clinic/../server/src/config.js', '/clinic/%2e%2e/admin/panel.js', '/clinic/..%5cadmin%5cpanel.js', '/assets/icons/../../sw.js', '/clinic/%00.css', '/%', '//clinic/../sw.js']) assert.equal(resolveFile(p, root), null, p);
assert.equal(cleanHeaders(new Headers({ 'set-cookie': 'a=b', 'content-type': 'image/png' })).get('set-cookie'), null);
assert.deepEqual(pickHeaders(new Headers({ cookie: 'x', 'x-hk-csrf': '1' })), { 'x-hk-csrf': '1' });
// Новые версии программа берёт только из Releases этого репозитория по https; имя файла постоянное.
const build = JSON.parse(readFileSync(path.join(dir, 'package.json'))).build;
assert.deepEqual(build.publish, { provider: 'generic', url: 'https://github.com/renbeku/hk-dev/releases/latest/download/' });
assert.equal(build.nsis.artifactName, 'HealKap-Setup.${ext}');
assert.ok(build.files.includes('update.cjs'));
// На Windows git отдаёт строки с \r\n.
const text = (f) => readFileSync(path.join(root, f), 'utf8').replace(/\r/g, '');
// Кабинет и панель называют одно и то же одинаково, а права совпадают с сервером.
const panel = text('admin/panel.js');
const map = (src, name) => new Function('tr', `return ${new RegExp(`const ${name} = (\\{[\\s\\S]*?\\n?\\});?\\n`).exec(src)[1]}`)((x) => x);
const cab = (f) => text('clinic/' + f), first = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
assert.deepEqual(map(cab('perms.mjs'), 'PERM'), map(panel, 'CL_PERM'));
assert.deepEqual(map(cab('perms.mjs'), 'ROLE'), map(panel, 'CL_ROLE'));
assert.deepEqual(map(cab('perms.mjs'), 'POST'), map(panel, 'CL_POST'));
assert.deepEqual(map(cab('perms.mjs'), 'CLINIC'), first(map(panel, 'CL_ST')));
assert.deepEqual(map(cab('perms.mjs'), 'PLAN'), map(panel, 'PLAN_BADGE'));
assert.deepEqual(first(map(cab('pages/devices.mjs'), 'ST')), first(map(panel, 'CL_DEV')));
assert.deepEqual(map(cab('pages/history.mjs'), 'ACT'), map(panel, 'CL_ACT'));
assert.deepEqual(map(cab('appts.mjs'), 'ST'), first(map(panel, 'REC_ST')));
const server = text('server/src/clinic.js'), list = (n) => new Function(`return ${new RegExp(`export const ${n} = (\\[[^\\]]*\\])`).exec(server)[1]}`)();
assert.deepEqual(list('CLINIC_PERMISSIONS').sort(), Object.keys(map(cab('perms.mjs'), 'PERM')).sort());
// Должности: права, граница и подчинение в кабинете те же, что на сервере.
const posts = text('server/src/clinic-posts.js');
for (const n of ['POST_RIGHTS', 'POST_REACH', 'LEAD_ONLY', 'UNDER', 'HIRES']) assert.deepEqual(map(cab('perms.mjs'), n), map(posts, n), n);
assert.deepEqual(Object.keys(map(cab('perms.mjs'), 'POST')), Object.keys(map(posts, 'POST_RIGHTS')));
const shared = (src) => /export const SHARED = (.*?\])/.exec(src)[1];
assert.equal(shared(cab('perms.mjs')), shared(posts), 'SHARED');
// Полоса окна программы одного цвета с кабинетом.
const look = new Function(`return ${/const LOOK = (\{.*\});/.exec(text('desktop/main.cjs'))[1]}`)(), css = cab('app.css');
assert.equal(look.dark.color, '#000000'); assert.match(css, /:root\{[^}]*--bg:#000;/);
assert.ok(css.includes(`:root[data-theme=light]{--ink:16 22 34;--bg:${look.light.color};`), 'цвет полосы окна не совпал со светлой темой');
// В видимых русских текстах нет тире (docs/BUTTONS.md): проверяем строки, не комментарии.
for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => assert.ok(!/[—–]/.test(l.replace(/(^|\s)\/\/.*/, '')), `${path.relative(root, f)}:${i + 1}: тире в тексте`));
console.log(`Проверено файлов: ${files.length}`);
