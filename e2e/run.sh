#!/usr/bin/env bash
# End-to-end test of the whole stack (LibreChat + gateway + databases) with a fake model API.
# Usage: e2e/run.sh            build, start, test, then stop and delete the test stack
#        KEEP=1 e2e/run.sh     leave the test stack running afterwards (for debugging)
# It uses its own compose project (home-ai-e2e), env file and volumes, so a real .env is never touched.
# Ports 3080, 8080 and 9000 on 127.0.0.1 must be free.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$(pwd)"

export COMPOSE_PROJECT_NAME=home-ai-e2e
export ENV_FILE=e2e/.env.e2e
# The version the images show (ci sets it from VERSION + its run number); the test checks it.
export APP_VERSION="${APP_VERSION:-$(tr -d '[:space:]' < VERSION).0}"
dc() {
  docker compose --project-directory "$root" --env-file "$root/$ENV_FILE" \
    -f "$root/docker-compose.yml" -f "$root/e2e/docker-compose.e2e.yml" "$@"
}

if [[ ! -e "$ENV_FILE" ]]; then
  scripts/init-env.sh "$ENV_FILE" >/dev/null
  set_var() { sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; }
  # Fake keys: the gateway really calls the providers' SDKs, but they reach the fake API.
  set_var GATEWAY_ANTHROPIC_API_KEY fake-anthropic-key
  set_var GATEWAY_GOOGLE_API_KEY fake-google-key
  # Login itself is not what this test covers.
  set_var ENFORCE_TWO_FACTOR_AUTHENTICATION false
  set_var DEFAULT_USER_MONTHLY_USD 15
  set_var FAMILY_MONTHLY_USD 60
  set_var OVER_BUDGET_MODE downgrade
fi

cleanup() {
  if [[ "${KEEP:-}" != 1 ]]; then dc down -v --remove-orphans >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

${E2E_BUILD_CMD:-dc build gateway librechat}
dc up -d --wait --wait-timeout 300

# LibreChat has no healthcheck of its own: wait until it answers.
for i in $(seq 1 90); do
  curl -fs -o /dev/null http://127.0.0.1:3080/health && break
  [[ $i -eq 90 ]] && { echo "LibreChat did not start" >&2; dc logs --tail 80 librechat; exit 1; }
  sleep 2
done

# Test users. The first user becomes the LibreChat admin.
for u in "admin@e2e.test:E2E Admin:e2eadmin" "member@e2e.test:E2E Member:e2emember"; do
  IFS=: read -r email name username <<<"$u"
  dc exec -T librechat npm run create-user -- "$email" "$name" "$username" "E2e-password-1234" --email-verified=true \
    >/dev/null 2>&1 || echo "(user $email already exists)"
done

# The tests read the admin token and the URLs from here.
GATEWAY_ADMIN_TOKEN="$(grep '^GATEWAY_ADMIN_TOKEN=' "$ENV_FILE" | cut -d= -f2)"
GATEWAY_API_KEY="$(grep '^GATEWAY_API_KEY=' "$ENV_FILE" | cut -d= -f2)"
export GATEWAY_ADMIN_TOKEN GATEWAY_API_KEY
cd e2e
[[ -d node_modules ]] || npm ci --no-audit --no-fund
status=0
npx playwright test "$@" || status=$?
if [[ $status -ne 0 ]]; then
  echo "---- gateway log (last 80 lines) ----"
  dc logs --no-color --tail 80 gateway || true
  echo "---- librechat log (last 80 lines) ----"
  dc logs --no-color --tail 80 librechat || true
fi
exit $status
