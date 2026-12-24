# Инструкция для разработчиков: код и перенос платформы HealKap

Документ самодостаточный: по нему можно поднять платформу с нуля, разобраться в коде и перенести её на другой сервер. Короткий обзор: [README.md](../README.md).

## 1. Что это за система

| Часть | Адрес | Где код | Как отдаётся |
|---|---|---|---|
| Приложение (пациент, врач, медцентр) | `https://домен/` | корень репозитория | статика nginx, `/var/www/healkap` |
| Страница врача или медцентра | `https://домен/ник` (и `/p/ник`) | `web/p/` | одна оболочка, данные из API |
| Панель суперадмина | `https://домен/garant/` (`HK_PANEL_PATH`) | `admin/` | статика nginx, `/var/www/healkap-admin/garant` |
| Панель админов | `https://домен/master/` (`HK_ADMIN_PATH`) | тот же `admin/` | статика nginx, `/var/www/healkap-admin/master` |
| Кабинет медцентра | `https://домен/clinic/` и программа для компьютера | `clinic/`, `desktop/` ([описание](../desktop/README.md), [план](CLINIC_PLAN.md)) | статика nginx, `/var/www/healkap-admin/clinic`; установщик |
| Backend | `https://домен/api/` | `server/` | Node.js на `127.0.0.1:3100` за nginx |
| База | локально | `server/migrations/` | PostgreSQL |

Схема:
```
Браузер ──► nginx ──┬─ /               приложение (PWA)
                    ├─ /ник, /p/ник    публичная страница (web/p/index.html)
                    ├─ /garant/        панель суперадмина
                    ├─ /master/        панель админов
                    └─ /api/ ──► Node.js (Fastify) ──► PostgreSQL
                                   ├─► healkap-console (Unix-сокет, консоль сервера, включена всегда, сама проверяет ключ владельца)
                                   └─► coturn (TURN для звонков)
```
Фронтенд без сборщика: чистый JS и CSS. Единственный шаг сборки: `python3 build.py` для CSS приложения. Backend: Node.js 22+, Fastify 5, `pg`, `@simplewebauthn/server`, `qrcode`. Полный контекст проекта: [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md).

## 2. Требования к серверу
Ubuntu 22.04+ или Debian 12+, root, 2 ГБ памяти (скрипт сам добавит swap), домен с записью A на IP сервера. Домен нужен и для HTTPS, и для passkey: смена домена делает все ключи входа недействительными.

## 3. Установка с нуля
```bash
git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
```
```bash
HK_DOMAIN=ваш-домен HK_EMAIL=ваша@почта bash install.sh
```
```bash
healkap-ctl owner-init "Имя владельца"
```
Что делает `install.sh` (идемпотентен, им же обновляют):
1. nginx, certbot, rsync; копирует приложение в `/var/www/healkap`, создаёт сайт nginx.
2. `server/deploy/install.sh`: PostgreSQL (роли `healkap_owner` для миграций и `healkap_app` ограниченная для работы), Node 22, swap, пользователь `healkap`.
3. Создаёт ключи и `/etc/healkap/healkap.env` (права 600), только если файла ещё нет.
4. Применяет миграции, ставит службу systemd `healkap-api` и команду `healkap-ctl`.
5. Копирует панель в `/var/www/healkap-admin/garant` и `/var/www/healkap-admin/master`, публичные страницы в `/var/www/healkap-admin/p`, пишет `/etc/nginx/snippets/healkap-api.conf` (маршруты `/api/`, `/garant/`, `/master/`, `/ник`) со строгой CSP.
6. Включает HTTPS сертификатом Let's Encrypt.
7. Ставит coturn для звонков (`server/deploy/turn.sh`), службу консоли сервера (включена всегда, открывается ключом; аварийно `healkap-console off`) и таймер ночных резервных копий `healkap-backup.timer` (~03:30, 14 копий в `/var/backups/healkap`).

После установки владелец: ссылка из `owner-init` на iPhone, основной и резервный ключ, 10 кодов восстановления. Приватный ключ шифрования `/etc/healkap/enc-private.key` скопировать в менеджер паролей и удалить с сервера.

Обновление (миграции применяются сами):
```bash
cd /opt/healkap && git pull && bash install.sh
```
Затем полностью закрыть и открыть приложение и панель.

## 4. Настройки (переменные окружения)
Все в `/etc/healkap/healkap.env`, шаблон `server/.env.example`. В коде секретов и адресов нет, читаются в `server/src/config.js`.

