// Для test-reopen.mjs: ставит ту же отметку, что и программа перед установкой обновления. electron test-mark.cjs <папка данных> <версия>
const { app } = require('electron');
const [dir, version] = process.argv.slice(-2);
app.setPath('userData', dir);
app.whenReady().then(() => require('./update.cjs').mark(version)).then(() => app.quit());
