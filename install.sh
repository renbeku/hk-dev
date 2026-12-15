#!/usr/bin/env bash
# Полная установка HealKap на ЧИСТЫЙ сервер Ubuntu/Debian одним скриптом: сайт пациента + backend + панель суперадмина + HTTPS.
# Запускать от root из папки репозитория:
#   git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
#   HK_DOMAIN=example.com HK_EMAIL=you@example.com bash install.sh
# Повторный запуск безопасен: им же обновляют платформу (git pull && bash install.sh).
# Настройки (переменные окружения): HK_DOMAIN (healk.site), HK_EMAIL (admin@домен, для сертификата), HK_SKIP_HTTPS=1 (без сертификата),
#   HK_SKIP_TURN=1 (без TURN-сервера для звонков), остальные — см. server/deploy/install.sh. Секреты создаются на сервере и в репозиторий не попадают.
set -euo pipefail
HK_DOMAIN="${HK_DOMAIN:-healk.site}"
HK_EMAIL="${HK_EMAIL:-admin@$HK_DOMAIN}"
HK_WEB_DIR="${HK_WEB_DIR:-/var/www/healkap}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "Запустите от root: sudo bash $0"; exit 1; }
export DEBIAN_FRONTEND=noninteractive HK_DOMAIN

echo "==> Сайт пациента (статические файлы) в $HK_WEB_DIR"
apt-get update -y && apt-get install -y nginx rsync certbot python3-certbot-nginx
mkdir -p "$HK_WEB_DIR"
rsync -a --delete "$SRC/index.html" "$SRC"/*.css "$SRC"/*.js "$SRC/assets" "$HK_WEB_DIR/"

SITE=/etc/nginx/sites-available/healkap
if [ ! -f "$SITE" ]; then
cat > "$SITE" <<CONF
server {
  listen 80 default_server;
  server_name $HK_DOMAIN;
  root $HK_WEB_DIR;
  index index.html;
  location / { try_files \$uri \$uri/ /index.html; }
  location = /sw.js { add_header Cache-Control "no-cache"; }
  location = /index.html { add_header Cache-Control "no-cache"; }
  location /assets/ { expires 7d; add_header Cache-Control "public"; }
  gzip on;
  gzip_types text/css application/javascript application/manifest+json image/svg+xml;
}
CONF
rm -f /etc/nginx/sites-enabled/default
ln -sf "$SITE" /etc/nginx/sites-enabled/healkap
fi
nginx -t && systemctl enable nginx && systemctl reload nginx

echo "==> Backend, база, панель"
bash "$SRC/server/deploy/install.sh"

if [ "${HK_SKIP_HTTPS:-0}" != 1 ] && [ "$HK_DOMAIN" != "_" ]; then
  echo "==> HTTPS (нужен для passkey): домен должен уже указывать на этот сервер"
  certbot --nginx -d "$HK_DOMAIN" --non-interactive --agree-tos -m "$HK_EMAIL" --redirect || echo "HTTPS не настроился. Проверьте DNS и повторите: bash install.sh"
fi
# Сертификат появился — TURN-сервер включает шифрованный вход (порт 5349). Без сертификата работает на 3478.
[ "${HK_SKIP_TURN:-0}" = 1 ] || bash "$SRC/server/deploy/turn.sh" >/dev/null 2>&1 || true
echo -e "\nГотово: https://$HK_DOMAIN (сайт), https://$HK_DOMAIN/${HK_PANEL_PATH:-garant}/ (панель). Дальше: healkap-ctl owner-init \"Имя\""
