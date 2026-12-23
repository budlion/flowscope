#!/bin/bash
# Run on the full release before uploading and again on the GitHub download.
set -euo pipefail
preview=0
if [[ ${1:-} == --team-preview ]]; then
  preview=1
  shift
fi
if [[ $# != 1 || ! -d "$1" ]]; then
  echo "Usage: $0 [--team-preview] /path/to/release-directory-or-app" >&2
  exit 2
fi
app="$(cd "$1" && pwd -P)"
if [[ ! -d "$app/Contents" ]]; then
  cd "$app"
  shopt -s nullglob nocaseglob
  archives=( *macos*.zip *.dmg *.pkg )
  if [[ ${#archives[@]} != 1 || ${archives[0]} != RelayComb-*-macos-arm64-notarized.dmg ]]; then
    echo "Expected exactly one notarized Mac DMG in the release" >&2
    exit 1
  fi
  archive=${archives[0]}
  checksum=$(shasum -a 256 "$archive")
  if [[ $(cat "$archive.sha256") != "$checksum" || $(grep -i 'macos.*\.dmg' SHA256SUMS.txt) != "$checksum" ]]; then
    echo "Mac checksum missing, stale or ambiguous" >&2
    exit 1
  fi
  if [[ $preview == 1 ]]; then
    [[ ! -e appcast.xml && $(cat SHA256SUMS.txt) == "$checksum" ]]
  elif [[ $(shasum -a 256 appcast.xml) != "$(grep '  appcast.xml$' SHA256SUMS.txt)" ]]; then
    echo "Mac checksum missing, stale or ambiguous" >&2
    exit 1
  fi
  codesign --verify --strict "$archive"
  xcrun stapler validate "$archive"
  spctl --assess --type open --context context:primary-signature "$archive"
  scratch=$(mktemp -d)
  trap 'hdiutil detach -quiet "$scratch" && rmdir "$scratch"' EXIT
  hdiutil attach -quiet -readonly -nobrowse -mountpoint "$scratch" "$archive"
  [[ $(readlink "$scratch/Applications") == /Applications ]]
  app="$scratch/RelayComb.app"
  if [[ $preview == 1 ]]; then app="$scratch/RelayComb Team Preview.app"; fi
  [[ -d "$app" && ! -L "$app" ]]
fi
requirement='anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and identifier "app.relaycomb.macos"'
if [[ $preview == 1 ]]; then
  requirement='anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and identifier "app.relaycomb.team.preview"'
fi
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
if [[ $preview == 1 ]]; then
  [[ ! -d "$app/Contents/Frameworks/Sparkle.framework" ]]
  if /usr/libexec/PlistBuddy -c 'Print SUFeedURL' "$app/Contents/Info.plist" &>/dev/null; then exit 1; fi
  [[ -z ${archive:-} || $archive == "RelayComb-Team-$version-beta.$build-macos-arm64-notarized.dmg" ]]
  [[ -f "$app/Contents/Resources/src/fs_team_preview.py" && -f "$app/Contents/Resources/ui/team/page.html" ]]
  [[ $(lipo -archs "$app/Contents/MacOS/RelayCombTeam") == arm64 ]]
elif [[ -n ${archive:-} ]]; then
  [[ "$archive" == "RelayComb-$version-macos-arm64-notarized.dmg" ]]
  [[ -d "$app/Contents/Frameworks/Sparkle.framework" ]]
  python3 -IB - "$app/Contents/Info.plist" "$archive" <<'PY'
import base64, pathlib, plistlib, sys, xml.etree.ElementTree as ET
info = plistlib.loads(pathlib.Path(sys.argv[1]).read_bytes())
image = pathlib.Path(sys.argv[2])
channel = ET.parse('appcast.xml').find('channel')
ns = '{http://www.andymatuschak.org/xml-namespaces/sparkle}'
release = 'https://github.com/budlion/relaycomb/releases/'
assert info['SUFeedURL'] == release + 'latest/download/appcast.xml'
assert all(info[key] is True for key in ('SURequireSignedFeed', 'SURequireFeedBundleIdentifier', 'SUVerifyUpdateBeforeExtraction'))
assert len(base64.b64decode(info['SUPublicEDKey'], validate=True)) == 32
assert channel.findtext(ns + 'bundleIdentifier') == info['CFBundleIdentifier']
item, = channel.findall('item')
for tag, key in [('version', 'CFBundleVersion'), ('shortVersionString', 'CFBundleShortVersionString'), ('minimumSystemVersion', 'LSMinimumSystemVersion')]:
    assert item.findtext(ns + tag) == info[key], tag
asset, = item.findall('enclosure')
assert asset.get('url') == release + 'download/v' + info['CFBundleShortVersionString'] + '/' + image.name
assert int(asset.get('length')) == image.stat().st_size
assert len(base64.b64decode(asset.get(ns + 'edSignature'), validate=True)) == 64
PY
fi
printf 'RelayComb %s (%s) passed Developer ID, stapled ticket and Gatekeeper checks.\n' "$version" "$build"
