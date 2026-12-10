#!/usr/bin/env bash
# Switches the server to one commit of main, using the images that ci built and tested for it.
# Run on the VM by the owner of the repository folder (the deploy workflow does this):
#   scripts/deploy/vm-deploy.sh <full commit id>
# Steps: pull the images from GHCR, check out the commit, restart, check health.
# If the health check fails, it returns to the previous commit and images and exits with an error.
# The images are tagged home-ai/librechat:local and home-ai/gateway:local, the names docker-compose.yml
# already uses, so `docker compose up -d` (without --build) starts exactly these.
set -euo pipefail

main() {
  local sha="${1:?Usage: vm-deploy.sh <commit id>}"
  local dir="${HOME_AI_DIR:-/opt/home-ai}"
  local registry="${HOME_AI_REGISTRY:-ghcr.io/zsoltkerecsen}"
  export COMPOSE_PROFILES="${COMPOSE_PROFILES:-tunnel}"
  cd "$dir"

  local prev
  prev="$(git rev-parse HEAD)"
  log "Current version: $prev"
  log "New version:     $sha"

  # 1. Images first: nothing running changes yet, so a failure here needs no rollback.
  docker pull --quiet "$registry/home-ai-gateway:$sha"
  docker pull --quiet "$registry/home-ai-librechat:$sha"

  # 2. Keep the running images under a rollback name.
  local svc
  for svc in librechat gateway; do
    if docker image inspect "home-ai/$svc:local" >/dev/null 2>&1; then
      docker tag "home-ai/$svc:local" "home-ai/$svc:rollback"
    fi
  done

  # 3. The configuration files (compose, librechat.yaml, models.yaml) of the new commit.
  #    Local edits to tracked files are kept; if they conflict, git refuses and nothing has changed.
  git fetch --quiet origin main
  git checkout --quiet --detach "$sha"

  # 4. Start the new version.
  docker tag "$registry/home-ai-gateway:$sha" home-ai/gateway:local
  docker tag "$registry/home-ai-librechat:$sha" home-ai/librechat:local
  if start_and_check; then
    log "Version $sha is running and healthy."
    echo "$sha" > .deployed-version
    cleanup_images "$registry" "$sha"
    return 0
  fi

  # 5. Roll back.
  log "Health check FAILED: rolling back to $prev"
  docker compose logs --no-color --tail 60 librechat gateway || true
  git checkout --quiet --detach "$prev"
  for svc in librechat gateway; do
    if docker image inspect "home-ai/$svc:rollback" >/dev/null 2>&1; then
      docker tag "home-ai/$svc:rollback" "home-ai/$svc:local"
    fi
  done
  if start_and_check; then
    log "Rolled back: $prev is running again."
  else
    log "The rollback is not healthy either: look at it by hand (docker compose ps, docker compose logs)."
  fi
  return 1
}

start_and_check() {
  docker compose up -d --wait --wait-timeout 300 || return 1
  # LibreChat has no healthcheck of its own: wait until it answers.
  local _
  for _ in $(seq 1 90); do
    if curl -fs -o /dev/null http://127.0.0.1:3080/health; then
      curl -fs -o /dev/null http://127.0.0.1:8080/healthz || return 1
      return 0
    fi
    sleep 2
  done
  return 1
}

# Keeps the running images and the rollback images; deletes the other pulled versions.
cleanup_images() {
  local registry="$1" keep="$2" ref
  while read -r ref; do
    [[ "$ref" == *":$keep" ]] || docker rmi "$ref" >/dev/null || true
  done < <(docker images --format '{{.Repository}}:{{.Tag}}' \
    "$registry/home-ai-gateway" ; docker images --format '{{.Repository}}:{{.Tag}}' "$registry/home-ai-librechat")
  docker image prune -f >/dev/null || true
}

log() { echo "[deploy $(date '+%F %T')] $*"; }

# The script may arrive on stdin (the deploy workflow pipes it in): bash has read all of main()
# before it runs, and no command inside can swallow the rest of the script.
main "$@" </dev/null
