# Инструкция для разработчиков: код и перенос платформы HealKap

Документ самодостаточный: по нему можно поднять платформу с нуля, разобраться в коде и перенести её на другой сервер. Короткий обзор: [README.md](../README.md).

## 1. Что это за система

| Часть | Адрес | Где код | Как отдаётся |
|---|---|---|---|
| Приложение пациента | `https://домен/` | корень репозитория | статика nginx, `/var/www/healkap` |
| Страница врача или медцентра | `https://домен/ник` (и `/p/ник`) | `web/p/` | одна оболочка, данные из API |
| Панель суперадмина | `https://домен/garant/` | `admin/` | статика nginx, `/var/www/healkap-admin/garant` |
| Backend | `https://домен/api/` | `server/` | Node.js на `127.0.0.1:3100` за nginx |
| База | локально | `server/migrations/` | PostgreSQL |

Схема:
```
Браузер ──► nginx ──┬─ /               приложение пациента
                    ├─ /ник, /p/ник    публичная страница (web/p/index.html)
                    ├─ /garant/        панель суперадмина
                    └─ /api/ ──► Node.js (Fastify) ──► PostgreSQL
```
Фронтенд без сборщика: чистый JS и CSS. Единственный шаг сборки: `python3 build.py` для CSS приложения. Backend: Node.js 22+, Fastify 5, `pg`, `@simplewebauthn/server`.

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
1. nginx, certbot, rsync; копирует приложение пациента в `/var/www/healkap`, создаёт сайт nginx.
2. `server/deploy/install.sh`: PostgreSQL (роли `healkap_owner` для миграций и `healkap_app` ограниченная для работы), Node 22, swap, пользователь `healkap`.
3. Создаёт ключи и `/etc/healkap/healkap.env` (права 600), только если файла ещё нет.
4. Применяет миграции, ставит службу systemd `healkap-api` и команду `healkap-ctl`.
5. Копирует панель в `/var/www/healkap-admin/garant`, публичные страницы в `/var/www/healkap-admin/p`, пишет `/etc/nginx/snippets/healkap-api.conf` (маршруты `/api/`, `/garant/`, `/ник`).
6. Включает HTTPS сертификатом Let's Encrypt.

После установки владелец: ссылка из `owner-init` на iPhone, основной и резервный ключ, 10 кодов восстановления. Приватный ключ шифрования `/etc/healkap/enc-private.key` скопировать в менеджер паролей и удалить с сервера.

Обновление: `cd /opt/healkap && git pull && bash install.sh`.

## 4. Настройки (переменные окружения)
Все в `/etc/healkap/healkap.env`, шаблон `server/.env.example`. В коде секретов и адресов нет, читаются в `server/src/config.js`.

| Переменная | Назначение |
|---|---|
| `HK_DOMAIN` | домен; из него origin и RP ID для passkey |
| `HK_ORIGIN`, `HK_RP_ID` | переопределение origin и RP ID (менять нельзя без потери ключей) |
| `HK_PANEL_PATH` | адрес панели владельца (суперадмина), по умолчанию `garant` |
| `HK_ADMIN_PATH` | адрес панели обычных админов, по умолчанию `master` |
| `HK_ENTRY_ENFORCE` | `1` — сервер сверяет адрес входа с ролью (заголовок `X-HK-Entry` ставит только nginx; в `install.sh` включается сам, при локальной разработке выключен) |
| `HK_PORT`, `HK_HOST` | порт и адрес backend (3100, 127.0.0.1) |
| `HK_DATABASE_URL` | подключение приложения (роль `healkap_app`) |
| `HK_MIGRATE_DATABASE_URL` | подключение для миграций (роль `healkap_owner`) |
| `HK_APP_DB_ROLE` | роль, которой миграции выдают права |
| `HK_ENC_PUBLIC_KEY` | публичный ключ шифрования (приватный на сервере не хранится) |
| `HK_HMAC_KEY` | ключ HMAC для поиска по телефону и почте |
| `HK_RECOVERY_DELAY_HOURS`, `HK_COOLDOWN_HOURS` | 24 ч задержка восстановления; 24 ч запрет глобальных изменений после смены ключей |
| `HK_PANEL_SESSION_HOURS`, `HK_STEPUP_MINUTES`, `HK_ENROLL_MINUTES`, `HK_APP_SESSION_DAYS` | сроки сеансов и проверок |
| `HK_RATE_LOGIN_MAX`, `HK_DELETION_DUE_DAYS` | лимит попыток входа; срок исполнения запроса на удаление |
| `HK_TEST_SMS_CODE` | тестовый SMS-код (`123456`); в бою удалить |
| `HK_TRUST_PROXY`, `HK_INSECURE_COOKIES` | за прокси; cookie без HTTPS (только для локальной отладки) |

