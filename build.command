#!/bin/zsh
set -eu
cd "${0:A:h}"
app=RelayComb.app/Contents
mkdir -p "$app/MacOS" "$app/Resources"
flags=()
identity="${RELAYCOMB_SIGN_IDENTITY:--}"
sign=(--force --sign "$identity")
if [[ "$identity" != "-" ]]; then
  : "${SPARKLE_DIR:?Distribution builds require Sparkle}"
  sign+=(--timestamp --options runtime)
fi
if [[ -n "${SPARKLE_DIR:-}" ]]; then
  fw="$app/Frameworks/Sparkle.framework"
  mkdir -p "$app/Frameworks"
  ditto --noextattr --norsrc "$SPARKLE_DIR/Sparkle.framework" "$fw"
  cp "$SPARKLE_DIR/LICENSE" "$app/Resources/Sparkle-LICENSE.txt"
  for part in XPCServices/Downloader.xpc XPCServices/Installer.xpc Autoupdate Updater.app; do
    codesign "${sign[@]}" --preserve-metadata=entitlements "$fw/Versions/B/$part"
  done
  codesign "${sign[@]}" "$fw"
  flags=(-D RELAYCOMB_UPDATES -F "$app/Frameworks" -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks)
elif [[ -e "$app/Frameworks/Sparkle.framework" ]]; then
  echo "Use a clean build directory when switching from an updater build." >&2
  exit 1
fi
swiftc "${flags[@]}" -module-cache-path "${TMPDIR:-/tmp}/RelayCombModules" -parse-as-library -target arm64-apple-macos14 -O src/RelayComb.swift iPad/App/{CloudProfile,LinkedProfile,Server,CloudControls,Pairing,DeviceCenter,ConnectionPanel}.swift -o "$app/MacOS/RelayComb"
cp src/monitor.py src/fs_{sync,harness,extra,usage,engineering,ops,history}.py src/index.html src/bridge.js "$app/Resources/"
cp ui/vendor/LICENSE ui/NOTICE.txt "$app/Resources/"
cp ui/brands/{claude,codex}.png "$app/Resources/"
cp ui/brands/LICENSE "$app/Resources/Icons-LICENSE.txt"
cp src/Info.plist "$app/"
if [[ -f src/RelayComb.icns ]]; then cp src/RelayComb.icns "$app/Resources/"; fi
xattr -d com.apple.FinderInfo RelayComb.app 2>/dev/null || true
codesign "${sign[@]}" RelayComb.app
codesign --verify --deep --strict RelayComb.app
