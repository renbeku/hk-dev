// Панель суперадмина HealKap. Без внешних зависимостей, без innerHTML с данными (защита от XSS).
// Панель открывается по /garant/ (владелец) или /master/ (админы). Запросы идут через тот же префикс: nginx по нему передаёт серверу, откуда пришёл вход.
import { reasonOf, whoOf, targetOf, routeOf, httpRu, diffOf, codesFor } from './audit-view.js';
const BASE = '/' + (location.pathname.split('/')[1] || 'garant');
const API = BASE + '/api/panel';
const fixU = (v) => (typeof v === 'string' ? (v.startsWith('/api/panel/') ? BASE + v : v)
  : Array.isArray(v) ? v.map(fixU) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fixU(x)])) : v);
// Код страны для телефона (phonecc.js, общий с приложением): список стран и чтение номера в международном виде.
const PH = window.HK_PHONE;
const NAME_OK = /^[\p{L}][\p{L} .'\-]{0,78}[\p{L}.]$/u;   // как на сервере (/me/name)
const ccSelect = (iso = 'AM') => h('select', { 'data-no-i18n': '' }, PH.LIST.map((r) => h('option', { value: r[0], selected: r[0] === iso }, PH.label(r[0]))));
const ccPhone = (cc, input) => { input.placeholder = input.placeholder || PH.hint(cc.value); cc.addEventListener('change', () => { if (!input.dataset.mask) input.placeholder = PH.hint(cc.value); }); return cc; };
const ERR = {
  pharmacy_checkup: 'Аптеки не публикуют чекапы.', checkup_category: 'Категория «Чекапы» допустима только для чекапа.',
  demo_cli_exists: 'Уже есть демо данные, созданные командой на сервере. Сначала сотрите их.', demo_changed: 'Демо аккаунты изменились. Откройте раздел ещё раз.',
  clinic_email_locked: 'Почту медцентра меняет супер админ или главный админ.',
  clinic_owner_locked: 'Владелец уже подключался. Его ключ, сброс входа и передачу прав делает только супер админ.', identity_required: 'Сначала проверьте личность владельца.', owner_contact_required: 'Укажите телефон или почту владельца.', clinic_status_page: 'Статус этого медцентра меняется в разделе «Учреждения».',
  bad_timezone: 'Часовой пояс не найден. Пример: Asia/Yerevan.', clinic_closed: 'Медцентр закрыт: сначала верните ему рабочий статус.', bad_state: 'Состояние уже изменилось. Откройте заново.',
  too_large: 'Файл больше 500 МБ.', too_many: 'Достигнут предел: не больше 100 файлов в заметке и 2000 заметок.', file_key_missing: 'На сервере не задан ключ шифрования файлов (HK_FILE_KEY).', upload_failed: 'Загрузка прервалась. Попробуйте ещё раз.', empty: 'Файл пустой.',
  no_photo: 'Фото ещё не загружено.', future_month: 'Этот месяц ещё не наступил, оклад за него начислить нельзя.', owner_title: 'Имя супер админа меняется в поле «Имя в шапке».', no_changes: 'Изменений нет.',
  not_pending: 'Отзыв уже проверен.', workplace_doctor_off: 'Аккаунт врача заблокирован или удалён. Одобрить место работы нельзя, заявку можно отклонить.', workplace_clinic_off: 'Аккаунт медцентра заблокирован или удалён. Одобрить место работы нельзя, заявку можно отклонить.',
  staff_only: 'Это может только руководитель персонала.', head_only_owner: 'Главными админами управляет только супер админ.', not_self: 'Себе это изменить нельзя.', head_has_all: 'У главного админа и так все права.', already_head: 'Уже главный админ.', admins_only: 'Только для админов.', chat_disabled: 'Чат команды выключен.', chat_banned: 'Вам запрещено писать в чат.', chat_forbidden: 'Этот чат вам недоступен.',
  content_changed: 'Автор изменил содержимое, пока его проверяли. Посмотрите новую версию и решите ещё раз.', nothing_to_approve: 'Товар уже проверен.', nothing_to_reject: 'Товар уже проверен.', not_published: 'Товар не в продаже.', not_blocked: 'Товар не заблокирован.',
  login_taken: 'Этот логин уже занят.', login_reserved: 'Этот логин служебный, его занять нельзя.', bad_login: 'Логин: от 3 до 16 символов, латиница, цифры и _.',
  phone_taken: 'Этот телефон уже у другого аккаунта.', email_taken: 'Эта почта уже у другого аккаунта с той же ролью.', email_unreadable: 'Почта в заявке не открывается. Отклоните заявку и попросите отправить её снова.', bad_birth: 'Проверьте дату рождения.', nothing_to_change: 'Вы ничего не изменили.', sex_patient_only: 'Пол указывается только у пациента.',
  fs_not_found: 'Файл или папка не найдены.', fs_denied: 'Нет прав на это действие.', fs_exists: 'Файл или папка с таким именем уже есть.', fs_bad_name: 'Недопустимое имя.',
  fs_changed: 'Файл изменили на сервере, пока он был открыт. Закройте его и откройте заново.', fs_no_session: 'Консоль закрыта. Откройте её снова.',
  fs_protected: 'Эту системную папку удалять нельзя.', fs_not_file: 'Это не файл.', fs_not_dir: 'Это не папка.', fs_is_dir: 'Это папка.', fs_os: 'Ошибка файловой системы.', fs_bad_path: 'Неверный путь.',
  mail_off: 'Почта не подключена на сервере (HK_SMTP_URL).', mail_failed: 'Письмо не отправилось: проверьте адрес ящика, пароль приложения и HK_MAIL_FROM.',
  console_off: 'Консоль выключена на сервере.', console_no_keys: 'Консоль ещё не знает ваших ключей. Выполните на сервере: healkap-console trust', console_key_untrusted: 'Этому ключу консоль не разрешена. Выполните на сервере: healkap-console trust', console_key_failed: 'Консоль не приняла ключ доступа.', console_key_expired: 'Подтверждение устарело. Откройте консоль ещё раз.', rollback_busy: 'Откат уже идёт. Дождитесь его окончания.', rollback_bad_key: 'Это не похоже на ключ резервных копий.', rollback_failed: 'Откат не запустился.', backup_s3_failed: 'Копию не удалось забрать из S3. Проверьте подключение: healkap-s3 check.', console_busy: 'Открыто слишком много консолей. Закройте лишние.', console_failed: 'Консоль не открылась.', console_timeout: 'Сервер консоли не отвечает.',
  bad_media: 'Файл не подходит.', bad_nick: 'Ник: от 3 до 30 символов, латиница, цифры, точка и подчёркивание.', nick_taken: 'Такой ник уже занят.', cannot_publish: 'Для публикации нужен ник и активный аккаунт.', gallery_full: 'В галерее не больше 24 фото.', not_clinic: 'Это не медцентр.', bad_staff: 'Список врачей неверный.', feed_all_only: 'В ленту можно отправить только всем.', empty_message: 'Добавьте текст, вложение или геолокацию.', bad_audience: 'Проверьте список получателей.', no_recipients: 'Нет получателей для этого сообщения.',
  platform_disabled: 'Платформа отключена владельцем.', slug_exists: 'Такой адрес страницы уже есть.', bad_slug: 'Идентификатор: от 2 до 60 символов, латиница, цифры, дефис и подчёркивание.', bad_names: 'Нужно хотя бы одно название. Язык указывается двухбуквенным кодом.', slug_immutable: 'Идентификатор после создания не меняется.', already_hidden: 'Публикация уже скрыта.', not_hidden: 'Публикация не скрыта.',
  unauthorized: 'Сеанс закончился. Войдите снова.', forbidden: 'Нет доступа.', owner_only: 'Только для владельца.', missing_permission: 'Нет нужного права.',
  cooldown: 'Глобальные изменения временно закрыты после смены ключей.', reason_required: 'Укажите причину (не короче 3 символов).', confirm_required: 'Нужно подтверждение.',
  feature_protected: 'Эта возможность защищена от изменений.', clinical_data_forbidden: 'Клинические данные панели недоступны.', preview_mismatch: 'Текст или аудитория изменились. Повторите предпросмотр.',
  gallery_full: 'В галерее уже 60 фото. Удалите ненужные, чтобы загрузить новые.', background_in_use: 'Это фото сейчас стоит фоном. Сначала поставьте другое.', bad_background: 'Фото не найдено. Обновите страницу.',
  preview_stale: 'Цены изменились, пока окно было открыто. Проверьте список ещё раз.', nothing_to_change: 'Менять нечего: эта валюта уже стоит, цен для перевода нет.', not_last_run: 'Отменить можно только последнюю смену валюты.', bad_rate: 'Курс не подходит: сумма выходит слишком маленькой или слишком большой.', currency_changed: 'Валюта платформы изменилась. Обновите страницу.', bad_amount: 'У драма нет сотых: укажите целую сумму.',
  coin_no_legal: 'Включить нельзя: в документах приложения ещё нет правил о монетах.', coin_limits: 'Лимит в сутки не может быть больше лимита за 30 дней.', coin_off: 'HealKoin выключен.', coin_invite_decided: 'Это приглашение уже проверено.', coin_low_balance: 'У человека меньше монет, чем вы хотите списать.', coin_op_conflict: 'Предыдущее исправление уже записано. Проверьте журнал, прежде чем добавить новое.',
  login_failed: 'Не удалось войти по ключу.', invalid_token: 'Ссылка недействительна или устарела.', stepup_failed: 'Проверка личности не пройдена.', bad_background: 'Недопустимое значение фона.', bad_image: 'Подходят только JPG, PNG или WebP до 3 МБ.',
  bad_transition: 'Этот переход статуса недопустим.', account_not_deletable: 'Этот аккаунт нельзя удалить: он отозван.', phone_exists: 'Этот номер уже зарегистрирован.', name_exists: 'Роль с таким названием уже есть.', role_in_use: 'Роль назначена админам: сначала смените им роль.',
  slot_unavailable: 'Это время уже занято или прошло. Выберите другое.', patient_busy: 'Пациент в это время уже записан к другому врачу.', patient_closed: 'Карточка пациента в этом медцентре закрыта по его просьбе. Записаться он может только сам.', not_connected: 'К этому врачу нельзя записать: он не подключён к медцентру.', booking_off: 'Запись к этому врачу выключена в его подписке или настройках.', clinic_booking: 'Эту запись переносит сам медцентр в своём расписании.', doctor_has_appts: 'У врача есть будущие записи в этом медцентре. Сначала перенесите или отмените их.',
  demo_account: 'Это демо аккаунт. Запись, вход и кабинет у него отключены.', code_exists: 'Такой промокод уже есть.', bad_participants: 'Выберите активного врача и активного пациента.', role_not_found: 'Роль не найдена.', not_found: 'Не найдено или уже изменено.',
};
const $app = document.getElementById('app');
const state = { me: null, page: 'home', sub: null };

// ---- Помощники ----
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'value') el.value = v; else if (k === 'style') el.style.cssText = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
const LOC = window.HK_PANEL_LOC || 'ru-RU'; // язык панели (i18n-panel.js): формат дат и чисел
const fmt = (d) => (d ? new Date(d).toLocaleString(LOC, { dateStyle: 'short', timeStyle: 'short' }) : '');
function toast(msg) { const t = h('div', { class: 'toast' }, msg); document.body.append(t); setTimeout(() => t.remove(), 3500); }
const b64 = {
  dec: (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4)); return Uint8Array.from(bin, (c) => c.charCodeAt(0)).buffer; },
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
};

// Сеанс закончился: загруженное прошлым человеком остаётся в памяти страницы, поэтому начинаем с новой.
function endSession() {
  state.me = null; sessionStorage.clear(); $app.replaceChildren(); document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  location.reload();
}
window.addEventListener('pageshow', (e) => { if (e.persisted) { $app.replaceChildren(); location.reload(); } });
async function api(method, path, body, { retry = true } = {}) {
  // content-type только вместе с телом: пустой запрос с пометкой JSON сервер отклоняет (FST_ERR_CTP_EMPTY_JSON_BODY).
  const res = await fetch(API + path, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = fixU(await res.json().catch(() => ({})));
  if (res.ok) return data;
  if (data.error === 'stepup_required' && retry) { await stepUp(); return api(method, path, body, { retry: false }); }
  if (res.status === 401 && state.me) endSession();
  const e = new Error(ERR[data.error] || (data.error === 'bad_request' ? 'Проверьте введённые данные.' : data.error === 'maintenance' ? 'Режим обслуживания.' : 'Ошибка: ' + (data.error || res.status)));
  e.code = data.error; e.data = data; throw e;
}
// Тактильный отклик (haptics.js): Taptic Engine на iPhone, вибрация на Android.
const hap = (k) => { try { window.hkHaptic?.(k); } catch {} };
const act = async (fn, ok) => { try { const r = await fn(); if (ok) { hap('success'); toast(ok); } return r; } catch (e) { if (e.message !== 'Отменено') hap('error'); toast(e.message); return null; } };

// ---- WebAuthn ----
function creationOpts(o) {
  return { ...o, challenge: b64.dec(o.challenge), user: { ...o.user, id: b64.dec(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: b64.dec(c.id) })) };
}
// Запрос службы консоли начинается с этой метки. В обычном входе и подтверждении такой запрос не подписываем:
// иначе взломанный сервер мог бы под видом входа получить от владельца подпись, открывающую root-консоль.
const CONSOLE_MARK = 'hk-console-v1|';
function requestOpts(o, forConsole = false) {
  const head = String.fromCharCode(...new Uint8Array(b64.dec(o.challenge)).subarray(0, CONSOLE_MARK.length));
  if ((head === CONSOLE_MARK) !== forConsole) throw new Error('Проверка личности не пройдена.');
  return { ...o, challenge: b64.dec(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: b64.dec(c.id) })) };
}
const toJSON = (cred, extra) => ({ id: cred.id, rawId: b64.enc(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(), response: Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v instanceof ArrayBuffer ? b64.enc(v) : v])) });

async function passkeyLogin() {
  const o = await api('POST', '/auth/login/options', {});
  const cred = await navigator.credentials.get({ publicKey: requestOpts(o.options) });
  const r = cred.response;
  return api('POST', '/auth/login/verify', { challengeId: o.challengeId, response: toJSON(cred, { clientDataJSON: r.clientDataJSON, authenticatorData: r.authenticatorData, signature: r.signature, userHandle: r.userHandle }) });
}
async function stepUp() {
  await confirmModal('Подтвердите личность', 'Для этого действия нужна повторная проверка ключом доступа (Face ID).', 'Подтвердить');
  const o = await api('POST', '/auth/stepup/options', {});
  const cred = await navigator.credentials.get({ publicKey: requestOpts(o.options) });
  const r = cred.response;
  await api('POST', '/auth/stepup/verify', { challengeId: o.challengeId, response: toJSON(cred, { clientDataJSON: r.clientDataJSON, authenticatorData: r.authenticatorData, signature: r.signature, userHandle: r.userHandle }) });
}
// Подпись для службы консоли: её запрос, её проверка (API только передаёт).
async function consoleKey() {
  await confirmModal('Подтвердите личность', 'Для этого действия нужна повторная проверка ключом доступа (Face ID).', 'Подтвердить');
  const o = await api('POST', '/console/challenge', {});
  const cred = await navigator.credentials.get({ publicKey: requestOpts(o.options, true) });
  const r = cred.response;
  return toJSON(cred, { clientDataJSON: r.clientDataJSON, authenticatorData: r.authenticatorData, signature: r.signature });
}
async function enrollKey(token, label) {
  const o = await api('POST', '/enroll/options', { token });
  const cred = await navigator.credentials.create({ publicKey: creationOpts(o.options) });
  const r = cred.response;
  return api('POST', '/enroll/verify', { token, challengeId: o.challengeId, label, response: toJSON(cred, { clientDataJSON: r.clientDataJSON, attestationObject: r.attestationObject, transports: r.getTransports ? r.getTransports() : [] }) });
}

// ---- Модальные окна ----
// Окно закрывается и жестом, как шторки приложения: потянуть за шапку вниз.
function dragClose(m, head, close) {
  let y0 = null, dy = 0;
  const box = () => m.lastElementChild;
  head.addEventListener('touchstart', (e) => { y0 = e.touches.length === 1 && window.innerWidth < 860 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  head.addEventListener('touchmove', (e) => {
    if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0);
    if (dy > 4) { const b = box(); b.style.animation = 'none'; b.style.transition = 'none'; b.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  const end = () => {
    if (y0 == null || dy <= 4) { y0 = null; return; } y0 = null; const b = box();
    b.style.transition = 'transform .26s cubic-bezier(.4,0,.6,1)';
    if (dy > 90) { b.style.transform = 'translateY(100%)'; close(null); } else b.style.transform = 'none';
  };
  head.addEventListener('touchend', end); head.addEventListener('touchcancel', end);
}
function modal(build) {
  return new Promise((resolve) => {
    // закрытие плавное: окно уезжает вниз и гаснет, ответ приходит сразу
    const close = (v) => { if (m.classList.contains('closing')) return; m.classList.add('closing'); setTimeout(() => m.remove(), 280); resolve(v); };
    // Как шторки приложения: содержимое листается, а ряд кнопок внизу (Далее / Отмена и т. п.) стоит отдельно, вне прокрутки, всегда виден.
    const scroll = h('div', { class: 'm-scroll' }, build(close)), foot = h('div', { class: 'm-foot' });
    // Шапка у всех окон одна (docs/BUTTONS.md): ручка, круглый ✕ слева, заголовок по центру, действие справа. Кнопка «Закрыть» внизу не нужна.
    const first = scroll.firstElementChild, doc = first?.matches('.doc-head');
    let head = null;
    if (!doc) {
      const title = first?.matches('h2') ? first : first?.matches('.modal-head') ? first.querySelector('h2') : null;
      const side = first?.matches('.modal-head') ? [...first.children].filter((x) => x !== title) : [];
      if (title) first.remove();
      head = h('div', { class: 'm-head' }, h('i', { class: 'm-grip' }), h('button', { class: 'top-btn m-x', type: 'button', 'aria-label': 'Закрыть', onclick: () => close(null) }, icon('x', 18)), title || h('span'), h('span', { class: 'm-side' }, side));
      scroll.querySelectorAll('button.btn:not(.danger)').forEach((b) => { if (b.textContent.trim() === 'Закрыть') { const p = b.parentElement; b.remove(); if (p !== scroll && !p.children.length) p.remove(); } });
    }
    const last = scroll.lastElementChild;
    if (last && last.matches('.row, .acts') && last.querySelector('button')) foot.append(last);
    const m = h('div', { class: 'modal', onclick: (e) => { if (e.target === m) close(null); } }, h('div', {}, head, scroll, foot.children.length ? foot : null));
    if (head) dragClose(m, head, close);
    m.__close = close; document.body.append(m);
    requestAnimationFrame(() => fitRowText(m));
  });
}
// Клавиатура телефона закрывает низ экрана: окно с полем ввода встаёт над ней вместе с кнопками (отступы --kb-top и --kb-bot в panel.css).
if (window.visualViewport) {
  const vv = window.visualViewport, root = document.documentElement;
  const fit = () => {
    const f = document.activeElement, kb = window.innerHeight - vv.height, on = kb > 100 && vv.scale < 1.05 && !!f && /^(INPUT|TEXTAREA)$/.test(f.tagName) && !!f.closest('.modal');
    root.classList.toggle('kb', on);
    if (!on) return;
    root.style.setProperty('--kb-top', Math.max(0, vv.offsetTop) + 'px'); root.style.setProperty('--kb-bot', Math.max(0, kb - vv.offsetTop) + 'px'); root.style.setProperty('--kb-h', vv.height + 'px');
  };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); document.addEventListener('focusin', fit);
}
const confirmModal = (title, text, okLabel = 'Да', danger = false) => (danger && hap('warning'), modal((close) => [h('h2', {}, title), h('p', {}, text), h('div', { class: 'row' }, h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => close(true) }, okLabel), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]).then((v) => { if (!v) throw new Error('Отменено'); return v; }));
const askReason = (title, text, { danger = false, okLabel = 'Подтвердить', needConfirm = false } = {}) => (danger && hap('warning'), modal((close) => {
  const reason = h('textarea', { rows: 3, placeholder: 'Причина' });
  return [h('h2', {}, title), h('p', { class: 'muted' }, text), h('label', {}, 'Причина (попадёт в журнал)'), reason,
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => (reason.value.trim().length >= 3 ? close(reason.value.trim()) : toast('Укажите причину')) }, okLabel), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))];
}));

// ---- Шапка владельца: мониторинг и консоль сервера ----
// Точка на кнопке мониторинга: зелёная — всё в порядке, жёлтая — есть замечания, красная — нужно внимание. Проверка не чаще раза в минуту.
var monState = { at: 0, status: null };
function topActions() {
  const dot = h('span', { class: 'top-dot ' + (monState.status || '') });
  if (Date.now() - monState.at > 60000) {
    monState.at = Date.now();
    api('GET', '/monitor').then((m) => { monState.status = m.status; document.querySelectorAll('.top-dot').forEach((d) => { d.className = 'top-dot ' + m.status; }); }).catch(() => {});
  }
  return h('div', { class: 'top-acts' }, bellBtn(),
    h('button', { class: 'top-btn' + (['notes', 'note'].includes(state.page) ? ' on' : ''), title: 'Заметки', 'aria-label': 'Заметки', onclick: () => go('notes') }, icon('note', 22)),
    h('button', { class: 'top-btn' + (groupOf(state.page)?.id === 'hk' ? ' on' : ''), title: 'HealKap: сообщения, push, лента, страница', 'aria-label': 'HealKap', onclick: () => go('hkmsg') }, icon('feed', 22)),
    h('button', { class: 'top-btn' + (state.page === 'monitor' ? ' on' : ''), title: 'Мониторинг', 'aria-label': 'Мониторинг', onclick: () => go('monitor') }, icon('pulse', 22), dot),
    h('button', { class: 'top-btn', title: 'Консоль сервера', 'aria-label': 'Консоль сервера', onclick: () => openConsole() }, icon('term', 22)));
}

// Колокольчик: всё, что ждёт решения по правам этого админа (владелец видит всё). Число — сколько всего ждёт.
var inboxState = { at: 0, total: 0, items: [], ids: [], hidden: 0 };
function bellBtn() {
  const badge = h('span', { class: 'top-badge' + (inboxState.total ? '' : ' off') }, inboxState.total > 99 ? '99+' : String(inboxState.total || ''));
  if (Date.now() - inboxState.at > 30000) { inboxState.at = Date.now(); inboxLoad().catch(() => {}); }
  return h('button', { class: 'top-btn', title: 'Уведомления', 'aria-label': 'Уведомления', onclick: openInbox }, icon('bell', 22), badge);
}
function inboxLoad() { return api('GET', '/inbox').then((r) => { inboxState = { at: Date.now(), total: r.total, items: r.items, ids: r.ids || [], hidden: r.hidden || 0 }; document.querySelectorAll('.top-badge').forEach((b) => { b.textContent = inboxState.total > 99 ? '99+' : String(inboxState.total || ''); b.classList.toggle('off', !inboxState.total); }); return r; }); }
async function openInbox() {
    let r = inboxState; try { r = await inboxLoad(); } catch (_) {}
    const none = (hidden) => h('p', { class: 'muted' }, hidden ? 'Новых уведомлений нет. Заявки остались в своих разделах.' : 'Всё проверено: сейчас ничего не ждёт вашего решения.');
    // «Очистить» есть только у владельца: убирает строки из колокольчика, сами заявки остаются в своих разделах.
    const clear = own(state.me) && h('button', { class: 'btn inbox-clear', type: 'button', disabled: !r.items.length, onclick: async () => {
      clear.disabled = true;
      try { await api('POST', '/inbox/clear', { ids: r.ids }); } catch (e) { clear.disabled = false; return toast(e.message || 'Не удалось'); }
      hap('success'); document.querySelector('.modal .inbox')?.replaceWith(none(true));
      inboxLoad().catch(() => {});
      navigator.serviceWorker?.getRegistration().then((s) => s?.getNotifications()).then((l) => l?.forEach((n) => n.close())).catch(() => {});   // и пришедшие push на этом телефоне
    } }, 'Очистить');
    modal((close) => [h('div', { class: 'modal-head' }, h('h2', {}, 'Уведомления'), clear || null,
        h('button', { class: 'top-btn ps-gear', title: 'Настройки уведомлений', 'aria-label': 'Настройки уведомлений', onclick: () => { close(null); pushSettings(); } }, icon('gearApp', 24))),
      r.items.length
        ? h('div', { class: 'inbox' }, r.items.map((it) => h('button', { class: 'inbox-row', onclick: () => { close(null); go(it.page, it.sub); } },
            h('b', { class: 'inbox-n' }, it.n > 99 ? '99+' : String(it.n)), h('span', {}, it.title), icon('chev', 18))))
        : none(r.hidden),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Закрыть'))]);
}

// Те же кнопки шапки — пунктами бокового меню (иконка и подпись), когда меню сбоку: телефон набок, планшет, компьютер.
// Шапка в этом положении их не показывает (panel.css), на телефоне вертикально — наоборот.
function sideActions(many) {
  const badge = h('span', { class: 'top-badge' + (inboxState.total ? '' : ' off') }, inboxState.total > 99 ? '99+' : String(inboxState.total || ''));
  const item = (label, ic, on, onclick, extra) => h('button', { class: on ? 'on' : '', 'aria-label': label, title: label, onclick }, icon(ic, 22), h('span', {}, label), extra || null);
  const list = [item('Уведомления', 'bell', false, openInbox, badge)];
  if (own(state.me)) list.push(
    item('Заметки', 'note', ['notes', 'note'].includes(state.page), () => go('notes')),
    item('HealKap', 'feed', groupOf(state.page)?.id === 'hk', () => go('hkmsg')),
    item('Мониторинг', 'pulse', ['monitor', 'mailsent', 'mailview'].includes(state.page), () => go('monitor'), h('span', { class: 'top-dot ' + (monState.status || '') })),
    item('Консоль сервера', 'term', false, () => openConsole()));
  return h('nav', { class: 'tabs side-acts' + (many ? ' many' : '') }, list);
}

// Терминал xterm.js (admin/vendor). Политика безопасности панели запрещает встроенные <style>, а xterm создаёт их сам:
// такие стили перекладываются в «сконструированные» таблицы стилей (CSSStyleSheet), которые политика не блокирует.
var xtermReady = null;
function loadXterm() {
  if (xtermReady) return xtermReady;
  const orig = Document.prototype.createElement;
  Document.prototype.createElement = function (tag, o) {
    if (String(tag).toLowerCase() !== 'style' || !('adoptedStyleSheets' in document)) return orig.call(this, tag, o);
    const el = orig.call(this, 'template', o);   // пустой <style> в документе тоже считается нарушением политики
    const sheet = new CSSStyleSheet(); let text = '';
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const set = (v) => { text = String(v ?? ''); try { sheet.replaceSync(text); } catch {} };
    Object.defineProperty(el, 'textContent', { get: () => text, set, configurable: true });
    Object.defineProperty(el, 'innerText', { get: () => text, set, configurable: true });
    Object.defineProperty(el, 'sheet', { get: () => sheet, configurable: true });
    const rm = el.remove.bind(el);
    el.remove = () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet); rm(); };
    return el;
  };
  const js = (src) => new Promise((res, rej) => { const t = document.createElement('script'); t.src = src; t.onload = res; t.onerror = () => rej(new Error('Не удалось загрузить терминал.')); document.head.append(t); });
  document.head.append(h('link', { rel: 'stylesheet', href: 'vendor/xterm.css' }));
  xtermReady = js('vendor/xterm.js').then(() => js('vendor/addon-fit.js')).catch((e) => { xtermReady = null; throw e; });
  return xtermReady;
}

// ---- Файлы сервера (кнопка-папка в окне консоли): папки, просмотр, правка, переименование, скачивание, удаление ----
function fileManager(getTok) {
  const fs = (body) => api('POST', `/console/${getTok()}/fs`, body);
  const join = (d, n) => (d === '/' ? '' : d) + '/' + n;
  const up = (d) => d.replace(/\/[^/]+\/?$/, '') || '/';
  const size = (n) => (n < 1024 ? n + ' Б' : n < 1048576 ? (n / 1024).toFixed(1) + ' КБ' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' МБ' : (n / 1073741824).toFixed(2) + ' ГБ');
  const when = (s) => new Date(s * 1000).toLocaleString(LOC, { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  let cwd = sessionStorage.getItem('hk_fm_path') || '/opt/healkap';
  const crumbs = h('div', { class: 'fm-crumbs' }), list = h('div', { class: 'fm-list' });
  const tool = (ic, label, fn) => h('button', { class: 'fm-tool', type: 'button', title: label, 'aria-label': label, onclick: fn }, icon(ic, 20));
  const browse = h('div', { class: 'fm-browse' },
    h('div', { class: 'fm-bar' }, tool('up', 'Наверх', () => open(up(cwd))), crumbs,
      tool('folderPlus', 'Новая папка', () => create('mkdir')), tool('filePlus', 'Новый файл', () => create('newfile')), tool('refresh', 'Обновить', () => open(cwd))),
    list);
  const editor = h('div', { class: 'fm-edit', hidden: true });
  const el = h('div', { class: 'fm', hidden: true }, browse, editor);

  const askName = (title, value = '', okLabel = 'Готово') => modal((close) => {
    const inp = h('input', { type: 'text', value, autocapitalize: 'off', autocorrect: 'off', spellcheck: false });
    setTimeout(() => { inp.focus(); const dot = value.lastIndexOf('.'); inp.setSelectionRange(0, dot > 0 ? dot : value.length); }, 60);
    const ok = () => { const v = inp.value.trim(); if (!v || v.includes('/') || v === '.' || v === '..') return toast('Недопустимое имя.'); close(v); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    return [h('h2', {}, title), inp, h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onclick: ok }, okLabel), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))];
  });
  const sure = (title, text, okLabel) => modal((close) => [h('h2', {}, title), h('p', { class: 'muted' }, text),
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn danger', onclick: () => close(true) }, okLabel), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]);

  async function open(dir) {
    list.replaceChildren(h('p', { class: 'muted fm-empty' }, 'Загрузка…'));
    let r;
    try { r = await fs({ op: 'list', path: dir }); } catch (e) {
      if (dir !== '/' && (e.code === 'fs_not_found' || e.code === 'fs_not_dir')) return open('/');
      list.replaceChildren(h('p', { class: 'muted fm-empty' }, e.message)); return;
    }
    cwd = r.path; sessionStorage.setItem('hk_fm_path', cwd);
    const parts = cwd.split('/').filter(Boolean);
    crumbs.replaceChildren(h('button', { type: 'button', onclick: () => open('/') }, '/'),
      ...parts.map((p, i) => h('button', { type: 'button', class: i === parts.length - 1 ? 'on' : '', onclick: () => open('/' + parts.slice(0, i + 1).join('/')) }, p)));
    requestAnimationFrame(() => { crumbs.scrollLeft = crumbs.scrollWidth; });
    list.replaceChildren(...(r.items.length ? r.items.map(row) : [h('p', { class: 'muted fm-empty' }, 'Папка пуста')]));
    list.scrollTop = 0;
  }
  const row = (it) => {
    const p = join(cwd, it.name), dir = it.type === 'dir';
    const meta = dir ? `папка · ${when(it.mtime)}` : `${size(it.size)} · ${when(it.mtime)}`;
    return h('div', { class: 'fm-row' + (it.name.startsWith('.') ? ' hid' : '') },
      h('button', { class: 'fm-main', type: 'button', onclick: () => (dir ? open(p) : edit(p, it)) },
        h('span', { class: 'fm-ico ' + (dir ? 'dir' : 'file') }, icon(dir ? 'folder' : 'file', 20)),
        h('span', { class: 'fm-text' }, h('b', {}, it.name, it.link ? ' →' : ''), h('small', {}, meta, ' · ', it.mode, ' · ', it.owner))),
      h('button', { class: 'fm-more', type: 'button', 'aria-label': 'Действия', onclick: () => actions(p, it) }, icon('more', 20)));
  };
  async function actions(p, it) {
    const dir = it.type === 'dir';
    const pick = await modal((close) => {
      const b = (ic, label, v, cls = '') => h('button', { class: 'fm-act ' + cls, type: 'button', onclick: () => close(v) }, icon(ic, 20), h('span', {}, label));
      return [h('h2', { class: 'fm-act-title' }, it.name), h('p', { class: 'muted', style: 'margin:-6px 0 12px;word-break:break-all' }, p),
        h('div', { class: 'fm-acts' }, b(dir ? 'folder' : 'edit', dir ? 'Открыть' : 'Открыть и править', 'open'), b('rename', 'Переименовать', 'rename'),
          dir ? null : b('download', 'Скачать', 'download'), b('trash', 'Удалить', 'delete', 'red')),
        h('button', { class: 'btn', style: 'width:100%;margin-top:12px', onclick: () => close(null) }, 'Отмена')];
    });
    if (pick === 'open') return dir ? open(p) : edit(p, it);
    if (pick === 'rename') {
      const name = await askName('Переименовать', it.name, 'Переименовать'); if (!name || name === it.name) return;
      if (await act(() => fs({ op: 'rename', path: p, name }), 'Переименовано')) open(cwd);
    }
    if (pick === 'download') act(() => download(`/console/${getTok()}/download?path=${encodeURIComponent(p)}`, it.name), 'Файл скачан');
    if (pick === 'delete') {
      if (!(await sure(dir ? 'Удалить папку?' : 'Удалить файл?', dir ? `«${it.name}» и всё, что внутри, будет удалено с сервера без возможности восстановления.` : `«${it.name}» будет удалён с сервера без возможности восстановления.`, 'Удалить'))) return;
      if (await act(() => fs({ op: 'delete', path: p }), 'Удалено')) open(cwd);
    }
  }
  async function create(op) {
    const name = await askName(op === 'mkdir' ? 'Новая папка' : 'Новый файл', '', 'Создать'); if (!name) return;
    const r = await act(() => fs({ op, path: cwd, name }), op === 'mkdir' ? 'Папка создана' : 'Файл создан'); if (!r) return;
    if (op === 'newfile') edit(r.path, { name, size: 0 }); else open(cwd);
  }
  async function edit(p, it) {
    const r = await act(() => fs({ op: 'read', path: p })); if (!r) return;
    if (r.binary || r.tooBig) {
      const go = await modal((close) => [h('h2', {}, it.name), h('p', { class: 'muted' }, r.binary ? 'Это не текстовый файл, его нельзя открыть в редакторе.' : `Файл слишком большой для редактора (${size(r.size)}).`),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onclick: () => close(true) }, 'Скачать'), h('button', { class: 'btn', onclick: () => close(null) }, 'Закрыть'))]);
      if (go) act(() => download(`/console/${getTok()}/download?path=${encodeURIComponent(p)}`, it.name), 'Файл скачан');
      return;
    }
    let mtime = r.mtime, saved = r.text;
    const ta = h('textarea', { class: 'fm-ta', spellcheck: false, autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', wrap: 'off' });
    ta.value = r.text;
    const save = h('button', { class: 'btn primary fm-save', type: 'button', disabled: true, onclick: async () => {
      save.disabled = true;
      const w = await act(() => fs({ op: 'write', path: p, text: ta.value, mtime }), 'Сохранено');
      if (w) { mtime = w.mtime; saved = ta.value; } else save.disabled = false;
    } }, icon('save', 18), 'Сохранить');
    ta.addEventListener('input', () => { save.disabled = ta.value === saved; });
    ta.addEventListener('keydown', (e) => {   // Tab вставляет отступ, а не уводит фокус
      if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (!save.disabled) save.click(); }
    });
    const back = async () => {
      if (ta.value !== saved && !(await sure('Выйти без сохранения?', 'Изменения в файле будут потеряны.', 'Выйти'))) return;
      editor.hidden = true; browse.hidden = false; editor.replaceChildren(); open(cwd);
    };
    editor.replaceChildren(h('div', { class: 'fm-bar' }, tool('left', 'Назад', back), h('div', { class: 'fm-file' }, h('b', {}, it.name), h('small', {}, p)), save), ta);
    browse.hidden = true; editor.hidden = false;
  }
  return { el, show: () => { el.hidden = false; if (!editor.hidden) return; open(cwd); }, hide: () => { el.hidden = true; } };
}

async function openConsole() {
  if (document.querySelector('.term')) return;
  const st = await act(() => api('GET', '/console/status')); if (!st) return;
  if (!st.enabled) return toast('Консоль выключена на сервере.');
  try { await loadXterm(); } catch (e) { return toast(e.message); }

  const screen = h('div', { class: 'term-screen' });
  const statusTxt = h('span', {}, 'подключение…'), statusDot = h('i', {});
  let tok = sessionStorage.getItem('hk_console') || null, offset = 0, alive = true, ctrl = false, alt = false;
  const term = new window.Terminal({ fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', fontSize: 13, lineHeight: 1.15, cursorBlink: true, scrollback: 5000,
    theme: { background: '#000000', foreground: '#d7dde5', cursor: '#d7dde5', selectionBackground: 'rgba(13,138,247,.45)' } });
  const fit = new window.FitAddon.FitAddon(); term.loadAddon(fit);
  const setStatus = (t, cls) => { statusTxt.textContent = t; statusDot.className = cls || ''; };

  // Ввод уходит по порядку; пока один запрос в пути, следующие нажатия копятся и уходят одним пакетом.
  let queue = '', sending = false;
  const flush = async () => {
    if (sending || !queue || !tok) return;
    sending = true; const data = queue; queue = '';
    try { await api('POST', `/console/${tok}/input`, { data }); } catch (e) { if (e.code === 'console_off') setStatus('консоль выключена', 'off'); }
    sending = false; flush();
  };
  const send = (d) => { queue += d; flush(); };
  const keyBtns = {};
  const setMod = (k, v) => { if (k === 'ctrl') ctrl = v; else alt = v; keyBtns[k]?.classList.toggle('on', v); };
  term.onData((d) => {
    if ((ctrl || alt) && d.length === 1) {
      let out = d;
      if (ctrl) { const c = d.toUpperCase().charCodeAt(0); if (c >= 64 && c <= 95) out = String.fromCharCode(c - 64); else if (d === ' ') out = '\x00'; }
      if (alt) out = '\x1b' + out;
      setMod('ctrl', false); setMod('alt', false); return send(out);
    }
    send(d);
  });
  let rsT = 0;
  term.onResize(({ cols, rows }) => { clearTimeout(rsT); rsT = setTimeout(() => tok && api('POST', `/console/${tok}/resize`, { cols, rows }).catch(() => {}), 250); });

  const arrow = (c) => (term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + c;
  const pasteText = async () => {
    let text = null;
    try { text = await navigator.clipboard.readText(); } catch {}
    if (text == null || text === '') {
      text = await modal((close) => { const ta = h('textarea', { rows: 8, placeholder: 'Вставьте сюда текст или команды' }); setTimeout(() => ta.focus(), 50);
        return [h('h2', {}, 'Вставить в консоль'), ta, h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onclick: () => close(ta.value) }, 'Вставить'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]; });
    }
    if (text) term.paste(text);
    term.focus();
  };
  const K = (label, ic, fn, cls = '') => {
    const b = h('button', { class: 'key ' + cls, type: 'button', onpointerdown: (e) => e.preventDefault(), onclick: () => { fn(); if (!cls.includes('mod')) term.focus(); } }, ic ? icon(ic, 18) : null, label ? h('span', {}, label) : null);
    if (!label && ic) b.setAttribute('aria-label', ic);
    return b;
  };
  const keys = h('div', { class: 'keys' },
    K('Esc', null, () => send('\x1b')), K('Tab', 'tab', () => send('\t')),
    keyBtns.ctrl = K('Ctrl', null, () => setMod('ctrl', !ctrl), 'mod'), keyBtns.alt = K('Alt', null, () => setMod('alt', !alt), 'mod'),
    K(null, 'up', () => send(arrow('A'))), K('|', null, () => send('|')),
    K('~', null, () => send('~')), K('/', null, () => send('/')), K('-', null, () => send('-')),
    K(null, 'left', () => send(arrow('D'))), K(null, 'down', () => send(arrow('B'))), K(null, 'right', () => send(arrow('C'))),
    K('Ctrl+C', null, () => send('\x03'), 'red'), K('Ctrl+D', null, () => send('\x04')), K('Ctrl+Z', null, () => send('\x1a')),
    K('Ctrl+L', null, () => send('\x0c')), K('Ctrl+R', null, () => send('\x12')), K(null, 'hist', () => send('history | tail -n 30\r')),
    K('Вставить', 'paste', pasteText, 'wide'), K('Очистить', 'trash', () => term.clear(), 'wide'), K('Enter', 'enter', () => send('\r'), 'enter'));

  const finish = async (ask) => {
    if (ask && tok && !(await modal((close) => [h('h2', {}, 'Закрыть консоль?'), h('p', { class: 'muted' }, 'Команды, которые ещё выполняются, будут остановлены.'),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn danger', onclick: () => close(true) }, 'Закрыть'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]))) return;
    alive = false;
    if (tok) { api('POST', `/console/${tok}/close`, {}).catch(() => {}); sessionStorage.removeItem('hk_console'); }
    window.visualViewport?.removeEventListener('resize', vv); window.visualViewport?.removeEventListener('scroll', vv);
    ro.disconnect(); term.dispose(); wrap.remove(); document.documentElement.classList.remove('term-open');
  };
  // Кнопка-папка: переключает окно между терминалом и файлами сервера (и обратно).
  const fm = fileManager(() => tok);
  const titleB = h('b', {}, 'Консоль сервера'), headIco = h('span', { class: 'ti' }, icon('term', 20));
  const modeBtn = h('button', { class: 'term-close term-mode', 'aria-label': 'Файлы', title: 'Файлы', onclick: () => setMode(fm.el.hidden ? 'files' : 'term') }, icon('folder', 19));
  const setMode = (m) => {
    if (m === 'files' && !tok) return toast('Сеанс консоли закрыт. Нажмите Enter в терминале, чтобы открыть новый.');
    const files = m === 'files';
    screen.hidden = files; keys.hidden = files; files ? fm.show() : fm.hide();
    titleB.textContent = files ? 'Файлы сервера' : 'Консоль сервера';
    headIco.replaceChildren(icon(files ? 'folder' : 'term', 20));
    modeBtn.replaceChildren(icon(files ? 'term' : 'folder', 19)); modeBtn.title = files ? 'Терминал' : 'Файлы'; modeBtn.setAttribute('aria-label', modeBtn.title);
    modeBtn.classList.toggle('on', files);
    if (files) term.blur(); else { try { fit.fit(); } catch {} term.focus(); }
  };
  const sheet = h('div', { class: 'term-sheet' },
    h('div', { class: 'term-head' }, headIco, h('div', { class: 'term-title' }, titleB, h('small', {}, statusDot, statusTxt)),
      modeBtn, h('button', { class: 'term-close', 'aria-label': 'Закрыть', onclick: () => finish(true) }, icon('x', 18))),
    screen, keys, fm.el);
  const wrap = h('div', { class: 'term' }, sheet);
  document.body.append(wrap); document.documentElement.classList.add('term-open');
  // Клавиатура телефона не закрывает клавиши: окно занимает только видимую часть экрана.
  const vv = () => { const v = window.visualViewport; if (!v) return; wrap.style.height = v.height + 'px'; wrap.style.top = v.offsetTop + 'px'; };
  window.visualViewport?.addEventListener('resize', vv); window.visualViewport?.addEventListener('scroll', vv); vv();
  term.open(screen); fit.fit(); term.focus();
  const ro = new ResizeObserver(() => { try { fit.fit(); } catch {} }); ro.observe(screen);

  const newSession = async () => {
    const response = await consoleKey();
    const r = await api('POST', '/console/open', { cols: term.cols, rows: term.rows, response });
    tok = r.token; offset = 0; sessionStorage.setItem('hk_console', tok);
  };
  // Поток вывода. При обрыве (перезапуск сервера, смена сети) переподключается и дочитывает с того же места.
  const stream = async () => {
    let fails = 0;
    while (alive) {
      try {
        const res = await fetch(`${API}/console/${tok}/stream?offset=${offset}`, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
        if (!res.ok) throw Object.assign(new Error(), { status: res.status });
        setStatus('подключено · root@сервер', 'ok'); fails = 0;
        const rd = res.body.getReader(), dec = new TextDecoder(); let rest = '';
        for (;;) {
          const { value, done } = await rd.read(); if (done || !alive) break;
          rest += dec.decode(value, { stream: true });
          const lines = rest.split('\n'); rest = lines.pop();
          for (const l of lines) {
            if (!l) continue;
            const m = JSON.parse(l);
            if (m.x) {
              if (m.x.error === 'gone' && offset === 0 && !m.x.code) { sessionStorage.removeItem('hk_console'); tok = null; await newSession(); break; }
              sessionStorage.removeItem('hk_console'); tok = null;
              term.write(`\r\n\x1b[90mСеанс завершён${m.x.code != null ? ` (код ${m.x.code})` : ''}. Нажмите Enter, чтобы открыть новый\x1b[0m\r\n`);
              setStatus('сеанс завершён', 'off');
              const dis = term.onData((d) => { if (d === '\r') { dis.dispose(); term.reset(); newSession().then(stream).catch((e) => toast(e.message)); } });
              return;
            }
            const bytes = Uint8Array.from(atob(m.d), (c) => c.charCodeAt(0));
            if (m.o + bytes.length > offset) { term.write(m.o < offset ? bytes.subarray(offset - m.o) : bytes); offset = m.o + bytes.length; }
          }
          if (!tok) break;
        }
      } catch (e) {
        if (e.status === 401 || e.status === 403) { setStatus('нет доступа', 'off'); return; }
      }
      if (!alive) return;
      setStatus('переподключение…', 'warn');
      await new Promise((r) => setTimeout(r, Math.min(5000, 500 * ++fails)));
    }
  };
  try { if (!tok) await newSession(); } catch (e) { toast(e.message); return finish(false); }
  stream();
}

// Логотип: надпись HealKap, та же картинка, что в приложении (assets/icons/logo.svg, копирует build.py).
const logo = (cls = '') => h('img', { class: ('logo ' + cls).trim(), src: 'assets/logo.svg', alt: 'HealKap' });

// ---- Вход и настройка ----
function renderLogin(msg) {
  $app.replaceChildren(h('div', { class: 'center' }, h('h1', {}, logo('big')), h('p', { class: 'muted' }, 'Панель управления платформой. Вход только по ключу доступа.'),
    msg ? h('p', { class: 'banner red' }, msg) : null,
    h('button', { class: 'btn primary', style: 'width:100%', onclick: async (e) => { e.target.disabled = true; try { await passkeyLogin(); await boot(); } catch (er) { renderLogin(er.name === 'NotAllowedError' ? 'Вход отменён.' : er.message); } } }, 'Войти с Face ID / ключом')));
}
function renderEnroll(token) {
  const box = h('div', { class: 'center' });
  const draw = (info, codes) => {
    box.replaceChildren(h('h1', {}, 'Добавление ключа доступа'));
    if (codes) {
      box.append(h('p', { class: 'banner' }, 'Сохраните коды восстановления. Они показаны один раз. Храните распечатку отдельно от телефона.'), h('pre', { class: 'card' }, codes.join('\n')), h('button', { class: 'btn primary', onclick: () => { location.hash = ''; location.reload(); } }, 'Я сохранил(а) коды'));
      return;
    }
    box.append(h('p', { class: 'muted' }, info ? `Добавлено ключей: ${info.have} из ${info.need}.` : 'Нужен ключ доступа этого устройства.'));
    if (info && info.have === 1 && info.need === 2) box.append(h('p', { class: 'banner' }, 'Теперь добавьте резервный ключ: другое устройство или аппаратный ключ.'));
    box.append(h('button', { class: 'btn primary', style: 'width:100%', onclick: async () => {
      try { const r = await enrollKey(token, info && info.have ? 'Резервный ключ' : 'Основной ключ'); r.done ? (r.recoveryCodes ? draw(r, r.recoveryCodes) : (toast('Готово'), location.hash = '', setTimeout(() => location.reload(), 800))) : draw(r); } catch (e) { toast(e.name === 'NotAllowedError' ? 'Отменено' : e.message); }
    } }, info && info.have ? 'Добавить резервный ключ' : 'Добавить ключ'));
  };
  draw(null); $app.replaceChildren(box);
}

// ---- Иконки (статичные контуры, без внешних файлов) ----
const ICONS = {
  copy: 'M9 9h10v11H9zM5 15V4h10', mobile: 'M8 2.5h8a1.5 1.5 0 011.5 1.5v16a1.5 1.5 0 01-1.5 1.5H8A1.5 1.5 0 016.5 20V4A1.5 1.5 0 018 2.5zM11 18h2', desktop: 'M3 4.5h18v12H3zM8.5 20.5h7M12 16.5v4',
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10', users: 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.2a3 3 0 010 5.6M18 14.3c1.8.8 3 2.8 3 5.7',
  shield: 'M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z', check: 'M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6',
  finance: 'M3 17l6-6 4 4 8-8M15 7h6v6', gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', tag: 'M3 12V4h8l10 10-8 8L3 12zM8 8h.01', bars: 'M5 20V12M12 20V4M19 20v-6', doc: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3',
  alert: 'M12 3l10 18H2L12 3zM12 10v5M12 18h.01', list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3z',
  cog: 'M12 15a3 3 0 100-6 3 3 0 000 6zM10.3 3h3.4l.5 2.4 1.6.9 2.3-.8 1.7 2.9-1.8 1.6v1.9l1.8 1.6-1.7 2.9-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8-1.7-2.9 1.8-1.6v-1.9L3.9 8.4l1.7-2.9 2.3.8 1.6-.9z',
  gearApp: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  note: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8 9h8M8 12.5h5', lock: 'M6 11h12v9H6zM8 11V8a4 4 0 118 0v3', chev: 'M9 6l6 6-6 6',
  pulse: 'M3 12h4l3-7 4 14 3-7h4', bell: 'M6 16.5V11a6 6 0 0112 0v5.5l1.5 2h-15zM10 21h4', term: 'M4 5h16v14H4zM8 10l3 2-3 2M13 15h4',
  up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', left: 'M19 12H5M11 6l-6 6 6 6', right: 'M5 12h14M13 6l6 6-6 6', tab: 'M4 12h14M13 7l5 5-5 5M20 6v12',
  folder: 'M3 7h6l2 2h10v10H3z', file: 'M6 3h8l4 4v14H6zM14 3v4h4', folderPlus: 'M3 7h6l2 2h10v10H3zM12 11.5v5M9.5 14h5', filePlus: 'M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 5v6h-6', more: 'M5 12h.01M12 12h.01M19 12h.01', save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6', download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', checks: 'M3 6.5l2 2 3.5-4M12 7h9M5.7 19.5a2.3 2.3 0 100-4.6 2.3 2.3 0 000 4.6zM12 17.2h9', back: 'M15 5l-7 7 7 7', pen: 'M12 21a9 9 0 100-18 9 9 0 000 18zM8.5 18.5l2-8L12 6l1.5 4.5 2 8M10 13h4', undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 010 11H9', clip: 'M19.5 11.5l-7.6 7.6a4.6 4.6 0 01-6.5-6.5l8-8a3.1 3.1 0 014.4 4.4l-7.9 7.9a1.5 1.5 0 01-2.2-2.2l7.2-7.2', compose: 'M12.5 5H7a2.5 2.5 0 00-2.5 2.5V17A2.5 2.5 0 007 19.5h9.5A2.5 2.5 0 0019 17v-5.5M9.5 14.5l.6-2.8 8.2-8.2 2.2 2.2-8.2 8.2z', rename: 'M4 7h9M4 12h6M4 17h9M15 20l1-4 5-5 3 3-5 5z',
  enter: 'M20 5v7H6M10 8l-4 4 4 4', paste: 'M9 4h6v3H9zM7 6H5v15h14V6h-2', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', hist: 'M12 7v5l3 2M4 12a8 8 0 108-8 8 8 0 00-7 4M4 4v4h4', x: 'M6 6l12 12M18 6L6 18',
  msg: 'M4 5h16v11H9l-5 4V5z', phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z',
  video: 'M3 7h12v10H3zM15 11l6-4v10l-6-4', feed: 'M4 4h16v8H4zM4 16h16M4 20h10', heart: 'M12 20s-8-4.9-8-10.6A4.4 4.4 0 0112 6.6a4.4 4.4 0 018 2.8C20 15.1 12 20 12 20z',
  share: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7', eye: 'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z', ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
};
function icon(name, size = 24) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('class', 'ico');
  for (const d of ICONS[name].split('M').filter(Boolean)) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', 'M' + d); s.append(p); }
  return s;
}
const money = (minor, cur = 'RUB') => new Intl.NumberFormat(LOC, { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(minor / 100);
// Под фото всегда буква: видна, пока фото грузится, и остаётся, если оно не пришло. Загруженные раньше адреса показываем сразу, без мелькания буквы.
const AV_OK = new Set();
const avatarNode = (url, name, cls = 'avatar') => {
  const ini = document.createTextNode(initial(name)), ok = url && AV_OK.has(url);
  if (!url) return h('span', { class: cls }, ini);
  const img = h('img', { loading: 'lazy', alt: '', class: 'avimg' + (ok ? '' : ' av-wait'),
    onload: () => { clearTimeout(late); AV_OK.add(url); ini.remove(); img.classList.remove('av-wait'); },
    onerror: () => { clearTimeout(late); AV_OK.delete(url); ini.remove(); img.replaceWith(ini); } });
  // срок хранения фото вышел и оно едет заново: через четверть секунды возвращается буква
  const late = ok && setTimeout(() => { img.classList.add('av-wait'); img.after(ini); }, 250);
  img.src = url;
  return h('span', { class: cls }, img, ok ? null : ini);
};
// Фото аккаунта приходит с сервера адресом внутри API панели; нет фото или права его смотреть — первая буква имени.
const accAvatar = (photo, name, cls) => avatarNode(photo ? API + photo : null, name, cls);
const initial = (n) => (String(n || '?').trim()[0] || '?').toUpperCase();

// ---- Каркас: разделы, нижнее меню из 5 пунктов ----
const own = (m) => m.role === 'superadmin';
const can = (m, p) => own(m) || m.permissions.includes(p);
// Руководство персоналом: супер админ и главный админ.
const staffOk = (m) => own(m) || !!m.head;
// Каждая функция живёт на одной странице. Страница = набор одинаковых блоков (заголовок, пояснение, содержимое, кнопки внизу).
const PAGE_DEFS = {
  demo776: { title: 'Демо аккаунты', icon: 'users', ok: own },
  accounts: { title: 'Аккаунты', icon: 'users', ok: (m) => can(m, 'accounts') },
  clinics: { title: 'Учреждения', icon: 'doc', ok: staffOk },
  records: { title: 'Записи', icon: 'calendar', ok: (m) => can(m, 'records') },
  admins: { title: 'Сотрудники', icon: 'shield', ok: staffOk },
  roles: { title: 'Роли', icon: 'shield', ok: staffOk },
  payroll: { title: 'Зарплаты', icon: 'finance', ok: staffOk },
  staffchat: { title: 'Чат команды', icon: 'list', ok: (m) => own(m) || !!m.head || m.staffChat },
  moderation: { title: 'Модерация', icon: 'check', ok: (m) => own(m) || ['moderate', 'complaints', 'verify_review'].some((p) => m.permissions.includes(p)) },
  licenses: { title: 'Лицензии', icon: 'doc', ok: (m) => can(m, 'licenses') },
  catalog: { title: 'Справочники', icon: 'list', ok: own },
  tariffs: { title: 'Тарифы и акции', icon: 'tag', ok: own },
  subs: { title: 'Подписки', icon: 'star', ok: own },
  coins: { title: 'HealKoin', icon: 'finance', ok: own },
  stats: { title: 'Статистика', icon: 'bars', ok: (m) => can(m, 'stats') },
  platform: { title: 'Платформа', icon: 'gear', ok: own },
  look: { title: 'Оформление', icon: 'gear', ok: own },
  audit: { title: 'Журнал действий', icon: 'list', ok: own },
  seclog: { title: 'Журнал безопасности', icon: 'shield', ok: own },
  emergency: { title: 'Аварийный доступ', icon: 'alert', ok: own },
  hkmsg: { title: 'Сообщение', icon: 'feed', ok: own },
  hkpush: { title: 'Push', icon: 'feed', ok: own },
  feed: { title: 'Лента', icon: 'feed', ok: own },
  hkpage: { title: 'Страница HealKap', icon: 'feed', ok: own },
  monitor: { title: 'Мониторинг', icon: 'bars', ok: own },
  notes: { title: 'Заметки', icon: 'note', ok: own },
  note: { title: 'Заметка', icon: 'note', ok: own },   // открытая заметка: своя шапка (pgNote), в меню и вкладках её нет
  mailsent: { title: 'Отправленные', icon: 'list', ok: own },   // письма из блока «Почта»: тоже со своей шапкой
  mailview: { title: 'Письмо', icon: 'list', ok: own },
  event: { title: 'Запись журнала', icon: 'list', ok: own },   // открытая запись журнала: своя шапка (pgEvent)
  profile: { title: 'Мой профиль', icon: 'lock', ok: () => true },
  mypay: { title: 'Моя зарплата', icon: 'finance', ok: (m) => !own(m) },
};
const BARE_PAGES = ['note', 'mailsent', 'mailview', 'event'];   // страницы со своей шапкой (header.nt-top)
// Старые адреса (уведомления, ссылки ?open=) ведут на новые страницы.
const PAGE_ALIAS = { settings: 'platform', security: 'profile' };
// Нижнее меню. Группы с top: true открываются кнопками в шапке и в меню не показываются.
const GROUPS = [
  { id: 'home', label: 'Главная', icon: 'home', pages: ['home'] },
  { id: 'people', label: 'Люди', icon: 'users', pages: ['accounts', 'clinics', 'records', 'demo776'] },
  { id: 'team', label: 'Команда', icon: 'shield', pages: ['admins', 'roles', 'payroll', 'staffchat'] },
  { id: 'moderation', label: 'Проверка', icon: 'check', pages: ['moderation', 'licenses', 'catalog'] },
  { id: 'finance', label: 'Финансы', icon: 'finance', pages: ['tariffs', 'subs', 'coins', 'stats'] },
  { id: 'system', label: 'Система', icon: 'gear', pages: ['platform', 'look', 'audit', 'seclog', 'emergency', 'profile', 'mypay'] },
  { id: 'hk', label: 'HealKap', icon: 'feed', pages: ['hkmsg', 'hkpush', 'feed', 'hkpage'], top: true },
  { id: 'monitor', label: 'Мониторинг', icon: 'pulse', pages: ['monitor'], top: true },
  { id: 'notes', label: 'Заметки', icon: 'note', pages: ['notes'], top: true },
];
/* Нижнее меню на другом языке: короткие подписи и уменьшение шрифта, чтобы слово влезало в свою кнопку. */
const TAB_SHORT = { hy: { 'Настройки': 'Պարամետր' } };
function fitTabs(nav) {
  const spans = [...nav.querySelectorAll('button > span')];
  let min = Infinity;
  spans.forEach((sp) => {
    sp.style.removeProperty('font-size');
    let fs = parseFloat(getComputedStyle(sp).fontSize);
    while (sp.scrollWidth > sp.clientWidth + 0.5 && fs > 7) { fs -= 0.5; sp.style.setProperty('font-size', fs + 'px', 'important'); }
    min = Math.min(min, fs);
  });
  spans.forEach((sp) => { sp.style.setProperty('font-size', min + 'px', 'important'); });   // один размер у всех подписей
}
function fitTitle() {   // длинный заголовок страницы уменьшается, а не обрезается
  const t = document.querySelector('header.top h1'); if (!t) return;
  t.style.removeProperty('font-size'); t.style.overflowWrap = ''; let fs = parseFloat(getComputedStyle(t).fontSize);
  while ((t.scrollWidth > t.clientWidth + 0.5 || t.scrollHeight > t.clientHeight + 1) && fs > 13) { fs -= 1; t.style.setProperty('font-size', fs + 'px', 'important'); }
  t.style.overflowWrap = t.scrollWidth > t.clientWidth + 0.5 ? 'anywhere' : '';   // слово длиннее строки даже мелким шрифтом (армянский)
}
const PAGES = { notes: pgNotes, note: pgNote, mailsent: pgMailSent, mailview: pgMailView, event: pgEvent, home: pgHome, demo776: pgDemo776, accounts: pgAccounts, clinics: pgClinics, records: pgRecords, admins: pgAdmins, roles: pgRoles, payroll: pgPayroll, staffchat: pgStaffChat, moderation: pgModeration, licenses: pgLicenses, catalog: pgCatalog, tariffs: pgTariffs, subs: pgSubs, coins: pgCoins, stats: pgStats, platform: pgPlatform, look: pgLook, audit: pgAudit, seclog: pgSecLog, emergency: pgEmergency, hkmsg: pgHkMsg, hkpush: pgHkPush, feed: pgFeed, hkpage: pgHkPage, monitor: pgMonitor, profile: pgProfile, mypay: pgMyPay };
const visible = (id) => id === 'home' || PAGE_DEFS[id].ok(state.me);
const groupOf = (page) => GROUPS.find((g) => g.pages.includes(page));
let depth = 0; // сколько шагов вглубь сделано внутри панели (для «назад»)
const go = (page, sub = null) => { page = PAGE_ALIAS[page] || page; if (!PAGES[page] || !visible(page)) page = 'home'; if (page !== 'event') evKeep = null; if (page !== state.page) { history.pushState({ page }, ''); depth++; } state.page = page; state.sub = sub; render(); window.scrollTo(0, 0); };
window.addEventListener('popstate', (e) => { if (!state.me) return; depth = Math.max(0, depth - 1); const pg = PAGE_ALIAS[e.state?.page] || e.state?.page; state.page = pg && PAGES[pg] && visible(pg) ? pg : 'home'; state.sub = null; render(); window.scrollTo(0, 0); });
// Свайп слева направо = «назад»: закрывает окно, а если окна нет — возвращает на прошлую страницу. Правило для всех страниц.
(() => {
  let sx = 0, sy = 0, t0 = 0, ok = false;
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY; t0 = Date.now();
    ok = e.touches.length === 1 && !e.target.closest('.tabsub, .tablewrap, input, textarea, select, pre, .term, .nt-draw');
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!ok) return; ok = false;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (dx < 70 || Math.abs(dy) > dx * 0.6 || Date.now() - t0 > 700) return;
    const m = [...document.querySelectorAll('.modal:not(.closing)')].pop();
    if (m) { m.__close?.(null); return; }
    if (depth > 0) history.back();
  }, { passive: true });
})();

// Шапка закреплена сверху и при листании не меняется (panel.css): под неё подкладывается фон страницы, обрезанный по размеру шапки.
const topUnder = () => {
  const top = document.querySelector('header.top'); if (!top) return;
  const on = window.scrollY > 0; top.classList.toggle('hk-under', on); if (!on) return;
  const r = top.getBoundingClientRect(), W = document.documentElement.clientWidth;
  for (const [k, v] of [['h', r.bottom], ['l', Math.max(0, r.left - 12)], ['r', Math.max(0, W - r.right - 12)]]) top.style.setProperty('--top-' + k, v + 'px');
};
(() => {
  let raf = 0; const go = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; topUnder(); }); };
  window.addEventListener('scroll', go, { passive: true }); window.addEventListener('resize', go);
})();

async function render() {
  noteLeave();   // ушли со страницы заметки любым способом (кнопка, свайп, меню): текст сохраняется
  const main = h('main');
  const groups = GROUPS.filter((g) => !g.top && g.pages.some(visible));
  const cur = groupOf(state.page) || { id: null, pages: [state.page] };   // HealKap и «Мониторинг» вне меню: открываются из шапки
  const tabs = h('nav', { class: 'tabs' + (groups.length > 5 ? ' many' : '') }, groups.map((g) => { const label = g.id === 'system' && !own(state.me) ? 'Профиль' : g.label; return h('button', { class: cur.id === g.id ? 'on' : '', 'aria-label': label, title: label, onclick: () => go(g.pages.find(visible)) }, icon(g.id === 'system' && !own(state.me) ? 'lock' : g.icon, 22), h('span', {}, (TAB_SHORT[window.HK_PANEL_LANG] || {})[label] || label)); }));
  requestAnimationFrame(() => { if ((window.HK_PANEL_LANG || 'ru') !== 'ru') fitTabs(tabs); fitTitle(); topUnder(); });
  const title = state.page === 'home' ? (own(state.me) ? 'Супер админ' : state.me.head ? 'Главный админ' : 'Админ') : PAGE_DEFS[state.page].title;
  const seg = cur.pages.filter(visible);
  $app.replaceChildren(h('div', { class: 'shell' }, h('aside', { class: 'side' }, h('div', { class: 'brand' }, logo()), tabs, sideActions(groups.length > 5)),
    h('div', { class: 'col' }, BARE_PAGES.includes(state.page) ? h('header', { class: 'top nt-top' }) : h('header', { class: 'top' }, state.page === 'home' ? h('div', { class: 'owner-name' }, state.me.panelTitle || logo('top-logo')) : h('h1', {}, title), own(state.me) ? topActions() : h('div', { class: 'top-acts' }, bellBtn())), main)));
  if (seg.length > 1) {
    // Вкладки раздела листаются вбок; активная всегда видна, у краёв — мягкое затухание.
    const bar = h('div', { class: 'tabsub pages' }, seg.map((p) => h('button', { class: 'chip ' + (state.page === p ? 'on' : ''), onclick: () => go(p) }, PAGE_DEFS[p].title)));
    const edges = () => { const m = bar.scrollWidth - bar.clientWidth; bar.classList.toggle('fl', bar.scrollLeft > 2); bar.classList.toggle('fr', m - bar.scrollLeft > 2); };
    bar.addEventListener('scroll', edges, { passive: true });
    main.append(bar);
    requestAnimationFrame(() => { const on = bar.querySelector('.on'); if (on) bar.scrollLeft = Math.max(0, on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2); edges(); });
  }
  if (state.me.cooldownUntil) main.append(h('div', { class: 'banner' }, `После смены ключей глобальные изменения закрыты до ${fmt(state.me.cooldownUntil)}.`));
  try { await PAGES[state.page](main); } catch (e) { main.append(h('div', { class: 'banner red' }, e.message)); }
  // Чипы внутри страницы: выбранный всегда виден, даже если он за правым краем.
  main.querySelectorAll('.tabsub:not(.pages)').forEach((b) => { const on = b.querySelector('.on'); if (on && b.scrollWidth > b.clientWidth) b.scrollLeft = on.offsetLeft - b.offsetLeft - (b.clientWidth - on.offsetWidth) / 2; });
}
const reload = () => render();

// Общие элементы интерфейса
// Короткое значение (число до двух знаков) — ровный круг, а не овал.
const pill = (text, kind = '') => h('span', { class: 'status ' + kind + (String(text).trim().length <= 2 ? ' round' : '') }, text);
const chips = (items, current, onPick) => h('div', { class: 'tabsub' }, items.map(([id, label]) => h('button', { class: 'chip ' + (current === id ? 'on' : ''), onclick: () => onPick(id) }, label)));
const searchBox = (ph, onInput) => { const i = h('input', { type: 'search', placeholder: ph, maxlength: 80 }); let t; i.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => onInput(i.value.trim()), 250); }); return i; };
const field = (label, input) => h('div', {}, h('label', {}, label), input);
const formModal = (title, nodes, okLabel, getValue) => modal((close) => [h('h2', {}, title), ...nodes, h('div', { class: 'row', style: 'margin-top:14px' },
  h('button', { class: 'btn primary', onclick: () => { try { const v = getValue(); if (v) close(v); } catch (e) { toast(e.message); } } }, okLabel), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]);
// ---- Единая структура блоков ----
// block: заголовок (справа — одна небольшая кнопка или метка), пояснение серым, содержимое, ряд кнопок внизу.
// Пояснение к странице — note() над блоками, без отдельного блока.
const acts = (...btns) => { const b = btns.flat().filter(Boolean); return b.length ? h('div', { class: 'acts' }, b) : null; };
function block(title, { desc = null, aside = null, actions = null, cls = '' } = {}, ...body) {
  return h('section', { class: 'card blk ' + cls },
    title || aside ? h('div', { class: 'blk-head' }, title ? h('h2', {}, title) : h('span'), aside) : null,
    desc ? h('p', { class: 'muted blk-desc' }, desc) : null,
    ...body.flat(), actions ? acts(actions) : null);
}
const note = (text) => h('p', { class: 'muted page-note' }, text);
const btnP = (label, fn, extra = '') => h('button', { class: 'btn primary ' + extra, onclick: fn }, label);
const btnS = (label, fn, extra = '') => h('button', { class: 'btn ' + extra, onclick: fn }, label);
const btnD = (label, fn, extra = '') => h('button', { class: 'btn danger ' + extra, onclick: fn }, label);
// Строка списка: аватар или значок, имя, подпись, метка справа; нажатие открывает лист действий.
const listRow = ({ avatar = null, title, sub = '', badge = null, onclick }) => h('button', { class: 'row-card', onclick }, avatar, h('span', { class: 'rc-text' }, h('b', {}, title), sub ? h('small', {}, sub) : null), badge);
// Лист действий: одинаковое окно со списком кнопок вместо россыпи кнопок в строке.
// items: [label, fn, 'danger' | 'primary' | ''] (пустые пропускаются).
const sheet = (title, sub, items) => modal((close) => [h('h2', {}, title), sub ? h('p', { class: 'muted' }, sub) : null,
  h('div', { class: 'sheet' }, items.filter(Boolean).map(([label, fn, kind = '']) => h('button', { class: 'btn ' + kind, onclick: () => { close(null); fn(); } }, label))),
  h('button', { class: 'btn', style: 'width:100%;margin-top:8px', onclick: () => close(null) }, 'Закрыть')]);
async function download(path, name, retry = true) {
  const res = await fetch(API + path, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    if (d.error === 'stepup_required' && retry) { await stepUp(); return download(path, name, false); }
    throw new Error(ERR[d.error] || 'Не удалось скачать');
  }
  const cd = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '');
  const url = URL.createObjectURL(await res.blob()); const a = h('a', { href: url, download: cd ? cd[1] : name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---- Страницы ----
async function pgAdminHome(el, d) {
  const m = state.me, q = d.queue || {};
  const tasks = [
    ['verify_review', 'Новые регистрации', q.registrations, 'moderation', 'registrations'],
    ['complaints', 'Открытые жалобы', q.complaints, 'moderation', 'complaints'],
    ['verify_review', 'Заявки на проверку', q.verification, 'moderation', 'profiles'],
    ['moderate', 'Отзывы на проверку', q.hiddenReviews, 'moderation', 'reviews'],
    ['records', 'Ближайшие приёмы в ожидании', q.pendingRecords, 'records', 'waiting'],
    ['', 'Заявки сотрудников', q.staffChanges, 'admins'],
  ].filter(([, , n]) => n !== undefined);
  el.append(h('div', { class: 'card' }, h('div', { class: 'row sp me-row', style: 'flex-wrap:nowrap;gap:12px' },
    h('div', { class: 'row', style: 'flex-wrap:nowrap;gap:12px;flex:1;min-width:0' }, avatarNode(m.avatarUrl, m.name), h('div', { style: 'min-width:0;overflow-wrap:anywhere' }, h('h2', {}, m.name || 'Админ'), h('p', { class: 'muted', style: 'margin:0' }, m.head ? 'Главный админ' : m.title || 'Админ'))),
    h('div', { class: 'statusbox' }, pill(platformOff(d) ? 'Отключена' : d.maintenance.enabled ? 'Обслуживание' : 'Онлайн', platformOff(d) || d.maintenance.enabled ? 'red' : 'green')))));
  el.append(tasks.length
    ? block('Ваши задачи', { desc: 'По выданным вам правам. Нажмите, чтобы открыть.' }, h('div', { class: 'grid' }, tasks.map(([, t, n, page, sub]) => h('button', { class: 'card stat', style: 'text-align:left;cursor:pointer', onclick: () => (visible(page) ? go(page, sub) : go('home')) }, h('b', {}, n), h('span', { class: 'muted' }, t)))))
    : block('Ваши задачи', { desc: m.permissions.length ? 'Сейчас ничего не ждёт вашего решения.' : (m.head ? 'Пока вам не выданы права. Обратитесь к супер админу.' : 'Пока вам не выданы права. Обратитесь к главному админу.') }));
  if (d.seriousComplaints?.length && q.complaints !== undefined) el.append(block('Серьёзные жалобы', { actions: [btnS('Открыть жалобы', () => go('moderation', 'complaints'))] }, h('div', { class: 'list' }, d.seriousComplaints.map((c) => h('div', {}, pill(COMPLAINT_RU[c.target_type] || c.target_type, 'red'), ' ', c.text || 'Без текста', h('div', { class: 'muted' }, fmt(c.created_at)))))));
}
// Длинный список: в свёрнутом виде видны последние 5 строк, кнопка разворачивает остальное.
const foldList = (items, open = false) => {
  const list = h('div', { class: 'list' + (items.length > 5 && !open ? ' folded' : '') }, items);
  if (items.length <= 5) return list;
  const more = `Показать все (${items.length})`;
  const btn = h('button', { class: 'btn sm fold-btn', onclick: () => { btn.textContent = list.classList.toggle('folded') ? more : 'Свернуть'; } }, open ? 'Свернуть' : more);
  return h('div', {}, list, btn);
};
async function pgDemo776(el) {
  const d = await api('GET', '/demo776'), active = d.profiles.length > 0;
  let busy = false;
  const run = (action, label, text) => async () => {
    if (busy) return;
    busy = true;
    try {
      const reason = await askReason(label, text, { danger: action === 'remove', okLabel: label });
      if (!reason) return;
      await act(() => api('POST', '/demo776', { batch: d.batch, revision: d.revision, action, confirm: true, reason }), 'Сохранено');
      if (state.page === 'demo776' && state.me) await render();
    } finally { busy = false; }
  };
  el.append(block('Показ в приложении', {
    aside: pill(!active ? 'Не созданы' : d.visible ? 'Видны' : 'Скрыты', d.visible ? 'green' : 'gray'),
    desc: 'Вымышленные 16 медцентров, 8 лабораторий, 160 врачей и 600 пациентов. В «Поиске» медцентры, лаборатории и врачи выглядят как настоящие, но с меткой «Демо»: записаться, написать и позвонить им нельзя. Пациенты видны только здесь. В статистику никто из них не входит.',
    actions: !active ? [btnP('Создать', run('create', 'Создать', 'Группа будет скрыта до включения показа.'))] : [
      d.visible ? btnP('Скрыть', run('hide', 'Скрыть', 'Все демо аккаунты останутся в панели.')) : btnP('Показать', run('show', 'Показать', 'Пользователи приложения увидят 184 демо аккаунта.')),
      d.content.addedAt ? null : btnP('Добавить посты и товары', run('content', 'Добавить посты и товары', 'Аккаунты останутся как есть. Посты и товары видны, пока включён показ группы.')),
      btnD('Удалить', run('remove', 'Удалить', 'Будут удалены только демо аккаунты, их посты и товары. Настоящие останутся.'))].filter(Boolean),
  }));
  if (!active) return;
  el.append(block('Посты и товары', {
    aside: pill(!d.content.addedAt ? 'Не добавлены' : d.visible ? 'Видны' : 'Скрыты', d.content.addedAt && d.visible ? 'green' : 'gray'),
    desc: 'В ленте посты от HealKap, медцентров и врачей, в HealMarket товары медцентров. Все с меткой «Демо» и идут после настоящих. Комментировать, жаловаться и покупать нельзя. Настоящие просмотры и лайки прибавляются к начальным, в статистику ничего не входит.',
  }, h('div', { class: 'pv-info' }, [['Постов', d.content.posts], ['Товаров', d.content.goods], d.content.addedAt && ['Добавлены', fmt(d.content.addedAt)]].filter(Boolean).map(([k, v]) => h('div', { class: 'pv-row' }, h('small', {}, k), h('span', {}, String(v)))))));
  const KINDS = [['', 'Все'], ['clinic', 'Медцентры'], ['lab', 'Лаборатории'], ['doctor', 'Врачи'], ['patient', 'Пациенты']], PER = 20, people = d.labs.concat(d.profiles);
  const f = { kind: '', q: '' }, out = h('div');
  const photo = (p, cls) => accAvatar(`/demo776/${p.id}/avatar`, p.name, cls);
  const sub = (p) => [p.specialty || (p.role === 'lab' ? 'Лаборатория' : ROLE_RU[p.role]), p.city].filter(Boolean).join(' · ');
  const open = (p) => modal((close) => [
    h('div', { class: 'pv-head' }, photo(p, 'avatar pv-ava'), h('div', {}, h('h2', {}, p.name), h('p', { class: 'muted' }, sub(p)))),
    p.bio ? h('p', { class: 'pv-bio' }, p.bio) : null,
    h('div', { class: 'pv-info' }, [['Место работы', p.workplace], ['Стаж, лет', p.years], ['Часы работы', p.hours]].filter(([, v]) => v).map(([k, v]) => h('div', { class: 'pv-row' }, h('small', {}, k), h('span', {}, String(v))))),
    h('div', { class: 'pv-foot' }, h('button', { class: 'btn', onclick: () => close(true) }, 'Закрыть'))]);
  const draw = (page = 0) => {
    const q = f.q.toLowerCase(), at = page * PER;
    const rows = people.filter((p) => (!f.kind || f.kind === p.role) && (!q || [p.name, p.city, p.cityWords, p.specialty, p.workplace].join(' ').toLowerCase().includes(q)));
    out.replaceChildren(...(rows.length ? [
      h('div', { class: 'cards' }, rows.slice(at, at + PER).map((p) => listRow({ avatar: photo(p), title: p.name, sub: sub(p), badge: pill('Демо', 'gray'), onclick: () => open(p) }))),
      rows.length > PER ? h('div', { class: 'row sp', style: 'margin-top:14px;flex-wrap:nowrap' }, h('button', { class: 'btn', disabled: !page, onclick: () => turn(page - 1) }, 'Назад'),
        h('small', { class: 'muted' }, `${at + 1}…${Math.min(rows.length, at + PER)} из ${rows.length}`), h('button', { class: 'btn', disabled: at + PER >= rows.length, onclick: () => turn(page + 1) }, 'Далее')) : null,
    ].filter(Boolean) : [h('p', { class: 'muted' }, 'Ничего не найдено')]));
    requestAnimationFrame(() => fitRowText(out));
  };
  const turn = (page) => { draw(page); out.scrollIntoView({ block: 'start' }); };   // новая страница списка с начала
  el.append(searchBox('Имя, город или специальность', (v) => { f.q = v; draw(); }),
    chips(KINDS, f.kind, (k) => { f.kind = k; el.querySelectorAll('.tabsub:not(.pages) .chip').forEach((c, i) => c.classList.toggle('on', KINDS[i][0] === k)); draw(); }), out);
  draw();
}

async function pgHome(el) {
  const d = await api('GET', '/dashboard');
  if (!own(state.me)) return pgAdminHome(el, d);
  const spark = (rows, color) => {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), mx = Math.max(1, ...rows.map((x) => x.n));
    svg.setAttribute('viewBox', '0 0 280 44'); svg.setAttribute('class', 'spark'); svg.setAttribute('preserveAspectRatio', 'none');
    const pts = rows.map((x, i) => `${(i / (rows.length - 1)) * 280},${40 - (x.n / mx) * 34}`).join(' ');
    const area = document.createElementNS(ns, 'polygon'); area.setAttribute('points', `0,44 ${pts} 280,44`); area.setAttribute('fill', color); area.setAttribute('opacity', '.18'); svg.append(area);
    const pl = document.createElementNS(ns, 'polyline'); pl.setAttribute('points', pts); pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', color); pl.setAttribute('stroke-width', '2'); pl.setAttribute('stroke-linejoin', 'round'); svg.append(pl);
    return svg;
  };
  el.append(h('div', { class: 'card' }, h('div', { class: 'row sp', style: 'align-items:flex-start;flex-wrap:nowrap;gap:12px' },
      h('div', {}, h('h2', {}, 'Работа платформы'), h('p', { class: 'muted', style: 'margin:0 0 6px' }, 'За последние 14 дней')),
      h('div', { class: 'statusbox' }, pill(platformOff(d) ? 'Отключена' : d.maintenance.enabled ? 'Обслуживание' : 'Онлайн', platformOff(d) || d.maintenance.enabled ? 'red' : 'green'), h('div', { class: 'muted' }, platformOff(d) ? 'Платформа отключена для пользователей' : d.maintenance.enabled ? 'Режим обслуживания включён' : 'Работает в штатном режиме'))),
    [['Новые профили', d.charts.profiles, '#0D8AF7'], ['Записи на приём', d.charts.appointments, '#27EC43'], ['Новые отзывы', d.charts.reviews, '#FFFFFF']].map(([t, rows, c]) =>
      h('div', { class: 'chart' }, h('div', { class: 'row sp' }, h('span', { class: 'muted' }, t), h('b', {}, rows.reduce((a, x) => a + x.n, 0))), spark(rows, c)))));
  if (d.pendingRecovery) el.append(h('div', { class: 'banner red' }, 'Есть заявка на восстановление доступа. Если это не вы, отмените её: Система → Мой профиль.'));
  // Ждёт решения: каждая плитка открывает нужную вкладку модерации.
  el.append(block('Ждёт решения', { desc: 'Нажмите, чтобы открыть.' }, h('div', { class: 'grid' }, [['Открытые жалобы', d.stats.openComplaints, 'complaints'], ['Заявки на проверку', d.verificationRequests, 'profiles'], ['Новые регистрации', d.pendingRegistrations, 'registrations'], ['Заявки сотрудников', d.staffChanges ?? 0, '', 'admins']].map(([t, n, sub, page = 'moderation']) =>
    h('button', { class: 'card stat', style: 'text-align:left;cursor:pointer', onclick: () => go(page, sub) }, h('b', {}, n), h('span', { class: 'muted' }, t))))));
  if (d.seriousComplaints.length) el.append(block('Серьёзные жалобы', { actions: [btnS('Открыть жалобы', () => go('moderation', 'complaints'))] }, h('div', { class: 'list' }, d.seriousComplaints.map((c) => h('div', {}, pill(COMPLAINT_RU[c.target_type] || c.target_type, 'red'), ' ', c.text || 'Без текста', h('div', { class: 'muted' }, fmt(c.created_at)))))));
  if (d.recent) el.append(block('Последние важные изменения', { actions: [btnS('Весь журнал', () => go('audit'))] }, recentList(d.recent)));
  evBack('home');
}
function recentList(rows) {
  const keep = evKeep?.page === 'home' ? evKeep : null;
  const list = foldList(rows.map((r) => evRow(r, () => ({ open: !list.querySelector('.folded') }), 'ev-in')), !!keep?.open);
  return list;
}

// Вид учреждения (clinic/kinds.mjs): роль у всех одна, clinic.
const CL_KIND = { clinic: 'Медцентр', pharmacy: 'Аптека', lab: 'Лаборатория' };
/** Подписи полей: лицензия и телефон у аптеки свои. */
const licRu = (org) => (org === 'pharmacy' ? 'Номер лицензии' : 'Номер медицинской лицензии'), telRu = (org) => (org === 'pharmacy' ? 'Телефон для покупателей' : 'Телефон для пациентов');
const orgRu = (org) => CL_KIND[org] || CL_KIND.clinic;
const ROLE_RU = { doctor: 'Врач', patient: 'Пациент', clinic: 'Медцентр', admin: 'Администратор', superadmin: 'Владелец' };
// Строки-капсулы одной высоты: длинное имя сначала чуть уменьшается (до 15 px); если всё равно не влезает —
// переносится на вторую строку, подпись под ним мельче. Высота строки при этом не меняется.
function fitRowText(root) {
  for (const t of root.querySelectorAll('.row-card .rc-text b')) {
    let fs = 17;
    while (t.scrollWidth > t.clientWidth && fs > 15) { fs -= 0.5; t.style.fontSize = fs + 'px'; }
    if (t.scrollWidth > t.clientWidth) { t.style.fontSize = ''; t.closest('.rc-text').classList.add('two'); }
  }
}
/** Закрыть доступ (человек входит и читает, но не пишет, не звонит и не записывается) или вернуть его. */
async function setAccess(a, close) {
  const r = await askReason(close ? 'Закрыть доступ' : 'Вернуть доступ', close ? 'Человек сможет входить и читать, но не писать, не звонить и не записываться. Другие не смогут написать ему и записаться к нему. Причину он увидит в приложении.' : 'Человек снова сможет пользоваться HealKap полностью.', close ? { danger: true, okLabel: 'Закрыть' } : { okLabel: 'Вернуть' });
  return r && act(() => api('POST', `/accounts/${a.id}/${close ? 'close' : 'return'}-access`, { reason: r }), close ? 'Доступ закрыт' : 'Доступ возвращён');
}
async function pgAccounts(el) {
  const f = { kind: '', q: '' }, RO = 'read_only';
  const out = h('div');
  const load = async () => {
    const rows = await api('GET', `/accounts?${f.kind === RO ? 'access=' + RO + '&' : f.kind ? 'kind=' + f.kind + '&' : ''}q=${encodeURIComponent(f.q)}`);
    out.replaceChildren(rows.length ? h('div', { class: 'cards' }, rows.map((a) => {
      const st = a.status === 'deleted' ? ['Удалён', 'red'] : a.clinic_status && a.clinic_status !== 'active' ? CL_ST[a.clinic_status] : a.status === 'pending' ? ['На модерации', 'gold'] : a.status === 'rejected' ? ['Отклонён', 'red'] : a.status === 'suspended' ? ['Заблокирован', 'red'] : a.closed_at ? ['Доступ закрыт', 'red'] : a.open === false && a.status === 'active' ? ['Только чтение', 'gold'] : a.status === 'invited' ? ['Приглашён', 'gold'] : ['requested', 'recommended'].includes(a.verify_status) ? ['На проверке', 'gold'] : a.status === 'revoked' ? ['Отозван', 'red'] : ['Активен', 'green'];
      return h('button', { class: 'row-card', onclick: () => accountModal(a) }, accAvatar(a.photo, a.display_name), h('span', { class: 'rc-text' }, h('b', {}, a.display_name || 'Без имени'), h('small', {}, [a.org ? orgRu(a.org) : ROLE_RU[a.role], a.plan && (PLAN_BADGE[a.plan] || a.plan), a.verified && 'проверен'].filter(Boolean).join(' · '))), pill(st[0], st[1]));
    })) : h('p', { class: 'muted' }, 'Ничего не найдено'));
    requestAnimationFrame(() => fitRowText(out));
  };
  const accountModal = async (a) => {
    const deleted = a.status === 'deleted';
    const rows = [h('p', { class: 'muted' }, `${a.org ? orgRu(a.org) : ROLE_RU[a.role]} · создан ${fmt(a.created_at)}`), h('code', {}, a.id)];
    if (deleted) rows.push(h('p', { class: 'banner red' }, `Аккаунт удалён ${fmt(a.deleted_at)}. Будет стёрт без возврата ${fmt(a.purge_at)}.`));
    const alive = a.status === 'active' && !a.demo && ['patient', 'doctor'].includes(a.role);
    if (a.closed_at && !deleted) rows.push(h('p', { class: 'banner red' }, `Доступ закрыт ${fmt(a.closed_at)}. Причина: ${a.closed_reason || ''}`));
    if (a.steps && !a.closed_at && a.status === 'active') rows.push(h('p', { class: 'muted' }, 'Только чтение: откроется сам, когда человек выполнит все шаги.'),
      h('div', { class: 'reg-lines' }, [['email', 'Почта'], ['key', 'Ключ'], ['form', 'Анкета'], ['photo', 'Фото']].map(([k, t]) => h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, t), h('span', {}, k === 'key' && a.no_key ? 'Без ключа' : a.steps[k] ? 'Готово' : 'Ещё нет')))));
    else if (a.no_key && !deleted) rows.push(h('p', { class: 'muted' }, 'Без ключа: устройство не умеет его создать.'));
    const btn = (label, cls, fn) => h('button', { class: 'btn ' + cls, onclick: fn }, label);
    const closeAll = () => document.querySelectorAll('.modal:not(.closing)').forEach((x) => { x.classList.add('closing'); setTimeout(() => x.remove(), 280); });
    const btns = [];
    if (['patient', 'doctor', 'clinic'].includes(a.role)) btns.push(btn('Открыть профиль', 'primary', () => { closeAll(); profileView(a, load); }));
    if (can(state.me, 'accounts') && ['patient', 'doctor', 'clinic'].includes(a.role) && !deleted) btns.push(btn('Изменить данные', '', () => { closeAll(); editAccountData(a).then((ok) => ok && load()); }));
    if (can(state.me, 'accounts') && alive) btns.push(btn(a.closed_at ? 'Вернуть доступ' : 'Закрыть доступ', a.closed_at ? 'primary' : 'danger', () => { closeAll(); setAccess(a, !a.closed_at).then((ok) => ok && load()); }));
    if (own(state.me) && ['patient', 'doctor', 'clinic'].includes(a.role)) {
      if (!deleted) {
        const blocked = a.status === 'suspended';
        // У медцентра с кабинетом статус, сотрудники и ключи в одном месте: раздел «Учреждения».
        if (a.clinic_status) btns.push(btn('Кабинет и статус', '', () => { closeAll(); clinicView(a.id, load); }));
        else btns.push(btn(blocked ? 'Разблокировать' : 'Заблокировать', blocked ? 'primary' : 'danger', async () => {
          const r = await askReason(blocked ? 'Разблокировать аккаунт' : 'Заблокировать аккаунт', blocked ? a.display_name : a.role === 'patient' ? 'Сеансы пользователя завершатся, войти он не сможет. Его будущие записи останутся, врачи и медцентры получат предупреждение.' : 'Сеансы пользователя завершатся, войти он не сможет. Будущие записи останутся, пациенты и медцентр получат предупреждение. Запись без кабинета медцентра отменится сама за сутки до приёма, если доступ не вернуть.', { danger: !blocked, okLabel: blocked ? 'Разблокировать' : 'Заблокировать' });
          if (r) { closeAll(); act(() => api('POST', `/accounts/${a.id}/${blocked ? 'unblock' : 'block'}`, { reason: r }), blocked ? 'Разблокирован' : 'Заблокирован').then(load); }
        }));
        if (a.twofa) btns.push(btn('Сбросить 2FA', '', async () => {
          const r = await askReason('Сбросить двухфакторную защиту', 'Только если человек потерял телефон и запасные коды и вы убедились, что это он. Войти можно будет по одному паролю.', { danger: true, okLabel: 'Сбросить' });
          if (r) { closeAll(); act(() => api('POST', `/accounts/${a.id}/2fa-reset`, { reason: r }), 'Двухфакторная защита сброшена').then(load); }
        }));
        if (a.role !== 'patient') btns.push(btn('Публичная страница', '', () => { closeAll(); profilePageEditor(a); }));
        if (a.role !== 'patient') btns.push(btn('Тариф' + (a.plan ? ' · ' + (PLAN_BADGE[a.plan] || a.plan) : ''), '', () => { closeAll(); planModal(a).then((ok) => ok && load()); }));
        btns.push(btn('Удалить аккаунт', 'danger', async () => {
          const r = await askReason('Удалить аккаунт', 'Аккаунт сразу перестанет работать и пропадёт из приложения. Через 30 дней он будет стёрт вместе со всеми данными. До этого срока его можно восстановить. Будущие записи на приём отменятся сразу, все участники получат уведомление. После восстановления записи не вернутся.', { danger: true, okLabel: 'Удалить' });
          if (r) { closeAll(); act(() => api('POST', `/accounts/${a.id}/delete`, { reason: r }), 'Аккаунт удалён. Стирание через 30 дней').then(load); }
        }));
      } else {
        btns.push(btn('Восстановить', 'primary', async () => {
          const r = await askReason('Восстановить аккаунт', a.display_name, { okLabel: 'Восстановить' });
          if (r) { closeAll(); act(() => api('POST', `/accounts/${a.id}/restore`, { reason: r }), 'Аккаунт восстановлен').then(load); }
        }));
      }
      btns.push(btn('Удалить безвозвратно', 'danger', async () => {
        const r = await askReason('Удалить безвозвратно', 'Аккаунт и все его данные (профиль, фото, отзывы, записи, сообщения) будут стёрты сразу. Восстановить будет невозможно. Будущие записи на приём отменятся, участники получат уведомление. В журнале останется только запись об удалении.', { danger: true, okLabel: 'Далее' });
        if (!r) return;
        const sure = await confirmModal('Стереть без возврата?', `«${a.display_name || 'Аккаунт'}» будет удалён навсегда. Это действие нельзя отменить.`, 'Стереть навсегда', true);
        if (sure) { closeAll(); act(() => api('POST', `/accounts/${a.id}/purge`, { reason: r, confirm: true }), 'Аккаунт стёрт безвозвратно').then(load); }
      }));
    }
    await modal((close) => [h('h2', {}, a.display_name || 'Аккаунт'), ...rows, h('div', { class: 'acc-actions' }, ...btns, h('button', { class: 'btn', onclick: () => close(true) }, 'Закрыть'))]);
  };
  el.append(searchBox('ФИО, ID или почта', (v) => { f.q = v; load(); }));
  el.append(chips([['', 'Все'], ['doctor', 'Врачи'], ['patient', 'Пациенты'], ['clinic', 'Учреждения'], [RO, 'Только чтение']], f.kind, (k) => { f.kind = k; el.querySelectorAll('.tabsub:not(.pages) .chip').forEach((c, i) => c.classList.toggle('on', ['', 'doctor', 'patient', 'clinic', RO][i] === k)); load(); }));
  el.append(out);
  if (own(state.me)) el.append(h('button', { class: 'btn block', onclick: async () => {
    const role = h('select', {}, [['patient', 'Пациент'], ['doctor', 'Врач']].map(([v, t]) => h('option', { value: v }, t)));
    const name = h('input', { type: 'text', maxlength: 80 }), email = h('input', { type: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false', placeholder: 'name@example.com' }), spec = h('input', { type: 'text', maxlength: 80, placeholder: 'Специальность (для врача)' });
    // Почта обязательна у всех, телефона у аккаунтов нет. Учреждение создаётся в разделе «Учреждения»: там реквизиты, владелец и ключ.
    const fSpec = field('Специальность', spec);
    const byRole = () => { fSpec.hidden = role.value !== 'doctor'; };
    role.addEventListener('change', byRole); byRole();
    const v = await formModal('Создать аккаунт', [field('Роль', role), field('Имя', name), field('Почта', email), fSpec, h('p', { class: 'muted' }, 'Медцентр, аптека и лаборатория создаются в разделе «Учреждения».')], 'Далее', () => {
      if (name.value.trim().length < 2) throw new Error('Укажите имя');
      const em = email.value.trim(); if (!em) throw new Error('Укажите почту'); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new Error('Проверьте почту');
      return { role: role.value, name: name.value.trim(), email: em, specialty: role.value === 'doctor' ? spec.value.trim() || undefined : undefined }; });
    if (!v) return; const reason = await askReason('Создание аккаунта', v.name); if (reason) act(() => api('POST', '/accounts', { ...v, reason }), 'Аккаунт создан').then(load);
  } }, '+ Создать аккаунт'));
  load();
}

// ---- Медцентры: создание, данные организации, владелец, одноразовые ключи сотрудников, устройства, история (супер админ и главный админ) ----
const CL_ST = { created: ['Создан', 'gold'], pending: ['Ожидает подтверждения', 'gold'], review: ['На проверке', 'gold'], active: ['Активен', 'green'], suspended: ['Приостановлен', 'red'], blocked: ['Заблокирован', 'red'], archived: ['В архиве', 'red'] };
const CL_ROLE = { owner: 'Владелец', admin: 'Администратор', custom: 'Свои права', healkap: 'HealKap' };
const CL_POST = { manager: 'Управляющий филиалом', chief: 'Главврач', head: 'Заведующий отделением', admin: 'Администратор', reception: 'Регистратор', other: 'Другая должность' };
const clStand = (m) => { const d = (x) => x.split('-').reverse().join('.'); return m.acting ? `замещает: ${m.acting.name}, до ${d(m.acting.until)}` : m.substitute && `замещающий: ${m.substitute.name}, до ${d(m.substitute.until)}`; };
const clJob = (m) => (m.role === 'owner' ? CL_ROLE.owner : m.post === 'other' ? m.position || m.roleName || CL_POST.other : CL_POST[m.post]);
const CL_DEV = { online: ['Онлайн', 'green'], locked: ['Экран закрыт', 'gold'], offline: ['Офлайн', ''], ended: ['Сеанс завершён', ''], pending: ['Ждёт подтверждения', 'gold'], blocked: ['Заблокировано', 'red'] };
const CL_ACT = { 'call.answered': 'Разговор с пациентом', 'call.out': 'Звонок пациенту', 'call.missed': 'Пропущенный звонок пациента', login: 'Вход', logout: 'Выход', unlock: 'Подтверждение личности', 'key.wrong': 'Неверный ключ подключения', 'member.activate': 'Сотрудник подключился', 'member.create': 'Создан сотрудник', 'member.edit': 'Данные и права сотрудника изменены',
  'member.pin': 'Создан код пароль', 'member.pin_off': 'Код пароль убран', 'member.photo': 'Фото сотрудника изменено', 'member.photo_off': 'Фото сотрудника убрано',
  'member.suspend': 'Доступ сотрудника приостановлен', 'member.restore': 'Доступ сотрудника возвращён', 'member.dismiss': 'Сотрудник уволен', 'member.backup': 'Новые запасные коды', 'member.key': 'Сотруднику выдан ключ', 'member.key_revoke': 'Ключ сотрудника отозван', 'member.reset': 'Вход сотрудника сброшен владельцем', 'member.acting': 'Назначено замещение', 'member.acting_end': 'Замещение закончено', 'device.add': 'Подключено устройство', 'member.passkey': 'Добавлен Passkey', 'member.code_off': 'Вход по коду отключён', 'code.locked': 'Вход по коду закрыт на время', 'device.request': 'Устройство просит подключение',
  'device.approve': 'Устройство подтверждено', 'device.end': 'Сеанс устройства завершён', 'device.block': 'Устройство заблокировано', 'device.unblock': 'Устройство разблокировано', 'device.remove': 'Устройство удалено', 'device.rename': 'Устройство переименовано', 'device.end_all': 'Завершены все сеансы',
  'role.create': 'Создан набор прав', 'role.edit': 'Набор прав изменён', 'role.delete': 'Набор прав удалён', 'org.security': 'Настройки безопасности изменены', 'access.denied': 'Отказ в доступе',
  'appt.create': 'Пациент записан к врачу', 'appt.edit': 'Запись изменена', 'appt.move': 'Запись перенесена', 'appt.status': 'Статус записи изменён', 'patient.create': 'Добавлен пациент', 'patient.edit': 'Данные пациента изменены', 'patient.close': 'Карточка пациента закрыта по его просьбе', 'patient.erase': 'Карточка пациента стёрта', 'greet.send': 'Пациентам отправлено поздравление', 'appt.cancel': 'Запись отменена', 'schedule.rules': 'График изменён', 'schedule.day': 'День в графике изменён', 'schedule.block': 'Окно для записи изменено', 'doctor.invite': 'Приглашён врач', 'doctor.accept': 'Врач принят', 'doctor.decline': 'Врачу отказано', 'doctor.cancel': 'Приглашение врача отменено', 'doctor.remove': 'Врач исключён',
  'plan.trial': 'Подписка в пробном периоде выбрана', 'plan.trial_end': 'Пробный период завершён',
  'profile.change': 'Изменения страницы отправлены на проверку', 'profile.cancel': 'Заявка на изменения отменена', 'product.hide': 'Продажа товара изменена', 'product.create': 'Товар отправлен на проверку', 'product.edit': 'Товар изменён', 'product.undo': 'Изменения товара отменены', 'product.stock': 'Наличие товара изменено', 'product.delete': 'Товар удалён', 'order.status': 'Статус заказа изменён', 'service.create': 'Добавлена услуга', 'service.edit': 'Услуга изменена', 'service.archive': 'Услуга в архиве', 'service.restore': 'Услуга возвращена', 'service.prices': 'Цены услуг изменены', 'service.plan': 'Назначено изменение цен', 'service.plan_cancel': 'Изменение цен отменено', 'service.publish': 'Каталог услуг отправлен на проверку', 'service.import': 'Услуги перенесены со страницы', 'service.file': 'Услуги загружены из Excel', 'wait.create': 'Пациент добавлен в лист ожидания', 'wait.remove': 'Пациент убран из листа ожидания', 'post.create': 'Пост отправлен на проверку', 'post.edit': 'Пост изменён', 'post.delete': 'Пост удалён', 'chat.block': 'Собеседник заблокирован', 'chat.unblock': 'Собеседник разблокирован',
  'person.create': 'Добавлен человек без входа', 'person.edit': 'Данные человека без входа изменены', 'person.dismiss': 'Человек без входа уволен', 'person.restore': 'Человек без входа возвращён', 'person.erase': 'Контакты уволенного стёрты', 'person.unlogin': 'Сотрудник переведён в персонал без входа', 'pay.rate': 'Задан оклад', 'pay.accrue': 'Начислены оклады', 'pay.bonus': 'Записана премия', 'pay.deduction': 'Записано удержание', 'pay.payout': 'Записана выплата', 'pay.reverse': 'Запись о зарплате отменена',
  'department.create': 'Создано отделение', 'department.edit': 'Отделение изменено', 'department.archive': 'Отделение в архиве',
  'branch.create': 'Создан филиал', 'branch.edit': 'Филиал изменён', 'branch.archive': 'Филиал закрыт', 'room.create': 'Добавлен кабинет', 'room.block': 'Кабинет закрыт на время', 'room.unblock': 'Кабинет открыт', 'room.edit': 'Кабинет переименован', 'room.archive': 'Кабинет убран',
  'shift.create': 'Добавлены смены врача', 'shift.edit': 'Смена врача изменена', 'shift.delete': 'Смена врача удалена', 'shift.copy': 'Неделя смен повторена', 'hours.edit': 'Обычные часы врача изменены', 'hours.day': 'Часы врача на день изменены', 'absence.create': 'Добавлено отсутствие врача', 'absence.delete': 'Отсутствие врача отменено',
  'chat.trust': 'Подтверждён новый компьютер коллеги', 'chat.delete': 'Владелец удалил сообщение в общем чате',
  'e2ee.key': 'Создан ключ переписки', 'e2ee.reset': 'Создан новый ключ переписки, прежняя закрыта', 'e2ee.rotate': 'Ключ переписки сменён, рабочие места остались подключены', 'e2ee.backup': 'Создан код восстановления переписки', 'e2ee.link': 'Переписка открыта на устройстве', 'e2ee.device': 'Устройство отключено от переписки',
  'healkap.create': 'Медцентр создан', 'healkap.connect': 'Кабинет подключён', 'healkap.edit': 'Данные организации изменены', 'healkap.status': 'Статус медцентра изменён', 'healkap.owner': 'Назначен владелец', 'healkap.key': 'Выдан ключ подключения', 'healkap.key_revoke': 'Ключ подключения отозван', 'healkap.reset': 'Вход сотрудника сброшен' };
const CL_PERM = { 'appts.view': 'Видеть записи пациентов', 'appts.manage': 'Записывать, переносить и отменять', patients: 'База пациентов и телефоны', greet: 'Поздравлять пациентов', 'schedule.edit': 'Менять график и окна', chats: 'Звонки и сообщения от пациентов', notices: 'Уведомления медцентра', 'doctors.manage': 'Добавлять и исключать врачей', 'profile.edit': 'Страница, услуги и цены', posts: 'Посты в ленте', goods: 'Товары и цены', orders: 'Заказы', 'audit.view': 'История действий', 'staff.view': 'Видеть своих сотрудников', 'staff.manage': 'Добавлять и менять своих сотрудников', 'departments.manage': 'Создавать и менять отделения', pay: 'Зарплаты и расходы' };
const CL_ID = { document: 'По документу', meeting: 'При личной встрече', video: 'По видеосвязи' };
const ruDay = (d) => (d ? d.split('-').reverse().join('.') : '');
const inp = (value = '', attrs = {}) => h('input', { type: 'text', maxlength: 200, value: value || '', ...attrs });
/** Поля организации. read() проверяет и возвращает тело запроса. */
function orgFields(o = {}, org = 'clinic') {
  const f = { legalName: inp(o.legalName), country: inp(o.country ?? 'Армения', { maxlength: 80 }), region: inp(o.region, { maxlength: 80 }), legalAddress: inp(o.legalAddress), actualAddress: inp(o.actualAddress), regNo: inp(o.regNo, { maxlength: 60 }), taxNo: inp(o.taxNo, { maxlength: 60 }),
    licenseNo: inp(o.licenseNo, { maxlength: 80 }), licenseUntil: inp(o.licenseUntil, { type: 'date' }), timezone: inp(o.timezone || 'Asia/Yerevan', { maxlength: 60, autocapitalize: 'none', spellcheck: false }), currency: inp(o.currency || 'AMD', { maxlength: 3, autocapitalize: 'characters' }) };
  const LABEL = { legalName: 'Полное юридическое наименование', country: 'Страна', region: 'Регион', legalAddress: 'Юридический адрес', actualAddress: 'Фактический адрес', regNo: 'Регистрационный номер', taxNo: 'Налоговый номер', licenseNo: licRu(org), licenseUntil: 'Лицензия действует до', timezone: 'Часовой пояс', currency: 'Валюта, три буквы' };
  const nodes = Object.entries(f).map(([k, i]) => field(LABEL[k], i));
  return { nodes, kind: (v) => { nodes[Object.keys(f).indexOf('licenseNo')].firstChild.textContent = licRu(v); }, read: () => {
    const v = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value.trim()]));
    if (v.legalName.length < 2) throw new Error('Укажите юридическое наименование');
    v.currency = v.currency.toUpperCase(); if (!/^[A-Z]{3}$/.test(v.currency)) throw new Error('Валюта: три латинские буквы, например AMD');
    return { ...v, licenseUntil: v.licenseUntil || null };
  } };
}
function ownerFields() {
  const name = inp('', { maxlength: 120, placeholder: 'Фамилия и имя' }), phone = h('input', { type: 'tel', inputmode: 'tel', placeholder: 'Телефон или почта' }), cc = ccPhone(ccSelect(), phone), email = inp('', { type: 'email', inputmode: 'email', maxlength: 120, autocapitalize: 'none', placeholder: 'Телефон или почта' });
  return { nodes: [field('ФИО владельца', name), field('Код страны', cc), field('Телефон владельца', phone), field('Почта владельца', email)], read: () => {
    if (name.value.trim().length < 2) throw new Error('Укажите ФИО владельца');
    let tel = ''; if (phone.value.trim()) { const t = PH.read(cc.value, phone.value); if (t.error) throw new Error('Проверьте телефон'); tel = t.value; }
    if (!tel && !email.value.trim()) throw new Error('Укажите телефон или почту владельца');
    return { name: name.value.trim(), phone: tel, email: email.value.trim() };
  } };
}
async function pgClinics(el) {
  let q = '';
  const out = h('div');
  const load = async () => {
    const rows = await api('GET', '/clinics?q=' + encodeURIComponent(q));
    out.replaceChildren(rows.length ? h('div', { class: 'cards' }, rows.map((c) => {
      const [t, k] = c.status ? CL_ST[c.status] : ['Не подключён', ''];
      return listRow({ avatar: accAvatar(c.photo, c.name), title: c.name, sub: [orgRu(c.kind), c.number, c.city, c.waiting ? 'владелец ждёт ключ' : c.members ? `сотрудников: ${c.members}` : ''].filter(Boolean).join(' · '), badge: pill(t, k), onclick: () => clinicView(c.id, load) });
    })) : h('p', { class: 'muted' }, 'Ничего не найдено'));
    requestAnimationFrame(() => fitRowText(out));
  };
  el.append(note('Медцентры, аптеки и лаборатории. Кабинет открывается на healk.site/clinic и в программе для компьютера. Первым входит владелец по одноразовому ключу, затем он сам добавляет сотрудников и выдаёт им ключи.'),
    searchBox('Название, ID или почта', (v) => { q = v; act(load); }), out, h('button', { class: 'btn block', onclick: create }, '+ Создать учреждение'));
  await load();
  async function create() {
    const name = inp('', { maxlength: 80 }), city = inp('', { maxlength: 80 }), email = inp('', { type: 'email', inputmode: 'email', maxlength: 120, autocapitalize: 'none' }), phone = h('input', { type: 'tel', inputmode: 'tel', placeholder: 'Необязательно' }), cc = ccPhone(ccSelect(), phone);
    const org = orgFields(), ow = ownerFields(), kind = h('select', {}, Object.entries(CL_KIND).map(([v, t]) => h('option', { value: v }, t)));
    const tel = field('Телефон для пациентов', phone);
    kind.addEventListener('change', () => { org.kind(kind.value); tel.firstChild.textContent = telRu(kind.value); });
    const plans = own(state.me) ? h('select', {}, Object.entries(PLAN_BADGE).map(([v, t]) => h('option', { value: v }, t))) : null;
    const v = await formModal('Создать учреждение', [field('Вид, потом его не изменить', kind), field('Публичное название', name), field('Город', city), field('Почта учреждения', email), field('Код страны', cc), tel, ...org.nodes, plans && field('Тариф', plans), ...ow.nodes], 'Создать', () => {
      if (name.value.trim().length < 2) throw new Error('Укажите название');
      if (!city.value.trim()) throw new Error('Укажите город');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) throw new Error('Проверьте почту');
      let tel = ''; if (phone.value.trim()) { const t = PH.read(cc.value, phone.value); if (t.error) throw new Error('Проверьте телефон'); tel = t.value; }
      return { kind: kind.value, name: name.value.trim(), city: city.value.trim(), email: email.value.trim(), publicPhone: tel, ...org.read(), ...(plans ? { plan: plans.value } : {}), owner: ow.read() };
    });
    if (!v) return;
    const r = await act(() => api('POST', '/clinics', v), orgRu(v.kind) + (v.kind === 'clinic' ? ' создан' : ' создана')); if (r) { await act(load); clinicView(r.id, load); }
  }
}
async function clinicView(id, changed) {
  const c = await act(() => api('GET', '/clinics/' + id)); if (!c) return;
  const U = '/clinics/' + id, again = () => { changed().catch(() => {}); clinicView(id, changed); };
  const info = (k, v) => (v ? h('div', { class: 'pv-row' }, h('small', {}, k), h('span', {}, v)) : null);
  const editOrg = async () => { const f = orgFields(c.org || {}, c.kind); const v = await formModal(c.connected ? 'Данные организации' : 'Подключить кабинет', f.nodes, 'Сохранить', f.read); if (v && await act(() => api('PUT', U, v), 'Сохранено')) again(); };
  const setOwner = async () => {
    const f = ownerFields(), cur = c.members.find((m) => m.role === 'owner');
    const v = await formModal(cur ? 'Передать права владельца' : 'Назначить владельца', [cur && h('p', { class: 'muted' }, `Доступ сотрудника ${cur.name} закроется сразу.`), ...f.nodes].filter(Boolean), 'Далее', f.read); if (!v) return;
    const reason = await askReason(cur ? 'Передать права владельца' : 'Назначить владельца', v.name, { danger: !!cur }); if (reason && await act(() => api('POST', U + '/owner', { ...v, reason }), 'Владелец назначен')) again();
  };
  const setStatus = async (to) => {
    const sel = h('select', {}, Object.entries(CL_ST).filter(([k]) => k !== c.status).map(([k, [t]]) => h('option', { value: k }, t)));
    const v = to || await formModal('Статус учреждения', [h('p', { class: 'muted' }, 'Люди видят только активное учреждение. У приостановленного, заблокированного и архивного завершаются все сеансы, войти нельзя.'), sel], 'Далее', () => sel.value); if (!v) return;
    const reason = await askReason('Статус: ' + CL_ST[v][0], c.name, { danger: ['suspended', 'blocked', 'archived'].includes(v) }); if (reason && await act(() => api('POST', U + '/status', { status: v, reason }), 'Статус изменён')) again();
  };
  const key = async (m) => {
    let body = {};
    if (m.role === 'owner' && m.status === 'invited') {
      const sel = h('select', {}, h('option', { value: '' }, 'Выберите'), Object.entries(CL_ID).map(([v, t]) => h('option', { value: v }, t)));
      const v = await formModal('Проверка личности', [h('p', { class: 'muted' }, `Ключ владельца даёт полный доступ к кабинету. Убедитесь, что ${m.name} действительно руководит им. Способ проверки попадёт в журнал.`), field('Как проверили', sel)], 'Личность подтверждена', () => { if (!sel.value) throw new Error('Выберите, как проверили личность'); return { identity: sel.value }; });
      if (!v) return; body = v;
    }
    const k = await act(() => api('POST', `${U}/members/${m.id}/key`, body)); if (!k) return;
    await modal((close) => [h('h2', {}, 'Ключ подключения'), h('p', { class: 'muted' }, `Передайте лично: ${m.name}. Действует ${k.minutes} мин, один раз. Повторно ключ не показывается.`), h('code', {}, k.code),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(k.code).then(() => toast('Скопировано')) }, 'Копировать'), h('button', { class: 'btn primary', onclick: () => close(true) }, 'Готово'))]);
    again();
  };
  const locked = (m) => m.role === 'owner' && c.ownerLocked;   // доступом подключавшегося владельца распоряжается только супер админ
  // Сотрудниками управляет сам медцентр: здесь видно должность, отделение и руководителя, а ключ и сброс входа доступны только для владельца.
  const memberSheet = (m) => sheet(m.name, [clJob(m), m.post !== 'other' && m.position !== clJob(m) && m.position, m.departments.length && `отделение: ${m.departments.join(', ')}`, m.boss && `подчиняется: ${m.boss}`, clStand(m), m.phone, m.email, m.role === 'owner' ? 'Все права' : m.permissions.map((p) => CL_PERM[p]).join(', ') || 'Без прав', m.rightsChanged && 'Права изменены', m.role !== 'owner' && 'Ключ и сброс входа сотруднику выдаёт владелец учреждения', locked(m) && 'Доступ владельца меняет только супер админ'].filter(Boolean).join(' · '), m.role !== 'owner' || locked(m) ? [] : [
    !c.demo && ['invited', 'active'].includes(m.status) ? [m.status === 'invited' ? 'Выдать ключ' : 'Ключ для нового устройства', () => key(m), 'primary'] : null,
    m.keyUntil ? ['Отозвать ключ', () => act(() => api('POST', `${U}/members/${m.id}/key/revoke`), 'Ключ отозван').then(again)] : null,
    m.status === 'active' ? ['Сбросить вход', async () => { const r = await askReason('Сбросить вход', 'Только если человек потерял Passkey или телефон с кодами и вы убедились, что это он. Все его устройства отключатся, понадобится новый ключ.', { danger: true, okLabel: 'Сбросить' }); if (r && await act(() => api('POST', `${U}/members/${m.id}/reset`, { reason: r }), 'Вход сброшен')) again(); }, 'danger'] : null]);
  const dev = (d, a, t) => [t, () => act(() => api('POST', `${U}/devices/${d.id}/${a}`), 'Готово').then((r) => r && again()), a === 'approve' ? 'primary' : ['block', 'remove'].includes(a) ? 'danger' : ''];
  const deviceSheet = (d) => sheet(d.name, [d.member, d.ip, 'подключено ' + fmt(d.createdAt), 'активность ' + fmt(d.lastSeenAt)].filter(Boolean).join(' · '), [
    d.status === 'pending' ? dev(d, 'approve', 'Подтвердить') : null, ['online', 'locked', 'offline'].includes(d.status) ? dev(d, 'end', 'Завершить сеанс') : null,
    d.status === 'blocked' ? dev(d, 'unblock', 'Разблокировать') : dev(d, 'block', 'Заблокировать'), dev(d, 'remove', 'Удалить подключение')]);
  const history = async () => {
    const list = h('div', { class: 'list' }), more = btnS('Показать ещё', () => act(load)); let before = '';
    const load = async () => { const r = await api('GET', `${U}/audit${before ? '?before=' + before : ''}`); before = r.at(-1)?.id; more.hidden = r.length < 50;
      list.append(...r.map((e) => h('div', {}, h('b', {}, (c.kind !== 'clinic' && { 'healkap.create': `${orgRu(c.kind)} создана`, 'healkap.status': 'Статус учреждения изменён' }[e.action]) || CL_ACT[e.action] || e.action), ' ', e.result === 'ok' ? null : pill(e.result === 'denied' ? 'отказ' : 'неудачно', 'red'), h('div', { class: 'muted' }, [fmt(e.ts), e.name, e.device, e.ip, e.target].filter(Boolean).join(' · '))))); if (!list.children.length) list.append(h('p', { class: 'muted' }, 'Пока пусто')); };
    if (await act(async () => { await load(); return true; })) modal((close) => [h('h2', {}, 'История действий'), list, more, h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Закрыть'))]);
  };
  const go2 = (close, fn) => () => { close(null); fn(); };
  const acc = can(state.me, 'accounts'), pic = h('input', { type: 'file', accept: 'image/*', style: 'display:none' }), ava = accAvatar(acc && c.photo, c.name, 'avatar pv-ava');
  let photo = null;
  const savePhoto = h('button', { class: 'btn primary sm', type: 'button', hidden: true, onclick: async () => { if (await act(() => api('POST', `/accounts/${id}/edit`, { photo, reason: 'Фото учреждения' }), 'Фото сохранено')) { savePhoto.hidden = true; pickPhoto.textContent = 'Заменить фото'; changed().catch(() => {}); } } }, 'Сохранить фото');
  const pickPhoto = h('button', { class: 'btn sm', type: 'button', onclick: () => pic.click() }, c.photo ? 'Заменить фото' : 'Добавить фото');
  pic.addEventListener('change', () => act(async () => { const f = await cropFace(pic); if (!f) return; photo = await photoData(f); ava.replaceChildren(h('img', { src: photo, alt: '', class: 'avimg' })); savePhoto.hidden = false; }));
  // Путь подключения из четырёх шагов: видно, что сделано, и одна кнопка для следующего шага.
  const boss = c.members.find((m) => m.role === 'owner'), joined = boss?.status === 'active', opened = c.status === 'active';
  const steps = [['Учреждение создано', c.connected], ['Владелец назначен', !!boss], ['Личность проверена, ключ выдан', joined || !!boss?.keyUntil], ['Владелец подключился', joined], ['HealKap подтвердил учреждение', opened]];
  const closed = ['suspended', 'blocked', 'archived'].includes(c.status);
  const next = !c.connected || closed || c.demo ? null : !joined && c.ownerLocked ? null : !boss ? ['Назначить владельца', setOwner] : !joined ? [boss.keyUntil ? 'Выдать новый ключ владельцу' : 'Выдать ключ владельцу', () => key(boss)] : !opened ? ['Подтвердить учреждение', () => setStatus('active')] : null;
  const guide = (close) => (next ? [h('div', { class: 'pv-cap' }, 'Подключение'), h('div', { class: 'cl-steps' }, steps.map(([t, ok]) => h('div', { class: ok ? 'ok' : '' }, t))), h('button', { class: 'btn primary block', onclick: go2(close, next[1]) }, next[0])] : []);
  modal((close) => {
    const mb = (m) => { const [t, k] = m.status === 'active' ? ['Работает', 'green'] : m.status === 'suspended' ? ['Приостановлен', 'red'] : m.keyUntil ? ['Ключ выдан', 'gold'] : ['Ждёт ключ', 'gold']; return listRow({ avatar: accAvatar(m.photo, m.name), title: m.name, sub: [clJob(m), m.departments.join(', '), m.boss && `подчиняется: ${m.boss}`, clStand(m)].filter(Boolean).join(' · '), badge: pill(t, k), onclick: go2(close, () => memberSheet(m)) }); };
    return [h('h2', {}, c.name), h('p', { class: 'muted' }, [orgRu(c.kind), c.number, c.city, c.connected ? CL_ST[c.status][0] : 'Кабинет сотрудников не подключён'].filter(Boolean).join(' · ')),
      h('div', { class: 'row', style: 'gap:10px;align-items:center;margin:6px 0 10px' }, ava, acc ? [pic, pickPhoto, savePhoto] : null),
      ...(c.connected ? [
        ...guide(close), h('div', { class: 'pv-cap' }, 'Сотрудники'), c.members.length ? h('div', { class: 'cards' }, c.members.map(mb)) : h('p', { class: 'muted' }, 'Владелец ещё не назначен'),
        h('div', { class: 'pv-cap' }, 'Устройства'), c.devices.length ? h('div', { class: 'cards' }, c.devices.map((d) => listRow({ title: d.name, sub: d.member, badge: pill(...CL_DEV[d.status]), onclick: go2(close, () => deviceSheet(d)) }))) : h('p', { class: 'muted' }, 'Ещё не подключались'),
        h('div', { class: 'pv-cap' }, 'Организация'), h('div', { class: 'pv-info' }, info('Юридическое наименование', c.org.legalName), info('Регистрационный номер', c.org.regNo), info('Налоговый номер', c.org.taxNo), info('Лицензия', [c.org.licenseNo, c.org.licenseUntil && 'действует до ' + ruDay(c.org.licenseUntil)].filter(Boolean).join(', ')),
          info('Юридический адрес', c.org.legalAddress), info('Фактический адрес', c.org.actualAddress), info('Страна и регион', [c.org.country, c.org.region].filter(Boolean).join(', ')), info(telRu(c.kind), c.publicPhone), info('Почта', c.emailMask), info('Тариф', PLAN_BADGE[c.plan] || c.plan), info('Часовой пояс', c.org.timezone), info('Филиалы', c.branches.map((b) => (b.address ? `${b.name}, ${b.address}` : b.name)).join('; ')), info('Валюта', c.org.currency)),
      ] : [h('p', {}, c.demo ? 'Это демо медцентр. Кабинет сотрудников к нему не подключают.' : 'Заполните данные организации, чтобы владелец и сотрудники входили под своими учётными записями.')]),
      h('div', { class: 'acc-actions' }, ...(c.connected ? [c.demo ? null : btnS('Реквизиты', go2(close, editOrg)), can(state.me, 'accounts') ? btnS('Название, фото, город, почта', go2(close, () => editAccountData({ id, display_name: c.name }).then((ok) => ok && again()))) : null, own(state.me) ? btnS('Тариф', go2(close, () => planModal({ id, plan: c.plan, display_name: c.name }).then((ok) => ok && again()))) : null, c.ownerLocked || c.demo ? null : btnS(c.members.some((m) => m.role === 'owner') ? 'Передать права владельца' : 'Назначить владельца', go2(close, setOwner)), btnS('Изменить статус', go2(close, () => setStatus())), btnS('История действий', history)] : c.demo ? [] : [btnP('Подключить кабинет', go2(close, editOrg))]), btnS('Закрыть', () => close(null)))];
  });
}

// ---- Изменить данные аккаунта (владелец и админ с правом «Аккаунты»): ФИО, дата рождения, пол, город, почта, фото ----
// Сами люди меняют эти данные только через модерацию, а дату рождения — никогда; здесь изменения применяются сразу.
// Окно кадрирования (crop.js) открывается перед каждой публикацией фото: оно же уменьшает снимок и убирает из файла место съёмки.
const cropPhotos = (files, o) => window.hkCrop(files, { ...o, bad: () => toast('Это не похоже на фото. Подойдёт JPG, PNG или WebP') });
const cropFace = async (inp) => { const fs = [...inp.files]; inp.value = ''; return (await cropPhotos(fs, { circle: true, size: 800 }))[0]; };
const POST_FORMS = { ratios: [0.8, 1, 0], size: 1600 };
async function photoData(blob) {
  return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('Не удалось прочитать файл.')); r.readAsDataURL(blob); });
}
async function editAccountData(a) {
  const d = await act(() => api('GET', `/accounts/${a.id}/data`)); if (!d) return false;
  const inp = (attrs) => h('input', { type: 'text', ...attrs });
  const name = inp({ maxlength: 120, value: d.name || '' }), city = inp({ maxlength: 80, value: d.city || '' });
  const birth = h('input', { type: 'date', value: d.birth || '' });
  const sex = h('select', {}, h('option', { value: '' }, 'Не указан'), ...['Женский', 'Мужской'].map((v) => h('option', { value: v, selected: d.sex === v }, v)));
  // Почта зашифрована: видна только маска, как у Apple (a***m@example.com). Телефона у аккаунтов нет.
  const email = inp({ type: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false', placeholder: d.email_mask || (d.has_email ? 'указана' : 'name@example.com') });
  let photo = null;
  const ava = accAvatar(d.photo, d.name, 'avatar pv-ava');
  const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true, onchange: () => act(async () => {
    const f = await cropFace(file); if (!f) return;
    photo = await photoData(f); ava.replaceChildren(h('img', { src: photo, alt: '', class: 'avimg' }));
  }) });
  const photoRow = h('div', { class: 'row', style: 'gap:10px;align-items:center;margin:6px 0 10px' }, ava, file,
    h('button', { class: 'btn sm', type: 'button', onclick: () => file.click() }, d.photo ? 'Заменить фото' : 'Добавить фото'));
  const nodes = [h('p', { class: 'muted' }, `${ROLE_RU[d.role]}. Изменения применяются сразу, без модерации. Фото можно заменить, удалить нельзя. Если оставить почту пустой, она не изменится. Ник меняет только сам владелец аккаунта.`), photoRow,
    field(d.role === 'clinic' ? 'Название' : 'ФИО', name), d.role !== 'clinic' ? field('Дата рождения', birth) : null, d.role === 'patient' ? field('Пол', sex) : null,
    field('Город', city), d.role === 'clinic' && !staffOk(state.me) ? h('p', { class: 'muted' }, ERR.clinic_email_locked) : field('Почта', email)].filter(Boolean);
  const v = await formModal('Изменить данные', nodes, 'Далее', () => {
    const b = {};
    if (name.value.trim() && name.value.trim() !== d.name) { if (name.value.trim().length < 2) throw new Error('Имя слишком короткое'); b.name = name.value.trim(); }
    if (city.value.trim() && city.value.trim() !== d.city) b.city = city.value.trim();
    if (d.role !== 'clinic' && birth.value && birth.value !== d.birth) b.birth = birth.value;
    if (d.role === 'patient' && sex.value && sex.value !== d.sex) b.sex = sex.value;
    if (email.value.trim()) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) throw new Error('Проверьте почту'); b.email = email.value.trim(); }
    if (photo) b.photo = photo;
    if (!Object.keys(b).length) throw new Error('Вы ничего не изменили');
    return b;
  });
  if (!v) return false;
  const reason = await askReason('Изменить данные', d.name || 'Аккаунт'); if (!reason) return false;
  return !!(await act(() => api('POST', `/accounts/${a.id}/edit`, { ...v, reason }), 'Данные изменены'));
}

// Служебное в карточке (видит только владелец): ник, ID, статус, когда был в сети, маски контактов, активные сеансы с IP и устройством.
const deviceName = (ua) => {
  ua = String(ua || '');
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /EdgA?\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, br].filter(Boolean).join(' · ') || 'Неизвестное устройство';
};
function serviceInfo(p, info) {
  const STATUS = { active: 'Активен', pending: 'На проверке', suspended: 'Заблокирован', deleted: 'Удалён' };
  const ago = (t) => { if (!t) return ''; const m = Math.round((Date.now() - new Date(t)) / 60000);
    return m < 2 ? 'сейчас в сети' : m < 60 ? `${m} мин назад` : m < 1440 ? `${Math.round(m / 60)} ч назад` : fmt(t); };
  // значение, которое копируется касанием: показываем коротко (длинный ID — начало и конец), копируем целиком
  const copyRow = (k, v, shown = v) => h('button', { class: 'pv-row pv-tap', title: 'Скопировать', onclick: () => navigator.clipboard?.writeText(v).then(() => toast('Скопировано'), () => {}) },
    h('small', {}, k), h('span', { class: 'pv-val' }, shown), icon('copy', 16));
  const sess = p.sessions || [];
  const mobile = (ua) => /iPhone|iPad|Android|Mobile/.test(String(ua || ''));
  return h('div', { class: 'pv-service' },
    h('div', { class: 'pv-cap' }, 'Служебное'),
    h('div', { class: 'pv-info' },
      p.login ? copyRow('Ник', '@' + p.login) : null,
      copyRow('ID', p.id, p.id.slice(0, 8) + '…' + p.id.slice(-4)),
      info('Статус', STATUS[p.status] || p.status), info('Был в сети', ago(p.last_seen_at)),
      // телефон указывают только медцентры; почта целиком, касание копирует
      p.role === 'clinic' ? info('Телефон', p.phone_mask) : null, p.email ? copyRow('Почта', p.email) : info('Почта', p.email_mask),
      info('Дата рождения', p.birth ? p.birth.split('-').reverse().join('.') : ''), info('Пол', p.sex),
      info('Устройств с уведомлениями', p.devices ? String(p.devices) : '')),
    h('div', { class: 'pv-cap' }, sess.length ? `Активные входы: ${sess.length}` : 'Активных входов нет'),
    // вход: значок устройства, название, ниже IP и когда был; касание копирует IP
    sess.length ? h('div', { class: 'pv-info pv-sess' }, sess.map((x) => h('button', { class: 'pv-row pv-dev', title: `Вход ${fmt(x.created_at)}`,
        onclick: () => x.ip && navigator.clipboard?.writeText(x.ip).then(() => toast('IP скопирован'), () => {}) },
      h('i', { class: 'pv-dev-ico' }, icon(mobile(x.user_agent) ? 'mobile' : 'desktop', 20)),
      h('div', { class: 'pv-dev-txt' }, h('b', {}, deviceName(x.user_agent)),
        h('small', {}, [x.ip, ago(x.last_seen_at) === 'сейчас в сети' ? 'сейчас в сети' : 'был в сети ' + ago(x.last_seen_at)].filter(Boolean).join(' · '))),
      x.ip ? icon('copy', 16) : null))) : null);
}

// ---- Профиль глазами участников + написать или позвонить от имени HealKap (только владелец) ----
async function profileView(a, reloadList) {
  const p = await act(() => api('GET', `/accounts/${a.id}/card`)); if (!p) return;
  const active = p.status === 'active';
  const sub = p.role === 'patient' ? ['Пациент', p.city].filter(Boolean).join(' · ')
    : [p.specialty || (p.org ? orgRu(p.org) : 'Врач'), p.experience_years ? `стаж ${p.experience_years} ${p.experience_years % 10 === 1 && p.experience_years % 100 !== 11 ? 'год' : p.experience_years % 10 >= 2 && p.experience_years % 10 <= 4 && (p.experience_years % 100 < 10 || p.experience_years % 100 >= 20) ? 'года' : 'лет'}` : '', p.city].filter(Boolean).join(' · ');
  const info = (k, v) => (v ? h('div', { class: 'pv-row' }, h('small', {}, k), h('span', {}, v)) : null);
  const badge = p.verified || p.celebrity ? h('img', { class: 'pv-badge', src: `${BASE}/assets/badges/${(!p.celebrity && { free: 'free', light: 'standard', pro: 'pro' }[p.plan]) || 'media'}.png?v=5`, alt: 'Проверен', width: 22, height: 22 }) : null;
  await modal((close) => [
    h('div', { class: 'pv-head' }, accAvatar(p.avatar, p.name, 'avatar pv-ava'),
      h('div', {}, h('h2', {}, p.name || 'Без имени', badge), h('p', { class: 'muted' }, sub))),
    !active ? h('p', { class: 'banner red' }, p.status === 'deleted' ? 'Аккаунт удалён: участники его не видят.' : p.status === 'suspended' ? 'Аккаунт заблокирован: участники его не видят.' : 'Аккаунт неактивен.') : null,
    p.role !== 'patient' && !p.published ? h('p', { class: 'muted' }, 'Публичная страница ещё не опубликована. Участники видят только имя и специальность.') : null,
    p.rating ? h('p', {}, `★ ${p.rating} · отзывов: ${p.reviews}`) : null,
    p.bio ? h('p', { class: 'pv-bio' }, p.bio) : null,
    h('div', { class: 'pv-info' }, info('Тариф', p.plan ? PLAN_BADGE[p.plan] || p.plan : ''), info('Адрес', p.address), info('Телефон', p.public_phone), info('Часы работы', p.hours),
      info('Языки', (p.languages || []).join(', ')), info('Страница', p.nick && p.published ? `${location.host}/${p.nick}` : ''), info('На платформе с', fmt(p.created_at))),
    own(state.me) ? serviceInfo(p, info) : null,
    own(state.me) ? h('div', { class: 'pv-acts-wrap' }, h('small', { class: 'muted' }, active ? 'От имени HealKap' : 'Недоступно: аккаунт не активен'),
      h('div', { class: 'pv-acts' }, [['msg', 'Написать', () => writeAsHK(p)], ['phone', 'Позвонить', () => callAsHK(p, false)], ['video', 'Видео', () => callAsHK(p, true)]].map(([ic, t, fn]) =>
        h('button', { class: 'pv-act', disabled: !active, onclick: () => { close(true); fn(); } }, h('span', { class: 'pv-act-ico' }, icon(ic, 24)), h('span', {}, t))))) : null,
    h('div', { class: 'pv-foot' },
      p.nick && p.published ? h('a', { class: 'btn pv-link', href: `${BASE}/${p.nick}`, target: '_blank', rel: 'noopener' }, icon('ext', 18), 'Открыть публичную страницу') : null,
      h('button', { class: 'btn', onclick: () => close(true) }, 'Закрыть')),
  ]);
}
async function writeAsHK(p) {
  await modal((close) => [hkComposerCard({ person: { id: p.id, name: p.name }, onSent: () => close(true) }), h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Закрыть'))]);
}
// Звонок: описание соединения уходит через сервер, голос и видео — напрямую. Окно звонка закрывается только кнопкой «Завершить».
async function callAsHK(p, video) {
  if (!window.RTCPeerConnection || !navigator.mediaDevices) return toast('Этот браузер не поддерживает звонки.');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true, video }); } catch { return toast(video ? 'Нет доступа к камере или микрофону.' : 'Нет доступа к микрофону.'); }
  const ice = (await act(() => api('GET', '/hk/ice')))?.iceServers || [];
  const pc = new RTCPeerConnection({ iceServers: ice });
  stream.getTracks().forEach((t) => pc.addTrack(t, stream));
  const remote = h('video', { class: 'call-remote', autoplay: true, playsinline: true }), self = h('video', { class: 'call-self', autoplay: true, playsinline: true });
  self.muted = true; if (video) self.srcObject = stream;
  const stateEl = h('p', { class: 'muted call-state' }, 'Подготовка…');
  let id = null, poll = null, timer = null, started = 0, done = false, answered = false;
  const mute = h('button', { class: 'btn' }, 'Выключить микрофон');
  mute.onclick = () => { const t = stream.getAudioTracks()[0]; if (!t) return; t.enabled = !t.enabled; mute.textContent = t.enabled ? 'Выключить микрофон' : 'Включить микрофон'; };
  const finish = async (msg, sendEnd = true) => {
    if (done) return; done = true; clearInterval(poll); clearInterval(timer);
    try { const busy = /Отклонил|Не ответил/.test(msg); window.hkCallTone?.[busy ? 'busy' : 'end'](); } catch {}
    if (sendEnd && id) api('POST', `/hk/calls/${id}/end`, {}).catch(() => {});
    try { pc.close(); } catch {} stream.getTracks().forEach((t) => t.stop());
    stateEl.textContent = msg; setTimeout(() => wrap.remove(), 1500);
  };
  const wrap = h('div', { class: 'modal hk-call-modal' }, h('div', {},
    h('div', { class: 'call-stage' + (video ? ' video' : '') }, remote, video ? self : null,
      h('div', { class: 'call-who' }, accAvatar(p.avatar, p.name, 'avatar pv-ava'), h('h2', {}, p.name), h('p', { class: 'muted' }, 'Звонок от имени HealKap'), stateEl)),
    h('div', { class: 'acc-actions' }, mute, h('button', { class: 'btn danger', onclick: () => finish(answered ? 'Звонок завершён' : 'Вызов отменён') }, 'Завершить'))));
  document.body.append(wrap);
  pc.ontrack = (e) => { if (remote.srcObject !== e.streams[0]) { remote.srcObject = e.streams[0]; remote.play().catch(() => {}); } if (e.track.kind === 'video') wrap.classList.add('remote-video'); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected' && !started) { started = Date.now(); timer = setInterval(() => { const s = Math.round((Date.now() - started) / 1000); stateEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 500); }
    if (pc.connectionState === 'failed') finish('Не удалось соединиться. Возможно, сеть собеседника не пропускает прямое соединение.');
  };
  try {
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((res) => { if (pc.iceGatheringState === 'complete') return res(); const t = setTimeout(res, 4000); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); });
    if (done) return;
    id = (await api('POST', '/hk/calls', { userId: p.id, video, offer: pc.localDescription.sdp })).id;
  } catch (e) { return finish(e.message || 'Не удалось начать звонок', false); }
  stateEl.textContent = 'Вызов…';
  try { window.hkCallTone?.ringback(); } catch {}   // гудки, пока собеседник не ответит (callsound.js)
  const END_RU = { declined: 'Отклонил вызов', missed: 'Не ответил', hangup: 'Собеседник завершил звонок', failed: 'Не удалось соединиться', deleted: 'Аккаунт удалён', limit: 'Прошёл 1 час, звонок завершён' };
  poll = setInterval(async () => {
    let s; try { s = await api('GET', `/hk/calls/${id}`); } catch { return; }
    if (s.status === 'active' && !answered && s.answer) { answered = true; stateEl.textContent = 'Соединение…'; try { window.hkCallTone?.stop(); } catch {} try { await pc.setRemoteDescription({ type: 'answer', sdp: s.answer }); } catch { finish('Не удалось соединиться'); } }
    if (s.status === 'ended') finish(END_RU[s.endReason] || 'Звонок завершён', false);
  }, 1500);
}

// ---- Публичная страница врача или медцентра (заполняет владелец; позже — сам врач или медцентр в своём кабинете) ----
const linesToEdu = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [title, place = '', year = ''] = l.split('|').map((x) => x.trim()); return { title, place, year: /^\d{4}$/.test(year) ? Number(year) : null }; });
const eduToLines = (e) => e.map((x) => [x.title, x.place, x.year || ''].join(' | ').replace(/( \| )+$/, '')).join('\n');
// Цена услуги: у каталога медцентра есть валюта, цена «от» и прежняя цена.
/* Анализ лаборатории: подготовка, срок и «без записи» видны на странице, поэтому их тоже проверяют. */
const svcMore = (i) => { const x = [i.prep && 'подготовка: ' + i.prep, i.ready != null && (i.ready ? `результат через ${i.ready} дн.` : 'результат в тот же день'), i.walkIn && 'можно без записи'].filter(Boolean); return x.length ? ` (${x.join('; ')})` : ''; };
const svcPrice = (i) => (i.price == null ? '' : ' · ' + (i.from ? 'цена от ' : '') + i.price + (i.cur ? ' ' + i.cur : '') + (i.old ? ` (было ${i.old})` : ''));
// Услуги: строка «# Категория» начинает раздел, остальные строки «Название | примечание | цена».
const servicesToText = (sv) => sv.map((c) => `# ${c.title}\n` + c.items.map((i) => [i.name, i.note, i.price ?? ''].join(' | ').replace(/( \| )+$/, '')).join('\n')).join('\n');
async function uploadProfileImage(id, kind, blob) {
  const res = await fetch(`${API}/profiles/${id}/media?kind=${kind}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-hk-csrf': '1' }, body: blob });
  const d = fixU(await res.json().catch(() => ({})));
  if (!res.ok) throw new Error(ERR[d.error] || 'Не удалось загрузить фото');
  return d;
}
async function profilePageEditor(a) {
  const p = await act(() => api('GET', `/profiles/${a.id}/page`)); if (!p) return;
  const inp = (v, ph, max = 200) => h('input', { type: 'text', value: v ?? '', placeholder: ph, maxlength: max });
  // Ник — это логин аккаунта: у аккаунта с логином он показывается и не меняется здесь. Без логина (аккаунт создан в панели) — задаётся вручную.
  const nick = inp(p.login || p.nick, 'ник латиницей, например dr_petrosyan', 30), spec = inp(p.specialty, 'Специальность', 80), city = inp(p.city, 'Город', 80), exp = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 80, value: p.experienceYears ?? '', placeholder: 'Стаж, лет' });
  const addr = inp(p.address, 'Адрес'), phone = inp(p.publicPhone, 'Телефон для пациентов', 40), hours = inp(p.hours, 'С Пн по Сб, с 9:00 до 18:00', 120), langs = inp(p.languages.join(', '), 'Языки через запятую', 120);
  const bio = h('textarea', { rows: 5, maxlength: 3000, placeholder: p.kind === 'clinic' ? 'О медцентре' : 'О враче' }, p.bio);
  if (p.login) { nick.readOnly = true; nick.classList.add('ro'); }
  const edu = h('textarea', { rows: 3, placeholder: 'Название | место | год, по строке на запись' }, eduToLines(p.education));
  const svc = h('textarea', { rows: 6, placeholder: '# Категория\nНазвание | примечание | цена' }, servicesToText(p.services));
  const pub = h('input', { type: 'checkbox', checked: p.published });
  const cel = h('input', { type: 'checkbox', checked: p.celebrity });
  const photos = h('div', { class: 'att-list' });
  const drawPhotos = () => photos.replaceChildren(...p.media.map((m) => h('div', { class: 'att' }, h('img', { src: m.url, alt: '', width: 40, height: 40 }), h('div', { class: 'att-t' }, h('b', {}, m.kind === 'avatar' ? 'Главное фото' : 'Галерея')),
    h('button', { class: 'btn sm', onclick: async () => { if (await act(() => api('POST', `/profiles/${a.id}/media/${m.id}/delete`, {}))) { p.media = p.media.filter((x) => x.id !== m.id); drawPhotos(); } } }, 'Убрать'))));
  const pickPhoto = (label, kind) => { const f = h('input', { type: 'file', accept: 'image/*', style: 'display:none' }); f.addEventListener('change', async () => { const fs = [...f.files], file = kind === 'avatar' ? await cropFace(f) : (await cropPhotos(fs, POST_FORMS))[0]; f.value = ''; if (!file) return; const r = await act(() => uploadProfileImage(a.id, kind, file)); if (r) { if (kind === 'avatar') p.media = p.media.filter((x) => x.kind !== 'avatar'); p.media.push({ id: r.id, kind, url: r.url }); drawPhotos(); } }); return h('span', {}, h('button', { class: 'btn sm', type: 'button', onclick: () => f.click() }, label), f); };
  drawPhotos();
  // Содержимое страницы заполняет сам врач или медцентр в приложении (через модерацию «Изменения данных»),
  // врачи медцентра — по согласию сторон через модерацию «Место работы». Здесь — только просмотр.
  const ro = (label, val) => (val ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, label), h('span', { style: 'white-space:pre-wrap' }, val)) : null);
  const svcText = (p.services || []).map((c) => c.title + ': ' + c.items.map((i) => i.name + svcPrice(i) + svcMore(i)).join(', ')).join('\n');
  const content = h('div', { class: 'card', style: 'margin:8px 0' }, h('b', {}, p.kind === 'clinic' ? 'Заполняет медцентр в приложении' : 'Заполняет врач в приложении'),
    h('p', { class: 'muted', style: 'margin:4px 0 8px' }, 'Изменения приходят в «Модерация → Изменения данных». Изменения места работы приходят в «Модерация → Место работы».'),
    h('div', { class: 'reg-lines' }, ro('Специальность', p.specialty), ro('Город', p.city), ro('Стаж', p.experienceYears != null ? p.experienceYears + ' лет' : ''), ro('Адрес', p.address), ro('Телефон', p.publicPhone),
      ro('График', p.hours), ro('Языки', (p.languages || []).join(', ')), ro('Описание', p.bio), ro('Услуги', svcText), ro(p.kind === 'clinic' ? 'Врачи' : 'Место работы', (p.staff || []).map((d) => d.name).join(', '))));
  const v = await formModal(`Страница: ${p.name || 'без имени'}`, [h('p', { class: 'muted' }, `${p.kind === 'clinic' ? 'Медцентр' : 'Врач'}${p.verified ? ' · документы проверены' : ' · документы не проверены'}. Страница видна всем по адресу healk.site/ник, когда включена публикация.`),
    p.login ? field('Ник (это логин аккаунта, адрес страницы /p/' + p.login + ')', nick) : field('Ник (у аккаунта нет логина, адрес страницы задаётся здесь)', nick), content,
    field('Образование и сертификаты (проверяет модератор)', edu),
    h('div', { class: 'row', style: 'margin:8px 0' }, pickPhoto('Главное фото', 'avatar'), pickPhoto('В галерею', 'gallery')), photos,
    h('label', { class: 'chk' }, pub, 'Показывать страницу публично'), h('label', { class: 'chk' }, cel, 'Синяя галочка: медийная личность')], 'Сохранить', () => {
    // Пока форма открыта, другая сессия может изменить страницу.
    const changes = {};
    const nextNick = nick.value.trim() || null;
    if (!p.login && nextNick !== (p.nick || null)) changes.nick = nextNick;
    if (cel.checked !== p.celebrity) changes.celebrity = cel.checked;
    if (edu.value !== eduToLines(p.education)) changes.education = linesToEdu(edu.value).filter((x) => x.title);
    if (pub.checked !== p.published) changes.published = pub.checked;
    return changes;
  });
  if (!v || !Object.keys(v).length) return;
  const reason = await askReason('Сохранение страницы', p.name || ''); if (!reason) return;
  act(() => api('PUT', `/profiles/${a.id}/page`, { ...v, reason }), 'Страница сохранена');
}

const PERMS = { moderate: 'Модерация отзывов и контента', complaints: 'Жалобы', support: 'Поддержка HealKap', verify_review: 'Заявки на проверку (рекомендации)', accounts: 'Просмотр аккаунтов', records: 'Записи на приём', licenses: 'Лицензии и юр. данные', stats: 'Статистика' };
const permBoxes = (sel = []) => Object.entries(PERMS).map(([k, t]) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', value: k, checked: sel.includes(k) }), t));
const picked = (box) => [...box.querySelectorAll('input:checked')].map((i) => i.value);
// Управление персоналом. Супер админ — всеми, главный админ — обычными админами и модераторами (себя и других главных — нет).
const linkModal = (title, x) => modal((close) => [h('h2', {}, title), h('p', { class: 'muted' }, `Передайте её лично. Действует ${x.expiresInMinutes} мин, одноразовая.`), h('code', {}, x.inviteLink), h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(x.inviteLink).then(() => toast('Скопировано')) }, 'Копировать'), h('button', { class: 'btn primary', onclick: () => close(true) }, 'Готово'))]);
const ADM_ST = { active: ['Активен', 'green'], suspended: ['Заблокирован', 'red'], revoked: ['Отозван', 'red'], invited: ['Приглашён', 'gold'] };
async function pgRoles(el) {
  const rl = await api('GET', '/roles');
  el.append(note('Роль задаёт набор прав. Изменение роли сразу меняет права всех сотрудников с этой ролью.'));
  el.append(...rl.roles.map((r) => block(r.name, { aside: pill(`${r.admins} сотр.`), desc: r.description || null, actions: [btnS('Изменить', () => roleForm(r)), btnD('Удалить', () => delRole(r))] },
    h('p', { class: 'muted', style: 'margin:0' }, 'Права: ' + (r.permissions.map((p) => PERMS[p]).join(', ') || 'нет')))));
  el.append(h('button', { class: 'btn block', onclick: () => roleForm() }, '+ Создать роль'));
  async function delRole(r) {
    if (r.admins) return toast(`Роль назначена админам (${r.admins}). Сначала смените им роль.`);
    const reason = await askReason('Удалить роль', `Роль «${r.name}» будет удалена. Действие записывается в журнал.`, { danger: true, okLabel: 'Удалить' });
    if (reason) { await act(() => api('POST', `/roles/${r.id}/delete`, { reason }), 'Роль удалена'); reload(); }
  }
  async function roleForm(r) {
    const name = h('input', { type: 'text', maxlength: 60, value: r?.name || '', placeholder: 'Название роли' }), desc = h('input', { type: 'text', maxlength: 300, value: r?.description || '', placeholder: 'Описание' }), box = h('div', {}, permBoxes(r?.permissions || []));
    const v = await formModal(r ? 'Роль: ' + r.name : 'Новая роль', [field('Название', name), field('Описание', desc), box, h('p', { class: 'muted' }, 'Изменение роли сразу меняет права всех админов с этой ролью.')], 'Далее', () => { if (name.value.trim().length < 2) throw new Error('Укажите название'); return { name: name.value.trim(), description: desc.value.trim(), permissions: picked(box) }; });
    if (!v) return; const reason = await askReason(r ? 'Изменение роли' : 'Создание роли', v.name); if (!reason) return;
    await act(() => (r ? api('PUT', `/roles/${r.id}`, { ...v, reason }) : api('POST', '/roles', { ...v, reason })), 'Роль сохранена'); reload();
  }
}
async function pgAdmins(el) {
  const [list, rl] = await Promise.all([api('GET', '/admins'), api('GET', '/roles')]);
  const me = state.me, owner = own(me);
  el.append(note(owner
    ? 'Главный админ руководит всем персоналом, кроме супер админа: приглашает и блокирует админов и модераторов, меняет им роли, даёт названия, ведёт зарплаты и штрафы. Главных админов назначает, блокирует и удаляет только супер админ.'
    : 'Вы главный админ: руководите админами и модераторами. Главными админами управляет только супер админ.'));
  const sc = await staffChangesBlock(); if (sc) el.append(sc);
  // Приглашение: супер админ может пригласить сразу главного админа.
  const name = h('input', { type: 'text', placeholder: 'Имя', maxlength: 80 }), title = h('input', { type: 'text', placeholder: 'Должность, если есть', maxlength: 60 });
  const roleSel = h('select', {}, [h('option', { value: '' }, 'Права вручную'), ...rl.roles.map((r) => h('option', { value: r.id }, r.name))]);
  const pb = h('div', {}, permBoxes(['moderate', 'complaints']));
  const headChk = owner ? h('input', { type: 'checkbox' }) : null;
  const sync = () => { const hd = headChk?.checked; roleBox.style.display = hd ? 'none' : ''; pb.style.display = hd || roleSel.value ? 'none' : ''; };
  const roleBox = field('Роль', roleSel);
  roleSel.addEventListener('change', sync); headChk?.addEventListener('change', sync);
  el.append(block(owner ? 'Пригласить админа или главного админа' : 'Пригласить админа или модератора', { desc: 'Новый сотрудник получит одноразовую ссылку для входа. Права задаются ролью или вручную.', actions: [
    h('button', { class: 'btn primary', onclick: () => {
      if (name.value.trim().length < 2) { toast('Укажите имя'); name.focus(); return; }
      const hd = !!headChk?.checked;
      if (!hd && !roleSel.value && !picked(pb).length) { toast('Выберите роль или хотя бы одно право'); return; }
      return act(async () => {
        const r = await api('POST', '/admins/invite', { name: name.value.trim(), title: title.value.trim(), ...(hd ? { head: true } : roleSel.value ? { roleId: roleSel.value } : { permissions: picked(pb) }) });
        await linkModal('Ссылка приглашения', r); reload();
      });
    } }, 'Создать приглашение')] }, name, title,
    owner ? h('label', { class: 'chk' }, headChk, 'Главный админ: руководит персоналом, все права админа') : null, roleBox, pb));
  const heads = list.filter((a) => a.head), rest = list.filter((a) => !a.head);
  const card = (a) => {
    const [st, sk] = ADM_ST[a.status] || [a.status, ''];
    const live = a.status !== 'revoked';
    const btn = (t, fn, cls = '') => [t, fn, cls];
    const items = a.can_manage ? [
      live ? btn('Название', async () => { const i = h('input', { type: 'text', maxlength: 60, value: a.title || '', placeholder: 'Например: Старший модератор' }); const v = await formModal('Название: ' + a.display_name, [i], 'Далее', () => ({ t: i.value.trim() })); if (!v) return; const reason = await askReason('Название должности', v.t || 'без названия'); if (reason) act(() => api('PATCH', `/admins/${a.id}/title`, { title: v.t, reason }), 'Название сохранено').then(reload); }) : null,
      live && !a.head ? btn('Роль', async () => { const sel = h('select', {}, rl.roles.map((r) => h('option', { value: r.id, selected: r.id === a.role_id }, r.name))); const ok = await formModal('Роль: ' + a.display_name, [sel], 'Далее', () => sel.value || null); if (!ok) return; const reason = await askReason('Назначение роли', a.display_name); if (reason) act(() => api('PATCH', `/admins/${a.id}/role`, { roleId: ok, reason }), 'Роль назначена').then(reload); }) : null,
      live && !a.head ? btn('Права', async () => { const box = h('div', {}, permBoxes(a.permissions)); const ok = await formModal('Права: ' + a.display_name, [box], 'Далее', () => ({ p: picked(box) })); if (!ok) return; const reason = await askReason('Изменение прав', a.display_name); if (reason) act(() => api('PATCH', `/admins/${a.id}/permissions`, { permissions: ok.p, reason }), 'Права обновлены').then(reload); }) : null,
      live && owner && !a.head ? btn('Сделать главным', async () => { const r = await askReason('Назначить главным админом', `${a.display_name} получит все права админа и будет руководить персоналом.`); if (r) act(() => api('POST', `/admins/${a.id}/promote`, { reason: r }), 'Назначен главным админом').then(reload); }) : null,
      live && (a.head || a.permissions.length) ? btn('Разжаловать', async () => { const r = await askReason('Разжаловать', a.head ? `${a.display_name} станет обычным админом.` : `С ${a.display_name} будут сняты роль и все права.`, { danger: true, okLabel: 'Разжаловать' }); if (r) act(() => api('POST', `/admins/${a.id}/demote`, { reason: r }), 'Разжалован').then(reload); }) : null,
      ['active', 'invited'].includes(a.status) ? btn('Заблокировать', async () => { const r = await askReason('Заблокировать', 'Доступ в панель закроется, сеансы завершатся.', { danger: true, okLabel: 'Заблокировать' }); if (r) act(() => api('POST', `/admins/${a.id}/suspend`, { reason: r }), 'Заблокирован').then(reload); }) : null,
      a.status === 'suspended' ? btn('Разморозить', async () => { const r = await askReason('Разморозить', a.display_name); if (r) act(() => api('POST', `/admins/${a.id}/restore`, { reason: r }), 'Доступ возвращён').then(reload); }) : null,
      ['active', 'invited'].includes(a.status) ? btn('Новая ссылка', async () => { const r = await askReason('Новая ссылка входа', `Прежняя ссылка для «${a.display_name}» перестанет работать.`); if (!r) return; const x = await act(() => api('POST', `/admins/${a.id}/relink`, { reason: r })); if (x) await linkModal('Новая ссылка входа', x); }) : null,
      live ? btn('Отозвать', async () => { const r = await askReason('Отозвать доступ', 'Сеансы и ключи будут отозваны. История действий сохранится.', { danger: true, okLabel: 'Отозвать' }); if (r) act(() => api('POST', `/admins/${a.id}/revoke`, { confirm: true, reason: r }), 'Доступ отозван').then(reload); }, 'danger') : null,
      btn('Удалить', async () => { const r = await askReason('Удалить', `${a.display_name} пропадёт из списков и не сможет войти. Журнал и бухгалтерия сохранятся.`, { danger: true, okLabel: 'Удалить' }); if (r) act(() => api('POST', `/admins/${a.id}/delete`, { confirm: true, reason: r }), 'Удалён').then(reload); }, 'danger'),
    ] : [];
    const info = a.head ? `Все права админа · сеансов: ${a.open_sessions} · ключей: ${a.keys}` : `Роль: ${a.role_name || 'вручную'} · права: ${a.permissions.map((p) => PERMS[p]).join(', ') || 'нет'} · сеансов: ${a.open_sessions} · ключей: ${a.keys}`;
    return listRow({ avatar: avatarNode(a.avatar_v ? `${API}/avatar/${a.id}?v=${a.avatar_v}` : null, a.display_name), title: a.display_name, sub: a.title || (a.head ? 'Главный админ' : a.role_name || 'Админ'), badge: pill(st, sk),
      onclick: () => (items.some(Boolean) ? sheet(a.display_name, info, items) : modal((close) => [h('h2', {}, a.display_name), h('p', { class: 'muted' }, info), h('button', { class: 'btn', style: 'width:100%', onclick: () => close(null) }, 'Закрыть')])) });
  };
  el.append(block('Главные админы', { aside: pill(String(heads.length)) }, heads.length ? h('div', { class: 'cards' }, heads.map(card)) : h('p', { class: 'muted' }, 'Пока нет главных админов')));
  el.append(block('Админы и модераторы', { aside: pill(String(rest.length)) }, rest.length ? h('div', { class: 'cards' }, rest.map(card)) : h('p', { class: 'muted' }, 'Пока нет админов')));
  requestAnimationFrame(() => fitRowText(el));
}

// ---- Зарплаты и бухгалтерия персонала ----
const CUR = { USD: ['$', 'Доллар США'], EUR: ['€', 'Евро'], RUB: ['₽', 'Российский рубль'], AMD: ['֏', 'Армянский драм'] };
const cash = (n, cur) => { n = Math.round(n * 100) / 100; return n.toLocaleString(LOC, { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }) + ' ' + CUR[cur][0]; };
// Суммы персонала в сотых. Разные валюты показываются рядом и не складываются.
const rub = (minor, cur) => cash(minor / 100, cur);
const rubs = (list, key) => list.filter((x) => x[key]).map((x) => rub(x[key], x.currency)).join(' + ') || rub(0, list[0] ? list[0].currency : 'USD');
const toMinor = (s) => { const n = Number(String(s).replace(/\s/g, '').replace(',', '.')); if (!Number.isFinite(n) || n < 0) throw new Error('Укажите сумму'); return Math.round(n * 100); };
const LEDGER = { salary: 'Оклад', bonus: 'Премия', fine: 'Штраф', payout: 'Выплата' };
const ledgerRow = (e, onCancel) => h('div', { class: 'row sp', style: e.cancelled_at ? 'opacity:.5;text-decoration:line-through' : '' },
  h('span', {}, h('b', {}, LEDGER[e.kind] + (e.period ? ' ' + e.period.split('-').reverse().join('.') : '')), h('div', { class: 'muted' }, `${fmt(e.created_at)} · ${e.note || ''}${e.by_name ? ' · ' + e.by_name : ''}`)),
  h('span', { class: 'row', style: 'flex-wrap:nowrap' }, h('b', { style: 'color:' + (e.amount > 0 ? 'var(--hk-green)' : '#E70D0D') }, (e.amount > 0 ? '+' : '−') + rub(Math.abs(e.amount), e.currency)),
    onCancel && !e.cancelled_at ? h('button', { class: 'btn sm', onclick: () => onCancel(e) }, 'Отменить') : null));
async function pgPayroll(el) {
  const d = await api('GET', '/staff/pay' + (state.payMonth ? '?month=' + state.payMonth : '')), month = d.month;
  const mi = h('input', { type: 'month', value: month, max: d.thisMonth });
  mi.addEventListener('change', () => { if (mi.value) { if (mi.value > d.thisMonth) { mi.value = month; return toast('Этот месяц ещё не наступил'); } state.payMonth = mi.value; reload(); } });
  // Месяц — аккуратная «таблетка» в стиле панели; поверх лежит прозрачный системный выбор месяца.
  const MON = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const [yy, mm] = month.split('-');
  const pick = h('label', { class: 'month-pill', 'aria-label': 'Месяц' }, h('span', {}, `${MON[+mm - 1]} ${yy}`), mi);
  const t = d.totals;
  el.append(block('Бухгалтерия', { aside: pick },
    h('div', { class: 'grid' }, [['Фонд окладов', 'payroll'], ['Оклады за месяц', 'salary'], ['Премии', 'bonus'], ['Штрафы', 'fine'], ['Выплачено', 'payout'], ['К выплате всего', 'balance']].map(([k, v]) => h('div', { class: 'card stat money' }, h('b', {}, rubs(t, v)), h('span', { class: 'muted' }, k)))),
    h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => { const r = await askReason('Начислить оклады', `Оклад за ${month.split('-').reverse().join('.')} начислится всем, кем вы руководите. Повторно за этот месяц не начисляется.`); if (!r) return; const x = await act(() => api('POST', '/staff/payroll', { month, reason: r })); if (x) { toast(x.people ? `Начислено ${x.people} сотрудникам: ${rubs(x.total, 'amount')}` : 'Всем уже начислено'); reload(); } } }, 'Начислить оклады за месяц')));
  el.append(block('Сотрудники', { desc: 'Нажмите на сотрудника: оклад, премия, штраф, выплата и история.' }, d.staff.length ? h('div', { class: 'cards' }, d.staff.map((s) => {
    const m = s.money.length ? s.money : [{ currency: d.currency }];
    const info = `Оклад ${rub(s.salary_minor, s.salary_minor ? s.salary_currency : d.currency)} · за месяц: оклад ${rubs(m, 'salary')}, премии ${rubs(m, 'bonus')}, штрафы ${rubs(m, 'fine')}, выплачено ${rubs(m, 'payout')}`;
    return listRow({ avatar: avatarNode(s.avatar_v ? `${API}/avatar/${s.id}?v=${s.avatar_v}` : null, s.name), title: s.name, sub: (s.head ? 'Главный админ' : s.title || 'Админ') + ' · к выплате ' + rubs(m, 'balance'), badge: null,
      onclick: () => sheet(s.name, info + (s.can_manage ? '' : '. Зарплату главных админов ведёт супер админ.'), [
        s.can_manage && ['Оклад', () => money1(s, 'salary')], s.can_manage && ['Премия', () => money1(s, 'bonus')], s.can_manage && ['Выплата', () => money1(s, 'payout')],
        ['История', () => history1(s)], s.can_manage && ['Штраф', () => money1(s, 'fine'), 'danger']]) });
  })) : h('p', { class: 'muted' }, 'Пока нет сотрудников')));
  requestAnimationFrame(() => fitRowText(el));
  async function money1(s, kind) {
    const amt = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'Сумма', value: kind === 'salary' && s.salary_minor && s.salary_currency === d.currency ? String(s.salary_minor / 100) : '' });
    // Оклад и новые начисления в валюте платформы; остаток в прежней валюте выплачивается в ней же.
    const cs = [...new Set([d.currency, ...s.money.map((x) => x.currency)])];
    const cur = kind !== 'salary' && cs.length > 1 ? h('select', {}, cs.map((c) => h('option', { value: c }, `${CUR[c][1]}, ${CUR[c][0]}`))) : null, sign = CUR[d.currency][0];
    const why = h('textarea', { rows: 2, placeholder: kind === 'fine' ? 'За что штраф (увидит сотрудник)' : kind === 'salary' ? 'Причина изменения оклада' : 'Комментарий (увидит сотрудник)' });
    const T = { salary: 'Оклад в месяц', bonus: 'Премия', fine: 'Штраф', payout: 'Выплата' }[kind];
    const v = await formModal(`${T}: ${s.name}`, [field(cur ? 'Сумма' : `Сумма, ${sign}`, amt), cur && field('Валюта', cur), field(kind === 'fine' ? 'Причина' : 'Комментарий', why)].filter(Boolean), 'Сохранить', () => {
      const m = toMinor(amt.value); if (!m && kind !== 'salary') throw new Error('Укажите сумму');
      if (why.value.trim().length < 3) throw new Error('Напишите причину'); return { m, r: why.value.trim() };
    });
    if (!v) return;
    await act(() => (kind === 'salary' ? api('PUT', `/staff/${s.id}/salary`, { salaryMinor: v.m, currency: d.currency, reason: v.r }) : api('POST', `/staff/${s.id}/entry`, { kind, amountMinor: v.m, currency: cur ? cur.value : d.currency, reason: v.r })), 'Сохранено');
    reload();
  }
  async function history1(s) {
    const x = await act(() => api('GET', `/staff/${s.id}/entries`)); if (!x) return;
    await modal((close) => [h('h2', {}, 'История: ' + s.name), x.entries.length ? h('div', { class: 'list' }, x.entries.map((e) => ledgerRow(e, async (en) => {
      const r = await askReason('Отменить запись', `${LEDGER[en.kind]} ${rub(Math.abs(en.amount), en.currency)} будет отменена и останется в истории зачёркнутой.`, { danger: true, okLabel: 'Отменить' });
      if (r && await act(() => api('POST', `/staff/entries/${en.id}/cancel`, { reason: r }), 'Отменено')) { close(true); reload(); }
    }))) : h('p', { class: 'muted' }, 'Записей пока нет'), h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Закрыть'))]);
  }
}
async function pgMyPay(el) {
  const d = await api('GET', '/staff/me');
  el.append(h('div', { class: 'grid' }, [['Оклад в месяц', rub(d.salary_minor, d.salary_currency)], ['К выплате', rubs(d.balance, 'amount')]].map(([k, v]) => h('div', { class: 'card stat money' }, h('b', {}, v), h('span', { class: 'muted' }, k)))));
  if (d.title || d.head) el.append(h('div', { class: 'card' }, h('b', {}, d.head ? 'Главный админ' : 'Должность'), h('div', { class: 'muted' }, d.title || 'Руководитель персонала')));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Начисления, штрафы и выплаты'), d.entries.length ? h('div', { class: 'list' }, d.entries.map((e) => ledgerRow(e))) : h('p', { class: 'muted' }, 'Записей пока нет')));
}

// ---- Чат команды: пишут админы; супер админ не участвует, но включает и выключает чат и может запретить писать ----
const BAN_FOR = [[60, '1 час'], [1440, '1 день'], [10080, '7 дней'], [43200, '30 дней'], [0, 'Навсегда']];
async function banMember(m) {
  const sel = h('select', {}, BAN_FOR.map(([v, t]) => h('option', { value: v }, t)));
  const why = h('textarea', { rows: 2, placeholder: 'Причина (увидит в журнале)' });
  const v = await formModal('Запретить писать: ' + m.name, [field('Срок', sel), field('Причина', why)], 'Запретить', () => { if (why.value.trim().length < 3) throw new Error('Напишите причину'); return { min: +sel.value, r: why.value.trim() }; });
  if (!v) return false;
  return !!(await act(() => api('POST', `/staff/chat/${m.id}/ban`, { ...(v.min ? { minutes: v.min } : {}), reason: v.r }), 'Запрет установлен'));
}
const unbanMember = async (m) => !!(await act(() => api('POST', `/staff/chat/${m.id}/unban`, {}), 'Можно снова писать'));
async function membersCard(el, d) {
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Участники'), d.members.length ? h('div', { class: 'list' }, d.members.map((m) => h('div', { class: 'row sp' },
    h('span', {}, h('b', {}, m.name), h('div', { class: 'muted' }, (m.head ? 'Главный админ' : m.title || 'Админ') + (m.banned ? ' · ' + (m.until ? 'не пишет до ' + fmt(m.until) : 'не пишет навсегда') : ''))),
    m.can_manage ? (m.banned ? h('button', { class: 'btn sm', onclick: async () => { if (await unbanMember(m)) reload(); } }, 'Разрешить') : h('button', { class: 'btn sm danger', onclick: async () => { if (await banMember(m)) reload(); } }, 'Запретить писать')) : null))) : h('p', { class: 'muted' }, 'Пока нет админов')));
}
let chatTimer = null;
// Чаты: «Команда» — все админы и супер админ; «Главные админы» — супер админ и главные. Супер админ видит и пишет во все.
async function pgStaffChat(el) {
  clearInterval(chatTimer);
  const owner = own(state.me), boss = owner || !!state.me.head;
  const ch = boss && state.chatCh === 'heads' ? 'heads' : 'team';
  if (boss) el.append(chips([['team', 'Команда'], ['heads', 'Главные админы']], ch, (id) => { state.chatCh = id; reload(); }));
  if (owner && ch === 'team') {
    const on = state.me.staffChat;
    el.append(h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('span', {}, h('b', {}, on ? 'Чат команды включён' : 'Чат команды выключен'), h('div', { class: 'muted' }, on ? 'Пишут все админы. Вы видите все сообщения и можете писать.' : 'Админы его не видят. Вы видите историю и можете писать.')),
      h('button', { class: 'btn fill ' + (on ? 'danger' : 'primary'), onclick: async () => { if (await act(() => api('PUT', '/staff/chat/settings', { enabled: !on }), on ? 'Чат выключен' : 'Чат включён')) { state.me.staffChat = !on; reload(); } } }, on ? 'Выключить' : 'Включить'))));
  }
  if (ch === 'heads') el.append(h('p', { class: 'muted', style: 'margin:0 0 8px' }, 'Чат супер админа и главных админов. Обычные админы его не видят.'));
  const box = h('div', { class: 'sc-list' }), input = h('textarea', { rows: 1, maxlength: 2000, placeholder: ch === 'heads' ? 'Сообщение главным админам' : 'Сообщение команде' }), send = h('button', { class: 'btn primary' }, 'Отправить');
  const banBar = h('div', { class: 'banner red', style: 'display:none' });
  const wrap = h('div', { class: 'card sc' }, banBar, box, h('div', { class: 'sc-form' }, input, send));
  el.append(wrap);
  let last = 0, polling = false, loaded = false;
  const msg = (m) => h('div', { class: 'sc-msg' + (m.mine ? ' mine' : '') + (m.owner ? ' owner' : '') }, m.mine ? null : avatarNode(m.avatar_v ? `${API}/avatar/${m.user_id}?v=${m.avatar_v}` : null, m.name),
    h('div', { class: 'sc-b' }, m.mine ? null : h('div', { class: 'sc-who' }, h('b', {}, m.name || 'Удалён'), m.owner ? null : m.head ? h('span', { class: 'status gold' }, 'Главный') : m.title ? h('span', { class: 'muted' }, m.title) : null),
      h('div', { class: 'sc-t', 'data-no-i18n': '' }, m.body), h('div', { class: 'sc-time' }, new Date(m.created_at).toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' }))));
  async function poll() {
    if (!wrap.isConnected) return clearInterval(chatTimer);
    if (polling) return;
    polling = true;
    let d; try { d = await api('GET', `/staff/chat?channel=${ch}${loaded ? '&after=' + last : ''}`); } catch { return; } finally { polling = false; }
    if (!wrap.isConnected) return;
    loaded = true;
    if (!d.enabled && !owner) { clearInterval(chatTimer); wrap.replaceChildren(h('p', { class: 'muted', style: 'margin:0' }, 'Чат команды выключен супер админом.')); return; }
    banBar.style.display = d.ban ? '' : 'none'; if (d.ban) banBar.textContent = d.ban.until ? `Вам запрещено писать до ${fmt(d.ban.until)}` : 'Вам запрещено писать в чат';
    input.disabled = send.disabled = !!d.ban;
    if (d.messages.length) {
      const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80 || !last;
      box.querySelector('.sc-empty')?.remove();
      box.append(...d.messages.map(msg)); last = d.messages.at(-1).id;
      if (near) box.scrollTop = box.scrollHeight;
    } else if (!last && !box.children.length) box.append(h('p', { class: 'muted sc-empty' }, 'Сообщений пока нет. Напишите первым.'));
  }
  const doSend = async () => {
    const t = input.value.trim(); if (!t) return;
    send.disabled = true;
    try { await api('POST', '/staff/chat', { body: t, channel: ch }); input.value = ''; fit(); hap('light'); await poll(); } catch (e) { toast(e.message); }
    send.disabled = false; input.focus();
  };
  send.onclick = doSend;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); } });
  const fit = () => { input.style.height = ''; input.style.height = Math.min(input.scrollHeight + 2, 140) + 'px'; input.classList.toggle('multi', input.scrollHeight > 52); };
  input.addEventListener('input', fit);
  await poll();
  chatTimer = setInterval(() => { if (document.visibilityState === 'visible') poll(); }, 3000);
  if (boss) membersCard(el, await api('GET', '/staff/chat/members'));
}

const REC_ST = { new: ['Новая', 'gold'], pending: ['Ожидает подтверждения', 'gold'], confirmed: ['Подтверждена', 'green'], arrived: ['Пациент прибыл', 'green'], started: ['Приём начат', 'green'], done: ['Приём завершён', ''], cancelled: ['Отменена', 'red'], no_show: ['Пациент не явился', ''] };
const REC_OPEN = ['new', 'pending', 'confirmed', 'arrived', 'started'];
/** Выбор времени из свободных окон врача: тех же, что видит пациент в приложении. src(): адрес запроса без from или null. */
function slotPicker(src) {
  const place = h('select', { style: 'display:none' }), day = h('select', {}), time = h('select', {}), hint = h('p', { class: 'muted', style: 'margin:6px 0 0' });
  let days = [], turn = 0;
  const dayName = (d) => new Date(d + 'T12:00:00').toLocaleDateString(LOC, { weekday: 'short', day: 'numeric', month: 'short' });
  const times = () => time.replaceChildren(...(days.find((d) => d.day === day.value)?.slots || []).map((s) => h('option', { value: s.at }, s.place ? `${s.t} · ${s.place}` : s.t)));
  const load = async (keep = false) => {
    const my = ++turn, u = src(); days = []; day.replaceChildren(); time.replaceChildren(); hint.textContent = '';
    if (!keep) { place.replaceChildren(); place.style.display = 'none'; }
    if (!u) return;
    try {
      const r = await api('GET', u + (keep && place.value ? '&clinic=' + place.value : '')); if (my !== turn) return;
      if (!keep && r.places.length > 1) { place.replaceChildren(...r.places.map((p) => h('option', { value: p.id }, p.name))); place.value = r.place; place.style.display = ''; }
      days = r.days; day.replaceChildren(...days.map((d) => h('option', { value: d.day }, dayName(d.day)))); times();
      if (!days.length) hint.textContent = 'Свободного времени на ближайший месяц нет.';
    } catch (e) { if (my === turn) hint.textContent = e.message; }
  };
  place.addEventListener('change', () => load(true)); day.addEventListener('change', times);
  return { load, get at() { return time.value; }, get clinic() { return place.style.display ? null : place.value; }, node: h('div', {}, place, h('div', { class: 'row two' }, day, time), hint, h('p', { class: 'muted', style: 'margin:6px 0 0' }, 'Время врача. Показаны только свободные окна.')) };
}
async function pgRecords(el) {
  const f = { chip: state.sub === 'waiting' ? 'waiting' : '', q: '' }, out = h('div');
  const CH = [['', 'Все'], ['waiting', 'Ждут подтверждения'], ['online', 'Онлайн'], ['offline', 'Очно'], ['cancelled', 'Отменённые'], ['done', 'Завершённые']];
  const load = async () => {
    const qs = new URLSearchParams(); if (f.q) qs.set('q', f.q); if (['online', 'offline'].includes(f.chip)) qs.set('kind', f.chip); else if (f.chip) qs.set('status', f.chip);
    const rows = await api('GET', '/records?' + qs);
    out.replaceChildren(rows.length ? h('div', { class: 'cards' }, rows.map((r) => h('div', { class: 'card rec' },
      h('div', { class: 'row sp' }, h('span', { class: 'rc-text' }, h('b', {}, r.doctor_name), h('small', {}, r.specialty || 'Врач')), pill(fmt(r.starts_at))),
      h('div', { class: 'row sp', style: 'margin-top:8px' }, h('span', { class: 'rc-text' }, h('b', {}, r.patient_name), h('small', {}, `Пациент · ${r.kind === 'online' ? 'онлайн' : 'очно'}${Number(r.price_minor) ? ' · ' + money(r.price_minor) : ''}`), r.clinic_name ? h('small', {}, 'Медцентр: ' + r.clinic_name) : null), pill(REC_ST[r.status][0], REC_ST[r.status][1])),
      REC_OPEN.includes(r.status) ? h('div', { class: 'row ' + (r.clinic_name ? '' : 'two') },
        r.clinic_name ? null : h('button', { class: 'btn', onclick: async () => { const t = slotPicker(() => `/records/slots?record=${r.id}`); t.load(); const v = await formModal('Перенести запись', [field('Новое время', t.node)], 'Далее', () => { if (!t.at) throw new Error('Укажите время'); return t.at; }); if (!v) return; const reason = await askReason('Перенос записи', 'Врач и пациент получат уведомление.'); if (reason) act(() => api('POST', `/records/${r.id}/reschedule`, { startsAt: v, reason }), 'Запись перенесена').then(load); } }, 'Изменить'),
        h('button', { class: 'btn fill', onclick: async () => { const reason = await askReason('Отмена записи', 'Запись будет отменена. Пациенту и врачу уйдёт уведомление.', { danger: true, okLabel: 'Отменить запись' }); if (reason) act(() => api('POST', `/records/${r.id}/cancel`, { reason }), 'Запись отменена').then(load); } }, 'Отменить')) : null))) : h('p', { class: 'muted' }, 'Записей нет'));
  };
  el.append(note('Здесь только факт приёма: кто, когда, тип и статус. Чаты, файлы и медданные панели недоступны.'));
  el.append(searchBox('ФИО, ID или почта', (v) => { f.q = v; load(); }));
  const bar = chips(CH, f.chip, (k) => { f.chip = k; bar.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('on', CH[i][0] === k)); load(); }); el.append(bar, out);
  el.append(h('button', { class: 'btn block', onclick: async () => {
    const pick = (role, label) => { const q = h('input', { type: 'search', placeholder: 'Поиск' }), sel = h('select', {}); const fill = async () => { const r = await api('GET', `/records/participants?role=${role}&q=${encodeURIComponent(q.value)}`); sel.replaceChildren(...r.map((x) => h('option', { value: x.id }, x.display_name))); sel.dispatchEvent(new Event('change')); }; q.addEventListener('input', fill); fill(); return { q, sel }; };
    const d = pick('doctor', 'Врач'), p = pick('patient', 'Пациент'), when = slotPicker(() => (d.sel.value ? `/records/slots?doctor=${d.sel.value}` : null)), kind = h('select', {}, [['online', 'Онлайн'], ['offline', 'Очно']].map(([v, t]) => h('option', { value: v }, t))), svc = h('input', { type: 'text', maxlength: 120, placeholder: 'Услуга' }), price = h('input', { type: 'number', min: 0, step: '0.01', placeholder: 'Цена' });
    d.sel.addEventListener('change', () => when.load());
    const v = await formModal('Создать запись', [field('Врач', h('div', {}, d.q, d.sel)), field('Пациент', h('div', {}, p.q, p.sel)), field('Время', when.node), field('Тип', kind), field('Услуга', svc), field('Цена, ₽', price)], 'Далее', () => { if (!d.sel.value || !p.sel.value || !when.at) throw new Error('Заполните врача, пациента и время'); return { doctorId: d.sel.value, patientId: p.sel.value, ...(when.clinic ? { clinicId: when.clinic } : {}), startsAt: when.at, kind: kind.value, service: svc.value.trim(), priceMinor: Math.round(Number(price.value || 0) * 100) }; });
    if (!v) return; const reason = await askReason('Создание записи', 'Врач, пациент и медцентр получат уведомление.'); if (reason) act(() => api('POST', '/records', { ...v, reason }), 'Запись создана').then(load);
  } }, '+ Создать запись'));
  load();
}

async function pgLicenses(el) {
  const f = { s: '', q: '' }, out = h('div');
  const CH = [['', 'Все'], ['valid', 'Действующие'], ['expired', 'Истёкшие'], ['pending', 'На модерации'], ['rejected', 'Отклонённые']];
  const ST = { valid: ['Действует', 'green'], expired: ['Истёк', 'red'], pending: ['На модерации', 'gold'], rejected: ['Отклонён', 'red'] };
  const load = async () => {
    const rows = await api('GET', `/licenses?q=${encodeURIComponent(f.q)}${f.s ? '&status=' + f.s : ''}`);
    out.replaceChildren(rows.length ? h('div', { class: 'cards' }, rows.map((l) => h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('b', {}, l.holder_name), pill(ST[l.status][0], ST[l.status][1])), h('div', { class: 'muted' }, l.doc_type), h('div', { class: 'row sp' }, h('span', {}, '№ ' + l.number), h('span', { class: 'muted' }, l.valid_until ? 'До ' + new Date(l.valid_until).toLocaleDateString(LOC) : 'Бессрочно')),
      l.status === 'pending' ? h('div', { class: 'row two' }, h('button', { class: 'btn primary', onclick: async () => { const r = await askReason('Одобрить документ', l.holder_name); if (r) act(() => api('POST', `/licenses/${l.id}/review`, { decision: 'approve', reason: r }), 'Одобрено').then(load); } }, 'Одобрить'), h('button', { class: 'btn', onclick: async () => { const r = await askReason('Отклонить документ', l.holder_name, { danger: true, okLabel: 'Отклонить' }); if (r) act(() => api('POST', `/licenses/${l.id}/review`, { decision: 'reject', reason: r }), 'Отклонено').then(load); } }, 'Отклонить')) : null))) : h('p', { class: 'muted' }, 'Документов нет'));
  };
  el.append(note('Хранятся только реквизиты документа: владелец, тип, номер и срок. Сканы и файлы не хранятся.'));
  el.append(searchBox('ФИО, ID или почта', (v) => { f.q = v; load(); }));
  const bar = chips(CH, f.s, (k) => { f.s = k; bar.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('on', CH[i][0] === k)); load(); }); el.append(bar, out);
  el.append(h('button', { class: 'btn block', onclick: async () => {
    const holder = h('input', { type: 'text', maxlength: 120, placeholder: 'Врач или организация' }), type = h('input', { type: 'text', maxlength: 80, placeholder: 'Медицинская лицензия' }), num = h('input', { type: 'text', maxlength: 60, placeholder: '123456789' }), till = h('input', { type: 'date' });
    const v = await formModal('Добавить документ', [field('Владелец', holder), field('Тип документа', type), field('Номер', num), field('Действует до', till)], 'Добавить', () => { if (holder.value.trim().length < 2 || type.value.trim().length < 2 || !num.value.trim()) throw new Error('Заполните владельца, тип и номер'); return { holderName: holder.value.trim(), docType: type.value.trim(), number: num.value.trim(), validUntil: till.value || undefined }; });
    if (v) act(() => api('POST', '/licenses', v), 'Документ добавлен').then(load);
  } }, '+ Добавить документ'));
  load();
}

async function pgTariffs(el) {
  let chip = '';
  const out = h('div');
  const data = await api('GET', '/tariffs');
  const KIND = { online: 'Онлайн', offline: 'Очно', other: 'Другое' };
  const draw = () => {
    out.replaceChildren();
    const ts = data.tariffs.filter((t) => chip !== 'active' || t.active), ps = data.promos.filter((p) => chip !== 'active' || p.active);
    if (chip !== 'promo') {
      out.append(block('Тарифы', { desc: 'Цены услуг и комиссия платформы.', actions: [btnP('+ Новый тариф', () => tariffForm())] }, ts.length ? h('div', { class: 'cards' }, ts.map((t) => h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('b', {}, t.name), h('b', {}, money(Number(t.price_minor), t.currency))), h('div', { class: 'row sp muted' }, h('span', {}, `${KIND[t.kind]} · ${t.duration_min} мин`), h('span', {}, `Комиссия ${t.commission_pct}%${t.vat_pct ? ', НДС ' + t.vat_pct + '%' : ''}`)),
        h('div', { class: 'muted' }, 'Врачу: ' + money(t.payout.doctor, t.currency), t.active ? '' : ' · отключён'),
        h('div', { class: 'row two' }, h('button', { class: 'btn', onclick: () => tariffForm(t) }, 'Редактировать'), h('button', { class: 'btn', onclick: async () => { const r = await askReason('В архив', 'Тариф исчезнет из списка. История сохранится.', { danger: true, okLabel: 'В архив' }); if (r) act(() => api('POST', `/tariffs/${t.id}/archive`, { reason: r }), 'В архиве').then(reload); } }, 'В архив'))))) : h('p', { class: 'muted' }, 'Тарифов нет')));
    }
    if (chip !== 'tariff') {
      out.append(block('Акции', { desc: 'Скидки и промокоды.', actions: [btnP('+ Новая акция', () => promoForm())] }, ps.length ? h('div', { class: 'cards' }, ps.map((p) => h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('b', {}, p.title), pill(p.active ? 'Активна' : 'Выключена', p.active ? 'green' : '')), h('div', { class: 'muted' }, `${p.code ? 'Промокод: ' + p.code + ' · ' : ''}−${p.discount_pct}%${p.valid_until ? ' · до ' + new Date(p.valid_until).toLocaleDateString(LOC) : ''}`), h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => promoForm(p) }, 'Редактировать'))))) : h('p', { class: 'muted' }, 'Акций нет')));
    }
  };
  const CH = [['', 'Все'], ['tariff', 'Только тарифы'], ['promo', 'Только акции'], ['active', 'Активные']];
  const bar = chips(CH, chip, (k) => { chip = k; bar.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('on', CH[i][0] === k)); draw(); });
  el.append(bar, out); draw();

  async function tariffForm(t) {
    const name = h('input', { type: 'text', maxlength: 80, value: t?.name || '', placeholder: 'Например, Первичный приём' });
    const kind = h('select', {}, Object.entries(KIND).map(([v, l]) => h('option', { value: v, selected: t?.kind === v }, l)));
    const dur = h('input', { type: 'number', min: 5, max: 600, value: t?.duration_min ?? 30 });
    const price = h('input', { type: 'number', min: 0, step: '0.01', value: t ? Number(t.price_minor) / 100 : '' });
    const cur = h('select', {}, ['RUB', 'AMD', 'USD', 'EUR'].map((c) => h('option', { value: c, selected: (t?.currency || 'RUB') === c }, c)));
    const com = h('input', { type: 'number', min: 0, max: 100, step: '0.1', value: t?.commission_pct ?? 15 }), vat = h('input', { type: 'number', min: 0, max: 100, step: '0.1', value: t?.vat_pct ?? 0 });
    const desc = h('input', { type: 'text', maxlength: 500, value: t?.description || '' }), lim = h('input', { type: 'text', maxlength: 500, value: t?.restrictions || '' });
    const active = h('input', { type: 'checkbox', checked: t ? t.active : true });
    const calc = h('div', { class: 'card calc' });
    const recalc = () => {
      const p = Math.round(Number(price.value || 0) * 100), c = Math.round(p * Number(com.value || 0) / 100), v = Math.round((p - c) * Number(vat.value || 0) / 100);
      calc.replaceChildren(h('b', {}, 'Расчёт выплаты врачу'), h('div', { class: 'muted' }, `${money(p, cur.value)} − комиссия ${money(c, cur.value)} − НДС ${money(v, cur.value)}`), h('div', {}, h('b', {}, '= ' + money(p - c - v, cur.value))), h('div', { class: 'muted' }, 'НДС считается от остатка после комиссии. Порядок налогов уточните у бухгалтера.'));
    };
    [price, com, vat, cur].forEach((i) => i.addEventListener('input', recalc)); recalc();
    const v = await formModal(t ? 'Редактировать тариф' : 'Новый тариф', [field('Название тарифа', name), field('Тип консультации', kind), field('Длительность, мин', dur), field('Цена', price), field('Валюта', cur), field('Комиссия, %', com), field('НДС, %', vat), h('label', { class: 'chk' }, active, 'Активен'), field('Описание', desc), field('Ограничения', lim), calc], 'Далее', () => {
      if (name.value.trim().length < 2) throw new Error('Укажите название'); if (price.value === '' || Number(price.value) < 0) throw new Error('Укажите цену');
      return { name: name.value.trim(), kind: kind.value, durationMin: Number(dur.value), priceMinor: Math.round(Number(price.value) * 100), currency: cur.value, commissionPct: Number(com.value), vatPct: Number(vat.value), description: desc.value.trim(), restrictions: lim.value.trim(), active: active.checked };
    });
    if (!v) return; const reason = await askReason(t ? 'Изменение тарифа' : 'Создание тарифа', 'Изменение цены или комиссии влияет на всех. Потребуется повторная проверка.'); if (!reason) return;
    await act(() => (t ? api('PUT', `/tariffs/${t.id}`, { ...v, reason }) : api('POST', '/tariffs', { ...v, reason })), 'Тариф сохранён'); reload();
  }
  async function promoForm(p) {
    const title = h('input', { type: 'text', maxlength: 120, value: p?.title || '', placeholder: '−10% на первичный приём' }), code = h('input', { type: 'text', maxlength: 30, value: p?.code || '', placeholder: 'MED2024 (необязательно)' });
    const pct = h('input', { type: 'number', min: 1, max: 100, step: '0.1', value: p?.discount_pct ?? 10 }), till = h('input', { type: 'date', value: p?.valid_until ? String(p.valid_until).slice(0, 10) : '' }), active = h('input', { type: 'checkbox', checked: p ? p.active : true });
    const v = await formModal(p ? 'Редактировать акцию' : 'Новая акция', [field('Название', title), field('Промокод', code), field('Скидка, %', pct), field('Действует до', till), h('label', { class: 'chk' }, active, 'Активна')], 'Далее', () => {
      if (title.value.trim().length < 2) throw new Error('Укажите название'); if (code.value && !/^[A-Za-z0-9_-]{3,30}$/.test(code.value)) throw new Error('Промокод: латиница и цифры, от 3 до 30 знаков');
      return { title: title.value.trim(), code: code.value.trim() || undefined, discountPct: Number(pct.value), validUntil: till.value || undefined, active: active.checked };
    });
    if (!v) return; const reason = await askReason('Сохранение акции', ''); if (!reason) return;
    await act(() => (p ? api('PUT', `/promos/${p.id}`, { ...v, reason }) : api('POST', '/promos', { ...v, reason })), 'Акция сохранена'); reload();
  }
}

async function pgStats(el) {
  let period = 'month';
  const out = h('div');
  const PCH = [['week', 'Неделя'], ['month', 'Месяц'], ['year', 'Год'], ['all', 'Всё время']];
  const load = async () => {
    const s = await api('GET', '/stats?period=' + period);
    const max = Math.max(1, ...s.popular.map((x) => x.n)), sMax = Math.max(1, ...s.series.map((x) => x.n));
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 300 80'); svg.setAttribute('class', 'spark');
    if (s.series.length > 1) { const pts = s.series.map((x, i) => `${(i / (s.series.length - 1)) * 300},${76 - (x.n / sMax) * 68}`).join(' '); const pl = document.createElementNS(ns, 'polyline'); pl.setAttribute('points', pts); pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', '#0D8AF7'); pl.setAttribute('stroke-width', '2'); svg.append(pl); }
    out.replaceChildren(
      h('div', { class: 'card' }, h('div', { class: 'muted' }, 'Общая выручка (завершённые приёмы)'), s.money.length ? s.money.map((x) => h('div', { class: 'big' }, rub(x.revenueMinor, x.currency))) : h('div', { class: 'big' }, rub(0, s.currency))),
      h('div', { class: 'grid st-grid' },
        h('div', { class: 'card' }, h('div', { class: 'muted' }, 'Количество консультаций'), h('div', { class: 'big' }, s.consultations), h('div', { class: 'row sp' }, h('span', {}, 'Онлайн'), h('b', {}, s.online)), h('div', { class: 'row sp' }, h('span', {}, 'Очно'), h('b', {}, s.offline))),
        h('div', { class: 'card' }, h('div', { class: 'muted' }, 'Активные пользователи'), [['doctor', 'Врачи'], ['patient', 'Пациенты'], ['clinic', 'Учреждения']].map(([k, t]) => h('div', { class: 'row sp', style: 'flex-wrap:nowrap' }, h('span', { style: 'min-width:0' }, t), h('b', {}, s.users[k] || 0)))),
        h('div', { class: 'card' }, h('div', { class: 'muted' }, 'Средний чек'), s.money.length ? s.money.map((x) => h('div', { class: 'big sum' }, rub(x.avgMinor, x.currency))) : h('div', { class: 'big sum' }, rub(0, s.currency)))),
      h('div', { class: 'card' }, h('h2', {}, 'Популярные специальности'), s.popular.length ? s.popular.map((x) => h('div', { class: 'barrow' }, h('span', {}, x.name), h('span', { class: 'bar' }, h('i', { style: `width:${Math.max(6, (x.n / max) * 100)}%` })), h('b', {}, x.n))) : h('p', { class: 'muted' }, 'Данных пока нет')),
      h('div', { class: 'card' }, h('h2', {}, 'Приёмы за 30 дней'), svg, s.series.length < 2 ? h('p', { class: 'muted' }, 'Недостаточно данных для графика') : null),
      h('button', { class: 'btn block', onclick: () => act(() => download('/stats/report', 'healkap-report.csv'), 'Отчёт скачан') }, 'Скачать отчёт'));
  };
  const bar = chips(PCH, period, (k) => { period = k; bar.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('on', PCH[i][0] === k)); load(); });
  el.append(note('Цифры сводные. Личные данные пациентов в статистике не показываются.'), bar, out); await load();
}

async function pgEmergency(el) {
  const s = await api('GET', '/settings');
  el.append(note('Эти действия видят все пользователи или закрывают доступ. Каждое требует причину и записывается в журнал.'));
  const item = (title, sub, body) => block(title, { desc: sub }, body);
  // Блокировка (режим обслуживания) — в «Настройках» → «Режим обслуживания»; здесь только аварийное отключение и откат.
  const off = s.platform?.enabled === false;
  el.append(item('Отключение платформы', off ? 'Сейчас отключена: приложение и публичные страницы закрыты, обычные админы не работают. Эта панель остаётся доступной.' : 'Закрывает приложение и публичные страницы врачей и клиник, останавливает работу админов. Строже, чем режим обслуживания. Эта панель остаётся доступной.',
    off ? h('button', { class: 'btn primary', onclick: () => act(() => api('POST', '/settings/platform/enable', {}), 'Платформа снова работает').then(reload) }, 'Включить платформу')
      : h('button', { class: 'btn danger', onclick: async () => {
        const msg = h('textarea', { rows: 2, maxlength: 500, placeholder: 'Что увидят пользователи (необязательно)' });
        const m = await formModal('Отключить платформу', [h('p', { class: 'muted' }, 'Все пользователи потеряют доступ. Нужна повторная проверка ключом.'), field('Сообщение для пользователей', msg)], 'Дальше', () => ({ message: msg.value.trim() }));
        if (!m) return;
        const r = await askReason('Отключить платформу', 'Включить обратно можно в любой момент.', { danger: true, okLabel: 'Отключить' });
        if (r) act(() => api('POST', '/settings/platform/disable', { confirm: true, reason: r, message: m.message }), 'Платформа отключена').then(reload);
      } }, 'Отключить платформу')));
  // Откат настроек
  const at = h('input', { type: 'datetime-local' }), prev = h('div');
  el.append(item('Откат настроек на дату', 'Возвращает фон, отключённые функции и режим обслуживания к состоянию на выбранный момент. Данные пользователей, записи и журнал не затрагиваются.', h('div', {}, at, h('div', { class: 'row', style: 'margin-top:8px' },
    h('button', { class: 'btn', onclick: () => act(async () => {
      if (!at.value) throw new Error('Выберите дату и время');
      const p = await api('GET', '/emergency/rollback/preview?at=' + encodeURIComponent(new Date(at.value).toISOString()));
      prev.replaceChildren(p.changes.length ? h('div', { class: 'card' }, p.changes.map((c) => h('div', {}, h('b', {}, c.key), h('div', { class: 'muted' }, h('code', {}, JSON.stringify(c.from)), ' → ', h('code', {}, JSON.stringify(c.to)))))) : h('p', { class: 'muted' }, 'С этого момента настройки не менялись'));
      if (p.excluded?.length) prev.append(h('p', { class: 'muted' }, h('span', {}, 'Не входят в экстренный откат:'), ' ', p.excluded.map(k => h('code', {}, k)).reduce((a, x, i) => i ? [...a, ', ', x] : [x], [])));
    }) }, 'Показать изменения'),
    h('button', { class: 'btn danger', onclick: async () => { if (!at.value) return toast('Выберите дату и время'); const r = await askReason('Откат настроек', 'Настройки вернутся к состоянию на ' + at.value.replace('T', ' ') + '. Нужна повторная проверка.', { danger: true, okLabel: 'Откатить' }); if (r) act(() => api('POST', '/emergency/rollback', { at: new Date(at.value).toISOString(), confirm: true, reason: r }), 'Настройки возвращены').then(reload); } }, 'Откатить')), prev)));
  const log = await api('GET', '/emergency/log');
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Журнал экстренных действий'), log.length ? h('div', { class: 'list' }, log.map((r) => evRow(r, null, 'ev-in'))) : h('p', { class: 'muted' }, 'Записей нет')));
  evBack('emergency');
}

// Заявки на удаление аккаунта: статус на карточке; кнопка перехода и пояснение в окне с причиной.
const DEL_ST = { received: 'Новая', verifying: 'На проверке', approved: 'Одобрена', rejected: 'Отклонена', executed: 'Исполнена' };
const DEL_ACT = {
  verifying: ['На проверку', 'Заявка перейдёт в статус «На проверке».'],
  approved: ['Одобрить', 'Аккаунт сразу перестанет работать. 30 дней его можно восстановить в разделе «Аккаунты», затем данные сотрутся.'],
  rejected: ['Отклонить', 'Заявка закроется, аккаунт останется. Человек сможет подать новую.'],
  executed: ['Удалить аккаунт', 'Аккаунт сразу перестанет работать. 30 дней его можно восстановить в разделе «Аккаунты», затем данные сотрутся.'],
};
async function pgModeration(el) {
  const owner = state.me.role === 'superadmin', has = (p) => owner || state.me.permissions.includes(p);
  const tabs = [['registrations', 'Регистрации', 'verify_review'], ['changes', 'Изменения данных', 'verify_review'], ['diplomas', 'Дипломы', 'verify_review'], ['workplaces', 'Место работы', 'verify_review'], ['posts', 'Посты', 'moderate'], ['market', 'HealMarket', 'moderate'], ['reviews', 'Отзывы', 'moderate'], ['complaints', 'Жалобы', 'complaints'], ['profiles', 'Профили', 'verify_review'], ['deletion', 'Удаление данных', null]].filter(([, , p]) => (p ? has(p) : owner));
  if (!tabs.length) { el.append(h('p', { class: 'muted' }, 'У вас нет прав модерации.')); return; }
  state.sub = tabs.find((t) => t[0] === state.sub) ? state.sub : tabs[0][0];
  el.append(h('div', { class: 'tabsub' }, tabs.map(([id, t]) => h('button', { class: 'chip ' + (state.sub === id ? 'on' : ''), onclick: () => { state.sub = id; reload(); } }, t))));
  if (state.sub === 'registrations') {
    const rows = await api('GET', '/registrations?status=pending');
    el.append(note('Врачи, которые зарегистрировались сами. Пока заявка не одобрена, пациенты врача не видят. Проверьте данные и лицензию.'));
    const line = (k, v) => (v || v === 0 ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, k), h('span', {}, String(v))) : null);
    el.append(rows.length ? h('div', { class: 'list reg-list' }, rows.map((r) => {
      const d = r.data || {};
      return h('div', { class: 'card reg-card' },
        h('div', { class: 'mod-head' }, h('span', { class: 'mh-in' }, h('span', { class: 'avatar' }, initial(d.name)), h('span', { style: 'min-width:0' }, h('b', { style: 'display:block;overflow-wrap:anywhere' }, d.name || 'Без имени'), h('small', { class: 'muted' }, ROLE_RU[r.role], ' · ', fmt(r.created_at)))), pill('На модерации', 'gold')),
        h('div', { class: 'reg-lines' },
          line('Логин', r.login), line('Город', d.city), line('Телефон', d.phone), line('Почта', d.email),
          r.role === 'doctor' ? line('Специальность', d.specialty) : line('Адрес', d.address),
          r.role === 'doctor' ? line('Стаж, лет', d.experience) : line('Контактное лицо', d.contact),
          line('Лицензия', d.license), line('О себе', d.about)),
        h('div', { class: 'row two' },
          h('button', { class: 'btn primary', onclick: async () => { const ok = await confirmModal('Одобрить регистрацию?', `${d.name || ''} сможет принимать пациентов в HealKap.`, 'Одобрить').catch(() => null); if (ok) act(() => api('POST', `/registrations/${r.id}/approve`, { version: r.version }), 'Регистрация одобрена').then(reload); } }, 'Одобрить'),
          h('button', { class: 'btn', onclick: async () => { const reason = await askReason('Отклонить регистрацию', 'Причину человек увидит в приложении.', { danger: true, okLabel: 'Отклонить' }); if (reason) act(() => api('POST', `/registrations/${r.id}/reject`, { reason, version: r.version }), 'Регистрация отклонена').then(reload); } }, 'Отклонить')));
    })) : h('p', { class: 'muted' }, 'Новых заявок нет'));
  } else if (state.sub === 'changes') {
    // Врач или медцентр сменил имя, город, телефон, почту, специальности или фото: изменения вступят в силу только после одобрения.
    const rows = await api('GET', '/profile-changes');
    el.append(note('Пациенты, врачи и медцентры меняют данные и фото только через проверку. Пока заявка не одобрена, везде остаются прежние данные. Дату рождения сами люди изменить не могут.'));
    const line = (k, from, to) => (to ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, k), h('span', {}, from ? h('s', { class: 'muted' }, from) : null, from ? ' → ' : '', h('b', {}, to))) : null);
    el.append(rows.length ? h('div', { class: 'list reg-list' }, rows.map((r) => {
      const d = r.data || {};
      return h('div', { class: 'card reg-card' },
        h('div', { class: 'row', style: 'gap:10px;flex-wrap:nowrap' }, accAvatar(can(state.me, 'accounts') && r.avatar, r.display_name), h('span', {}, h('b', {}, r.display_name || 'Без имени'), h('div', { class: 'muted' }, (ROLE_RU[r.role] || 'Аккаунт') + ' · @' + (r.login || '') + ' · ' + fmt(r.created_at)))),
        h('div', { class: 'reg-lines' }, line('Логин', r.login, d.login), line('Имя', r.display_name, d.name), line('Город', r.city, d.city), line('Пол', r.sex, d.sex), line('Телефон', '', d.phone), line('Почта', '', d.email),
          Array.isArray(d.specialties) ? line('Специальности', (r.specialties || []).join(', '), d.specialties.map((x, i) => i ? x : x + ' (основная)').join(', ')) : null,
          ...(d.page ? (() => {
            const now = r.page_now || {}, L = { bio: 'Описание', experienceYears: 'Стаж, лет', address: 'Адрес', publicPhone: 'Телефон для пациентов', hours: 'График', languages: 'Языки', services: 'Услуги' };
            const txt = (k, v) => (v == null ? '' : k === 'languages' ? v.join(', ') : k === 'services' ? v.map((c) => c.title + ': ' + c.items.map((i) => i.name + svcPrice(i) + svcMore(i)).join(', ')).join('; ') : String(v));
            return Object.entries(d.page).map(([k, v]) => line(L[k] || k, txt(k, now[k]), txt(k, v) || '(пусто)'));
          })() : []),
          r.remove_photo ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Фото'), h('b', {}, 'убрать фото')) : null),
        r.has_photo ? h('div', { style: 'margin:8px 0' }, h('span', { class: 'muted' }, 'Новое фото'), h('img', { src: `${BASE}/api/panel/profile-changes/${r.id}/photo?v=${r.version}`, alt: 'Новое фото', style: 'display:block;width:120px;height:120px;object-fit:cover;border-radius:50%;margin-top:6px' })) : null,
        h('div', { class: 'row two' },
          h('button', { class: 'btn primary', onclick: async () => { const ok = await confirmModal('Одобрить изменения?', `Данные «${r.display_name || ''}» изменятся в приложении и на странице.`, 'Одобрить').catch(() => null); if (ok) act(() => api('POST', `/profile-changes/${r.id}/approve`, { version: r.version }), 'Изменения одобрены').then(reload); } }, 'Одобрить'),
          h('button', { class: 'btn', onclick: async () => { const reason = await askReason('Отклонить изменения', 'Причину человек увидит в приложении.', { danger: true, okLabel: 'Отклонить' }); if (reason) act(() => api('POST', `/profile-changes/${r.id}/reject`, { version: r.version, reason }), 'Изменения отклонены').then(reload); } }, 'Отклонить')),
        r.open && r.role !== 'clinic' && can(state.me, 'accounts') ? h('button', { class: 'btn block danger', style: 'margin-top:8px', onclick: () => setAccess({ id: r.user_id }, true).then((ok) => ok && reload()) }, 'Закрыть доступ') : null);
    })) : h('p', { class: 'muted' }, 'Заявок на изменение данных нет'));
  } else if (state.sub === 'diplomas') {
    // Дипломы и сертификаты, которые врачи и медцентры загрузили сами: одобренный появляется на их странице вместе с фото.
    const rows = await api('GET', '/diplomas');
    el.append(note('Врачи и медцентры сами загружают фото дипломов и сертификатов. Сверьте фото с названием, местом и годом: одобренный диплом пациенты увидят на странице врача.'));
    el.append(rows.length ? h('div', { class: 'list reg-list' }, rows.map((r) => {
      const file = `${BASE}/api/panel/diplomas/${r.id}/file`, pdf = r.mime === 'application/pdf';
      return h('div', { class: 'card reg-card' },
        h('div', { class: 'row', style: 'gap:10px;flex-wrap:nowrap' }, accAvatar(can(state.me, 'accounts') && r.avatar, r.display_name),
          h('span', {}, h('b', {}, r.display_name || 'Без имени'), h('div', { class: 'muted' }, [r.org ? orgRu(r.org) : (r.specialty || 'Врач'), r.login ? '@' + r.login : '', fmt(r.created_at)].filter(Boolean).join(' · ')))),
        h('div', { class: 'reg-lines' },
          h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Название'), h('b', {}, r.title)),
          r.place ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Где выдан'), h('b', {}, r.place)) : null,
          r.year ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Год'), h('b', {}, String(r.year))) : null),
        pdf ? h('a', { class: 'btn', href: file, target: '_blank', rel: 'noopener', style: 'margin:8px 0' }, 'Открыть PDF')
          : h('a', { href: file, target: '_blank', rel: 'noopener' }, h('img', { src: file, alt: r.title, style: 'display:block;max-width:100%;max-height:420px;object-fit:contain;border-radius:12px;margin:8px 0' })),
        h('div', { class: 'row two' },
          h('button', { class: 'btn primary', onclick: async () => { const ok = await confirmModal('Одобрить диплом?', `«${r.title}» появится на странице «${r.display_name || ''}».`, 'Одобрить').catch(() => null); if (ok) act(() => api('POST', `/diplomas/${r.id}/approve`, {}), 'Диплом одобрен').then(reload); } }, 'Одобрить'),
          h('button', { class: 'btn', onclick: async () => { const reason = await askReason('Отклонить диплом', 'Причину врач увидит в приложении.', { danger: true, okLabel: 'Отклонить' }); if (reason) act(() => api('POST', `/diplomas/${r.id}/reject`, { reason }), 'Диплом отклонён').then(reload); } }, 'Отклонить')));
    })) : h('p', { class: 'muted' }, 'Новых дипломов на проверку нет'));
  } else if (state.sub === 'market') {
    // Товары и чекапы врачей и медцентров: новые и изменённые ждут проверки; опубликованные можно снять с причиной.
    const F = [['queue', 'На проверке'], ['published', 'В продаже'], ['rejected', 'Отклонённые'], ['blocked', 'Заблокированные']];
    state.mk = F.find((f) => f[0] === state.mk) ? state.mk : 'queue';
    const d = await api('GET', '/market?status=' + state.mk);
    el.append(h('div', { class: 'tabsub' }, F.map(([id, t]) => h('button', { class: 'chip ' + (state.mk === id ? 'on' : ''), onclick: () => { state.mk = id; reload(); } }, t))));
    el.append(h('details', { class: 'banner' }, h('summary', {}, 'Правила публикации: по ним проверяйте товар'), h('ol', {}, d.rules.map((r) => h('li', {}, r)))));
    const rub = (n, cur) => (n == null ? '' : cash(n, cur));
    const photo = (id) => h('img', { src: `${BASE}/api/panel/market/photo/${id}`, alt: 'Фото товара', class: 'mk-ph' });
    const line = (k, v) => (v || v === 0 ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, k), h('span', {}, String(v))) : null);
    const diff = (k, a, b) => (String(a ?? '') !== String(b ?? '') ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, k), h('span', {}, a ? h('s', { class: 'muted' }, String(a)) : null, a ? ' → ' : '', h('b', {}, String(b ?? 'пусто')))) : null);
    const ship = (x) => (x.kind === 'checkup' ? 'проходится у продавца' : [x.delivery ? 'доставка' : '', x.pickup ? 'самовывоз' : ''].filter(Boolean).join(', '));
    const ST = { pending: ['Новый, на проверке', 'gold'], published: ['В продаже', 'green'], rejected: ['Не прошёл проверку', 'red'], blocked: ['Заблокирован', 'red'] };
    el.append(d.items.length ? h('div', { class: 'list reg-list' }, d.items.map((p) => {
      const dr = p.draft, [st, cl] = dr ? ['Изменения на проверке', 'gold'] : ST[p.status];
      return h('div', { class: 'card reg-card' },
        h('div', { class: 'row sp', style: 'flex-wrap:nowrap;gap:10px' },
          h('span', { style: 'min-width:0' }, h('b', { style: 'display:block;overflow-wrap:anywhere' }, p.title), h('small', { class: 'muted' }, (p.sellerOrg ? orgRu(p.sellerOrg) : 'Врач') + ' · ' + (p.seller.name || '') + (p.seller.login ? ' · @' + p.seller.login : '') + ' · ' + fmt(p.submittedAt))),
          pill(st, cl)),
        !p.sellerCan || p.sellerStatus !== 'active' ? h('div', { class: 'banner' }, 'У продавца сейчас нет права публикации (тариф или блокировка), поэтому товар не виден покупателям, пока право не вернётся.') : null,
        p.complaints ? h('div', { class: 'banner' }, `Открытых жалоб на товар: ${p.complaints}, см. «Жалобы».`) : null,
        h('div', { class: 'mk-phs' }, p.photos.map(photo)),
        h('div', { class: 'reg-lines' }, line('Тип', p.kind === 'checkup' ? 'Чекап' : 'Товар'), line('Категория', p.category), line('Цена', rub(p.price, p.currency) + (p.oldPrice ? ` (было ${rub(p.oldPrice, p.currency)})` : '')),
          line('Получение', ship(p)), line('Наличие', p.inStock ? 'есть' : 'нет'), line('Описание', p.descr), p.specs.length ? line('Характеристики', p.specs.map(([a, b]) => `${a}: ${b}`).join('; ')) : null,
          p.note ? line(p.status === 'published' ? 'Прошлый отказ' : 'Причина', p.note) : null),
        dr ? h('div', { class: 'card', style: 'margin-top:8px' }, h('b', {}, 'Изменения продавца'),
          h('div', { class: 'reg-lines' }, diff('Название', p.title, dr.title), diff('Категория', p.category, dr.category), diff('Цена', rub(p.price, p.currency), rub(dr.price, dr.currency)), diff('Старая цена', rub(p.oldPrice, p.currency), rub(dr.old_price, dr.currency)),
            diff('Описание', p.descr, dr.descr), diff('Характеристики', p.specs.map(([a, b]) => `${a}: ${b}`).join('; '), (dr.specs || []).map(([a, b]) => `${a}: ${b}`).join('; ')), diff('Наличие', p.inStock ? 'есть' : 'нет', dr.in_stock ? 'есть' : 'нет'), diff('Получение', ship(p), ship({ ...dr, kind: dr.kind }))),
          JSON.stringify(dr.photos) !== JSON.stringify(p.photos) ? h('div', {}, h('div', { class: 'muted' }, 'Фото после изменений'), h('div', { class: 'mk-phs' }, dr.photos.map(photo))) : null) : null,
        h('div', { class: 'row two' },
          state.mk === 'queue' ? [
            h('button', { class: 'btn primary', onclick: async () => { const ok = await confirmModal(dr ? 'Одобрить изменения?' : 'Опубликовать товар?', dr ? 'Покупатели увидят новую версию.' : `«${p.title}» появится в HealMarket.`, 'Одобрить').catch(() => null); if (ok) act(() => api('POST', `/market/${p.id}/approve`, { version: p.version }), dr ? 'Изменения одобрены' : 'Товар опубликован').then(reload); } }, 'Одобрить'),
            h('button', { class: 'btn', onclick: async () => { const reason = await askReason(dr ? 'Отклонить изменения' : 'Отклонить товар', 'Причину продавец увидит в приложении. ' + (dr ? 'Останется прежняя версия.' : 'Он сможет исправить и отправить снова.'), { danger: true, okLabel: 'Отклонить' }); if (reason) act(() => api('POST', `/market/${p.id}/reject`, { version: p.version, reason }), 'Отклонено').then(reload); } }, 'Отклонить')]
          : p.status === 'published' ? h('button', { class: 'btn', onclick: async () => { const reason = await askReason('Заблокировать товар', 'Товар пропадёт из витрины. Продавец увидит причину и сможет исправить товар, и он снова уйдёт на проверку.', { danger: true, okLabel: 'Заблокировать' }); if (reason) act(() => api('POST', `/market/${p.id}/block`, { reason }), 'Товар заблокирован').then(reload); } }, 'Заблокировать')
          : p.status === 'blocked' ? h('button', { class: 'btn', onclick: async () => { const reason = await askReason('Снять блокировку', 'Товар вернётся в витрину в прежнем виде.', { okLabel: 'Снять блокировку' }); if (reason) act(() => api('POST', `/market/${p.id}/unblock`, { version: p.version, reason }), 'Блокировка снята').then(reload); } }, 'Снять блокировку') : null),
        staffOk(state.me) ? h('div', { class: 'row', style: 'margin-top:8px' }, btnD('Удалить', async () => { const reason = await askReason('Удалить товар навсегда', `«${p.title}» исчезнет из HealMarket, корзин и избранного и не восстановится. Заказы сохранятся. Продавец увидит причину.`, { danger: true, okLabel: 'Удалить' }); if (reason) act(() => api('POST', `/market/${p.id}/delete`, { reason, confirm: true }), 'Товар удалён').then(reload); })) : null);
    })) : h('p', { class: 'muted' }, state.mk === 'queue' ? 'Товаров на проверке нет' : 'Пусто'));
  } else if (state.sub === 'posts') {
    // Посты врачей и медцентров: в ленту попадают только после одобрения; опубликованный можно снять с причиной.
    const F = [['pending', 'На проверке'], ['published', 'В ленте'], ['rejected', 'Отклонённые'], ['blocked', 'Снятые']];
    state.pst = F.find((f) => f[0] === state.pst) ? state.pst : 'pending';
    const rows = await api('GET', '/posts?status=' + state.pst);
    el.append(h('div', { class: 'tabsub' }, F.map(([id, t]) => h('button', { class: 'chip ' + (state.pst === id ? 'on' : ''), onclick: () => { state.pst = id; reload(); } }, t))));
    el.append(note('Проверьте, что в посте нет данных пациентов, рекламы рецептурных лекарств, обещаний гарантированного излечения и чужих фото. Кому доступны посты, задаёт тариф.'));
    const decide = (r, act_, title, text, ok, danger) => async () => { const reason = await askReason(title, text, { danger, okLabel: ok }); if (reason) act(() => api('POST', `/posts/${r.id}/${act_}`, { version: r.version, reason }), 'Готово').then(reload); };
    el.append(rows.length ? h('div', { class: 'list reg-list' }, rows.map((r) => h('div', { class: 'card reg-card' },
      h('div', { class: 'row sp', style: 'flex-wrap:nowrap;gap:10px' },
        h('span', { style: 'min-width:0' }, h('b', { style: 'display:block;overflow-wrap:anywhere' }, r.name || ''), h('small', { class: 'muted' }, (r.org ? orgRu(r.org) : 'Врач') + (r.login ? ' · @' + r.login : '') + ' · ' + fmt(r.publishedAt || r.submittedAt))),
        pill(F.find((f) => f[0] === r.status)[1], r.status === 'published' ? 'green' : r.status === 'pending' ? 'gold' : 'red')),
      !r.active || (r.status === 'pending' && !r.plan) ? h('div', { class: 'banner' }, r.active ? 'Посты в ленте не входят в тариф автора: одобрить нельзя, пока тариф не сменят.' : 'Автор сейчас не активен, поэтому его постов в ленте не видно.') : null,
      h('p', { style: 'white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0', 'data-no-i18n': '' }, r.body),
      h('div', { class: 'mk-phs' }, [...r.photos, ...r.media].map((id) => h('a', { href: `${BASE}/api/panel/posts/photo/${id}`, target: '_blank', rel: 'noopener' }, h('img', { src: `${BASE}/api/panel/posts/photo/${id}`, alt: 'Фото поста', class: 'mk-ph' })))),
      r.note ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Причина'), h('span', {}, r.note)) : null,
      h('div', { class: 'row two' },
        r.status === 'pending' ? [
          h('button', { class: 'btn primary', disabled: !r.plan || !r.active, onclick: async () => { const ok = await confirmModal('Опубликовать пост?', 'Он появится в общей ленте и на странице автора.', 'Опубликовать').catch(() => null); if (ok) act(() => api('POST', `/posts/${r.id}/approve`, { version: r.version }), 'Опубликовано').then(reload); } }, 'Одобрить'),
          h('button', { class: 'btn', onclick: decide(r, 'reject', 'Отклонить пост', 'Причину увидит автор. Он сможет исправить пост и отправить его снова.', 'Отклонить', true) }, 'Отклонить')]
          : r.status === 'published' ? h('button', { class: 'btn', onclick: decide(r, 'block', 'Снять пост', 'Пост пропадёт из ленты, автор увидит причину.', 'Снять', true) }, 'Снять с публикации')
          : r.status === 'blocked' ? h('button', { class: 'btn', onclick: decide(r, 'unblock', 'Вернуть пост', 'Пост снова появится в ленте.', 'Вернуть', false) }, 'Вернуть в ленту') : null)))) : h('p', { class: 'muted' }, state.pst === 'pending' ? 'Постов на проверке нет' : 'Пусто'));
  } else if (state.sub === 'workplaces') {
    // Врач и медцентр уже согласились друг с другом; модератор проверяет достоверность (например, звонком в медцентр).
    const rows = await api('GET', '/workplaces');
    el.append(note('Врач указал медцентр местом работы (или медцентр пригласил врача), и вторая сторона уже подтвердила. Проверьте, что врач действительно работает там. После одобрения он появится на странице медцентра.'));
    el.append(rows.length ? h('div', { class: 'list reg-list' }, rows.map((r) => h('div', { class: 'card reg-card' },
      h('div', { class: 'reg-lines' },
        h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Врач'), h('b', {}, r.doctor_name, r.doctor_specialty ? ' · ' + r.doctor_specialty : '', r.doctor_verified ? ' ✓' : '')),
        h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Медцентр'), h('b', {}, r.clinic_name, r.clinic_city ? ', ' + r.clinic_city : '', r.clinic_verified ? ' ✓' : '')),
        r.clinic_address ? h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Адрес'), h('span', {}, r.clinic_address)) : null,
        h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, 'Как было'), h('span', {}, r.initiated_by === 'doctor' ? 'Врач указал медцентр, медцентр подтвердил' : 'Медцентр пригласил, врач подтвердил', ' · ', fmt(r.responded_at || r.created_at)))),
      h('div', { class: 'row two' },
        h('button', { class: 'btn primary', onclick: () => act(() => api('POST', `/workplaces/${r.id}/approve`, {}), 'Место работы подтверждено').then(reload) }, 'Одобрить'),
        h('button', { class: 'btn', onclick: async () => { const reason = await askReason('Отклонить', 'Причину увидят врач и медцентр.', { danger: true, okLabel: 'Отклонить' }); if (reason) act(() => api('POST', `/workplaces/${r.id}/reject`, { reason }), 'Отклонено').then(reload); } }, 'Отклонить'))))) : h('p', { class: 'muted' }, 'Заявок нет'));
  } else if (state.sub === 'reviews') {
    // Отзывы пишут только по окончании приёма или заказа. Модератор публикует или отклоняет; удалить может только супер админ.
    const st = state.revSt || 'pending';
    el.append(h('div', { class: 'tabsub' }, [['pending', 'На проверке'], ['published', 'Опубликованные'], ['rejected', 'Отклонённые']].map(([k, l]) =>
      h('button', { class: 'chip ' + (st === k ? 'on' : ''), onclick: () => { state.revSt = k; reload(); } }, l))));
    el.append(note('Отзыв оставляют после приёма или выполненного заказа: звёзды и текст обязательны. Отзывы о приёме вне платформы приходят с документами о приёме: проверьте их перед публикацией. Документы видны только в панели, публично их нет. Отклонённый отзыв человек напишет заново. Удалить отзыв может только супер админ.'));
    const rows = await api('GET', '/reviews?status=' + st);
    // Отзыв о приёме вне платформы: документы о приёме видят модераторы и супер админ при проверке (каждый просмотр — в журнале).
    const rvDocs = (r) => {
      const box = h('div', { class: 'rv-docs' }, h('div', { class: 'muted' }, `Дата приёма: ${r.visit_date ? new Date(r.visit_date).toLocaleDateString(LOC, { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '') : 'не указана'} · документов: ${r.doc_count}`));
      api('GET', `/reviews/${r.id}/docs`).then((docs) => box.append(!docs.length ? h('div', { class: 'muted' }, 'Документы стёрты: срок хранения 24 месяца') : h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:6px' }, docs.map((d) =>
        h('button', { class: 'btn sm', onclick: () => act(() => viewDoc(d)) }, (d.mime === 'application/pdf' ? 'PDF · ' : 'Фото · ') + d.name))))).catch((e) => box.append(h('div', { class: 'muted' }, e.message)));
      return box;
    };
    const rvWhen = (t) => { const d = new Date(t); return d.toLocaleDateString(LOC, { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\s*г\.$/, '') + ' · ' + d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' }); };
    const viewDoc = async (d) => {
      if (d.mime === 'application/pdf') return download(`/reviews/docs/${d.id}`, d.name);
      const res = await fetch(API + `/reviews/docs/${d.id}`, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
      if (!res.ok) throw new Error('Не удалось открыть документ');
      const url = URL.createObjectURL(await res.blob());
      const shown = modal((close) => [h('div', { class: 'row sp doc-head' }, h('b', {}, d.name), h('button', { class: 'btn sm', onclick: () => close(null) }, 'Закрыть')),
        h('img', { src: url, class: 'rv-doc-view', alt: d.name })]);
      document.querySelector('body > .modal:last-of-type')?.classList.add('doc-modal');
      await shown;
      URL.revokeObjectURL(url);
    };
    const del = (r) => async () => {
      const reason = await askReason('Удалить отзыв навсегда', 'Отзыв исчезнет у всех и не восстановится. Действие попадёт в журнал.', { danger: true, okLabel: 'Удалить' });
      if (reason) act(() => api('POST', `/reviews/${r.id}/delete`, { reason, confirm: true }), 'Отзыв удалён').then(reload);
    };
    el.append(rows.length ? h('div', { class: 'list reg-list' }, rows.map((r) => h('div', { class: 'card rv-card' },
      h('div', { class: 'row sp', style: 'flex-wrap:nowrap' }, h('span', { class: 'rv-stars', 'aria-label': `${r.rating} из 5` }, '★'.repeat(r.rating), h('i', {}, '★'.repeat(5 - r.rating))),
        h('time', { class: 'rv-when', datetime: r.created_at, title: 'Когда отправлен отзыв' }, rvWhen(r.created_at))),
      h('div', { class: 'rv-who' }, h('b', {}, r.author_name || 'Пациент'), ' → ', h('b', {}, r.profile_name || 'Без имени'),
        h('span', { class: 'badge' + (r.offline ? ' gold' : '') }, r.offline ? 'Вне платформы' : r.order_id ? `Заказ HK-${r.order_no || ''}` : r.appointment_id ? 'Приём' : 'Отзыв')),
      h('p', { class: 'rv-body', 'data-no-i18n': '' }, r.body),
      r.offline ? rvDocs(r) : null,
      r.hidden_reason ? h('div', { class: 'muted' }, 'Причина отказа: ' + r.hidden_reason) : null,
      h('div', { class: 'row', style: 'margin-top:8px' },
        st === 'pending' ? h('button', { class: 'btn primary sm', onclick: () => act(() => api('POST', `/reviews/${r.id}/publish`, {}), 'Отзыв опубликован').then(reload) }, 'Опубликовать') : null,
        st === 'pending' ? h('button', { class: 'btn sm', onclick: async () => { const reason = await askReason('Отклонить отзыв', 'Причину человек увидит и напишет отзыв заново.', { danger: true, okLabel: 'Отклонить' }); if (reason) act(() => api('POST', `/reviews/${r.id}/reject`, { reason }), 'Отзыв отклонён').then(reload); } }, 'Отклонить') : null,
        own(state.me) ? h('button', { class: 'btn sm danger', onclick: del(r) }, 'Удалить') : null)))) : h('p', { class: 'muted' }, st === 'pending' ? 'Отзывов на проверку нет' : 'Отзывов нет'));
  } else if (state.sub === 'complaints') {
    const rows = await api('GET', '/complaints?status=open');
    el.append(note('Показаны только материалы, которые пользователь сам передал на проверку.'));
    if (rows.length) el.append(h('div', { class: 'card list' }, rows.map((c) => h('div', {}, h('div', { class: 'row sp' }, h('b', {}, COMPLAINT_RU[c.target_type] || c.target_type), h('span', { class: 'badge ' + (c.severity === 'serious' ? 'red' : '') }, c.severity === 'serious' ? 'Серьёзная' : 'Обычная')), h('p', {}, c.text), c.submitted_materials.map((m) => h('pre', { class: 'card' }, m.content)),
      h('div', { class: 'row' }, h('button', { class: 'btn sm primary', onclick: async () => { const r = await askReason('Решение по жалобе', ''); if (r) act(() => api('POST', `/complaints/${c.id}/${owner ? 'decide' : 'resolve'}`, { resolution: r })).then(reload); } }, 'Решить'), !owner ? h('button', { class: 'btn sm', onclick: () => act(() => api('POST', `/complaints/${c.id}/escalate`, {}), 'Передано владельцу').then(reload) }, 'Передать владельцу') : null)))));
    else el.append(h('p', { class: 'muted' }, 'Открытых жалоб нет'));
  } else if (state.sub === 'profiles') {
    const rows = await api('GET', '/profiles?verify_status=requested');
    el.append(note('Отметка «Проверено HealKap» не зависит от тарифа.'));
    // Строка профиля: слева имя целиком и под ним роль с отметкой, справа кнопка одной ширины. Длинное ФИО кнопку не сдвигает.
    const mark = (p) => async () => { const r = await askReason('Поставить отметку «Проверено HealKap»', p.display_name); if (r) act(() => api('POST', `/profiles/${p.user_id}/verify`, { confirm: true, reason: r }), 'Отметка поставлена').then(reload); };
    const unmark = (p) => async () => { const r = await askReason('Снять отметку', p.display_name, { danger: true }); if (r) act(() => api('POST', `/profiles/${p.user_id}/unverify`, { confirm: true, reason: r }), 'Отметка снята').then(reload); };
    const who = (p) => h('div', { class: 'acc-t' }, h('b', {}, p.display_name || 'Без имени'), h('div', { class: 'acc-tags' }, h('span', { class: 'muted' }, p.kind === 'doctor' ? 'Врач' : 'Медцентр'), p.verified ? h('span', { class: 'badge green' }, 'Проверено') : null));
    if (rows.length) el.append(h('div', { class: 'card list acc-list md-list' }, rows.map((p) => h('div', {}, who(p),
      h('div', { class: owner ? 'row two' : 'row', style: 'margin-top:10px' }, h('button', { class: 'btn sm', onclick: async () => { const n = await askReason('Рекомендация', p.display_name); if (n) act(() => api('POST', `/profiles/${p.user_id}/recommend`, { note: n }), 'Рекомендация сохранена').then(reload); } }, 'Рекомендовать'),
        owner ? h('button', { class: 'btn sm primary', onclick: mark(p) }, 'Проверено') : null)))));
    else el.append(h('p', { class: 'muted' }, 'Заявок нет'));
    if (owner) {
      const all = await api('GET', '/profiles');
      if (all.length) el.append(h('div', { class: 'card' }, h('h2', {}, 'Все профили'), h('div', { class: 'list acc-list md-list' }, all.map((p) => h('div', { class: 'acc-row' }, who(p),
        p.verified ? h('button', { class: 'btn sm', onclick: unmark(p) }, 'Снять') : h('button', { class: 'btn sm primary', onclick: mark(p) }, 'Проверено'))))));
    }
  } else if (state.sub === 'deletion') {
    const rows = await api('GET', '/deletion-requests');
    el.append(note('«Одобрить» сразу удаляет аккаунт. 30 дней его можно восстановить в разделе «Аккаунты», затем данные сотрутся.'));
    const step = (d, s) => async () => {
      const [label, hint] = DEL_ACT[s], n = await askReason({ verifying: 'Взять на проверку', approved: 'Одобрить удаление', rejected: 'Отклонить заявку' }[s] || label, hint, { danger: s !== 'verifying', okLabel: label });
      if (n) act(() => api('POST', `/deletion-requests/${d.id}/transition`, { status: s, note: n }), ['approved', 'executed'].includes(s) ? 'Аккаунт удалён. Стирание через 30 дней' : 'Статус записан').then(reload);
    };
    const next = { received: ['verifying', 'rejected'], verifying: ['approved', 'rejected'], approved: ['executed'] };
    const kind = { verifying: ' primary', approved: ' danger', executed: ' danger' };
    if (rows.length) el.append(h('div', { class: 'list reg-list' }, rows.map((d) => h('div', { class: 'card reg-card' },
      h('div', { class: 'row sp', style: 'flex-wrap:nowrap;gap:10px' }, h('b', { style: 'min-width:0;overflow-wrap:anywhere' }, d.display_name || d.user_id.slice(0, 8)), h('span', { class: 'badge ' + (d.overdue ? 'red' : ''), style: 'flex:none' }, DEL_ST[d.status] || d.status)),
      h('div', { class: 'reg-lines' }, [['Получена', d.received_at], ['Срок до', d.due_at]].map(([k, v]) => h('div', { class: 'reg-line' }, h('span', { class: 'muted' }, k), h('span', {}, fmt(v))))),
      next[d.status] ? h('div', { class: 'row' + (next[d.status].length > 1 ? ' two' : ''), style: 'margin-top:0' }, next[d.status].map((s) => h('button', { class: 'btn' + (kind[s] || ''), style: next[d.status].length > 1 ? '' : 'width:100%', onclick: step(d, s) }, DEL_ACT[s][0]))) : null))));
    else el.append(h('p', { class: 'muted' }, 'Запросов нет'));
  }
}

// ---- Смена тарифа врача или медцентра: всё в одном окне, причина вводится здесь же ----
async function planModal(a, plans) {
  plans = plans || (await act(() => api('GET', '/billing/plans')))?.plans; if (!plans) return false;
  const uid = a.user_id || a.id, cur = a.plan || 'free';
  const sel = h('select', {}, plans.map((p) => h('option', { value: p.id, selected: p.id === cur }, PLAN_BADGE[p.id] || p.name))), when = h('input', { type: 'datetime-local' }), prev = h('div');
  const reason = h('textarea', { rows: 2, placeholder: 'Например: оплата за месяц' });
  const at = () => (when.value ? new Date(when.value).toISOString() : undefined);
  const doPreview = async () => {
    const p = await api('POST', '/billing/subscriptions/preview', { userId: uid, planId: sel.value, effectiveAt: at() });
    prev.replaceChildren(h('div', { class: 'card' }, h('div', {}, 'Сейчас: ', h('b', {}, p.currentPlan), ' → Новый: ', h('b', {}, p.newPlan)), h('div', { class: 'muted' }, 'Вступит в силу: ' + fmt(p.effectiveAt)), p.changes.length ? h('ul', {}, p.changes.map((c) => h('li', {}, `${c.title}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`))) : h('p', {}, 'Возможности не меняются')));
  };
  let busy = false;
  return modal((close) => {
    const save = async () => {
      if (busy) return;
      const r = reason.value.trim(); if (r.length < 3) { hap('error'); return toast('Укажите причину'); }
      busy = true;
      const ok = await act(() => api('POST', '/billing/subscriptions', { userId: uid, planId: sel.value, effectiveAt: at(), reason: r }), 'Тариф сохранён');
      busy = false; if (ok) { a.plan = sel.value; close(true); }
    };
    return [h('h2', {}, 'Тариф: ' + (a.display_name || 'аккаунт')), h('label', {}, 'Новый тариф'), sel, h('label', {}, 'Дата вступления (если пусто, сразу)'), when,
      h('label', {}, 'Причина (попадёт в журнал)'), reason,
      h('div', { class: 'row', style: 'margin:10px 0' }, h('button', { class: 'btn fill', onclick: () => act(doPreview) }, 'Показать изменения')), prev,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: save }, 'Сохранить'), h('button', { class: 'btn', onclick: () => close(false) }, 'Отмена'))];
  });
}

/** Подписка, которую врач и медцентр выбирают сами: пробный период, валюта и цены за срок. */
function selfSubCard(plans, self, prices, pc) {
  const TERM = [[1, '1 месяц'], [3, '3 месяца'], [6, '6 месяцев'], [12, '1 год']];
  const on = h('input', { type: 'checkbox', checked: self.trialOn }), days = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 60, value: self.trialDays });
  const cur = h('select', {}, [h('option', { value: '' }, 'Не выбрана'), ...Object.keys(CUR).map((c) => h('option', { value: c, selected: c === (self.currency || pc) }, `${CUR[c][1]}, ${CUR[c][0]}`))]);
  const paid = plans.filter((p) => p.rank > 0);
  // Цена врача одна, у медцентра три: за один филиал, за два, за три и больше.
  const WHO = [[0, 'Врач'], [1, 'Медцентр, 1 филиал'], [2, 'Медцентр, 2 филиала'], [3, 'Медцентр, 3 филиала и больше']];
  const grid = h('div', {}, WHO.flatMap(([n, who]) => [h('h3', { style: 'margin:18px 0 0' }, who), h('div', { class: 'fgrid', style: '--n:' + paid.length },
    h('div', { class: 'frow fhead' }, h('div', { class: 'ft' }, 'Срок'), paid.map((p) => h('div', { class: 'fc' }, PLAN_BADGE[p.id] || p.name))),
    TERM.map(([m, t]) => h('div', { class: 'frow' }, h('div', { class: 'ft' }, t), paid.map((p) => h('label', { class: 'fc' }, h('span', { class: 'fp' }, PLAN_BADGE[p.id] || p.name),
      h('input', { type: 'text', inputmode: 'decimal', maxlength: 14, value: prices.find((x) => x.plan_id === p.id && x.months === m && x.branches === n)?.amount ?? '', 'data-plan': p.id, 'data-m': m, 'data-n': n, 'aria-label': [who, t, PLAN_BADGE[p.id] || p.name].join(', ') }))))))]));
  return h('div', { class: 'card' }, h('h2', {}, 'Выбор подписки в приложении'),
    h('p', { class: 'muted' }, 'Врач и медцентр видят это в «Настройки», «Подписка». Оплата пока не подключена: работает только пробный период, цены показываются для сведения, число филиалов ничего не ограничивает.'),
    h('label', { class: 'row', style: 'margin:10px 0;flex-wrap:nowrap' }, on, h('span', {}, 'Давать бесплатный пробный период')),
    h('div', { class: 'form' }, h('label', {}, 'Сколько дней', days), h('label', {}, 'Валюта цен', cur)),
    h('p', { class: 'muted', style: 'margin-top:12px' }, 'Цена за весь срок. Пустое поле: такого срока в приложении не будет. При смене валюты числа не пересчитываются.'), grid,
    h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => {
      const list = [...grid.querySelectorAll('input')].filter((i) => i.value.trim() !== '').map((i) => ({ plan: i.dataset.plan, months: +i.dataset.m, branches: +i.dataset.n, amount: Number(i.value.replace(/\s/g, '').replace(',', '.')) }));
      const cents = cur.value === 'USD' || cur.value === 'EUR' ? 100 : 1;
      if (list.some((p) => !(p.amount > 0 && p.amount <= 1e8) || Math.round(p.amount * cents) / cents !== p.amount)) return toast(cents > 1 ? 'Цена: число больше нуля, не больше двух знаков после запятой.' : 'Цена указывается целым числом больше нуля.');
      const cost = (p, n) => list.find((x) => x.plan === p.plan && x.months === p.months && x.branches === n)?.amount;
      const centre = list.filter((p) => p.branches);
      if (centre.some((p) => [1, 2, 3].some((n) => cost(p, n) === undefined))) return toast('Для медцентра на каждый срок нужны все три цены: за 1 филиал, за 2 и за 3 и больше.');
      if (centre.some((p) => cost(p, 1) > cost(p, 2) || cost(p, 2) > cost(p, 3))) return toast('Цена за большее число филиалов не может быть ниже, чем за меньшее.');
      const d = Number(days.value); if (!Number.isInteger(d) || d < 1 || d > 60) return toast('Пробный период: от 1 до 60 дней.');
      if (list.length && !cur.value) return toast('Выберите валюту цен.');
      const r = await askReason('Изменить цены и пробный период', 'Изменения сразу увидят все врачи и медцентры.'); if (!r) return;
      if (await act(() => api('PUT', '/billing/self', { trialOn: on.checked, trialDays: d, currency: cur.value || null, prices: list, reason: r }), 'Сохранено')) reload();
    } }, 'Сохранить цены'));
}
async function pgSubs(el) {
  const { plans, features, values, self, prices, platformCurrency } = await api('GET', '/billing/plans');
  const search = h('input', { type: 'search', placeholder: 'Поиск врача или клиники' });
  const out = h('div');
  const loadAccounts = async () => {
    const rows = await api('GET', '/billing/accounts?q=' + encodeURIComponent(search.value));
    out.replaceChildren(rows.length ? h('div', { class: 'card list acc-list' }, rows.map((a) => h('div', { class: 'acc-row' },
      h('div', { class: 'acc-t' }, h('b', { title: a.display_name }, a.display_name),
        h('div', { class: 'acc-tags' }, h('span', { class: 'badge plan-' + a.plan }, PLAN_BADGE[a.plan] || a.plan), a.trial_until ? h('span', { class: 'badge' }, 'Пробный до ' + new Date(a.trial_until).toLocaleDateString(LOC, { day: '2-digit', month: '2-digit' })) : null, a.verified ? h('span', { class: 'badge green' }, 'Проверено') : null)),
      h('button', { class: 'btn sm', onclick: () => planModal(a, plans).then((ok) => ok && loadAccounts()) }, 'Тариф')))) : h('div', { class: 'card muted' }, 'Никого не нашли'));
  };
  search.addEventListener('input', () => loadAccounts());
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Аккаунты'), search), out);
  el.append(selfSubCard(plans, self, prices, platformCurrency));
  // Возможности тарифов — настраиваются здесь.
  // Сетка возможностей: на широком экране — таблица, на телефоне — карточка на каждую возможность с колонками всех тарифов.
  const grid = h('div', { class: 'fgrid', style: '--n:' + plans.length },
    h('div', { class: 'frow fhead' }, h('div', { class: 'ft' }, 'Возможность'), plans.map((p) => h('div', { class: 'fc' }, PLAN_BADGE[p.id] || p.name))),
    features.map((f) => h('div', { class: 'frow' }, h('div', { class: 'ft' }, f.title, f.protected ? h('small', {}, 'защищена') : null), plans.map((p) => {
      const v = values.find((x) => x.plan_id === p.id && x.feature_key === f.key)?.value;
      const inp = f.value_type === 'bool' ? h('input', { type: 'checkbox', checked: v === true, disabled: f.protected, 'data-plan': p.id, 'data-key': f.key, 'data-type': 'bool', 'aria-label': f.title + ', ' + (PLAN_BADGE[p.id] || p.name) }) : h('input', { type: 'number', inputmode: 'numeric', value: v ?? 0, min: 0, disabled: f.protected, 'data-plan': p.id, 'data-key': f.key, 'data-type': 'int', 'aria-label': f.title + ', ' + (PLAN_BADGE[p.id] || p.name) });
      return h('label', { class: 'fc' }, h('span', { class: 'fp' }, PLAN_BADGE[p.id] || p.name), inp);
    }))));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Возможности тарифов'), h('p', { class: 'muted' }, 'Отметьте, что входит в каждый тариф, и нажмите «Сохранить возможности». Нужна причина и повторная проверка ключом.'), grid,
    h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => {
      const r = await askReason('Изменить возможности тарифов', 'Глобальное изменение: нужна повторная проверка.'); if (!r) return;
      await act(async () => { for (const p of plans) { const f = {}; grid.querySelectorAll(`[data-plan="${p.id}"]:not([disabled])`).forEach((i) => { f[i.dataset.key] = i.dataset.type === 'bool' ? i.checked : parseInt(i.value, 10); }); await api('PUT', `/billing/plans/${p.id}/features`, { features: f, reason: r }); } }, 'Сохранено'); reload();
    } }, 'Сохранить возможности')));
  loadAccounts();
}

// «Фон и блоки» — всё оформление фона в одной карточке (только суперадмин).
// Сверху выбирается, чей фон меняем: панель (своя), панель администраторов или приложение (все экраны и профили
// всех ролей, публичные страницы). Фон один для дневной и ночной темы: поверх фото кладётся подложка по его яркости, чтобы
// текст читался (днём светлая, ночью тёмная). Галерея: сюда загружаются фото (можно несколько сразу), нажатие на фото
// ставит его фоном; фото хранятся, пока их не удалят. Живой образец показывает фон с блоком поверх него.
// Ползунки общие для всей платформы: видно сразу при движении, сохраняется для всех, когда ползунок отпущен.
function lookCard(s) {
  const IMG = /^\/api\/public\/background\/[0-9a-f-]{36}$/;
  const T = {
    panel: { name: 'Панель', hint: 'Фон вашей панели.', get: () => state.me.panelBg || '',
      put: async (u) => { if (!await act(() => api('PUT', '/settings/panel-background', { url: u }))) return false; state.me.panelBg = u; applyPanelBg(u); return true; } },
    admins: { name: 'Панель админов', hint: 'Фон панели у администраторов.', get: () => (state.me.adminPanelBg ?? state.me.panelBg) || '',
      put: async (u) => { if (!await act(() => api('PUT', '/settings/admin-background', { url: u }))) return false; state.me.adminPanelBg = u; return true; } },
    app: { name: 'Приложение', hint: 'Все экраны и профили всех ролей в приложении и публичные страницы. Увидят все пользователи.',
      get: () => (s.theme.night && s.theme.night.type === 'image' ? s.theme.night.value : ''),
      put: async (u) => {
        const r = await askReason('Фон приложения', u ? 'Новый фон сразу увидят все пользователи.' : 'У всех пользователей будет сплошной фон без фото.'); if (!r) return false;
        const b = u ? { type: 'image', value: u } : { type: 'color', value: '#0b1220' };
        if (!await act(() => api('PUT', '/settings/theme', { day: b, night: b, reason: r }))) return false;
        s.theme.day = b; s.theme.night = b; return true;
      } },
  };
  let cur = 'panel', items = [];
  const tabs = h('div', { class: 'tabsub lk-tabs' }), hint = h('p', { class: 'muted lk-hint' });
  const mock = h('div', { class: 'lk-mock' }, h('b', {}, 'Блок'), h('small', {}, 'Так выглядят блоки, меню и окна'), h('span', { class: 'btn lk-pill' }, 'Кнопка'));
  const empty = h('span', { class: 'lk-empty' }, 'Без фото: сплошной фон');
  const pv = h('div', { class: 'lk-pv' }, empty, mock);
  const gal = h('div', { class: 'lk-gal' });
  let galOpen = false;
  const more = h('button', { class: 'btn lk-more', type: 'button', hidden: true, onclick: () => { galOpen = !galOpen; drawGal(); } });
  // вид блоков и фона — свой у каждого места; ползунки меняют только то место, что выбрано вверху
  const base = { blur: Number(state.me.blur) || 0, dim: state.me.dim ?? 58, scrim: state.me.scrim ?? null, glint: state.me.glint ?? 100 };
  const looks = JSON.parse(JSON.stringify(state.me.looks || { app: base, panel: base, admins: base }));
  const L = () => looks[cur];
  const paintMock = () => { const l = L(); mock.style.background = `rgba(28,28,30,${l.dim / 100})`; mock.style.setProperty('--btn-a', String(.3 + l.dim / 100 * .4)); mock.style.webkitBackdropFilter = mock.style.backdropFilter = l.blur ? `blur(${l.blur}px)` : 'none'; paintPv(); };
  // где стоит фото: «Приложение · ночь», «Панель · день» …
  const SHORT = { panel: 'Панель', admins: 'Админы', app: 'Приложение' };
  const usedIn = (u) => Object.keys(T).filter((k) => T[k].get() === u).map((k) => SHORT[k]);
  const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, style: 'display:none' });
  const addTile = h('button', { class: 'lk-add', type: 'button', 'aria-label': 'Загрузить фото в галерею', onclick: () => file.click() }, h('span', {}, '+'), h('small', {}, 'Загрузить'));
  const drawGal = () => {
    const sel = T[cur].get();
    const shown = galOpen ? items : items.slice(0, 8);   // свернуто: 3×3 — «Загрузить» и 8 фото
    more.hidden = items.length <= 8;
    more.textContent = galOpen ? 'Свернуть' : `Показать все (${items.length})`;
    gal.replaceChildren(addTile, ...shown.map((b) => {
      const where = usedIn(b.url), on = b.url === sel;
      return h('div', { class: 'lk-cell' + (on ? ' on' : '') },
        h('button', { class: 'lk-thumb', type: 'button', title: 'Поставить фоном', style: `background-image:url("${b.url}")`, onclick: () => { if (!on) setBg(b.url, 'Фон изменён'); } }, on ? h('span', { class: 'lk-check' }, '✓') : null),
        where.length ? h('small', { class: 'lk-where' }, 'Стоит: ' + where.join(', ')) : h('button', { class: 'bg-del', type: 'button', 'aria-label': 'Удалить фото из галереи', onclick: () => delBg(b) }));
    }));
  };
  const draw = () => {
    tabs.replaceChildren(...Object.entries(T).map(([k, o]) => h('button', { class: 'chip ' + (k === cur ? 'on' : ''), type: 'button', onclick: () => { if (k !== cur && dirty()) { revert(); toast('Несохранённые изменения ползунков отменены'); } cur = k; draw(); } }, o.name)));
    hint.textContent = T[cur].hint;
    const u = T[cur].get();
    empty.hidden = IMG.test(u); none.disabled = !IMG.test(u);
    sliders.forEach((s) => s.refresh()); paintMock(); drawGal();
  };
  // образец: фото с затемнением фона выбранного места (авто — примерно как на странице)
  const paintPv = () => { const u = T[cur].get(), l = L(); const sc = `rgba(0,0,0,${l.scrim === null ? 'var(--scrim-n,.45)' : l.scrim / 100})`;
    pv.style.backgroundImage = IMG.test(u) ? `linear-gradient(${sc}, ${sc}), url("${u}")` : 'none'; };
  const loadGal = async () => { const l = await act(() => api('GET', '/settings/backgrounds')); if (l) { items = l; drawGal(); } };
  const setBg = async (u, ok) => { if (await T[cur].put(u)) { toast(ok); draw(); } };
  const delBg = async (b) => {
    const r = await askReason('Удалить фото из галереи', 'Фото будет удалено с сервера без возможности восстановления.', { danger: true, okLabel: 'Удалить' });
    if (r && await act(() => api('POST', `/settings/backgrounds/${b.id}/delete`, { reason: r }), 'Фото удалено')) { items = items.filter((x) => x.id !== b.id); drawGal(); }
  };
  file.addEventListener('change', async () => {
    const raw = [...file.files]; file.value = '';
    const fs = await cropPhotos(raw, { ratios: [[9 / 19.5, 'Телефон'], [16 / 10, 'Компьютер'], [0, 'Оригинал']], size: 2000 }); if (!fs.length) return;
    addTile.disabled = true; let n = 0;
    for (const f of fs) {
      addTile.lastChild.textContent = `${n + 1} из ${fs.length}…`;
      const up = await act(async () => api('POST', '/settings/background', { data: (await photoData(f)).split(',')[1] }));
      if (!up) break; n++; items.unshift({ id: up.id, url: up.url });
    }
    addTile.disabled = false; addTile.lastChild.textContent = 'Загрузить'; drawGal();
    if (n) toast(n === 1 ? 'Фото добавлено в галерею. Нажмите на него, чтобы поставить фоном' : `В галерею добавлено фото: ${n}. Нажмите на фото, чтобы поставить фоном`);
  });
  const none = h('button', { class: 'btn', type: 'button', onclick: () => setBg('', 'Фон без фото') }, 'Без фото');
  // ползунок с подписью значения, цифрой над бегунком, шкалой и кнопками «−» / «+». Значение — у выбранного места;
  // сразу видно в образце, а на самой странице — только если редактируется эта же панель («Панель»).
  const sliders = [];
  const applyHere = (key, v) => { if (cur !== 'panel') return; if (key === 'dim') hk('hkDim', v); else if (key === 'blur') hk('hkBlur', v); else if (key === 'glint') hk('hkGlint', v); else hk('hkScrimPct', v); };
  const hk = (f, v) => { if (window[f]) window[f](v); };
  const slider = (o) => {
    const val = h('b', { class: 'lk-val' });
    const range = h('input', { type: 'range', min: '0', max: String(o.max), step: '1', class: 'blur-range', 'aria-label': o.title });
    const pos = (v) => `calc(14px + (100% - 28px) * ${v / o.max})`;
    const bub = h('span', { class: 'lk-bub' });
    const auto = o.auto ? h('button', { class: 'chip lk-auto', type: 'button', onclick: () => save(null) }, 'Авто') : null;
    const scale = h('div', { class: 'lk-scale' }, o.marks.map((m) => h('button', { type: 'button', class: 'lk-mark', style: `left:${pos(m)}`, onclick: () => { range.value = String(m); save(m); } }, String(m))));
    const paint = (v) => {
      const isAuto = v === null, x = isAuto ? o.autoAt : v;
      val.textContent = isAuto ? 'Авто' : o.fmt(v); bub.textContent = isAuto ? 'Авто' : String(v); bub.style.left = pos(x); range.value = String(x);
      range.style.setProperty('--p', pos(x)); if (auto) auto.classList.toggle('on', isAuto);
    };
    const show = (v) => { L()[o.key] = v; paint(v); applyHere(o.key, v); paintMock(); };
    // Ползунок только меняет образец: на сервер уходит по кнопке «Сохранить» под ползунками —
    // чтобы случайное касание при прокрутке ничего не меняло.
    const save = (v) => { const p = pend(); if (!(o.key in p.orig)) p.orig[o.key] = L()[o.key]; show(v); p.vals[o.key] = v; if (p.vals[o.key] === p.orig[o.key]) { delete p.vals[o.key]; delete p.orig[o.key]; } paintSave(); };
    const step = (d) => save(Math.max(0, Math.min(o.max, (L()[o.key] ?? o.autoAt) + d)));
    range.addEventListener('input', () => save(Number(range.value)));
    const el = h('div', { class: 'lk-sl' },
      h('div', { class: 'lk-sl-h' }, h('span', {}, o.title), auto ? h('span', { class: 'lk-sl-r' }, auto, val) : val),
      h('div', { class: 'lk-sl-row' }, h('button', { class: 'btn sm lk-step lk-minus', type: 'button', 'aria-label': 'Меньше', onclick: () => step(-o.step) }, '−'), h('div', { class: 'lk-track' }, bub, range, scale),
        h('button', { class: 'btn sm lk-step', type: 'button', 'aria-label': 'Больше', onclick: () => step(o.step) }, '+')),
      o.note ? h('p', { class: 'muted lk-sl-note' }, o.note) : null);
    sliders.push({ key: o.key, show, refresh: () => paint(L()[o.key]) });
    return el;
  };
  // Несохранённые изменения ползунков выбранного места: vals — новые значения, orig — какими были.
  const pending = {};
  const pend = () => (pending[cur] = pending[cur] || { vals: {}, orig: {} });
  const dirty = () => Object.keys(pend().vals).length > 0;
  const saveBtn = h('button', { class: 'btn primary', type: 'button' }, 'Сохранить');
  const undoBtn = h('button', { class: 'btn', type: 'button' }, 'Отменить');
  const saveRow = h('div', { class: 'row lk-save' }, saveBtn, undoBtn);
  const paintSave = () => { const d = dirty(); saveBtn.disabled = !d; undoBtn.disabled = !d; saveRow.classList.toggle('off', !d); };
  const revert = () => { const p = pend(); for (const [k, v] of Object.entries(p.orig)) { const sl = sliders.find((x) => x.key === k); L()[k] = v; if (sl) sl.show(v); } pending[cur] = { vals: {}, orig: {} }; paintSave(); };
  undoBtn.onclick = revert;
  saveBtn.onclick = async () => {
    const target = cur, p = pend(), body = { target, ...p.vals };
    saveBtn.disabled = true;
    if (await act(() => api('PUT', '/settings/look', body))) {
      // Проверка: сервер вернул то, что сохраняли? Старый сервер молча отбрасывает незнакомые поля (например, «Блики»).
      let lost = [];
      try { const me = await api('GET', '/me'), got = (me.looks || {})[target] || {}; lost = Object.keys(p.vals).filter((k) => got[k] !== p.vals[k]); } catch { lost = []; }
      if (lost.length) toast('Сервер не сохранил: ' + lost.map((k) => ({ glint: 'Блики', dim: 'Затемнение блоков', blur: 'Размытие', scrim: 'Затемнение фона' })[k] || k).join(', ') + '. Обновите сервер и попробуйте снова');
      else toast('Сохранено');
      if (target === 'panel') Object.assign(state.me, p.vals);
      pending[target] = { vals: {}, orig: {} };
    }
    paintSave();
  };
  const scrimS = slider({ key: 'scrim', title: 'Затемнение фона', max: 100, step: 5, auto: true, autoAt: 45, fmt: (v) => v + ' %', marks: [0, 25, 50, 75, 100],
    note: 'Тёмный слой поверх фото, чтобы текст читался. «Авто» подбирает его по яркости фото.' });
  const dimS = slider({ key: 'dim', title: 'Затемнение блоков', max: 100, step: 5, fmt: (v) => v + ' %', marks: [0, 25, 50, 75, 100] });
  const blurS = slider({ key: 'blur', title: 'Размытие под блоками', max: 40, step: 2, fmt: (v) => (v ? v + ' px' : 'Выкл.'), marks: [0, 10, 20, 30, 40] });
  const glintS = slider({ key: 'glint', title: 'Блики', max: 100, step: 5, fmt: (v) => (v ? v + ' %' : 'Выкл.'), marks: [0, 25, 50, 75, 100],
    note: 'Яркость бликов на обводке блоков и кнопок.' });
  draw(); paintSave();
  loadGal();
  return h('div', { class: 'card lk' }, h('h2', {}, 'Фон и блоки'), tabs, hint, pv,
    h('div', { class: 'lk-gal-h' }, h('b', {}, 'Галерея фонов'), none), gal, more, file,
    h('p', { class: 'muted lk-note' }, 'Ползунки меняют вид только у места, выбранного вверху, и действуют, когда стоит фото. Без фото фон и блоки сплошные.'),
    scrimS, dimS, blurS, glintS, saveRow);
}
// ---- Скорость бегущих строк приложения: ползунок, над ним окошко с теми же капсулами ----
// Обычная скорость стоит посередине: левая половина от нуля до неё, правая до пятикратной. Одна доля на все строки, поэтому
// соотношение между ними не меняется. Окошко едет с выбранной скоростью сразу, приложение получает её после «Сохранить».
async function rowSpeedCard() {
  const d = await api('GET', '/settings/row-speed'); let saved = d.pct, pct = d.pct;
  const goods = await fetch('/api/public/market').then((r) => (r.ok ? r.json() : null)).then((m) => ((m && m.products) || []).filter((p) => p.promo && p.photos && p.photos[0]).slice(0, 12)
    .map((p) => ({ name: p.title, sub: money(p.price * 100, p.currency), img: '/api/public/market/photo/' + p.photos[0] }))).catch(() => []);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // точек в секунду, минус это вправо: те же числа, что в app.js (GROUPS)
  const ROWS = [['Медцентры', d.clinics, 8], ['Врачи', d.doctors, -20 / 3], ['HealMarket', goods, 10]].filter((r) => r[1].length);
  const caps = (x, copy) => h('span', { class: 'rs-cap', ...(copy ? { 'aria-hidden': 'true' } : {}) }, avatarNode(x.img || (x.photo && '/api/panel' + x.photo), x.name.replace(/^Dr /, ''), 'avatar rs-ava'),
    h('span', { class: 'rs-t' }, h('b', { 'data-no-i18n': '' }, h('span', {}, x.name), x.demo ? h('i', {}, 'Демо') : null), h('small', {}, x.sub || '')));
  const tracks = [], pv = h('div', { class: 'rs-pv' }, ROWS.map(([, list, speed]) => {
    // короткий список повторяем, чтобы ряд заполнял окошко
    const base = []; while (base.length < 10) base.push(...list);
    const t = h('div', { class: 'rs-track' }, base.map((x) => caps(x)), base.map((x) => caps(x, true))); tracks.push([t, speed, null]); return h('div', { class: 'rs-row' }, t);
  }));
  const run = () => tracks.forEach((r) => {
    const [t, speed] = r, loop = (t.scrollWidth + 8) / 2; if (!t.isConnected || loop < 50) return;
    const done = r[2] ? r[2].effect.getComputedTiming().progress || 0 : 0;
    if (!r[2] || r[3] !== loop) { if (r[2]) r[2].cancel(); r[3] = loop;
      r[2] = t.animate([{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${-loop}px,0,0)` }], { duration: loop / Math.abs(speed) * 1000, iterations: Infinity, direction: speed > 0 ? 'normal' : 'reverse' });
      r[2].currentTime = (speed > 0 ? done : 1 - done) * loop / Math.abs(speed) * 1000; }
    if (calm || !pct) r[2].pause(); else { r[2].playbackRate = pct / 100; if (r[2].playState !== 'running') r[2].play(); }
  });
  const ro = new ResizeObserver(run); tracks.forEach(([t]) => ro.observe(t));
  const toPos = (v) => (v <= 100 ? v : 100 + (v - 100) / 4), toPct = (x) => (x <= 100 ? x : 100 + (x - 100) * 4);
  const val = h('b', { class: 'lk-val' }), bub = h('span', { class: 'lk-bub' });
  const left = (x) => `calc(14px + (100% - 28px) * ${x / 200})`;
  const range = h('input', { type: 'range', min: '0', max: '200', step: '5', class: 'blur-range', 'aria-label': 'Скорость бегущих строк' });
  const word = (v) => (v === 0 ? 'Стоят' : v === 100 ? 'Обычная' : v + ' %');
  const saveBtn = h('button', { class: 'btn primary', type: 'button' }, 'Сохранить'), undo = h('button', { class: 'btn', type: 'button', onclick: () => set(saved) }, 'Отменить');
  const norm = h('button', { class: 'btn rs-norm', type: 'button', onclick: () => set(100) }, 'Вернуть обычную скорость');
  const acts = h('div', { class: 'row lk-save' }, saveBtn, undo);
  const set = (v) => {
    pct = v; const x = toPos(v); range.value = String(x); range.style.setProperty('--p', left(x)); bub.style.left = left(x);
    val.textContent = word(v); bub.textContent = String(v); range.setAttribute('aria-valuetext', word(v)); norm.disabled = v === 100; saveBtn.disabled = undo.disabled = v === saved; acts.classList.toggle('off', v === saved); run();
  };
  range.addEventListener('input', () => set(toPct(Number(range.value))));
  const step = (n) => set(toPct(Math.max(0, Math.min(200, toPos(pct) + n))));
  saveBtn.onclick = async () => { const v = pct; saveBtn.disabled = true; if (await act(() => api('PUT', '/settings/row-speed', { pct: v }), 'Скорость сохранена')) saved = v; set(pct); };
  const card = h('div', { class: 'card lk rs' }, h('h2', {}, 'Бегущие строки'),
    h('p', { class: 'muted lk-hint' }, 'Капсулы вверху «Ленты», «Поиска» и HealMarket. Двигайте ползунок: в окошке сразу видно новую скорость.'),
    ROWS.length ? pv : h('p', { class: 'muted' }, 'Показать нечего: нет врачей и медцентров с подпиской.'),
    calm ? h('p', { class: 'muted lk-sl-note' }, 'На этом устройстве включено «Уменьшение движения», поэтому образец стоит. У людей с этой настройкой строки тоже стоят.') : null,
    h('div', { class: 'lk-sl' }, h('div', { class: 'lk-sl-h' }, h('span', {}, 'Скорость'), val),
      h('div', { class: 'lk-sl-row' }, h('button', { class: 'btn sm lk-step lk-minus', type: 'button', 'aria-label': 'Меньше', onclick: () => step(-5) }, '−'),
        h('div', { class: 'lk-track' }, bub, range, h('div', { class: 'lk-scale' }, [[0, 'Стоят'], [100, 'Обычная'], [500, '500']].map(([v, t]) => h('button', { type: 'button', class: 'lk-mark' + (v === 100 ? ' rs-mid' : ''), style: `left:${left(toPos(v))}`, onclick: () => set(v) }, t)))),
        h('button', { class: 'btn sm lk-step', type: 'button', 'aria-label': 'Больше', onclick: () => step(5) }, '+'))),
    norm, acts, h('p', { class: 'muted lk-sl-note' }, 'Люди увидят новую скорость, когда заново откроют приложение.'));
  set(pct); requestAnimationFrame(run);
  return card;
}
// ---- Сообщения от имени HealKap: текст, фото, видео, документ, аудио, геолокация; в чат и/или в ленту; всем или выбранным ----
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');
const KIND_RU = { image: 'Фото', video: 'Видео', audio: 'Аудио', document: 'Документ' };
async function uploadMedia(blob) {
  const name = blob.name || 'Фото.jpg';   // у фото из окна кадрирования имени нет
  const res = await fetch(API + '/hk/media?name=' + encodeURIComponent(name), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-hk-csrf': '1' }, body: blob });
  const data = fixU(await res.json().catch(() => ({})));
  if (!res.ok) throw new Error(data.error === 'bad_media' ? 'Файл не подходит. Допустимы фото, видео до 25 МБ, аудио и документы до 15 МБ (PDF, Word, Excel).' : res.status === 413 ? 'Файл слишком большой.' : 'Не удалось загрузить файл.');
  return data;
}
// Выбор получателей от имени HealKap: всем / по условиям / выбранным людям. Общий для сообщений и push-уведомлений.
function hkAudience({ person = null, onSwitch = null, allHint = 'Все активные пациенты, врачи, медцентры и администраторы.' } = {}) {
  const st = { audience: person ? 'users' : 'all', roles: new Set(), specs: new Set(), cities: new Set(), adminRoles: new Set(), facets: null, people: new Map() };
  if (person) st.people.set(person.id, person);
  const audBox = h('div', { class: 'tabsub' }), audExtra = h('div');
  const people = h('div', { class: 'att-list' }), found = h('div', { class: 'att-list' });
  const drawPeople = () => people.replaceChildren(...[...st.people].map(([id, p]) => h('button', { class: 'chip on', onclick: () => { st.people.delete(id); drawPeople(); } }, `${p.name} ×`)));
  // Фильтр: роли, специальность и город сочетаются через «и». Пустой список = «любые». Число подходящих людей считает сервер.
  const countEl = h('p', { class: 'muted' }); let ct;
  const filterAud = () => ({ type: 'filter', roles: [...st.roles], adminRoleIds: st.roles.has('admin') ? [] : [...st.adminRoles], specialties: [...st.specs], cities: [...st.cities] });
  const refreshCount = () => {
    clearTimeout(ct);
    const aud = st.audience === 'filter' ? filterAud() : null;
    if (!aud) { countEl.textContent = ''; return; }
    if (!aud.roles.length && !aud.adminRoleIds.length && !aud.specialties.length && !aud.cities.length) { countEl.textContent = 'Выберите хотя бы одно условие или используйте «Всем».'; return; }
    countEl.textContent = 'Считаю…';
    ct = setTimeout(async () => { try { const r = await api('POST', '/hk/audience/count', { audience: aud }); countEl.textContent = `Подходит человек: ${r.recipients}`; } catch (e) { countEl.textContent = ''; } }, 250);
  };
  const group = (title, hint, nodes) => h('div', { class: 'fgroup' }, h('label', {}, title), hint ? h('p', { class: 'muted' }, hint) : null, h('div', { class: 'att-list' }, nodes));
  const toggleChip = (label, set, key, extra) => h('button', { class: 'chip ' + (set.has(key) ? 'on' : ''), onclick: () => { set.has(key) ? set.delete(key) : set.add(key); if (extra) extra(); drawAud(); } }, label);
  const drawAud = () => {
    audBox.replaceChildren(...[['all', 'Всем'], ['filter', 'По условиям'], ['users', 'Выбрать людей']].map(([k, t]) => h('button', { class: 'chip ' + (st.audience === k ? 'on' : ''), onclick: () => {
      st.audience = k; if (onSwitch) onSwitch(k); drawAud(); } }, t)));
    if (st.audience === 'filter') {
      const f = st.facets;
      const nodes = [group('Кто', 'Можно выбрать несколько. Если ничего не выбрано, подойдут все роли.', [['patient', 'Пациенты'], ['doctor', 'Врачи'], ['clinic', 'Медцентры, аптеки и лаборатории'], ['admin', 'Все администраторы']].map(([k, t]) => toggleChip(t, st.roles, k)))];
      if (!st.roles.has('admin') && f && f.adminRoles.length) nodes.push(group('Администраторы по ролям', 'Только выбранные роли администраторов.', f.adminRoles.map((r) => toggleChip(`${r.name} · ${r.n}`, st.adminRoles, r.id))));
      if (!f) nodes.push(h('p', { class: 'muted' }, 'Загружаю списки…'));
      else {
        nodes.push(group('Специальность', f.specialties.length ? 'Только врачи и медцентры с этой специальностью. Не выбрано = любая.' : 'Специальности пока не указаны ни у кого.', f.specialties.map((x) => toggleChip(`${x.name} · ${x.n}`, st.specs, x.name))));
        nodes.push(group('Город', f.cities.length ? 'Не выбрано = все города.' : 'Города пока не указаны ни у кого.', f.cities.map((x) => toggleChip(`${x.name} · ${x.n}`, st.cities, x.name))));
      }
      audExtra.replaceChildren(...nodes, countEl); refreshCount();
    } else if (st.audience === 'users') {
      const box = searchBox('ФИО, ID или почта', async (q) => {
        if (!q) { found.replaceChildren(); return; }
        const r = await act(() => api('GET', '/hk/recipients?q=' + encodeURIComponent(q))) || [];
        found.replaceChildren(...(r.length ? r.map((p) => h('button', { class: 'chip', onclick: () => { if (st.people.size >= 500) return toast('Не больше 500 получателей'); st.people.set(p.id, p); drawPeople(); } }, `${p.name || 'Без имени'} · ${ROLE_RU[p.role] || p.role}${p.city ? ' · ' + p.city : ''}`)) : [h('p', { class: 'muted' }, 'Никого не найдено. Телефон вводите полностью, с «+».')]));
      });
      audExtra.replaceChildren(box, found, h('div', { class: 'muted' }, 'Выбрано:'), people); drawPeople();
    } else audExtra.replaceChildren(h('p', { class: 'muted' }, allHint));
  };
  act(() => api('GET', '/hk/facets')).then((f) => { st.facets = f || { specialties: [], cities: [], adminRoles: [] }; if (st.audience === 'filter') drawAud(); });
  const get = () => {
    const audience = st.audience === 'all' ? { type: 'all' } : st.audience === 'filter' ? filterAud() : { type: 'users', ids: [...st.people.keys()] };
    if (audience.type === 'filter' && !audience.roles.length && !audience.adminRoleIds.length && !audience.specialties.length && !audience.cities.length) throw new Error('Выберите хотя бы одно условие или «Всем»');
    if (audience.type === 'users' && !audience.ids.length) throw new Error('Выберите получателей');
    return audience;
  };
  const nm = (set, list) => [...set].map((id) => (list || []).find((x) => x.id === id)?.name || id);
  const summary = () => st.audience === 'all' ? 'Все участники' : st.audience === 'users' ? `Выбранные люди (${st.people.size})` : [
    st.roles.size ? [...st.roles].map((r) => ROLE_RU[r] || r).join(', ') : 'Все роли',
    !st.roles.has('admin') && st.adminRoles.size ? 'администраторы: ' + nm(st.adminRoles, st.facets?.adminRoles).join(', ') : '',
    st.specs.size ? 'специальность: ' + [...st.specs].join(', ') : '', st.cities.size ? 'города: ' + [...st.cities].join(', ') : 'все города'].filter(Boolean).join('; ');
  const clear = () => { st.people.clear(); drawPeople(); };
  drawAud();
  return { st, audBox, audExtra, get, summary, clear };
}
// «Обычное / Важное» перед отправкой от HealKap: важное приходит всем, обычное — тем, кто не выключил новости HealKap.
function importanceBox() {
  let imp = false;
  const hint = h('p', { class: 'muted', style: 'margin:6px 0 0' });
  const box = h('div', { class: 'tabsub' });
  const draw = () => {
    box.replaceChildren(...[[false, 'Обычное'], [true, 'Важное']].map(([v, t]) => h('button', { class: 'chip ' + (imp === v ? 'on' : ''), type: 'button', onclick: () => { imp = v; draw(); } }, t)));
    hint.textContent = imp ? 'Push придёт всем получателям, даже тем, кто выключил новости HealKap. Используйте для действительно важного.' : 'Push придёт только тем, кто не выключил «Новости и сообщения HealKap» в настройках уведомлений.';
  };
  draw();
  return { el: h('div', { style: 'margin:10px 0' }, h('label', {}, 'Тип сообщения'), box, hint), get: () => imp };
}
function hkComposerCard(preset = null) {
  const st = { channels: new Set([preset?.person ? 'chat' : 'feed']), media: [], location: null };
  const A = hkAudience({ person: preset?.person, allHint: 'Все активные пациенты, врачи, медцентры и администраторы. Только здесь доступна лента.',
    onSwitch: (k) => { if (k !== 'all') st.channels.delete('feed'); if (!st.channels.size) st.channels.add('chat'); drawChan(); } });
  const { audBox, audExtra } = A;
  const text = h('textarea', { rows: 4, maxlength: 4000, placeholder: 'Текст сообщения' });
  const attList = h('div', { class: 'att-list' }), chanBox = h('div', { class: 'tabsub' });
  const drawAtt = () => attList.replaceChildren(...st.media.map((m, i) => h('div', { class: 'att' },
    m.kind === 'image' ? h('img', { src: `${API}/hk/media/${m.id}`, alt: '', width: 40, height: 40 }) : h('span', { class: 'att-ico' }, KIND_RU[m.kind][0]),
    h('div', { class: 'att-t' }, h('b', {}, m.name), h('small', {}, `${KIND_RU[m.kind]} · ${fmtSize(m.size)}`)),
    h('button', { class: 'btn sm', 'aria-label': 'Убрать', onclick: () => { st.media.splice(i, 1); drawAtt(); } }, 'Убрать'))),
    ...(st.location ? [h('div', { class: 'att' }, h('span', { class: 'att-ico' }, 'Г'), h('div', { class: 'att-t' }, h('b', {}, st.location.label || 'Геолокация'), h('small', {}, `${st.location.lat}, ${st.location.lng}`)),
      h('button', { class: 'btn sm', onclick: () => { st.location = null; drawAtt(); } }, 'Убрать'))] : []));
  const pickFile = (label, accept) => {
    const inp = h('input', { type: 'file', accept, multiple: true, style: 'display:none' });
    const btn = h('button', { class: 'btn sm', type: 'button', onclick: () => inp.click() }, label);
    inp.addEventListener('change', async () => {
      let files = [...inp.files]; inp.value = '';
      if (accept === 'image/*') {   // GIF остаётся как есть: после кадрирования он перестал бы двигаться
        const gif = (f) => f.type === 'image/gif';
        files = [...await cropPhotos(files.filter((f) => !gif(f)).slice(0, 10 - st.media.length), POST_FORMS), ...files.filter(gif)];
      }
      if (!files.length) return;
      btn.disabled = true;
      for (const f of files) {
        if (st.media.length >= 10) { toast('Не больше 10 вложений'); break; }
        btn.textContent = 'Загружаю…';
        const m = await act(() => uploadMedia(f)); if (m) { st.media.push(m); drawAtt(); }
      }
      btn.textContent = label; btn.disabled = false;
    });
    return h('span', {}, btn, inp);
  };
  const locBtn = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
    const lat = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'Широта, например 40.1792', value: st.location?.lat ?? '' }), lng = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'Долгота, например 44.4991', value: st.location?.lng ?? '' }), lab = h('input', { type: 'text', maxlength: 120, placeholder: 'Подпись (например, адрес клиники)', value: st.location?.label ?? '' });
    const here = h('button', { class: 'btn', type: 'button', onclick: () => navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => { lat.value = p.coords.latitude.toFixed(6); lng.value = p.coords.longitude.toFixed(6); }, () => toast('Не удалось определить местоположение. Введите координаты вручную.'), { enableHighAccuracy: true, timeout: 10000 }) : toast('Определение местоположения недоступно') }, 'Определить моё местоположение');
    const v = await formModal('Геолокация', [here, field('Широта', lat), field('Долгота', lng), field('Подпись', lab)], 'Добавить', () => {
      const a = Number(lat.value.replace(',', '.')), o = Number(lng.value.replace(',', '.'));
      if (!lat.value.trim() || !lng.value.trim() || !Number.isFinite(a) || !Number.isFinite(o) || Math.abs(a) > 90 || Math.abs(o) > 180) throw new Error('Проверьте координаты');
      return { lat: a, lng: o, label: lab.value.trim() };
    });
    if (v) { st.location = v; drawAtt(); }
  } }, 'Геолокация');

  const drawChan = () => chanBox.replaceChildren(...[['feed', 'В ленту'], ['chat', 'В чат']].map(([k, t]) => {
    const off = k === 'feed' && A.st.audience !== 'all';
    return h('button', { class: 'chip ' + (st.channels.has(k) && !off ? 'on' : ''), disabled: off, style: off ? 'opacity:.4' : '', title: off ? 'В ленту можно отправить только всем' : '', onclick: () => { if (off) return toast('В ленту можно отправить только кнопкой «Всем»'); if (st.channels.has(k)) { if (st.channels.size > 1) st.channels.delete(k); } else st.channels.add(k); drawChan(); } }, t);
  }));
  const payload = () => {
    const audience = A.get();
    return { channels: [...st.channels], body: text.value.trim(), mediaIds: st.media.map((m) => m.id), location: st.location, audience };
  };
  const sendBtn = h('button', { class: 'btn primary', style: 'margin-top:12px', onclick: async () => {
    let body; try { body = payload(); } catch (e) { return toast(e.message); }
    const p = await act(() => api('POST', '/hk/messages/preview', body)); if (!p) return;
    const aud = A.summary(), imp = importanceBox();
    const ok = await modal((close) => [h('h2', {}, 'Проверьте сообщение'), h('p', {}, h('b', {}, 'От имени: '), 'HealKap'),
      h('p', {}, h('b', {}, 'Куда: '), ['feed', 'chat'].filter((c) => st.channels.has(c)).map((c) => (c === 'chat' ? 'в чат' : 'в ленту')).join(' и ')), h('p', {}, h('b', {}, 'Кому: '), `${aud}. Получателей: ${p.recipients}`),
      body.body ? h('pre', { class: 'card' }, body.body) : null, st.media.length || st.location ? h('p', { class: 'muted' }, `Вложений: ${st.media.length}${st.location ? ', геолокация' : ''}`) : null,
      st.channels.has('chat') ? imp.el : null,
      h('p', { class: 'muted' }, 'Отправленное нельзя отозвать из панели.'), h('div', { class: 'row' }, h('button', { class: 'btn danger', onclick: () => close(true) }, 'Отправить'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]);
    if (!ok) return;
    // Выбранный тип входит в подтверждение: заново получаем его у сервера уже с ним.
    body.important = imp.get();
    const p2 = body.important ? await act(() => api('POST', '/hk/messages/preview', body)) : p; if (!p2) return;
    const r = await act(() => api('POST', '/hk/messages', { ...body, confirmToken: p2.confirmToken, confirm: true }), 'Сообщение отправлено');
    if (r) { text.value = ''; st.media = []; st.location = null; A.clear(); drawAtt(); if (preset?.onSent) preset.onSent(); else reload(); }
  } }, 'Предпросмотр и отправка');
  drawChan(); drawAtt();
  return h('div', { class: 'card' }, h('h2', {}, 'Сообщение от HealKap'), h('p', { class: 'muted' }, 'Отправляется от имени аккаунта HealKap. Можно приложить фото, видео, документ, аудио и геолокацию.'),
    text, h('div', { class: 'row', style: 'margin:8px 0' }, pickFile('Фото', 'image/*'), pickFile('Видео', 'video/*'), pickFile('Документ', '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods'), pickFile('Аудио', 'audio/*'), locBtn), attList,
    h('label', {}, 'Куда отправить'), chanBox, h('label', {}, 'Кому'), audBox, audExtra, sendBtn);
}
// Push уведомление от суперадмина: приходит на телефон даже при закрытом приложении и сохраняется в «Уведомлениях».
const PUSH_OPEN = [['notifications', 'Уведомления'], ['hk', 'Чат HealKap'], ['feed', 'Лента'], ['appointments', 'Записи'], ['schedule', 'График'], ['personal', 'Профиль']];
function hkPushCard() {
  const A = hkAudience();
  const title = h('input', { type: 'text', maxlength: 80, placeholder: 'Заголовок, например «HealKap»' });
  const text = h('textarea', { rows: 3, maxlength: 300, placeholder: 'Текст уведомления (до 300 символов)' });
  const left = h('small', { class: 'muted' }, '300');
  text.addEventListener('input', () => { left.textContent = String(300 - text.value.length); });
  let open = 'notifications';
  const openBox = h('div', { class: 'tabsub' });
  const drawOpen = () => openBox.replaceChildren(...PUSH_OPEN.map(([k, t]) => h('button', { class: 'chip ' + (open === k ? 'on' : ''), onclick: () => { open = k; drawOpen(); } }, t)));
  drawOpen();
  const sendBtn = h('button', { class: 'btn primary', style: 'margin-top:12px', onclick: async () => {
    let body; try {
      if (!title.value.trim()) throw new Error('Введите заголовок');
      if (!text.value.trim()) throw new Error('Введите текст');
      body = { title: title.value.trim(), body: text.value.trim(), open, audience: A.get() };
    } catch (e) { return toast(e.message); }
    const p = await act(() => api('POST', '/hk/push/preview', body)); if (!p) return;
    const imp = importanceBox();
    const ok = await modal((close) => [h('h2', {}, 'Проверьте уведомление'),
      h('div', { class: 'push-pv' }, h('img', { src: 'assets/healkap-ava.jpg?v=3', alt: '', width: 38, height: 38 }), h('div', {}, h('b', {}, body.title), h('span', {}, body.body))),
      h('p', {}, h('b', {}, 'Кому: '), `${A.summary()}. Получателей: ${p.recipients}`),
      h('p', {}, h('b', {}, 'Откроет: '), PUSH_OPEN.find(([k]) => k === open)[1]),
      imp.el,
      h('p', { class: 'muted' }, 'Придёт на телефон даже при закрытом приложении всем, кто разрешил уведомления. У всех появится в «Уведомлениях». Отозвать нельзя.'),
      h('div', { class: 'row' }, h('button', { class: 'btn danger', onclick: () => close(true) }, 'Отправить'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]);
    if (!ok) return;
    body.important = imp.get();
    const p2 = body.important ? await act(() => api('POST', '/hk/push/preview', body)) : p; if (!p2) return;
    const r = await act(() => api('POST', '/hk/push', { ...body, confirmToken: p2.confirmToken, confirm: true }), 'Уведомление отправлено');
    if (r) { title.value = ''; text.value = ''; left.textContent = '300'; A.clear(); }
  } }, 'Предпросмотр и отправка');
  return h('div', { class: 'card' }, h('h2', {}, 'Push уведомление'),
    h('p', { class: 'muted' }, 'Всплывает на экране телефона, даже когда приложение закрыто. Нажатие откроет выбранный раздел.'),
    field('Заголовок', title), field('Текст', text), left, h('label', {}, 'Что откроется при нажатии'), openBox, h('label', {}, 'Кому'), A.audBox, A.audExtra, sendBtn);
}
// Комментарии к посту HealKap: все, включая скрытые; скрыть/вернуть; ответить от имени HealKap.
async function hkCommentsModal(post) {
  const box = h('div', { class: 'list' });
  let list = [], next = null, started = false, busy = false;
  const draw = async (older = false) => {
    if (busy) return;
    busy = true;
    const cursor = older ? next : null;
    const r = await act(() => api('GET', `/hk/posts/${post.id}/comments?paged=true&limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`));
    busy = false;
    if (!r) {
      if (!started) box.replaceChildren(h('button', { class: 'btn', onclick: () => draw() }, 'Не удалось загрузить'));
      return;
    }
    const page = Array.isArray(r) ? r : r.items;
    if (!Array.isArray(page)) return;
    list = older ? [...new Map([...page, ...list].map(c => [c.id,c])).values()] : page;
    next = Array.isArray(r) ? null : r.next || null; started = true;
    // Ответы — под своим комментарием, со сдвигом.
    const byId = new Map(list.map((c) => [c.id, c])), rootOf = (c) => { let r = c, n = 0; while (r.replyTo && byId.has(r.replyTo) && n++ < 50) r = byId.get(r.replyTo); return r.id; };
    const kids = new Map(); list.forEach((c) => { if (c.replyTo && byId.has(c.replyTo)) { const k = rootOf(c); kids.set(k, [...(kids.get(k) || []), c]); } });
    const ordered = list.filter((c) => !(c.replyTo && byId.has(c.replyTo))).flatMap((c) => [c, ...(kids.get(c.id) || [])]);
    box.replaceChildren(...(next ? [h('button', { class: 'btn', onclick: () => draw(true) }, 'Показать ещё')] : []), ...(ordered.length ? ordered.map((c) => {
      const like = h('button', { class: 'btn sm' + (c.likedHk ? ' primary' : ''), title: 'Лайк от HealKap', onclick: async () => {
        const r = await act(() => api('POST', `/hk/comments/${c.id}/like`, { on: !c.likedHk })); if (r) { c.likedHk = r.liked; c.likes = r.likes; like.className = 'btn sm' + (r.liked ? ' primary' : ''); like.replaceChildren(icon('heart', 16), ' ' + r.likes); }
      } }, icon('heart', 16), ' ' + (c.likes || 0));
      return h('div', { style: c.replyTo ? 'margin-left:28px;padding-left:12px;border-left:2px solid rgba(255,255,255,.12)' : '' },
        h('div', { class: 'row sp' }, h('b', {}, c.author.hk ? 'HealKap · ответ платформы' : c.author.name), h('span', { class: 'muted' }, fmt(c.createdAt))),
        h('div', { style: c.hidden ? 'opacity:.5' : '' }, c.replyName ? h('span', { style: 'color:var(--hk-accent);font-weight:600' }, '@' + c.replyName + ' ') : null, c.body), c.hidden ? pill('Скрыт', 'red') : null,
        h('div', { class: 'row', style: 'margin-top:6px;flex-wrap:wrap;gap:6px' }, like,
          c.hidden ? null : h('button', { class: 'btn sm', onclick: () => setReply(c) }, 'Ответить'),
          c.author.hk
            ? h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmModal('Удалить ответ HealKap?', c.body, 'Удалить', true) && await act(() => api('POST', `/hk/comments/${c.id}/delete`, {}), 'Удалено')) draw(); } }, 'Удалить')
            : h('button', { class: 'btn sm' + (c.hidden ? '' : ' danger'), onclick: async () => {
              const reason = await askReason(c.hidden ? 'Вернуть комментарий' : 'Скрыть комментарий', c.body, { danger: !c.hidden, okLabel: c.hidden ? 'Вернуть' : 'Скрыть' });
              if (reason && await act(() => api('POST', `/hk/comments/${c.id}/${c.hidden ? 'restore' : 'hide'}`, { reason }), c.hidden ? 'Возвращён' : 'Скрыт')) draw();
            } }, c.hidden ? 'Вернуть' : 'Скрыть')));
    }) : [h('p', { class: 'muted' }, 'Комментариев пока нет')]));
  };
  let replyTo = null;
  const replyChip = h('div', { class: 'row sp', style: 'display:none;margin:8px 0 4px' });
  const setReply = (c) => {
    replyTo = c ? c.id : null;
    replyChip.style.display = c ? '' : 'none';
    replyChip.replaceChildren(...(c ? [h('span', { class: 'muted' }, 'Ответ для ', h('b', {}, c.author.name)), h('button', { class: 'btn sm', onclick: () => setReply(null) }, 'Отменить')] : []));
    text.placeholder = c ? 'Ответ для ' + c.author.name : 'Ответ от имени HealKap';
    if (c) text.focus();
  };
  const text = h('textarea', { rows: 2, maxlength: 1000, placeholder: 'Ответ от имени HealKap' });
  const send = h('button', { class: 'btn primary', onclick: async () => {
    const t = text.value.trim(); if (!t) return toast('Напишите текст');
    if (await act(() => api('POST', `/hk/posts/${post.id}/comments`, { body: t, replyTo }), 'Ответ опубликован')) { text.value = ''; setReply(null); draw(); }
  } }, 'Ответить');
  draw();
  await modal((close) => [h('h2', {}, 'Комментарии'), h('p', { class: 'muted' }, (post.body || '').slice(0, 140)), box, replyChip, text, h('div', { class: 'row', style: 'margin-top:8px' }, send, h('button', { class: 'btn', onclick: () => close(true) }, 'Закрыть'))]);
}
// Страница HealKap в приложении: о платформе, контакты, адрес, фото. Видна всем участникам.
async function hkPageCard() {
  const p = await api('GET', '/hk/page');
  const inp = (v, ph, max, mode = null) => h('input', { type: 'text', inputmode: mode, value: v || '', placeholder: ph, maxlength: max, autocomplete: 'off' });
  const about = h('textarea', { rows: 5, maxlength: 3000, placeholder: 'О платформе: кто мы, чем помогаем, как работаем' }); about.value = p.about || '';
  const address = inp(p.address, 'Город, улица, дом', 200), phone = inp(p.phone, '+374…', 40, 'tel'), email = inp(p.email, 'info@…', 120, 'email'),
    website = inp(p.website, 'https://…', 200, 'url'), hours = inp(p.hours, 'Ежедневно с 9:00 до 21:00', 200);
  // Аватарка HealKap: меняется сразу для всех (лента, чат, комментарии, звонки, страница HealKap).
  let avatar = p.avatar || null;
  const avaImg = h('img', { class: 'hk-ava-img', alt: 'Аватарка HealKap', src: avatar ? `${API}/hk/media/${avatar}` : `${BASE}/assets/healkap-ava.jpg?v=3` });
  const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: 'display:none' });
  const avaBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => file.click() }, 'Изменить фото платформы');
  file.addEventListener('change', async () => {
    const f = await cropFace(file); if (!f) return;
    avaBtn.disabled = true; avaBtn.textContent = 'Загружаю…';
    const m = await act(() => uploadMedia(f));
    if (m && m.kind === 'image') {
      const reason = await askReason('Аватарка HealKap', 'Новую аватарку сразу увидят все участники. Прежняя удалится из базы.', { okLabel: 'Применить' });
      if (reason && await act(() => api('PUT', '/hk/page', { avatar: m.id, reason }), 'Аватарка HealKap изменена')) { avatar = m.id; avaImg.src = `${API}/hk/media/${m.id}`; }
    }
    avaBtn.disabled = false; avaBtn.textContent = 'Изменить фото платформы';
  });
  const save = h('button', { class: 'btn primary', style: 'margin-top:12px', onclick: async () => {
    const reason = await askReason('Сохранить страницу HealKap', 'Изменения сразу увидят все участники. Убранные фото удалятся из базы.', { okLabel: 'Сохранить' }); if (!reason) return;
    await act(() => api('PUT', '/hk/page', { about: about.value, address: address.value, phone: phone.value, email: email.value, website: website.value, hours: hours.value, reason }), 'Страница HealKap сохранена');
  } }, 'Сохранить');
  return h('div', { class: 'card' }, h('h2', {}, 'Страница HealKap'), h('p', { class: 'muted' }, 'Открывается в приложении по нажатию на HealKap в ленте или в чате.'),
    h('div', { class: 'hk-ava-row' }, avaImg, h('div', {}, avaBtn, file)),
    field('О платформе', about), field('Адрес', address), field('Телефон', phone), field('Почта', email), field('Сайт', website), field('Часы работы', hours),
    save);
}
async function hkHistoryCard() {
  const rows = await api('GET', '/hk/messages');
  const toggle = async (r) => {
    const hide = !r.hidden;
    const reason = await askReason(hide ? 'Скрыть публикацию' : 'Вернуть публикацию', hide ? 'Она исчезнет из ленты и чата у всех получателей. Запись остаётся в базе.' : 'Публикация снова появится у получателей.', { danger: hide, okLabel: hide ? 'Скрыть' : 'Вернуть' });
    if (reason && await act(() => api('POST', `/hk/messages/${r.id}/${hide ? 'hide' : 'restore'}`, { reason }), hide ? 'Публикация скрыта' : 'Публикация возвращена')) reload();
  };
  return h('div', { class: 'card' }, h('h2', {}, 'Отправленные от HealKap'), rows.length ? foldList(rows.map((r) => h('div', {},
    h('div', { class: 'row' }, r.channels.map((c) => pill(c === 'chat' ? 'Чат' : 'Лента')), pill(({ all: 'Все', filter: 'По условиям' }[r.audience] || 'Выбранные')), r.hidden ? pill('Скрыто', 'red') : null, h('span', { class: 'muted' }, `получателей ${r.recipients}, прочитали ${r.read_count}`)),
    h('div', r.body ? { class: 'hk-body', 'data-no-i18n': '' } : { class: 'hk-body' }, r.body || (r.attachments ? 'Вложение' : 'Геолокация')),
    h('div', { class: 'muted hk-meta' }, `${fmt(r.created_at)}${r.attachments ? ` · вложений ${r.attachments}` : ''}${r.has_location ? ' · геолокация' : ''}${r.hidden ? ` · причина: ${r.hidden_reason}` : ''}`),
    r.channels.includes('feed') ? h('div', { class: 'hk-stats' }, h('span', {}, '♥ ', h('b', {}, r.likes)), h('span', {}, '💬 ', h('b', {}, r.comments)), h('span', {}, '👁 ', h('b', {}, r.views))) : null,
    h('div', { class: 'hk-acts' },
      r.channels.includes('feed') ? h('button', { class: 'btn sm', onclick: () => hkCommentsModal(r) }, `Комментарии${r.comments ? ` (${r.comments})` : ''}`) : null,
      h('button', { class: 'btn sm hk-hide' + (r.hidden ? '' : ' danger'), onclick: () => toggle(r) }, r.hidden ? 'Вернуть' : 'Скрыть'),
      h('button', { class: 'btn sm danger', onclick: async () => { if (await deleteHkPost(r)) reload(); } }, 'Удалить насовсем'))))) : h('p', { class: 'muted' }, 'Пока ничего не отправляли'));
}

// Режим обслуживания. Пока он включён, приложение и публичные страницы показывают экран обслуживания с этим текстом
// и сами открываются, когда работы закончатся. Аккаунты из списка доступа пользуются платформой как обычно.
const MAINT_DEFAULT = 'Мы обновляем HealKap. Скоро всё снова заработает, приложение откроется само.';
function maintCard(s, reload) {
  const m = s.maintenance || { enabled: false };
  let allow = (s.maintenanceAllow || []).slice();
  const msg = h('textarea', { rows: 3, maxlength: 500, placeholder: MAINT_DEFAULT }); msg.value = m.message || '';
  const toggle = m.enabled
    ? h('button', { class: 'btn primary', onclick: () => act(() => api('POST', '/settings/maintenance/disable', {}), 'Платформа снова работает').then(reload) }, 'Вернуть платформу в рабочий режим')
    : h('button', { class: 'btn danger', onclick: async () => {
        const r = await askReason('Включить режим обслуживания', 'Приложение и публичные страницы закроются для всех, кроме аккаунтов из списка доступа.', { danger: true, okLabel: 'Включить' });
        if (r) act(() => api('POST', '/settings/maintenance/enable', { confirm: true, reason: r, message: msg.value.trim() || MAINT_DEFAULT }), 'Режим обслуживания включён').then(reload);
      } }, 'Включить режим обслуживания');
  // Список доступа
  const list = h('div', { class: 'mt-list' });
  const save = (ids, ok) => act(() => api('PUT', '/settings/maintenance/allow', { ids }), ok);
  const draw = () => {
    list.replaceChildren(...(allow.length ? allow.map((a) => h('div', { class: 'mt-row' },
      h('div', { class: 'mt-who' }, h('b', {}, a.name), h('small', { class: 'muted' }, `${ROLE_RU[a.role] || a.role}${a.login ? ' · @' + a.login : ''}`)),
      h('button', { class: 'btn sm', onclick: async () => { const next = allow.filter((x) => x.id !== a.id); if (await save(next.map((x) => x.id), 'Доступ убран')) { allow = next; draw(); } } }, 'Убрать')))
      : [h('p', { class: 'muted', style: 'margin:0' }, 'Пока никого. Во время обслуживания платформа закрыта для всех.')]));
  };
  draw();
  const q = h('input', { type: 'search', placeholder: 'Найти по имени или логину', autocomplete: 'off' });
  const found = h('div', { class: 'mt-list' });
  let tm = 0;
  q.addEventListener('input', () => {
    clearTimeout(tm);
    const v = q.value.trim(); if (v.length < 2) { found.replaceChildren(); return; }
    tm = setTimeout(async () => {
      let rows = []; try { rows = await api('GET', `/accounts?limit=8&q=${encodeURIComponent(v)}`); } catch (_) {}
      found.replaceChildren(...rows.filter((r) => !allow.some((a) => a.id === r.id)).map((r) => h('div', { class: 'mt-row' },
        h('div', { class: 'mt-who' }, h('b', {}, r.display_name), h('small', { class: 'muted' }, ROLE_RU[r.role] || r.role)),
        h('button', { class: 'btn sm primary', onclick: async () => {
          const next = allow.concat({ id: r.id, name: r.display_name, role: r.role });
          if (await save(next.map((x) => x.id), 'Доступ открыт')) { allow = next; draw(); found.replaceChildren(); q.value = ''; }
        } }, 'Добавить'))));
    }, 300);
  });
  return [block('Режим обслуживания', { desc: m.enabled ? 'Сейчас включён: пользователи видят экран обслуживания.' : 'Сейчас платформа работает как обычно.', actions: [toggle] },
    m.enabled ? (m.message ? h('p', {}, m.message) : null) : h('label', { class: 'mt-lbl' }, 'Текст на экране обслуживания', msg)),
    block('Доступ во время обслуживания', { desc: 'Эти аккаунты входят в приложение и пользуются им, пока у остальных идут работы.' }, list, q, found)];
}
async function pgLook(el) {
  const s = await api('GET', '/settings');
  el.append(lookCard(s), await rowSpeedCard());
}
async function pgHkMsg(el) { el.append(hkComposerCard()); el.append(await hkHistoryCard()); }
async function pgHkPush(el) { el.append(hkPushCard()); }
// ---- Заметки владельца (HKS) ----
// Личное облако супер админа: текст, фото, видео и документы. Сервер хранит всё зашифрованным (routes/owner-notes.js).
// Заметка открывается отдельной страницей (pgNote). Текст сохраняется сам: через секунду после ввода и при уходе со страницы; файлы загружаются сразу, до 500 МБ каждый.
const NOTE_FILE_MAX = 500 * 1024 * 1024;
const noteFileUrl = (f) => `${API}/notes/files/${f.id}`;
const noteWhen = (d) => new Date(d).toLocaleDateString(LOC, { day: '2-digit', month: '2-digit', year: 'numeric' });
function noteUpload(noteId, file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${API}/notes/${noteId}/files?name=${encodeURIComponent(file.name || 'file')}`);
    x.setRequestHeader('content-type', 'application/octet-stream'); x.setRequestHeader('x-hk-csrf', '1');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch {} if (x.status === 200) resolve(d); else reject(new Error(ERR[d.error] || (x.status === 413 ? 'Файл больше 500 МБ' : 'Не удалось загрузить файл'))); };
    x.onerror = () => reject(new Error('Нет связи с сервером'));
    x.send(file);
  });
}
// onDelete — удалить файл прямо из просмотра (в самой заметке фото без кнопок, как на iPhone).
function noteViewer(f, onDelete) {
  return modal((close) => [h('div', { class: 'nt-view' }, f.kind === 'video' ? h('video', { src: noteFileUrl(f), controls: true, playsinline: true, autoplay: true }) : h('img', { src: noteFileUrl(f), alt: '' })),
    h('div', { class: 'row' }, h('a', { class: 'btn', href: noteFileUrl(f), download: f.name }, 'Скачать'), onDelete ? h('button', { class: 'btn danger', onclick: () => { close(null); onDelete(f); } }, 'Удалить') : null, h('button', { class: 'btn primary', onclick: () => close(null) }, 'Закрыть'))]);
}
function noteFileNode(f, onDelete) {
  const del = onDelete ? h('button', { class: 'nt-del', 'aria-label': 'Удалить файл', title: 'Удалить файл', onclick: (e) => { e.stopPropagation(); onDelete(f); } }, icon('trash', 16)) : null;
  if (f.kind === 'image' || f.kind === 'video') {
    return h('button', { class: 'nt-tile', type: 'button', onclick: () => noteViewer(f, onDelete) },
      f.kind === 'image' ? h('img', { src: noteFileUrl(f), alt: '', loading: 'lazy' }) : h('video', { src: noteFileUrl(f) + '#t=0.1', preload: 'metadata', muted: true, playsinline: true }),
      f.kind === 'video' ? h('span', { class: 'nt-play' }, icon('video', 18)) : null);
  }
  return h('div', { class: 'att nt-doc' }, h('span', { class: 'att-ico' }, icon(f.kind === 'audio' ? 'msg' : 'file', 20)),
    h('div', { class: 'att-t' }, h('b', { 'data-no-i18n': '' }, f.name), h('small', {}, `${KIND_RU[f.kind] || 'Файл'} · ${fmtSize(f.size)}`),
      f.kind === 'audio' ? h('audio', { src: noteFileUrl(f), controls: true, preload: 'none' }) : null),
    h('a', { class: 'btn sm', href: noteFileUrl(f), target: '_blank', rel: 'noopener', download: f.name }, 'Открыть'), del);
}
const noteMedia = (files, onDelete) => {
  const media = files.filter((f) => f.kind === 'image' || f.kind === 'video'), docs = files.filter((f) => !media.includes(f));
  return [media.length ? h('div', { class: 'nt-grid' }, media.map((f) => noteFileNode(f, onDelete))) : null,
    docs.length ? h('div', { class: 'att-list' }, docs.map((f) => noteFileNode(f, onDelete))) : null];
};

// Открытая заметка живёт здесь, а не в разметке: повторная отрисовка и «вперёд» в истории показывают тот же текст.
// saved — что уже лежит на сервере, chain — очередь сохранений (по одному, чтобы новая заметка не создалась дважды).
var noteCur = null, noteChain = Promise.resolve(), noteOnLeave = null, noteView = null;   // noteView — поиск и прокрутка списка, чтобы вернуться туда же
const noteOpen = (n, q = '') => { noteView = { q, y: window.scrollY }; noteCur = n ? { ...n, files: [...n.files] } : { id: null, title: '', body: '', files: [] }; noteCur.saved = { title: noteCur.title, body: noteCur.body }; noteCur.busy = 0; go('note'); };
function noteLeave() { const f = noteOnLeave; noteOnLeave = null; f?.(); }
function noteSave(n, force = false) {
  const run = async () => {
    const title = n.title.trim(), body = n.body;
    if (n.removed) return;
    if (!n.id) { if (!force && !title && !body.trim()) return; n.id = (await api('POST', '/notes', { title, body })).id; }
    else if (title === n.saved.title && body === n.saved.body) return;
    else await api('PATCH', `/notes/${n.id}`, { title, body });
    n.saved = { title, body };
  };
  const p = noteChain.then(run); noteChain = p.catch(() => {}); return p;
}
// Пустая заметка (без текста и файлов) не остаётся.
const noteTidy = async (n) => { if (n.id && !n.removed && !n.busy && !n.files.length && !n.title.trim() && !n.body.trim()) { n.removed = true; await api('DELETE', `/notes/${n.id}`).catch(() => {}); } };
const noteBack = () => (depth > 0 ? history.back() : go('notes'));

// Рисунок пальцем или пером: чёрный лист на весь экран, четыре цвета, отмена штриха. «Готово» отдаёт PNG, он ложится в заметку как фото.
function noteDraw(done) {
  const cv = h('canvas', { class: 'nt-cv' }), g = cv.getContext('2d'), strokes = [], COLORS = ['#ffffff', '#0D8AF7', '#27EC43', '#E70D0D'];
  let color = COLORS[0], cur = null;
  const line = (c, st) => {
    c.strokeStyle = c.fillStyle = st.color; c.lineWidth = 4; c.lineCap = c.lineJoin = 'round'; const p = st.pts;
    c.beginPath(); c.moveTo(p[0][0], p[0][1]);
    if (p.length === 1) { c.arc(p[0][0], p[0][1], 2, 0, 7); c.fill(); return; }
    for (let i = 1; i < p.length - 1; i++) c.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
    c.lineTo(p[p.length - 1][0], p[p.length - 1][1]); c.stroke();
  };
  const paint = () => {
    const d = window.devicePixelRatio || 1, w = window.innerWidth, H = window.innerHeight;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(w * d); cv.height = Math.round(H * d); }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, H); strokes.forEach((st) => line(g, st));
  };
  const at = (e) => [e.clientX, e.clientY];
  cv.addEventListener('pointerdown', (e) => { if (cur) return; e.preventDefault(); cv.setPointerCapture(e.pointerId); cur = { id: e.pointerId, color, pts: [at(e)] }; strokes.push(cur); paint(); });
  cv.addEventListener('pointermove', (e) => { if (cur?.id !== e.pointerId) return; for (const x of (e.getCoalescedEvents?.() || [])) cur.pts.push(at(x)); cur.pts.push(at(e)); paint(); });
  const end = (e) => { if (cur?.id === e.pointerId) cur = null; };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  const close = (f) => { wrap.remove(); done(f); };
  const cancel = async () => { if (strokes.length && !await confirmModal('Удалить рисунок?', 'Рисунок не сохранится в заметке.', 'Удалить', true).catch(() => false)) return; close(null); };
  const save = () => {
    if (!strokes.length) return close(null);
    // В заметку идёт только нарисованное, с небольшими полями.
    const xs = strokes.flatMap((x) => x.pts.map((p) => p[0])), ys = strokes.flatMap((x) => x.pts.map((p) => p[1])), P = 24, k = 2;
    const x0 = Math.min(...xs) - P, y0 = Math.min(...ys) - P, w = Math.max(...xs) + P - x0, H = Math.max(...ys) + P - y0;
    const out = document.createElement('canvas'); out.width = Math.round(w * k); out.height = Math.round(H * k); const c = out.getContext('2d');
    c.fillStyle = '#000'; c.fillRect(0, 0, out.width, out.height); c.setTransform(k, 0, 0, k, -x0 * k, -y0 * k); strokes.forEach((st) => line(c, st));
    out.toBlob((b) => (b ? close(new File([b], 'Рисунок.png', { type: 'image/png' })) : toast('Не удалось сохранить рисунок')), 'image/png');
  };
  const cap = (ic, label, fn) => h('button', { class: 'nt-cap', type: 'button', title: label, 'aria-label': label, onclick: fn }, icon(ic, 24));
  const dots = COLORS.map((c, i) => h('button', { type: 'button', class: i ? '' : 'on', 'aria-label': 'Цвет', onclick: (e) => { color = c; dots.forEach((x) => x.classList.toggle('on', x === e.currentTarget)); } }, h('i', { style: 'background:' + c })));
  const wrap = h('div', { class: 'nt-draw' }, cv, h('div', { class: 'nt-draw-top' }, cap('x', 'Отмена', cancel), h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Готово')),
    h('div', { class: 'nt-draw-bot' }, h('div', { class: 'nt-cap nt-dots' }, dots), cap('undo', 'Отменить штрих', () => { strokes.pop(); paint(); })));
  const fit = () => (wrap.isConnected ? paint() : window.removeEventListener('resize', fit)); window.addEventListener('resize', fit);
  document.activeElement?.blur(); document.body.append(wrap); paint();
  return wrap;
}

async function pgNote(el) {
  if (!noteCur || noteCur.removed) { noteCur = { id: null, title: '', body: '', files: [], saved: { title: '', body: '' }, busy: 0 }; }
  const n = noteCur;
  const title = h('input', { type: 'text', maxlength: 200, placeholder: 'Заголовок', value: n.title, class: 'nt-title', enterkeyhint: 'next' });
  const body = h('textarea', { rows: 1, maxlength: 100000, placeholder: 'Текст заметки', class: 'nt-body' });
  body.value = n.body;
  const grow = () => { const y = window.scrollY; body.style.height = 'auto'; body.style.height = body.scrollHeight + 'px'; if (window.scrollY !== y) window.scrollTo(0, y); };   // поле растёт вместе с текстом, листается страница
  let timer = 0;
  const typed = () => { n.title = title.value; n.body = body.value; clearTimeout(timer); timer = setTimeout(() => noteSave(n).catch(() => {}), 1000); };
  title.addEventListener('input', typed); body.addEventListener('input', () => { grow(); typed(); });
  // Список задач: обычные строки со знаком в начале, поэтому хранятся в тексте заметки. Кнопка ставит, отмечает и убирает знак.
  const lineAt = (pos) => { const a = body.value.lastIndexOf('\n', pos - 1) + 1, e = body.value.indexOf('\n', pos); return [a, e < 0 ? body.value.length : e]; };
  const setMark = (a, from, to, pos) => { body.setRangeText(to, a, a + from.length); const p = Math.max(a, pos + to.length - from.length); body.setSelectionRange(p, p); grow(); typed(); };
  const markOf = (a) => (/^[○✓] /.exec(body.value.slice(a, a + 2)) || [''])[0];
  const task = () => {
    if (document.activeElement !== body) { body.focus(); body.setSelectionRange(body.value.length, body.value.length); }
    const pos = body.selectionStart, [a] = lineAt(pos), m = markOf(a);
    setMark(a, m, m === '' ? '○ ' : m === '○ ' ? '✓ ' : '', pos);
  };
  body.addEventListener('click', () => {   // касание самого знака отмечает задачу
    const pos = body.selectionStart; if (pos !== body.selectionEnd) return;
    const [a] = lineAt(pos), m = markOf(a); if (m && pos - a <= 1) { setMark(a, m, m === '○ ' ? '✓ ' : '○ ', a + 2); hap('success'); }
  });
  body.addEventListener('keydown', (e) => {   // Enter продолжает список, на пустой задаче заканчивает его
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || body.selectionStart !== body.selectionEnd) return;
    const pos = body.selectionStart, [a, end] = lineAt(pos), m = markOf(a); if (!m || pos < a + 2) return;
    e.preventDefault();
    if (end === a + 2) return setMark(a, m, '', pos);
    body.setRangeText('\n○ ', pos, pos, 'end'); grow(); typed();
  });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); body.focus(); } });
  const box = h('div', { class: 'nt-files' }), prog = h('div', { class: 'att-list' });
  const delFile = async (f) => {
    if (!await confirmModal('Удалить файл?', f.name, 'Удалить', true).catch(() => false)) return;
    if (await act(() => api('DELETE', `/notes/files/${f.id}`), 'Файл удалён') === null) return;
    n.files = n.files.filter((x) => x.id !== f.id); draw();
  };
  const draw = () => { box.replaceChildren(...noteMedia(n.files, delFile).filter(Boolean)); grow(); };   // с файлами поле короче: они сразу под текстом
  const inp = h('input', { type: 'file', multiple: true, style: 'display:none' });
  inp.addEventListener('change', () => { const files = [...inp.files]; inp.value = ''; addFiles(files); });
  const addFiles = async (files) => {
    n.busy++;
    for (const f of files) {
      if (n.removed) break;
      if (f.size > NOTE_FILE_MAX) { toast(`«${f.name}» больше 500 МБ`); continue; }
      const pct = h('small', {}, 'Загрузка 0%'), row = h('div', { class: 'att' }, h('span', { class: 'att-ico' }, icon('up', 20)), h('div', { class: 'att-t' }, h('b', { 'data-no-i18n': '' }, f.name), pct));
      prog.append(row); row.scrollIntoView({ block: 'nearest' });
      try {
        await noteSave(n, true);
        const r = await noteUpload(n.id, f, (p) => { pct.textContent = p < 100 ? `Загрузка ${p}%` : 'Шифрование…'; });
        n.files.push({ ...r, createdAt: new Date().toISOString() }); draw(); hap('success');
      } catch (e) { if (!n.removed) { hap('error'); toast(e.message); } }
      row.remove();
    }
    n.busy--;
    // Со страницы уже ушли, а файл догрузился: список показывает его сразу.
    if (!el.isConnected) { await noteTidy(n); if (state.page === 'notes') render(); }
  };
  const remove = async () => {
    if (!await confirmModal('Удалить заметку?', 'Заметка и все её файлы будут удалены без возможности восстановления.', 'Удалить', true).catch(() => false)) return;
    clearTimeout(timer); await noteChain;
    if (n.id && await act(() => api('DELETE', `/notes/${n.id}`), 'Заметка удалена') === null) return;
    n.removed = true; noteBack();
  };
  const done = async () => {
    clearTimeout(timer);
    if (await act(() => noteSave(n)) === null) return;   // не сохранилось (нет связи): остаёмся на странице, текст цел
    noteBack();
  };
  const text = () => [title.value.trim(), body.value.trim()].filter(Boolean).join('\n\n');
  const copy = () => act(() => navigator.clipboard.writeText(text()), 'Скопировано');
  const share = async () => {
    if (!text()) return toast('Заметка пустая');
    if (!navigator.share) return copy();
    try { await navigator.share({ text: text() }); } catch {}   // закрыли окно «Поделиться»
  };
  // «Ещё»: меню под кнопкой, как на iPhone; касание мимо закрывает.
  let menu = null; const closeMenu = () => { menu?.remove(); menu = null; };
  const more = () => {
    const it = (ic, label, fn, cls = '') => h('button', { type: 'button', class: cls, onclick: () => { closeMenu(); fn(); } }, icon(ic, 22), h('span', {}, label));
    menu = h('div', { class: 'nt-menu-bg', onclick: (e) => { if (e.target === menu) closeMenu(); } }, h('div', { class: 'nt-menu', role: 'menu' },
      it('copy', 'Скопировать текст', () => (text() ? copy() : toast('Заметка пустая'))), it('clip', 'Прикрепить файл', () => inp.click()), it('trash', 'Удалить заметку', remove, 'red')));
    const r = document.querySelector('header.nt-top').getBoundingClientRect(); menu.firstChild.style.top = r.bottom + 'px'; menu.firstChild.style.right = Math.max(16, window.innerWidth - r.right + 4) + 'px';
    document.body.append(menu);
  };
  let pad = null;
  const draws = () => { if (!pad) pad = noteDraw((f) => { pad = null; if (f) addFiles([f]); }); };
  const btn = (ic, label, onclick, cls = '') => h('button', { class: cls, type: 'button', title: label, 'aria-label': label, onclick }, icon(ic, 24));
  document.querySelector('header.nt-top')?.replaceChildren(btn('back', 'Назад', done, 'nt-cap'),
    h('div', { class: 'nt-cap' }, btn('share', 'Поделиться', share), btn('more', 'Ещё', more, 'nt-more')));
  // Нижняя панель: нажатие не забирает фокус у текста, клавиатура остаётся открытой.
  const tools = h('div', { class: 'nt-tools' }, h('div', { class: 'nt-cap' }, btn('checks', 'Список задач', task), btn('clip', 'Добавить фото, видео или документ', () => inp.click()), btn('pen', 'Рисунок', draws)),
    btn('compose', 'Новая заметка', () => { const v = noteView; noteOpen(null); noteView = v; }, 'nt-cap'));
  tools.addEventListener('mousedown', (e) => e.preventDefault());
  const when = h('span', { 'data-no-i18n': '' }, new Date(n.updatedAt || Date.now()).toLocaleString(LOC, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
  const sheet = h('div', { class: 'nt-page' }, h('div', { class: 'nt-date' }, when), title, body, box, prog, inp);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) { body.focus(); body.setSelectionRange(body.value.length, body.value.length); } });   // касание пустого места под текстом
  el.append(sheet, tools);
  // Клавиатура iPhone закрывает низ страницы: панель поднимается над ней.
  const vv = window.visualViewport, lift = () => { const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop); tools.style.transform = kb > 80 ? `translateY(${-kb}px)` : ''; };
  vv?.addEventListener('resize', lift); vv?.addEventListener('scroll', lift);
  draw();
  const hidden = () => { if (document.hidden) { clearTimeout(timer); noteSave(n).catch(() => {}); } };   // приложение свернули
  document.addEventListener('visibilitychange', hidden); window.addEventListener('resize', grow);
  noteOnLeave = () => {
    closeMenu(); pad?.remove(); pad = null;
    vv?.removeEventListener('resize', lift); vv?.removeEventListener('scroll', lift);
    clearTimeout(timer); document.removeEventListener('visibilitychange', hidden); window.removeEventListener('resize', grow);
    if (n.removed) return;
    const p = noteSave(n).then(() => noteTidy(n));
    noteChain = p.catch(() => {});   // список ждёт этого сохранения
    p.catch(async (e) => {
      if (!state.me) return;
      hap('error');
      if (await confirmModal('Заметка не сохранена', e.message, 'Вернуться к заметке').catch(() => false)) { noteCur = n; go('note'); }
    });
  };
  if (!n.id && !n.title && !n.body) title.focus();
}

async function pgNotes(el) {
  await noteChain;   // только что закрытая заметка сначала сохраняется
  const all = await api('GET', '/notes'), view = noteView; noteView = null; let q = view?.q || '';
  const list = h('div', { class: 'nt-list' });
  const draw = () => {
    const s = q.toLowerCase(), rows = all.filter((n) => !s || n.title.toLowerCase().includes(s) || n.body.toLowerCase().includes(s) || n.files.some((f) => f.name.toLowerCase().includes(s)));
    list.replaceChildren(...(rows.length ? rows.map((n) => {
      // Все блоки одной высоты: заголовок, под ним одной строкой дата и начало текста. Вложение: одна миниатюра справа.
      const lines = n.body.split('\n').map((x) => x.trim()).filter(Boolean), head = n.title || lines.shift() || '', text = lines.join(' ').slice(0, 200);
      const num = (k) => n.files.filter((f) => f.kind === k).length, img = num('image'), vid = num('video'), docs = n.files.length - img - vid;
      const info = text ? [h('span', { 'data-no-i18n': '' }, text)]
        : [img ? `Фото: ${img}` : '', vid ? `Видео: ${vid}` : '', docs ? `Документы: ${docs}` : ''].filter(Boolean).map((x) => h('span', {}, x));
      const pic = n.files.find((f) => f.kind === 'image');
      return h('button', { class: 'card nt-card', type: 'button', onclick: () => noteOpen(n, q) },
        h('span', { class: 'nt-txt' }, h('b', head ? { 'data-no-i18n': '' } : {}, head.slice(0, 120) || 'Без названия'),
          h('small', {}, h('time', {}, noteWhen(n.updatedAt)), info.length ? info : h('span', {}, 'Нет текста'))),
        n.files.length ? h('span', { class: 'nt-th' }, pic ? h('img', { src: noteFileUrl(pic), alt: '', loading: 'lazy' }) : icon(vid ? 'video' : 'file', 20)) : null);
    }) : [h('div', { class: 'card nt-empty' }, h('b', {}, all.length ? 'Ничего не найдено' : 'Заметок пока нет'), h('p', { class: 'muted' }, all.length ? 'Попробуйте другой запрос.' : 'Сохраняйте сюда тексты, фото, видео и документы. Видны они только вам.'))]));
  };
  const find = searchBox('Поиск по заметкам', (v) => { q = v; draw(); }); find.value = q;
  el.append(h('div', { class: 'nt-secure nt-banner' }, icon('shield', 18), h('span', {}, h('b', {}, 'HKS'), ' Заметки и файлы хранятся зашифрованными. Открыть их может только владелец в этой панели.')),
    h('div', { class: 'row nt-bar' }, find, h('button', { class: 'btn primary nt-new', 'aria-label': 'Новая заметка', title: 'Новая заметка', onclick: () => noteOpen(null, q) }, icon('compose', 22))), list);
  draw();
  if (view?.y) window.scrollTo(0, view.y);
}

async function pgHkPage(el) { el.append(await hkPageCard()); }
// Валюта маркетплейса и зарплат: выбор, перевод действующих цен по курсу («было и станет») и отмена последней смены.
async function currencyCard() {
  const d = await api('GET', '/settings/currency'), name = (c) => `${CUR[c][1]}, ${CUR[c][0]}`;
  const n = (list, c) => (list.find((x) => x.currency === c) || { n: 0 }).n, last = d.runs.find((r) => !r.reverted_at);
  const other = d.all.filter((c) => c !== d.currency && (n(d.products, c) || n(d.salaries, c)));
  const change = async () => {
    const to = h('select', {}, d.all.map((c) => h('option', { value: c, selected: c === d.currency }, name(c)))), box = h('div'), sal = h('input', { type: 'checkbox' });
    const inp = Object.fromEntries(d.all.map((c) => [c, h('input', { type: 'text', inputmode: 'decimal', placeholder: 'Пусто: оставить в прежней валюте' })]));
    const fill = () => {
      const cs = d.all.filter((c) => c !== to.value && (n(d.products, c) || n(d.salaries, c)));
      box.replaceChildren(...cs.map((c) => field(`Курс: сколько ${CUR[c][0]} в 1 ${CUR[to.value][0]}`, inp[c])), ...(cs.some((c) => n(d.salaries, c)) ? [h('label', { class: 'chk' }, sal, 'Перевести и оклады')] : []));
    };
    to.onchange = fill; fill();
    const v = await formModal('Валюта HealMarket и зарплат', [field('Валюта новых товаров и окладов', to), box, h('p', { class: 'muted' }, 'Сами по себе числа не пересчитываются. Чтобы перевести действующие цены, введите курс: дальше покажем, что было и что станет. Оформленные заказы и начисленные зарплаты останутся в прежней валюте.')], 'Далее', () => {
      const rates = {};
      for (const c of d.all) { const s = inp[c].value.trim().replace(/\s/g, '').replace(',', '.'); if (c === to.value || !s || !inp[c].isConnected) continue; if (!(+s > 0)) throw new Error('Укажите курс числом'); rates[c] = +s; }
      return { to: to.value, rates, salaries: sal.isConnected && sal.checked };
    });
    if (!v) return;
    const p = await act(() => api('POST', '/settings/currency/preview', v)); if (!p) return;
    if (!p.count && v.to === d.currency) { toast('Введите курс, чтобы перевести цены'); return; }
    const why = h('textarea', { rows: 2, placeholder: 'Причина' });
    const ok = await formModal('Проверьте, что изменится', [
      h('p', { class: 'muted' }, `Валюта новых товаров и окладов: ${name(v.to)}`),
      p.count ? h('div', { class: 'list cur-list' }, p.items.map((x) => h('div', { class: 'row sp', style: 'flex-wrap:nowrap;gap:12px' }, h('span', { style: 'min-width:0;overflow-wrap:anywhere' }, x.kind === 'salary' ? h('span', {}, h('small', { class: 'muted' }, 'Оклад'), ' ') : null, h('b', {}, x.name)), h('span', { style: 'text-align:right;flex-shrink:0' }, h('s', { class: 'muted' }, x.before), h('br'), h('b', {}, x.after)))))
        : h('p', {}, 'Действующие цены и оклады не меняются и остаются в прежней валюте.'),
      p.count > p.items.length ? h('p', { class: 'muted' }, `Показаны первые ${p.items.length} из ${p.count}`) : null, field('Причина (попадёт в журнал)', why)].filter(Boolean), 'Подтвердить', () => { if (why.value.trim().length < 3) throw new Error('Укажите причину'); return why.value.trim(); });
    if (ok && await act(() => api('PUT', '/settings/currency', { ...v, check: p.check, reason: ok }), 'Сохранено')) reload();
  };
  return block('Валюта', { desc: 'HealMarket и зарплаты персонала. У услуг медцентров и подписок валюта своя.', actions: [btnP(other.length ? 'Сменить или перевести цены' : 'Сменить', change),
    last ? btnS('Отменить последнюю смену', async () => {
      const r = await askReason('Отменить последнюю смену', 'Вернутся прежняя валюта и прежние суммы. Цены, которые продавцы успели поправить сами, останутся как есть.', { danger: true, okLabel: 'Отменить смену' });
      const x = r && await act(() => api('POST', '/settings/currency/revert', { id: last.id, reason: r })); if (x) { toast(x.skipped ? `Возвращено: ${x.items}. Поправлены вручную и не тронуты: ${x.skipped}` : `Возвращено: ${x.items}`); reload(); }
    }) : null] },
  h('p', {}, 'Сейчас: ', h('b', {}, name(d.currency))),
  other.map((c) => h('p', { class: 'muted' }, `Осталось в другой валюте (${CUR[c][0]}): товаров ${n(d.products, c)}, окладов ${n(d.salaries, c)}`)),
  last ? h('p', { class: 'muted' }, `Последняя смена: ${fmt(last.created_at)}, ${CUR[last.from === last.to ? Object.keys(last.rates)[0] : last.from][0]} → ${CUR[last.to][0]}${Object.entries(last.rates).map(([c, r]) => `, курс ${String(r).replace('.', ',')} ${CUR[c][0]}`).join('')}`) : null);
}
async function pgPlatform(el) {
  const s = await api('GET', '/settings');
  // Регистрация новых пользователей в приложении (логин и пароль). Вход уже зарегистрированных не меняется.
  const regOn = (s.authMethods || { phoneRegistration: true }).phoneRegistration !== false;
  el.append(block('Регистрация', { desc: regOn ? 'Сейчас новые пользователи могут зарегистрироваться в приложении.' : 'Регистрация новых пользователей закрыта. Те, кто уже зарегистрирован, входят как обычно.' },
    h('button', { class: regOn ? 'btn danger' : 'btn primary', onclick: async () => {
      const r = await askReason(regOn ? 'Закрыть регистрацию' : 'Открыть регистрацию', regOn ? 'Новые пользователи не смогут создать аккаунт.' : 'Новые пользователи снова смогут создать аккаунт.', regOn ? { danger: true, okLabel: 'Закрыть' } : { okLabel: 'Открыть' });
      if (r) act(() => api('PUT', '/settings/auth-methods', { phoneRegistration: !regOn, reason: r }), regOn ? 'Регистрация закрыта' : 'Регистрация открыта').then(reload);
    } }, regOn ? 'Закрыть регистрацию' : 'Открыть регистрацию')));
  // Режим чтения: новый человек сначала только читает. Без писем на сервере не включается: почту нечем подтвердить.
  const ro = s.readOnly;
  el.append(block('Режим чтения', { desc: ro.enabled ? 'Включён. Новый пациент читает, а пишет и записывается, когда подтвердит почту, создаст ключ, заполнит анкету и поставит фото. Врач читает, пока вы не одобрите его регистрацию.' : 'Выключен. Новые пациенты сразу пользуются всем. Нынешних аккаунтов режим не касается.' },
    ro.enabled && ro.waiting ? h('p', { class: 'muted' }, `Сейчас только читают: ${ro.waiting}`) : null,
    !ro.enabled && !ro.mail ? h('p', { class: 'muted' }, 'Чтобы включить, сначала подключите почту на сервере.') : null,
    h('button', { class: ro.enabled ? 'btn danger' : 'btn primary', disabled: !ro.enabled && !ro.mail, onclick: async () => {
      const r = await askReason(ro.enabled ? 'Выключить режим чтения' : 'Включить режим чтения', ro.enabled ? 'Все, кто ещё не прошёл шаги, сразу откроются. Кому доступ закрыл HealKap, те останутся закрыты.' : 'Включайте, когда у людей уже новая версия приложения: старая не покажет, какие шаги остались.', ro.enabled ? { danger: true, okLabel: 'Выключить' } : { okLabel: 'Включить' });
      if (r) act(() => api('PUT', '/settings/read-only', { enabled: !ro.enabled, reason: r }), ro.enabled ? 'Режим чтения выключен' : 'Режим чтения включён').then(reload);
    } }, ro.enabled ? 'Выключить режим чтения' : 'Включить режим чтения')));
  el.append(await currencyCard());
  // Режим обслуживания: текст для экрана, включение/выключение и доступ для своих (тестировщиков).
  el.append(...maintCard(s, reload));
  // Функции платформы: переключатель включён — функция работает, выключен — функция временно отключена для всех.
  // Сохраняется сразу при переключении (без кнопки «Сохранить»); при ошибке переключатель возвращается назад.
  const FEATURE_RU = { 'feed.publish': 'Посты врачей и медцентров в ленте', 'marketplace.publish': 'Публикация в HealMarket', 'capsule.priority': 'Приоритет в бегущей строке капсул', booking: 'Запись на приём', stats: 'Статистика', 'profile.extended': 'Расширенный профиль' };
  const feats = ['marketplace.publish', 'feed.publish', 'capsule.priority', 'booking', 'stats', 'profile.extended'];
  let offNow = [...s.disabledFeatures];
  const inputs = feats.map((k) => {
    const inp = h('input', { type: 'checkbox', value: k, checked: !offNow.includes(k) });
    inp.onchange = async () => {
      const on = inp.checked;
      const off = [...offNow.filter((f) => !feats.includes(f)), ...inputs.filter((i) => !i.checked).map((i) => i.value)];
      inputs.forEach((i) => { i.disabled = true; });
      const ok = await act(() => api('PUT', '/settings/disabled-features', { features: off, reason: (on ? 'Включено: ' : 'Выключено: ') + FEATURE_RU[k] }), on ? 'Включено' : 'Выключено');
      if (ok) offNow = off; else inp.checked = !on;
      inputs.forEach((i) => { i.disabled = false; });
    };
    return inp;
  });
  el.append(block('Отключение функций', { desc: 'Выключенная функция временно не работает ни у кого, независимо от тарифа. Сохраняется сразу.' }, h('div', {}, inputs.map((inp) => h('label', { class: 'chk' }, inp, FEATURE_RU[inp.value])))));
}

// HealKoin: правила, проверка приглашений, исправления и журнал монет. Сам баланс не меняет никто: исправление добавляет запись в журнал.
async function pgCoins(el) {
  const d = await api('GET', '/healkoin'), R = d.rules;
  const ST = { waiting: ['Проверяется', ''], paid: ['Начислено', 'green'], rejected: ['Отклонено', 'red'], over_limit: ['Сверх лимита', ''] };
  const KIND = { inviter: 'За приглашение', invitee: 'За регистрацию по приглашению', adjust: 'Исправление' };
  const who = (n) => (n ? h('span', { 'data-no-i18n': '' }, n) : h('span', {}, 'Стёртый аккаунт'));
  const save = async (over, title, text, danger) => { const r = await askReason(title, text, danger ? { danger: true, okLabel: 'Выключить' } : { okLabel: over.enabled === undefined ? 'Сохранить' : 'Включить' }); if (r && await act(() => api('PUT', '/healkoin', { ...R, ...over, reason: r }), 'Сохранено')) reload(); };
  el.append(block('HealKoin', { aside: pill(R.enabled ? 'Включено' : 'Выключено', R.enabled ? 'green' : ''),
    desc: R.enabled ? 'Пациенты и врачи видят свой баланс и приглашают людей по ссылке.' : 'На странице HealPay люди видят, что монеты ещё не запущены. Ничего не начисляется.',
    actions: [R.enabled ? btnD('Выключить', () => save({ enabled: false }, 'Выключить HealKoin', 'Баланс и приглашения исчезнут со страницы HealPay, начисления остановятся. Журнал и балансы сохранятся.', true))
      : d.legalReady && btnP('Включить', () => save({ enabled: true }, 'Включить HealKoin', 'До включения нужны: решение, на что тратить монеты, проверка юристом и бухгалтером. Почта подтверждена письмом у тех, кто регистрировался по коду.'))] },
  h('div', { class: 'grid' }, [['Монет у людей', d.totals.balance], ['Людей с монетами', d.totals.people], ['Ждут проверки', d.waiting]].map(([k, v]) => h('div', { class: 'card stat' }, h('b', {}, String(v)), h('span', { class: 'muted' }, k)))),
  R.enabled || d.legalReady ? null : h('p', { class: 'muted' }, 'Включить нельзя: в документах приложения ещё нет правил о монетах.')));

  const F = [['inviter', 'Пригласившему, монет', 0, 10000], ['invitee', 'Приглашённому, монет', 0, 10000], ['holdHours', 'Срок проверки, часов', 1, 720], ['perDay', 'Приглашений в сутки, не больше', 1, 1000], ['perMonth', 'Приглашений за 30 дней, не больше', 1, 10000]];
  el.append(block('Правила', { desc: 'Новые правила действуют для следующих регистраций. Уже полученные приглашения сохраняют прежние суммы и срок.', actions: [btnP('Изменить правила', async () => {
    const inp = Object.fromEntries(F.map(([k]) => [k, h('input', { type: 'text', inputmode: 'numeric', maxlength: 5, value: String(R[k]) })]));
    const v = await formModal('Правила HealKoin', F.map(([k, label]) => field(label, inp[k])), 'Далее', () => {
      const o = {};
      for (const [k, label, a, b] of F) { const s = inp[k].value.trim(); if (!/^\d+$/.test(s) || +s < a || +s > b) throw new Error(`${label}: от ${a} до ${b}`); o[k] = +s; }
      if (o.perDay > o.perMonth) throw new Error('Лимит в сутки не может быть больше лимита за 30 дней.');
      return o;
    });
    if (v) save(v, 'Сохранить правила HealKoin', 'Правила начнут действовать сразу.');
  })] }, h('div', { class: 'reg-lines' }, F.map(([k, label]) => h('div', { class: 'row sp', style: 'flex-wrap:nowrap;gap:12px' }, h('span', { class: 'muted' }, label), h('b', {}, String(R[k])))))));

  el.append(block('Приглашения', { desc: 'Пока идёт проверка, приглашение можно отклонить. Потом монеты начислятся сами.' }, d.invites.length ? h('div', { class: 'list' }, d.invites.map((i) => h('div', { class: 'card coin-inv' },
    h('div', { class: 'row sp', style: 'flex-wrap:nowrap;gap:12px' }, h('b', { style: 'min-width:0;overflow-wrap:anywhere' }, who(i.invitee)), pill(...ST[i.status])),
    h('div', { class: 'muted' }, h('span', {}, 'Пригласил:'), ' ', who(i.inviter)),
    h('div', { class: 'muted' }, h('span', {}, `Регистрация: ${fmt(i.at)}`)),
    i.status === 'waiting' ? h('div', { class: 'muted' }, h('span', {}, `Начисление: ${fmt(i.due)}`)) : null,
    i.status === 'waiting' && i.inviteeStatus !== 'active' ? h('div', { class: 'muted' }, 'Аккаунт ещё не активен, монеты подождут') : null,
    i.sameIp ? h('div', { style: 'color:#E70D0D' }, 'Оба входили с одного адреса') : null,
    i.reason ? h('div', { class: 'muted' }, h('span', {}, 'Причина:'), ' ', h('span', {}, i.reason)) : null,
    i.status === 'waiting' ? acts(btnD('Отклонить', async () => {
      const r = await askReason('Отклонить приглашение', 'Монеты не получит ни один из двоих. Вернуть приглашение нельзя.', { danger: true, okLabel: 'Отклонить' });
      if (r && await act(() => api('POST', `/healkoin/invites/${i.id}/reject`, { reason: r }), 'Отклонено')) reload();
    }, 'sm')) : null))) : h('p', { class: 'muted' }, 'Приглашений пока нет.')));

  if (R.enabled) {
    const out = h('div', { class: 'list' });
    const adjust = async (u) => {
      const amt = h('input', { type: 'text', inputmode: 'numeric', maxlength: 5, placeholder: 'Сколько монет' }), sign = h('select', {}, h('option', { value: '1' }, 'Добавить'), h('option', { value: '-1' }, 'Списать')), why = h('textarea', { rows: 2, placeholder: 'Причина' });
      const v = await formModal('Исправить баланс', [h('p', { class: 'muted' }, who(u.name)), field('Действие', sign), field('Монеты', amt), field('Причина: её увидит человек, и она попадёт в журнал', why), h('p', { class: 'muted' }, 'Не пишите в причину личные и медицинские данные: она хранится всегда.')], 'Записать', () => {
        const s = amt.value.trim(); if (!/^\d+$/.test(s) || +s < 1 || +s > 10000) throw new Error('Укажите число от 1 до 10000'); if (why.value.trim().length < 3) throw new Error('Укажите причину');
        return { amount: +s * +sign.value, reason: why.value.trim() };
      });
      if (!v) return;
      // Preserve only the UUID of an unresolved adjustment, never the entered reason or amount.
      const key = 'hk_coin_adjust:' + state.me.id + ':' + u.id;
      const result = await act(async () => {
        let opId = localStorage.getItem(key);
        if (!opId) { opId = crypto.randomUUID(); localStorage.setItem(key, opId); }
        const clear = () => { if (localStorage.getItem(key) === opId) localStorage.removeItem(key); };
        try {
          const r = await api('POST', `/healkoin/users/${u.id}/adjust`, { ...v, opId });
          if (!r.ok) throw new Error('Не получено подтверждение. Повторите исправление.');
          clear(); return r;
        } catch (e) {
          if (e.code === 'coin_op_conflict') { clear(); reload(); } // prior operation exists; inspect journal before a new one
          throw e;
        }
      }, 'Записано');
      if (result) reload();
    };
    let seq = 0;
    const find = searchBox('Имя, номер аккаунта или почта', async (q) => {
      const my = ++seq; if (q.length < 2) return out.replaceChildren();
      const us = await act(() => api('GET', '/healkoin/users?q=' + encodeURIComponent(q))); if (!us || my !== seq) return;
      out.replaceChildren(...(us.length ? us.map((u) => listRow({ avatar: accAvatar(null, u.name), title: who(u.name), sub: ROLE_RU[u.role], badge: pill(String(u.balance)), onclick: () => adjust(u) })) : [h('p', { class: 'muted' }, 'Никого не нашли.')]));
    });
    el.append(block('Исправить баланс', { desc: 'Исправление добавляет в журнал новую запись. Прежние записи изменить или удалить нельзя.' }, find, out));
  }

  el.append(block('Журнал монет', { desc: 'Последние 100 операций.' }, d.history.length ? h('div', { class: 'list' }, d.history.map((x) => h('div', { class: 'row sp', style: 'flex-wrap:nowrap;gap:12px' },
    h('span', { style: 'min-width:0;overflow-wrap:anywhere' }, h('b', {}, who(x.name)), h('div', { class: 'muted' }, h('span', {}, KIND[x.kind])), x.reason ? h('div', { class: 'muted', 'data-no-i18n': '' }, x.reason) : null, h('div', { class: 'muted', 'data-no-i18n': '' }, fmt(x.at))),
    h('b', { style: 'flex-shrink:0;color:' + (x.amount > 0 ? 'var(--hk-green)' : '#E70D0D') }, (x.amount > 0 ? '+' : '−') + Math.abs(x.amount))))) : h('p', { class: 'muted' }, 'Операций пока нет.')));
}

// Названия действий журнала по-русски; неизвестные показываются кодом.
const ACTION_RU = {
  'app.2fa_enable': 'Второй шаг входа включён', 'app.2fa_disable': 'Второй шаг входа выключен', 'app.2fa_backup_regen': 'Созданы новые запасные коды', 'account.2fa_reset': 'Второй шаг входа сброшен',
  'backup.s3_fetch': 'Копия загружена из S3', 'review.publish': 'Отзыв опубликован', 'review.reject': 'Отзыв отклонён',
  'workplace.accept': 'Место работы принято', 'workplace.decline': 'Место работы отклонено', 'workplace.approve': 'Место работы одобрено', 'workplace.reject': 'Место работы отклонено',
  'demo.create': 'Созданы демо данные', 'demo.content': 'Добавлены демо посты и товары', 'demo.show': 'Демо аккаунты показаны', 'demo.hide': 'Демо аккаунты скрыты', 'demo.remove': 'Демо аккаунты удалены', 'demo.delete': 'Стёрты демо данные', 'post.approve': 'Пост опубликован', 'post.reject': 'Пост отклонён', 'post.block': 'Пост снят', 'post.unblock': 'Пост возвращён в ленту', 'market.approve': 'Товар одобрен', 'market.reject': 'Товар отклонён', 'market.block': 'Товар заблокирован', 'market.delete': 'Товар удалён навсегда', 'market.doctors_removed': 'Товары врачей удалены из HealMarket', 'market.unblock': 'Блокировка товара снята',
  'clinic.create': 'Создано учреждение', 'clinic.connect': 'Кабинет учреждения подключён', 'clinic.edit': 'Данные учреждения изменены', 'clinic.status': 'Статус учреждения изменён', 'clinic.owner': 'Назначен владелец учреждения', 'clinic.key': 'Выдан ключ сотруднику учреждения', 'clinic.key_revoke': 'Ключ сотрудника учреждения отозван', 'clinic.reset': 'Вход сотрудника учреждения сброшен', 'clinic.device': 'Действие с устройством учреждения',
  'panel.login': 'Вход в панель', 'panel.stepup': 'Подтверждение ключом', 'app.login': 'Вход в приложение', 'app.register': 'Регистрация в приложении', 'key.added': 'Добавлен ключ доступа',
  'owner.init': 'Настройка владельца', 'recovery.start': 'Заявка на восстановление', 'recovery.complete': 'Восстановление: ключи заменены', 'recovery.cancel': 'Восстановление отменено', 'recovery.keys_replaced': 'Новые ключи после восстановления',
  'session.revoke': 'Сеанс завершён', 'session.revoke_others': 'Завершены другие сеансы', 'access.denied': 'Отказ в доступе', 'clinical.access_denied': 'Отказ в доступе к записям',
  'admin.invite': 'Приглашён админ', 'admin.permissions': 'Права админа изменены', 'admin.role': 'Роль админа изменена', 'admin.relink': 'Новая ссылка входа админа', 'admin.suspend': 'Админ приостановлен', 'admin.restore': 'Админ восстановлен', 'admin.revoke': 'Доступ админа отозван', 'admin.avatar_set': 'Фото админа', 'admin.avatar_delete': 'Фото админа удалено',
  'admin.invite_head': 'Приглашён главный админ', 'admin.title': 'Название должности', 'admin.promote_head': 'Назначен главный админ', 'admin.demote_head': 'Главный админ разжалован', 'admin.demote': 'Админ разжалован', 'admin.delete': 'Админ удалён',
  'staff.salary': 'Оклад изменён', 'staff.bonus': 'Премия', 'staff.fine': 'Штраф', 'staff.payout': 'Выплата', 'staff.payroll': 'Начислены оклады', 'staff.entry_cancel': 'Запись бухгалтерии отменена',
  'staff.chat_ban': 'Запрет писать в чат команды', 'staff.chat_unban': 'Снят запрет писать в чат', 'staff.chat_on': 'Чат команды включён', 'staff.chat_off': 'Чат команды выключен',
  'mail.send': 'Отправлено письмо из панели', 'notes.delete': 'Удалена заметка', 'notes.file_delete': 'Удалён файл из заметки', 'role.create': 'Создана роль', 'role.update': 'Роль изменена', 'role.delete': 'Роль удалена',
  'console.open': 'Открыта консоль сервера', 'console.close': 'Закрыта консоль сервера', 'console.file': 'Изменён файл на сервере', 'console.download': 'Скачан файл с сервера', 'backup.run': 'Создана резервная копия', 'backup.download': 'Скачана резервная копия', 'account.create': 'Создан аккаунт', 'account.open': 'Аккаунт открыт: все шаги выполнены', 'account.close': 'Доступ закрыт, только чтение', 'account.return': 'Доступ возвращён', 'account.no_key': 'Шаг с ключом засчитан: устройство не умеет', 'registration.resubmit': 'Анкета исправлена и отправлена снова', 'settings.read_only': 'Режим чтения для новых аккаунтов', 'account.edit': 'Данные аккаунта изменены администрацией', 'registration.approve': 'Регистрация одобрена', 'registration.reject': 'Регистрация отклонена', 'account.delete': 'Аккаунт удалён (стирание через 30 дней)', 'account.restore': 'Аккаунт восстановлен', 'account.purge': 'Аккаунт стёрт безвозвратно', 'account.purge_auto': 'Аккаунт стёрт по истечении 30 дней', 'review.docs_purge_auto': 'Документы к отзывам стёрты через 24 месяца после отправки', 'hk.media_purge_auto': 'Стёрты неиспользованные вложения HealKap', 'hk.call.start': 'Звонок от HealKap', 'hk.page.update': 'Страница HealKap изменена', 'hk.comment.reply': 'Ответ HealKap в комментариях', 'hk.comment.hide': 'Комментарий скрыт', 'hk.comment.restore': 'Комментарий возвращён', 'hk.comment.delete': 'Ответ HealKap удалён', 'hk.call.end': 'Звонок от HealKap завершён', 'account.block': 'Аккаунт заблокирован', 'account.unblock': 'Аккаунт разблокирован', 'account.override': 'Возможность аккаунта изменена', 'subscription.change': 'Тариф аккаунта изменён',
  'plan.features': 'Возможности тарифа', 'plan.self': 'Цены и пробный период подписок', 'subscription.trial': 'Начат пробный период', 'subscription.trial_plan': 'Подписка в пробном периоде изменена', 'subscription.trial_end': 'Пробный период завершён', 'tariff.create': 'Создан тариф', 'tariff.update': 'Тариф изменён', 'tariff.archive': 'Тариф в архиве', 'promo.save': 'Акция сохранена',
  'review.hide': 'Отзыв скрыт', 'review.restore': 'Отзыв возвращён', 'complaint.decide': 'Решение по жалобе', 'complaint.resolve': 'Жалоба закрыта', 'complaint.escalate': 'Жалоба передана владельцу',
  'profile.recommend': 'Профиль рекомендован к проверке', 'profile.page_update': 'Страница профиля изменена', 'profile.media_add': 'Фото профиля добавлено', 'profile.media_delete': 'Фото профиля удалено', 'profile.staff_update': 'Врачи медцентра изменены',
  'verify.set': 'Отметка проверки выдана', 'verify.unset': 'Отметка проверки снята', 'license.add': 'Добавлена лицензия', 'license.review': 'Лицензия проверена', 'record.create': 'Создана запись на приём', 'record.cancel': 'Запись на приём отменена', 'record.reschedule': 'Запись на приём перенесена',
  'settings.healkoin': 'Правила HealKoin изменены', 'coin.adjust': 'Исправлен баланс HealKoin', 'coin.invite_reject': 'Приглашение HealKoin отклонено',
  'settings.blur': 'Размытие', 'settings.dim': 'Затемнение', 'settings.glint': 'Блики', 'settings.row_speed': 'Скорость бегущих строк', 'app.e2ee_reset': 'Создан новый ключ переписки', 'app.e2ee_cut': 'Устройство отключено от переписки, ключ сменён', 'app.password_change': 'Пароль изменён в приложении', 'app.password_reset': 'Пароль восстановлен по почте', 'app.password_reset_request': 'Запрошено восстановление пароля', 'app.code_request': 'Отправлен код на почту', 'app.confirm': 'Подтверждение личности в приложении', 'app.passkey_add': 'Добавлен ключ для входа', 'app.passkey_remove': 'Удалён ключ для входа', 'app.session_revoke': 'Сеанс в приложении завершён', 'app.session_revoke_others': 'Завершены другие сеансы в приложении', 'backup.rollback': 'База откатена к резервной копии', 'backup.rollback_start': 'Запущен откат базы к резервной копии', 'panel.push.on': 'Включены уведомления панели', 'review.create': 'Оставлен отзыв', 'review.doc_view': 'Просмотрен документ отзыва', 'staff.change_request': 'Сотрудник запросил изменение своих данных', 'staff.change_approve': 'Изменение данных сотрудника одобрено', 'staff.change_reject': 'Изменение данных сотрудника отклонено', 'staff.change_cancel': 'Сотрудник отменил запрос изменения',
  'settings.currency': 'Валюта изменена', 'settings.currency_revert': 'Перевод валюты отменён', 'settings.theme': 'Тема', 'settings.features': 'Отключение функций', 'settings.auth_methods': 'Способы регистрации', 'settings.panel_title': 'Заголовок панели', 'settings.panel_background': 'Фон панели', 'settings.scrim': 'Затемнение фона', 'settings.panel_look': 'Вид панели', 'settings.admin_background': 'Фон панели админов', 'settings.background_upload': 'Загружен фон', 'settings.background_delete': 'Фон удалён',
  'maintenance.enable': 'Обслуживание включено', 'maintenance.disable': 'Обслуживание выключено', 'maintenance.allow': 'Доступ во время обслуживания изменён', 'platform.disable': 'Платформа отключена', 'platform.enable': 'Платформа включена', 'emergency.rollback': 'Откат настроек',
  'announcement.publish': 'Объявление опубликовано', 'announcement.archive': 'Объявление снято', 'broadcast.send': 'Рассылка', 'hk.message.send': 'Сообщение от HealKap', 'hk.push.send': 'Push уведомление', 'hk.post.hide': 'Публикация HealKap скрыта', 'hk.post.restore': 'Публикация HealKap возвращена',
  'diploma.submit': 'Диплом отправлен на проверку', 'diploma.approve': 'Диплом одобрен', 'diploma.reject': 'Диплом отклонён', 'diploma.delete': 'Диплом удалён',
  'profile.change_request': 'Заявка на изменение данных', 'profile.change_approve': 'Изменение данных одобрено', 'profile.change_reject': 'Изменение данных отклонено', 'review.delete': 'Отзыв удалён', 'hk.post.delete': 'Публикация HealKap удалена', 'workplace.request': 'Заявка на место работы', 'workplace.remove': 'Место работы убрано',
  'deletion.received': 'Заявка на удаление данных', 'deletion.transition': 'Статус заявки на удаление', 'stats.report': 'Выгружен отчёт', 'audit.export': 'Выгружен журнал',
};
const COMPLAINT_RU = { review: 'Отзыв', profile: 'Профиль', message: 'Сообщение', content: 'Публикация', product: 'Товар HealMarket', user: 'Пользователь' };
const resultPill = (r) => (r.result === 'ok' ? null : pill(r.result === 'denied' ? 'Отказ' : 'Ошибка', 'red'));
const actionRu = (a) => ACTION_RU[a] || ACTION_RU[a.replace(/\.[^.]+$/, '')] || a;
// ---- Запись журнала: строка списка и отдельная страница. Тексты и разбор в audit-view.js ----
let evCur = null, evKeep = null;   // открытая запись; список, из которого её открыли (фильтры, строки, прокрутка)
const evOpen = (r, keep = {}) => { evKeep = { page: state.page, y: window.scrollY, ...keep }; evCur = r; go('event'); };
const evBack = (page) => { const k = evKeep; if (k?.page !== page) return; evKeep = null; requestAnimationFrame(() => window.scrollTo(0, k.y)); };
// Имя из базы перевод панели не трогает; наши слова лежат отдельными узлами, чтобы переводились каждое само.
const evItem = (x) => [x.name != null ? h('span', { 'data-no-i18n': '' }, x.name) : x.title, ...[].concat(x.sub || []).filter(Boolean).flatMap((t) => [', ', h('span', {}, t.toLowerCase())])];
const evTarget = (t) => [...t.items.flatMap((x, i) => [i ? ' · ' : null, ...evItem(x)]), t.at ? [t.items.length ? ' · ' : null, fmt(t.at)] : null].flat().filter((x) => x != null);
const evLine = (label, val) => h('div', { class: 'ev-l' }, h('span', { class: 'ev-k' }, label), h('span', { class: 'ev-v' }, val));
const evReason = (x) => (x.human ? h('span', { 'data-no-i18n': '' }, x.text) : x.text);
function evLines(r) {
  const t = targetOf(r, ROLE_RU), why = reasonOf(r);
  return [evLine('Кто', evItem(whoOf(r, ROLE_RU))), t && (t.items.length || t.at) ? evLine(t.label, evTarget(t)) : null, why ? evLine('Причина', evReason(why)) : null,
    r.result !== 'ok' && r.ip ? evLine('Откуда', ['IP ', h('span', { 'data-no-i18n': '' }, r.ip)]) : null].filter(Boolean);
}
const evRow = (r, keep, cls = 'card log', time = fmt(r.ts), extra = null, before = null) => h('button', { type: 'button', class: 'ev-row ' + cls, onclick: () => { before?.(); evOpen(r, keep?.()); } },
  h('div', { class: 'ev-h' }, h('b', {}, actionRu(r.action)), extra || resultPill(r)), ...evLines(r), h('div', { class: 'muted ev-t' }, time));
async function pgEvent(el) {
  bareHead(evKeep?.page || 'audit');
  const r = evCur, page = h('div', { class: 'nt-page ml-page ev-page' }); el.append(page);
  if (!r) return page.append(h('h1', {}, 'Запись не выбрана'), h('p', { class: 'muted' }, 'Вернитесь в журнал и откройте запись ещё раз.'));
  const t = targetOf(r, ROLE_RU, true), why = reasonOf(r);
  const diff = diffOf(r, { ROLE: ROLE_RU, PERMS, fmt, money, fmtBytes, loc: LOC });
  const val = (v) => (v.list ? v.list.flatMap((x, i) => [i ? ', ' : null, val(x)]).filter((x) => x != null) : v.name != null ? h('span', { 'data-no-i18n': '' }, v.name) : h('span', {}, v.title));
  const sect = (title, ...rows) => h('section', { class: 'card ev-box' }, title ? h('h2', {}, title) : null, ...rows.filter(Boolean));
  page.append(h('div', { class: 'nt-date' }, new Date(r.ts).toLocaleString(LOC, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })),
    h('h1', {}, actionRu(r.action)),
    sect('', evLine('Итог', h('span', { class: r.result === 'ok' ? '' : 'ev-bad' }, r.result === 'ok' ? 'Выполнено' : r.result === 'denied' ? 'Отказ' : 'Ошибка')),
      evLine('Кто', evItem(whoOf(r, ROLE_RU))), t && (t.items.length || t.at) ? evLine(t.label, evTarget(t)) : null,
      why ? evLine('Причина', evReason(why)) : null, why?.fault ? evLine('Чья ошибка', why.fault) : null,
      r.ip ? evLine('Откуда', ['IP ', h('span', { 'data-no-i18n': '' }, r.ip)]) : null,
      why?.why ? h('p', { class: 'ev-why' }, why.why) : null));
  if (diff.length) page.append(sect(r.before == null ? 'Подробности' : 'Было и стало', ...diff.map((d) => h('div', { class: 'ev-d' }, h('div', { class: 'ev-k' }, d.label.flatMap((x, i) => [i ? ', ' : null, h('span', {}, x)]).filter((x) => x != null)),
    d.before ? h('div', { class: 'ev-was' }, h('i', {}, 'Было'), h('span', {}, val(d.before))) : null, d.after ? (r.before == null ? h('div', { class: 'ev-one' }, val(d.after)) : h('div', {}, h('i', {}, 'Стало'), h('span', {}, val(d.after)))) : null))));
  // Стёртый аккаунт: имя не хранится, показываем, что известно из журнала.
  const gone = [...(t?.items || []).filter((x) => x.gone), ...(r.actor_erased ? [{ sub: ROLE_RU[r.actor_erased.role || r.actor_role], erased: r.actor_erased.erased }] : [])];
  for (const g of gone) { const e = g.erased; page.append(sect('Стёртый аккаунт', evLine('Роль', [].concat(g.sub || []).filter(Boolean).at(-1) || 'Неизвестна'),
    e ? evLine('Кто стёр', e.by_role ? evItem({ ...(e.by ? { name: e.by } : { title: 'Стёртый аккаунт' }), sub: ROLE_RU[e.by_role] }) : 'Система') : null,
    e?.reason ? evLine('Почему', h('span', { 'data-no-i18n': e.by_role ? '' : null }, e.reason)) : null, e ? evLine('Когда', fmt(e.at)) : null,
    h('p', { class: 'ev-why' }, e?.auto ? 'Данные стёрты через 30 дней после удаления. Имя не хранится и не восстанавливается.' : 'Имя не хранится и не восстанавливается.'))); }
  const { target, names, actor_erased, kind, ...raw } = r;
  page.append(h('details', { class: 'card ev-box ev-tech' }, h('summary', {}, 'Технические сведения'), h('pre', { 'data-no-i18n': '' }, JSON.stringify(raw, null, 1)),
    h('button', { class: 'btn sm', type: 'button', onclick: () => act(() => navigator.clipboard.writeText(JSON.stringify(raw, null, 1)), 'Скопировано') }, 'Скопировать')));
}
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function pgAudit(el) {
  const keep = evKeep?.page === 'audit' ? evKeep : null, f = keep?.f || { period: '7d', from: '', to: '', who: '', g: '', q: '' }, all = [], out = h('div'), info = h('span', { class: 'muted' }); let last = null, seq = 0;
  const PERIODS = [['today', 'Сегодня'], ['7d', '7 дней'], ['30d', '30 дней'], ['all', 'Всё время'], ['custom', 'Период…']];
  const WHO = [['', 'Все'], ['owner', 'Владелец'], ['admins', 'Админы'], ['users', 'Пользователи'], ['unknown', 'Неизвестные'], ['system', 'Система']];
  const GR = [['', 'Все события'], ['logins', 'Входы'], ['changes', 'Изменения'], ['moderation', 'Модерация'], ['deletion', 'Удаление данных'], ['errors', 'Отказы и ошибки']];
  // Границы периода по местному времени, на сервер уходят в ISO.
  const range = () => {
    const now = new Date();
    if (f.period === 'today') return [dayStart(now), null];
    if (f.period === '7d') return [new Date(dayStart(now).getTime() - 6 * 864e5), null];
    if (f.period === '30d') return [new Date(dayStart(now).getTime() - 29 * 864e5), null];
    if (f.period === 'custom') return [f.from ? dayStart(f.from + 'T00:00') : null, f.to ? new Date(dayStart(f.to + 'T00:00').getTime() + 864e5) : null];
    return [null, null];
  };
  const params = (extra = {}) => {
    const p = new URLSearchParams(), [from, to] = range();
    if (from) p.set('from', from.toISOString()); if (to) p.set('to', to.toISOString());
    if (f.who) p.set('who', f.who); if (f.g) p.set('group', f.g); if (f.q) { p.set('q', f.q); const c = codesFor(f.q, ACTION_RU, window.hkTr); if (c.length) p.set('codes', c.join(',')); }
    for (const [k, v] of Object.entries(extra)) if (v != null) p.set(k, v);
    return p;
  };
  let lastDay = '';
  const row = (r) => {
    const d = new Date(r.ts), day = d.toLocaleDateString(LOC, { day: 'numeric', month: 'long', year: 'numeric' }), nodes = [];
    if (day !== lastDay) { lastDay = day; nodes.push(h('div', { class: 'muted', style: 'margin:14px 4px 6px;font-weight:600' }, day)); }
    nodes.push(evRow(r, () => ({ f, rows: all, info: info.textContent }), 'card log', d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' })));
    return nodes;
  };
  const more = h('button', { class: 'btn block', onclick: () => act(async () => append(await api('GET', '/audit?' + params({ limit: 50, before: last })))) }, 'Показать ещё');
  const append = (rows) => { all.push(...rows); out.append(...rows.flatMap(row)); if (rows.length) last = rows[rows.length - 1].id; more.style.display = !rows.length || rows.length % 50 ? 'none' : ''; };
  const load = async () => {
    const my = ++seq; lastDay = ''; last = null;
    const [rows, c] = await Promise.all([api('GET', '/audit?' + params({ limit: 50 })), api('GET', '/audit/count?' + params())]);
    if (my !== seq) return; // пришёл ответ на устаревший фильтр
    out.replaceChildren(); all.length = 0; append(rows);
    info.textContent = `Найдено записей: ${c.total.toLocaleString(LOC)}`;
    if (!rows.length) out.append(h('p', { class: 'muted' }, 'За выбранный период записей нет'));
  };
  const reloadList = () => act(load);
  const dl = (format) => act(async () => {
    await download('/audit/export?' + params({ format }), `healkap-audit.${format}`);
  }, 'Файл скачан');

  // Шапка: что это, проверка целостности, выгрузка.
  el.append(h('div', { class: 'card' },
    h('p', { class: 'muted', style: 'margin-top:0' }, 'Видит только владелец. Записи нельзя изменить или удалить. Скачивается то, что выбрано фильтрами ниже.'),
    h('div', { class: 'row au-acts', style: 'gap:8px;white-space:nowrap' },
      h('button', { class: 'btn sm primary', title: 'Таблица для Excel и Numbers', onclick: () => dl('csv') }, 'Скачать CSV'),
      h('button', { class: 'btn sm', title: 'Полные данные, включая «было/стало»', onclick: () => dl('json') }, 'JSON'),
      h('button', { class: 'btn sm', title: 'Проверить, что записи не изменялись', onclick: () => act(async () => { const v = await api('GET', '/audit/verify'); toast(v.intact ? 'Целостность подтверждена: записи не изменялись' : 'Нарушена запись №' + v.firstBrokenId); }) }, 'Проверить'))));

  // Фильтры.
  const fromI = h('input', { type: 'date', max: ymd(new Date()) }), toI = h('input', { type: 'date', max: ymd(new Date()) });
  const custom = h('div', { class: 'row', style: 'display:none;margin-bottom:12px;gap:8px' }, h('label', { class: 'muted' }, 'с ', fromI), h('label', { class: 'muted' }, 'по ', toI));
  const onDates = () => { f.from = fromI.value; f.to = toI.value; if (f.from && f.to && f.from > f.to) return toast('Начало периода позже конца'); reloadList(); };
  fromI.addEventListener('change', onDates); toI.addEventListener('change', onDates);
  const bar = (items, key, after) => { const b = chips(items, f[key], (k) => { f[key] = k; b.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('on', items[i][0] === k)); after?.(); reloadList(); }); return b; };
  el.append(bar(PERIODS, 'period', () => { custom.style.display = f.period === 'custom' ? 'flex' : 'none'; if (f.period === 'custom' && !fromI.value) { fromI.value = ymd(new Date(Date.now() - 6 * 864e5)); toI.value = ymd(new Date()); f.from = fromI.value; f.to = toI.value; } }), custom);
  el.append(bar(WHO, 'who'), bar(GR, 'g'));
  if (f.period === 'custom') { fromI.value = f.from; toI.value = f.to; custom.style.display = 'flex'; }
  const search = searchBox('Действие, имя, IP или причина', (v) => { f.q = v; reloadList(); }); search.value = f.q;
  el.append(search, h('div', { style: 'margin:4px 4px 0' }, info), out, more);
  // Вернулись из открытой записи: тот же список на том же месте.
  if (keep?.rows) { info.textContent = keep.info; append(keep.rows); evBack('audit'); } else await load();
}

// Свои данные сотрудника меняются только через заявку: админу одобряет главный админ, главному админу — супер админ.
const CHANGE_KIND = { name: 'Имя', avatar: 'Новое фото', avatar_delete: 'Убрать фото' };
const CHANGE_ST = { pending: ['Ждёт одобрения', 'gold'], approved: ['Одобрено', 'green'], rejected: ['Отклонено', 'red'] };
async function changeMyName(me) {
  const inp = h('input', { type: 'text', maxlength: 80, value: me.name || '', placeholder: 'Имя', autocomplete: 'name' });
  const v = await formModal('Изменить имя', [field('Новое имя', inp), note(me.head ? 'Новое имя появится после одобрения супер админом.' : 'Новое имя появится после одобрения главным админом.')], 'Отправить', () => {
    const n = inp.value.trim().replace(/\s+/g, ' ');
    if (!NAME_OK.test(n)) { toast('Имя: от 2 до 80 букв, можно пробел, точку, дефис и апостроф'); return null; }
    if (n === me.name) { toast('Изменений нет'); return null; }
    return n;
  });
  if (v && await act(() => api('POST', '/me/name', { name: v }), 'Заявка отправлена')) reload();
}
async function myChangesCard(me) {
  const list = await api('GET', '/me/changes');
  if (!list.length) return null;   // пустой блок не показываем: как меняются фото и имя, сказано в «Профиле»
  return block('Мои заявки', {},
    h('div', { class: 'list' }, list.map((c) => {
      const [st, kind] = CHANGE_ST[c.status] || [c.status, ''];
      return h('div', { class: 'row sp' }, h('div', {}, h('b', {}, CHANGE_KIND[c.kind] || c.kind), c.name ? ` · ${c.name}` : '', h('div', { class: 'muted' }, fmt(c.created_at)), c.reason ? h('div', { class: 'muted' }, 'Причина: ' + c.reason) : null),
        h('div', { class: 'row' }, pill(st, kind), c.status === 'pending' ? btnS('Отменить', async () => { if (await act(() => api('POST', `/me/changes/${c.id}/cancel`, {}), 'Заявка отменена')) reload(); }) : null));
    })));
}
// Заявки сотрудников для главного админа (на админов) и супер админа (на всех).
async function staffChangesBlock() {
  const list = await api('GET', '/staff-changes');
  if (!list.length) return null;
  return block('Заявки на изменение данных', { desc: 'Сотрудники меняют своё фото и имя только с вашего одобрения.' }, h('div', { class: 'list' }, list.map((c) => {
    const what = c.kind === 'avatar' ? h('img', { src: `${API}/staff-changes/${c.id}/avatar`, alt: '', class: 'sc-prev' }) : h('span', {}, c.kind === 'name' ? `Новое имя: ${c.name}` : 'Убрать фото');
    return h('div', { class: 'row sp' }, h('div', {}, h('b', {}, c.user_name), c.head ? h('span', { class: 'muted' }, ' · главный админ') : null, h('div', { class: 'muted' }, `${CHANGE_KIND[c.kind] || c.kind} · ${fmt(c.created_at)}`), what),
      h('div', { class: 'row' }, btnP('Одобрить', async () => { if (await act(() => api('POST', `/staff-changes/${c.id}/approve`, {}), 'Одобрено')) reload(); }),
        btnS('Отклонить', async () => { const reason = await askReason('Отклонить заявку', `${c.user_name}: ${CHANGE_KIND[c.kind] || c.kind}.`); if (reason && await act(() => api('POST', `/staff-changes/${c.id}/reject`, { reason }), 'Отклонено')) reload(); })));
  })));
}
async function pgProfile(el) {
  const ss = await api('GET', '/sessions');
  const me = state.me, big = avatarNode(me.avatarUrl, me.name, 'avatar big');
  const file = h('input', { type: 'file', accept: 'image/*', style: 'display:none' });
  file.addEventListener('change', async () => {
    const blob = await cropFace(file); if (!blob) return;
    const r = await act(async () => {
      const res = await fetch(`${API}/me/avatar`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-hk-csrf': '1' }, body: blob });
      const d = fixU(await res.json().catch(() => ({})));
      if (!res.ok) throw new Error(ERR[d.error] || 'Не удалось сохранить фото');
      return d;
    });
    if (!r) return;
    if (r.pending) { hap('success'); toast('Заявка отправлена: фото сменится после одобрения'); reload(); return; }
    toast('Фото сохранено'); me.avatarUrl = r.url; reload();
  });
  // Один блок: фото и имя. У супер админа имя и есть надпись в шапке: на месте имени строка редактирования, под ней «Супер админ».
  // Когда имя изменено, в поле появляется синяя кнопка с галочкой: нажали, имя сохранено. Сохраняет и Enter, и уход с поля.
  let titleLine;
  if (own(me)) {
    const inp = h('input', { type: 'text', class: 'pt-inp', maxlength: 40, value: me.panelTitle || '', placeholder: 'Имя в шапке', 'aria-label': 'Имя в шапке', enterkeyhint: 'done' });
    const ok = h('button', { type: 'button', class: 'pt-ok', 'aria-label': 'Сохранить имя', title: 'Сохранить имя' });
    ok.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
    const dirty = () => inp.value.trim() !== (me.panelTitle || '');
    const sync = () => titleLine.classList.toggle('dirty', dirty());
    let busy = false;
    const save = async () => {
      if (busy || !dirty()) return; busy = true;
      const r = await act(() => api('PUT', '/settings/panel-title', { text: inp.value }), 'Имя сохранено');
      busy = false; if (r) { me.panelTitle = r.text; inp.value = r.text; } sync();
    };
    inp.addEventListener('input', sync);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    inp.addEventListener('change', save);
    ok.addEventListener('pointerdown', (e) => e.preventDefault());   // поле не теряет фокус раньше нажатия
    ok.addEventListener('click', () => { save(); inp.blur(); });
    titleLine = h('div', { class: 'pt-wrap' }, inp, ok);
  } else titleLine = h('div', { class: 'muted' }, me.head ? 'Главный админ' : 'Админ');
  el.append(block('Профиль', {
    desc: own(me) ? 'Фото видят сотрудники в списке команды и в чате команды. Имя стоит вверху главной страницы панели.'
      : me.head ? 'Фото и имя видят сотрудники в списке команды и в чате команды. Меняются после одобрения супер админом.'
      : 'Фото и имя видят сотрудники в списке команды и в чате команды. Меняются после одобрения главным админом.',
    actions: [btnP(me.avatarUrl ? 'Заменить фото' : 'Загрузить фото', () => file.click()),
      me.avatarUrl ? btnS('Убрать', async () => { const r = await act(() => api('POST', '/me/avatar/delete', {}), own(me) ? 'Фото удалено' : 'Заявка отправлена: фото уберут после одобрения'); if (r) { if (!r.pending) me.avatarUrl = null; reload(); } }) : null,
      own(me) ? null : btnS('Изменить имя', () => changeMyName(me))] },
    h('div', { class: 'row pt-row', style: 'flex-wrap:nowrap;gap:14px' }, big, h('div', { class: 'pt-col' }, own(me) ? [titleLine, h('div', { class: 'muted' }, 'Супер админ')] : [h('b', {}, me.name || 'Админ'), titleLine])), file));
  if (!own(me)) { const mc = await myChangesCard(me); if (mc) el.append(mc); }
  el.append(langCard(), pushCard(), lockCard());
  el.append(block('Активные сеансы', { desc: 'Где сейчас открыта панель с вашим входом.', actions: ss.length > 1 ? [btnS('Завершить остальные', () => act(() => api('POST', '/sessions/revoke-others', {}), 'Остальные сеансы завершены').then(reload))] : null },
    h('div', { class: 'list' }, ss.map((s) => h('div', { class: 'row sp' }, h('div', {}, h('b', {}, s.role === 'superadmin' ? 'GARANT' : s.display_name), s.current ? h('span', { class: 'badge green', style: 'margin-left:8px' }, 'Этот') : null, h('div', { class: 'muted' }, `${fmt(s.last_seen_at)} · ${s.ip || ''} · ${(s.user_agent || '').slice(0, 50)}`)), !s.current ? h('button', { class: 'btn sm danger', onclick: () => act(() => api('POST', `/sessions/${s.id}/revoke`, {}), 'Сеанс завершён').then(reload) }, 'Завершить') : null)))));
  if (state.me.role === 'superadmin') {
    const rec = await api('GET', '/recovery/pending');
    if (rec.length) el.append(h('div', { class: 'banner red' }, h('b', {}, 'Заявка на восстановление доступа. '), `Создана ${fmt(rec[0].created_at)}, сработает после ${fmt(rec[0].eligible_at)}. `, h('button', { class: 'btn sm danger', onclick: () => act(() => api('POST', '/recovery/cancel', {}), 'Заявка отменена').then(reload) }, 'Отменить заявку')));
  }
  el.append(block('Выход', { desc: 'Завершает вход на этом устройстве. Уведомления на этот телефон перестанут приходить.', actions: [btnD('Выйти', async () => { await pushOff().catch(() => {}); await act(() => api('POST', '/auth/logout', {})); endSession(); })] }));
}


// ---- Раздел 18: бейджи тарифов, мониторинг, журнал безопасности, справочники ----
const PLAN_BADGE = { free: 'Free', light: 'Light', pro: 'Pro' };
const platformOff = (d) => d.platform?.enabled === false;
const fmtBytes = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' ГБ' : n >= 1048576 ? Math.round(n / 1048576) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');
const fmtUp = (s) => { const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d} д ${hh} ч` : hh ? `${hh} ч ${m} мин` : `${m} мин`; };
// Значок в строке можно нажать: проблемный счётчик открывает отчёт, остальные — пояснение (MON_INFO).
const kv = (k, v, kind, info) => {
  const el = kind != null ? pill(v, kind) : h('b', {}, v), fn = info ?? MON_INFO[k];
  if (kind != null && fn) tapInfo(el, k, fn);
  return h('div', { class: 'row sp' }, h('span', { class: 'muted' }, k), el);
};
const tapInfo = (el, title, fn) => { el.classList.add('tap'); el.setAttribute('role', 'button'); el.addEventListener('click', () => { hap('light'); typeof fn === 'function' ? fn() : infoModal(title, fn); }); return el; };
const infoModal = (title, text) => modal((close) => [h('h2', {}, title), h('p', {}, text), h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => close(null) }, 'Понятно'))]);
const MON_INFO = {
  'Память занята': 'Сколько оперативной памяти сервера занято сейчас. Зелёный: до 90%. Синий: от 90 до 95%. Красный: больше 95%, сервер может начать тормозить.',
  'Диск занят': 'Сколько места на диске сервера занято. Зелёный: до 85%. Синий: от 85 до 95%. Красный: больше 95%, новые файлы и копии могут не записаться.',
  'Состояние': 'Отвечает ли база данных на запросы сервера. Если не отвечает, приложение и панель не работают.',
  'Ошибки сервера (5xx)': 'Сбои на стороне сервера за последний час. Ноль: всё в порядке.',
  'Ошибки запросов (4xx)': 'Запросы, которые сервер отклонил: не найдено, нет доступа, неверные данные. Немного таких ошибок бывает всегда.',
  'Отклонено по частоте': 'Запросы, отклонённые защитой от слишком частых обращений. Ноль: никто не перегружает сервер.',
  'Неудачных входов за час': 'Попытки входа с неверным паролем или ключом за последний час. Ноль: посторонних попыток не было.',
  'Отказов в доступе за час': 'Попытки открыть то, на что нет прав, за последний час. Ноль: всё в порядке.',
  'Возраст': 'Сколько часов прошло с последней резервной копии. Копия делается каждую ночь; если прошло больше 36 часов, стоит проверить.',
  'Копия в S3': 'Когда последняя копия ушла во внешнее хранилище S3. Зелёный: недавно. Синий: больше 36 часов назад. Красный: отправка не удалась.',
  'Последний откат': 'Когда базу последний раз откатывали к резервной копии. Красный: откат не удался, база осталась прежней.',
};
// Отчёт по проблемному счётчику: список событий за последний час.
async function monReport(title, load) {
  const list = h('div', { class: 'list rep-list' }, h('p', { class: 'muted' }, 'Загружаю…'));
  let shut; modal((close) => { shut = close; return [h('h2', {}, title), list, h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => close(null) }, 'Закрыть'))]; });
  try {
    const rows = await load(() => shut(null));
    list.replaceChildren(...(rows.length ? rows.map((r) => (r.nodeType ? r : h('div', { class: 'rep-row' }, h('div', { class: 'row sp' }, h('b', {}, r.title), h('span', { class: 'muted' }, fmt(r.at))), r.sub ? h('div', { class: 'muted' }, r.sub) : null)))
      : [h('p', { class: 'muted' }, 'За последний час событий нет.')]));
  } catch (e) { list.replaceChildren(h('p', { class: 'muted' }, e.message)); }
}
const reqReport = (title, test) => () => monReport(title, async () => (await api('GET', '/monitor/errors')).items.filter((x) => test(x.status)).map((x) => { const p = routeOf(`${x.method} ${x.route}`); return { title: httpRu(x.status, x.route), at: x.at, sub: [h('span', {}, p.section), p.change ? [' · ', h('span', {}, 'изменение')] : null, h('details', { class: 'ev-tech' }, h('summary', {}, 'Технические сведения'), h('code', { 'data-no-i18n': '' }, `${x.status} ${x.method} ${x.route}`))].flat().filter(Boolean) }; }));
const secReport = (title, kind) => () => monReport(title, async (shut) => (await api('GET', '/security/events?kind=' + kind + '&limit=100'))
  .filter((r) => Date.now() - Date.parse(r.ts) < 3600e3).map((r) => evRow(r, null, 'ev-in', fmt(r.ts), null, () => { monBackY = window.scrollY; shut(); })));
const pctKind = (p, warn = 85, crit = 95) => (p >= crit ? 'red' : p >= warn ? 'gold' : 'green');
function bars(rows, key, color) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), mx = Math.max(1, ...rows.map((x) => x[key])), w = 280 / rows.length;
  svg.setAttribute('viewBox', '0 0 280 44'); svg.setAttribute('class', 'spark'); svg.setAttribute('preserveAspectRatio', 'none');
  rows.forEach((x, i) => { const hh = (x[key] / mx) * 38; const r = document.createElementNS(ns, 'rect'); r.setAttribute('x', i * w + 0.5); r.setAttribute('y', 42 - hh); r.setAttribute('width', Math.max(1, w - 1)); r.setAttribute('height', Math.max(x[key] ? 1.5 : 0, hh)); r.setAttribute('fill', color); r.setAttribute('opacity', '.85'); svg.append(r); });
  return svg;
}

const MONITOR_CLASSES = {
  backup: 'Резервные копии', feed: 'Лента', messenger: 'Мессенджер', market: 'HealMarket',
  medical: 'Медицинские файлы', profiles: 'Профили', system: 'Системные файлы',
  organizations: 'Организации', reports: 'Отчёты',
};
const MONITOR_STATUS = {
  active: ['Активен', 'green'], stale: ['Нет свежих данных', 'gold'],
  unavailable: ['Недоступен', 'red'], disabled: ['Отключён', ''],
};
const MONITOR_INTERVAL = 8000, MONITOR_WINDOW = 6 * 60_000;
const MONITOR_NUMBER = new Intl.NumberFormat(LOC, { maximumFractionDigits: 2 });
const monTr = (s) => window.hkTr?.(s) ?? s;
const monValue = (n, unit = '') => Number.isFinite(n) ? MONITOR_NUMBER.format(n) + (unit ? ' ' + monTr(unit) : '') : '—';
const monBytes = (n) => Number.isFinite(n) ? fmtBytes(n) : '—';
const monTime = (at) => new Date(at).toLocaleString(LOC, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function monitorGraph(svg, series, now, archive) {
  const svgEl = (name, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const max = Math.max(1, ...series.map((x) => x.value ?? 0));
  const y = (value) => 45 - value / max * 39;
  const out = [];
  const add = (points) => {
    if (points.length > 1) {
      out.push(svgEl('polyline', { points: points.map(([x, y]) => x + ',' + y).join(' '),
        fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' }));
    } else if (points.length) out.push(svgEl('circle', { cx: points[0][0], cy: points[0][1], r: 2, fill: 'currentColor' }));
  };
  if (archive) {
    const step = 202 / Math.max(14, series.length);
    series.forEach((x, i) => {
      const top = x.ok && x.value != null ? Math.min(42, y(x.value)) : 37;
      out.push(svgEl('rect', { x: 207 - (series.length - i) * step, y: top, width: step - 3,
        height: 45 - top, rx: 2, class: x.verified ? '' : x.ok ? 'mon-bar-old' : 'mon-bar-error', fill: 'currentColor' }));
    });
  } else {
    let points = [], prev;
    for (const x of series) {
      if (x.value == null || x.time - prev > 2.5 * MONITOR_INTERVAL) { add(points); points = []; }
      if (x.value != null) points.push([6 + 208 * Math.max(0, 1 - (now - x.time) / MONITOR_WINDOW), y(x.value)]);
      prev = x.time;
    }
    add(points);
  }
  svg.replaceChildren(...out);
  return out.length > 0;
}

function mountMonitorResources(grid) {
  const views = new Map();
  function tile(id, title, metric) {
    if (views.has(id)) return views.get(id);
    const name = h('div', { class: 'mon-name', 'data-no-i18n': '' });
    const status = h('span', { class: 'status gold' });
    const when = h('time', { class: 'mon-time muted', title: 'Время последнего измерения' });
    const value = h('b', { class: 'mon-value' });
    const note = h('span', { class: 'mon-no-data muted' });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 220 50');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const description = h('div', { class: 'mon-description' });
    const node = h('article', { class: 'card mon-resource', 'data-resource': id },
      h('h2', {}, title), name, status, h('div', { class: 'mon-plot' }, svg, note),
      h('div', { class: 'mon-reading' }, h('span', { class: 'muted' }, metric), value),
      when, h('details', {}, h('summary', {}, 'Подробности'), description));
    const view = { name, status, when, value, note, svg, description, series: [] };
    grid.append(node);
    views.set(id, view);
    return view;
  }

  const updateText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  function update(view, { name, state, at, value, main, details, history }, time) {
    const [status, color] = MONITOR_STATUS[state] || MONITOR_STATUS.stale;
    updateText(view.name, name || '—');
    updateText(view.status, monTr(status));
    view.status.className = 'status ' + color;
    updateText(view.when, at ? monTime(at) : '—');
    if (at) view.when.dateTime = at;
    else view.when.removeAttribute('datetime');
    updateText(view.value, main);
    updateText(view.description, details.map(([label, value]) => monTr(label) + ' · ' + value).join('\n'));
    if (view.series.at(-1)?.time !== time) view.series.push({ time, value });
    view.series = view.series.filter((x) => x.time >= time - MONITOR_WINDOW).slice(-46);
    const points = history ? history.map((x) => ({ ...x, value: x.size })) : view.series;
    const hasGraph = monitorGraph(view.svg, points, time, !!history);
    view.svg.hidden = !hasGraph;
    view.note.hidden = hasGraph;
    updateText(view.note, monTr('Пока нет измерений'));
  }
  const vps = tile('vps', 'Сервер VPS', 'Нагрузка за 1 мин');
  const pg = tile('database', 'PostgreSQL', 'Время ответа');
  for (const [cls, title] of Object.entries(MONITOR_CLASSES)) {
    if (cls !== 'reports') tile(cls, title, cls === 'backup' ? 'Размер копии' : 'Запросы за 60 с');
  }
  function apply(sample) {
    const time = Date.parse(sample.sampledAt), s = sample.vps, p = sample.database;
    update(vps, { ...s, value: s.load, main: monValue(s.load),
      details: [['Процессор VPS', monValue(s.cpuPct, '%')], ['Память занята', monValue(s.memoryPct, '%')], ['Диск занят', monValue(s.diskPct, '%')]] }, time);
    update(pg, { ...p, name: [p.label, p.name].filter(Boolean).join(' · '), value: p.latencyMs, main: monValue(p.latencyMs, 'мс'),
      details: [['Подключения', monValue(p.connections)], ['Размер базы', monBytes(p.sizeBytes)],
        ['Транзакции в секунду', monValue(p.transactionsPerSecond)], ['CPU и память PostgreSQL', monTr('Метрики недоступны')]] }, time);
    for (const s3 of sample.storage) {
      const archive = s3.class === 'backup', view = tile(s3.class, MONITOR_CLASSES[s3.class], archive ? 'Размер копии' : 'Запросы за 60 с');
      if (archive) {
        update(view, { ...s3, main: monBytes(s3.sizeBytes),
          details: [['Контрольная сумма копии', monTr(s3.verified ? 'Проверена' : 'Нет подтверждения')],
            ['Последняя отправка', monValue(s3.history.at(-1)?.sec, 'с')],
            ['Хранение копий только в S3', monTr(s3.remoteOnly ? 'Включено' : 'Выключено')]], history: s3.history }, time);
      } else {
        const m = s3.metrics, fresh = m?.recent ? m : null;
        update(view, { ...s3, at: m?.lastAt, value: fresh?.requests, main: monValue(fresh?.requests),
          details: [['Ошибки HTTP и сети за 60 с', monValue(fresh?.errors)],
            ['Среднее время до заголовков', monValue(fresh?.avgMs, 'мс')],
            ['Прочитано с проверкой SHA-256 за 60 с', monBytes(fresh?.verifiedBytes)],
            ['Источник', monTr('Запросы текущего процесса API')]] }, time);
      }
    }
  }
  let timer, stopped = false, busy = false;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    navigation.disconnect();
  };
  async function refresh() {
    if (busy || stopped || document.hidden) return;
    busy = true;
    try {
      const sample = await api('GET', '/monitor/resources');
      if (!stopped && !document.hidden) apply(sample);
    } catch {
      if (!stopped && !document.hidden) for (const view of views.values()) {
        updateText(view.status, monTr('Нет свежих данных'));
        view.status.className = 'status gold';
        updateText(view.value, '—');
      }
    } finally {
      busy = false;
      if (!stopped && !document.hidden) timer = setTimeout(refresh, MONITOR_INTERVAL);
    }
  }
  function onVisibility() {
    clearTimeout(timer);
    if (!document.hidden) refresh();
  }
  const navigation = new MutationObserver(() => { if (!grid.isConnected) stop(); });
  for (let parent = grid.parentNode; parent && parent !== document; parent = parent.parentNode) {
    navigation.observe(parent, { childList: true });
  }
  document.addEventListener('visibilitychange', onVisibility);
  onVisibility();
}

// Откат базы к копии из S3. Копии зашифрованы, а закрытого ключа на сервере нет: владелец вставляет его здесь,
// сервер использует его один раз и стирает. Перед откатом сервер сам делает копию текущего состояния.
const RB_STEP = { queued: 'Готовлю откат', decrypt: 'Расшифровываю копию', safety: 'Сохраняю копию текущего состояния', restore: 'Восстанавливаю базу', swap: 'Переключаю базу', start: 'Запускаю сервер', done: 'Готово' };
const RB_ERR = { bad_key: 'Ключ не подходит к этой копии. Ничего не изменилось.', bad_archive: 'Копия повреждена. Ничего не изменилось.', safety_backup_failed: 'Не удалось сохранить текущее состояние. Откат не выполнялся.',
  restore_failed: 'Копия не восстановилась. Текущая база не тронута.', swap_failed: 'Не удалось переключить базу. Сервер работает на прежней.', start_failed: 'Сервер не запустился на копии. Возвращена прежняя база.', return_failed: 'Откат не удался, и сервер не отвечает. Посмотрите его журнал в консоли.' };
async function rollbackTo(b) {
  hap('warning');
  const key = await modal((close) => {
    const ta = h('textarea', { rows: 5, class: 'rb-key', placeholder: '-----BEGIN PRIVATE KEY-----', spellcheck: false, autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off' });
    const file = h('input', { type: 'file', style: 'display:none', onchange: async () => { const f = file.files[0]; if (f) ta.value = (await f.text()).trim(); } });
    return [h('h2', {}, 'Откатить к копии'), h('p', {}, 'База вернётся к состоянию на ' + fmt(b.at) + '. Всё, что появилось после, пропадёт: сообщения, записи, аккаунты, журнал. Настройки сервера не меняются.'),
      h('p', { class: 'muted' }, 'Перед откатом сервер сохранит копию текущего состояния, к ней можно будет вернуться. После отката войдите в панель заново.'),
      h('label', {}, 'Закрытый ключ резервных копий'), ta, file,
      h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => file.click() }, 'Выбрать файл ключа'),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn danger', onclick: () => (ta.value.trim().length >= 40 ? close(ta.value.trim()) : toast('Вставьте ключ')) }, 'Откатить'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))];
  });
  if (!key) return;
  const r = await act(() => api('POST', '/backups/rollback', { name: b.name, key }));
  if (!r) return;
  // Ход отката. Сервер на время перезапускается, поэтому ошибки связи пропускаем и спрашиваем снова.
  const line = h('p', {}, RB_STEP.queued);
  let done = false;
  modal((close) => { (async () => {
    for (let i = 0; i < 400 && !done; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      if (!state.me) { close(null); return; }   // старая база не знает этот сеанс — панель уже показывает вход
      const s = await api('GET', '/backups/rollback').catch(() => null);
      if (!s || s.name !== b.name) continue;
      if (s.state === 'ok') { done = true; close(null); hap('success'); toast('База откатена к копии'); setTimeout(() => location.reload(), 800); return; }
      if (s.state === 'failed') { done = true; close(null); hap('error'); toast(RB_ERR[s.error] || 'Откат не выполнен.'); return; }
      line.textContent = RB_STEP[s.step] || RB_STEP.queued;
    }
  })(); return [h('h2', {}, 'Откат к копии'), line, h('p', { class: 'muted' }, 'Не закрывайте панель. Это займёт пару минут.')]; });
}

let monTimer = null;
// Удалить публикацию HealKap насовсем: пост, вложения, лайки, комментарии и просмотры стираются из базы, вернуть нельзя.
async function deleteHkPost(p) {
  const reason = await askReason('Удалить пост насовсем', `Пост «${(p.body || 'без текста').slice(0, 80)}» исчезнет у всех участников из ленты и чата. Вместе с ним из базы сотрутся вложения, лайки, комментарии и просмотры. Вернуть его будет нельзя.`, { danger: true, okLabel: 'Удалить насовсем' });
  return !!(reason && await act(() => api('POST', `/hk/messages/${p.id}/delete`, { reason }), 'Пост удалён насовсем'));
}
// Лента в том виде, как её видят участники: лайк от имени HealKap, комментарии, поделиться, удалить пост из ленты у всех.
async function pgFeed(el) {
  const posts = await api('GET', '/hk/feed');
  const pageInfo = await api('GET', '/hk/page').catch(() => ({}));
  const hkAva = pageInfo.avatar ? `${API}/hk/media/${pageInfo.avatar}` : `${BASE}/assets/healkap-ava.jpg?v=3`;
  const ago = (d) => { const n = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return n <= 0 ? 'сегодня' : n === 1 ? 'вчера' : `${n} дн. назад`; };
  const num = (n) => Number(n || 0).toLocaleString(LOC);
  const card = (p) => {
    const media = (p.media || []).filter((m) => m.kind === 'image' || m.kind === 'video');
    const files = (p.media || []).filter((m) => m.kind !== 'image' && m.kind !== 'video');
    const a = p.author;   // пост врача или медцентра; снять его можно в «Модерации», раздел «Посты»
    const head = a ? h('div', { class: 'fp-head' }, accAvatar(a.avatar, a.name, 'fp-ava'), h('div', {}, h('b', {}, a.name || ''), h('small', {}, a.org ? orgRu(a.org) : 'Врач')))
      : h('div', { class: 'fp-head' }, h('img', { class: 'fp-ava', src: hkAva, alt: 'HealKap' }),
      h('div', {}, h('b', {}, 'HealKap ', h('span', { class: 'fp-tick', title: 'Официальный аккаунт' }, '✓')), h('small', {}, 'Официальный аккаунт')));
    const dots = h('div', { class: 'fp-dots' }, media.length > 1 ? media.map((_, i) => h('i', { class: i ? '' : 'on' })) : []);
    const slides = media.length ? h('div', { class: 'fp-slides', style: `--r:${window.hkFrame(media)}` }, media.map((m) => m.kind === 'image'
      ? h('img', { src: `${API}/hk/media/${m.id}`, alt: 'Фото', loading: 'lazy' })
      : h('video', { src: `${API}/hk/media/${m.id}`, controls: true, playsinline: true, preload: 'metadata' }))) : null;
    if (slides) slides.addEventListener('scroll', () => { const i = Math.round(slides.scrollLeft / slides.clientWidth); dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i)); }, { passive: true });
    const likeN = h('span', {}, num(p.likes)), comN = h('span', {}, num(p.comments));
    const like = h('button', { class: 'fp-btn fp-like' + (p.liked_hk ? ' on' : ''), 'aria-label': 'Нравится', onclick: async () => {
      const on = !like.classList.contains('on'); hap('light');
      like.classList.toggle('on', on); likeN.textContent = num(p.likes + (on ? 1 : -1));
      const r = await act(() => api('POST', `/hk/posts/${p.id}/like`, { on }));
      if (r) { p.likes = r.likes; p.liked_hk = r.liked; } like.classList.toggle('on', p.liked_hk); likeN.textContent = num(p.likes);
    } }, icon('heart', 26), likeN);
    const com = h('button', { class: 'fp-btn', 'aria-label': 'Комментарии', onclick: async () => {
      await hkCommentsModal(p);
      const fresh = (await api('GET', '/hk/feed').catch(() => [])).find((x) => x.id === p.id); if (fresh) { p.comments = fresh.comments; comN.textContent = num(p.comments); }
    } }, icon('msg', 26), comN);
    const share = h('button', { class: 'fp-btn', 'aria-label': 'Поделиться', onclick: async () => {
      const text = `HealKap: ${(p.body || '').slice(0, 300)}`;
      if (navigator.share) { try { await navigator.share({ title: 'HealKap', text }); } catch {} return; }
      try { await navigator.clipboard.writeText(text); toast('Текст поста скопирован'); } catch { toast('Не удалось скопировать'); }
    } }, icon('share', 26));
    const art = h('article', { class: 'card fpost' });
    const del = h('button', { class: 'fp-btn fp-del', 'aria-label': a ? 'Снять с публикации' : 'Удалить пост', onclick: async () => {
      if (a) { state.pst = 'published'; return go('moderation', 'posts'); }
      if (await deleteHkPost(p)) { art.remove(); if (!el.querySelector('.fpost')) el.append(empty()); }
    } }, icon('trash', 24));
    const body = media.length ? (p.body ? h('p', { class: 'fp-cap' }, h('b', {}, (a ? a.name || '' : 'HealKap') + ' '), p.body) : null) : h('div', { class: 'fp-text' }, p.body || '');
    art.append(...[
      h('div', { class: 'fp-media' + (media.length ? '' : ' txt') }, slides || body, head), media.length ? dots : null,
      h('div', { class: 'fp-bar' }, like, com, share, h('span', { class: 'fp-sp' }), del),
      media.length ? body : null,
      ...files.map((m) => h('button', { class: 'fp-file', onclick: () => act(() => download(`/hk/media/${m.id}`, m.name || 'Файл')) }, icon('file', 22), h('span', {}, m.name || 'Файл'))),
      p.location ? h('a', { class: 'fp-geo', href: `https://www.openstreetmap.org/?mlat=${+p.location.lat}&mlon=${+p.location.lng}#map=16/${+p.location.lat}/${+p.location.lng}`, target: '_blank', rel: 'noopener' }, '📍 ', p.location.label || 'Геолокация') : null,
      h('div', { class: 'fp-meta' }, h('span', {}, icon('eye', 16), ' ', num(p.views)), p.audience !== 'all' ? pill(p.audience === 'filter' ? 'По условиям' : 'Выбранным', '') : null, h('span', {}, ago(p.created_at)))].filter(Boolean));
    return art;
  };
  const empty = () => h('div', { class: 'card' }, h('b', {}, 'Пока нет публикаций'), h('p', { class: 'muted' }, 'Новости HealKap появятся здесь так же, как в ленте приложения.'));
  el.append(...(posts.length ? posts.map(card) : [empty()]));
}
// ---- Письма из панели («Мониторинг», блок «Почта») ----
async function mailTest() {
  const to = h('input', { type: 'email', maxlength: 120, placeholder: 'you@example.com', autocomplete: 'email' });
  const v = await formModal('Тестовое письмо', [field('Куда отправить', to)], 'Отправить', () => { const a = to.value.trim(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a)) throw new Error('Проверьте почту'); return a; });
  if (!v) return;
  const r = await act(() => api('POST', '/monitor/mail-test', { to: v }).catch((e) => { if (e.data?.message) e.message += ' ' + e.data.message; throw e; }));
  if (r) { hap('success'); toast(r.saved ? 'Письмо отправлено' : 'Письмо отправлено, но не попало в «Отправленные»'); }
}
// «Отправленные» и открытое письмо: отдельные страницы со своей шапкой, как у заметки.
// Адрес, тема и текст показаны как в самом письме: перевод панели их не трогает (data-no-i18n).
let mailList = null, mailCur = null, monBackY = 0;   // список и прокрутка, чтобы «назад» возвращал туда же
const mailSent = () => { mailList = null; monBackY = window.scrollY; go('mailsent'); };
const bareHead = (home) => document.querySelector('header.nt-top')?.replaceChildren(
  h('button', { class: 'nt-cap', type: 'button', title: 'Назад', 'aria-label': 'Назад', onclick: () => (depth > 0 ? history.back() : go(home)) }, icon('back', 24)));
async function pgMailSent(el) {
  bareHead('monitor');
  const list = h('div', { class: 'nt-list' }), page = h('div', { class: 'nt-page ml-page ml-list' }, h('h1', {}, 'Отправленные'), list);
  el.append(page);
  const st = mailList || { items: [], more: false, y: 0 };
  const more = btnS('Показать ещё', async () => { more.disabled = true; await act(load); more.disabled = false; }, 'ml-more');
  const draw = () => {
    list.replaceChildren(...(st.items.length ? st.items.map((x) => h('button', { class: 'card nt-card', type: 'button', 'data-no-i18n': '', onclick: () => { st.y = window.scrollY; mailCur = x; go('mailview'); } },
      h('span', { class: 'nt-txt' }, h('b', {}, x.to), h('small', {}, h('time', {}, fmt(x.sentAt)), h('span', {}, x.subject)))))
      : [h('div', { class: 'card nt-empty' }, h('b', {}, 'Писем пока нет'), h('p', { class: 'muted' }, 'Здесь появятся письма, отправленные из панели.'))]));
    if (st.more) page.append(more); else more.remove();
  };
  const load = async () => {
    const last = st.items.at(-1), r = await api('GET', '/mail' + (last ? '?before=' + last.id : ''));
    st.items.push(...r.items); st.more = r.more; draw();
  };
  if (mailList) { draw(); window.scrollTo(0, st.y); } else { await load(); mailList = st; }
}
async function pgMailView(el) {
  bareHead('mailsent');
  if (!mailCur) return el.append(h('div', { class: 'nt-page ml-page' }));
  const x = mailCur, m = await api('GET', '/mail/' + x.id);
  if (el.isConnected) el.append(h('div', { class: 'nt-page ml-page', 'data-no-i18n': '' },
    h('div', { class: 'nt-date' }, new Date(m.sentAt).toLocaleString(LOC, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })),
    h('h1', {}, m.subject), h('p', { class: 'ml-to' }, window.hkTr ? window.hkTr('Кому') : 'Кому', h('b', {}, m.to)), h('p', { class: 'ml-text' }, m.text)));
}
async function pgMonitor(el) {
  clearInterval(monTimer);
  // Резервные копии: «сделать сейчас» и скачать. Работают через службу консоли (она от root); ночные копии делаются и без неё.
  const bkTools = h('div', { class: 'bk-tools' });
  const loadBk = async () => {
    const r = await api('GET', '/backups').catch(() => ({ enabled: false, backups: [] }));
    if (!r.enabled) return bkTools.replaceChildren();
    const run = h('button', { class: 'btn primary bk-run', onclick: async () => {
      run.disabled = true; run.replaceChildren(icon('refresh', 18), 'Создаю копию…');
      const x = await act(() => api('POST', '/backups/run', {}));
      if (x) toast(x.ok ? 'Копия создана' : 'Копия не создалась: ' + (x.output || '').trim().split('\n').pop());
      await loadBk(); draw().catch(() => {});
    } }, icon('save', 18), 'Сделать копию сейчас');
    // Копии на самом сервере показываются, только пока S3 не подключено: иначе достаточно списка из S3.
    localList = r.backups.length ? h('div', { class: 'bk-list' }, r.backups.slice(0, 5).map((b) => h('div', { class: 'bk-row' },
      h('span', { class: 'bk-text' }, h('b', {}, fmt(new Date(b.mtime * 1000).toISOString())), h('small', {}, fmtBytes(b.size))),
      h('button', { class: 'btn sm bk-dl', onclick: () => act(() => download('/backups/download?name=' + encodeURIComponent(b.name), b.name), 'Копия скачана') }, icon('download', 16), 'Скачать')))) : null;
    localBox.replaceChildren();
    bkTools.replaceChildren(run, localBox, s3Box,
      h('p', { class: 'muted bk-note' }, 'В копии база и настройки, поэтому скачивание требует подтверждения ключом.'));
    loadS3();
  };
  // Копии в S3: список и скачивание. «Скачать» сначала забирает копию из S3 на сервер, затем отдаёт её как обычную.
  const s3Box = h('div', { class: 'bk-s3' });
  const localBox = h('div'); let localList = null;
  const showLocal = () => localBox.replaceChildren(...(localList ? [localList] : []));
  const loadS3 = async () => {
    s3Box.replaceChildren(h('p', { class: 'muted bk-note' }, 'Загружаю список копий в S3…'));
    const r = await api('GET', '/backups/s3').catch(() => ({ enabled: false, unavailable: true }));
    if (r.unavailable) return showLocal(), s3Box.replaceChildren();
    if (!r.enabled) return showLocal(), s3Box.replaceChildren(h('div', { class: 'bk-s3-head' }, 'В хранилище S3'), h('p', { class: 'muted bk-note' }, 'S3 не подключено. Подключение на сервере: healkap-s3 setup.'));
    if (r.error) return showLocal(), s3Box.replaceChildren(h('div', { class: 'bk-s3-head' }, 'В хранилище S3'), h('p', { class: 'muted bk-note' }, 'Список не загрузился: ' + r.error.replace(/^ОШИБКА S3: /, '')));
    s3Box.replaceChildren(h('div', { class: 'bk-s3-head' }, 'В хранилище S3', h('small', {}, (r.items.length ? 'копий: ' + r.items.length : 'копий пока нет'))),
      r.items.length ? h('div', { class: 'bk-list' }, r.items.slice(0, 5).map((b) => {
        const btn = h('button', { class: 'btn sm bk-dl', onclick: async () => {
          btn.disabled = true;
          const x = await act(() => api('POST', '/backups/s3/fetch', { name: b.name }));
          if (x) await act(() => download('/backups/download?name=' + encodeURIComponent(b.name), b.name), 'Копия скачана');
          btn.disabled = false;
        } }, icon('download', 16), 'Скачать');
        return h('div', { class: 'bk-row' }, h('span', { class: 'bk-text' }, h('b', {}, fmt(b.at)), h('small', {}, fmtBytes(b.size))),
          h('button', { class: 'btn sm bk-dl bk-rb', onclick: () => rollbackTo(b) }, icon('hist', 16), 'Откат'), btn);
      })) : null);
  };
  loadBk();
  const box = h('div');
  const resources = h('div', { class: 'mon-grid' });
  el.append(resources, box);
  mountMonitorResources(resources);
  const LV = { crit: ['Срочно', 'red'], warn: ['Внимание', 'gold'], info: ['К сведению', ''] };
  const draw = async () => {
    const m = await api('GET', '/monitor'), sv = m.server, db = m.db, t = m.traffic, ac = m.activity, bk = m.backup;
    const cards = [
      h('p', { class: 'muted mon-upd' }, 'Обновлено ' + fmt(m.checkedAt) + ', обновляется само'),
      m.alerts.length ? h('div', { class: 'card' }, h('h2', {}, 'Предупреждения'), h('div', { class: 'list' }, m.alerts.map((a) => h('div', { class: 'row', style: 'flex-wrap:nowrap;gap:10px;align-items:flex-start' }, pill(LV[a.level][0], LV[a.level][1]), h('span', {}, a.text))))) : null,
      h('div', { class: 'card' }, h('h2', {}, 'Сервер'), h('div', { class: 'list' },
        kv('Работает', fmtUp(sv.uptimeSec)), kv('Нагрузка (1 / 5 / 15 мин)', `${sv.load.join(' / ')} · ядер ${sv.cpus}`),
        kv('Память занята', `${sv.memory.usedPct}% из ${fmtBytes(sv.memory.total)}`, pctKind(sv.memory.usedPct, 90, 95)),
        sv.disk ? kv('Диск занят', `${sv.disk.usedPct}%, свободно ${fmtBytes(sv.disk.free)}`, pctKind(sv.disk.usedPct)) : kv('Диск', 'нет данных'),
        kv('Память службы', fmtBytes(sv.process.rss)), kv('Node.js', sv.node))),
      // Почта: подключена ли отправка, тестовое письмо и список отправленных.
      h('div', { class: 'card' }, h('h2', {}, 'Почта'), h('div', { class: 'list' },
        kv('Отправка писем', m.mail?.on ? 'Подключена' : 'Не подключена', m.mail?.on ? 'green' : 'gold'),
        m.mail?.on ? kv('Отправитель', m.mail.from) : null),
        m.mail?.on ? h('div', { class: 'ml-btns' }, btnS('Отправить', mailTest), btnS('Отправленные', mailSent)) : h('p', { class: 'muted', style: 'margin-top:10px' }, 'Письма о безопасности, записях, отзывах и важные сообщения HealKap начнут уходить, когда на сервере будет указан почтовый ящик.')),
      h('div', { class: 'card' }, h('h2', {}, 'База данных'), h('div', { class: 'list' },
        kv('Состояние', db.ok ? 'Отвечает' : 'Не отвечает', db.ok ? 'green' : 'red'),
        db.ok ? [kv('Время ответа', db.latencyMs + ' мс'), kv('Размер', fmtBytes(db.sizeBytes)), kv('Подключения', `${db.connections} из ${db.maxConnections}`), kv('Пул службы', `занято ${db.pool.total - db.pool.idle} из ${db.pool.total}, в очереди ${db.pool.waiting}`)] : null)),
      h('div', { class: 'card' }, h('h2', {}, 'Запросы за последний час'), h('div', { class: 'list' },
        kv('Всего', String(t.requests)),
        kv('Ошибки сервера (5xx)', String(t.serverErrors), t.serverErrors ? 'red' : 'green', t.serverErrors ? reqReport('Ошибки сервера за час', (c) => c >= 500) : undefined),
        kv('Ошибки запросов (4xx)', String(t.clientErrors), '', t.clientErrors ? reqReport('Ошибки запросов за час', (c) => c >= 400 && c < 500 && c !== 429) : undefined),
        kv('Отклонено по частоте', String(t.rateLimited), t.rateLimited ? 'red' : 'green', t.rateLimited ? reqReport('Отклонено по частоте за час', (c) => c === 429) : undefined), kv('Среднее время ответа', t.avgMs + ' мс')),
        h('div', { class: 'chart' }, h('div', { class: 'muted' }, 'Запросов по минутам'), bars(t.series, 'n', '#0D8AF7')),
        h('div', { class: 'chart' }, h('div', { class: 'muted' }, 'Ошибок сервера по минутам'), bars(t.series, 'e5', '#E70D0D')),
        h('p', { class: 'muted' }, 'Счётчики считаются в памяти службы и обнуляются при перезапуске.')),
      h('div', { class: 'card' }, h('h2', {}, 'Активность и безопасность'), h('div', { class: 'list' },
        kv('Сеансов панели', String(ac.panelSessions ?? '0')), kv('Сеансов приложения', String(ac.appSessions ?? '0')),
        kv('Неудачных входов за час', String(ac.failedLogins1h ?? '0'), ac.failedLogins1h ? 'red' : 'green', ac.failedLogins1h ? secReport('Неудачные входы за час', 'login_failed') : undefined),
        kv('Отказов в доступе за час', String(ac.denied1h ?? '0'), ac.denied1h ? 'red' : 'green', ac.denied1h ? secReport('Отказы в доступе за час', 'denied') : undefined)),
        h('button', { class: 'btn sm', style: 'margin-top:10px', onclick: () => go('seclog') }, 'Открыть журнал безопасности')),
      h('div', { class: 'card' }, h('h2', {}, 'Резервные копии'), bk && bk.name ? h('div', { class: 'list' }, kv('Последняя', fmt(bk.at)), kv('Возраст', Math.round(bk.ageHours) + ' ч', bk.ageHours > 36 ? 'gold' : 'green'), kv('Размер', fmtBytes(bk.size)),
          kv('Копия в S3', !bk.s3 ? 'Не подключено' : bk.s3.ok ? fmt(bk.s3.at) : 'Ошибка', bk.s3 ? (bk.s3.ok ? (bk.s3.ageHours > 36 ? 'gold' : 'green') : 'red') : null),
          m.rollback?.state === 'ok' || m.rollback?.state === 'failed' ? kv('Последний откат', fmt(m.rollback.at), m.rollback.state === 'ok' ? 'green' : 'red') : null, h('div', { class: 'muted' }, bk.name))
        : h('p', { class: 'muted' }, bk?.error ? 'Папка копий недоступна для чтения.' : bk ? 'В папке копий пока нет файлов.' : 'Папка копий не задана на сервере. Свежесть копий не проверяется.'), bkTools),
    ];
    box.replaceChildren(...cards.filter(Boolean));
  };
  await draw();
  if (monBackY) { window.scrollTo(0, monBackY); monBackY = 0; }   // вернулись из «Отправленных»
  monTimer = setInterval(() => { if (state.page !== 'monitor' || !document.body.contains(box)) return clearInterval(monTimer); if (document.visibilityState === 'visible') draw().catch(() => {}); }, 20000);
}

async function pgSecLog(el) {
  const keep = evKeep?.page === 'seclog' ? evKeep : null, f = keep?.f || { kind: 'all', ip: '' }, all = [], out = h('div'), top = h('div'); let last = null;
  const KIND = { login_failed: 'Неудачные входы', stepup_failed: 'Неудачные подтверждения', denied: 'Отказы в доступе', keys: 'Ключи и восстановление', admins: 'Админы и роли', sessions: 'Сеансы', platform: 'Платформа и экстренные' };
  const BAD = new Set(['login_failed', 'stepup_failed', 'denied']);
  const qs = (before) => { const p = new URLSearchParams({ limit: '50' }); if (f.kind !== 'all') p.set('kind', f.kind); if (f.ip) p.set('ip', f.ip); if (before) p.set('before', before); return p; };
  const row = (r) => evRow(r, () => ({ f, rows: all }), 'card log', fmt(r.ts), pill(KIND[r.kind] || 'Другое', BAD.has(r.kind) ? 'red' : ''));
  const more = h('button', { class: 'btn block', onclick: async () => append(await api('GET', '/security/events?' + qs(last))) }, 'Показать ещё');
  const append = (rows) => { all.push(...rows); out.append(...rows.map(row)); if (rows.length) last = rows[rows.length - 1].id; more.style.display = !rows.length || rows.length % 50 ? 'none' : ''; };
  const load = async () => { out.replaceChildren(); all.length = 0; last = null; const rows = await api('GET', '/security/events?' + qs()); append(rows); if (!rows.length) out.append(h('p', { class: 'muted' }, 'Событий нет')); drawTop(); };
  const sum = await api('GET', '/security/summary');
  if (sum.pendingRecovery) el.append(h('div', { class: 'banner red' }, 'Есть заявка на восстановление доступа владельца. Если это не вы, отмените её: Система → Мой профиль.'));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'За последние 24 часа'),
    h('div', { class: 'grid', style: 'margin-top:8px' }, Object.entries(KIND).map(([k, t]) => h('button', { class: 'card stat', style: 'text-align:left;cursor:pointer', onclick: () => { f.kind = k; drawBar(); load(); } }, h('b', {}, sum.byKind[k]), h('span', { class: 'muted' }, t)))),
    h('div', { class: 'chart' }, h('div', { class: 'muted' }, 'Отказы и неудачные входы по часам'), bars(sum.hourly, 'n', '#E70D0D')),
    h('div', { class: 'muted' }, `Открытых сеансов: панель ${sum.sessions.panel}, приложение ${sum.sessions.app}`)));
  const drawTop = () => top.replaceChildren(f.ip ? h('div', { class: 'row' }, pill('Адрес ' + f.ip, 'gold'), h('button', { class: 'btn sm', onclick: () => { f.ip = ''; load(); } }, 'Сбросить'))
    : sum.topIps.length ? h('div', { class: 'card' }, h('b', {}, 'Адреса с наибольшим числом отказов'), h('div', { class: 'tabsub' }, sum.topIps.map((i) => h('button', { class: 'chip', onclick: () => { f.ip = i.ip; load(); } }, `${i.ip} · ${i.n}`)))) : h('span'));
  const CH = [['all', 'Все'], ...Object.entries(KIND)];
  const bar = chips(CH, f.kind, (k) => { f.kind = k; drawBar(); load(); });
  const drawBar = () => bar.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('on', CH[i][0] === f.kind));
  el.append(h('div', { class: 'card row sp' }, h('span', { class: 'muted' }, 'Те же записи, что в «Журнале действий»: их нельзя изменить или удалить.'),
    h('button', { class: 'btn sm', onclick: () => act(() => download('/security/export?' + qs().toString().replace(/limit=\d+&?/, ''), 'healkap-security.csv'), 'Выгружено') }, 'Выгрузить')));
  el.append(bar, top, out, more);
  if (keep?.rows) { append(keep.rows); drawTop(); evBack('seclog'); } else await load();
}

async function pgCatalog(el) {
  const LANGS = [['ru', 'Русский'], ['en', 'English'], ['hy', 'Հայերեն']];
  const toSlug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const CAT_LANG = { ru: 'Русский', en: 'English', hy: 'Հայերեն' };
  const nameOf = (n) => n.ru || n.en || Object.values(n)[0] || 'Без названия';
  const section = async (title, sub, path) => {
    const rows = await api('GET', '/catalog/' + path);
    const form = async (cur) => {
      const slug = h('input', { type: 'text', maxlength: 60, value: cur?.slug || '', disabled: !!cur, placeholder: 'например cardiologist' });
      const ins = LANGS.map(([c]) => h('input', { type: 'text', maxlength: 80, value: cur?.names?.[c] || '' }));
      const extra = h('textarea', { rows: 2, placeholder: 'Другие языки, по строке: de=Hausarzt', value: Object.entries(cur?.names || {}).filter(([c]) => !LANGS.some((l) => l[0] === c)).map(([c, v]) => `${c}=${v}`).join('\n') });
      const sort = h('input', { type: 'number', min: 0, max: 100000, value: cur?.sort ?? 0 });
      if (!cur) ins[1].addEventListener('input', () => { if (!slug.dataset.touched) slug.value = toSlug(ins[1].value); });
      slug.addEventListener('input', () => { slug.dataset.touched = '1'; });
      const v = await formModal(cur ? 'Изменить: ' + nameOf(cur.names) : 'Добавить: ' + sub, [field('Идентификатор (латиница, после создания не меняется)', slug), ...LANGS.map(([, t], i) => field('Название: ' + t, ins[i])), field('Другие языки', extra), field('Порядок в списке', sort)], 'Дальше', () => {
        const names = {}; LANGS.forEach(([c], i) => { if (ins[i].value.trim()) names[c] = ins[i].value.trim(); });
        for (const line of extra.value.split('\n')) { const m = /^\s*([a-z]{2})\s*=\s*(.+?)\s*$/.exec(line); if (m) names[m[1]] = m[2]; }
        if (!Object.keys(names).length) throw new Error('Укажите хотя бы одно название');
        if (!cur && !slug.value.trim()) throw new Error('Укажите идентификатор');
        return { slug: slug.value.trim(), names, sort: parseInt(sort.value, 10) || 0 };
      });
      if (!v) return;
      const reason = await askReason(cur ? 'Сохранить изменения' : 'Добавить запись', 'Видно в журнале.'); if (!reason) return;
      const ok = cur ? await act(() => api('PUT', `/catalog/${path}/${cur.id}`, { names: v.names, sort: v.sort, reason }), 'Сохранено') : await act(() => api('POST', '/catalog/' + path, { ...v, reason }), 'Добавлено');
      if (ok) reload();
    };
    const toggle = async (r) => {
      const reason = await askReason(r.active ? 'Убрать в архив' : 'Вернуть из архива', r.active ? 'Запись пропадёт из публичных списков. Удаления нет: её можно вернуть.' : 'Запись снова появится в списках.', { danger: r.active, okLabel: r.active ? 'В архив' : 'Вернуть' });
      if (reason && await act(() => api('POST', `/catalog/${path}/${r.id}/${r.active ? 'archive' : 'restore'}`, { reason }), r.active ? 'В архиве' : 'Возвращено')) reload();
    };
    return block(title, { aside: pill(String(rows.length)), desc: 'Нажмите на запись, чтобы изменить или убрать в архив.', actions: [btnP('+ Добавить', () => form(null))] },
      h('div', { class: 'cards' }, rows.map((r) => listRow({ title: nameOf(r.names), sub: `${Object.keys(r.names).map((l) => CAT_LANG[l] || l).join(', ')} · порядок ${r.sort}`, badge: r.active ? null : pill('Архив'),
        onclick: () => sheet(nameOf(r.names), `Порядок в списке: ${r.sort}`, [['Изменить', () => form(r)], r.active ? ['В архив', () => toggle(r), 'danger'] : ['Вернуть из архива', () => toggle(r), 'primary']]) }))));
  };
  el.append(note('Списки берут приложение и публичные страницы. Удаления нет: записи уходят в архив.'));
  el.append(await section('Медицинские специальности', 'специальность', 'specialties'), await section('Категории услуг', 'категория', 'categories'));
  requestAnimationFrame(() => fitRowText(el));
}

// Фон панели: один для дневной и ночной темы; запоминается на устройстве, чтобы при запуске сразу показать его.
// Фото — блоки полупрозрачные поверх него (ползунки «Затемнение» и «Размытие»), а поверх фото — подложка по его яркости
// (hkScrim в blur.js), чтобы текст читался днём и ночью. Без фото: сплошной фон как в iOS.
const PANEL_BG_URL = /^\/api\/public\/background\/[0-9a-f-]{36}$/;
const applyPanelBg = (url) => {
  if (url !== undefined) { if (url && PANEL_BG_URL.test(url)) localStorage.setItem('hk_panel_bg', url); else localStorage.removeItem('hk_panel_bg'); }
  const u = localStorage.getItem('hk_panel_bg'), on = !!(u && PANEL_BG_URL.test(u));
  if (on) { document.documentElement.style.setProperty('--panel-bg', `url("${u}")`); if (window.hkScrim) window.hkScrim(u); }
  else document.documentElement.style.removeProperty('--panel-bg');
  document.documentElement.classList.toggle('panel-photo', on);
};
try { localStorage.removeItem('hk_panel_bg_day'); } catch (_) {}
applyPanelBg();
// ---- Блокировка приложения: код пароль и Face ID при каждом входе ----
// Код хранится только на этом устройстве (PBKDF2, соль), сеанс сервера не заменяет. Face ID = повторная проверка ключом доступа.
const LK = { code: 'hk_lock_code', faceid: 'hk_lock_face', tries: 'hk_lock_tries' };
const lockOn = () => !!localStorage.getItem(LK.code);
async function hashCode(code, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  return b64.enc(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 200000 }, key, 256));
}
async function setLockCode(code) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  localStorage.setItem(LK.code, JSON.stringify({ s: b64.enc(salt), h: await hashCode(code, salt) })); localStorage.removeItem(LK.tries);
}
async function checkLockCode(code) { try { const d = JSON.parse(localStorage.getItem(LK.code)); return (await hashCode(code, b64.dec(d.s))) === d.h; } catch { return false; } }
// Ввод 6 цифр с цифровой клавиатурой. Возвращает код или null при отмене.
function codePad(title, { face, onFace, cancel } = {}) {
  return new Promise((resolve) => {
    let v = '', err = h('p', { class: 'err' });
    const dots = h('div', { class: 'dots' }, [0, 1, 2, 3, 4, 5].map(() => h('i')));
    const draw = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i < v.length));
    const root = h('div', { class: 'lock' }, logo('big'), h('h2', {}, title), dots, err);
    const done = (r) => { root.remove(); resolve(r); };
    const key = (d) => { if (v.length >= 6) return; v += d; err.textContent = ''; draw(); if (v.length === 6) { const c = v; v = ''; setTimeout(() => { draw(); done(c); }, 120); } };
    const pad = h('div', { class: 'pad' }, ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => h('button', { type: 'button', onclick: () => key(d) }, d)),
      face ? h('button', { class: 'ghost', type: 'button', onclick: (e) => onFace(e) }, 'Face ID') : cancel ? h('button', { class: 'ghost', type: 'button', onclick: () => done(null) }, 'Отмена') : h('span'),
      h('button', { type: 'button', onclick: () => key('0') }, '0'),
      h('button', { class: 'ghost', type: 'button', onclick: () => { v = v.slice(0, -1); draw(); } }, 'Стереть'));
    root.append(pad); root.__err = err; root.__done = done; document.body.append(root); codePad.last = root;
  });
}
let unlocking = false;
async function showLock() {
  if (!lockOn() || document.querySelector('.lock')) return;
  unlocking = true;
  try {
    for (;;) {
      const face = localStorage.getItem(LK.faceid) === '1' && !!window.PublicKeyCredential;
      const p = codePad('Введите код', { face, onFace: async (e) => { const auto = !e || !e.isTrusted; try { await passkeyLogin(); codePad.last.__done('face'); } catch { if (!auto && codePad.last) codePad.last.__err.textContent = 'Face ID не сработал. Введите код.'; } } });
      if (face) setTimeout(() => codePad.last?.querySelector('.ghost')?.click(), 250);
      const r = await p;
      if (r === 'face') { localStorage.removeItem(LK.tries); return; }
      if (await checkLockCode(r)) { localStorage.removeItem(LK.tries); return; }
      const n = Number(localStorage.getItem(LK.tries) || 0) + 1; localStorage.setItem(LK.tries, String(n));
      if (n >= 5) { localStorage.removeItem(LK.tries); try { await api('POST', '/auth/logout', {}); } catch {} location.reload(); await new Promise(() => {}); }
      await new Promise((r2) => setTimeout(r2, 400));
      const tmp = h('div', { class: 'toast' }, `Неверный код. Осталось попыток: ${5 - n}`); document.body.append(tmp); setTimeout(() => tmp.remove(), 2500);
    }
  } finally { unlocking = false; }
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); if (lockOn() && !unlocking) document.body.classList.add('veil'); }
  else { document.body.classList.remove('veil'); if (lockOn() && !unlocking && Date.now() - hiddenAt > 3000) showLock(); }
});
function lockCard() {
  const box = h('section', { class: 'card blk' });
  const draw = () => {
    const on = lockOn(), face = localStorage.getItem(LK.faceid) === '1';
    box.replaceChildren(...[h('h2', {}, 'Блокировка приложения'), 
      h('div', { class: 'row sp' }, h('span', {}, 'Код пароль'), on ? h('span', { class: 'row' }, h('button', { class: 'btn sm', onclick: async () => { if (await newCode()) { toast('Код изменён'); draw(); } } }, 'Изменить'),
        h('button', { class: 'btn sm danger', onclick: async () => { const c = await codePad('Введите текущий код', { cancel: true }); if (c && await checkLockCode(c)) { localStorage.removeItem(LK.code); localStorage.removeItem(LK.faceid); draw(); } else if (c) toast('Неверный код'); } }, 'Выключить'))
        : h('button', { class: 'btn primary sm', onclick: async () => { if (await newCode()) { localStorage.setItem(LK.faceid, window.PublicKeyCredential ? '1' : '0'); draw(); } } }, 'Включить')),
      on ? h('div', { class: 'row sp', style: 'margin-top:10px' }, h('span', {}, 'Face ID'), h('button', { class: 'btn sm ' + (face ? 'primary' : ''), onclick: () => { localStorage.setItem(LK.faceid, face ? '0' : '1'); draw(); } }, face ? 'Включён' : 'Выключен')) : null].filter(Boolean));
  };
  async function newCode() {
    const a = await codePad('Придумайте код', { cancel: true }); if (!a) return false;
    const b = await codePad('Повторите код', { cancel: true }); if (!b) return false;
    if (a !== b) { toast('Коды не совпали'); return false; }
    await setLockCode(a); return true;
  }
  draw(); return box;
}

// ---- Push-уведомления панели на этот телефон: новые заявки, жалобы и т. п. приходят даже при закрытой панели. ----
const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const swReg = () => pushOk() ? navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready) : Promise.reject(new Error('no_push'));
const b64u = (s) => { const b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function pushSub() { if (!pushOk()) return null; const r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; }
async function pushOn() {
  if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') throw new Error('Уведомления запрещены. Разрешите их в настройках телефона: Настройки → Уведомления → HealKap.');
  const { key } = await api('GET', '/push/key'); if (!key) throw new Error('На сервере не настроены push уведомления');
  const reg = await swReg();
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
  const j = sub.toJSON();
  await api('POST', '/push/subscribe', { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth }, lang: window.HK_PANEL_LANG || 'ru' });
}
async function pushOff() {
  const sub = await pushSub(); if (!sub) return;
  await api('POST', '/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}
/** Язык панели на этом устройстве (i18n-panel.js). Названия языков всегда на своём языке. */
function langCard() {
  const cur = window.HK_PANEL_LANG || 'ru';
  const row = chips([['ru', 'Русский'], ['en', 'English'], ['hy', 'Հայերեն']], cur, (k) => window.hkPanelSetLang && window.hkPanelSetLang(k));
  row.setAttribute('data-no-i18n', '');
  return block('Язык панели', { desc: 'Язык интерфейса панели на этом устройстве. Данные, имена и сообщения пользователей не переводятся.' }, row);
}
function pushCard() {
  const st = h('p', { class: 'muted blk-desc' }, 'Проверяю…'), btn = h('button', { class: 'btn primary', onclick: () => pushSettings().then(() => setTimeout(draw, 300)) }, 'Настроить');
  const test = h('button', { class: 'btn', hidden: true }, 'Проверить');
  const owner = state.me && state.me.role === 'superadmin';
  const draw = async () => {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (!pushOk()) { st.textContent = standalone ? 'Этот браузер не поддерживает push уведомления.' : 'На iPhone уведомления работают, когда панель добавлена на экран «Домой»: «Поделиться» → «На экран Домой», затем откройте панель с иконки и включите уведомления там.'; btn.hidden = true; test.hidden = true; return; }
    const on = !!(await pushSub()) && Notification.permission === 'granted';
    st.textContent = on ? (owner
        ? 'Включены. Приходят, даже когда панель закрыта: сбои и нагрузка сервера, его перезапуск и падение, изменения других админов, неудачные входы, новые заявки, жалобы и документы на проверку.'
        : 'Включены: новые заявки, жалобы, документы на проверку и запросы доступа придут на этот телефон, даже когда панель закрыта.')
      : Notification.permission === 'denied' ? 'Запрещены в настройках телефона. Разрешите: Настройки → Уведомления → HealKap.' : 'Выключены на этом телефоне.';
    test.hidden = !on;
  };
  test.onclick = async () => {
    test.disabled = true;
    try { await pushOn(); await api('POST', '/push/test', {}); toast('Через 10 секунд придёт пробное уведомление. Закройте панель, чтобы проверить.'); } catch (e) { toast(e.message || 'Не удалось'); }
    setTimeout(() => { test.disabled = false; }, 10000);
  };
  draw();
  return block('Уведомления на этот телефон', { actions: [btn, test] }, st);
}
// Одна строка с переключателем «Уведомления на этот телефон» (для «Настроек уведомлений»); под ней — подсказка, если включить нельзя.
function pushToggle() {
  const inp = h('input', { type: 'checkbox', disabled: true }), note = h('p', { class: 'muted ps-note', hidden: true });
  const draw = async () => {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (!pushOk()) { inp.checked = false; inp.disabled = true; note.hidden = false; note.textContent = standalone ? 'Этот браузер не поддерживает push уведомления.' : 'На iPhone уведомления работают, когда панель добавлена на экран «Домой»: «Поделиться» → «На экран Домой».'; return; }
    inp.checked = !!(await pushSub()) && Notification.permission === 'granted'; inp.disabled = false;
    note.hidden = Notification.permission !== 'denied'; note.textContent = 'Запрещены в настройках телефона: Настройки → Уведомления → HealKap.';
  };
  inp.onchange = async () => {
    const want = inp.checked; inp.disabled = true;
    try { want ? await pushOn() : await pushOff(); hap('selection'); } catch (e) { toast(e.message || 'Не удалось'); }
    draw();
  };
  draw();
  return h('div', {}, h('div', { class: 'ps-list ps-main' }, h('label', { class: 'ps-row' }, h('span', {}, h('b', {}, 'Уведомления на этот телефон')), h('span', { class: 'sw' }, inp, h('i', {})))), note);
}
// Шестерёнка в «Уведомлениях»: push на этот телефон (вкл/выкл) и какие уведомления приходят.
async function pushSettings() {
  let prefs = null; try { prefs = await api('GET', '/push/prefs'); } catch (_) {}
  return modal((close) => {
    const groups = h('div', {});
    const save = async () => {
      const off = [...groups.querySelectorAll('input[data-k]')].filter((i) => !i.checked).map((i) => i.dataset.k);
      try { await api('PUT', '/push/prefs', { off }); hap('selection'); } catch (e) { toast(e.message || 'Не удалось сохранить'); }
    };
    if (prefs) for (const g of prefs.groups) {
      groups.append(h('h3', { class: 'ps-title' }, g.title), h('div', { class: 'ps-list' }, g.items.map((it) => {
        const inp = h('input', { type: 'checkbox', checked: it.on, 'data-k': it.key, onchange: save });
        return h('label', { class: 'ps-row' }, h('span', {}, h('b', {}, it.label), it.hint ? h('small', {}, it.hint) : null), h('span', { class: 'sw' }, inp, h('i', {})));
      })));
    }
    else groups.append(h('p', { class: 'muted' }, 'Не удалось загрузить настройки.'));
    return [h('div', { class: 'modal-head' }, h('h2', {}, 'Настройки уведомлений')),
      pushToggle(),
      groups,
      h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Готово'))];
  });
}
// Нажали на уведомление: открыть нужную страницу («moderation:changes»).
function openFromPush(open) {
  const [page, sub] = String(open || '').split(':');
  if (page && PAGES[PAGE_ALIAS[page] || page]) go(page, sub || null);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'hk-open' && state.me) openFromPush(e.data.open); });

async function boot() {
  if (location.hash.startsWith('#enroll=')) return renderEnroll(location.hash.slice(8));
  try { state.me = await api('GET', '/me'); } catch { state.me = null; return renderLogin(); }
  applyPanelBg(state.me.panelBg); if (window.hkBlur) window.hkBlur(state.me.blur); if (window.hkDim) window.hkDim(state.me.dim); if (window.hkScrimPct) window.hkScrimPct(state.me.scrim); if (window.hkGlint) window.hkGlint(state.me.glint);
  render();
  showLock();
  const q = new URLSearchParams(location.search).get('open');
  if (q) { history.replaceState(null, '', location.pathname); openFromPush(q); }
  // Подписка уже есть — обновляем службу панели (на случай новой версии).
  // и заново сообщаем серверу адрес подписки: если служба уведомлений сменила его или сервер его удалил, push снова будут приходить.
  pushSub().then((sub) => { if (sub && Notification.permission === 'granted') pushOn().catch(() => {}); }).catch(() => {});
}
window.addEventListener('hashchange', () => location.reload());
boot();
