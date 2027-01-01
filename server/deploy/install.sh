#!/usr/bin/env bash
# Установка и обновление backend + панели HealKap на Ubuntu/Debian. Запускать от root.
#   bash server/deploy/install.sh            # первая установка (идемпотентно, можно запускать повторно)
# Все настройки — переменные окружения (значения по умолчанию в скобках):
#   HK_DOMAIN (healk.site)  HK_APP_DIR (/opt/healkap)  HK_ENV_DIR (/etc/healkap)  HK_PORT (3100)
#   HK_DB_NAME (healkap)    HK_SWAP_MB (1024)          HK_SKIP_NGINX (0)           HK_SKIP_SWAP (0)
#   HK_SKIP_TURN (0) — не ставить TURN-сервер для звонков;  HK_TURN_PUBLIC_IP — внешний IP, если не определился сам
# Секреты создаются на сервере и в репозиторий не попадают.
set -euo pipefail
umask 022   # файлы программы и сайта читаются всеми; секреты ниже получают 600 явно (скрипт вызывается и из restore.sh, где umask 077)

HK_DOMAIN="${HK_DOMAIN:-healk.site}"
HK_APP_DIR="${HK_APP_DIR:-/opt/healkap}"
HK_ENV_DIR="${HK_ENV_DIR:-/etc/healkap}"
HK_PORT="${HK_PORT:-3100}"
HK_DB_NAME="${HK_DB_NAME:-healkap}"
HK_SWAP_MB="${HK_SWAP_MB:-1024}"
HK_WEB_ADMIN_DIR="${HK_WEB_ADMIN_DIR:-/var/www/healkap-admin}"
HK_PANEL_PATH="${HK_PANEL_PATH:-garant}"   # адрес панели владельца: https://домен/garant/
HK_ADMIN_PATH="${HK_ADMIN_PATH:-master}"   # адрес панели обычных админов: https://домен/master/
HK_USER=healkap
ENV_FILE="$HK_ENV_DIR/healkap.env"
MIGRATE_ENV="$HK_ENV_DIR/migrate.env"   # пароль владельца базы: только root и шаг миграций, не процесс API
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"   # корень репозитория
[ "$(id -u)" = 0 ] || { echo "Запустите от root: sudo bash $0"; exit 1; }
# Managed DB is opt-in and requires restored owner-controlled configuration.
HK_DB_MODE="${HK_DB_MODE:-local}"
if [ -f "$ENV_FILE" ] && grep -qx 'HK_DB_MODE=external' "$ENV_FILE"; then HK_DB_MODE=external; fi
if [ "$HK_DB_MODE" = external ]; then
  for F in "$ENV_FILE" "$MIGRATE_ENV"; do
    [ -f "$F" ] && [ ! -L "$F" ] && [ "$(stat -c '%u:%a' "$F")" = 0:600 ] || { echo "External DB requires restored root-only configuration"; exit 1; }
  done
  grep -qx 'HK_DB_MODE=external' "$ENV_FILE" || { echo "External DB mode must be persisted"; exit 1; }
  for K in HK_HMAC_KEY HK_ENC_PUBLIC_KEY HK_FILE_KEY; do grep -q "^${K}=." "$ENV_FILE" || { echo "Encryption configuration missing"; exit 1; }; done
  HK_DB_AFTER=network-online.target
elif [ "$HK_DB_MODE" = local ]; then HK_DB_AFTER=postgresql.service
else echo "Invalid HK_DB_MODE"; exit 1
fi
export DEBIAN_FRONTEND=noninteractive
log() { echo -e "\n==> $*"; }

log "1/8 Пакеты"
apt-get update -y
if [ "$HK_DB_MODE" = external ]; then PG_PACKAGE=postgresql-client; else PG_PACKAGE=postgresql; fi
apt-get install -y nginx "$PG_PACKAGE" curl ca-certificates rsync openssl fail2ban
# fail2ban: адрес, который несколько раз ошибся с паролем SSH, блокируется (боты перебирают пароли root круглосуточно,
# а при массовом переборе sshd начинает сбрасывать и обычные подключения). Вход по паролю скрипт не отключает.
systemctl enable --now fail2ban >/dev/null 2>&1 || true
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; }
if ! node_ok; then apt-get install -y nodejs npm || true; fi
if ! node_ok; then curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs; fi
node_ok || { echo "Нужен Node.js 22+"; exit 1; }

log "2/8 Swap (на машине 1,9 ГБ без swap)"
if [ "${HK_SKIP_SWAP:-0}" != 1 ] && [ "$(swapon --show --noheadings | wc -l)" = 0 ]; then
  fallocate -l "${HK_SWAP_MB}M" /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-healkap.conf && sysctl -q -p /etc/sysctl.d/99-healkap.conf || true
fi