Переменные установщика: `HK_EMAIL`, `HK_SKIP_HTTPS`, `HK_WEB_DIR`, `HK_APP_DIR`, `HK_ENV_DIR`, `HK_DB_NAME`, `HK_SWAP_MB`, `HK_SKIP_NGINX`, `HK_SKIP_SWAP`.

## 5. Структура репозитория
```
index.html, app.js, auth.js, cabinet.js,     приложение пациента
messenger.js, sheets.js, i18n.js,
liquid.js, pwa.js, sw.js, *.css, assets/
src/*.css + build.py                        исходники CSS приложения (не править корневые *.css)
web/p/                                      публичная страница профиля
admin/                                      панель суперадмина
server/src/, migrations/, test/, deploy/    backend
install.sh, scripts/backup.sh, restore.sh   установка, копии, перенос
docs/, server/docs/                         документация
```

### Приложение пациента
- `app.js` общие функции и переключение экранов; `auth.js` вход, регистрация, Face ID и код-пароль; `cabinet.js` кабинет; `messenger.js` сообщения; `sheets.js` шторки; `i18n.js` переводы (25 языков, по умолчанию английский).
- Правка стилей: меняйте `src/*.css`, затем `python3 build.py` (переводит px в rem для макета шириной 439 px).
- Правка любого файла приложения: увеличьте `SHELL` в `sw.js` (`hk-shell-vNN`), иначе у пользователей останется старый кэш.
- Правила интерфейса: нет горизонтальной прокрутки; работает свайп назад слева направо; нижнее меню одного размера во всех аккаунтах; кнопки по [эталону](BUTTONS.md); поиск везде по ФИО, айди, номеру или e-mail.
- Состояние сейчас в браузере (`localStorage`, демо-аккаунты в `auth.js`). Подключение к `/api/app/*` не завершено.

### Публичная страница
`web/p/index.html` + `p.js` + `p.css`. Ник берётся из адреса, данные из `GET /api/public/profile/:nick`. Стили приложения копируются установщиком в `/p/app/`. Фон из `GET /api/public/config`. Ник не может совпадать со служебными словами и именами файлов (`nickAllowed` в `server/src/routes/profiles.js`; те же правила в регулярном выражении nginx в `server/deploy/install.sh`).

### Панель
`admin/index.html`, `panel.css`, `panel.js` (ES-модуль без сборки). Вызовы API идут через `api(method, path, body)`; коды ошибок переводит таблица `ERR`. Опасное действие: окно причины `askReason` и повторная проверка ключом (step-up). Скрыть кнопку недостаточно: права проверяет сервер. Разделы: [server/docs/PANEL_SECTIONS.md](../server/docs/PANEL_SECTIONS.md).

### Backend
| Файл | Назначение |
|---|---|
| `src/config.js` | вся конфигурация из `HK_*` |
| `src/db.js` | пул соединений, миграции под ролью-владельцем |
| `src/crypto.js` | гибридное шифрование X25519 + HKDF + AES-256-GCM, хеши, HMAC |
| `src/guards.js` | сеанс, роль, право, step-up, «охлаждение» |
| `src/lib.js` | `audit` (журнал), `tx` (транзакции), сеансы, `HttpError` |
| `src/cli.js` | `gen-keys`, `migrate`, `owner-init`, `recovery-start`, `recovery-complete` |
| `src/routes/*.js` | маршруты; префиксы заданы в `src/app.js` |

