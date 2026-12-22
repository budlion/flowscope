#!/bin/bash
# Run on the full release before uploading and again on the GitHub download.
set -euo pipefail
if [[ $# != 1 || ! -d "$1" ]]; then
  echo "Usage: $0 /path/to/release-directory | /path/to/FlowScope.app" >&2
  exit 2
fi
app="$(cd "$1" && pwd -P)"
if [[ ! -d "$app/Contents" ]]; then
  cd "$app"
  shopt -s nullglob nocaseglob
  archives=( *macos*.zip )
  if [[ ${#archives[@]} != 1 || ${archives[0]} != FlowScope-*-macos-arm64-notarized.zip ]]; then
    echo "Expected exactly one notarized Mac ZIP in the release" >&2
    exit 1
  fi
  archive=${archives[0]}
  checksum=$(shasum -a 256 "$archive")
  if [[ $(cat "$archive.sha256") != "$checksum" || $(grep -i 'macos.*\.zip' SHA256SUMS.txt) != "$checksum" ]]; then
    echo "Mac checksum missing, stale or ambiguous" >&2
    exit 1
  fi
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  ditto -x -k "$archive" "$scratch"
  app="$scratch/${archive%.zip}/FlowScope.app"
fi
requirement='anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and identifier "local.flowscope.studio"'
codesign --verify --strict --deep -R="$requirement" "$app"
info="$(LC_ALL=C codesign -d --verbose=4 "$app" 2>&1)"
if ! grep -Eq '^CodeDirectory .*flags=.*\([^)]*runtime' <<<"$info" ||
   ! grep -q '^Timestamp=' <<<"$info"; then
  echo "Missing hardened runtime or secure timestamp" >&2
  exit 1
fi
xcrun stapler validate "$app"
spctl --assess --type execute "$app"
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")
build=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$app/Contents/Info.plist")
if [[ -n ${archive:-} && $archive != "FlowScope-$version-macos-arm64-notarized.zip" ]]; then
  echo "Mac archive name does not match app version $version" >&2
  exit 1
fi
printf 'FlowScope %s (%s) passed Developer ID, stapled ticket and Gatekeeper checks.\n' "$version" "$build"
