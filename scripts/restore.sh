#!/usr/bin/env bash
# Перенос на НОВЫЙ сервер из резервной копии. Порядок:
#   1) git clone https://github.com/renbeku/HealKap.git /opt/healkap && cd /opt/healkap
#   2) положите копию на сервер и запустите: HK_DOMAIN=тот-же-домен bash scripts/restore.sh /root/healkap-backup-....tar.gz
# Домен должен остаться прежним: от него зависят passkey (смена домена делает ключи недействительными).
set -euo pipefail
ARCH="${1:?Укажите путь к архиву резервной копии}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
tar -C "$T" -xzf "$ARCH"
mkdir -p /etc/healkap && install -m 600 "$T/healkap.env" /etc/healkap/healkap.env
HK_SKIP_HTTPS=1 bash "$SRC/install.sh"
systemctl stop healkap-api
DB="${HK_DB_NAME:-healkap}"
sudo -u postgres dropdb --if-exists "$DB" && sudo -u postgres createdb -O healkap_owner "$DB"
sudo -u postgres pg_restore -d "$DB" --no-owner --role=healkap_owner "$T/db.dump"
HK_SKIP_HTTPS=1 bash "$SRC/install.sh"   # повторно: выдаёт права ролям на восстановленные таблицы и запускает службу
echo "Данные восстановлены. Направьте DNS на этот сервер и включите HTTPS: bash $SRC/install.sh"
