#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
print 'RelayComb · 团队工作台    按 Control-C 退出'
print "Git 项目根目录（回车选择 $PWD）"
read -r project
project="${project:-$PWD}"
print '调用次数上限（回车关闭工具，输入 1–100 开启）'
print '开启后，领取任务会将需求、交接材料和相应文件交给本机登录的 Claude Code 与 Antigravity，可能产生费用。'
read -r calls
if [[ -n "$calls" ]]; then
  exec ./relaycomb team --project "$project" --execute --max-calls "$calls"
fi
exec ./relaycomb team --project "$project"
