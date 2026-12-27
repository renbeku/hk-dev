#!/usr/bin/env bash
# Резервная копия HealKap: база + настройки. Запускать от root.
#   bash scripts/backup.sh                 # в HK_BACKUP_DIR (если задана), иначе /root/healkap-backup-ДАТА.tar.gz.enc
#   bash scripts/backup.sh /путь/файл.tar.gz.enc
# Автоматически: служба healkap-backup.timer (ставит install.sh) каждую ночь кладёт копию в /var/backups/healkap
# и хранит последние HK_BACKUP_KEEP копий (по умолчанию 14).
#
# Копия ЗАШИФРОВАНА публичным ключом HK_ENC_PUBLIC_KEY: внутри пароли базы и ключи из настроек, поэтому
# открытой копии на диске не бывает. Расшифровать можно только приватным ключом владельца (enc-private.key),
# который на сервере не хранится. Проверка, что копия восстанавливается: bash scripts/verify-backup.sh
#
# Копия в S3 (Timeweb Cloud S3 и другие S3-совместимые): настройка одной командой healkap-s3 setup,
# ключи лежат в /etc/healkap/s3.env (только root). После каждой копии файл уходит в хранилище, там хранятся
# последние HK_S3_KEEP копий (30). Итог отправки виден в «Мониторинге» панели. Скачать копию из S3: healkap-s3 get.
#
# Копия вне сервера по SSH: задайте в /etc/healkap/healkap.env
#   HK_BACKUP_REMOTE=user@backup-host:/путь/      (rsync/scp по SSH)
#   HK_BACKUP_SSH_KEY=/root/.ssh/healkap_backup   (по умолчанию; ключ без пароля, на том сервере — только запись в папку)
# Если отправка не удалась, служба завершится с ошибкой — это видно в мониторинге и в journalctl -u healkap-backup.
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="${HK_BACKUP_DIR:-}"
STAMP="$(date +%F-%H%M%S)"
OUT="${1:-${DIR:+$DIR/healkap-backup-$STAMP.tar.gz.enc}}"
OUT="${OUT:-/root/healkap-backup-$STAMP.tar.gz.enc}"
DB="${HK_DB_NAME:-healkap}"
[ -n "${HK_ENC_PUBLIC_KEY:-}" ] || { echo "Нет HK_ENC_PUBLIC_KEY: без него копию не зашифровать (запуск: set -a; . /etc/healkap/healkap.env; set +a)"; exit 1; }
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
umask 077
sudo -u postgres pg_dump -Fc "$DB" > "$T/db.dump"
cp /etc/healkap/healkap.env "$T/healkap.env"
FILES=(db.dump healkap.env)
[ -f /etc/healkap/migrate.env ] && { cp /etc/healkap/migrate.env "$T/migrate.env"; FILES+=(migrate.env); }
[ -f /etc/healkap/s3.env ] && { cp /etc/healkap/s3.env "$T/s3.env"; FILES+=(s3.env); }   # после переезда копии сами пойдут в то же хранилище
[ -f /etc/healkap/android-release.p12 ] && { cp /etc/healkap/android-release.p12 "$T/android-release.p12"; FILES+=(android-release.p12); }   # без этого ключа приложение для Android не обновить
tar -C "$T" -czf "$T/backup.tar.gz" "${FILES[@]}"
rm -f "$T/db.dump" "$T/healkap.env" "$T/migrate.env" "$T/s3.env" "$T/android-release.p12"
node "$SRC/server/src/filecrypt.js" encrypt "$T/backup.tar.gz" "$OUT.part"
mv "$OUT.part" "$OUT"   # в папке появляется только готовый файл
# Ротация: только при записи в папку копий по умолчанию. Старые незашифрованные копии тоже уходят по очереди.
if [ -z "${1:-}" ] && [ -n "$DIR" ]; then
  KEEP="${HK_BACKUP_KEEP:-14}"
  { ls -1t "$DIR"/healkap-backup-*.tar.gz "$DIR"/healkap-backup-*.tar.gz.enc 2>/dev/null || true; } | tail -n +"$((KEEP + 1))" | xargs -r rm -f --
