#!/usr/bin/env bash
# Meghívó link egy családtagnak (regisztrálni csak meghívóval lehet).
# Használat: scripts/invite.sh <email>
# Ha a .env-ben van e-mail szolgáltatás (EMAIL_SERVICE vagy EMAIL_HOST), a LibreChat elküldi
# a meghívót; ha nincs, a parancs kiírja a linket, és azt kell elküldeni a tagnak.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# -eq 1 ]] || { echo "Használat: $0 <email>" >&2; exit 1; }
if grep -Eq '^(EMAIL_SERVICE|EMAIL_HOST)=.+' .env; then
  docker compose exec librechat npm run invite-user -- "$1"
else
  docker compose exec -T librechat node - "$1" < scripts/librechat/invite-link.js | tail -n 1
fi