log "3/8 Пользователь и код"
id "$HK_USER" >/dev/null 2>&1 || useradd --system --home "$HK_APP_DIR" --shell /usr/sbin/nologin "$HK_USER"
if [ "$SRC_DIR" != "$HK_APP_DIR" ]; then mkdir -p "$HK_APP_DIR"; rsync -a --delete --exclude node_modules --exclude .git "$SRC_DIR/" "$HK_APP_DIR/"; fi
( cd "$HK_APP_DIR/server" && npm ci --omit=dev --no-audit --no-fund )
chown -R root:root "$HK_APP_DIR/server"; chmod -R go-w,a+rX "$HK_APP_DIR/server"
chmod a+rX "$HK_APP_DIR/admin" "$HK_APP_DIR/admin/i18n-panel.js"   # словарь панели читает сервер: push на языке панели

log "4/8 Секреты и настройки ($ENV_FILE)"
mkdir -p "$HK_ENV_DIR"; chmod 750 "$HK_ENV_DIR"
if [ ! -f "$ENV_FILE" ]; then
  KEYS="$(cd "$HK_APP_DIR/server" && node src/cli.js gen-keys)"
  pub="$(echo "$KEYS" | sed -n 's/^HK_ENC_PUBLIC_KEY=//p')"
  priv="$(echo "$KEYS" | sed -n 's/^HK_ENC_PRIVATE_KEY=//p')"
  hmac="$(echo "$KEYS" | sed -n 's/^HK_HMAC_KEY=//p')"
  OWNER_PW="$(openssl rand -hex 24)"; APP_PW="$(openssl rand -hex 24)"
  umask 077
  cat > "$ENV_FILE" <<ENVEOF
HK_DOMAIN=$HK_DOMAIN
HK_PORT=$HK_PORT
HK_HOST=127.0.0.1
HK_DATABASE_URL=postgres://healkap_app:$APP_PW@127.0.0.1:5432/$HK_DB_NAME
HK_APP_DB_ROLE=healkap_app
HK_ENC_PUBLIC_KEY=$pub
HK_HMAC_KEY=$hmac
HK_RECOVERY_DELAY_HOURS=24
HK_COOLDOWN_HOURS=24
ENVEOF
  echo "HK_MIGRATE_DATABASE_URL=postgres://healkap_owner:$OWNER_PW@127.0.0.1:5432/$HK_DB_NAME" > "$MIGRATE_ENV"
  # Приватный ключ шифрования серверу не нужен для работы. Хранится отдельно от основного файла настроек.
  echo "$priv" > "$HK_ENV_DIR/enc-private.key"
  umask 022
  echo "ВАЖНО: скопируйте $HK_ENV_DIR/enc-private.key в надёжное место (менеджер паролей) и удалите с сервера. Без него зашифрованные данные не прочитать."
fi
chmod 600 "$ENV_FILE"
# Прежние установки держали пароль владельца базы в общем файле: переносим его в отдельный файл только для root.
if grep -q '^HK_MIGRATE_DATABASE_URL=' "$ENV_FILE"; then
  ( umask 077; grep '^HK_MIGRATE_DATABASE_URL=' "$ENV_FILE" > "$MIGRATE_ENV" ); sed -i '/^HK_MIGRATE_DATABASE_URL=/d' "$ENV_FILE"
fi
chown root:root "$MIGRATE_ENV"; chmod 600 "$MIGRATE_ENV"
# Тестовый SMS-код в боевом режиме выключен (вход — по логину и паролю; SMS-провайдер не подключён).
sed -i '/^HK_TEST_SMS_CODE=/d' "$ENV_FILE"
grep -q '^HK_PANEL_PATH=' "$ENV_FILE" || echo "HK_PANEL_PATH=$HK_PANEL_PATH" >> "$ENV_FILE"
grep -q '^HK_ADMIN_PATH=' "$ENV_FILE" || echo "HK_ADMIN_PATH=$HK_ADMIN_PATH" >> "$ENV_FILE"
grep -q '^HK_ENTRY_ENFORCE=' "$ENV_FILE" || echo "HK_ENTRY_ENFORCE=1" >> "$ENV_FILE"   # сервер сверяет адрес входа с ролью
grep -q '^HK_BACKUP_DIR=' "$ENV_FILE" || echo "HK_BACKUP_DIR=/var/backups/healkap" >> "$ENV_FILE"   # ночные копии (healkap-backup.timer)
# Ключ шифрования файлов на сервере (документы к отзывам). Создаётся один раз и не меняется: без него эти файлы не открыть.
# Хранится только здесь и в зашифрованных резервных копиях (вместе с healkap.env).
grep -q '^HK_FILE_KEY=' "$ENV_FILE" || echo "HK_FILE_KEY=$(openssl rand -base64 32)" >> "$ENV_FILE"
# Ключи push-уведомлений создаются один раз: если их сменить, устройствам придётся заново включать уведомления.
grep -q '^HK_VAPID_PRIVATE_KEY=' "$ENV_FILE" || (cd "$HK_APP_DIR/server" && node src/cli.js gen-vapid) >> "$ENV_FILE"
set -a; . "$ENV_FILE"; . "$MIGRATE_ENV"; set +a
# Адреса панелей берутся из $ENV_FILE (HK_PANEL_PATH, HK_ADMIN_PATH). Репозиторий публичный: держите на сервере свои, неочевидные.
for P in "$HK_PANEL_PATH" "$HK_ADMIN_PATH"; do
  [[ "$P" =~ ^[a-z0-9_-]{3,64}$ ]] || { echo "Адрес панели «$P» не подходит: 3–64 символа, латиница a-z, цифры, - и _. Исправьте в $ENV_FILE"; exit 1; }
  case "$P" in api|p|assets|admin|clinic|index.html|sw.js) echo "Адрес панели «$P» занят сайтом. Выберите другой в $ENV_FILE"; exit 1;; esac
