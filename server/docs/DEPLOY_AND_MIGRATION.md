> Актуальная инструкция: [docs/DEPLOY.md](../../docs/DEPLOY.md) и корневой `install.sh`. Этот файл оставлен как справка по серверной части.

# Установка, обновление и перенос на другой сервер

## Установка
На чистом Ubuntu/Debian (обычно его вызывает корневой `install.sh`, который ставит сайт и HTTPS):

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
2. На новом: положите `healkap.env` в `/etc/healkap/` (права 600), затем корневой `install.sh` (он поставит сайт, оставит ваш env и создаст роли с теми же паролями).
3. Восстановите данные: `sudo -u postgres pg_restore --no-owner -d healkap --clean --if-exists healkap.dump`, затем `sudo bash server/deploy/install.sh` ещё раз (выдаст права ролям).
4. Направьте DNS на новый сервер. Домен для passkey (`HK_RP_ID`, сейчас `healk.site`) менять нельзя: при другом домене все ключи перестанут работать, и потребуется восстановление доступа.
5. Приватный ключ шифрования переносится отдельно и безопасно.

## Копии базы
Рекомендуется ежедневный `pg_dump` на внешнее хранилище, включая таблицу `audit_log`. Ключ `HK_HMAC_KEY` и пара шифрования нужны для чтения старых данных.

## Все настройки
См. `server/.env.example`. Ничего не зашито в код: база, секреты, домен, сроки и лимиты задаются переменными окружения.

## Резервные копии

`install.sh` ставит службу `healkap-backup.timer`: каждую ночь около 03:30 база и файл настроек упаковываются
в `/var/backups/healkap/healkap-backup-ДАТА.tar.gz.enc` (зашифровано ключом владельца, права 600), хранятся последние 14 копий
(`HK_BACKUP_KEEP` в окружении службы). При первой установке сразу делается одна копия. Мониторинг панели
следит за свежестью (папка — `HK_BACKUP_DIR`, предупреждает, если копии старше 36 часов).

- Сделать копию вручную: `healkap-backup` или кнопка «Сделать копию сейчас» в «Мониторинге» (нужна включённая консоль: `healkap-console on`).
- Скачать копию: кнопка «Скачать» в «Мониторинге» (подтверждение ключом) или «Консоль → Файлы → /var/backups/healkap».
  Храните хотя бы одну свежую копию вне сервера.
- Копия вне сервера: `HK_BACKUP_REMOTE=user@host:/путь/` в `/etc/healkap/healkap.env` (SSH-ключ `HK_BACKUP_SSH_KEY`, по умолчанию `/root/.ssh/healkap_backup`).
- Копия в S3 (Timeweb Cloud S3 и любое S3-совместимое хранилище): `healkap-s3 setup` спросит имя хранилища и ключи, проверит запись и сохранит их в `/etc/healkap/s3.env` (600, только root). Каждая копия уходит в `backups/`, в хранилище остаются последние 30 (`HK_S3_KEEP`). Список: `healkap-s3 list`, скачать свежую в `/root`: `healkap-s3 get`, выключить: `healkap-s3 off`. Итог отправки виден в «Мониторинге» панели.
- Проверить копию: `bash scripts/verify-backup.sh копия.tar.gz.enc enc-private.key` (расшифровка, состав, оглавление дампа; сервер не меняется).
- Восстановление: `scripts/restore.sh копия.tar.gz.enc enc-private.key`.
- Приватный ключ шифрования (`enc-private.key`) в копию не входит и хранится отдельно: без него копию не открыть.
- Внешний мониторинг: `HK_HEARTBEAT_URL` (пульс раз в 5 минут, таймер `healkap-heartbeat.timer`) и `HK_BACKUP_PING_URL` (после каждой копии).
