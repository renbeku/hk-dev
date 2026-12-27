#!/usr/bin/env bash
# Полная установка HealKap на ЧИСТЫЙ сервер Ubuntu/Debian одним скриптом: сайт пациента + backend + панель суперадмина + HTTPS.
# Запускать от root из папки репозитория:
#   git clone https://github.com/renbeku/hk-dev.git /opt/healkap && cd /opt/healkap
#   HK_DOMAIN=example.com HK_EMAIL=you@example.com bash install.sh
# Повторный запуск безопасен: им же обновляют платформу (git pull && bash install.sh).
# Настройки (переменные окружения): HK_DOMAIN (healk.site), HK_EMAIL (admin@домен, для сертификата), HK_SKIP_HTTPS=1 (без сертификата),
#   HK_SKIP_TURN=1 (без TURN-сервера для звонков), HK_REDIRECT_DOMAINS ("www.домен" — домены, которые перенаправляются на основной), остальные — см. server/deploy/install.sh. Секреты создаются на сервере и в репозиторий не попадают.
set -euo pipefail
umask 022
HK_DOMAIN="${HK_DOMAIN:-healk.site}"
HK_EMAIL="${HK_EMAIL:-admin@$HK_DOMAIN}"
HK_WEB_DIR="${HK_WEB_DIR:-/var/www/healkap}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "Запустите от root: sudo bash $0"; exit 1; }
export DEBIAN_FRONTEND=noninteractive HK_DOMAIN
export HK_INSTALL_PID=$$   # server/deploy/install.sh ждёт конца всей установки, прежде чем перезапустить службу консоли

