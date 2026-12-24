#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
print 'RelayComb · 团队工作台    按 Control-C 退出'
print "Git 项目根目录（回车选择 $PWD）"
read -r project
project="${project:-$PWD}"
print '开启模型调用？不限次数（输入 y 开启，回车保持关闭）'
print '开启后，领取任务会将需求、交接材料和相应文件交给本机登录的 Claude Code 与 Antigravity，可能产生费用。'
read -r calls
if [[ "$calls" == [yY] ]]; then
  exec ./relaycomb team --project "$project" --execute
fi
exec ./relaycomb team --project "$project"
