#!/bin/zsh
# Crash test for the events package. Usage: tools/eventtest.sh [rounds] [seed] [workdir]
#
# A writer receives a seeded stream of provider events through the Hub and delivers outgoing webhooks
# to a LOCAL receiver (127.0.0.1, test mode, dev policy). It is killed with SIGKILL at random moments
# (some during start-up recovery), restarted where the last acknowledged event left off (a provider
# retries what it never got an answer for), and after every kill `check` verifies:
#   1. every event the writer acknowledged is saved
#   2. effects are all-or-nothing: postings, outcomes and outbox rows agree, the audit passes
#   3. every message marked delivered reached the receiver; nothing reached it that was not committed
#   4. the rebuilt state equals an uninterrupted run of the same events (ledger digest, every payment)
# At the end everything still queued is delivered and checked again. Default is short (12 rounds);
# pass a larger number for a long run. Needs: blood, python3.
export PATH="$HOME/.blood/bin:$PATH"
ROUNDS=${1:-12}
SEED=${2:-1}
WORK=${3:-$(mktemp -d)}
ROOT=${0:A:h:h}
PORT=$(( 20000 + RANDOM % 20000 ))
mkdir -p "$WORK" && cd "$ROOT" || exit 2
blood build eventwriter.main --release >/dev/null 2>&1 || { echo "build failed"; exit 2; }
mv eventwriter "$WORK/eventwriter"
EW="$WORK/eventwriter"; DB="$WORK/events.db"; ACK="$WORK/ack.txt"; LOG="$WORK/receiver.log"
rm -f "$DB" "$DB"-wal "$DB"-shm "$ACK" "$LOG"; : > "$ACK"; : > "$LOG"
python3 tools/eventreceiver.py $PORT "$LOG" "whsec_crashtest_0123456789" &
RPID=$!
trap 'kill $RPID 2>/dev/null' EXIT
sleep 0.5
RANDOM=$SEED
fails=0; lockok=0; killed_in_start=0

check() {
  rm -f "$WORK/ref.db" "$WORK/ref.db"-wal "$WORK/ref.db"-shm
  local out; out=$("$EW" check "$DB" "$ACK" "$LOG" "$WORK/ref.db" 2>&1); local rc=$?
  if [ $rc -ne 0 ]; then echo "FAIL round $1: checker exit $rc"; print -r -- "$out" | tail -8; fails=$((fails+1)); return 1; fi
  last_ok=$(print -r -- "$out" | grep -E '^# (SUMMARY|OK)' | tr '\n' ' ')
  return 0
}
next_i() { awk '/^A /{i=$2} END{print (i==""?0:i+1)}' "$ACK"; }
# a provider that never got an answer sends the event again: start a few events before the last ack
restart_at() { local n=$(next_i); if [ $n -gt 4 ]; then echo $((n-4)); else echo 0; fi }

for r in $(seq 1 $ROUNDS); do
  start=$(restart_at)
  "$EW" write "$DB" $PORT $start 0 >> "$ACK" 2>/dev/null &
  wpid=$!
  ms=$(( (RANDOM % 700) + 150 ))
  if [ $((r % 4)) -eq 0 ]; then ms=$(( (RANDOM % 60) + 5 )); killed_in_start=$((killed_in_start+1)); fi   # inside start-up/recovery
  sleep $(printf "0.%03d" $ms)
  if [ $((r % 5)) -eq 0 ]; then
    "$EW" write "$DB" $PORT 999999 5 > "$WORK/second.txt" 2>&1; rc2=$?
    if [ $rc2 -eq 4 ] && grep -q "Locked" "$WORK/second.txt"; then lockok=$((lockok+1)); else
      echo "FAIL round $r: second writer was not refused (exit $rc2): $(head -2 $WORK/second.txt)"; fails=$((fails+1)); fi
  fi
  kill -9 $wpid 2>/dev/null; wait $wpid 2>/dev/null
  check $r || break
done
# finish: deliver everything still queued, then check that all of it arrived
"$EW" flush "$DB" $PORT > "$WORK/flush.txt" 2>&1
check final
flush_line=$(grep '^# FLUSH' "$WORK/flush.txt")
pending=$(echo "$flush_line" | sed -n 's/.*pending=\([0-9]*\).*/\1/p')
[ "$pending" = "0" ] || { echo "FAIL: after the flush $pending messages are still queued"; fails=$((fails+1)); }
total=$(grep -c '^A ' "$ACK")
echo "rounds=$ROUNDS seed=$SEED acked_events=$total kills_during_start_up=$killed_in_start second_writers_refused=$lockok failures=$fails"
echo "$last_ok $flush_line"
[ $fails -eq 0 ] && echo "PASS" || echo "FAILED"
exit $fails
