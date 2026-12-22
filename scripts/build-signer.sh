#!/bin/bash
set -euo pipefail
out=${1:?Provide the output path for the release signing tool}
identity=${FLOWSCOPE_SIGN_IDENTITY:?Provide the Developer ID Application identity}
swiftc -module-cache-path "${TMPDIR:-/tmp}/FlowScopeModules" "$(dirname "$0")/ReleaseSigner.swift" -o "$out"
codesign --force --options runtime --timestamp --identifier local.flowscope.studio.release-signer --sign "$identity" "$out"
codesign --verify --strict "$out"
