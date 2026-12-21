#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
temp="$(mktemp -d)"
trap 'rm -f "$temp/check"; rmdir "$temp"' EXIT
xcrun --sdk macosx swiftc App/CloudProfile.swift App/LinkedProfile.swift App/Server.swift App/Pairing.swift Tests/main.swift -o "$temp/check"
"$temp/check"
