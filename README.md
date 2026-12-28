# HealKap

Медицинская соцсеть: приложение (PWA) для пациентов, врачей и медцентров, публичные страницы врачей и медцентров, backend, панель суперадмина и панель админов.

Полный контекст для продолжения разработки: [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md).

| Часть | Где в репозитории | Технологии |
|---|---|---|
| Приложение | корень: `index.html`, `*.js`, `*.css`, `assets/`, `src/` | чистый JS и CSS, без сборщика (кроме `build.py` для CSS) |
| Публичные страницы `/ник` | `web/p/` | чистый JS, стили берёт у приложения |
| Панель суперадмина `/garant/` и админов `/master/` | `admin/` | чистый JS, вход только по passkey |
| Кабинет медцентра `/clinic/` | `clinic/` | чистый JS; план: [docs/CLINIC_PLAN.md](docs/CLINIC_PLAN.md) |
| Он же программой для компьютера | `desktop/` | Electron; см. [desktop/README.md](desktop/README.md) |
| Приложение пациента для Android | `android/` | Trusted Web Activity, не выпускается; см. [android/README.md](android/README.md) |
| Backend `/api` | `server/` | Node.js 22, Fastify, PostgreSQL |
| Установка и перенос | `install.sh`, `scripts/`, `server/deploy/` | bash |

## Развернуть на любом сервере

Нужен чистый Ubuntu/Debian с доступом root и домен, который уже указывает на сервер (для HTTPS и passkey).

```bash
git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
```

```bash
HK_DOMAIN=ваш-домен HK_EMAIL=ваша@почта bash install.sh
```

```bash
healkap-ctl owner-init "Имя владельца"
```

Последняя команда выдаёт ссылку: откройте её на iPhone и добавьте основной и резервный ключ. Подробности: [docs/DEPLOY.md](docs/DEPLOY.md).

## Обновить

```bash
cd /opt/healkap && git pull && bash install.sh
```

Затем полностью закрыть и открыть приложение и панель.

## Документация для разработчиков

- [docs/DEV_HANDBOOK.md](docs/DEV_HANDBOOK.md): полная инструкция для разработчиков по коду и переносу (начинать с неё).
- [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md): устройство кода, как что менять.
- [docs/DEPLOY.md](docs/DEPLOY.md): установка, обновление, перенос, резервные копии.
- [docs/BUTTONS.md](docs/BUTTONS.md): дизайн HealKap Glass (цвета, кнопки, фон, правила интерфейса).
- [server/README.md](server/README.md): карта backend и правила защищённых маршрутов.
- [server/docs/SECURITY.md](server/docs/SECURITY.md), [RECOVERY.md](server/docs/RECOVERY.md), [PERMISSIONS_AND_PLANS.md](server/docs/PERMISSIONS_AND_PLANS.md), [PANEL_SECTIONS.md](server/docs/PANEL_SECTIONS.md).

## Секреты

В репозитории нет паролей и ключей. Настройки, пароли БД и ключи шифрования создаются на сервере в `/etc/healkap/` (шаблон: `server/.env.example`). Приватный ключ шифрования хранится только у владельца и никому не передаётся.