fi
echo "Готово: $OUT ($(du -h "$OUT" | cut -f1)), зашифровано."
S3_FAIL=0
if [ -f /etc/healkap/s3.env ]; then
  # Итог отправки для «Мониторинга» панели: файл читает служба API (группа папки копий), ключей в нём нет.
  STATUS_DIR="${DIR:-$(dirname "$OUT")}"
  s3_status() { [ -d "$STATUS_DIR" ] || return 0; printf '%s\n' "$1" > "$STATUS_DIR/s3-status.json.part" && chgrp "$(stat -c %G "$STATUS_DIR")" "$STATUS_DIR/s3-status.json.part" && chmod 640 "$STATUS_DIR/s3-status.json.part" && mv "$STATUS_DIR/s3-status.json.part" "$STATUS_DIR/s3-status.json"; }
  # История отправок (последние 30) — для графика блока «S3» в «Мониторинге».
  s3_hist() { [ -d "$STATUS_DIR" ] || return 0; H="$STATUS_DIR/s3-history.jsonl"; { tail -n 29 "$H" 2>/dev/null || true; printf '%s\n' "$1"; } > "$H.part" && chgrp "$(stat -c %G "$STATUS_DIR")" "$H.part" && chmod 640 "$H.part" && mv "$H.part" "$H"; }
  T0=$(date +%s); SIZE=$(stat -c %s "$OUT")
  if MSG="$(set -a; . /etc/healkap/s3.env; set +a; node "$SRC/server/src/s3.js" put "$OUT" 2>&1 && node "$SRC/server/src/s3.js" prune 2>&1)"; then
    echo "$MSG"
    s3_status "{\"ok\":true,\"at\":\"$(date -u +%FT%TZ)\",\"name\":\"$(basename "$OUT")\"}"
    s3_hist "{\"ok\":true,\"at\":\"$(date -u +%FT%TZ)\",\"size\":$SIZE,\"sec\":$(( $(date +%s) - T0 ))}"
  else
    echo "$MSG"; S3_FAIL=1
    ERR="$(echo "$MSG" | tail -n 1 | tr -d '"\\' | cut -c1-200)"
    s3_status "{\"ok\":false,\"at\":\"$(date -u +%FT%TZ)\",\"error\":\"$ERR\"}"
    s3_hist "{\"ok\":false,\"at\":\"$(date -u +%FT%TZ)\",\"size\":$SIZE,\"sec\":$(( $(date +%s) - T0 ))}"
  fi
fi
if [ -n "${HK_BACKUP_REMOTE:-}" ]; then
  KEY="${HK_BACKUP_SSH_KEY:-/root/.ssh/healkap_backup}"
  SSH="ssh -i $KEY -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20"
  if command -v rsync >/dev/null; then rsync -t -e "$SSH" "$OUT" "$HK_BACKUP_REMOTE"
  else scp -i "$KEY" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 "$OUT" "$HK_BACKUP_REMOTE"; fi \
    && echo "Отправлено вне сервера: $HK_BACKUP_REMOTE" \
    || { echo "ОШИБКА: копию не удалось отправить на $HK_BACKUP_REMOTE"; exit 2; }
elif [ ! -f /etc/healkap/s3.env ]; then
  echo "Копия только на этом сервере. Подключите S3 (healkap-s3 setup), скачайте копию в панели или задайте HK_BACKUP_REMOTE (см. начало scripts/backup.sh)."
fi
[ "$S3_FAIL" = 0 ] || { echo "ОШИБКА: копия сделана на сервере, но в S3 не отправилась"; exit 3; }
# Отметка во внешнем мониторинге: копия сделана (и отправлена, если задано). Нет отметки сутки — сервис предупредит.
[ -n "${HK_BACKUP_PING_URL:-}" ] && curl -fsS -m 10 --retry 2 "$HK_BACKUP_PING_URL" >/dev/null || true
