#!/usr/bin/env bash
# Откат базы к резервной копии — кнопка «Откатить» в «Мониторинге» панели владельца.
# Запускает служба консоли через systemd-run (отдельно от себя и от API, чтобы перезапуски их не оборвали):
#   bash scripts/rollback.sh <копия.tar.gz.enc> <файл-приватного-ключа> <файл-статуса>
# Порядок: расшифровать копию (ключ сразу стирается) → копия текущего состояния (чтобы откат можно было отменить)
# → восстановить базу во временную → остановить API → поменять базы местами → запустить API (он применит миграции).
# Прежняя база остаётся как healkap_before_rollback до следующего отката. Настройки сервера (/etc/healkap) не меняются.
set -euo pipefail
ARCH="${1:?копия}"; KEY="${2:?ключ}"; ST="${3:?файл статуса}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Имя базы — из адреса подключения службы API (/etc/healkap/healkap.env), иначе healkap.
if [ -z "${HK_DB_NAME:-}" ] && [ -f /etc/healkap/healkap.env ]; then
  HK_DB_NAME="$(sed -n 's#^HK_DATABASE_URL=.*/\([A-Za-z0-9_]*\)$#\1#p' /etc/healkap/healkap.env | head -n 1)"
fi
DB="${HK_DB_NAME:-healkap}"; NEW="${DB}_rollback"; OLD="${DB}_before_rollback"
ID="$(date -u +%Y%m%d%H%M%S)"; NAME="$(basename "$ARCH")"
umask 077
T="$(mktemp -d)"
wipe_key() { [ -f "$KEY" ] && { shred -u "$KEY" 2>/dev/null || rm -f "$KEY"; }; return 0; }
trap 'wipe_key; rm -rf "$T"' EXIT
status() {   # {"id","state":"running|ok|failed","step","name","error","at"} — читает служба API (группа папки копий)
  printf '{"id":"%s","state":"%s","step":"%s","name":"%s","error":"%s","at":"%s"}\n' "$ID" "$1" "${2:-}" "$NAME" "${3:-}" "$(date -u +%FT%TZ)" > "$ST.part"
  chgrp "$(stat -c %G "$(dirname "$ST")")" "$ST.part" 2>/dev/null || true; chmod 640 "$ST.part"; mv "$ST.part" "$ST"
}
API_STOPPED=0
fail() { status failed "$STEP" "$1"; [ "$API_STOPPED" = 1 ] && systemctl start healkap-api || true; exit 1; }
psql_() { sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA "$@"; }

STEP=decrypt; status running $STEP
node "$SRC/server/src/filecrypt.js" decrypt "$ARCH" "$T/b.tar.gz" "$KEY" >/dev/null 2>&1 || fail bad_key
wipe_key
tar -C "$T" -xzf "$T/b.tar.gz" db.dump 2>/dev/null || fail bad_archive

STEP=safety; status running $STEP
systemctl start healkap-backup.service || fail safety_backup_failed

STEP=restore; status running $STEP
sudo -u postgres dropdb --if-exists "$NEW"
sudo -u postgres createdb -O healkap_owner "$NEW"
# Дамп читает root и передаёт через stdin: временная папка закрыта (700).
if ! sudo -u postgres pg_restore -d "$NEW" --no-owner --role=healkap_owner < "$T/db.dump" >"$T/restore.log" 2>&1; then
  sudo -u postgres dropdb --if-exists "$NEW"; fail restore_failed
fi
psql_ -d "$NEW" -c "REVOKE ALL ON DATABASE $NEW FROM PUBLIC; GRANT CONNECT ON DATABASE $NEW TO healkap_app, healkap_owner; ALTER SCHEMA public OWNER TO healkap_owner;"

STEP=swap; status running $STEP
systemctl stop healkap-api; API_STOPPED=1
psql_ -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$DB','$NEW') AND pid <> pg_backend_pid();" >/dev/null
sudo -u postgres dropdb --if-exists "$OLD"
psql_ -c "ALTER DATABASE \"$DB\" RENAME TO \"$OLD\";" || fail swap_failed
if ! psql_ -c "ALTER DATABASE \"$NEW\" RENAME TO \"$DB\";"; then
  psql_ -c "ALTER DATABASE \"$OLD\" RENAME TO \"$DB\";" || true; fail swap_failed
fi

STEP=start; status running $STEP
if ! systemctl start healkap-api; then
  # Не запустилась на старой базе — возвращаем прежнюю.
  systemctl stop healkap-api || true
  psql_ -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$DB','$OLD') AND pid <> pg_backend_pid();" >/dev/null
  psql_ -c "ALTER DATABASE \"$DB\" RENAME TO \"$NEW\";" && psql_ -c "ALTER DATABASE \"$OLD\" RENAME TO \"$DB\";"
  fail start_failed
fi
API_STOPPED=0
status ok done
echo "Откат выполнен: $NAME. Прежняя база сохранена как $OLD."