done
[ "$HK_PANEL_PATH" != "$HK_ADMIN_PATH" ] || { echo "HK_PANEL_PATH и HK_ADMIN_PATH должны различаться ($ENV_FILE)"; exit 1; }
if [ "$HK_DB_MODE" = external ]; then
  log "5/8 Managed PostgreSQL (no local database changes)"
  ( cd "$HK_APP_DIR/server" && node src/external-db.js check )
else
APP_PW="$(echo "$HK_DATABASE_URL" | sed -E 's#^[^:]+://[^:]+:([^@]+)@.*#\1#')"
OWNER_PW="$(echo "$HK_MIGRATE_DATABASE_URL" | sed -E 's#^[^:]+://[^:]+:([^@]+)@.*#\1#')"

log "5/8 PostgreSQL"
cat > /etc/postgresql-healkap.conf.tmp <<'PGEOF'
shared_buffers = 128MB
max_connections = 30
work_mem = 4MB
PGEOF
PGCONF_DIR="$(ls -d /etc/postgresql/*/main/conf.d 2>/dev/null | tail -1 || true)"
[ -n "$PGCONF_DIR" ] && install -m 644 /etc/postgresql-healkap.conf.tmp "$PGCONF_DIR/healkap.conf"; rm -f /etc/postgresql-healkap.conf.tmp   # 644: иначе PostgreSQL не прочитает настройки и не запустится
systemctl restart postgresql
# После перезапуска база принимает подключения не сразу (на новом сервере — несколько секунд): ждём до 60 с.
for _ in $(seq 1 60); do sudo -u postgres pg_isready -q && break; sleep 1; done
sudo -u postgres pg_isready -q || { echo "PostgreSQL не запустился. Проверьте: pg_lsclusters и journalctl -u postgresql@*-main -n 50"; exit 1; }
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='healkap_owner') THEN CREATE ROLE healkap_owner LOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='healkap_app') THEN CREATE ROLE healkap_app LOGIN; END IF;
END \$\$;
ALTER ROLE healkap_owner PASSWORD '$OWNER_PW';
ALTER ROLE healkap_app PASSWORD '$APP_PW';
SQL
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$HK_DB_NAME'" | grep -q 1 || sudo -u postgres createdb -O healkap_owner "$HK_DB_NAME"
sudo -u postgres psql -d "$HK_DB_NAME" -v ON_ERROR_STOP=1 -c "REVOKE ALL ON DATABASE $HK_DB_NAME FROM PUBLIC; GRANT CONNECT ON DATABASE $HK_DB_NAME TO healkap_app, healkap_owner; ALTER SCHEMA public OWNER TO healkap_owner;"
fi
# Миграции запускает только root (healkap-migrate); процесс API пароля владельца базы не видит.
cat > /usr/local/sbin/healkap-migrate <<CTL
#!/usr/bin/env bash
set -euo pipefail
set -a; . $ENV_FILE; . $MIGRATE_ENV; set +a
cd $HK_APP_DIR/server && exec $(command -v node) src/cli.js migrate
CTL
chmod 700 /usr/local/sbin/healkap-migrate
/usr/local/sbin/healkap-migrate

