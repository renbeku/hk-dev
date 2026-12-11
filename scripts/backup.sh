#!/usr/bin/env bash
# Резервная копия HealKap: база + настройки. Запускать от root. Результат: /root/healkap-backup-ДАТА.tar.gz (права 600).
# Приватный ключ шифрования в копию НЕ входит и должен храниться отдельно у владельца.
set -euo pipefail
OUT="${1:-/root/healkap-backup-$(date +%F-%H%M).tar.gz}"
DB="${HK_DB_NAME:-healkap}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
sudo -u postgres pg_dump -Fc "$DB" > "$T/db.dump"
cp /etc/healkap/healkap.env "$T/healkap.env"
umask 077
tar -C "$T" -czf "$OUT" db.dump healkap.env
echo "Готово: $OUT. Скопируйте файл с сервера в надёжное место."
