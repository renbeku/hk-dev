// Общее для всех разделов: разметка без подстановки чужого кода, запросы к серверу, окна, тексты ошибок, даты.
class Raw { constructor(s) { this.s = s; } }
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const put = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(put).join('') : v == null || v === false ? '' : esc(v));
/** Шаблон разметки: всё подставленное экранируется, кроме другого html`…`. */
export const html = (parts, ...vals) => new Raw(parts.reduce((s, p, i) => s + p + (i < vals.length ? put(vals[i]) : ''), ''));
export const draw = (el, raw) => { el.innerHTML = put(raw); };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---- Сервер ----
const hooks = { logout() {}, lock() {}, confirm: null };
/** logout: сеанс закончился; lock: экран закрыт; confirm: подтвердить личность перед важным действием. */
export const setHooks = (h) => Object.assign(hooks, h);
// Сотрудник ходит через /clinic/api/: там действует его сеанс. Общий e2ee.js об этом не знает, поэтому адрес меняем здесь.
let staff = false;
export const setStaff = (on) => { staff = on; };
export const fileUrl = (u) => (staff && String(u).startsWith('/api/') ? '/clinic' + u : u);
const send = window.fetch.bind(window);
window.fetch = (u, o) => send(typeof u === 'string' ? fileUrl(u) : u, o);
export const fail = (code, status = 0, data = {}) => Object.assign(new Error(code), { code, status, data });
export async function api(method, url, body) {
  const bin = body instanceof Blob;
  const headers = { 'x-hk-csrf': '1' };
  if (body !== undefined) headers['content-type'] = bin ? 'application/octet-stream' : 'application/json';
  let r;
  try { r = await fetch('/api' + url, { method, headers, body: body === undefined ? undefined : bin ? body : JSON.stringify(body) }); }
  catch { throw fail('offline'); }
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  if (r.status === 401 && data.error === 'unauthorized') hooks.logout();
  if (r.status === 423) hooks.lock();
  if (data.error === 'stepup_required') { await hooks.confirm(); return api(method, url, body); }
  throw fail(data.error || 'http_' + r.status, r.status, data);
}
export const get = (u) => api('GET', u);
export const post = (u, b = {}) => api('POST', u, b);
export const putJson = (u, b) => api('PUT', u, b);

