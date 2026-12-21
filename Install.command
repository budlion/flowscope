#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ "$(uname -m)" != arm64 || "$(sw_vers -productVersion | cut -d. -f1)" -lt 14 ]];then
  echo "需要 Apple Silicon 和 macOS 14+，其他机器可运行 Web.command。";exit 1
fi
python3 -I -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)' || { echo "请安装 Python 3.10 或更新版本。";exit 1; }
if [[ ! -d FlowScope.app ]]; then ./build.command;fi
codesign --verify --deep --strict FlowScope.app
apps="$HOME/Applications"
dest="$apps/FlowScope.app"
mkdir -p "$apps"
stage="$(mktemp -d "$apps/.FlowScope-install.XXXXXXXX")"
ditto FlowScope.app "$stage/FlowScope.app"
codesign --verify --deep --strict "$stage/FlowScope.app"
backup=""
if [[ -e "$dest" || -L "$dest" ]]; then
  [[ ! -L "$dest" && "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$dest/Contents/Info.plist")" == local.flowscope.studio ]] || { echo "目标已存在，请检查目标应用。";exit 1; }
  backup="$apps/FlowScope-backup-$(date +%Y%m%d-%H%M%S).app"
  [[ ! -e "$backup" ]] || exit 1
  mv "$dest" "$backup"
  echo "已保留旧版 $backup"
fi
if ! mv "$stage/FlowScope.app" "$dest"; then
  if [[ -n "$backup" ]]; then mv "$backup" "$dest";fi
  exit 1
fi
rmdir "$stage"
echo "已安装 $dest"
if [[ "${1:-}" != --no-open ]]; then open "$dest";fi
