#!/usr/bin/env bash
# Waits until GET $API_URL/health returns 200, reports the expected commit and
# reports the database as reachable. Then, when WEB_URL is set, checks that the
# web app serves its home page and passes /api/health through to the API.
# Fails after TIMEOUT_SECONDS.
#
# Usage: API_URL=https://... [WEB_URL=https://...] EXPECTED_COMMIT=<sha> ./scripts/smoke-test.sh
set -euo pipefail

if [ -z "${API_URL:-}" ]; then
  if [ "${REQUIRE_CONFIG:-false}" = "true" ]; then
    echo "::error::API_URL is not configured for this environment."
    exit 1
  fi
  echo "::warning::API_URL is not configured yet, so the smoke test was skipped. See README.md, 'Hosting setup'."
  exit 0
fi

timeout="${TIMEOUT_SECONDS:-1200}"
interval="${INTERVAL_SECONDS:-15}"
deadline=$((SECONDS + timeout))
url="${API_URL%/}/health"

while true; do
  body=$(curl --silent --max-time 10 --write-out '\n%{http_code}' "$url" || true)
  status=$(printf '%s' "$body" | tail -n 1)
  json=$(printf '%s' "$body" | sed '$d')

  if [ "$status" = "200" ]; then
    commit=$(printf '%s' "$json" | jq -r '.commit // empty' 2>/dev/null || true)
    database_ok=$(printf '%s' "$json" | jq -r '.database.ok // false' 2>/dev/null || true)
    if [ "$database_ok" = "true" ] && { [ -z "${EXPECTED_COMMIT:-}" ] || [ "$commit" = "$EXPECTED_COMMIT" ]; }; then
      echo "Healthy: $url returned 200, commit $commit, database ok."
      break
    fi
    echo "Waiting: HTTP 200 but commit is '${commit}' and database ok is '${database_ok}'."
  else
    echo "Waiting: HTTP ${status:-none} from $url."
  fi

  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::Smoke test timed out after ${timeout}s. Expected commit ${EXPECTED_COMMIT:-any} at $url."
    exit 1
  fi
  sleep "$interval"
done

if [ -z "${WEB_URL:-}" ]; then
  echo "WEB_URL is not set, so the web app was not checked."
  exit 0
fi

web="${WEB_URL%/}"
while true; do
  home=$(curl --silent --location --max-time 30 --output /dev/null --write-out '%{http_code}' "$web/" || true)
  proxied=$(curl --silent --max-time 60 --output /dev/null --write-out '%{http_code}' "$web/api/health" || true)
  if [ "$home" = "200" ] && [ "$proxied" = "200" ]; then
    echo "Healthy: $web/ returned 200 and $web/api/health returned 200."
    exit 0
  fi
  echo "Waiting: web home page HTTP ${home:-none}, /api/health through the web app HTTP ${proxied:-none}."
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::Smoke test timed out after ${timeout}s waiting for the web app at $web."
    exit 1
  fi
  sleep "$interval"
done
