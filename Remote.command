#!/bin/zsh
set -eu
cd "${0:A:h}"
dir="$(python3 -IB -c 'import sys;sys.path.insert(0,"src");import fs_sync;print(fs_sync.config_dir())')"
if [[ -e "$dir/reporter.json" ]]; then
 echo "本机已配置上报，请使用服务器模式。"
 exit 1
fi
echo "输入已建立信任的 SSH 别名，回车恢复本机。连接时将上传采集脚本至远端新目录 ~/RelayComb-v5.2.0/src，不上传本机日志。"
read -r aliasname
if [[ -z "$aliasname" ]]; then
 if [[ -f "$dir/ssh-host" ]]; then mv "$dir/ssh-host" "$dir/previous-$(date +%s)"; fi
 ./relaycomb client local
 echo "已恢复本机，请重新启动 RelayComb 和 Codex。"
 exit 0
fi
[[ "$aliasname" =~ '^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$' ]] || exit 1
opts=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=6)
ssh "$opts[@]" "$aliasname" 'set -e; python3 -V; if test -e RelayComb-v5.2.0; then test -f RelayComb-v5.2.0/src/monitor.py && test -f RelayComb-v5.2.0/src/index.html; else umask 077; mkdir -p RelayComb-v5.2.0/src; echo new; fi' > /dev/null
for f in monitor.py fs_harness.py fs_extra.py fs_usage.py fs_sync.py fs_ops.py fs_engineering.py fs_history.py bridge.js index.html remote_mcp.py; do
 ssh "$opts[@]" "$aliasname" "set -e; cd RelayComb-v5.2.0/src; if test -e $f; then cmp -s - $f; else set -C; cat > $f; fi" <"src/$f" || { echo "远端文件版本不同或无法写入，未覆盖。";exit 1; }
done
mkdir -p "$dir"
printf '%s\n' "$aliasname" > "$dir/ssh-host"
./relaycomb client ssh
echo "已选择远端 $aliasname。请重新启动 RelayComb 和 Codex。"
