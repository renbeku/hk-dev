> Актуальная инструкция: [docs/DEPLOY.md](../../docs/DEPLOY.md) и корневой `install.sh`. Этот файл оставлен как справка по серверной части.

# Установка, обновление и перенос на другой сервер

## Установка
На чистом Ubuntu/Debian (после `deploy.sh`, который ставит сайт и HTTPS):

```bash
cd /opt/healkap && git pull
sudo HK_DOMAIN=healk.site bash server/deploy/install.sh
sudo healkap-ctl owner-init "Имя"       # ссылка настройки владельца
```

Скрипт идемпотентный: ставит пакеты, создаёт swap, роли и базу PostgreSQL, секреты, systemd-службу `healkap-api`, `healkap-ctl`, копирует панель в `/var/www/healkap-admin/garant` и подключает `/api` и `/admin` в nginx. Настройки скрипта: переменные `HK_*` в начале `install.sh`.

## Что где лежит
| Что | Где |
|---|---|
| Код | `/opt/healkap` (из GitHub) |
| Настройки и секреты | `/etc/healkap/healkap.env` (600) |
| Приватный ключ шифрования | `/etc/healkap/enc-private.key`: скопируйте в надёжное место и удалите с сервера |
| База | PostgreSQL, база `healkap` |
| Панель | `/var/www/healkap-admin/garant` |

## Обновление
```bash
cd /opt/healkap && git pull && sudo bash server/deploy/install.sh
```
Миграции применяются автоматически. Новую версию панели копирует тот же скрипт.

## Перенос на новый сервер
1. На старом: `sudo -u postgres pg_dump -Fc healkap > healkap.dump`, скопируйте `/etc/healkap/healkap.env`.
2. На новом: поставьте сайт (`deploy.sh`), положите `healkap.env` в `/etc/healkap/` (права 600), затем `install.sh` (он оставит ваш env и создаст роли с теми же паролями).
3. Восстановите данные: `sudo -u postgres pg_restore --no-owner -d healkap --clean --if-exists healkap.dump`, затем `sudo bash server/deploy/install.sh` ещё раз (выдаст права ролям).
4. Направьте DNS на новый сервер. Домен для passkey (`HK_RP_ID`, сейчас `healk.site`) менять нельзя: при другом домене все ключи перестанут работать, и потребуется восстановление доступа.
5. Приватный ключ шифрования переносится отдельно и безопасно.

## Копии базы
Рекомендуется ежедневный `pg_dump` на внешнее хранилище, включая таблицу `audit_log`. Ключ `HK_HMAC_KEY` и пара шифрования нужны для чтения старых данных.

## Все настройки
См. `server/.env.example`. Ничего не зашито в код: база, секреты, домен, сроки и лимиты задаются переменными окружения.