log "6/8 Служба"
cat > /etc/systemd/system/healkap-api.service <<UNIT
[Unit]
Description=HealKap API
After=network.target $HK_DB_AFTER
[Service]
User=$HK_USER
WorkingDirectory=$HK_APP_DIR/server
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production NODE_OPTIONS=--max-old-space-size=256
# Перед стартом — миграции от root («+»: без User= и ограничений службы), с отдельным файлом пароля владельца базы.
ExecStartPre=+/usr/local/sbin/healkap-migrate
ExecStart=$(command -v node) src/index.js
Restart=always
RestartSec=3
TimeoutStopSec=20
MemoryMax=400M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
[Install]
WantedBy=multi-user.target
UNIT
# Команды сервера (создание владельца, восстановление доступа) — только root.
cat > /usr/local/bin/healkap-ctl <<CTL
#!/usr/bin/env bash
set -a; . $ENV_FILE; . $MIGRATE_ENV; set +a
cd $HK_APP_DIR/server && exec node src/cli.js "\$@"
CTL
chmod 750 /usr/local/bin/healkap-ctl
# Консоль сервера в панели владельца: отдельная служба от root, включена постоянно и запускается вместе с сервером.
# Открыть её может только владелец: служба сама проверяет подпись его ключа (passkey) по списку, который меняет только root.
# Каждое открытие пишется в журнал. Новый ключ владельца разрешается командой healkap-console trust.
# Аварийно выключить: healkap-console off (останется выключенной и после обновлений), включить: healkap-console on.
cat > /etc/systemd/system/healkap-console.service <<UNIT
[Unit]
Description=HealKap server console (owner panel)
After=network.target
[Service]
ExecStart=$(command -v python3) $HK_APP_DIR/server/deploy/console.py
Environment=HK_CONSOLE_NODE=$(command -v node) HK_CONSOLE_KEYS=$HK_ENV_DIR/console-keys.json HK_CONSOLE_ALLOW_USER=$HK_USER HK_CONSOLE_CWD=$HK_APP_DIR HK_CONSOLE_SOCKET=/run/healkap-console/console.sock
RuntimeDirectory=healkap-console
RuntimeDirectoryMode=0750
Restart=on-failure
[Install]
WantedBy=multi-user.target
UNIT
# Первый запуск этой версии: действующие ключи владельца записываются в список службы. Дальше список сам не пополняется.
( cd "$HK_APP_DIR/server" && HK_CONSOLE_KEYS="$HK_ENV_DIR/console-keys.json" node src/cli.js console-keys init ) \
  || echo "ВНИМАНИЕ: список ключей консоли не записан, консоль в панели не откроется. Повторите: healkap-console trust"
rm -f "$HK_ENV_DIR/console-totp"   # код из аутентификатора больше не нужен
systemctl daemon-reload
if [ -f "$HK_ENV_DIR/console-off" ]; then systemctl disable --now healkap-console >/dev/null 2>&1 || true
# Из терминала (Termius) служба перезапускается, чтобы заработал новый код. Из самой консоли панели (HK_IN_CONSOLE) — нет:
# перезапуск оборвал бы этот же install.sh. Если код службы новее запущенной, отдельная служба дождётся конца установки
# и перезапустит консоль сама: со старой службой новая панель консоль не откроет.
elif [ -n "${HK_IN_CONSOLE:-}" ]; then
  systemctl enable --now healkap-console >/dev/null 2>&1 || true
  if [ "$HK_APP_DIR/server/deploy/console.py" -nt /run/healkap-console/console.sock ]; then
    if systemd-run --unit=healkap-console-restart --collect --quiet /bin/bash -c "while kill -0 ${HK_INSTALL_PID:-$$} 2>/dev/null; do sleep 2; done; sleep 10; systemctl restart healkap-console"; then
      echo "Консоль обновлена: через 10 секунд после конца установки это окно закроется. Откройте консоль заново."
    else echo "ВАЖНО: после установки выполните healkap-console restart, иначе консоль в панели не откроется."; fi
  fi
else systemctl enable healkap-console >/dev/null 2>&1; systemctl restart healkap-console || true; fi
cat > /usr/local/bin/healkap-console <<CTL
#!/usr/bin/env bash
# Консоль сервера в панели владельца (кнопка в шапке панели). Обычно включена всегда.
case "\${1:-status}" in
  on) rm -f $HK_ENV_DIR/console-off; systemctl enable --now healkap-console >/dev/null && echo "Консоль включена." ;;
  off) touch $HK_ENV_DIR/console-off; systemctl disable --now healkap-console >/dev/null 2>&1; echo "Консоль выключена, открытые сеансы закрыты. Включить: healkap-console on" ;;
  restart) systemctl restart healkap-console && echo "Консоль перезапущена, открытые сеансы закрыты." ;;
  status) systemctl is-active --quiet healkap-console && echo "Консоль включена." || echo "Консоль выключена. Включить: healkap-console on" ;;
  trust) HK_CONSOLE_KEYS=$HK_ENV_DIR/console-keys.json exec /usr/local/bin/healkap-ctl console-keys trust ;;   # разрешить консоль новым ключам владельца
  keys) HK_CONSOLE_KEYS=$HK_ENV_DIR/console-keys.json exec /usr/local/bin/healkap-ctl console-keys list ;;
  *) echo "healkap-console on | off | restart | status | keys | trust"; exit 1 ;;
