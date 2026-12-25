import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEntry } from '../src/guards.js';

const req = (e) => ({ headers: e ? { 'x-hk-entry': e } : {} });
const on = { entryEnforce: true }, off = { entryEnforce: false };

test('адрес входа: /garant только для владельца, /master только для админов', () => {
  assert.equal(checkEntry(on, req('owner'), 'superadmin'), true);
  assert.equal(checkEntry(on, req('admin'), 'admin'), true);
  assert.equal(checkEntry(on, req('owner'), 'admin'), false);   // админ через адрес владельца
  assert.equal(checkEntry(on, req('admin'), 'superadmin'), false);
  assert.equal(checkEntry(on, req('none'), 'admin'), false);    // прямой /api без префикса панели
  assert.equal(checkEntry(on, req(null), 'superadmin'), false); // заголовка нет
  assert.equal(checkEntry(on, req('owner')), true);             // до выбора роли достаточно любого адреса панели
  assert.equal(checkEntry(on, req('none')), false);
  assert.equal(checkEntry(off, req(null), 'admin'), true);      // проверка выключена (локальная разработка)
});

test('имя на экране «Домой»: HealKap, Admin, Super Admin, Clinic', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url)), read = (f) => readFileSync(path.join(root, f), 'utf8');
  const meta = (html, name) => new RegExp(`<meta name="${name}" content="([^"]*)">`).exec(html)?.[1];
  const check = (html, manifest, name) => {
    assert.equal(meta(html, 'apple-mobile-web-app-title'), name);
    assert.equal(meta(html, 'application-name'), name);
    if (manifest) { const m = JSON.parse(manifest); assert.deepEqual([m.name, m.short_name], [name, name]); }
  };
  check(read('index.html'), read('assets/healkap.webmanifest'), 'HealKap');
  check(read('web/p/index.html'), null, 'HealKap');
  check(read('clinic/index.html'), read('clinic/manifest.webmanifest'), 'Clinic');
  check(read('admin/index.html'), read('admin/panel.webmanifest'), 'Admin');
  // Панель владельца: те же файлы, имя меняет установщик.
  const sed = /sed -i (-e .*Super Admin.*) "\$HK_WEB_ADMIN_DIR\/\$P\/index\.html"/.exec(read('server/deploy/install.sh'));
  assert.ok(sed, 'установщик не ставит имя Super Admin');
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-name-')), files = ['index.html', 'panel.webmanifest'];
  try {
    for (const f of files) copyFileSync(path.join(root, 'admin', f), path.join(dir, f));
    execFileSync('bash', ['-c', `sed -i ${sed[1]} ${files.join(' ')}`], { cwd: dir });
    const [html, manifest] = files.map((f) => readFileSync(path.join(dir, f), 'utf8'));
    check(html, manifest, 'Super Admin'); assert.match(html, /<title>Super Admin<\/title>/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('значки: каждая ссылка ведёт на настоящий файл, прежние адреса отдают ту же картинку', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url)), at = (f) => path.join(root, f), read = (f) => readFileSync(at(f), 'utf8');
  const icons = (html) => [...html.matchAll(/(?:href|content)="([^"]+\.(?:png|jpg|ico|webmanifest)(?:\?[^"]*)?)"/g)].map((m) => m[1].replace(/\?.*/, ''));
  const page = (f, map) => { const list = icons(read(f)); assert.ok(list.length > 1, f); for (const u of list) assert.ok(existsSync(at(map(u))), `${f}: ${u}`); };
  page('index.html', (u) => u.replace('https://healk.site/', ''));
  page('web/p/index.html', (u) => u.replace('/p/app/', ''));
  page('admin/index.html', (u) => 'admin/' + u);
  page('clinic/index.html', (u) => (u.startsWith('/') ? u.slice(1) : 'clinic/' + u));
  for (const f of ['assets/healkap.webmanifest', 'admin/panel.webmanifest', 'clinic/manifest.webmanifest'])
    for (const { src } of JSON.parse(read(f)).icons) assert.ok(existsSync(at(src.startsWith('/') ? src.replace(/\?.*/, '') : path.join(path.dirname(f), src))), `${f}: ${src}`);
  for (const f of ['sw.js', 'admin/sw.js']) for (const [u] of read(f).matchAll(/assets\/[\w/-]+\.(?:png|webmanifest)/g)) assert.ok(existsSync(at(f.startsWith('admin') ? 'admin/' + u : u)), `${f}: ${u}`);
  // Телефоны, где HealKap уже стоит, спрашивают прежние адреса: там должно лежать то же самое.
  const same = (a, b) => assert.ok(readFileSync(at(a)).equals(readFileSync(at(b))), `${a} и ${b}`);
  same('assets/manifest.webmanifest', 'assets/healkap.webmanifest'); same('admin/manifest.webmanifest', 'admin/panel.webmanifest');
  const I = 'assets/icons/';
  for (const [a, b] of [['favicon-32.png', 'heart-32.png'], ['apple-touch-180.png', 'heart-180.png'], ['icon-192.png', 'heart-192.png'], ['icon-512.png', 'heart-512.png'],
    ['maskable-192.png', 'heart-maskable-192.png'], ['maskable-512.png', 'heart-maskable-512.png'], ['share.jpg', 'heart-share.jpg']]) same(I + a, I + b);
  for (const d of ['admin/assets/', 'admin/assets/owner/'])
    for (const [a, b] of [['favicon-64.png', 'panel-64.png'], ['apple-touch-icon.png', 'panel-180.png'], ['icon-192.png', 'panel-192.png'], ['icon-512.png', 'panel-512.png']]) same(d + a, d + b);
});
