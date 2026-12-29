// HealKap Медцентр: окно личного кабинета медцентра для Windows, macOS и Linux.
const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { MIME, CSP, apiAllowed, resolveFile, pickHeaders, cleanHeaders } = require('./proxy.cjs');
const update = require('./update.cjs');

// Другой сервер (для разработки) можно задать только в неупакованном приложении.
const SERVER = (!app.isPackaged && process.env.HK_SERVER) || 'https://healk.site';
// Адрес окна настоящий, но файлы берутся из программы, а не из сети: Passkey привязан к healk.site и на другом адресе не сработает.
const HOST = 'healk.site', HOME = `https://${HOST}/clinic/`;
// Файлы кабинета те же, что на healk.site/clinic: из репозитория берутся прямо из корня, в сборку кладутся в папку site.
const SITE = app.isPackaged ? path.join(process.resourcesPath, 'site') : path.join(__dirname, '..');

if (!app.isPackaged && process.env.HK_USER_DATA) app.setPath('userData', process.env.HK_USER_DATA);
app.setAppUserModelId('site.healk.clinic');

let win = null;

// Полоса вверху окна в цвет кабинета. Цвета те же, что --bg и --ink в clinic/app.css; страница присылает только название темы и открыто ли окно поверх неё.
// dim: цвет полосы под затемнением dialog::backdrop.
const LOOK = { dark: { color: '#000000', symbolColor: '#ffffff', dim: '#000000' }, light: { color: '#EEF2F8', symbolColor: '#101622', dim: '#4D4E50' } };
const BAR = 28;
// Последняя тема хранится рядом с данными программы, чтобы окно сразу открылось в нужном цвете.
const lookFile = () => path.join(app.getPath('userData'), 'look');
const overlay = (dim) => ({ color: dim ? LOOK[look].dim : LOOK[look].color, symbolColor: dim ? '#ffffff' : LOOK[look].symbolColor, height: BAR });
let look = 'dark', shown = () => {};
const isLook = (v) => typeof v === 'string' && Object.hasOwn(LOOK, v);
function setLook(v, dim) {
  shown();
  const changed = v !== look;
  look = v;
  if (process.platform !== 'darwin') win.setTitleBarOverlay(overlay(dim));   // на Mac кнопки рисует система
  if (!changed) return;
  win.setBackgroundColor(LOOK[v].color);
  fs.writeFile(lookFile(), v).catch(() => {});
}

