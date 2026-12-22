#!/bin/zsh
set -eu
cd "${0:A:h}"
app=FlowScope.app/Contents
mkdir -p "$app/MacOS" "$app/Resources"
swiftc -module-cache-path "${TMPDIR:-/tmp}/FlowScopeModules" -parse-as-library -target arm64-apple-macos14 -O src/FlowScope.swift iPad/App/{CloudProfile,LinkedProfile,Server,CloudControls,Pairing,DeviceCenter,ConnectionPanel}.swift -o "$app/MacOS/FlowScope"
cp src/monitor.py src/fs_{sync,harness,extra,usage,engineering,ops}.py src/index.html src/bridge.js "$app/Resources/"
cp ui/vendor/LICENSE ui/NOTICE.txt "$app/Resources/"
cp ui/brands/{claude,codex}.png "$app/Resources/"
cp ui/brands/LICENSE "$app/Resources/Icons-LICENSE.txt"
cp src/Info.plist "$app/"
if [[ -f src/FlowScope.icns ]]; then cp src/FlowScope.icns "$app/Resources/"; fi
xattr -d com.apple.FinderInfo FlowScope.app 2>/dev/null || true
codesign --force --sign - FlowScope.app
