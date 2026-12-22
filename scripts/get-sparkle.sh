#!/bin/bash
# Download the exact release containing both Sparkle and its signing tools.
set -euo pipefail
dest=${1:?Provide a new temporary directory}
mkdir "$dest"
cd "$dest"
version=2.11.0
digest=34940e60a4f8a0b1c3bcbb8a6ecc15a0708b55d0b667e9a3bfc732df354bb89e
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 \
  "https://github.com/sparkle-project/Sparkle/releases/download/$version/Sparkle-$version.tar.xz" -o sparkle.tar.xz
echo "$digest  sparkle.tar.xz" | shasum -a 256 -c -
tar -xJf sparkle.tar.xz ./Sparkle.framework ./bin ./LICENSE
