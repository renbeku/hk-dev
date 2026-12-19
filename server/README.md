# HealKap backend и панель суперадмина

Backend (Node.js 22 + Fastify + PostgreSQL) работает за nginx по пути `/api`. Панель — статическое приложение в `../admin`, отдаётся по `/garant/` (владелец) и `/master/` (админы).

## Быстрый старт для разработчика

```bash
cd server && npm ci
cp .env.example .env          # заполните значения; .env в репозиторий не попадает
node src/cli.js gen-keys      # ключи шифрования и HMAC для .env
set -a; . ./.env; set +a
npm run migrate               # схема БД
npm start                     # API на 127.0.0.1:3100
npm test                      # 113 тестов; нужна БД hk_test, см. test/helpers.js
```

Те же тесты запускаются в GitHub Actions при каждом пуше и пул-реквесте (`.github/workflows/ci.yml`, PostgreSQL 16).

Установка на сервер одним скриптом: [docs/DEPLOY_AND_MIGRATION.md](docs/DEPLOY_AND_MIGRATION.md).

## Карта кода

| Файл | Что внутри |
|---|---|
| `src/config.js` | Вся конфигурация из переменных окружения (`HK_*`). Секретов в коде нет. |
| `src/db.js` | Пул соединений и миграции. Миграции идут от роли-владельца, приложение работает под ограниченной ролью. |
| `migrations/*.sql` | Схема БД. Новые изменения только новым файлом `00N_name.sql`, старые не править. |
| `src/crypto.js` | Гибридное шифрование (X25519 + HKDF + AES-256-GCM), хеши, токены. |
| `src/guards.js` | Проверка сеанса, роли, права, повторной проверки личности (step-up), «охлаждения». |
| `src/lib.js` | Журнал (`audit`), транзакции (`tx`), сеансы, ошибки. |
| `src/routes/*.js` | Маршруты, префиксы заданы в `src/app.js`. Полный список групп: [docs/DEV_HANDBOOK.md](../docs/DEV_HANDBOOK.md#backend). Основные: |
| `src/routes/panel-auth.js` | Passkey: регистрация ключей, вход, step-up, сеансы, отмена восстановления. |
| `src/routes/admins.js` | Приглашение, права, приостановка, отзыв админов (только владелец). |
| `src/routes/moderation.js` | Отзывы, жалобы, проверка профилей, запрет на клинические данные. |
| `src/routes/billing.js` | Тарифы, возможности, подписки, личные переопределения. |
| `src/routes/platform.js` | Фон, объявления, обслуживание, отключение функций, рассылки. |
| `src/routes/misc.js` | Главная, журнал, проверка цепочки, запросы на удаление данных. |
| `src/routes/ops.js` | Аккаунты, роли админов, записи, тарифы, лицензии, статистика, аварийный доступ. |
| `src/routes/public.js` | Публичные эндпоинты, вход и регистрация в приложении, 2FA. |
| `src/push.js`, `src/notify.js`, `src/ops-push.js` | Push-уведомления, уведомления пользователям, фоновые push владельцу. |
| `src/cli.js` | Команды сервера: `gen-keys`, `migrate`, `owner-init`, `recovery-start`, `recovery-complete`. |
| `test/*.test.js` | Автотесты (приёмка, вход, 2FA, чаты, звонки, записи, маркетплейс, push и др.). |

## Как добавить защищённый эндпоинт панели

```js
app.post('/something', {
  preHandler: app.panel({ owner: true, stepup: true, noCooldown: true }), // кто, повторная проверка, запрет в период охлаждения
  schema: { body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string' } } } },
}, async (req) => {
  const reason = validateReason(req.body.reason);
  return tx(db, async (q) => {            // изменение и запись в журнал — в одной транзакции
    /* ... UPDATE ... */
    await audit(q, { req, action: 'thing.change', targetType: 'thing', targetId: id, before, after, reason });
  });
});
```

Правила:
1. Каждый маршрут панели начинается с `app.panel(...)`. Права проверяются на сервере, скрытой кнопки недостаточно.
2. Опции `app.panel`: `owner` (только владелец), `perm` (право админа), `stepup` (свежая проверка ключом), `noCooldown` (запрет после смены ключей).
3. Любое изменение пишется в журнал через `audit` в той же транзакции. Отказы в доступе пишутся автоматически.
4. Все SQL-запросы только параметризованные (`$1, $2`). Входные данные описываются JSON-схемой в `schema`.
5. Клинические данные (переписка, медфайлы) в панель не подключаются: маршруты `/api/panel/chats|messages|files|medical/*` всегда отвечают 403.
6. Новые возможности тарифов добавляются строкой в `features` через миграцию, затем настраиваются в панели («Подписки»).

## Что дальше нужно доделать

- Подключить SMS-провайдера (сейчас тестовый код через `HK_TEST_SMS_CODE`; основной вход — логин и пароль).
- Хранение клинической переписки и медфайлов с отдельными ключами, недоступными панели.
- Исполнение удаления данных по закону (см. [docs/DELETION.md](docs/DELETION.md)).
- Выгрузка журнала на внешнее хранилище; автоочистка неиспользованных вложений HealKap.

Подробнее: [SECURITY](docs/SECURITY.md), [права и тарифы](docs/PERMISSIONS_AND_PLANS.md), [восстановление доступа](docs/RECOVERY.md).