const ERR = {
  locked: 'Экран закрыт. Подтвердите личность', cancelled: 'Отменено', missing_permission: 'У вас нет этого права. Обратитесь к владельцу медцентра', clinic_staff_login: 'Общий вход выключен владельцем. Войдите как сотрудник',
  bad_key: 'Ключ не подошёл: проверьте его или попросите новый', access_closed: 'Доступ закрыт. Обратитесь к владельцу медцентра', device_pending: 'Устройство ждёт подтверждения владельца. После этого войдите ещё раз', device_blocked: 'Это устройство заблокировано владельцем', current_device: 'Это устройство, за которым вы сейчас работаете',
  passkey_failed: 'Passkey не подошёл. Попробуйте ещё раз', passkey_cancelled: 'Passkey не подтверждён. Попробуйте ещё раз', passkey_exists: 'На этом устройстве ваш Passkey уже есть. Войдите по Passkey', passkey_unsupported: 'Здесь нельзя использовать Passkey. Откройте healk.site/clinic в новом браузере', challenge_expired: 'Время вышло. Попробуйте ещё раз',
  owner_by_healkap: 'Данные владельца меняет HealKap', role_in_use: 'Набор назначен сотрудникам. Сначала смените им роль', conflict: 'Такое название уже есть', terms_required: 'Подтвердите согласие с правилами',
  offline: 'Нет связи с сервером. Проверьте интернет', unauthorized: 'Войдите снова', maintenance: 'Идут технические работы. Попробуйте позже', platform_disabled: 'HealKap временно недоступен',
  bad_credentials: 'Неверный логин или пароль', captcha_required: 'Введите код с картинки', captcha_failed: 'Код с картинки введён неверно', login_locked: 'Слишком много попыток. Подождите 15 минут',
  bad_code: 'Неверный код', ticket_expired: 'Время вышло. Войдите ещё раз', pending_review: 'Заявка ещё на проверке у модератора HealKap. Войти можно будет после одобрения', registration_rejected: 'Заявка на регистрацию отклонена', account_blocked: 'Аккаунт заблокирован',
  bad_schedule: 'Проверьте время: начало раньше конца, промежутки не пересекаются', bad_day: 'Этот день уже прошёл',
  already_linked: 'Этот врач уже в вашем медцентре', already_requested: 'Приглашение этому врачу уже отправлено', bad_state: 'Состояние уже изменилось. Обновите раздел',
  nothing_to_change: 'Вы ничего не изменили', bad_transition: 'Статус заказа уже изменился', reason_required: 'Укажите причину',
  e2ee_restore: 'Сначала откройте ключ переписки на этом компьютере', peer_key_changed: 'Ключ собеседника сменился. Нажмите на замок и подтвердите новый ключ', e2ee_error: 'Не удалось зашифровать сообщение. Проверьте интернет', reply_not_in_plan: 'Ответы пациентам недоступны на вашем тарифе', peer_unavailable: 'Собеседник сейчас недоступен',
  blocked: 'Переписка недоступна: один из вас заблокировал другого', request_pending: 'Пока собеседник не принял запрос, можно отправить одно текстовое сообщение', bad_media: 'Такой файл отправить нельзя',
  recipient_not_found: 'Этот собеседник сейчас недоступен для переписки', key_changed: 'Ключ переписки сменился. Попробуйте ещё раз', declined: 'Запрос отклонён на другом устройстве', timeout: 'Время ожидания вышло. Попробуйте ещё раз',
};
export const errText = (e) => ERR[e?.code] || (e?.status === 413 ? 'Файл слишком большой' : e?.status === 429 ? 'Слишком много запросов. Подождите минуту' : e?.status === 400 ? 'Проверьте заполненные поля' : e?.status === 404 ? 'Не найдено. Обновите раздел' : 'Не получилось. Попробуйте ещё раз');

let toastT = 0;
export function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3500);
}
/** Выполнить действие по кнопке: она недоступна, пока идёт запрос, ошибка показывается словами. Возвращает true при успехе. */
export async function run(btn, fn) {
  if (btn?.disabled) return false;
  if (btn) btn.disabled = true;
  try { await fn(); return true; } catch (e) { toast(errText(e)); return false; } finally { if (btn) btn.disabled = false; }
}

// ---- Окно поверх страницы ----
let dlgDone = null;
const finish = () => { const fn = dlgDone; dlgDone = null; fn?.(); };
function openDlg(content, onClick, onClose) {
  const d = $('#dlg');
  if (d.open) { d.close(); finish(); }
  draw(d, content); d.onclick = onClick; dlgDone = onClose || null;
  // Событие close приходит позже: к этому времени здесь уже может быть открыто следующее окно.
  d.onclose = () => { if (!d.open) { finish(); draw(d, ''); } };
  d.showModal();
  return d;
}
/** Фото на весь экран; нажатие закрывает. */
export const viewer = (src) => { const d = openDlg(html`<img class="big" src="${src}" alt="Фото">`, () => d.close()); };
/** Показать окно. onClick(кнопка с data-k, закрыть, окно) обрабатывает нажатия. onClose вызывается при любом закрытии. */
export function dialog(title, body, { onClick, onClose } = {}) {
  const d = openDlg(html`<form class="dlg"><header><button type="button" class="round" data-k="close" aria-label="Закрыть">${icon('x')}</button><h2>${title}</h2></header><div class="dlg-body">${body}</div></form>`, (e) => {
    if (e.target === d) return d.close();
    const b = e.target.closest('[data-k]'); if (!b) return;
    if (b.dataset.k === 'close') return d.close();
    onClick?.(b, () => d.close(), d);
  }, onClose);
  $('form', d).onsubmit = (e) => { e.preventDefault(); $('.dlg .primary, .dlg .danger', d)?.click(); };
  return d;
}
export function confirmDialog(title, text, label, action, { danger = true } = {}) {
  dialog(title, html`<p class="muted">${text}</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-k="ok">${label}</button></div>`,
    { onClick: async (b, close) => { if (await run(b, action)) close(); } });
}

