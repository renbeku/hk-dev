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
const files = [...['main.cjs', 'preload.cjs', 'proxy.cjs'].map((f) => path.join(dir, f)), ...readdirSync(ui, { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(ui, f))];
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });

assert.ok(apiAllowed('/api/app/me') && apiAllowed('/api/public/config'));
for (const p of ['/api/panel/accounts', '/api/health', '/garant/', '/api/app']) assert.ok(!apiAllowed(p), p);
assert.equal(resolveFile('/clinic/', root), path.join(ui, 'index.html'));
assert.equal(resolveFile('/e2ee.js', root), path.join(root, 'e2ee.js'));
for (const p of ['/', '/app.js', '/server/src/config.js', '/clinic/../server/src/config.js', '/clinic/%2e%2e/admin/panel.js', '/clinic/..%5cadmin%5cpanel.js', '/assets/icons/../../sw.js', '/clinic/%00.css', '/%', '//clinic/../sw.js']) assert.equal(resolveFile(p, root), null, p);
assert.equal(cleanHeaders(new Headers({ 'set-cookie': 'a=b', 'content-type': 'image/png' })).get('set-cookie'), null);
assert.deepEqual(pickHeaders(new Headers({ cookie: 'x', 'x-hk-csrf': '1' })), { 'x-hk-csrf': '1' });
// В видимых русских текстах нет тире (docs/BUTTONS.md): проверяем строки, не комментарии.
for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => assert.ok(!/[—–]/.test(l.replace(/(^|\s)\/\/.*/, '')), `${path.relative(root, f)}:${i + 1}: тире в тексте`));
console.log(`Проверено файлов: ${files.length}`);
