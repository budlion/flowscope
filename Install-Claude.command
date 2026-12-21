#!/bin/zsh
set -eu
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
dir="$HOME/Applications/FlowScope.app/Contents/Resources"
[[ -f "$dir/monitor.py" && -f "$dir/bridge.js" ]] || { echo "请先运行 Install.command";exit 1; }
command -v claude >/dev/null || { echo "请先安装 Claude Code CLI";exit 1; }
echo "为当前用户注册 FlowScope MCP。Claude Code 可通过它查看本机 Claude 会话；无需此功能即可使用独立应用。"
claude mcp add flowscope --scope user --transport stdio --env FLOWSCOPE_RUNTIME=claude -- "$(command -v python3)" -I -B "$dir/monitor.py" --stdio-local
