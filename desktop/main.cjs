// HealKap Медцентр: окно личного кабинета медцентра для Windows, macOS и Linux.
const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { MIME, CSP, apiAllowed, resolveFile, pickHeaders, cleanHeaders } = require('./proxy.cjs');

// Другой сервер (для разработки) можно задать только в неупакованном приложении.
const SERVER = (!app.isPackaged && process.env.HK_SERVER) || 'https://healk.site';
// Адрес окна настоящий, но файлы берутся из программы, а не из сети: Passkey привязан к healk.site и на другом адресе не сработает.
const HOST = 'healk.site', HOME = `https://${HOST}/clinic/`;
// Файлы кабинета те же, что на healk.site/clinic: из репозитория берутся прямо из корня, в сборку кладутся в папку site.
const SITE = app.isPackaged ? path.join(process.resourcesPath, 'site') : path.join(__dirname, '..');

if (!app.isPackaged && process.env.HK_USER_DATA) app.setPath('userData', process.env.HK_USER_DATA);
app.setAppUserModelId('site.healk.clinic');

let win = null;

async function proxyApi(ses, req, url) {
  if (!apiAllowed(url.pathname)) return Response.json({ error: 'not_found' }, { status: 404 });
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

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 980, minHeight: 640, backgroundColor: '#000000', title: 'HealKap Медцентр', autoHideMenuBar: true, show: false,
    icon: path.join(SITE, 'assets/icons', process.platform === 'win32' ? 'clinic.ico' : 'clinic-512.png'),
    webPreferences: { partition: 'persist:healkap', preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, to) => { if (!to.startsWith(HOME)) e.preventDefault(); });
  win.loadURL(HOME);
}

const menu = () => Menu.buildFromTemplate([
  ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
  { label: 'Правка', submenu: [{ role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' }, { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' }, { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выделить всё' }] },
  { label: 'Вид', submenu: [{ role: 'reload', label: 'Обновить' }, { type: 'separator' }, { role: 'zoomIn', label: 'Крупнее' }, { role: 'zoomOut', label: 'Мельче' }, { role: 'resetZoom', label: 'Обычный размер' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'На весь экран' }] },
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
ipcMain.on('public-page', (e, nick) => { if (own(e) && /^[A-Za-z0-9][A-Za-z0-9_.]{1,29}$/.test(String(nick))) shell.openExternal(SERVER + '/' + nick); });

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    const ses = session.fromPartition('persist:healkap');
    const os = { win32: 'Windows NT 10.0; Win64; x64', darwin: 'Macintosh', linux: 'X11; Linux' }[process.platform] || process.platform;
    ses.setUserAgent(`Mozilla/5.0 (${os}) HealKapDesktop/${app.getVersion()}`);
    ses.setPermissionRequestHandler((_wc, perm, done) => done(perm === 'clipboard-sanitized-write'));
    ses.setPermissionCheckHandler((_wc, perm) => perm === 'clipboard-sanitized-write');
    ses.protocol.handle('https', (req) => serve(ses, req));
    // На ключе безопасности или телефоне может лежать несколько Passkey: без этого обработчика вход отменяется.
    ses.on('select-webauthn-account', async (_e, { accounts }, pick) => {
      let i = 0;
      try {
        if (accounts.length > 1) i = (await dialog.showMessageBox(win, { message: 'Кто входит в кабинет?', buttons: [...accounts.map((a) => a.displayName || a.name || 'Сотрудник'), 'Отмена'], cancelId: accounts.length, noLink: true })).response;
      } finally { pick(accounts[i]?.credentialId); }
    });
    Menu.setApplicationMenu(menu());
    createWindow();
    app.on('activate', showWindow);
  });
  app.on('window-all-closed', () => app.quit());
}
