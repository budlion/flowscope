#!/bin/bash
# Run on the extracted app before uploading and again on the GitHub download.
set -euo pipefail
if [[ $# != 1 || ! -d "$1/Contents" ]]; then
  echo "Usage: $0 /path/to/FlowScope.app" >&2
  exit 2
fi
app="$(cd "$1" && pwd -P)"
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
printf 'FlowScope %s (%s) passed Developer ID, stapled ticket and Gatekeeper checks.\n' "$version" "$build"