echo "==> Сайт пациента (статические файлы) в $HK_WEB_DIR"
apt-get update -y && apt-get install -y nginx rsync certbot python3-certbot-nginx
mkdir -p "$HK_WEB_DIR"
rsync -a --delete "$SRC/index.html" "$SRC"/*.css "$SRC"/*.js "$SRC/assets" "$HK_WEB_DIR/"
chmod -R a+rX "$HK_WEB_DIR"   # nginx читает файлы сайта
bash "$SRC/scripts/android-key.sh" links || echo "Подтверждение для приложения Android не записано: bash $SRC/scripts/android-key.sh links"
# Ссылки для превью (og:url, og:image) в index.html написаны для healk.site — подставляем свой домен.
sed -i "s#https://healk\.site/#https://$HK_DOMAIN/#g" "$HK_WEB_DIR/index.html"

# Заголовки защиты страницы приложения: CSP (скрипты только свои, без встроенных), запрет встраивать приложение
# в чужие сайты (кликджекинг), nosniff. Файл переписывается при каждом запуске — так правки доходят и до старых серверов.
mkdir -p /etc/nginx/snippets
cat > /etc/nginx/snippets/healkap-site-headers.conf <<'CONF'
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" always;
add_header X-Frame-Options DENY always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
include snippets/healkap-hsts.conf;
CONF
# HSTS: браузер, хоть раз открывший сайт по HTTPS, год не пойдёт на него по HTTP (без поддоменов — их может быть
# у владельца домена больше). По HTTP браузеры этот заголовок игнорируют, так что до certbot он ничего не ломает.
echo 'add_header Strict-Transport-Security "max-age=31536000" always;' > /etc/nginx/snippets/healkap-hsts.conf
# Не показывать версию nginx в ответах и на страницах ошибок.
# Если директива уже есть в nginx.conf, меняем её там: вторая такая же рядом — ошибка nginx «directive is duplicate».
if grep -Eqs '^\s*server_tokens\s' /etc/nginx/nginx.conf; then
  sed -Ei 's/^(\s*)server_tokens\s+[^;]*;/\1server_tokens off;/' /etc/nginx/nginx.conf
  rm -f /etc/nginx/conf.d/healkap-security.conf
else
  echo 'server_tokens off;' > /etc/nginx/conf.d/healkap-security.conf
fi

# Тип файла манифеста: в списке nginx его нет, без этой строки он уходит как обычный двоичный файл.
echo 'types { application/manifest+json webmanifest; }' > /etc/nginx/conf.d/healkap-mime.conf

SITE=/etc/nginx/sites-available/healkap
if [ ! -f "$SITE" ]; then
cat > "$SITE" <<CONF
server {
  listen 80 default_server;
  server_name $HK_DOMAIN;
  root $HK_WEB_DIR;
  index index.html;
  location / { try_files \$uri \$uri/ /index.html; }
  location = /sw.js { add_header Cache-Control "no-cache"; include snippets/healkap-hsts.conf; }
  location = /index.html { add_header Cache-Control "no-cache"; include snippets/healkap-site-headers.conf; }
  location /assets/ { expires 7d; add_header Cache-Control "public"; include snippets/healkap-hsts.conf; }
  gzip on;
  gzip_types text/css application/javascript application/manifest+json image/svg+xml;
}
CONF
rm -f /etc/nginx/sites-enabled/default
ln -sf "$SITE" /etc/nginx/sites-enabled/healkap
fi
# Сайт, поставленный раньше: подключаем заголовки к странице приложения (/ и любой адрес приложения отдают index.html).
grep -q 'healkap-site-headers.conf' "$SITE" || sed -i 's#location = /index.html { add_header Cache-Control "no-cache"; }#location = /index.html { add_header Cache-Control "no-cache"; include snippets/healkap-site-headers.conf; }#' "$SITE"
grep -q 'healkap-site-headers.conf' "$SITE" || echo "ВНИМАНИЕ: в $SITE не найден блок location = /index.html — подключите snippets/healkap-site-headers.conf вручную"
# HSTS и для остальных файлов сайта, поставленного раньше (свой add_header в location отменяет общие).
sed -i 's#location = /sw.js { add_header Cache-Control "no-cache"; }#location = /sw.js { add_header Cache-Control "no-cache"; include snippets/healkap-hsts.conf; }#; s#location /assets/ { expires 7d; add_header Cache-Control "public"; }#location /assets/ { expires 7d; add_header Cache-Control "public"; include snippets/healkap-hsts.conf; }#' "$SITE"
nginx -t && systemctl enable nginx && systemctl reload nginx

echo "==> Backend, база, панель"
bash "$SRC/server/deploy/install.sh"

if [ "${HK_SKIP_HTTPS:-0}" != 1 ] && [ "$HK_DOMAIN" != "_" ]; then
  echo "==> HTTPS (нужен для passkey): домен должен уже указывать на этот сервер"
  certbot --nginx -d "$HK_DOMAIN" --non-interactive --agree-tos -m "$HK_EMAIL" --redirect || echo "HTTPS не настроился. Проверьте DNS и повторите: bash install.sh"
fi
# Дополнительные домены (www.домен, другие зоны вроде healk.ru) перенаправляются на основной домен.
# Список: HK_REDIRECT_DOMAINS="www.healk.site healk.ru www.healk.ru"; сохраняется в /etc/healkap/redirect-domains,
# при следующих запусках берётся оттуда. По умолчанию — только www.основного_домена.
REDIR_FILE=/etc/healkap/redirect-domains
if [ -n "${HK_REDIRECT_DOMAINS:-}" ]; then echo "$HK_REDIRECT_DOMAINS" > "$REDIR_FILE"; fi
REDIR="$(cat "$REDIR_FILE" 2>/dev/null || echo "www.$HK_DOMAIN")"
for D in $REDIR; do
  [[ "$D" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] && [ "$D" != "$HK_DOMAIN" ] || { echo "Домен «$D» пропущен: не похож на адрес"; continue; }
  A="/etc/nginx/sites-available/healkap-alias-$D"
  # Файл пишется один раз: certbot дописывает в него HTTPS, перезапись стёрла бы сертификат.
  if [ ! -f "$A" ]; then
    printf 'server {\n  listen 80;\n  server_name %s;\n  location / { return 301 https://%s$request_uri; }\n}\n' "$D" "$HK_DOMAIN" > "$A"
    ln -sf "$A" "/etc/nginx/sites-enabled/healkap-alias-$D"
  fi
done
nginx -t && systemctl reload nginx
if [ "${HK_SKIP_HTTPS:-0}" != 1 ] && [ "$HK_DOMAIN" != "_" ]; then
  for D in $REDIR; do
    [ -f "/etc/nginx/sites-available/healkap-alias-$D" ] || continue
    certbot --nginx -d "$D" --cert-name "$D" --non-interactive --agree-tos -m "$HK_EMAIL" --keep-until-expiring \
      || echo "HTTPS для $D не настроился: проверьте, что его запись A указывает на этот сервер, и повторите bash install.sh"
  done
fi
# Сертификат появился — TURN-сервер включает шифрованный вход (порт 5349). Без сертификата работает на 3478.
[ "${HK_SKIP_TURN:-0}" = 1 ] || bash "$SRC/server/deploy/turn.sh" >/dev/null 2>&1 || true
PANEL="$(sed -n 's/^HK_PANEL_PATH=//p' /etc/healkap/healkap.env 2>/dev/null | head -1)"
echo -e "\nГотово: https://$HK_DOMAIN (сайт), https://$HK_DOMAIN/${PANEL:-garant}/ (панель). Дальше: healkap-ctl owner-init \"Имя\""
