#!/bin/zsh
set -eu
cd "${0:A:h}"
echo "RelayComb · 仅限本机访问。按 Control-C 退出。"
for py in /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
  if [[ -x "$py" ]]; then exec "$py" -I -B src/monitor.py; fi
done
echo "需要 Python 3"