| Переменная | Назначение |
|---|---|
| `HK_DOMAIN` | домен; из него origin и RP ID для passkey |
| `HK_ORIGIN`, `HK_RP_ID` | переопределение origin и RP ID (менять нельзя без потери ключей) |
| `HK_PANEL_PATH` | адрес панели владельца (суперадмина), по умолчанию `garant` |
| `HK_ADMIN_PATH` | адрес панели обычных админов, по умолчанию `master` |
| | Оба адреса берутся из `/etc/healkap/healkap.env`; репозиторий публичный, поэтому на боевом сервере задайте свои неочевидные (3–64 символа: a-z, 0-9, `-`, `_`; не `api`, `p`, `assets`, `admin`). После смены — `bash install.sh`: старые копии панели удаляются, ссылки-приглашения со старым адресом перестают работать |
| `HK_ENTRY_ENFORCE` | `1` — сервер сверяет адрес входа с ролью (заголовок `X-HK-Entry` ставит только nginx; в `install.sh` включается сам, при локальной разработке выключен) |
| `HK_PORT`, `HK_HOST` | порт и адрес backend (3100, 127.0.0.1) |
| `HK_DATABASE_URL` | подключение приложения (роль `healkap_app`) |
| `HK_MIGRATE_DATABASE_URL` | подключение для миграций (роль `healkap_owner`); на сервере — в `/etc/healkap/migrate.env`, только root |
| `HK_APP_DB_ROLE` | роль, которой миграции выдают права |
| `HK_ENC_PUBLIC_KEY` | публичный ключ шифрования (приватный на сервере не хранится) |
| `HK_HMAC_KEY` | ключ HMAC для поиска по телефону и почте; из него же выводится ключ копии почты (`users.email_owner_enc`) |
| `HK_FILE_KEY` | ключ файлов (32 байта, base64): документы к отзывам и заметки владельца. `install.sh` создаёт один раз; не менять и не терять, иначе файлы не открыть |
| `HK_RECOVERY_DELAY_HOURS`, `HK_COOLDOWN_HOURS` | 24 ч задержка восстановления; 24 ч запрет глобальных изменений после смены ключей |
| `HK_PANEL_SESSION_HOURS`, `HK_STEPUP_MINUTES`, `HK_ENROLL_MINUTES`, `HK_APP_SESSION_DAYS` | сроки сеансов и проверок |
| `HK_RATE_LOGIN_MAX`, `HK_DELETION_DUE_DAYS` | лимит попыток входа; срок исполнения запроса на удаление |
| `HK_TEST_SMS_CODE` | тестовый SMS-код (`123456`) только для автотестов; `install.sh` удаляет его с сервера |
| `HK_TRUST_PROXY`, `HK_INSECURE_COOKIES` | кому верить в X-Forwarded-For (по умолчанию `127.0.0.1,::1`; `0` — никому, `1` — всем); cookie без HTTPS (только для локальной отладки) |
| `HK_SMTP_URL`, `HK_MAIL_FROM` | почта (`smtps://user:pass@host:465`, Яндекс 360: `smtps://no-reply%40домен:пароль-приложения@smtp.yandex.ru:465`): восстановление пароля и письма людям — безопасность (смена пароля, новый вход, смена почты), записи (подтверждение, напоминание за сутки), отзывы и решения модерации, важные сообщения HealKap (`src/mail-notify.js`). Пусто — писем нет; проверка: «Мониторинг» → «Почта» → тестовое письмо |
| `HK_BACKUP_REMOTE`, `HK_BACKUP_SSH_KEY`, `HK_BACKUP_PING_URL`, `HK_HEARTBEAT_URL` | копия вне сервера; внешний мониторинг |
| `HK_S3_ENDPOINT`, `HK_S3_REGION`, `HK_S3_BUCKET`, `HK_S3_ACCESS_KEY`, `HK_S3_SECRET_KEY`, `HK_S3_PREFIX`, `HK_S3_KEEP` | копии в S3; лежат в `/etc/healkap/s3.env`, не в `healkap.env` (API их не видит); задаются командой `healkap-s3 setup` |
| `HK_BACKUP_DIR`, `HK_DISK_PATH` | папка резервных копий; диск для мониторинга |
| `HK_CONSOLE_SOCKET` | сокет службы консоли сервера |
| `HK_ICE_SERVERS`, `HK_TURN_HOST`, `HK_TURN_PORT`, `HK_TURN_SECRET`, `HK_TURN_TLS`, `HK_TURN_TLS_PORT` | звонки (STUN/TURN); секрет TURN клиенту не отдаётся, выдаются временные логины на 6 часов |
| `HK_VAPID_PUBLIC_KEY`, `HK_VAPID_PRIVATE_KEY` | push-уведомления |
| `HK_OPS_PUSH_JOB`, `HK_PANEL_PUSH_JOB` | фоновые push владельцу (сбои, нагрузка, изменения админов) и push о новых заявках; включены, `0` — выключить |
| `HK_TZ` | часовой пояс графика врача (по умолчанию `Asia/Yerevan`) |

