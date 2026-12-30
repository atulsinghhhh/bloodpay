#!/bin/zsh
# Crash test for ledger_store (SPEC rule 6). Usage: tools/crashtest.sh [rounds] [seed] [workdir]
#
# Each round: start a writer on the SAME ledger file, SIGKILL it at a random moment, restart and
# check:  every command that printed a receipt before the kill is still there (retrying its key says
# "replayed" with the same id), the command that was in flight is saved or not saved as a whole and
# retrying it moves money at most once, `audit` (state + the journal read back from disk) passes.
# Every 10th round the kill lands during recovery; every 7th round also checks the lock.
# Needs: blood on PATH. Everything is seeded: the same seed repeats the same commands.
export PATH="$HOME/.blood/bin:$PATH"
ROUNDS=${1:-100}
SEED=${2:-1}
WORK=${3:-$(mktemp -d)}
ROOT=${0:A:h:h}
mkdir -p "$WORK" && cd "$ROOT" || exit 2
blood build crashwriter.main --release >/dev/null 2>&1 || { echo "build failed"; exit 2; }
mv crashwriter "$WORK/crashwriter"
CW="$WORK/crashwriter"; DB="$WORK/ledger.db"; ACK="$WORK/ack.txt"
rm -f "$DB" "$DB"-wal "$DB"-shm "$ACK" "$WORK/notes.txt"; : > "$ACK"; : > "$WORK/notes.txt"
RANDOM=$SEED
saved=0; unsaved=0; fails=0; lockok=0; reck=0

check() {   # runs the checker; appends its A/R lines to the ack file; prints summary lines
  local out; out=$("$CW" check "$DB" "$SEED" "$ACK" 2>&1); local rc=$?
  print -r -- "$out" | grep -E '^(A|R) ' >> "$ACK"
  print -r -- "$out" | grep '^#' | grep -v '^# OK' >> "$WORK/notes.txt"
  if [ $rc -ne 0 ]; then echo "FAIL round $1: checker exit $rc"; print -r -- "$out" | tail -5; fails=$((fails+1)); return 1; fi
  last_ok=$(print -r -- "$out" | grep '^# OK')
  return 0
}
next_i() { awk '/^(A|R) /{i=$2} END{print (i==""?0:i+1)}' "$ACK"; }

for r in $(seq 1 $ROUNDS); do
  start=$(next_i)
  "$CW" write "$DB" "$SEED" "$start" 0 >> "$ACK" 2>/dev/null &
  wpid=$!
  ms=$(( (RANDOM % 380) + 5 ))
  if [ $((r % 10)) -eq 0 ]; then ms=$(( (RANDOM % 25) + 1 )); fi     # land inside start-up/recovery
  sleep $(printf "0.%03d" $ms)
  if [ $((r % 7)) -eq 0 ]; then
    # second writer on the same file while the first is alive: must be refused with "Locked"
    "$CW" write "$DB" "$SEED" 999999 5 > "$WORK/second.txt" 2>&1; rc2=$?
    if [ $rc2 -eq 4 ] && grep -q "Locked" "$WORK/second.txt"; then lockok=$((lockok+1)); else
      echo "FAIL round $r: second writer was not refused (exit $rc2): $(head -2 $WORK/second.txt)"; fails=$((fails+1)); fi
  fi
  kill -9 $wpid 2>/dev/null; wait $wpid 2>/dev/null
  check $r || break
done
total=$(grep -c '^A ' "$ACK")
n_saved=$(grep -c 'inflight.*saved=true' "$WORK/notes.txt")
n_unsaved=$(grep -c 'inflight.*saved=false' "$WORK/notes.txt")
echo "in-flight command at the kill: saved=$n_saved  not saved=$n_unsaved  (each retried: moved money once)"
echo "rounds=$ROUNDS seed=$SEED acked_commands=$total locks_refused=$lockok failures=$fails"
echo "$last_ok"
rm -f "$ACK.tmp"
[ $fails -eq 0 ] && echo "PASS" || echo "FAILED"
exit $fails