// ---- Даты. Дни и часы графика приходят с сервера в поясе медцентра, пояс компьютера на них не влияет. ----
let TZ = 'Asia/Yerevan';
export const setTz = (tz) => { TZ = tz || TZ; };
const noon = (day) => new Date(day + 'T12:00:00Z');
const f = (d, o, tz) => new Intl.DateTimeFormat('ru-RU', { ...o, timeZone: tz }).format(d);
export const dayLong = (day) => f(noon(day), { weekday: 'long', day: 'numeric', month: 'long' }, 'UTC');
export const dayShort = (day) => f(noon(day), { day: 'numeric', month: 'short' }, 'UTC').replace('.', '');
export const weekday = (day) => f(noon(day), { weekday: 'short' }, 'UTC');
export const addDays = (day, n) => { const d = noon(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const monday = (day) => addDays(day, -((noon(day).getUTCDay() + 6) % 7));
export const localDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
export const clock = (d) => f(new Date(d), { hour: '2-digit', minute: '2-digit' }, TZ);
export const when = (d) => (localDay(d) === localDay() ? 'сегодня, ' : dayShort(localDay(d)) + ', ') + clock(d);
export const money = (n) => Number(n || 0).toLocaleString('ru-RU').replace(/[\u00a0\u202f]/g, ' ') + ' ₽';
export const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return n + ' ' + (a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many); };

// ---- Мелкие части ----
const IC = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10', cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2', chat: 'M4 5h16v11H9l-5 4z', doc: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 010 7M19 15c2 1 3 3 3 6',
  page: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7', bag: 'M5 8h14l1 13H4zM8 8a4 4 0 018 0', star: 'M12 3l2.7 5.8 6.3.8-4.600 4.300 1.200 6.200L12 17l-5.600 3.100 1.200-6.200L3 9.600l6.300-.8z', gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  bell: 'M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4', x: 'M6 6l12 12M18 6L6 18', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', clip: 'M20 11l-8 8a5 5 0 01-7-7l9-9a3.500 3.500 0 015 5l-9 9a2 2 0 01-3-3l8-8', send: 'M12 20V5M5 12l7-7 7 7', print: 'M7 8V3h10v5M7 17H4V8h16v9h-3M7 14h10v7H7z', lock: 'M6 11h12v10H6zM8 11V7a4 4 0 018 0v4', team: 'M8 11a4 4 0 100-8 4 4 0 000 8zM1 21c0-4 3-7 7-7s7 3 7 7M16 3a4 4 0 010 8M18 14c3 1 5 3 5 7', screen: 'M3 4h18v12H3zM8 21h8M12 16v5', log: 'M12 7v5l4 2M3 12a9 9 0 109-9 9 9 0 00-8 5M3 3v5h5',
};
export const icon = (n) => new Raw(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[n]}"/></svg>`);
export const avatar = (name, url) => (url ? html`<img class="ava" src="${String(url).startsWith('/api/') ? fileUrl(url) : ''}" alt="">` : html`<span class="ava">${String(name || '?').replace(/^(@|Dr )/, '').slice(0, 1).toUpperCase()}</span>`);
export const empty = (text) => html`<p class="empty">${text}</p>`;
// Время текстом: поле type=time на Windows с английским языком показывает AM и PM и не принимает 24:00.
export const timeField = (value, label, name = '') => html`<input class="time-in" name="${name}" value="${value}" aria-label="${label}" inputmode="numeric" maxlength="5" placeholder="09:00" pattern="([01]?[0-9]|2[0-3]):[0-5][0-9]|24:00" title="Время в виде 09:00" required>`;
export const timeOf = (input) => input.value.trim().padStart(5, '0');
export const systemOf = (ua) => (/HealKapDesktop/.test(ua) ? 'Программа для компьютера' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Устройство');
export const loading = html`<p class="empty">Загрузка…</p>`;
export const tag = (text, kind = '') => html`<span class="tag ${kind}">${text}</span>`;
