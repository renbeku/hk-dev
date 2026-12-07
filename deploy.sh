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
  location = /sw.js { add_header Cache-Control "no-cache"; }
  location = /index.html { add_header Cache-Control "no-cache"; }
  location /assets/ { expires 7d; add_header Cache-Control "public"; }
  gzip on;
  gzip_types text/css application/javascript application/manifest+json image/svg+xml;
}
CONF
rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/healkap /etc/nginx/sites-enabled/healkap
nginx -t && systemctl enable nginx && systemctl reload nginx
if [ "$DOMAIN" != "_" ]; then
  apt-get install -y certbot python3-certbot-nginx
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m admin@"$DOMAIN" --redirect || echo "HTTPS не настроился: проверьте, что домен указывает на этот сервер"
fi
# автообновление: раз в минуту забираем изменения из GitHub и обновляем сайт
cat > /usr/local/bin/healkap-update <<'UPD'
#!/usr/bin/env bash
cd /opt/healkap || exit 0
git fetch -q origin && git reset -q --hard origin/master
rsync -a --delete index.html *.css *.js assets /var/www/healkap/ 2>/dev/null || cp -r index.html *.css *.js assets /var/www/healkap/
UPD
chmod +x /usr/local/bin/healkap-update
apt-get install -y rsync cron
echo "* * * * * root /usr/local/bin/healkap-update >/dev/null 2>&1" > /etc/cron.d/healkap
systemctl enable --now cron
echo "Готово. Откройте http://${DOMAIN/_/$(curl -s ifconfig.me)}"