// Окно только что открыли: пока сервер не закрыл прежние сеансы, страница не получит от него ничего. Поэтому данные не мелькнут ни после сбоя, ни без связи.
// Сеанс сотрудника закрывается до кода пароля, общий вход медцентра заканчивается. 401: закрывать нечего.
let cold = true, closing = null;
const CLOSE = ['/clinic/api/app/clinic/lock', '/api/app/auth/logout'];
async function closeSessions(ses) {
  for (const p of CLOSE) {
    const r = await ses.fetch(SERVER + p, { method: 'POST', headers: { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: '{}', credentials: 'include', redirect: 'error', cache: 'no-store', bypassCustomProtocolHandlers: true });
    if (r.status !== 200 && r.status !== 401) return Response.json(await r.json().catch(() => ({})), { status: r.status });
  }
  cold = false; return null;
}

async function proxyApi(ses, req, url) {
  if (!apiAllowed(url.pathname)) return Response.json({ error: 'not_found' }, { status: 404 });
  if (cold) {
    closing ||= closeSessions(ses).catch(() => Response.json({ error: 'offline' }, { status: 502 })).finally(() => { closing = null; });
    const no = await closing;
    if (no) return no.clone();
  }
  const init = { method: req.method, headers: pickHeaders(req.headers), credentials: 'include', redirect: 'error', cache: 'no-store', bypassCustomProtocolHandlers: true };
  if (!['GET', 'HEAD'].includes(req.method)) init.body = Buffer.from(await req.arrayBuffer());
  try {
    const r = await ses.fetch(SERVER + url.pathname + url.search, init);
    return new Response([204, 304].includes(r.status) ? null : r.body, { status: r.status, headers: cleanHeaders(r.headers) });
  } catch {
    return Response.json({ error: 'offline' }, { status: 502 });
  }
}

async function serve(ses, req) {
  const url = new URL(req.url);
  if (url.host !== HOST) return new Response(null, { status: 404 });
  if (/^\/(clinic\/)?api\//.test(url.pathname)) return proxyApi(ses, req, url);
  const file = resolveFile(url.pathname, SITE);
  if (!file) return new Response(null, { status: 404 });
  try {
    return new Response(await fs.readFile(file), { headers: { 'content-type': MIME[path.extname(file)], 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
  } catch { return new Response(null, { status: 404 }); }
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

function createWindow(resume = false) {
  cold = !resume;
  try { const v = readFileSync(lookFile(), 'utf8'); if (isLook(v)) look = v; } catch { /* первый запуск */ }
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 980, minHeight: 640, backgroundColor: LOOK[look].color, title: 'HealKap Медцентр', autoHideMenuBar: true, show: false,
    titleBarStyle: 'hidden', titleBarOverlay: overlay(false),
    icon: path.join(SITE, 'assets/icons', process.platform === 'win32' ? 'clinic.ico' : 'clinic-512.png'),
    webPreferences: { partition: 'persist:healkap', preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', devTools: !app.isPackaged },
  });
  // Окно показываем, когда страница уже в своей теме. Если она не ответила, всё равно показываем.
  const late = setTimeout(() => shown(), 4000);
  Promise.all([new Promise((ok) => win.once('ready-to-show', ok)), new Promise((ok) => { shown = ok; })]).then(() => { clearTimeout(late); win?.show(); });
  // На весь экран кнопок окна нет, полоса не нужна. Windows сама её высоту не обнуляет.
  let full = null;
  const page = win.webContents;
  const flat = async () => { const old = full; full = null; if (old) await page.removeInsertedCSS(old).catch(() => {}); if (win?.isFullScreen()) full = await page.insertCSS(':root{--bar:0px!important}').catch(() => null); };
  win.on('enter-full-screen', flat); win.on('leave-full-screen', flat); page.on('dom-ready', flat);
  win.on('closed', () => { win = null; clearTimeout(late); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, to) => { if (!to.startsWith(HOME)) e.preventDefault(); });
  win.loadURL(HOME);
}

// Строки меню на экране нет, поэтому клавиши должны работать все: одного Ctrl и плюса из роли на Windows не хватает.
const PLUS = ['CommandOrControl+=', 'CommandOrControl+Shift+=', 'CommandOrControl+numadd'];
const menu = () => Menu.buildFromTemplate([
  ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
  { label: 'Правка', submenu: [{ role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' }, { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' }, { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выделить всё' }] },
  { label: 'Вид', submenu: [{ role: 'reload', label: 'Обновить' }, { type: 'separator' }, { role: 'zoomIn', label: 'Крупнее' }, ...PLUS.map((accelerator) => ({ role: 'zoomIn', label: 'Крупнее', accelerator, visible: false })), { role: 'zoomOut', label: 'Мельче' }, { role: 'resetZoom', label: 'Обычный размер' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'На весь экран' }] },
]);

// Сообщения принимаем только от своей страницы.
const own = (e) => !!win && e.sender === win.webContents && e.senderFrame?.url.startsWith(HOME);
const str = (v, n) => String(v ?? '').slice(0, n);
ipcMain.on('notify', (e, m) => {
  if (!own(e) || !Notification.isSupported() || win.isFocused()) return;
  const n = new Notification({ title: str(m?.title, 120), body: str(m?.body, 300) });
  const page = str(m?.page, 40);
  n.on('click', () => { showWindow(); win?.webContents.send('open', page); });
  n.show();
  win.flashFrame(true);
});
ipcMain.on('badge', (e, n) => { if (own(e)) app.setBadgeCount(Math.max(0, Math.min(999, Number(n) || 0))); });
ipcMain.on('look', (e, v, dim) => { if (own(e) && isLook(v)) setLook(v, dim === true); });
ipcMain.on('public-page', (e, nick) => { if (own(e) && /^[A-Za-z0-9][A-Za-z0-9_.]{1,29}$/.test(String(nick))) shell.openExternal(SERVER + '/' + nick); });

ipcMain.handle('update', (e, act) => (own(e) ? update.act(act) : null));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    const ses = session.fromPartition('persist:healkap');
    const os = { win32: 'Windows NT 10.0; Win64; x64', darwin: 'Macintosh', linux: 'X11; Linux' }[process.platform] || process.platform;
    ses.setUserAgent(`Mozilla/5.0 (${os}) HealKapDesktop/${app.getVersion()} SelfUpdate`);   // без «SelfUpdate» сервер один раз подскажет, что программу пора обновить вручную
    // Микрофон и камера нужны для звонков пациентов, и только странице кабинета.
    const allowed = (wc, perm, url) => !!win && wc === win.webContents && (perm === 'clipboard-sanitized-write' || (perm === 'media' && String(url || '').startsWith(`https://${HOST}/`)));
    ses.setPermissionRequestHandler((wc, perm, done, d) => done(allowed(wc, perm, d.requestingUrl)));
    ses.setPermissionCheckHandler((wc, perm, origin) => allowed(wc, perm, origin.replace(/\/?$/, '/')));
    ses.protocol.handle('https', (req) => serve(ses, req));
    update.start((s) => win?.webContents.send('update', s));
    // На ключе безопасности или телефоне может лежать несколько Passkey: без этого обработчика вход отменяется.
    ses.on('select-webauthn-account', async (_e, { accounts }, pick) => {
      let i = 0;
      try {
        if (accounts.length > 1) i = (await dialog.showMessageBox(win, { message: 'Кто входит в кабинет?', buttons: [...accounts.map((a) => a.displayName || a.name || 'Сотрудник'), 'Отмена'], cancelId: accounts.length, noLink: true })).response;
      } finally { pick(accounts[i]?.credentialId); }
    });
    Menu.setApplicationMenu(menu());
    update.resumed().then((yes) => { if (!win) createWindow(yes); app.on('activate', showWindow); });
  });
  app.on('window-all-closed', () => app.quit());
}
