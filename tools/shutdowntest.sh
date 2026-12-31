#!/bin/zsh
# Graceful shutdown test: SIGTERM while a request is in flight. Usage: tools/shutdowntest.sh [workdir]. Needs blood and python3.
export PATH="$HOME/.blood/bin:$PATH"
WORK=${1:-$(mktemp -d)}; ROOT=${0:A:h:h}; cd "$ROOT" || exit 2; mkdir -p "$WORK"
blood build bloodpay.main --release >/dev/null 2>&1 || { echo "build failed"; exit 2; }
mv bloodpay "$WORK/bloodpay"
python3 tools/shutdowntest.py "$WORK/bloodpay" "$WORK"
