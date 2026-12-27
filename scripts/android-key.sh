#!/usr/bin/env bash
# Ключ подписи приложения для Android. Запускать от root на сервере:
#   bash scripts/android-key.sh         создать ключ (если его нет) и показать строку для GitHub
#   bash scripts/android-key.sh links   только обновить /.well-known/assetlinks.json (это делает и install.sh)
# Ключ лежит в /etc/healkap/android-release.p12 и попадает в зашифрованную резервную копию. Потерять его нельзя:
# обновление с другим ключом телефон не поставит поверх старого.
set -euo pipefail
KEY="${HK_ENV_DIR:-/etc/healkap}/android-release.p12"
WEB="${HK_WEB_DIR:-/var/www/healkap}"
PASS=healkap   # не секрет: формат файла требует пароль, защищают ключ права 600 и секрет GitHub
links() {
  [ -f "$KEY" ] || return 0
  local fp
  fp="$(openssl pkcs12 -in "$KEY" -passin "pass:$PASS" -nokeys -clcerts | openssl x509 -noout -fingerprint -sha256 | cut -d= -f2)"
  [[ "$fp" =~ ^([0-9A-F]{2}:){31}[0-9A-F]{2}$ ]] || { echo "Не удалось прочитать $KEY"; return 1; }
  mkdir -p "$WEB/.well-known"
  printf '[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"site.healk.patient","sha256_cert_fingerprints":["%s"]}}]\n' "$fp" > "$WEB/.well-known/assetlinks.json"
  chmod a+rx "$WEB/.well-known"; chmod a+r "$WEB/.well-known/assetlinks.json"
}
case "${1:-show}" in
  links) links ;;
  show)
    if [ ! -f "$KEY" ]; then
      T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
      ( umask 077
        openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 14600 -subj "/CN=HealKap" -keyout "$T/k" -out "$T/c" 2>/dev/null
        openssl pkcs12 -export -name healkap -inkey "$T/k" -in "$T/c" -passout "pass:$PASS" -out "$KEY.part" )
      mv "$KEY.part" "$KEY"
      echo "Ключ создан: $KEY"
    fi
    links
    echo "Скопируйте всю строку ниже в GitHub, секрет ANDROID_KEY. Никому её не пересылайте."
    echo; base64 -w0 "$KEY"; echo; echo ;;
  *) echo "bash scripts/android-key.sh [links]"; exit 1 ;;
esac