esac
CTL
chmod 750 /usr/local/bin/healkap-console
# Резервные копии: каждую ночь база + настройки в $HK_BACKUP_DIR, хранятся последние 14. Мониторинг панели проверяет их свежесть.
mkdir -p "$HK_BACKUP_DIR"; chown root:"$HK_USER" "$HK_BACKUP_DIR"; chmod 750 "$HK_BACKUP_DIR"
cat > /etc/systemd/system/healkap-backup.service <<UNIT
[Unit]
Description=HealKap backup (database + settings)
After=$HK_DB_AFTER
[Service]
Type=oneshot
EnvironmentFile=$ENV_FILE
ExecStart=/bin/bash $HK_APP_DIR/scripts/backup.sh
UNIT
cat > /etc/systemd/system/healkap-backup.timer <<UNIT
[Unit]
Description=HealKap nightly backup
[Timer]
OnCalendar=*-*-* 03:30
RandomizedDelaySec=20m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
cat > /usr/local/bin/healkap-backup <<CTL
#!/usr/bin/env bash
# Сделать резервную копию сейчас (то же, что ночная копия).
systemctl start healkap-backup.service && ls -lt $HK_BACKUP_DIR | head -n 4
CTL
chmod 750 /usr/local/bin/healkap-backup
# S3 для резервных копий: настройка, проверка, список, скачивание. Ключи — только в /etc/healkap/s3.env (600, root).
cat > /usr/local/bin/healkap-s3 <<'CTL'
#!/usr/bin/env bash
# healkap-s3 setup | check | list | get [имя-копии] | off
set -euo pipefail
F=/etc/healkap/s3.env
JS=__APP__/server/src/s3.js
run() { [ -f "$F" ] || { echo "S3 не настроен. Запустите: healkap-s3 setup"; exit 1; }; ( set -a; . "$F"; set +a; exec node "$JS" "$@" ); }
case "${1:-}" in
  setup)
    echo "Данные из Timeweb Cloud: S3-хранилище → ваше хранилище → «Ключи доступа» (или «Подключение»)."
    read -r -p "Имя хранилища (bucket): " B
    read -r -p "Access key: " A
    read -r -s -p "Secret key (при вводе не показывается): " S; echo
    read -r -p "Адрес S3 [https://s3.twcstorage.ru]: " E; E="${E:-https://s3.twcstorage.ru}"
    read -r -p "Регион [ru-1]: " R; R="${R:-ru-1}"
    for v in "$B" "$A" "$S" "$E" "$R"; do [[ "$v" =~ ^[A-Za-z0-9._:/+=-]+$ ]] || { echo "Недопустимые символы во введённых данных, ничего не сохранено"; exit 1; }; done
    ( umask 077; printf 'HK_S3_ENDPOINT=%s\nHK_S3_REGION=%s\nHK_S3_BUCKET=%s\nHK_S3_ACCESS_KEY=%s\nHK_S3_SECRET_KEY=%s\nHK_S3_PREFIX=backups/\nHK_S3_KEEP=30\n' "$E" "$R" "$B" "$A" "$S" > "$F.new" )
    if ( set -a; . "$F.new"; set +a; node "$JS" check ); then
      mv "$F.new" "$F"; chmod 600 "$F"
      echo "Сохранено. Отправляю первую копию…"; healkap-backup >/dev/null || true
      run list
    else rm -f "$F.new"; echo "Ничего не сохранено: проверьте данные и повторите healkap-s3 setup"; exit 1; fi ;;
  check|list) run "$1" ;;
  list-json) [ -f "$F" ] || { echo '{"enabled":false}'; exit 0; }; run list --json ;;   # для панели
  get) run get "${2:-}" ${3:+"$3"} ;;
  off) rm -f "$F" "${HK_BACKUP_DIR:-/var/backups/healkap}/s3-status.json"; echo "Отправка копий в S3 выключена. Копии в самом хранилище остались." ;;
  *) echo "healkap-s3 setup — подключить хранилище;  check — проверить;  list — копии в S3;  get [имя] — скачать (без имени — свежую) в /root;  off — выключить" ;;
esac
CTL
sed -i "s#__APP__#$HK_APP_DIR#" /usr/local/bin/healkap-s3
chmod 750 /usr/local/bin/healkap-s3
[ -f "$HK_ENV_DIR/s3.env" ] && chown root:root "$HK_ENV_DIR/s3.env" && chmod 600 "$HK_ENV_DIR/s3.env"
# Старые копии лежали на диске открытыми (с паролями из настроек): шифруем их тем же публичным ключом.
for f in "$HK_BACKUP_DIR"/healkap-backup-*.tar.gz; do
  [ -f "$f" ] || continue
  node "$HK_APP_DIR/server/src/filecrypt.js" encrypt "$f" "$f.enc.part" && mv "$f.enc.part" "$f.enc" && touch -r "$f" "$f.enc" && shred -u "$f" \
    || { rm -f "$f.enc.part"; echo "Не удалось зашифровать $f"; }
