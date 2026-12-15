#!/usr/bin/env bash
# Резервная копия HealKap: база + настройки. Запускать от root.
#   bash scripts/backup.sh                 # в HK_BACKUP_DIR (если задана), иначе /root/healkap-backup-ДАТА.tar.gz
#   bash scripts/backup.sh /путь/файл.tar.gz
# Автоматически: служба healkap-backup.timer (ставит install.sh) каждую ночь кладёт копию в /var/backups/healkap
# и хранит последние HK_BACKUP_KEEP копий (по умолчанию 14). Права на файл — 600 (только root).
# Приватный ключ шифрования в копию НЕ входит и должен храниться отдельно у владельца.
set -euo pipefail
DIR="${HK_BACKUP_DIR:-}"
STAMP="$(date +%F-%H%M%S)"
OUT="${1:-${DIR:+$DIR/healkap-backup-$STAMP.tar.gz}}"
OUT="${OUT:-/root/healkap-backup-$STAMP.tar.gz}"
DB="${HK_DB_NAME:-healkap}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
umask 077
sudo -u postgres pg_dump -Fc "$DB" > "$T/db.dump"
cp /etc/healkap/healkap.env "$T/healkap.env"
tar -C "$T" -czf "$OUT.part" db.dump healkap.env
mv "$OUT.part" "$OUT"   # в папке появляется только готовый файл
# Ротация: только при записи в папку копий по умолчанию
if [ -z "${1:-}" ] && [ -n "$DIR" ]; then
  KEEP="${HK_BACKUP_KEEP:-14}"
  ls -1t "$DIR"/healkap-backup-*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f --
fi
echo "Готово: $OUT ($(du -h "$OUT" | cut -f1)). Храните копию и вне сервера: скачать можно в панели (Консоль → Файлы)."
