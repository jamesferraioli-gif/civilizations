#!/usr/bin/env bash
# Fails when a pull request changes or deletes a world-art file in a version
# folder that already exists on main.
#
# Browsers are told to keep those files for a year without checking again
# (apps/web/next.config.ts). A file changed in place would never reach anyone who
# has already played: they would keep the old one, and new code could break on it.
# Any change to the kit goes into a new folder (v3, v4, ...) instead.
#
# Usage: BASE=origin/main ./scripts/check-art-version.sh
set -euo pipefail

base="${BASE:-origin/main}"
if ! git rev-parse --verify --quiet "$base" >/dev/null; then
  echo "No $base to compare with, so the art check was skipped."
  exit 0
fi

changed=$(git diff --name-status --no-renames "$base"...HEAD -- apps/web/public/assets/world/ \
  | awk '$1 != "A" { print $2 }')

problems=""
for file in $changed; do
  folder=$(dirname "$file")
  # Still present on main: a released version being changed in place.
  if git cat-file -e "$base:$file" 2>/dev/null && [ -n "$(git ls-tree "$base" "$folder/")" ]; then
    # Deleting a whole old folder is fine once nothing points at it any more.
    if [ -e "$file" ]; then problems="$problems\n  $file"; fi
  fi
done

if [ -n "$problems" ]; then
  printf '::error::These world-art files changed in a version folder that is already live:%b\n' "$problems"
  echo "Browsers keep these files for a year. Put the new kit in a new folder instead:"
  echo "raise VERSION in apps/web/scripts/build-world-assets.mjs and ASSET_BASE in"
  echo "apps/web/components/worldview/scene/assets.ts, then rebuild the kit."
  exit 1
fi
echo "World art: no released file was changed in place."
