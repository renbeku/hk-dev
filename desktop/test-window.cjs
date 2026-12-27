// Полоса окна на настоящей Windows: цвет, перетаскивание, двойной щелчок, кнопки окна. Запуск: npx electron test-window.cjs [папка снимков] [масштаб экрана]
// Кабинет открывается с выдуманными данными, на сервер HealKap запросов нет. Не на Windows проверяется всё, кроме мыши.
const { app, BrowserWindow, nativeImage, screen } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('test-window.cjs')) + 1).filter((a) => !a.startsWith('--'));
const OUT = path.resolve(args[0] || 'shots'), SCALE = Number(args[1]) || 1, WIN = process.platform === 'win32';
fs.mkdirSync(OUT, { recursive: true });
app.commandLine.appendSwitch('force-device-scale-factor', String(SCALE));

const DATA = {
  'clinic/state': { locked: false, pin: false, name: 'Test Owner', device: 'Test PC' },
  me: { id: '1', login: null, name: 'Test Clinic', city: 'Ереван', role: 'clinic', photo: null },
  'clinic/me': { member: { id: '1', name: 'Test Owner', position: 'Владелец', role: 'owner', permissions: ['appts.view', 'patients', 'schedule.edit', 'notices'] }, device: { id: '1', name: 'Test PC' }, lockMinutes: 60, pin: true, clinic: { number: 'HK M 000001', status: 'active', plan: 'free' } },
  'clinic/settings': { lockMinutes: 60, sharedLogin: false, hasPassword: false }, 'clinic/appts': { appts: [], busy: [] }, 'clinic/lock': { ok: true }, 'clinic/patients/search': [], 'clinic/branches': [],
  schedule: { rules: { slot: 30, week: {}, breaks: [], horizon: 30, notice: 2, maxPerDay: 0 }, special: [], tz: 'Asia/Yerevan', today: '2026-12-24' },
  'schedule/calendar': { days: [] }, notifications: { items: [], unread: 0 }, workplaces: { role: 'clinic', current: [], links: [] }, sales: { orders: [] }, chats: [],
  subscription: { plan: 'free', currency: 'USD', next: null, trial: { active: false, can: false, days: 3 }, plans: [{ id: 'free', prices: [], features: {} }] },
};
let signedIn = false;
const api = http.createServer((q, r) => {
  const key = q.url.split('?')[0].replace(/^.*\/api\/app\//, ''), found = signedIn && key in DATA;
  r.writeHead(found ? 200 : signedIn ? 404 : 401, { 'content-type': 'application/json' });
  r.end(JSON.stringify(found ? DATA[key] : { error: signedIn ? 'not_found' : 'unauthorized' }));
});

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// PowerShell запускаем не дожидаясь его: перетаскивание окна обрабатывает этот же процесс.
const ps = (code) => new Promise((ok, no) => execFile('powershell', ['-NoProfile', '-Command', `$ErrorActionPreference = 'Stop'
Add-Type 'using System; using System.Runtime.InteropServices; public class M { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e); }'
[void][M]::SetProcessDPIAware()
function Go($x, $y) { [void][M]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 80 }
function Down { [M]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 40 }
function Up { [M]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 40 }
${code}`], (e, _out, err) => (e ? no(new Error(err || e.message)) : ok())));

let win, failed = 0;
const check = (name, ok, note = '') => { if (!ok) failed++; console.log(ok ? 'OK  ' : 'FAIL', name, note); };
const js = (code) => win.webContents.executeJavaScript(code, true);
/** Точка окна в настоящих пикселях экрана. */
const at = (x, y) => { const b = win.getContentBounds(), p = { x: b.x + x, y: b.y + y }, q = WIN ? screen.dipToScreenPoint(p) : p; return { x: Math.round(q.x), y: Math.round(q.y) }; };
const click = (x, y, n = 1) => { const p = at(x, y); return ps(`Go ${p.x} ${p.y}\n${'Down; Up\n'.repeat(n)}`).then(() => wait(900)); };
const drag = (x, y, dx, dy) => { const p = at(x, y); return ps(`Go ${p.x} ${p.y}\nDown\n${Array.from({ length: 10 }, (_, i) => `Go ${p.x + Math.round(dx * (i + 1) / 10)} ${p.y + Math.round(dy * (i + 1) / 10)}`).join('\n')}\nUp`).then(() => wait(600)); };
const keys = (k) => ps(`Add-Type -AssemblyName System.Windows.Forms\n[System.Windows.Forms.SendKeys]::SendWait('${k}')`).then(() => wait(1200));
async function shot(name) {
  const file = path.join(OUT, `${name}-${SCALE * 100}.png`);
  await ps(`Go 2 2
Start-Sleep -Milliseconds 500
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$b = New-Object System.Drawing.Bitmap $s.Width, $s.Height
[System.Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size)
$b.Save('${file.replace(/'/g, "''")}')`);
  return nativeImage.createFromPath(file);
}
const pixel = (img, p) => { const { width } = img.getSize(), b = img.toBitmap(), i = (p.y * width + p.x) * 4; return '#' + [b[i + 2], b[i + 1], b[i]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); };
// Затемнение на разных видеокартах округляется с разницей в единицу, глазу она не видна.
const near = (a, b) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 1);
/** Полоса и подложка кнопок одного цвета с кабинетом. */
async function colour(name, want) {
  if (!WIN) return;
  const img = await shot(name), w = win.getContentBounds().width;
  const got = [[300, 14], [w - 160, 4], [w - 125, 5], [w - 80, 5], [w - 35, 5]].map(([x, y]) => pixel(img, at(x, y)));
  check(`${name}: полоса ${want}`, got.every((c) => near(c, want)), got.join(' '));
}
/** Ничего нажимаемого под полосой, страница не выходит за край. */
async function layout(name) {
  const r = await js(`(() => { const bar = parseFloat(getComputedStyle(document.body).paddingTop), bad = [];
    for (const e of document.querySelectorAll('button,input,select,textarea,a,dialog[open]')) { const b = e.getBoundingClientRect(); if (b.width && b.height && !e.closest('main,nav') && getComputedStyle(e).visibility !== 'hidden' && b.top < bar - .5 && b.bottom > 0) bad.push(e.outerHTML.slice(0, 80)); }
    return { bar, bad, wide: document.documentElement.scrollWidth > innerWidth }; })()`);
  check(`${name}: под полосой пусто`, Math.abs(r.bar - 28) < 1 && !r.bad.length && !r.wide, JSON.stringify(r));
}

