import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
  check(read('index.html'), read('assets/manifest.webmanifest'), 'HealKap');
  check(read('web/p/index.html'), null, 'HealKap');
  check(read('clinic/index.html'), read('clinic/manifest.webmanifest'), 'Clinic');
  check(read('admin/index.html'), read('admin/manifest.webmanifest'), 'Admin');
  // Панель владельца: те же файлы, имя меняет установщик.
  const sed = /sed -i (-e .*Super Admin.*) "\$HK_WEB_ADMIN_DIR\/\$P\/index\.html"/.exec(read('server/deploy/install.sh'));
  assert.ok(sed, 'установщик не ставит имя Super Admin');
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-name-')), files = ['index.html', 'manifest.webmanifest'];
  try {
    for (const f of files) copyFileSync(path.join(root, 'admin', f), path.join(dir, f));
    execFileSync('bash', ['-c', `sed -i ${sed[1]} ${files.join(' ')}`], { cwd: dir });
    const [html, manifest] = files.map((f) => readFileSync(path.join(dir, f), 'utf8'));
    check(html, manifest, 'Super Admin'); assert.match(html, /<title>Super Admin<\/title>/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
