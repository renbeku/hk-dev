#!/usr/bin/env bash
# TURN-сервер (coturn) для звонков в приложении. Нужен, когда телефоны не могут соединиться напрямую:
# мобильный интернет, разные сети, строгий Wi-Fi. Тогда голос и видео идут через этот сервер (зашифрованными, он их не видит).
# Вызывается из install.sh; повторный запуск безопасен. Пропустить: HK_SKIP_TURN=1.
# Логины и пароли постоянными не бывают: API выдаёт каждому временные (на 6 часов) по общему секрету HK_TURN_SECRET.
# Порты (откройте их и в файрволе облачного провайдера, если он есть):
#   3478 UDP и TCP — TURN;  5349 TCP — TURN через TLS (когда есть сертификат);  49160–49959 UDP — каналы звонков.
set -euo pipefail
[ "${HK_SKIP_TURN:-0}" = 1 ] && { echo "TURN пропущен (HK_SKIP_TURN=1)"; exit 0; }
[ "$(id -u)" = 0 ] || { echo "Запустите от root"; exit 1; }
HK_ENV_DIR="${HK_ENV_DIR:-/etc/healkap}"
ENV_FILE="$HK_ENV_DIR/healkap.env"
[ -f "$ENV_FILE" ] || { echo "Нет $ENV_FILE: сначала выполните install.sh"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

# Секрет, общий для API и coturn. Создаётся один раз.
grep -q '^HK_TURN_SECRET=' "$ENV_FILE" || echo "HK_TURN_SECRET=$(openssl rand -hex 32)" >> "$ENV_FILE"
set -a; . "$ENV_FILE"; set +a
REALM="${HK_TURN_HOST:-$HK_DOMAIN}"
MIN_PORT="${HK_TURN_MIN_PORT:-49160}"; MAX_PORT="${HK_TURN_MAX_PORT:-49959}"

command -v turnserver >/dev/null || { apt-get update -y; apt-get install -y coturn; }
id turnserver >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin turnserver

# Внешний адрес: в облаке у машины часто внутренний IP, а снаружи — другой. coturn должен сообщать внешний.
IPV4='^([0-9]{1,3}\.){3}[0-9]{1,3}$'
PUB="${HK_TURN_PUBLIC_IP:-}"
if [ -n "$PUB" ] && ! [[ "$PUB" =~ $IPV4 ]]; then echo "HK_TURN_PUBLIC_IP=$PUB — не IP-адрес, определяю автоматически."; PUB=""; fi
[ -n "$PUB" ] || PUB="$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || true)"
[[ "$PUB" =~ $IPV4 ]] || PUB=""
PRIV="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)"
[ -n "$PRIV" ] || PRIV="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
EXT=""
if [ -n "$PUB" ] && [ -n "$PRIV" ] && [ "$PUB" != "$PRIV" ]; then EXT="external-ip=$PUB/$PRIV"; elif [ -n "$PUB" ]; then EXT="external-ip=$PUB"; fi

# Сертификат сайта (Let's Encrypt) — для TURN через TLS. Копия, читаемая coturn; обновляется после продления.
LE="/etc/letsencrypt/live/$HK_DOMAIN"; CERTS=/etc/coturn/certs; TLS=0
if [ -f "$LE/fullchain.pem" ] && [ -f "$LE/privkey.pem" ]; then
  mkdir -p "$CERTS"
  install -m 644 -o root -g root "$LE/fullchain.pem" "$CERTS/fullchain.pem"
  install -m 640 -o root -g turnserver "$LE/privkey.pem" "$CERTS/privkey.pem"
  TLS=1
  mkdir -p /etc/letsencrypt/renewal-hooks/deploy
  cat > /etc/letsencrypt/renewal-hooks/deploy/healkap-coturn.sh <<HOOK
#!/usr/bin/env bash
# Сертификат продлён — отдать новую копию TURN-серверу HealKap.
install -m 644 -o root -g root "$LE/fullchain.pem" "$CERTS/fullchain.pem"
install -m 640 -o root -g turnserver "$LE/privkey.pem" "$CERTS/privkey.pem"
systemctl restart coturn || true
HOOK
  chmod 755 /etc/letsencrypt/renewal-hooks/deploy/healkap-coturn.sh
fi

umask 027
cat > /etc/turnserver.conf <<CONF
# Создано install.sh HealKap (server/deploy/turn.sh). Ручные правки перезапишутся при обновлении.
listening-port=3478
$( [ "$TLS" = 1 ] && printf 'tls-listening-port=5349\ncert=%s/fullchain.pem\npkey=%s/privkey.pem\nno-tlsv1\nno-tlsv1_1\n' "$CERTS" "$CERTS" || echo 'no-tls' )
no-dtls
min-port=$MIN_PORT
max-port=$MAX_PORT
$EXT
realm=$REALM
server-name=$REALM
fingerprint
use-auth-secret
static-auth-secret=$HK_TURN_SECRET
# Ограничения: сколько каналов на одного человека и всего.
user-quota=12
total-quota=600
stale-nonce=600
no-cli
no-multicast-peers
# Через сервер нельзя достучаться до внутренних адресов (самой машины и локальных сетей).
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
# Кроме адреса самой машины: так соединяются двое, если оба звонят через этот TURN.
$( [ -n "$PRIV" ] && echo "allowed-peer-ip=$PRIV" )
syslog
simple-log
CONF
umask 022
chown root:turnserver /etc/turnserver.conf; chmod 640 /etc/turnserver.conf
[ -f /etc/default/coturn ] && sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn

# Файрвол на самой машине (если включён ufw).
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
  ufw allow 3478/udp >/dev/null; ufw allow 3478/tcp >/dev/null; ufw allow "$MIN_PORT:$MAX_PORT/udp" >/dev/null
  [ "$TLS" = 1 ] && ufw allow 5349/tcp >/dev/null
fi

systemctl enable coturn >/dev/null 2>&1 || true
systemctl restart coturn

# API узнаёт, есть ли TLS (тогда выдаёт и адрес turns:5349).
OLD_TLS="$(sed -n 's/^HK_TURN_TLS=//p' "$ENV_FILE")"
if [ "$OLD_TLS" != "$TLS" ]; then
  sed -i '/^HK_TURN_TLS=/d' "$ENV_FILE"; echo "HK_TURN_TLS=$TLS" >> "$ENV_FILE"
  systemctl is-enabled --quiet healkap-api 2>/dev/null && systemctl restart healkap-api || true
fi
sleep 1
if systemctl is-active --quiet coturn; then
  echo "TURN работает: $REALM:3478$( [ "$TLS" = 1 ] && echo ' и TLS :5349' )${PUB:+, внешний адрес $PUB}."
  echo "Если у провайдера есть свой файрвол (Security Group и т. п.), откройте: 3478 UDP/TCP, 5349 TCP, $MIN_PORT-$MAX_PORT UDP."
else
  echo "TURN не запустился: journalctl -u coturn -n 30"
fi
