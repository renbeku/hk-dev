#!/usr/bin/env bash
# Перенос на НОВЫЙ сервер из резервной копии. Порядок:
#   1) git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
#   2) положите на сервер копию и приватный ключ (enc-private.key) и запустите:
#      HK_DOMAIN=тот-же-домен bash scripts/restore.sh /root/healkap-backup-....tar.gz.enc /root/enc-private.key
#   3) удалите ключ с сервера: shred -u /root/enc-private.key
# Старые незашифрованные копии (.tar.gz) восстанавливаются без ключа.
# Домен должен остаться прежним: от него зависят passkey (смена домена делает ключи недействительными).
set -euo pipefail
ARCH="${1:?Укажите путь к архиву резервной копии}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
umask 077
if [ "${HK_DB_MODE:-}" = external ] || grep -qx 'HK_DB_MODE=external' /etc/healkap/healkap.env 2>/dev/null; then echo "Managed DB uses a separate verified empty-database restore procedure"; exit 1; fi
case "$ARCH" in
  *.enc)
    KEY="${2:?Укажите файл приватного ключа: bash scripts/restore.sh копия.tar.gz.enc enc-private.key}"
    # Для расшифровки нужен Node 22 — на новом сервере его ещё нет.
    if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null; then
      curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs
    fi
    node "$SRC/server/src/filecrypt.js" decrypt "$ARCH" "$T/b.tar.gz" "$KEY"
    tar -C "$T" -xzf "$T/b.tar.gz" ;;
  *) tar -C "$T" -xzf "$ARCH" ;;
esac
if grep -qx 'HK_DB_MODE=external' "$T/healkap.env"; then echo "This managed DB backup cannot be restored with the local installer"; exit 1; fi
mkdir -p /etc/healkap && install -m 600 "$T/healkap.env" /etc/healkap/healkap.env
[ -f "$T/migrate.env" ] && install -m 600 "$T/migrate.env" /etc/healkap/migrate.env
[ -f "$T/s3.env" ] && install -m 600 "$T/s3.env" /etc/healkap/s3.env
[ -f "$T/android-release.p12" ] && install -m 600 "$T/android-release.p12" /etc/healkap/android-release.p12
umask 022   # дальше ставятся программа и сайт: их файлы читают nginx, PostgreSQL и служба API
HK_SKIP_HTTPS=1 bash "$SRC/install.sh"
systemctl stop healkap-api
DB="${HK_DB_NAME:-healkap}"
sudo -u postgres dropdb --if-exists "$DB" && sudo -u postgres createdb -O healkap_owner "$DB"
# Дамп читает root и передаёт через stdin: временная папка закрыта (700), пользователь postgres открыть её не может.
sudo -u postgres pg_restore -d "$DB" --no-owner --role=healkap_owner < "$T/db.dump"
HK_SKIP_HTTPS=1 bash "$SRC/install.sh"   # повторно: выдаёт права ролям на восстановленные таблицы и запускает службу
echo "Данные восстановлены. Направьте DNS на этот сервер и включите HTTPS: bash $SRC/install.sh"
