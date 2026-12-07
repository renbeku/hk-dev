#!/usr/bin/env bash
# Установка сайта HealKap на чистый Ubuntu/Debian. Запускать от root.
# Использование: bash deploy.sh [домен]
set -e
DOMAIN="${1:-_}"
REPO="https://github.com/renbeku/healkap-patient.git"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y nginx git
rm -rf /opt/healkap && git clone --depth 1 "$REPO" /opt/healkap
mkdir -p /var/www/healkap
rm -rf /var/www/healkap/*
cd /opt/healkap
cp -r index.html *.css *.js assets /var/www/healkap/
cat > /etc/nginx/sites-available/healkap <<CONF
server {
  listen 80 default_server;
  server_name $DOMAIN;
  root /var/www/healkap;
  index index.html;
  location / { try_files \$uri \$uri/ /index.html; }
  location /assets/ { expires 30d; add_header Cache-Control "public"; }
  gzip on;
  gzip_types text/css application/javascript image/svg+xml;
}
CONF
rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/healkap /etc/nginx/sites-enabled/healkap
nginx -t && systemctl enable nginx && systemctl reload nginx
if [ "$DOMAIN" != "_" ]; then
  apt-get install -y certbot python3-certbot-nginx
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m admin@"$DOMAIN" --redirect || echo "HTTPS не настроился: проверьте, что домен указывает на этот сервер"
fi
echo "Готово. Откройте http://${DOMAIN/_/$(curl -s ifconfig.me)}"
