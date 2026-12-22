#!/usr/bin/env bash
set -euo pipefail

build_dir=${1:?build output directory required}
output_dir=${2:?release output directory required}
version=${3:?release version required}
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]

node --input-type=module - "$repo_root/apps/web/src/data/chatGptArchiveFolders.json" <<'JS'
import { readFileSync } from "node:fs";
const archive = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (!Array.isArray(archive) || archive.length !== 0) {
  throw new Error("The public installer requires an empty personal archive fixture.");
}
JS

app="$build_dir/mac-arm64-unpacked/M3 Code.app"
if [[ ! -d "$app" ]]; then
  app="$build_dir/mac-arm64/M3 Code.app"
fi
test -d "$app"
test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Contents/Info.plist")" = com.msoftwaredesign.m3code
test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
test ! -e "$app/Contents/Resources/app-update.yml"

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
/usr/bin/ditto "$app" "$staging/M3 Code.app"
cp "$repo_root/LICENSE" "$staging/M3 Code.app/Contents/Resources/LICENSE-M3.txt"
/usr/bin/codesign --force --deep --sign - "$staging/M3 Code.app"
/usr/bin/codesign --verify --deep --strict "$staging/M3 Code.app"
ln -s /Applications "$staging/Applications"
mkdir -p "$output_dir"
dmg="M3-Code-$version-arm64.dmg"
/usr/bin/hdiutil create -quiet -ov -fs HFS+ -format UDZO \
  -volname 'M3 Code' -srcfolder "$staging" "$output_dir/$dmg"
/usr/bin/hdiutil verify "$output_dir/$dmg"
(
  cd "$output_dir"
  shasum -a 256 "$dmg" > SHA256SUMS
)
