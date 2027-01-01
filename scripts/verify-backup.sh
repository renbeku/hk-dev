#!/usr/bin/env bash
# Проверка, что резервная копия восстанавливается — без изменений на сервере.
#   bash scripts/verify-backup.sh <копия.tar.gz.enc> <файл-приватного-ключа>
# Расшифровывает во временную папку (тег AES-GCM проверяет, что файл не повреждён и не подменён),
# проверяет состав архива и читает оглавление дампа базы (pg_restore --list). Всё временное удаляется.
# Запускать можно и на своём компьютере: нужны Node 22 и pg_restore (postgresql-client).
set -euo pipefail
ARCH="${1:?Укажите копию}"; KEY="${2:?Укажите файл приватного ключа (enc-private.key)}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
umask 077
case "$ARCH" in
  *.enc) node "$SRC/server/src/filecrypt.js" decrypt "$ARCH" "$T/b.tar.gz" "$KEY"; echo "✓ расшифровано, целостность подтверждена" ;;
  *) cp "$ARCH" "$T/b.tar.gz"; echo "! копия не зашифрована (старый формат)" ;;
esac
tar -C "$T" -xzf "$T/b.tar.gz"
for f in db.dump healkap.env; do [ -s "$T/$f" ] || { echo "✗ в копии нет $f"; exit 1; }; done
echo "✓ состав: $(cd "$T" && ls db.dump healkap.env migrate.env 2>/dev/null | tr '\n' ' ')"
grep -q '^HK_ENC_PUBLIC_KEY=' "$T/healkap.env" && grep -q '^HK_DATABASE_URL=' "$T/healkap.env" || { echo "✗ настройки неполные"; exit 1; }
N="$(pg_restore --list "$T/db.dump" | grep -c ' TABLE DATA ' || true)"
[ "$N" -gt 0 ] || { echo "✗ дамп базы не читается или пуст"; exit 1; }
echo "✓ дамп базы читается: таблиц с данными — $N"
if grep -qx 'HK_DB_MODE=external' "$T/healkap.env"; then
  [ -d "$T/media" ] || { echo "✗ отсутствует manifest внешних объектов"; exit 1; }
  node "$SRC/server/src/external-media-backup.js" verify "$T/media"
  echo "✓ структура архива проверена. Внешняя БД требует проверку восстановления в пустую среду и сверку объектов; local restore.sh не использовать."
else
  echo "✓ структура архива проверена; это не заменяет фактическую репетицию восстановления."
fi