Переменные установщика: `HK_EMAIL`, `HK_SKIP_HTTPS`, `HK_WEB_DIR`, `HK_APP_DIR`, `HK_ENV_DIR`, `HK_DB_NAME`, `HK_SWAP_MB`, `HK_SKIP_NGINX`, `HK_SKIP_SWAP`.

## 5. Структура репозитория
```
index.html, app.js, auth.js, cabinet.js,     приложение (все роли)
messenger.js, sheets.js, notifs.js, pwa.js,
mypage.js, schedule.js, seller.js, i18n.js,
liquid.js, blur.js, haptics.js, callsound.js,
maint.js, sw.js, *.css, assets/
src/*.css + build.py                        исходники CSS приложения (не править корневые *.css)
web/p/                                      публичная страница профиля
admin/                                      панель суперадмина и админов (i18n-panel.js, vendor/ — xterm)
server/src/, migrations/, test/, deploy/    backend
install.sh, scripts/backup.sh, restore.sh   установка, копии, перенос
docs/, server/docs/                         документация
```

### Приложение
- `app.js` общие функции, лента, поиск, маркетплейс, переключение экранов; `auth.js` вход, регистрация, Face ID и код-пароль, 2FA; `cabinet.js` кабинет, записи, отзывы, дипломы; `messenger.js` чаты и звонки; `sheets.js` шторки; `notifs.js` уведомления и их настройки; `pwa.js` сервис-воркер и push; `mypage.js`, `schedule.js`, `seller.js` — моя страница, график врача, продажи; `i18n.js` переводы (25 языков; язык — выбор пользователя или язык системы). Править только `i18n.js`: `build.py` собирает из него движок `i18n-run.js` и словари `i18n-<язык>.js`; приложение грузит движок и один словарь (для русского — ни одного), CI сверяет собранные файлы. Блики стекла (`blur.js`) неподвижны: двигать их по прокрутке нельзя — переменные на корне страницы перерисовывают весь экран, и прокрутка на телефоне падает до нескольких кадров в секунду.
- Правка стилей: меняйте `src/*.css`, затем `python3 build.py` (переводит px в rem для макета шириной 439 px).
- Правка любого файла приложения: увеличьте `SHELL` в `sw.js` (`hk-shell-vNN`), иначе у пользователей останется старый кэш.
- Правила интерфейса: дизайн [HealKap Glass](BUTTONS.md); нет горизонтальной прокрутки; работает свайп назад слева направо; нижнее меню одного размера во всех аккаунтах; поиск везде по ФИО, айди, нику или почте (телефон есть только у медцентра).
- Данные идут через API (`/api/app/*`, `/api/public/*`): вход, профиль, чаты и звонки, записи, отзывы, маркетплейс, уведомления, документы, дипломы. Демо-аккаунтов нет. На устройстве (`localStorage`) хранятся только сеанс и кэш аккаунтов (`hk_session`, `hk_accts`), Face ID и код-пароль (`hk_fid`, `hk_lock`), язык (`hk_lang`), корзина и избранные товары (`hk_cart`, `hk_favp`) и мелкие настройки (виброотклик, звук).

### Публичная страница
`web/p/index.html` + `p.js` + `p.css`. Ник берётся из адреса, данные из `GET /api/public/profile/:nick`. Стили приложения копируются установщиком в `/p/app/`. Фон из `GET /api/public/config`. Ник не может совпадать со служебными словами и именами файлов (`nickAllowed` в `server/src/routes/profiles.js`; те же правила в регулярном выражении nginx в `server/deploy/install.sh`).

### Панель
`admin/index.html`, `panel.css`, `panel.js` (ES-модуль без сборки), `i18n-panel.js` (перевод панели на English и Հայերեն: новые русские строки добавлять в словарь). Одна сборка отдаётся по двум адресам: `/garant/` (владелец) и `/master/` (админы). Вызовы API идут через `api(method, path, body)`; коды ошибок переводит таблица `ERR`. Опасное действие: окно причины `askReason` и повторная проверка ключом (step-up). Скрыть кнопку недостаточно: права проверяет сервер. Разделы: [server/docs/PANEL_SECTIONS.md](../server/docs/PANEL_SECTIONS.md).

