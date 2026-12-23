#!/usr/bin/env bash
set -euo pipefail

# Syncs upstream pingdotgg/t3code (main) into the current m3 branch.
# Usage:
#   ./scripts/sync-upstream.sh          # Merge upstream/main into m3
#   ./scripts/sync-upstream.sh --bump   # Merge and bump M3_VERSION patch

BUMP=false
if [[ "${1:-}" == "--bump" ]]; then
  BUMP=true
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree has uncommitted changes. Commit or stash them first." >&2
  exit 1
fi

git remote add upstream https://github.com/pingdotgg/t3code.git 2>/dev/null || \
  git remote set-url upstream https://github.com/pingdotgg/t3code.git

echo "Fetching upstream pingdotgg/t3code (main)..."
git fetch upstream main --quiet

BEHIND="$(git rev-list --count HEAD..upstream/main)"
UPSTREAM_SHA="$(git rev-parse --short upstream/main)"

if [[ "$BEHIND" -eq 0 ]]; then
  echo "Already up to date with upstream/main ($UPSTREAM_SHA)."
  exit 0
fi

echo "Merging $BEHIND upstream commit(s) ($UPSTREAM_SHA) into $(git branch --show-current)..."
if ! git merge --no-edit -m "Sync upstream T3 Code ($UPSTREAM_SHA)" upstream/main; then
  echo ""
  echo "Merge conflicts detected in:"
  git diff --name-only --diff-filter=U | sed 's/^/  - /'
  echo ""
  echo "Resolve the conflicts above, then run: git commit"
  exit 1
fi

if [[ -f apps/web/src/data/chatGptArchiveFolders.json ]] && \
   [[ "$(jq -c . apps/web/src/data/chatGptArchiveFolders.json)" != "[]" ]]; then
  printf '[]\n' > apps/web/src/data/chatGptArchiveFolders.json
  git add apps/web/src/data/chatGptArchiveFolders.json
  git commit --no-verify -m "Keep personal archive folders empty after upstream sync"
fi

if [[ "$BUMP" == "true" ]]; then
  CURRENT="$(tr -d '[:space:]' < M3_VERSION)"
  IFS='.' read -r MAJOR MINOR PATCH <<< "$CURRENT"
  NEXT="${MAJOR}.${MINOR}.$((PATCH + 1))"
  printf '%s\n' "$NEXT" > M3_VERSION
  git add M3_VERSION
  git commit --no-verify -m "Bump M3_VERSION to $NEXT for upstream sync"
  echo "Bumped M3_VERSION: $CURRENT -> $NEXT"
fi

echo "Done! Push with 'git push origin m3' when ready."
