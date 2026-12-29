// Что окну приложения можно брать: свои файлы и только API приложения HealKap (не панель).
// Окно открыто на адресе https://healk.site/clinic/, но файлы отдаёт сама программа. Запросы /api/… и /clinic/api/… главный процесс сам отправляет на сервер, cookie сеанса
// хранит он же, поэтому код страницы её не видит. Серверу ничего менять не нужно.
const path = require('node:path');

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// /clinic/api/: сеанс сотрудника, /api/: общий вход медцентра.
const API = ['/api/app/', '/api/public/', '/clinic/api/app/', '/clinic/api/public/'];
const SEND = ['x-hk-csrf', 'content-type', 'accept', 'range', 'x-hk-idle'];
// Тело ответа приходит уже распакованным, а cookie остаётся в главном процессе.
const DROP = new Set(['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'strict-transport-security']);

const apiAllowed = (pathname) => API.some((p) => pathname.startsWith(p));

// Адреса те же, что на сайте: кабинет в /clinic/, общие с приложением e2ee.js и звуки звонка, окно кадрирования и значки в корне.
const SITE = [/^\/clinic\//, /^\/(e2ee|callsound)\.js$/, /^\/crop\.(js|css)$/, /^\/assets\/(icons|badges)\/[a-z0-9-]+\.(png|svg)$/];

/** Файл сайта по адресу; null: такого адреса нет или он не для кабинета. root: корень репозитория или папка site в сборке. */
function resolveFile(pathname, root) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (p.includes('\0')) return null;
  p = path.posix.normalize(p.replace(/\\/g, '/'));   // «..» раскрываем до проверки адреса
  if (p === '/clinic/') p += 'index.html';
  if (!SITE.some((re) => re.test(p))) return null;
  const file = path.join(root, p);
  if (!MIME[path.extname(file)]) return null;
  return file;
}

function pickHeaders(headers) {
  const out = {};
  for (const h of SEND) { const v = headers.get(h); if (v) out[h] = v; }
  return out;
}
function cleanHeaders(headers) {
  const out = new Headers();
  headers.forEach((v, k) => { if (!DROP.has(k.toLowerCase())) out.append(k, v); });
  return out;
}

module.exports = { MIME, CSP, apiAllowed, resolveFile, pickHeaders, cleanHeaders };
