// После проверки вышла ещё одна версия: по кнопке скачивается свежая. Без Windows и без сети: node test-download.cjs
const assert = require('node:assert/strict');
const Module = require('node:module');

let latest = '1.0.1', known = null, saved = null;
const autoUpdater = {
  on() {},
  async checkForUpdates() { known = latest; return { isUpdateAvailable: true, updateInfo: { version: known, files: [{ url: 'HealKap-Setup.exe', sha512: known }] } }; },
  async downloadUpdate() { if (known !== latest) throw new Error('sha512'); saved = known; },   // файл всегда от последнего выпуска
};
const load = Module._load, fake = { electron: { app: { isPackaged: true, getVersion: () => '1.0.0' }, safeStorage: {} }, 'electron-updater': { autoUpdater } };
Module._load = (name, ...rest) => fake[name] || load(name, ...rest);
Object.defineProperty(process, 'platform', { value: 'win32' });

const update = require('./update.cjs'), soon = () => new Promise((ok) => setTimeout(ok, 20));
(async () => {
  update.start(() => {});
  update.act('check'); await soon(); assert.equal(update.act('state').next, '1.0.1');
  latest = '1.0.2';
  update.act('download'); await soon();
  const { status, next, error } = update.act('state');
  assert.deepEqual({ status, next, error, saved }, { status: 'ready', next: '1.0.2', error: null, saved: '1.0.2' });
  process.exit();   // иначе ждали бы часы повторной проверки
})().catch((e) => { console.error(e); process.exit(1); });
