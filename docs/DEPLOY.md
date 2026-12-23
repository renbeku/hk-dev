# Установка, обновление и перенос

## Что делает `install.sh`
Один скрипт на чистом сервере, повторный запуск безопасен:
1. Ставит nginx, PostgreSQL, Node.js 22, certbot.
2. Копирует приложение в `/var/www/healkap`, панель в `/var/www/healkap-admin/garant` и `/master`, публичные страницы в `/p`.
3. Создаёт роли и базу, применяет миграции, создаёт секреты в `/etc/healkap/healkap.env`.
4. Запускает службу `healkap-api` (порт 3100) и подключает `/api`, `/garant/`, `/master/`, `/ник` в nginx.
5. Получает сертификат HTTPS (нужен для passkey).
6. Ставит coturn (звонки), службу консоли сервера (включена, открывается ключом; аварийно `healkap-console off`) и таймер ночных резервных копий.

Переменные окружения: `HK_DOMAIN` (домен), `HK_EMAIL` (почта для сертификата), `HK_SKIP_HTTPS=1`, а также `HK_PORT`, `HK_DB_NAME`, `HK_APP_DIR`, `HK_ENV_DIR`, `HK_WEB_DIR`, `HK_SWAP_MB`. Все настройки платформы: `server/.env.example`.

## Установка одной командой
Подставьте токен GitHub (доступ на чтение к репозиторию), домен, почту и имя владельца. Домен уже должен указывать на IP сервера.
```bash
apt-get update && apt-get install -y git && git clone https://ВАШ_ТОКЕН@github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap && git remote set-url origin https://github.com/renbeku/hk-dev.git && HK_DOMAIN=ваш-домен HK_EMAIL=ваша@почта bash install.sh && healkap-ctl owner-init "Ваше имя"
```
После неё вручную: открыть выданную ссылку на iPhone (основной и резервный ключ), записать 10 кодов восстановления, сохранить `/etc/healkap/enc-private.key` в менеджер паролей и удалить файл с сервера.

## Первая установка по шагам
```bash
git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
```
```bash
HK_DOMAIN=ваш-домен HK_EMAIL=ваша@почта bash install.sh
```
```bash
healkap-ctl owner-init "Имя владельца"
```
Дальше: ссылка из последней команды, основной и резервный ключ, 10 кодов восстановления (показываются один раз).

## Перед боевым запуском
- Проверить, что в `/etc/healkap/healkap.env` нет `HK_TEST_SMS_CODE` (`install.sh` удаляет его сам). SMS в HealKap не используется.
- Скопировать `/etc/healkap/enc-private.key` в менеджер паролей и удалить с сервера.

## Обновление
```bash
cd /opt/healkap && git pull && bash install.sh
```
Миграции базы применяются сами. После обновления полностью закройте и заново откройте приложение и панель (кэш сервис-воркера).

## Резервная копия
```bash
bash /opt/healkap/scripts/backup.sh
```
Архив `healkap-backup-ДАТА.tar.gz.enc` содержит базу и настройки и зашифрован ключом владельца (права 600). Проверить, что копия восстанавливается: `bash scripts/verify-backup.sh архив enc-private.key`. Копия вне сервера: `HK_BACKUP_REMOTE` (см. начало `scripts/backup.sh`). Он ложится в `HK_BACKUP_DIR` (`/var/backups/healkap`, хранится 14 последних), а без неё — в `/root`. Ночью копия делается сама (`healkap-backup.timer`, ~03:30). Скопируйте архив с сервера (можно скачать в панели, «Мониторинг»). Приватный ключ шифрования в копию не входит.

Копия вне сервера в S3: `healkap-s3 setup` (подробно в `server/docs/DEPLOY_AND_MIGRATION.md`). Восстановление на новом сервере прямо из S3: настроить `healkap-s3 setup`, затем `healkap-s3 get` и `scripts/restore.sh` со скачанным файлом.

## Перенос на другой сервер
1. На старом сервере выполните `backup.sh` и скачайте архив.
2. На новом: `git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap`.
3. Положите архив на новый сервер и выполните:
```bash
HK_DOMAIN=тот-же-домен bash scripts/restore.sh /root/healkap-backup-ДАТА.tar.gz.enc /root/enc-private.key
shred -u /root/enc-private.key   # ключ на сервере не оставляем
```
4. Направьте DNS домена на новый сервер, затем включите HTTPS: `bash install.sh`.
5. Домен менять нельзя: passkey привязаны к нему (`HK_RP_ID`). При смене домена все ключи станут недействительными и потребуется восстановление доступа.
6. Приватный ключ шифрования переносите отдельно и безопасно.

## Где что лежит
| Что | Где |
|---|---|
| Код | `/opt/healkap` |
| Настройки и секреты | `/etc/healkap/healkap.env` |
| Приложение | `/var/www/healkap` |
| Панель и публичные страницы | `/var/www/healkap-admin` |
| База | PostgreSQL, `healkap` |
| Служба | `systemctl status healkap-api`, логи `journalctl -u healkap-api -n 50` |