### Backend
| Файл | Назначение |
|---|---|
| `src/config.js` | вся конфигурация из `HK_*` |
| `src/db.js` | пул соединений, миграции под ролью-владельцем |
| `src/crypto.js` | гибридное шифрование X25519 + HKDF + AES-256-GCM, хеши, HMAC |
| `src/guards.js` | сеанс, роль, право, step-up, «охлаждение» |
| `src/lib.js` | `audit` (журнал), `tx` (транзакции), сеансы, `HttpError` |
| `src/cli.js` | `gen-keys`, `migrate`, `owner-init`, `recovery-start`, `recovery-complete`, `console-keys` |
| `src/routes/*.js` | маршруты; префиксы заданы в `src/app.js` |

Группы маршрутов (`server/src/routes/`): `panel-auth` (passkey, сеансы), `admins`, `staff` (чат команды, зарплаты), `moderation`, `billing`, `platform` (настройки платформы), `profiles` (страницы профилей и врачи медцентра), `hk-messages`, `hk-social`, `hk-calls` (сообщения, лента и звонки от HealKap), `ops` (аккаунты, роли, записи, тарифы, лицензии, статистика, аварийный доступ), `misc` (главная, журнал, удаление), `monitor`, `security-log`, `console` (консоль и резервные копии), `catalog`, `public` (публичное, вход и регистрация в приложении), `chats`, `chat-calls`, `schedule`, `reviews`, `workplaces`, `market`, `notifications`, `profile-changes`, `my-docs`, `diplomas`, `app-avatar`, `panel-avatar`.

## 6. Как менять backend
Новый защищённый маршрут панели:
```js
app.post('/something', {
  preHandler: app.panel({ owner: true, stepup: true, noCooldown: true }),
  schema: { body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string' } } } },
}, async (req) => {
  const reason = validateReason(req.body.reason);
  return tx(db, async (q) => {
    /* UPDATE ... (только параметризованные запросы $1, $2) */
    await audit(q, { req, action: 'thing.change', targetType: 'thing', targetId: id, before, after, reason });
  });
});
```
Правила:
1. Каждый маршрут панели начинается с `app.panel(...)`. Опции: `owner` (только владелец), `perm` (право админа), `stepup`, `noCooldown`.
2. Изменение и запись в журнал в одной транзакции. Отказы пишутся автоматически.
3. Вход описывается JSON-схемой (`schema`), SQL только с параметрами.
4. Клинические данные (переписка, медфайлы) в панель не подключаются: маршруты `/api/panel/chats|messages|files|medical/*` всегда 403.
5. Схема БД меняется только новым файлом `server/migrations/NNN_имя.sql`. Старые не править. Журнал `audit_log` только на добавление, запрещено и на уровне БД, записи связаны цепочкой хешей (проверка: раздел «Журнал» в панели).
6. Новые возможности тарифов: строка в `features` через миграцию, затем настройка в панели «Подписки».
7. Удаление аккаунта: мягкое (30 дней) и безвозвратное из панели (только владелец). Одобрение заявки пользователя («Модерация» → «Удаление данных») запускает мягкое удаление и закрывает заявку.
8. Замена файла удаляет прежний (правило в конце документа).

## 7. Безопасность (кратко)
- Вход в панель только по passkey (WebAuthn), резервный ключ обязателен, SMS-вход в панель отсутствует.
- Роли на сервере: пациент, врач, клиника, админ, суперадмин. Права проверяются при каждом запросе. Обычный админ на команды владельца получает 403 (есть автотест).
- Телефон и почта хранятся как HMAC (для поиска) и шифр. Публичный ключ на сервере, приватный только у владельца.
- Восстановление владельца: коды, затем 24 часа задержки, в это время можно отменить с действующего сеанса ([RECOVERY](../server/docs/RECOVERY.md)).
- Заголовки безопасности (helmet), строгая CSP для панели и публичных страниц, лимиты запросов, cookie `httpOnly`, `sameSite`.
- Страница приложения (`index.html`): CSP без встроенных скриптов, запрет встраивания в чужие сайты (`frame-ancestors`, `X-Frame-Options`), `nosniff` — файл `/etc/nginx/snippets/healkap-site-headers.conf`, его пишет корневой `install.sh` при каждом запуске. Встроенные `<script>` и обработчики `onclick=` в приложении не работают; новые внешние адреса картинок (как карты OpenStreetMap) добавлять в `img-src`.
- Подробнее: [server/docs/SECURITY.md](../server/docs/SECURITY.md).

