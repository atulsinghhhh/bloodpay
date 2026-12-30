#!/bin/zsh
# Crash test for the server: kill -9 it at random moments while a client creates payments, restart, and check
# that every payment exists exactly once at the provider and in the ledger. Usage: tools/servertest.sh [kills] [seed] [workdir]
# Takes about a minute (recovery retries with backoff). Needs blood and python3.
export PATH="$HOME/.blood/bin:$PATH"
KILLS=${1:-5}; SEED=${2:-1}; WORK=${3:-$(mktemp -d)}
ROOT=${0:A:h:h}; cd "$ROOT" || exit 2
mkdir -p "$WORK"
blood build bloodpay.main --release >/dev/null 2>&1 || { echo "build failed"; exit 2; }
mv bloodpay "$WORK/bloodpay"
python3 tools/servertest.py "$WORK/bloodpay" "$WORK" "$KILLS" "$SEED"
