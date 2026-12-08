#!/usr/bin/env bash
# Triggers a Render deploy for every deploy hook URL in DEPLOY_HOOKS (one per line).
# Hook URLs are secrets: they are never echoed.
#
# Order matters: list the API hook first so its pre-deploy migration runs first.
#
# Sets the step output `deployed` to true or false, so the workflow can skip the
# smoke test when nothing was deployed.
set -euo pipefail

report() {
  echo "deployed=$1" >> "${GITHUB_OUTPUT:-/dev/null}"
}

if [ -z "${DEPLOY_HOOKS:-}" ]; then
  if [ "${REQUIRE_CONFIG:-false}" = "true" ]; then
    echo "::error::No deploy hooks configured for this environment."
    exit 1
  fi
  echo "::warning::No deploy hooks configured yet, so nothing was deployed. See README.md, 'Hosting setup'."
  report false
  exit 0
fi

count=0
while IFS= read -r hook; do
  [ -z "$hook" ] && continue
  count=$((count + 1))
  status=$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
    --max-time 30 --request POST "$hook")
  if [ "$status" -lt 200 ] || [ "$status" -ge 300 ]; then
    echo "::error::Deploy hook $count returned HTTP $status."
    exit 1
  fi
  echo "Deploy hook $count accepted (HTTP $status)."
done <<< "$DEPLOY_HOOKS"

if [ "$count" -eq 0 ]; then
  echo "::warning::The deploy hooks secret contains no URLs, so nothing was deployed."
  report false
  exit 0
fi

echo "Triggered $count deploys."
report true
