#!/bin/bash
# Package an already signed, notarized and stapled app from a clean build.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
app="$root/FlowScope.app"
out=$(cd "${1:?Provide a staging directory}" && pwd)
signer=${FLOWSCOPE_RELEASE_SIGNER:?Provide the signed ReleaseSigner tool}
tool="${SPARKLE_DIR:?Run get-sparkle.sh first}/bin/sign_update"
identity=${FLOWSCOPE_SIGN_IDENTITY:?Provide a Developer ID Application identity}
profile=${FLOWSCOPE_NOTARY_PROFILE:?Provide the notarytool keychain profile}
"$root/scripts/verify-macos-release.sh" "$app"
readKey() { /usr/libexec/PlistBuddy -c "Print $1" "$app/Contents/Info.plist"; }
account=$(readKey CFBundleIdentifier)
version=$(readKey CFBundleShortVersionString)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$("$signer" public)" == "$(readKey SUPublicEDKey)" ]] || {
  echo "The signing key for this application does not match the app." >&2
  exit 1
}
file="FlowScope-$version-macos-arm64-notarized.dmg"
[[ ! -e "$out/$file" && ! -e "$out/appcast.xml" ]]
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/image"
ditto --norsrc --noextattr "$app" "$tmp/image/FlowScope.app"
cp "$root/LICENSE" "$root/NOTICE" "$tmp/image/"
ln -s /Applications "$tmp/image/Applications"
hdiutil create -quiet -volname "FlowScope $version" -srcfolder "$tmp/image" -fs APFS -format ULFO "$tmp/$file"
codesign --timestamp --sign "$identity" "$tmp/$file"
xcrun notarytool submit "$tmp/$file" --keychain-profile "$profile" --wait --output-format json > "$tmp/approval.json"
[[ "$(/usr/bin/plutil -extract status raw "$tmp/approval.json")" == Accepted ]] || {
  cat "$tmp/approval.json" >&2
  exit 1
}
xcrun stapler staple "$tmp/$file"
xcrun stapler validate "$tmp/$file"
cd "$tmp"
sig=$("$signer" "$tool" sign "$file")
"$signer" "$tool" verify "$sig" "$file"
cat > appcast.xml <<XML
<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>FlowScope</title>
    <sparkle:bundleIdentifier>$account</sparkle:bundleIdentifier>
    <item>
      <title>FlowScope $version</title>
      <pubDate>$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')</pubDate>
      <sparkle:version>$(readKey CFBundleVersion)</sparkle:version>
      <sparkle:shortVersionString>$version</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>$(readKey LSMinimumSystemVersion)</sparkle:minimumSystemVersion>
      <link>https://github.com/budlion/flowscope/releases/tag/v$version</link>
      <enclosure url="https://github.com/budlion/flowscope/releases/download/v$version/$file"
        length="$(stat -f %z "$file")" type="application/octet-stream" sparkle:edSignature="$sig"/>
    </item>
  </channel>
</rss>
XML
"$signer" "$tool" sign appcast.xml
"$signer" "$tool" verify appcast.xml
shasum -a 256 "$file" > "$file.sha256"
mv "$file" "$file.sha256" appcast.xml "$out/"
