#!/usr/bin/env bash
# Létrehozza a .env fájlt a .env.example alapján, friss véletlen titkokkal.
# Meglévő .env-et nem ír felül.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -e .env ]]; then
  echo ".env már létezik, nem írom felül." >&2
  exit 1
fi

hex() { openssl rand -hex "$1"; }

cp .env.example .env
set_var() { sed -i "s|^$1=.*|$1=$2|" .env; }
set_var CREDS_KEY "$(hex 32)"
set_var CREDS_IV "$(hex 16)"
set_var JWT_SECRET "$(hex 32)"
set_var JWT_REFRESH_SECRET "$(hex 32)"
set_var MEILI_MASTER_KEY "$(hex 24)"
set_var POSTGRES_PASSWORD "$(hex 24)"
set_var GATEWAY_API_KEY "$(hex 24)"
set_var GATEWAY_ADMIN_TOKEN "$(hex 24)"
chmod 600 .env
echo "Kész: .env. Írd bele a DOMAIN_CLIENT/DOMAIN_SERVER címet és a szolgáltatói API-kulcsokat."
