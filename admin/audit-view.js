// Записи журнала понятными словами: кто, что, с кем, почему и чья это ошибка.
// Один источник для главной, «Журнала действий», «Журнала безопасности», «Мониторинга» и «Аварийного доступа».
// Здесь только данные и тексты, вывод на экран в panel.js. Коды сервера на экран не попадают.

// Чья ошибка
const WHO_ENTERED = 'Того, кто входил', WHO_ACTED = 'Того, кто это делал', SERVER = 'Сервера, человек ни при чём';
// код: [причина коротко, чья ошибка, что это значит]
export const REASONS = {
  unknown_login: ['Такого логина нет', WHO_ENTERED, 'Ввели логин, которого нет в HealKap. Кто это был, неизвестно. Сам логин не сохраняется: вместо него могли по ошибке ввести пароль.'],
  bad_password: ['Неверный пароль', WHO_ENTERED, 'Логин верный, а пароль нет. Чаще всего это опечатка владельца аккаунта. Если таких попыток много с одного адреса, пароль могут подбирать.'],
  bad_code: ['Неверный код', WHO_ENTERED, 'Введённый код не подошёл.'],
  relogin_required: ['Вход выполнен давно', WHO_ENTERED, 'У аккаунта нет пароля, почты и ключа для входа, поэтому подтверждением служит только недавний вход. Нужно выйти и войти снова.'],
  bad_mail_code: ['Неверный код из письма', WHO_ENTERED, 'Код отправлен на почту аккаунта, но введён с ошибкой. После 5 ошибок нужен новый код.'],
  bad_2fa_code: ['Неверный код второго шага', WHO_ENTERED, 'Пароль верный, а код из приложения или запасной код нет. Если это был не владелец аккаунта, его пароль знает другой человек и пароль стоит сменить.'],
  captcha_required: ['Не введён код с картинки', WHO_ENTERED, 'После нескольких неудачных попыток вход просит код с картинки. Пароль без него не проверяется.'],
  captcha_failed: ['Неверный код с картинки', WHO_ENTERED, 'Код с картинки не совпал или устарел. Пароль при этом не проверялся.'],
  challenge_expired: ['Время входа истекло', WHO_ENTERED, 'Подтверждение по ключу заняло слишком много времени или страница входа была открыта давно. Нужно начать вход заново.'],
  unknown_key: ['Ключ доступа не зарегистрирован', WHO_ENTERED, 'Вход пробовали ключом, которого в HealKap нет или который отозван. Кто это был, неизвестно.'],
  not_allowed: ['Доступ в панель закрыт', WHO_ENTERED, 'Ключ настоящий, но аккаунт приостановлен, отозван или не относится к команде.'],
  wrong_entry: ['Вход не на своей странице', WHO_ENTERED, 'Владелец входит на своей странице, админы на своей. Ключ настоящий, но адрес страницы не тот.'],
  bad_signature: ['Ключ не прошёл проверку', WHO_ENTERED, 'Сервер не смог подтвердить подпись ключа. Обычно помогает повторить вход.'],
  forbidden: ['Раздел только для команды HealKap', WHO_ACTED, 'Открыть панель пробовал аккаунт, который не входит в команду. Данные не показаны.'],
  owner_only: ['Это может только владелец', WHO_ACTED, 'Админ открыл раздел владельца. Данные не показаны, ничего не изменилось.'],
  staff_only: ['Это может только руководитель команды', WHO_ACTED, 'Команду ведут супер админ и главный админ. Данные не показаны, ничего не изменилось.'],
  missing_permission: ['Нет права на этот раздел', WHO_ACTED, 'Это право сотруднику не выдано. Данные не показаны, ничего не изменилось. Права выдаются в разделе «Сотрудники».'],
  'clinical data is not available to the panel': ['Медицинские данные панели недоступны', WHO_ACTED, 'Переписка, файлы и медицинские документы не открываются в панели никому, даже владельцу.'],
  console_key_failed: ['Консоль не приняла ключ доступа', WHO_ENTERED, 'Ключ отозван или не прошёл проверку в службе консоли.'],
  console_key_untrusted: ['Этому ключу консоль не разрешена', WHO_ENTERED, 'Ключ есть в панели, но для консоли сервера его не разрешили.'],
  console_key_expired: ['Подтверждение устарело', WHO_ENTERED, 'Подтверждение ключом заняло слишком много времени. Откройте консоль ещё раз.'],
  console_no_keys: ['Консоль ещё не знает ваших ключей', SERVER, 'Ключи владельца не разрешены в службе консоли на сервере.'],
  console_busy: ['Открыто слишком много консолей', WHO_ACTED, 'Закройте лишние консоли и повторите.'],
  console_failed: ['Консоль не открылась', SERVER, 'Служба консоли на сервере не ответила как нужно.'],
  console_timeout: ['Сервер консоли не отвечает', SERVER, 'Служба консоли на сервере не ответила вовремя.'],
  mail_failed: ['Письмо не отправилось', SERVER, 'Человек запросил восстановление пароля, но почтовая служба не приняла письмо. Проверьте блок «Почта» в «Мониторинге».'],
  backup: ['Служба копий не справилась', SERVER, 'Копия не создалась или не загрузилась. Проверьте блок «Резервные копии» в «Мониторинге».'],
};
const OTHER = ['Причина не указана', '', 'Сервер не записал подробностей.'];
// Служебные пометки успешных действий: человек их не писал, показывать нечего.
const SERVICE = new Set(['owner', 'console', 'backup', 'export', 'security export', 'hk_call', 'hk_comment', 'hk_message', 'broadcast']);

