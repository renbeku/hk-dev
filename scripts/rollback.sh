#!/usr/bin/env bash
# Откат базы к резервной копии — кнопка «Откатить» в «Мониторинге» панели владельца.
# Запускает служба консоли через systemd-run (отдельно от себя и от API, чтобы перезапуски их не оборвали):
#   bash scripts/rollback.sh <копия.tar.gz.enc> <файл-приватного-ключа> <файл-статуса>
# Порядок: расшифровать копию (ключ сразу стирается) → копия текущего состояния (чтобы откат можно было отменить)
# → восстановить базу во временную → остановить API → поменять базы местами → запустить API (он применит миграции) и дождаться его ответа.
# Не ответил или что-то сорвалось: прежняя база возвращается, итог «failed» записывается при любом выходе.
# Прежняя база остаётся как healkap_before_rollback до следующего отката. Настройки сервера (/etc/healkap) не меняются.
set -euo pipefail
ARCH="${1:?копия}"; KEY="${2:?ключ}"; ST="${3:?файл статуса}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Имя базы — из адреса подключения службы API (/etc/healkap/healkap.env), иначе healkap.
if [ -z "${HK_DB_NAME:-}" ] && [ -f /etc/healkap/healkap.env ]; then
  HK_DB_NAME="$(sed -n 's#^HK_DATABASE_URL=.*/\([A-Za-z0-9_]*\)$#\1#p' /etc/healkap/healkap.env | head -n 1)"
fi
PORT="${HK_PORT:-$(sed -n 's/^HK_PORT=\([0-9]*\).*/\1/p' /etc/healkap/healkap.env 2>/dev/null | head -n 1)}"; PORT="${PORT:-3100}"
DB="${HK_DB_NAME:-healkap}"; NEW="${DB}_rollback"; OLD="${DB}_before_rollback"
ID="$(date -u +%Y%m%d%H%M%S)"; NAME="$(basename "$ARCH")"
umask 077
T="$(mktemp -d)"
wipe_key() { [ -f "$KEY" ] && { shred -u "$KEY" 2>/dev/null || rm -f "$KEY"; }; return 0; }
status() {   # {"id","state":"running|ok|failed","step","name","error","at"} — читает служба API (группа папки копий)
  printf '{"id":"%s","state":"%s","step":"%s","name":"%s","error":"%s","at":"%s"}\n' "$ID" "$1" "${2:-}" "$NAME" "${3:-}" "$(date -u +%FT%TZ)" > "$ST.part"
  chgrp "$(stat -c %G "$(dirname "$ST")")" "$ST.part" 2>/dev/null || true; chmod 640 "$ST.part"; mv "$ST.part" "$ST"
}
API_STOPPED=0; SWAP=0; DONE=0; STEP=decrypt   # SWAP: базы начали менять местами, прежняя либо на месте, либо называется OLD; DONE: итог записан
fail() { ERR="$1"; exit 1; }
psql_() { sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA "$@"; }
drop_links() { psql_ -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$DB','$NEW','$OLD') AND pid <> pg_backend_pid();" >/dev/null; }
rename_db() { psql_ -c "ALTER DATABASE \"$1\" RENAME TO \"$2\";"; }
has_db() { [ "$(psql_ -c "SELECT 1 FROM pg_database WHERE datname = '$1';")" = 1 ]; }
# API отвечает: база на месте и миграции прошли. Ждём не дольше HK_ROLLBACK_WAIT секунд.
healthy() {
  local till=$((SECONDS + ${HK_ROLLBACK_WAIT:-90}))
  while :; do
    curl -fsS -m 5 "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"ok":true' && return 0
    [ "$SECONDS" -lt "$till" ] || return 1
    sleep "${HK_ROLLBACK_PAUSE:-2}"
  done
}
# Любой выход, в том числе по set -e и по сигналу: вернуть прежнюю базу, если её успели сменить, запустить API и записать итог.
finish() {
  local code=$? err="${ERR:-}"
  trap - EXIT; trap '' HUP INT TERM; set +e
  wipe_key; rm -rf "$T"
  [ "$DONE" = 1 ] && exit "$code"
  if [ -z "$err" ]; then case "$STEP" in decrypt) err=bad_archive;; safety) err=safety_backup_failed;; restore) err=restore_failed;; swap) err=swap_failed;; *) err=start_failed;; esac; fi
  if [ "$SWAP" = 1 ] && has_db "$OLD"; then
    systemctl stop healkap-api; drop_links
    if has_db "$DB"; then rename_db "$DB" "$NEW"; fi
    rename_db "$OLD" "$DB" || err=return_failed
  fi
  if [ "$API_STOPPED" = 1 ]; then systemctl start healkap-api && healthy || err=return_failed; fi
  status failed "$STEP" "$err"
  exit 1
}
trap finish EXIT
if [ "${HK_DB_MODE:-}" = external ] || grep -qx 'HK_DB_MODE=external' /etc/healkap/healkap.env 2>/dev/null; then fail external_db_rollback_requires_verified_procedure; fi
trap 'exit 1' HUP INT TERM

status running $STEP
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
API_STOPPED=1; systemctl stop healkap-api
drop_links
sudo -u postgres dropdb --if-exists "$OLD"
SWAP=1
rename_db "$DB" "$OLD"
rename_db "$NEW" "$DB"

STEP=start; status running $STEP
# «Запущена» для systemd ещё не значит «работает»: успех только после ответа API.
systemctl start healkap-api || fail start_failed
healthy || fail start_failed
status ok done; DONE=1
echo "Откат выполнен: $NAME. Прежняя база сохранена как $OLD."
