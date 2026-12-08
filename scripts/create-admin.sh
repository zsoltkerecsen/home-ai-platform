#!/usr/bin/env bash
# Az első (admin) fiók létrehozása. A LibreChatben az első felhasználó automatikusan admin.
# Használat: scripts/create-admin.sh <email> "<Név>" <felhasználónév>
# A jelszót a parancs bekéri.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# -eq 3 ]] || { echo "Használat: $0 <email> \"<Név>\" <felhasználónév>" >&2; exit 1; }
docker compose exec librechat npm run create-user -- "$1" "$2" "$3" --email-verified=true