Группы маршрутов: `panel-auth` (passkey, сеансы), `admins`, `moderation`, `billing`, `platform`, `profiles` (страницы профилей и врачи медцентра), `hk-messages` (рассылки), `ops` (аккаунты, роли, записи, тарифы, лицензии, статистика), `misc` (журнал, удаление), `public` (публичное и приложение), `panel-avatar`.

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
7. Необратимое удаление данных в версию 1 не входит: запросы на удаление принимаются и ведутся по статусам.

## 7. Безопасность (кратко)
- Вход в панель только по passkey (WebAuthn), резервный ключ обязателен, SMS-вход в панель отсутствует.
- Роли на сервере: пациент, врач, клиника, админ, суперадмин. Права проверяются при каждом запросе. Обычный админ на команды владельца получает 403 (есть автотест).
- Телефон и почта хранятся как HMAC (для поиска) и шифр. Публичный ключ на сервере, приватный только у владельца.
- Восстановление владельца: коды, затем 24 часа задержки, в это время можно отменить с действующего сеанса ([RECOVERY](../server/docs/RECOVERY.md)).
- Заголовки безопасности (helmet), строгая CSP для панели и публичных страниц, лимиты запросов, cookie `httpOnly`, `sameSite`.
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
Ожидается 28 пройденных тестов (7 пунктов приёмки и дополнительные проверки). Для ручного запуска: `cp .env.example .env`, `node src/cli.js gen-keys`, подставьте значения в `.env`, затем `set -a; . ./.env; set +a; npm run migrate; npm start`.

## 9. Перенос на другой сервер
Что нужно перенести: база, `/etc/healkap/healkap.env`, приватный ключ шифрования (отдельно и безопасно). Код берётся из GitHub.

1. Старый сервер: резервная копия.
```bash
bash /opt/healkap/scripts/backup.sh
```
Скачайте `/root/healkap-backup-ДАТА.tar.gz` (там база и env с паролями, права 600).
2. Новый сервер: код.
```bash
git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
```
3. Закачайте архив и восстановите (домен прежний):
```bash
HK_DOMAIN=тот-же-домен bash scripts/restore.sh /root/healkap-backup-ДАТА.tar.gz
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
| Резервная копия | `bash /opt/healkap/scripts/backup.sh` (ежедневно по cron, копию уносить с сервера) |
| Проверка API | `curl https://домен/api/health` |

## 11. Что ещё не сделано
- SMS-провайдер (сейчас тестовый код), перед боем удалить `HK_TEST_SMS_CODE`.
- Подключение приложения пациента к `/api/app/*`: сейчас данные в браузере.
- На публичной странице нет постов, избранного, записи и чата (кнопки ведут в приложение), нет превью ссылок.
- Загрузка документов врачей для проверки.
- Хранение клинической переписки с отдельными ключами, недоступными панели.
- Исполнение удаления данных по закону ([DELETION](../server/docs/DELETION.md)).
- Перевод контента на языки кроме русского и английского.

## Правило: замена файла удаляет прежний

Когда меняется фон (платформы, панели, панели для админов), фото профиля, фото страницы врача или медцентра,
фото товара или любой другой мультимедийный файл, новый файл ставится, а прежний удаляется с сервера.
Старые файлы не хранятся «в истории» и не могут показаться под новым.
- Фоны: `pruneBackgrounds()` в `server/src/routes/platform.js` после каждого сохранения фона.
- Фото профиля: одобренное новое фото удаляет прежнее и фото страницы (`profile-changes.js`), фото страницы — прежнее фото из приложения (`profiles.js`).
- Фото из закрытых заявок на изменение данных стираются при решении.
- Встроенных фонов в коде нет: пока фон не загружен, фон тёмный.
Новый код, который заменяет файлы, обязан удалять прежние так же.