async function main() {
  // Медленная машина открывает окно дольше, поэтому ждём его появления, но не больше 20 секунд.
  for (let i = 0; i < 80 && !(win = BrowserWindow.getAllWindows()[0])?.isVisible(); i++) await wait(250);
  await wait(1000);
  check('окно показано', !!win?.isVisible());
  win.setBounds({ x: 40, y: 30, width: 1100, height: 660 }); await wait(500);
  await js(`localStorage.setItem('hk_clinic_lang', 'ru')`); win.webContents.reload(); await wait(1500);
  await layout('вход'); await colour('login-dark', '#000000');
  signedIn = true; win.webContents.reload(); await wait(2500);
  await layout('главная'); await colour('home-dark', '#000000');

  if (WIN) {
    let a = win.getBounds(); await drag(500, 12, 80, 50); let b = win.getBounds();
    check('за полосу окно перетаскивается', b.x > a.x + 20 && b.y > a.y + 10, JSON.stringify([a, b]));
    await click(500, 12, 2); check('двойной щелчок разворачивает', win.isMaximized());
    await layout('развёрнуто'); await colour('maximized-dark', '#000000');
    await click(500, 12, 2); check('двойной щелчок возвращает', !win.isMaximized());
    const z = () => win.webContents.getZoomLevel();
    await click(500, 300); await keys('^-'); const less = z(); check('Ctrl и минус: мельче', less < 0, String(less));
    for (const [k, name] of [['^=', 'Ctrl и плюс'], ['^{+}', 'Ctrl, Shift и плюс'], ['^{ADD}', 'Ctrl и плюс на цифровой клавиатуре']]) { const was = z(); await keys(k); check(name + ': крупнее', z() > was, String(z())); }
    await keys('^0'); check('Ctrl и 0: обычный размер', z() === 0, String(z()));
    await keys('{F11}'); check('F11: на весь экран', win.isFullScreen()); check('на весь экран полосы нет', await js('parseFloat(getComputedStyle(document.body).paddingTop)') === 0); await shot('fullscreen');
    await keys('{F11}'); check('F11: обратно', !win.isFullScreen()); await layout('после полного экрана');
    let w = win.getContentBounds().width;
    await click(w - 69, 12); check('кнопка «Развернуть»', win.isMaximized());
    w = win.getContentBounds().width; await click(w - 69, 12); check('та же кнопка возвращает размер', !win.isMaximized());
    w = win.getContentBounds().width; await click(w - 115, 12); check('кнопка «Свернуть»', win.isMinimized());
    win.restore(); await wait(700);
    const f = await js(`(() => { const r = document.querySelector('.find input').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 4]; })()`);
    await click(...f); check('поиск нажимается у самого верха', await js(`document.activeElement === document.querySelector('.find input')`));
  }
  await js(`document.querySelector('#nav [data-go=settings]').click()`); await wait(700);
  await js(`document.querySelector('[data-theme-set=light]').click()`); await wait(400);
  await colour('settings-light', '#EEF2F8');
  await js(`document.querySelector('#nav [data-go=home]').click()`); await wait(700); await colour('home-light', '#EEF2F8');
  await js(`document.querySelector('#nav [data-go=patients]').click()`); await wait(700);
  await js(`document.querySelector('.page-patients [data-new]').click()`); await wait(700);
  check('окно страницы открыто', await js(`!!document.querySelector('dialog[open]')`));
  await layout('открытое окно'); await colour('dialog-light', '#4D4E50');
  if (WIN) { const a = win.getBounds(); await drag(500, 12, -40, -20); const b = win.getBounds(); check('с открытым окном страницы программа двигается', b.x < a.x, JSON.stringify([a, b])); }
  await js(`document.querySelector('dialog').close()`); await wait(400); await colour('patients-light', '#EEF2F8');
  win.setSize(980, 640); await wait(500); await js(`document.querySelector('[data-slim]').click()`); await wait(500);
  await layout('узкое окно, меню свёрнуто'); await colour('narrow-light', '#EEF2F8');
  check('тема сохранена', fs.readFileSync(path.join(app.getPath('userData'), 'look'), 'utf8') === 'light');
  await js(`document.querySelector('[data-lock]').click()`); await wait(700);
  await layout('экран закрыт'); await colour('lock-light', '#EEF2F8');
  api.closeAllConnections(); api.close(); win.webContents.reload(); await wait(1500);
  await layout('нет связи'); await colour('offline-light', '#EEF2F8');
  if (WIN) { const w = win.getContentBounds().width; await click(w - 23, 12); check('кнопка «Закрыть»', win.isDestroyed()); }
}

const done = (code) => { console.log(code ? 'Проверка окна не прошла' : 'Проверка окна прошла'); app.exit(code); };
api.listen(0, '127.0.0.1', () => {
  process.env.HK_SERVER = `http://127.0.0.1:${api.address().port}`;
  process.env.HK_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-window-'));
  app.on('will-quit', (e) => { e.preventDefault(); setTimeout(() => done(failed ? 1 : 0), 300); });
  require('./main.cjs');
  app.whenReady().then(main).then(() => done(failed ? 1 : 0), (e) => { console.error(e); done(1); });
});