done
# Внешний мониторинг («пульс»): раз в 5 минут проверяем API на этой машине и, если он жив, отмечаемся
# во внешнем сервисе (healthchecks.io, Uptime Kuma, Better Stack и т. п.). Сервер упал, завис или пропала сеть —
# отметки прекращаются, и сервис присылает письмо/уведомление. Адрес задайте в $ENV_FILE: HK_HEARTBEAT_URL=https://…
cat > /etc/systemd/system/healkap-heartbeat.service <<UNIT
[Unit]
Description=HealKap heartbeat to external uptime monitor
[Service]
Type=oneshot
EnvironmentFile=$ENV_FILE
ExecStart=/bin/bash -c '[ -n "\$\${HK_HEARTBEAT_URL:-}" ] || exit 0; curl -fsS -m 10 http://127.0.0.1:$HK_PORT/api/health >/dev/null && curl -fsS -m 10 --retry 2 "\$\$HK_HEARTBEAT_URL" >/dev/null'
UNIT
cat > /etc/systemd/system/healkap-heartbeat.timer <<UNIT
[Unit]
Description=HealKap heartbeat every 5 minutes
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload && systemctl enable healkap-api && systemctl restart healkap-api
systemctl enable --now healkap-backup.timer
systemctl enable --now healkap-heartbeat.timer