## 8. Локальная разработка и тесты
```bash
cd server && npm ci
```
База для тестов (один раз):
```bash
sudo -u postgres psql -c "CREATE ROLE hk LOGIN SUPERUSER PASSWORD 'hk_test'; CREATE ROLE hk_app LOGIN PASSWORD 'hk_app'; CREATE DATABASE hk_test OWNER hk;"
```
```bash
npm test
```
Ожидается 162 пройденных теста (`server/test/*.test.js`). Если PostgreSQL остановлен (`ECONNREFUSED`): `service postgresql start`. Для ручного запуска: `cp .env.example .env`, `node src/cli.js gen-keys`, подставьте значения в `.env`, затем `set -a; . ./.env; set +a; npm run migrate; npm start`.

## 9. Перенос на другой сервер
Что нужно перенести: база, `/etc/healkap/healkap.env`, приватный ключ шифрования (отдельно и безопасно). Код берётся из GitHub.

1. Старый сервер: резервная копия.
```bash
bash /opt/healkap/scripts/backup.sh
```
Скачайте архив (там база и env с паролями, зашифровано ключом владельца): если задана `HK_BACKUP_DIR` (её ставит `install.sh`), он в `/var/backups/healkap/`, иначе `/root/healkap-backup-ДАТА.tar.gz.enc`. Скачать можно и в панели («Мониторинг» → резервные копии).
2. Новый сервер: код.
```bash
git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
```
3. Закачайте архив и восстановите (домен прежний):
```bash
HK_DOMAIN=тот-же-домен bash scripts/restore.sh /root/healkap-backup-ДАТА.tar.gz.enc /root/enc-private.key
shred -u /root/enc-private.key   # ключ на сервере не оставляем
```
4. Направьте DNS домена на новый IP. Когда DNS заработает, включите HTTPS:
```bash
HK_DOMAIN=тот-же-домен HK_EMAIL=ваша@почта bash install.sh
```
5. Проверьте: `https://домен/api/health`, вход в `https://домен/garant/` вашим ключом, проверка цепочки журнала в панели.
6. Старый сервер отключайте только после проверки. Приватный ключ шифрования на новый сервер не нужен для работы, он нужен для чтения зашифрованных данных там, где вы будете их расшифровывать.

Если домен меняется: все passkey станут недействительны. Тогда на новом домене выполните `healkap-ctl owner-init "Имя"` для нового владельца (после ручной очистки старого) либо процедуру восстановления из [RECOVERY](../server/docs/RECOVERY.md). Данные пациентов при этом сохраняются.

## 10. Эксплуатация
| Задача | Команда |
|---|---|
| Состояние службы | `systemctl status healkap-api` |
| Журнал backend | `journalctl -u healkap-api -n 100` |
| Перезапуск | `systemctl restart healkap-api` |
| Проверка nginx | `nginx -t && systemctl reload nginx` |
| Резервная копия | `bash /opt/healkap/scripts/backup.sh` (ночью сама по таймеру `healkap-backup.timer`; копию уносить с сервера) |
| Консоль сервера в панели | включена всегда; `healkap-console off` / `on` / `restart` / `status`; ключи владельца: `keys` / `trust` |
| Проверка API | `curl https://домен/api/health` |

## 11. Что ещё не сделано
- Хранение клинической переписки с отдельными ключами, недоступными панели.
- Исполнение удаления данных по закону ([DELETION](../server/docs/DELETION.md)).
- Выгрузка журнала на внешнее хранилище.
- Автоочистка неиспользованных вложений сообщений HealKap (`hk_media`).
- Push и тексты от сервера только на русском.
- На публичной странице действия (запись, чат) ведут в приложение.

## Правило: замена файла удаляет прежний

Когда меняется фон (платформы, панели, панели для админов), фото профиля, фото страницы врача или медцентра,
фото товара или любой другой мультимедийный файл, новый файл ставится, а прежний удаляется с сервера.
Старые файлы не хранятся «в истории» и не могут показаться под новым.
- Фоны: `pruneBackgrounds()` в `server/src/routes/platform.js` после каждого сохранения фона.
- Фото профиля: одобренное новое фото удаляет прежнее и фото страницы (`profile-changes.js`), фото страницы — прежнее фото из приложения (`profiles.js`).
- Фото из закрытых заявок на изменение данных стираются при решении.
- Встроенных фонов в коде нет: пока фон не загружен, фон тёмный.
Новый код, который заменяет файлы, обязан удалять прежние так же.
