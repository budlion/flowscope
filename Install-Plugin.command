#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
codex plugin marketplace add "$PWD"
codex plugin add flowscope@flowscope-local
echo "请在新的 Codex 对话里输入：使用 FlowScope 查看 最新任务的多 Agent 协作图。"
