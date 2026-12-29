// Общее для всех разделов: разметка без подстановки чужого кода, запросы к серверу, окна, тексты ошибок, даты.
import { LOCALE, dateText, parts, tr, word } from './i18n.mjs';
class Raw { constructor(s) { this.s = s; } }
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const put = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(put).join('') : v == null || v === false ? '' : esc(v));
/** Шаблон разметки: всё подставленное экранируется, кроме другого html`…`. */
export const html = (src, ...vals) => {
  const x = parts(src), p = x ? x.parts : src;   // в переводе подстановки могут стоять в другом порядке
  return new Raw(p.reduce((s, q, i) => s + q + (i < p.length - 1 ? put(vals[x ? x.order[i] : i]) : ''), ''));
};
export const draw = (el, raw) => { el.innerHTML = put(raw); };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---- Сервер ----
const hooks = { logout() {}, lock() {}, net() {}, confirm: null, idle: () => false };
/** logout: сеанс закончился; lock: экран закрыт; confirm: подтвердить личность перед важным действием; idle: за компьютером никого; net: есть ли связь с сервером. */
export const setHooks = (h) => Object.assign(hooks, h);
// Сотрудник ходит через /clinic/api/: там действует его сеанс. Общий e2ee.js об этом не знает, поэтому адрес меняем здесь.
let staff = false;
export const setStaff = (on) => { staff = on; };
export const fileUrl = (u) => (staff && String(u).startsWith('/api/') ? '/clinic' + u : u);
const send = window.fetch.bind(window);
// Фоновые запросы (новые события, часы) работой не считаются: с этой пометкой сервер не продлевает время до блокировки.
window.fetch = (u, o) => {
  if (staff && hooks.idle()) { const headers = new Headers(o?.headers); headers.set('x-hk-idle', '1'); o = { ...o, headers }; }
  return send(typeof u === 'string' ? fileUrl(u) : u, o);
};
export const fail = (code, status = 0, data = {}) => Object.assign(new Error(code), { code, status, data });
export async function api(method, url, body) {
  const bin = body instanceof Blob;
  const headers = { 'x-hk-csrf': '1' };
  if (body !== undefined) headers['content-type'] = bin ? 'application/octet-stream' : 'application/json';
  let r;
  try { r = await fetch('/api' + url, { method, headers, body: body === undefined ? undefined : bin ? body : JSON.stringify(body) }); }
  catch { hooks.net(false); throw fail('offline'); }
  hooks.net(r.status < 502 || r.status === 503);   // 502 и 504: программа или nginx не дозвались сервера
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  if (r.status === 401 && data.error === 'unauthorized') hooks.logout();
  if (r.status === 423) hooks.lock();
  if (data.error === 'stepup_required') { await hooks.confirm(); return api(method, url, body); }
  throw fail(data.error || 'http_' + r.status, r.status, data);
}
export const get = (u) => api('GET', u);
/** Филиалы для списков и подписей. Для правки названия берите исходные через get. */
export const getBranches = async () => (await get('/app/clinic/branches')).map((b) => ({ ...b, name: word(b.name) }));
// Филиал, выбранный слева вверху. Пусто: все филиалы. Выбирает только владелец, остальные видят свои филиалы. Выбор помнит этот компьютер.
let here = '', hereKey = '';
export const place = () => here;
export const setPlace = (id) => { here = id; localStorage.setItem(hereKey, id); };
export const loadPlace = (member, branches, free) => { hereKey = 'hk_clinic_place_' + member; if (!free) { here = ''; return; } const id = localStorage.getItem(hereKey); here = branches.length > 1 && branches.some((b) => b.id === id) ? id : ''; };
/** Адрес списка с выбранным филиалом. */
export const inPlace = (u) => (here ? u + (u.includes('?') ? '&' : '?') + 'branch=' + here : u);
export const post = (u, b = {}) => api('POST', u, b);
export const putJson = (u, b) => api('PUT', u, b);

