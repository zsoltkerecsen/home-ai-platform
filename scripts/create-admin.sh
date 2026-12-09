#!/usr/bin/env bash
# Az első (admin) fiók létrehozása. A LibreChatben az első felhasználó automatikusan admin.
# Használat: scripts/create-admin.sh <email> "<Név>" <felhasználónév>
# A jelszót a parancs bekéri (terminál nélkül a standard bemenetről olvassa).
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# -eq 3 ]] || { echo "Használat: $0 <email> \"<Név>\" <felhasználónév>" >&2; exit 1; }
tty_flag=()
[[ -t 0 ]] || tty_flag=(-T)
docker compose exec "${tty_flag[@]}" librechat npm run create-user -- "$1" "$2" "$3" --email-verified=true
