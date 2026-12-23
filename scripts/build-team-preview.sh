#!/bin/bash
# Build only the standalone preview. No viewer, reporter, Sparkle or signing credentials in Resources.
set -euo pipefail
umask 022
cd "$(dirname "$0")/.."
out=$(cd "${1:?Supply an empty output directory}" && pwd)
app="$out/RelayComb Team Preview.app"
[[ ! -e "$app" ]]
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res/src" "$res/ui/team"
cp macOS/TeamPreview/Info.plist "$app/Contents/"
cp src/RelayComb.icns LICENSE NOTICE "$res/"
cp src/fs_{sync,team,team_preview,team_model,team_worker,team_store}.py "$res/src/"
cp ui/team/{page.html,marks.svg,app.css,graph.css,client.js,graph.js} "$res/ui/team/"
swiftc -parse-as-library -target arm64-apple-macos14 -O \
    -module-cache-path "${TMPDIR:-/tmp}/RelayCombTeamModules" \
    macOS/TeamPreview/Preview.swift -o "$app/Contents/MacOS/RelayCombTeam"
chmod -R a+rX "$app"
if [[ -n "${RELAYCOMB_SIGN_IDENTITY:-}" ]]; then
    codesign --force --options runtime --timestamp --sign "$RELAYCOMB_SIGN_IDENTITY" "$app"
else
    codesign --force --sign - "$app"
fi
codesign --verify --deep --strict "$app"
