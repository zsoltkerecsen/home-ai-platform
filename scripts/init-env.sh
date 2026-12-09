#!/usr/bin/env bash
# Létrehozza a .env fájlt a .env.example alapján, friss véletlen titkokkal.
# Meglévő .env-et nem ír felül. Opcionális argumentum: más célfájl (pl. a tesztkörnyezethez).
set -euo pipefail
cd "$(dirname "$0")/.."
target="${1:-.env}"

if [[ -e "$target" ]]; then
  echo "$target már létezik, nem írom felül." >&2
  exit 1
fi

hex() { openssl rand -hex "$1"; }

cp .env.example "$target"
set_var() { sed -i "s|^$1=.*|$1=$2|" "$target"; }
set_var CREDS_KEY "$(hex 32)"
set_var CREDS_IV "$(hex 16)"
set_var JWT_SECRET "$(hex 32)"
set_var JWT_REFRESH_SECRET "$(hex 32)"
set_var MEILI_MASTER_KEY "$(hex 24)"
set_var POSTGRES_PASSWORD "$(hex 24)"
set_var GATEWAY_API_KEY "$(hex 24)"
set_var GATEWAY_ADMIN_TOKEN "$(hex 24)"
chmod 600 "$target"
echo "Kész: $target. Írd bele a DOMAIN_CLIENT/DOMAIN_SERVER címet és a szolgáltatói API-kulcsokat."
