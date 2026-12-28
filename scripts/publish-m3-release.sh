#!/usr/bin/env bash
set -euo pipefail

output_dir=${1:?release output directory required}
version=${2:?release version required}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
repo=MSoftwareDesign/m3-code
tag="v$version"
dmg="M3-Code-$version-arm64.dmg"
revision=$(git rev-parse HEAD)
test "$(git symbolic-ref --short HEAD)" = m3
test -z "$(git status --porcelain)"
(
  cd "$output_dir"
  shasum -a 256 -c SHA256SUMS
)
digest=$(shasum -a 256 "$output_dir/$dmg" | cut -d ' ' -f 1)

notes=$(mktemp)
trap 'rm -f "$notes"' EXIT
prev_tag=$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)
{
  if [[ -f M3_RELEASE_NOTES.md && -s M3_RELEASE_NOTES.md ]]; then
    cat M3_RELEASE_NOTES.md
    printf '\n\n---\n\n'
  elif [[ -n "$prev_tag" ]]; then
    changelog=$(git log --no-merges --pretty=format:'- %s' "$prev_tag..HEAD" | grep -v '^- Update Homebrew cask to ' || true)
    if [[ -n "$changelog" ]]; then
      printf "## What's New\n\n%s\n\n---\n\n" "$changelog"
    fi
  fi
} > "$notes"
assets=("$output_dir/$dmg" "$output_dir/SHA256SUMS")
if [[ -f "$output_dir/latest-mac.yml" ]]; then
  assets+=("$output_dir/latest-mac.yml" "$output_dir/M3-Code-$version-arm64.zip")
  for blockmap in "$output_dir"/M3-Code-"$version"-arm64.*.blockmap; do
    [[ ! -f "$blockmap" ]] || assets+=("$blockmap")
  done
  cat >> "$notes" <<'NOTES'
M3 Code for Apple Silicon includes a Developer ID signature and notarization.
Choose Check for Updates in M3 to check for later signed releases.
NOTES
else
cat >> "$notes" <<'NOTES'
M3 Code is an unofficial desktop fork of T3 Code for Apple Silicon Macs. Download the DMG and drag M3 Code to Applications.

This preview is ad-hoc signed and has no Apple notarization ticket. macOS may require you to review the app in Privacy & Security before opening it. Use the checksum to verify the DMG.

For later updates, download the newest release or use the Homebrew instructions in the README.
NOTES
fi

if gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then
  printf 'Release %s already exists. Use a new version.\n' "$tag" >&2
  exit 1
fi
release_title="M3 Code $version"
if [[ -f M3_RELEASE_NOTES.md ]] && grep -q 'release-origin: t3-upstream' M3_RELEASE_NOTES.md; then
  release_title="M3 Code $version (T3 Upstream Update)"
elif [[ -f M3_RELEASE_NOTES.md ]] && grep -q 'release-origin: hybrid' M3_RELEASE_NOTES.md; then
  release_title="M3 Code $version (M3 + T3 Upstream)"
fi
gh release create "$tag" "${assets[@]}" \
  --repo "$repo" --target "$revision" --title "$release_title" --notes-file "$notes"

mkdir -p Casks
sed -e "s/@VERSION@/$version/g" -e "s/@SHA256@/$digest/g" scripts/m3-code.rb.in > Casks/m3-code.rb
git add Casks/m3-code.rb
git -c core.hooksPath=/dev/null -c user.name='M3 Release' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -m "Update Homebrew cask to $version"
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' \
  push "https://github.com/$repo.git" HEAD:refs/heads/m3
