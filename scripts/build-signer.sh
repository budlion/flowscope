#!/bin/bash
set -euo pipefail
out=${1:?Provide the output path for the release signing tool}
identity=${RELAYCOMB_SIGN_IDENTITY:?Provide the Developer ID Application identity}
swiftc -module-cache-path "${TMPDIR:-/tmp}/RelayCombModules" "$(dirname "$0")/ReleaseSigner.swift" -o "$out"
codesign --force --options runtime --timestamp --identifier app.relaycomb.macos.release-signer --sign "$identity" "$out"
codesign --verify --strict "$out"
