#!/usr/bin/env bash
# Napi mentés: MongoDB (chatek) és PostgreSQL (használati napló, keretek), tömörítve.
# Cron példa (minden nap 3:15):  15 3 * * * /opt/home-ai/scripts/backup.sh >> /var/log/home-ai-backup.log 2>&1
# A ./backups mappát a 2. körben a Google Drive-ra és az otthoni NAS-ra is másoljuk.
set -euo pipefail
cd "$(dirname "$0")/.."
KEEP_DAYS="${KEEP_DAYS:-14}"
stamp="$(date +%Y%m%d-%H%M%S)"
dir="backups/$stamp"
mkdir -p "$dir"

docker compose exec -T mongodb mongodump --archive --gzip --db LibreChat > "$dir/mongo-LibreChat.archive.gz"
docker compose exec -T postgres pg_dumpall -U homeai | gzip > "$dir/postgres.sql.gz"
# A feltöltött fájlok és képek kötete.
docker run --rm -v home-ai_librechat-uploads:/u:ro -v home-ai_librechat-images:/i:ro -v "$PWD/$dir":/out \
  docker.io/library/alpine:3.22 tar czf /out/files.tar.gz -C / u i

find backups -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAYS" -exec rm -rf {} +
echo "Mentés kész: $dir ($(du -sh "$dir" | cut -f1))"