/** Причина записи. human: её написал человек, показывать как есть. null: причины нет. */
export function reasonOf(r) {
  const c = r.reason || '';
  if (r.result !== 'ok') {
    if (c === 'bad_password' && r.action === 'app.password_change') return { text: 'Неверный нынешний пароль', fault: WHO_ACTED, why: 'Человек менял пароль в приложении и ошибся в нынешнем. Пароль остался прежним.' };
    if (c === 'bad_code' && r.action === 'recovery.start') return { text: 'Неверный код восстановления', fault: WHO_ENTERED, why: 'Восстановление доступа владельца пробовали начать на сервере, но код не подошёл.' };
    const [text, fault, why] = REASONS[c] || OTHER;
    return { text, fault, why };
  }
  if (!c || SERVICE.has(c)) return null;
  if (c === 'old keys and sessions revoked') return { text: 'Прежние ключи и сеансы отозваны' };
  const lock = /^global changes locked for (\d+)h$/.exec(c);
  if (lock) return { text: `Общие изменения закрыты на ${lock[1]} ч` };
  return { text: c, human: true };
}

const NOBODY = { unknown_login: 'логин не найден', unknown_key: 'ключ не найден' };
/** Кто: name — имя из базы (не переводить), title — наш текст, sub — пояснение рядом. */
export function whoOf(r, ROLE) {
  if (r.actor_id || r.actor_role) {
    if (r.actor_erased) return { title: 'Стёртый аккаунт', sub: ROLE[r.actor_role] || '' };
    return { name: r.actor_name, title: r.actor_name ? '' : ROLE[r.actor_role] || 'Без имени', sub: r.actor_name ? ROLE[r.actor_role] || '' : '' };
  }
  if (r.result !== 'ok') return { title: 'Неизвестный', sub: NOBODY[r.reason] || 'не вошёл в аккаунт' };
  return { title: 'Система', sub: 'сделано само' };
}