log "7/8 Панель и nginx"
rm -rf "$HK_WEB_ADMIN_DIR/admin"   # прежний адрес /admin/ больше не отдаётся
# Копии панели под прежними адресами (после смены HK_PANEL_PATH / HK_ADMIN_PATH) убираем.
[ -n "$HK_WEB_ADMIN_DIR" ] && for D in "$HK_WEB_ADMIN_DIR"/*/; do
  N="$(basename "$D")"
  [ -f "$D/panel.js" ] && [ "$N" != "$HK_PANEL_PATH" ] && [ "$N" != "$HK_ADMIN_PATH" ] && rm -rf "$D"
done
for P in "$HK_PANEL_PATH" "$HK_ADMIN_PATH"; do
  mkdir -p "$HK_WEB_ADMIN_DIR/$P"
  rsync -a --delete --exclude=/assets/owner "$HK_APP_DIR/admin/" "$HK_WEB_ADMIN_DIR/$P/"
  # Панель владельца на экране «Домой»: свой значок (щит, те же имена файлов) и имя Super Admin вместо Admin.
  if [ "$P" = "$HK_PANEL_PATH" ]; then
    cp "$HK_APP_DIR"/admin/assets/owner/*.png "$HK_WEB_ADMIN_DIR/$P/assets/"
    sed -i -e 's#"Admin"#"Super Admin"#g' -e 's#<title>Admin<#<title>Super Admin<#' "$HK_WEB_ADMIN_DIR/$P/index.html" "$HK_WEB_ADMIN_DIR/$P"/*.webmanifest
  fi
  sed -i "s#\"/admin/\"#\"/$P/\"#g" "$HK_WEB_ADMIN_DIR/$P"/*.webmanifest
done
# Публичные страницы врачей и медцентров (/p/<ник>): своя оболочка + стили и картинки приложения пациента
mkdir -p "$HK_WEB_ADMIN_DIR/p/app"
cp "$HK_APP_DIR/web/p/index.html" "$HK_WEB_ADMIN_DIR/p/index.html"
cp "$HK_APP_DIR/web/p/p.js" "$HK_APP_DIR/web/p/p.css" "$HK_WEB_ADMIN_DIR/p/app/"
cp "$HK_APP_DIR"/style.css "$HK_APP_DIR"/liquid.css "$HK_APP_DIR"/figma.css "$HK_APP_DIR"/responsive.css "$HK_APP_DIR"/blur.js "$HK_APP_DIR"/maint.js "$HK_WEB_ADMIN_DIR/p/app/"
rsync -a --delete "$HK_APP_DIR/assets/" "$HK_WEB_ADMIN_DIR/p/app/assets/"
# Кабинет медцентра /clinic/. Общие e2ee.js и значки он берёт из корня сайта.
mkdir -p "$HK_WEB_ADMIN_DIR/clinic"
rsync -a --delete "$HK_APP_DIR/clinic/" "$HK_WEB_ADMIN_DIR/clinic/"
chmod -R a+rX "$HK_WEB_ADMIN_DIR"   # nginx читает файлы панелей и публичных страниц
# Блок nginx для одной панели: статика + свой префикс API. X-HK-Entry ставит только nginx (клиентский заголовок затирается).
panel_block() {
cat <<BLK
location = /$1 { return 301 /$1/; }
location ^~ /$1/api/panel/console/ {
  rewrite ^/$1/api/(.*)\$ /api/\$1 break;
  proxy_pass http://127.0.0.1:$HK_PORT;
  proxy_set_header X-HK-Entry "$2";
  proxy_set_header Host \$host;
  proxy_set_header X-Real-IP \$remote_addr;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
  proxy_buffering off;
  proxy_read_timeout 1h;
  client_max_body_size 1m;
  add_header Cache-Control "no-store" always;
}
# «Заметки» владельца: файлы до 500 МБ идут в службу потоком, без промежуточной копии на диске nginx.
# Без «/» на конце: иначе nginx на запрос списка (/notes) сам отвечает 301 на /notes/, а такого адреса в API нет.
location ^~ /$1/api/panel/notes {
  rewrite ^/$1/api/(.*)\$ /api/\$1 break;
  proxy_pass http://127.0.0.1:$HK_PORT;
  proxy_set_header X-HK-Entry "$2";
  proxy_set_header Host \$host;
  proxy_set_header X-Real-IP \$remote_addr;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
  client_max_body_size 510m;
  proxy_request_buffering off;
  proxy_buffering off;
  proxy_read_timeout 1h;
  proxy_send_timeout 1h;
  add_header Cache-Control "no-store" always;
}
location ^~ /$1/api/ {
  rewrite ^/$1/api/(.*)\$ /api/\$1 break;
  proxy_pass http://127.0.0.1:$HK_PORT;
  proxy_set_header X-HK-Entry "$2";
  proxy_set_header Host \$host;
  proxy_set_header X-Real-IP \$remote_addr;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
  client_max_body_size 30m;
  proxy_read_timeout 30s;
  add_header Cache-Control "no-store" always;
}
location ^~ /$1/ {
  root $HK_WEB_ADMIN_DIR;
  index index.html;
  add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
BLK
}
if [ "${HK_SKIP_NGINX:-0}" != 1 ]; then
  mkdir -p /etc/nginx/snippets
  [ -f /etc/nginx/snippets/healkap-hsts.conf ] || echo 'add_header Strict-Transport-Security "max-age=31536000" always;' > /etc/nginx/snippets/healkap-hsts.conf
  cat > /etc/nginx/snippets/healkap-api.conf <<NGX
# Подключается внутри server { } сайта: /api — backend, /$HK_PANEL_PATH — панель.
location ~ ^/api/public/background/ {
  proxy_pass http://127.0.0.1:$HK_PORT;
  proxy_set_header X-HK-Entry "none";   # затираем заголовок клиента: подставить вход панели нельзя
  proxy_set_header Host \$host;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
}
location /api/ {
  proxy_pass http://127.0.0.1:$HK_PORT;
  proxy_set_header X-HK-Entry "none";   # обычный /api не принадлежит ни одной панели
  proxy_set_header Host \$host;
  proxy_set_header X-Real-IP \$remote_addr;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
  client_max_body_size 30m;
  proxy_read_timeout 30s;
  add_header Cache-Control "no-store" always;
}
$(panel_block "$HK_PANEL_PATH" owner)
$(panel_block "$HK_ADMIN_PATH" admin)
# Кабинет медцентра: статика и запросы сотрудников; вход по общему логину идёт через обычный /api/. Файлы .mjs в mime.types nginx есть не везде, поэтому тип задан здесь.
location = /clinic { return 301 /clinic/; }
# Сотрудники медцентра: cookie их сеанса привязана к этому адресу и с сеансом приложения не смешивается.
location ^~ /clinic/api/ {
  proxy_pass http://127.0.0.1:$HK_PORT;
  proxy_set_header X-HK-Entry "none";
  proxy_set_header Host \$host;
  proxy_set_header X-Real-IP \$remote_addr;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
  client_max_body_size 30m;
  proxy_read_timeout 30s;
  add_header Cache-Control "no-store" always;
}
location ^~ /clinic/ {
  root $HK_WEB_ADMIN_DIR;
  index index.html;
  types { text/html html; text/css css; text/javascript mjs js; application/manifest+json webmanifest; }
  add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
# Манифест приложения (имя и значок на экране «Домой») каждый раз сверяется с сервером: с недельным кэшем iPhone предлагал старый значок.
location ~ ^/assets/[a-z]+\.webmanifest\$ {
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
# Значки, которые iPhone и браузеры ищут в корне сайта сами. Без этих правил приходила страница приложения вместо картинки.
location ~ ^/apple-touch-icon(-[0-9]+x[0-9]+)?(-precomposed)?\.png\$ {
  try_files /assets/icons/heart-180.png =404;
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
location = /favicon.ico {
  try_files /assets/icons/heart.ico =404;
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
# Сервер не ответил — та же оболочка страницы, только без превью ссылки.
location @hk_pshell {
  root $HK_WEB_ADMIN_DIR;
  try_files /p/index.html =404;
  add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
# Публичная страница врача или медцентра: /ник (и прежний /p/ник) — одна оболочка; сервер вписывает в неё превью ссылки
# (фото, имя, специальность), данные профиля страница берёт из /api/public/profile/<ник>.
location ^~ /p/app/ {
  root $HK_WEB_ADMIN_DIR;
  include snippets/healkap-hsts.conf;
  add_header X-Content-Type-Options nosniff always;
  add_header Cache-Control "no-cache" always;
}
location ~ ^/p/(?<hknick>[A-Za-z0-9_.]+)/?\$ {
  proxy_pass http://127.0.0.1:$HK_PORT/api/public/page/\$hknick;
  proxy_set_header X-HK-Entry "none";
  proxy_set_header Host \$host;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
  proxy_hide_header Cache-Control;
  error_page 502 503 504 = @hk_pshell;
  add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
# Вход для пациентов и врачей: /me и /dr отдают приложение. Со слешем в конце сломались бы относительные адреса файлов.
location ~* ^/(me|dr)/\$ { return 301 /\$1; }
# healk.site/ник: страница профиля. Служебные адреса (и адреса панелей из настроек) и имена файлов сюда не попадают.
# Панели объявлены через ^~, поэтому их адреса выигрывают у этого правила, даже если похожи на ник.
location ~ "^/(?!(?:api|$HK_PANEL_PATH|$HK_ADMIN_PATH|admin|clinic|assets|p|index|sw|app)(?:/|\$))(?![A-Za-z0-9_.]*\.(?:js|css|html?|json|png|jpe?g|gif|webp|svg|ico|txt|xml|map|webmanifest|woff2?)/?\$)(?<hknick>[A-Za-z0-9][A-Za-z0-9_.]{2,29})/?\$" {
  proxy_pass http://127.0.0.1:$HK_PORT/api/public/page/\$hknick;
  proxy_set_header X-HK-Entry "none";
  proxy_set_header Host \$host;
  proxy_set_header X-Forwarded-For \$remote_addr;
  proxy_set_header X-Forwarded-Proto \$scheme;
  proxy_hide_header Cache-Control;
  error_page 502 503 504 = @hk_pshell;
  add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
  include snippets/healkap-hsts.conf;
  add_header Cache-Control "no-cache" always;
}
NGX
  SITE=/etc/nginx/sites-available/healkap
  if [ -f "$SITE" ]; then
    grep -q 'snippets/healkap-api.conf' "$SITE" || sed -i '/^\s*server_name /a\  include snippets/healkap-api.conf;' "$SITE"
  else
    echo "Не найден $SITE: сначала выполните корневой install.sh (он ставит сайт), либо добавьте 'include snippets/healkap-api.conf;' в server { } вручную."
  fi
  nginx -t && systemctl reload nginx
fi

log "TURN-сервер для звонков (coturn)"
bash "$HK_APP_DIR/server/deploy/turn.sh" || echo "TURN не настроился (звонки в одной сети работают и без него). Повторить: bash $HK_APP_DIR/server/deploy/turn.sh"

log "8/8 Проверка"
sleep 2
curl -fsS "http://127.0.0.1:$HK_PORT/api/health" || { echo "API не отвечает. Смотрите: journalctl -u healkap-api -n 50"; exit 1; }
ls "$HK_BACKUP_DIR"/healkap-backup-*.tar.gz.enc >/dev/null 2>&1 || { echo "Первая резервная копия…"; systemctl start healkap-backup.service || echo "Копия не создалась: journalctl -u healkap-backup -n 30"; }
echo
cat <<DONE

Готово. Дальше:
  1) Создайте владельца:      healkap-ctl owner-init "Имя"
     Откройте выданную ссылку на iPhone и добавьте ОСНОВНОЙ и РЕЗЕРВНЫЙ ключ.
     Затем разрешите этим ключам консоль сервера: healkap-console trust
  2) Сохраните 10 кодов восстановления (показываются один раз).
  3) Перенос на другой сервер: см. server/docs/DEPLOY_AND_MIGRATION.md
  4) Вход по SMS выключен (тестовый код убран). Для SMS-входа подключите SMS-провайдера.
  5) Консоль сервера в панели (кнопка в шапке) открывается после подтверждения ключом. Аварийно выключить: healkap-console off
  6) Резервные копии шифруются ключом владельца (enc-private.key) и по умолчанию лежат только на этом сервере.
     Копия вне сервера: healkap-s3 setup (S3-хранилище, например Timeweb Cloud S3)
     или HK_BACKUP_REMOTE=user@host:/путь/ в $ENV_FILE (см. scripts/backup.sh).
     Проверить, что копия восстанавливается: bash scripts/verify-backup.sh копия.tar.gz.enc enc-private.key
  7) Внешний мониторинг: заведите проверку в healthchecks.io (или аналоге) и укажите её адрес в $ENV_FILE:
     HK_HEARTBEAT_URL=https://hc-ping.com/…   (пульс раз в 5 минут; пропал — придёт уведомление)
     HK_BACKUP_PING_URL=https://hc-ping.com/… (отметка после каждой удачной копии)
  8) Звонки через TURN: откройте в файрволе провайдера 3478 UDP/TCP, 5349 TCP, 49160-49959 UDP.
DONE
