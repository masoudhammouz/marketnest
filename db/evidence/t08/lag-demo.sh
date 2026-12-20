#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh" "$@"

run_id=$(pquery "SELECT REPLACE(UUID(),'-','')")
[[ "$run_id" =~ ^[a-f0-9]{32}$ ]]
log=$(mktemp)
delay_changed=0
cleanup() {
  local code=$?
  trap - EXIT
  if [ "$delay_changed" = 1 ]; then
    rquery 'STOP REPLICA SQL_THREAD; CHANGE REPLICATION SOURCE TO SOURCE_DELAY=0; START REPLICA SQL_THREAD;' || code=1
  fi
  pquery "DELETE FROM \`$DEMO_DB\`.t08_lag_events WHERE run_id='$run_id'" || code=1
  wait_gtid || code=1
  if [ "$code" -eq 0 ]; then
    cp "$log" "$T08_DIR/results-$SOURCE_DB.txt"
  fi
  rm -f "$log"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
say() { printf '%s\n' "$*" | tee -a "$log"; }
query="SELECT COUNT(*) FROM \`$DEMO_DB\`.t08_lag_events WHERE run_id='$run_id'"
sample() {
  local p r st lag remaining
  p=$(pquery "$query")
  r=$(rquery "$query")
  st=$(replica_status)
  lag=$(awk -F ': ' '/^[[:space:]]*Seconds_Behind_Source:/ {print $2}' <<< "$st")
  remaining=$(awk -F ': ' '/^[[:space:]]*SQL_Remaining_Delay:/ {print $2}' <<< "$st")
  say "$(date -u '+%H:%M:%S') | primary=$p | replica=$r | row_backlog=$((p-r)) | Seconds_Behind_Source=$lag | SQL_Remaining_Delay=${remaining:-NULL}"
  if (( p-r > peak )); then peak=$((p-r)); fi
}

wait_gtid
say "T08 $SOURCE_DB — $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
say "Runtime: ${T08_RUN_CONTEXT:-Docker Compose primary and replica}"
peak=0
sample
# A controlled five-second SQL apply delay makes the demonstration visible on fast hardware.
# IO stays active and receives real GTIDs while SQL applies them later.
delay_changed=1
rquery 'STOP REPLICA SQL_THREAD; CHANGE REPLICATION SOURCE TO SOURCE_DELAY=5; START REPLICA SQL_THREAD;'
for ((batch=0; batch<6; batch++)); do
  values=()
  for ((i=1; i<=100; i++)); do values+=("('$run_id',$((batch*100+i)),'T08 replication demo')"); done
  tuples=$(IFS=,; echo "${values[*]}")
  pquery "INSERT INTO \`$DEMO_DB\`.t08_lag_events VALUES $tuples"
  sample
  sleep 1
done
say '=== Remove the artificial delay and wait for the last primary GTID'
rquery 'STOP REPLICA SQL_THREAD; CHANGE REPLICATION SOURCE TO SOURCE_DELAY=0; START REPLICA SQL_THREAD;'
delay_changed=0
wait_gtid
for ((i=0; i<20; i++)); do
  status=$(replica_status)
  if grep -q 'Seconds_Behind_Source: 0' <<< "$status"; then break; fi
  sleep 1
done
sample
[ "$peak" -gt 0 ]
[ "$(pquery "$query")" = 600 ]
[ "$(rquery "$query")" = 600 ]
grep -q 'Seconds_Behind_Source: 0' <<< "$status"
assert_replication
say "Peak row backlog: $peak; final counts: 600 / 600; lag returned to 0."
say '=== Attempt an INSERT on the read-only replica as root'
if result=$(replica -e "INSERT INTO \`$DEMO_DB\`.t08_lag_events VALUES ('$run_id',601,'must be refused')" 2>&1); then
  echo 'FAIL: replica unexpectedly accepted a write.' >&2
  exit 1
fi
say "$result"
grep -q 'ERROR 1290' <<< "$result"
status_fields | tee -a "$log"
say 'PASS: real replication backlog, catch-up to zero, and replica write refused.'