// Адрес запроса -> раздел, которым человек пользуется.
const SECTIONS = [
  [/^\/panel\/staff\/chat/, 'Чат команды'], [/^\/panel\/staff-changes/, 'Заявки сотрудников'], [/^\/panel\/staff/, 'Зарплаты'],
  [/^\/panel\/(admins|users\/)/, 'Сотрудники'], [/^\/panel\/roles/, 'Роли'], [/^\/panel\/accounts/, 'Аккаунты'], [/^\/panel\/clinics/, 'Медцентры'],
  [/^\/panel\/records/, 'Записи на приём'], [/^\/panel\/audit/, 'Журнал действий'], [/^\/panel\/security/, 'Журнал безопасности'],
  [/^\/panel\/emergency/, 'Аварийный доступ'], [/^\/panel\/settings/, 'Платформа'], [/^\/panel\/billing/, 'Подписки'],
  [/^\/panel\/(tariffs|promos)/, 'Тарифы и акции'], [/^\/panel\/stats/, 'Статистика'], [/^\/panel\/licenses/, 'Лицензии'], [/^\/panel\/catalog/, 'Справочники'],
  [/^\/panel\/notes/, 'Заметки'], [/^\/panel\/(mail|monitor)/, 'Мониторинг'], [/^\/panel\/backups/, 'Резервные копии'], [/^\/panel\/console/, 'Консоль сервера'],
  [/^\/panel\/deletion/, 'Заявки на удаление'], [/^\/panel\/hk/, 'HealKap'], [/^\/panel\/(chats|messages)/, 'Переписка пользователей'],
  [/^\/panel\/files/, 'Файлы пользователей'], [/^\/panel\/medical/, 'Медицинские документы'], [/^\/panel\/(push|inbox|notif|calls?)/, 'Уведомления'],
  [/^\/panel\/(complaints|reviews|review|profiles?|registrations?|verif|posts|market|diplomas|workplaces|profile-changes)/, 'Модерация'],
  [/^\/panel\/(me|sessions|auth|recovery|enroll|avatar)/, 'Мой профиль'], [/^\/panel\/dashboard/, 'Главная'], [/^\/panel/, 'Панель'],
  [/^\/app\/clinic/, 'Кабинет медцентра'], [/^\/app\/(auth|login|register|captcha)/, 'Вход в приложение'], [/^\/app\/(chats?|messages|e2ee|calls?)/, 'Переписка в приложении'],
  [/^\/app\/market/, 'Маркетплейс'], [/^\/app/, 'Приложение'], [/^\/public/, 'Публичные страницы'],
];
/** «GET /api/panel/staff/me» -> { section, change }: раздел и пробовали ли в нём что то изменить. */
export function routeOf(s) {
  const m = /^(?:([A-Z]+) )?(?:\/(?:garant|master))?(?:\/api)?(\/\S*)$/.exec(s || '');   // panel.js дописывает к адресам /garant или /master
  if (!m) return { section: 'Раздел не определён', change: false };
  return { section: SECTIONS.find(([re]) => re.test(m[2]))?.[1] || 'Служебный запрос', change: !!m[1] && !['GET', 'HEAD'].includes(m[1]) && !/\/auth\//.test(m[2]) };
}
export const HTTP_RU = { 400: 'Неверные данные в запросе', 401: 'Нужно войти заново', 403: 'Нет доступа', 404: 'Не найдено', 409: 'Данные уже изменились', 413: 'Слишком большой файл', 415: 'Неподходящий файл', 423: 'Временно закрыто', 429: 'Слишком частые запросы', 503: 'Временно не работает' };
export const httpRu = (n, route = '') => (n === 401 && /\/auth\//.test(route) ? 'Вход не удался' : HTTP_RU[n]) || (n >= 500 ? 'Сбой на сервере' : 'Запрос отклонён');

export const TARGET = { user: 'Аккаунт', profile: 'Страница', review: 'Отзыв', complaint: 'Жалоба', license: 'Документ', product: 'Товар', user_post: 'Пост', hk_post: 'Пост', hk_comment: 'Комментарий', hk_media: 'Вложение HealKap',
  announcement: 'Объявление', broadcast: 'Рассылка', push: 'Уведомление', appointment: 'Запись на приём', clinic: 'Медцентр', background: 'Фон', month: 'Месяц', plan: 'Тариф', tariff: 'Тариф', promo: 'Акция', role: 'Роль', route: 'Раздел',
  server: 'Сервер', session: 'Сеанс', setting: 'Настройка', settings: 'Настройка', deletion_request: 'Заявка на удаление', recovery_request: 'Восстановление доступа', owner_mail: 'Письмо', owner_note: 'Заметка', owner_note_file: 'Файл заметки', specialty: 'Специальность', category: 'Категория' };
const SETTING = { theme: 'Тема', maintenance: 'Режим обслуживания', platform: 'Работа платформы', disabled_features: 'Отключение функций', auth_methods: 'Способы регистрации', blur: 'Размытие', dim: 'Затемнение', glint: 'Блики', scrim: 'Затемнение фона',
  panel_look: 'Вид панели', panel_bg: 'Фон панели', admin_panel_bg: 'Фон панели админов', panel_title: 'Заголовок панели', hk_page: 'Страница HealKap', staff_chat: 'Чат команды' };
// Платины больше нет (миграция 086), но прежние записи журнала о ней остались.
const PLAN = { free: 'Free', light: 'Light', pro: 'Pro', premium: 'Платина' };
const AS = { user: '', owner: 'чей', about: 'о ком', author: 'автор', seller: 'продавец', doctor: 'врач', patient: 'пациент', clinic: 'медцентр' };

/** С кем или с чем: { label, items: [{ title | name, sub, erased }] } или null, если это сам автор или объекта нет. */
export function targetOf(r, ROLE, full = false) {
  const t = r.target || { people: [] }, type = r.target_type;
  if (type === 'route') { const x = routeOf(r.target_id); return { label: 'Раздел', items: [{ title: x.section, sub: x.change ? 'пробовали изменить' : '' }] }; }
  if (!type) return null;
  const items = [];
  if (type === 'setting' || type === 'settings') { if (SETTING[r.target_id]) items.push({ title: SETTING[r.target_id] }); }
  else if (type === 'plan') items.push({ title: PLAN[r.target_id] || 'Другой тариф' });
  else if (type === 'month') items.push({ name: r.target_id });
  else if (t.title) items.push({ name: t.title });
  for (const p of t.people) {
    if (p.id === r.actor_id && ['user', 'owner'].includes(p.as)) { if (full && r.result === 'ok') items.push({ title: 'Свой аккаунт' }); continue; }
    const role = ROLE[p.role] || '', as = p.as === 'user' || (AS[p.as] || '') === role.toLowerCase() ? '' : AS[p.as];
    items.push(p.name === null || p.name === undefined ? { title: 'Стёртый аккаунт', sub: [as, role].filter(Boolean), erased: p.erased, gone: true } : { name: p.name, sub: [as, role, p.deleted ? 'удалён' : ''].filter(Boolean) });
  }
  if (!items.length && t.people.length) return null;       // действие со своим аккаунтом
  return { label: TARGET[type] || 'Объект', items, at: t.starts_at };
}

// ---- Было и стало ----
const KEY = { role: 'Роль', status: 'Статус', name: 'Имя', login: 'Логин', city: 'Город', birth: 'Дата рождения', sex: 'Пол', title: 'Название', nick: 'Ник', published: 'Страница опубликована', celebrity: 'Известная личность', verified: 'Проверен', verify_status: 'Проверка',
  plan: 'Тариф', effectiveAt: 'Действует с', purgeAt: 'Будет стёрт', until: 'До', permissions: 'Права', roleId: 'Роль', head: 'Главный админ', revokedAdmins: 'Админов без роли', salary: 'Оклад', amount: 'Сумма', people: 'Сотрудников', total: 'Всего',
  enabled: 'Включено', message: 'Сообщение', allow: 'Кому открыт вход', px: 'Сила, пикселей', pct: 'Сила, процентов', blur: 'Размытие', dim: 'Затемнение', scrim: 'Затемнение фона', glint: 'Блики', panel: 'Панель владельца', admins: 'Панель админов', phoneRegistration: 'Регистрация по телефону',
  rating: 'Оценка', body: 'Текст', text: 'Текст', reason: null, confirm: null, startsAt: 'Время приёма', at: 'Дата', price: 'Цена', priceMinor: 'Цена', commission: 'Комиссия, процентов', commissionPct: 'Комиссия, процентов', vat: 'НДС, процентов', vatPct: 'НДС, процентов', active: 'Действует',
  discountPct: 'Скидка, процентов', code: 'Промокод', validUntil: 'Действует до', durationMin: 'Минут', description: 'Описание', legalName: 'Юридическое название', licenseNo: 'Номер лицензии', holder: 'Владелец документа', type: 'Документ', recipients: 'Получателей', important: 'Важное', attachments: 'Вложений', location: 'Геолокация', docs: 'Документов',
  fields: 'Что изменено', page: 'На странице', email: 'Почта', photo: 'Фото', specialties: 'Специальности', clinic: 'Медцентр', doctor: 'Врач', doctors: 'Врачей', count: 'Количество', rows: 'Строк', bytes: 'Размер', seconds: 'Длительность, секунд', video: 'Видеозвонок', feature: 'Возможность', value: 'Значение',
  revoked: 'Завершено сеансов', revokedSessions: 'Завершено сеансов', total_keys: 'Всего ключей', eligible_at: 'Доступно с', cancelled: 'Отменено заявок', pending: 'Ждёт проверки', method: 'Способ входа', consent: 'Согласие, редакция', consentLang: 'Язык документов', second: 'Второй шаг', kind: 'Вид', audience: 'Кому', channels: 'Куда', place: 'Место учёбы', year: 'Год', format: 'Формат', path: 'Путь', op: 'Действие', action: 'Действие',
  names: 'Название', ru: 'Название', sort: 'Порядок', about: 'Описание', website: 'Сайт', phone: 'Телефон', address: 'Адрес', identity: 'Личность проверена', result: 'Итог', change: 'Изменение товара',
  'chat.reply': 'Переписка с пациентами', 'profile.extended': 'Расширенный профиль', booking: 'Запись на приём', stats: 'Статистика', 'staff.seats': 'Сотрудники медцентра', 'support.priority': 'Приоритет поддержки', 'marketplace.publish': 'Публикация в маркетплейсе', 'marketplace.items': 'Товаров в маркетплейсе', 'capsule.priority': 'Приоритет в бегущей строке капсул', 'feed.publish': 'Посты в ленте', ...SETTING };
const VALUE = { ru: 'Русский', en: 'English', hy: 'Հայերեն', active: 'Активен', suspended: 'Заблокирован', deleted: 'Удалён', revoked: 'Отозван', invited: 'Приглашён', pending: 'Ждёт проверки', published: 'Опубликовано', rejected: 'Отклонено', hidden: 'Скрыто', resolved: 'Закрыто', valid: 'Действует', expired: 'Истёк', cancelled: 'Отменено', confirmed: 'Подтверждено', arrived: 'Пациент пришёл', started: 'Приём идёт', done: 'Завершено', no_show: 'Не пришёл', new: 'Новая',
  created: 'Создан', review: 'На проверке', blocked: 'Заблокирован', archived: 'В архиве', received: 'Новая', verifying: 'На проверке', approved: 'Одобрена', executed: 'Исполнена', requested: 'Заявка подана', recommended: 'Рекомендован', none: 'Нет', m: 'Мужской', f: 'Женский', male: 'Мужской', female: 'Женский',
  online: 'Онлайн', offline: 'В клинике', avatar: 'Фото', avatar_delete: 'Убрать фото', gallery: 'Галерея', cover: 'Обложка', bonus: 'Премия', fine: 'Штраф', payout: 'Выплата', all: 'Все', patients: 'Пациенты', doctors: 'Врачи', clinics: 'Медцентры', filter: 'По условиям', users: 'Выбранные люди', feed: 'Лента', chat: 'Сообщение', push: 'Push',
  password: 'Пароль', totp: 'Код из приложения', backup: 'Запасной код', mail_code: 'Код из письма', passkey: 'Ключ доступа', phone: 'Телефон', approve: 'Одобрено', end: 'Сеанс завершён', block: 'Заблокировано', unblock: 'Разблокировано', remove: 'Убрано', csv: 'CSV', json: 'JSON',
  specialty: 'Специальность', bio: 'О себе', languages: 'Языки', education: 'Образование', services: 'Услуги', hours: 'График', address: 'Адрес', experience_years: 'Стаж', public_phone: 'Телефон на странице', specialties_extra: 'Другие специальности' };
const MONEY = new Set(['price', 'priceMinor', 'salary', 'amount', 'total']);
const FREE = new Set(['name', 'login', 'nick', 'city', 'title', 'body', 'text', 'message', 'code', 'legalName', 'licenseNo', 'holder', 'type', 'description', 'place', 'path', 'about', 'website', 'phone', 'address', 'ru', 'photo', 'email', 'specialties']);   // написал человек: показывать как есть
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i, ISO = /^\d{4}-\d\d-\d\d(T|$)/;

/** Строки «Было» и «Стало»: [{ label: [части], before, after }], значения уже понятные: { title } наш текст или { name } как есть. */
export function diffOf(r, { ROLE, PERMS, fmt, money, fmtBytes, loc }) {
  const value = (k, v) => {
    if (v === null || v === undefined || v === '') return { title: 'Пусто' };
    if (typeof v === 'boolean') return { title: v ? 'Да' : 'Нет' };
    if (Array.isArray(v)) {
      if (!v.length) return { title: 'Пусто' };
      const parts = v.map((x) => value(k, x)).filter(Boolean);
      return parts.length ? { list: parts } : { title: String(v.length) };
    }
    if (typeof v === 'object') return null;
    if (typeof v === 'number') return { name: k === 'bytes' ? fmtBytes(v) : MONEY.has(k) ? money(v) : String(v) };
    if (UUID.test(v)) return r.names?.[v] ? { name: r.names[v] } : null;
    if (k === 'plan') return { title: PLAN[v] || 'Другой тариф' };
    if (k === 'role') return { title: ROLE[v] || 'Другая роль' };
    if (k === 'permissions') return PERMS[v] ? { title: PERMS[v] } : null;
    if (ISO.test(v)) return { name: v.length > 10 ? fmt(v) : new Date(v + 'T12:00').toLocaleDateString(loc) };
    if (FREE.has(k)) return { name: v };
    if (VALUE[v] || KEY[v]) return { title: VALUE[v] || KEY[v] };
    return /^[a-z0-9_.:/]+$/.test(v) ? null : { name: v };
  };
  const wrap = (v) => (Array.isArray(v) || (v !== null && typeof v !== 'object' && v !== undefined) ? { [r.target_id]: v } : v || {});
  const rows = [], B = wrap(r.before), A = wrap(r.after);
  const walk = (b, a, path, depth) => {
    const keys = r.after == null ? Object.keys(b) : Object.keys(a);
    for (const k of keys) {
      if (!KEY[k]) continue;
      const vb = b[k], va = a[k], obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
      if (obj(va) || obj(vb)) { if (depth < 3) walk(obj(vb) ? vb : {}, obj(va) ? va : {}, [...path, KEY[k]], depth + 1); continue; }
      if (r.before != null && r.after != null && k in b && JSON.stringify(vb ?? null) === JSON.stringify(va ?? null)) continue;   // не изменилось
      const x = { label: [...path, KEY[k]] };
      if (k in b) x.before = value(k, vb);
      if (k in a) x.after = value(k, va);
      if (x.before || x.after) rows.push(x);
    }
  };
  walk(B, A, [], 0);
  return rows;
}

/** Коды действий и причин, чьи названия на экране подходят под поиск. tr — перевод на язык панели. */
export function codesFor(q, ACTION, tr = (s) => s) {
  const s = q.trim().toLowerCase(); if (s.length < 2) return [];
  const has = (t) => t.toLowerCase().includes(s) || String(tr(t)).toLowerCase().includes(s);
  return [...Object.keys(ACTION).filter((k) => has(ACTION[k])), ...Object.keys(REASONS).filter((k) => /^[a-z0-9_]+$/.test(k) && has(REASONS[k][0]))];
}
