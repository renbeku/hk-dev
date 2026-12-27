// Новая версия программы: проверка, скачивание и установка. Только Windows и только собранная программа.
// Адрес в package.json (build.publish): наши Releases по https. Файл latest.yml несёт номер версии и сумму SHA-512, electron-updater сверяет её до запуска установщика.
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const HOUR = 3600e3, EVERY = 4 * HOUR, FILE = 'HealKap-Setup.exe';
const on = app.isPackaged && process.platform === 'win32';
// status: off (на этой системе обновления нет), idle, checking, latest, available, loading, ready, installing. error: check, download или install.
let state = { status: on ? 'idle' : 'off', version: app.getVersion(), next: null, percent: 0, error: null };
let updater = null, running = null, tell = () => {};
const set = (s) => { state = { ...state, ...s }; tell(state); };

function start(fn) {
  tell = fn;
  if (!on) return;
  updater = require('electron-updater').autoUpdater;
  updater.logger = null;
  updater.autoDownload = false;            // 100 с лишним мегабайт качаем только по кнопке
  updater.autoInstallOnAppQuit = false;    // и ставим только по кнопке
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  updater.disableDifferentialDownload = true;
  updater.disableWebInstaller = true;
  updater.on('download-progress', (p) => { const percent = Math.floor(p.percent); if (state.status === 'loading' && percent !== state.percent) set({ percent }); });
  updater.on('error', () => { if (state.status === 'installing') set({ status: 'ready', error: 'install' }); });   // остальное ловим у самих вызовов
  setTimeout(check, 10e3);
  setInterval(check, EVERY);
}

/** Есть ли новая версия. Сама по себе проверка при ошибке молчит, ошибку видит только тот, кто нажал кнопку. */
function check(loud = false) {
  if (!running) running = look(loud).finally(() => { running = null; });
  return running;
}
/** Номер новой версии из Releases или null, если новее ничего нет. */
async function find() {
  const r = await updater.checkForUpdates(), files = r?.updateInfo.files || [];
  if (!r?.isUpdateAvailable) return null;
  if (files.length !== 1 || files[0].url !== FILE || !files[0].sha512) throw new Error('feed');   // чужой адрес файла не берём
  return r.updateInfo.version;
}
async function look(loud) {
  const before = state.status;
  if (!['idle', 'latest', 'available'].includes(before)) return;
  if (before !== 'available') set({ status: 'checking', error: null });   // уже найденная версия с экрана не пропадает
  try {
    const next = await find();
    if (before === 'available' && state.status !== before) return;         // пока проверяли, человек начал скачивать
    set({ status: next ? 'available' : 'latest', next });
  } catch { if (state.status === 'checking') set({ status: before, error: loud ? 'check' : null }); }
}

async function download() {
  if (state.status !== 'available') return;
  set({ status: 'loading', percent: 0, error: null });
  await running;   // нажали во время фоновой проверки: сначала она закончится
  try {
    // Адрес файла всегда ведёт на последний выпуск. Если после проверки вышла ещё одна версия, прежняя сумма к файлу не подойдёт, поэтому перед скачиванием спрашиваем заново.
    const next = await find();
    if (!next) return set({ status: 'latest', next: null });
    set({ next });
    await updater.downloadUpdate(); set({ status: 'ready', percent: 100 });
  } catch { set({ status: 'available', error: 'download' }); }
}

// Программа закрылась ради обновления и сама открылась снова: код пароль второй раз не просим. Отметка зашифрована ключом Windows, действует один раз,
// только для той версии, на которую обновлялись, и не дольше 5 минут, как и экран без действий. Закрытый до обновления экран она не открывает: это помнит сервер.
const SOON = 5 * 60e3, markFile = () => path.join(app.getPath('userData'), 'updated');
async function mark(next) { try { fs.writeFileSync(markFile(), await safeStorage.encryptStringAsync(JSON.stringify({ next, at: Date.now() }))); } catch { /* после обновления программа попросит код */ } }
async function resumed(version = app.getVersion()) {
  let raw; try { raw = fs.readFileSync(markFile()); fs.unlinkSync(markFile()); } catch { return false; }
  try { const { next, at } = JSON.parse((await safeStorage.decryptStringAsync(raw)).result), ago = Date.now() - at; return next === version && ago >= 0 && ago < SOON; } catch { return false; }
}

function install() {
  if (state.status !== 'ready') return;
  set({ status: 'installing', error: null });
  mark(state.next).then(() => updater.quitAndInstall(true, true));   // без окон установщика, потом программа откроется снова
}

/** Просьба страницы. Ответ: состояние. */
function act(name) {
  if (on && updater) { if (name === 'check') check(true); if (name === 'download') download(); if (name === 'install') install(); }
  return state;
}

module.exports = { start, act, mark, resumed };
