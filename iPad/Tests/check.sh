#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
temp="$(mktemp -d)"
trap 'rm -f "$temp/check"; rmdir "$temp"' EXIT
xcrun --sdk macosx swiftc App/Server.swift Tests/main.swift -o "$temp/check"
"$temp/check"