const ERR = {
  section_closed: tr('Этого раздела нет в вашем кабинете'), post_closed: tr('Такой должности здесь нет'), admin_exists: tr('В этом филиале администратор уже есть. Сначала смените ему должность или приостановите доступ'),
  locked: tr('Экран закрыт. Подтвердите личность'), cancelled: tr('Отменено'), missing_permission: tr('У вас нет этого права. Обратитесь к владельцу медцентра'), clinic_staff_login: tr('Общий вход выключен владельцем. Войдите как сотрудник'),
  bad_key: tr('Ключ не подошёл: проверьте его или попросите новый'), access_closed: tr('Доступ закрыт. Обратитесь к владельцу медцентра'), device_pending: tr('Устройство ждёт подтверждения владельца. После этого войдите ещё раз'), device_blocked: tr('Это устройство заблокировано владельцем'), current_device: tr('Это устройство, за которым вы сейчас работаете'),
  passkey_failed: tr('Passkey не подошёл. Попробуйте ещё раз'), passkey_cancelled: tr('Passkey не подтверждён. Попробуйте ещё раз'), passkey_exists: tr('На этом устройстве ваш Passkey уже есть. Войдите по Passkey'), passkey_unsupported: tr('Здесь нельзя использовать Passkey. Откройте healk.site/clinic в новом браузере'), challenge_expired: tr('Время вышло. Попробуйте ещё раз'),
  owner_by_healkap: tr('Данные владельца меняет HealKap'), role_in_use: tr('Набор назначен сотрудникам. Сначала смените им роль'), conflict: tr('Такое название уже есть'), terms_required: tr('Подтвердите согласие с правилами'),
  offline: tr('Нет связи с сервером. Проверьте интернет'), unauthorized: tr('Войдите снова'), maintenance: tr('Идут технические работы. Попробуйте позже'), platform_disabled: tr('HealKap временно недоступен'),
  bad_credentials: tr('Неверный логин или пароль'), captcha_required: tr('Введите код с картинки'), captcha_failed: tr('Код с картинки введён неверно'), login_locked: tr('Слишком много попыток. Подождите 15 минут'),
  bad_room_time: tr('Проверьте время: конец должен быть позже начала и не в прошлом'), room_closed: tr('Кабинет в это время уже закрыт'), block_not_found: tr('Кабинет уже открыт'),
  bad_code: tr('Неверный код'), bad_pin: tr('Неверный код пароль'), pin_blocked: tr('Код пароль введён неверно 5 раз. Подтвердите личность другим способом'), code_used: tr('Этот код уже использован. Дождитесь следующего'), code_locked: tr('Слишком много неверных кодов. Попробуйте позже или попросите новый ключ подключения'), code_no_device: tr('На этом компьютере вход по коду не подключён. Нажмите «Подключить по ключу»'), passkey_first: tr('Сначала добавьте Passkey'), easy_pin: tr('Слишком простой код. Придумайте другой'), ticket_expired: tr('Время вышло. Войдите ещё раз'), pending_review: tr('Заявка ещё на проверке у HealKap. Войти можно будет после одобрения'), registration_rejected: tr('Заявка на регистрацию отклонена'), account_blocked: tr('Аккаунт заблокирован'),
  out_of_shift: tr('Врач в это время не работает в этом филиале. Проверьте смены'), shift_has_appts: tr('В это время записаны пациенты. Сначала перенесите или отмените их записи'), changed: tr('Запись только что изменили на другом рабочем месте. Откройте её ещё раз'), appt_closed: tr('Запись уже закрыта, изменить её нельзя'), outside_hours: tr('Эти часы вне графика медцентра. Врач принимает только в часы работы медцентра'), room_required: tr('Выберите кабинет'), lab_full: tr('На это время уже записано столько человек, сколько филиал принимает сразу. Выберите другое время'), tests_required: tr('Выберите хотя бы один анализ'), test_gone: tr('Этого анализа больше нет в каталоге. Обновите раздел'), test_elsewhere: tr('Этот анализ не делают в выбранном филиале'), no_usual_hours: tr('Обычные часы врача ещё не заданы'), doctor_away: tr('Врач временно недоступен. Выберите другого врача'), appt_past: tr('Это время уже прошло. Перенесите запись или отмените её.'), appts_other_scope: tr('У врача есть записи, к которым у вас нет доступа. Попросите владельца.'), no_appts_right: tr('У вас нет права менять записи. Попросите владельца или администратора.'), appt_not_found: tr('Запись не найдена. Обновите раздел'), too_early: tr('Отметить это можно только в день приёма'),
  bad_discount: tr('Скидка больше стоимости'), bad_birth: tr('Проверьте дату рождения'), bad_age: tr('Возраст «от» больше возраста «до»'), patient_exists: tr('Пациент с этим аккаунтом уже есть в базе. Найдите его поиском'), patient_linked: tr('К этому пациенту уже подключён аккаунт'), patient_not_found: tr('Пациент не найден'), user_not_found: tr('Пациент с таким именем не найден в HealKap или закрыл свой аккаунт от сообщений'),
  already_started: tr('Приём уже начался, отменить его нельзя'), bad_schedule: tr('Проверьте время: начало раньше конца, промежутки не пересекаются'), bad_day: tr('Этот день уже прошёл'),
  branch_not_found: tr('Филиал не найден. Обновите раздел'), room_not_found: tr('Кабинет не найден. Обновите раздел'), doctor_not_found: tr('Врача уже нет в медцентре. Обновите раздел'), main_branch: tr('Основной филиал закрыть нельзя, его адрес и телефон меняются в разделе «Страница»'),
  bad_date: tr('Проверьте дату'), pay_changed: tr('Пока вы смотрели, данные изменились. Проверьте сумму ещё раз'), nothing_due: tr('Начислять нечего: всё уже начислено'), file_key_missing: tr('На сервере не настроено шифрование. Напишите в HealKap'), pay_unreadable: tr('Не удалось прочитать суммы. Напишите в HealKap'),
  hire_by_manager: tr('Новых сотрудников принимает управляющий или владелец'), doctor_elsewhere: tr('Врач принимает и в другом филиале. Убрать его из медцентра может владелец'),
  not_subordinate: tr('Этот сотрудник или такая должность вам не подчиняются'), rights_exceed: tr('Нельзя дать право, которого нет у вас'), manager_exists: tr('В этом филиале управляющий уже есть. Сначала смените ему должность или приостановите доступ'), chief_exists: tr('В этом филиале главврач уже есть. Сначала смените ему должность или приостановите доступ'), acting_who: tr('Выберите, кто будет замещать'), acting_exists: tr('Замещение уже назначено. Сначала закончите прежнее'), acting_place: tr('Этот сотрудник видит другой филиал или больше отделений, поэтому заменить не может. Выберите другого'), branch_required: tr('Выберите хотя бы один филиал'), department_has_head: tr('У отделения уже есть заведующий. Сначала смените ему отделение'), doctor_taken: tr('У этого врача уже есть вход в кабинет'), dismiss_by_chief: tr('Уволить может главврач, управляющий или владелец. Вы можете приостановить доступ'), suspended_above: tr('Доступ приостановил руководитель выше, вернуть его может только он'),
  department_not_found: tr('Отделение не найдено. Обновите раздел'), department_required: tr('Выберите хотя бы одно отделение'), department_in_use: tr('В отделении есть врачи или сотрудники. Сначала переведите их'), doctor_required: tr('Выберите врача'), patient_elsewhere: tr('Этот пациент уже есть в базе медцентра, но не записан к вашим врачам. Попросите администратора записать его'), patient_in_clinic: tr('Этот пациент уже был в другом филиале. Выберите его из базы: введите его телефон или имя в HealKap целиком'),
  branch_in_use: tr('В этом филиале есть будущие смены. Сначала уберите их'), branch_has_departments: tr('В этом филиале есть отделения. Сначала перенесите их в другой филиал или уберите в архив'), branch_has_staff: tr('В этом филиале есть люди. Сначала смените им филиал или увольте их в разделе «Персонал»'), room_in_use: tr('В этом кабинете есть будущие смены. Сначала уберите их'), too_many: tr('Слишком много за один раз. Уменьшите срок'), no_days: tr('В этот срок не попал ни один выбранный день'),
  doctor_other_branch: tr('Этот врач не работает в вашем филиале'), nothing_to_copy: tr('На этой неделе нет смен, повторять нечего'), absence_exists: tr('На эти дни отсутствие уже отмечено'), bad_timezone: tr('Часовой пояс не найден'),
  chat_closed: tr('У этого человека больше нет входа в кабинет. Написать ему нельзя'), chat_no_key: tr('Ключ чата на этом компьютере сменился. Обновите страницу'), chat_key_old: tr('Состав чата только что изменился. Отправьте ещё раз'),
  already_linked: tr('Этот врач уже в вашем медцентре'), already_requested: tr('Приглашение этому врачу уже отправлено'), bad_state: tr('Состояние уже изменилось. Обновите раздел'),
  not_in_plan: tr('Это не входит в подписку медцентра'), too_many_waiting: tr('На проверке уже 5 постов. Дождитесь решения HealKap'), already_published: tr('Пост уже опубликован, изменить его нельзя'), empty_post: tr('Напишите текст или добавьте фото'),
  patient_booked: tr('У пациента есть незавершённые записи. Сначала отмените или завершите их'), patient_closed: tr('Карточка этого пациента закрыта по его просьбе. Она откроется, если он сам запишется снова'),
  greet_not_now: tr('Сейчас поздравить нельзя'), greet_nobody: tr('Отправлять некому: все уже получили поздравление'), greet_closed: tr('Сегодня это поздравление отправить нельзя'),
  wait_not_found: tr('Этого пациента уже нет в листе ожидания. Обновите раздел'), wait_too_far: tr('Ждать можно не дольше 90 дней'), bad_wait_hours: tr('В эти часы приём не поместится'), already_waiting: tr('Пациент уже ждёт этого врача'), waits_full: tr('В листе ожидания слишком много пациентов'),
  bad_file: tr('Проверьте файл: услуги в нём повторяются'),
  service_exists: tr('Такая услуга в этой категории уже есть. Измените название или исправьте прежнюю'),
  service_not_found: tr('Услуга не найдена. Обновите раздел'), bad_sale: tr('Цена со скидкой должна быть меньше обычной'), bad_prices: tr('Свои цены повторяются. Оставьте одну на врача и филиал'), bad_parts: tr('Комплекс можно собрать только из простых услуг'), service_in_complex: tr('Услуга входит в комплекс. Сначала уберите её оттуда'), services_in_catalog: tr('Услуги и цены ведутся в разделе «Услуги и цены»'), bad_rule: tr('Укажите, насколько изменить цены'), too_many_plans: tr('Назначено слишком много изменений цен'), too_many_services: tr('В каталоге не больше 1000 услуг'), catalog_not_empty: tr('В каталоге уже есть услуги'),
  items_limit: tr('Достигнут лимит товаров вашей подписки'), contacts_not_allowed: tr('Уберите телефоны, ссылки и мессенджеры: покупатели пишут вам в чат HealKap'), bad_old_price: tr('«Старая цена» должна быть больше цены'), bad_photos: tr('Фото не загрузились, добавьте их заново'), no_ship_option: tr('Выберите доставку или самовывоз'), too_many_photos: tr('Слишком много фото без товара, попробуйте позже'), currency_changed: tr('Валюта изменилась. Откройте товар ещё раз'), bad_title: tr('Название: от 3 символов'),
  nothing_to_change: tr('Вы ничего не изменили'), appt_unconfirmed: tr('Запись не подтверждали. Её можно перенести или отменить'), bad_transition: tr('Статус заказа уже изменился'), reason_required: tr('Укажите причину'),
  res_no_lab_key: tr('На этом компьютере ещё нет ключа результатов. Попросите владельца открыть кабинет: ключ придёт сам'), res_key_old: tr('Ключ результатов сменился. Попробуйте ещё раз'), res_forged: tr('Подпись файла не подтверждена, открывать его нельзя'),
  res_closed: tr('Этот файл лаборатория больше не открывает'), res_too_many: tr('По одной записи можно отправить до 10 файлов'), res_bad_file: tr('Подойдёт PDF или фото JPG и PNG'), res_big_file: tr('Файл больше 15 МБ'), results_off: tr('Отправка результатов сейчас выключена'),
  res_list_signer: tr('Владелец начал ключи результатов заново. Уточните это у него'), res_list_forged: tr('Список ключей результатов не подтверждён. Отправка остановлена, сообщите владельцу'), res_list_old: tr('Сервер прислал старый список ключей результатов. Отправка остановлена, сообщите владельцу'), res_list_new: tr('Владелец начал ключи результатов заново. Уточните это у него'),
  no_consent: tr('Пациент не разрешил присылать результаты'), res_patient_no_key: tr('Пациент ещё не открывал HealKap на телефоне, поэтому зашифровать файл для него нельзя'), chat_no_key: tr('Ключ этого компьютера ещё не готов. Обновите страницу'),
  e2ee_restore: tr('Сначала откройте ключ переписки на этом компьютере'), peer_key_changed: tr('Ключ собеседника сменился. Нажмите на замок и подтвердите новый ключ'), e2ee_error: tr('Не удалось зашифровать сообщение. Проверьте интернет'), reply_not_in_plan: tr('Ответы пациентам недоступны на вашем тарифе'), peer_unavailable: tr('Собеседник сейчас недоступен'), call_active: tr('Сначала закончите текущий разговор'),
  blocked: tr('Переписка недоступна: один из вас заблокировал другого'), request_pending: tr('Пока собеседник не принял запрос, можно отправить одно текстовое сообщение'), bad_media: tr('Такой файл отправить нельзя'),
  recipient_not_found: tr('Этот собеседник сейчас недоступен для переписки'), key_changed: tr('Ключ переписки сменился. Попробуйте ещё раз'), declined: tr('Запрос отклонён на другом устройстве'), timeout: tr('Время ожидания вышло. Попробуйте ещё раз'),
};
const BUSY = { doctor_busy: tr('Врач в это время уже занят'), room_busy: tr('Кабинет в это время уже занят') };
/** Чем и до скольки занято: сервер называет врача, только если сотруднику он открыт. */
const busyText = ({ code, data = {} }) => {
  const x = data.busy, day = data.day && dayShort(data.day); if (!x) return BUSY[code] + (day ? ': ' + day : '');
  const time = (day ? day + ', ' : '') + tr`с ${x.from} до ${x.to}`;
  if (x.closed) return tr`Кабинет закрыт. ${time}`;
  return code === 'doctor_busy' ? `${BUSY[code]}: ${time}` : x.name ? tr`Кабинет занят. ${time} в нём принимает ${x.name}` : tr`Кабинет занят. ${time} в нём принимает другой врач`;
};
export const errText = (e) => (BUSY[e?.code] ? busyText(e) : ERR[e?.code]) || (e?.status === 413 ? tr('Файл слишком большой') : e?.status === 429 ? tr('Слишком много запросов. Подождите минуту') : e?.status === 400 ? tr('Проверьте заполненные поля') : e?.status === 404 ? tr('Не найдено. Обновите раздел') : tr('Не получилось. Попробуйте ещё раз'));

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
// Клавиатура iPhone закрывает низ страницы и сдвигает её: окно ставим в ту часть, которая видна.
const vv = window.visualViewport;
const fit = () => { const s = document.documentElement.style; s.setProperty('--vh', vv.height + 'px'); s.setProperty('--vt', vv.offsetTop + 'px'); };
if (vv) { fit(); vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
let dlgDone = null;
const finish = () => { const fn = dlgDone; dlgDone = null; fn?.(); };
function openDlg(content, onClick, onClose) {
  const d = $('#dlg');
  if (d.open) { d.close(); finish(); }
  draw(d, content); d.onclick = onClick; dlgDone = onClose || null;
  // Событие close приходит позже: к этому времени здесь уже может быть открыто следующее окно.
  d.onclose = () => { if (!d.open) { draw(d, ''); finish(); } };
  d.showModal();
  if (document.activeElement?.dataset.k === 'close') { d.tabIndex = -1; d.focus(); }   // без синего кольца вокруг ✕ при каждом открытии
  return d;
}
/** Фото на весь экран; нажатие закрывает. */
export const viewer = (src) => { const d = openDlg(html`<img class="big" src="${src}" alt="Фото">`, () => d.close()); };
/** Кадрирование фото перед отправкой (окно из ../crop.js): отдаёт готовые JPEG, без выбранных ничего не вернёт. */
export const crop = (files, o) => window.hkCrop(files, { ...o, bad: () => toast(tr('Это не похоже на фото. Подойдёт JPG, PNG или WebP')),
  words: { title: tr('Кадрирование'), hint: tr('Переместите и увеличьте'), zoom: tr('Масштаб'), rotate: tr('Повернуть'), original: tr('Оригинал'), cancel: tr('Отмена'), done: tr('Готово') } });
/** Показать окно. onClick(кнопка с data-k, закрыть, окно) обрабатывает нажатия. onClose вызывается при любом закрытии. */
export function dialog(title, body, { onClick, onClose, wide } = {}) {
  const d = openDlg(html`<form class="dlg ${wide ? 'wide' : ''}"><header><button type="button" class="round" data-k="close" aria-label="Закрыть">${icon('x')}</button><h2>${title}</h2></header><div class="dlg-body">${body}</div></form>`, (e) => {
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
export const dayLong = (day) => dateText(noon(day), { weekday: 'long', day: 'numeric', month: 'long' });
export const dayShort = (day) => dateText(noon(day), { day: 'numeric', month: 'short' }).replace('.', '');
export const dayMonth = (day) => dateText(noon(day), { day: 'numeric', month: 'long' });
export const weekday = (day) => dateText(noon(day), { weekday: 'short' });
export const addDays = (day, n) => { const d = noon(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const monday = (day) => addDays(day, -((noon(day).getUTCDay() + 6) % 7));
/** Пояс словами для человека: «GMT+4», а не служебное имя. */
export const tzText = (tz) => { try { return new Intl.DateTimeFormat('en', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName').value; } catch { return tz; } };
export const localDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
export const clock = (d) => new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(d));
export const when = (d) => (localDay(d) === localDay() ? tr('сегодня, ') : dayShort(localDay(d)) + ', ') + clock(d);
const CUR = { RUB: '₽', USD: '$', EUR: '€', AMD: '֏' };
/** Сумма маркетплейса: у каждого товара и заказа своя валюта. */
export const money = (n, cur) => { n = Math.round((n || 0) * 100) / 100; return n.toLocaleString(LOCALE, { minimumFractionDigits: Number.isInteger(n) ? 0 : 2 }).replace(/[\u00a0\u202f]/g, ' ') + ' ' + (CUR[cur] || cur); };
export { plural } from './i18n.mjs';

// ---- Мелкие части ----
const IC = {
  phone: 'M6 3h4l1.500 5-2.500 1.500a11 11 0 005.500 5.500L16 12.500l5 1.500v4a3 3 0 01-3 3C10 21 3 14 3 6a3 3 0 013-3z', cam: 'M3 7h12v10H3zM15 11l6-3.500v9L15 13z', mic: 'M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM6 11a6 6 0 0012 0M12 17v4', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  chart: 'M4 20h16M7 20v-7M12 20V5M17 20v-11', filter: 'M4 7h16M7 12h10M10 17h4', gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7C9 7 7 5.500 8 4s4 0 4 3c0-3 3-4.500 4-3s-1 3-4 3', door: 'M6 21V4h12v17M3 21h18M14 12h.01', down: 'M6 9l6 6 6-6', load: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  board: 'M4 5h16v15H4zM4 10h16M9 10v10M15 10v10M8 3v4M16 3v4', user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-5 3-7 8-7s8 2 8 7',
  plan: 'M4 4h5v16H4zM9 4h6v10H9zM15 4h5v13h-5z', pin: 'M12 21c5-6 7-9 7-12a7 7 0 10-14 0c0 3 2 6 7 12zM12 11a2 2 0 100-4 2 2 0 000 4z', home: 'M3 11l9-8 9 8M5 10v10h14V10', cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2', chat: 'M4 5h16v11H9l-5 4z', doc: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 010 7M19 15c2 1 3 3 3 6',
  coin: 'M12 3.5a8.5 8.5 0 100 17 8.5 8.5 0 000-17zM9.5 8.5v7M14.5 8.5v7M9.5 12h5', post: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5', queue: 'M4 6h10M4 12h7M4 18h7M17 11a5 5 0 100 10 5 5 0 000-10zM17 13.500V16l1.500 1.500', price: 'M3 12V4h8l10 10-8 8zM7.500 8.500h.01', page: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7', bag: 'M5 8h14l1 13H4zM8 8a4 4 0 018 0', star: 'M12 3l2.7 5.8 6.3.8-4.600 4.300 1.200 6.200L12 17l-5.600 3.100 1.200-6.200L3 9.600l6.300-.8z', gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  ok: 'M5 12.500l4.500 4.500L19 7.500', bell: 'M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4', x: 'M6 6l12 12M18 6L6 18', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', clip: 'M20 11l-8 8a5 5 0 01-7-7l9-9a3.500 3.500 0 015 5l-9 9a2 2 0 01-3-3l8-8', send: 'M12 20V5M5 12l7-7 7 7', print: 'M7 8V3h10v5M7 17H4V8h16v9h-3M7 14h10v7H7z', lock: 'M6 11h12v10H6zM8 11V7a4 4 0 018 0v4', team: 'M8 11a4 4 0 100-8 4 4 0 000 8zM1 21c0-4 3-7 7-7s7 3 7 7M16 3a4 4 0 010 8M18 14c3 1 5 3 5 7', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5', out: 'M10 4H4v16h6M9 12h12M17 8l4 4-4 4', menu: 'M4 7h16M4 12h16M4 17h16', side: 'M4 5h16v14H4zM9 5v14M16 9l-3 3 3 3', screen: 'M3 4h18v12H3zM8 21h8M12 16v5', log: 'M12 7v5l4 2M3 12a9 9 0 109-9 9 9 0 00-8 5M3 3v5h5',
};
export const icon = (n) => new Raw(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[n]}"/></svg>`);
// Рядом с фото всегда буква: видна, пока фото грузится, и остаётся, если оно не пришло. Загруженные раньше адреса показываем сразу;
// если срок хранения вышел и фото едет заново, через четверть секунды возвращается буква.
const PH_OK = new Set();
let phTimer = 0;
const phLate = () => { phTimer = 0; document.querySelectorAll('[data-ph="ok"]').forEach((im) => { im.dataset.ph = 'wait'; }); };
export const phImg = (src, cls, fallback) => {
  const ok = PH_OK.has(src); if (ok) { clearTimeout(phTimer); phTimer = setTimeout(phLate, 250); }
  return html`<img class="${cls}" src="${src}" alt="" data-ph="${ok ? 'ok' : 'wait'}">${fallback}`;
};
export const avatar = (name, url) => {
  const ini = html`<span class="ava">${String(name || '?').replace(/^(@|Dr )/, '').slice(0, 1).toUpperCase()}</span>`;
  if (!url || !String(url).startsWith('/api/')) return ini;
  return phImg(fileUrl(url), 'ava', ini);
};
document.addEventListener('load', (e) => { const im = e.target; if (!im.dataset?.ph) return; PH_OK.add(im.getAttribute('src')); im.nextElementSibling?.remove(); im.removeAttribute('data-ph'); }, true);
document.addEventListener('error', (e) => { const im = e.target; if (!im.dataset?.ph) return; PH_OK.delete(im.getAttribute('src')); im.remove(); }, true);
export const empty = (text) => html`<p class="empty">${text}</p>`;
// Время текстом: поле type=time на Windows с английским языком показывает AM и PM и не принимает 24:00.
export const timeField = (value, label, name = '') => html`<input class="time-in" name="${name}" value="${value}" aria-label="${label}" inputmode="numeric" maxlength="5" placeholder="09:00" pattern="([01]?[0-9]|2[0-3]):[0-5][0-9]|24:00" title="Время в виде 09:00" required>`;
// «2200» или «9» после ввода становится «22:00» и «09:00».
document.addEventListener('focusout', (e) => {
  const i = e.target; if (!i.matches?.('.time-in')) return;
  const n = i.value.replace(/\D/g, ''); if (!n || i.checkValidity() && i.value.length === 5) return;
  const v = n.length < 3 ? n.padStart(2, '0') + ':00' : n.slice(0, -2).padStart(2, '0') + ':' + n.slice(-2);
  if (/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/.test(v)) i.value = v;
});
export const timeOf = (input) => input.value.trim().padStart(5, '0');
export const systemOf = (ua) => (/HealKapDesktop/.test(ua) ? tr('Программа для компьютера') : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : tr('Устройство'));
export const loading = html`<p class="empty">Загрузка…</p>`;
export const tag = (text, kind = '') => html`<span class="tag ${kind}">${text}</span>`;
