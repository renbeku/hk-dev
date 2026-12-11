#!/usr/bin/env bash
# Устарело: используйте install.sh (сайт + backend + панель + HTTPS). Оставлено для совместимости: bash deploy.sh домен
set -e
cd "$(dirname "${BASH_SOURCE[0]}")"
HK_DOMAIN="${1:-${HK_DOMAIN:-healk.site}}" exec bash install.sh
