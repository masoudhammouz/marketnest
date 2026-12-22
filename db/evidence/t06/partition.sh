#!/usr/bin/env bash
# T06: turn `events` into a table partitioned by month, safely, on a big database.
#   bash db/evidence/t06/partition.sh full      (~30–60 min on 44M rows; progress is printed)
# What it does, in order:
#   1. builds events_p: same columns, PRIMARY KEY (id, occurred_at), one partition per month
#      (the same layout as db/migrations/008_t06_partition_events.sql), secondary indexes left out
#   2. copies events into it in chunks of ids (each chunk is its own short transaction)
#   3. adds the secondary indexes (the T02 ones) once the rows are in: faster than keeping them
#      up to date row by row during the copy
#   4. copies any row written meanwhile, checks that both tables hold the same rows,
#      then swaps the names in one atomic RENAME (events → events_old, events_p → events)
#   5. records migration 008 so `npm run full:migrate` does not run it again
# The original table is kept as events_old until you drop it yourself (command printed at the end).
# The copy is not written to the binary log (sql_log_bin=0): 44M rows would fill the disk with
# binlogs. So take a new full backup right after (bash db/evidence/t07/backup.sh): a schema change
# is a new starting point for point-in-time recovery.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh" "${1:-}"
LOG="$T06_DIR/partition-$DB.txt"
CHUNK="${T06_CHUNK:-250000}"
NOLOG="SET SESSION sql_log_bin = 0; SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;"

if is_partitioned; then  # checked before the log is opened, so the log of the real run is kept
  echo "events is already partitioned. Nothing to do (log of the run: $LOG)."
  q "INSERT IGNORE INTO schema_migrations (name, applied_at) VALUES ('008_t06_partition_events.sql', UTC_TIMESTAMP())"
  exit 0
fi
exec > >(tee "$LOG") 2>&1
echo "T06 partitioning of $DB.events — $(date -u +%FT%TZ)"
if [ -n "$(q "SHOW TABLES LIKE 'events_old'")" ]; then
  echo "events_old already exists (an earlier run). Drop or rename it first." >&2; exit 1
fi

step "Size of events before"
qt "SELECT table_rows AS rows_estimate, ROUND(data_length/1048576) AS data_mb, ROUND(index_length/1048576) AS index_mb
    FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'events'"
read -r FIRST LAST MAXID <<< "$(q "SELECT DATE_FORMAT(MIN(occurred_at), '%Y-%m-01'),
  DATE_FORMAT(MAX(occurred_at), '%Y-%m-01') + INTERVAL 3 MONTH, MAX(id) FROM events")"
echo "first event month $FIRST, partitions up to $LAST, max id $MAXID"

PARTS="$(q "SET SESSION group_concat_max_len = 65535, SESSION cte_max_recursion_depth = 1000;
  WITH RECURSIVE m (d) AS (SELECT CAST('$FIRST' AS DATE) UNION ALL SELECT d + INTERVAL 1 MONTH FROM m WHERE d < '$LAST')
  SELECT GROUP_CONCAT(CONCAT('PARTITION p', DATE_FORMAT(d, '%Y%m'), ' VALUES LESS THAN (''', d + INTERVAL 1 MONTH, ''')')
    ORDER BY d SEPARATOR ', ') FROM m")"
# The secondary indexes of events, as ADD / DROP clauses (T02 added three).
ADD_IDX="$(q "SET SESSION group_concat_max_len = 65535;
  SELECT GROUP_CONCAT(CONCAT(IF(non_unique = 0, 'ADD UNIQUE INDEX ', 'ADD INDEX '), index_name, ' (', cols, ')') SEPARATOR ', ')
  FROM (SELECT index_name, MAX(non_unique) AS non_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols
        FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'events' AND index_name <> 'PRIMARY'
        GROUP BY index_name) i")"
DROP_IDX="$(q "SELECT GROUP_CONCAT(DISTINCT CONCAT('DROP INDEX ', index_name) SEPARATOR ', ')
  FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'events' AND index_name <> 'PRIMARY'")"
[ "$DROP_IDX" = "NULL" ] && DROP_IDX="" && ADD_IDX=""

step "1. Create the empty partitioned table events_p"
q "$NOLOG DROP TABLE IF EXISTS events_p; CREATE TABLE events_p LIKE events;
   ALTER TABLE events_p ${DROP_IDX:+$DROP_IDX,} DROP PRIMARY KEY, ADD PRIMARY KEY (id, occurred_at)
   PARTITION BY RANGE COLUMNS (occurred_at) ($PARTS, PARTITION pmax VALUES LESS THAN (MAXVALUE))"
echo "events_p created with $(q "SELECT COUNT(*) FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events_p'") partitions"

step "2. Copy the rows in chunks of $CHUNK ids"
T0=$(now)
for ((lo = 0; lo < MAXID; lo += CHUNK)); do
  q "$NOLOG INSERT INTO events_p SELECT * FROM events WHERE id > $lo AND id <= $((lo + CHUNK))"
  done_ids=$((lo + CHUNK > MAXID ? MAXID : lo + CHUNK))
  el=$(( $(now) - T0 )); [ "$el" -lt 1 ] && el=1
  eta=$(( el * (MAXID - done_ids) / done_ids ))
  printf '  %3d%%  id %s of %s  (%d s elapsed, ~%d min left)\n' $((100 * done_ids / MAXID)) "$done_ids" "$MAXID" "$el" $((eta / 60))
done
COPY_S=$(( $(now) - T0 ))
echo "copied in $COPY_S s"

if [ -n "$ADD_IDX" ]; then
  step "3. Build the secondary indexes on events_p"
  echo "$ADD_IDX"
  T0=$(now)
  q "$NOLOG ALTER TABLE events_p $ADD_IDX, ALGORITHM = INPLACE, LOCK = NONE"
  echo "indexes built in $(( $(now) - T0 )) s"
fi

step "4. Catch up, verify, swap"
q "$NOLOG INSERT INTO events_p SELECT * FROM events WHERE id > $MAXID"
read -r C_OLD M_OLD <<< "$(q "SELECT COUNT(*), MAX(id) FROM events")"
read -r C_NEW M_NEW <<< "$(q "SELECT COUNT(*), MAX(id) FROM events_p")"
echo "events:   $C_OLD rows, max id $M_OLD"
echo "events_p: $C_NEW rows, max id $M_NEW"
if [ "$C_OLD" != "$C_NEW" ] || [ "$M_OLD" != "$M_NEW" ]; then
  echo "FAIL: the copies differ. Nothing was swapped; events is untouched (events_p can be dropped)." >&2; exit 1
fi
q "$NOLOG RENAME TABLE events TO events_old, events_p TO events"
q "CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(190) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL) ENGINE=InnoDB;
   INSERT IGNORE INTO schema_migrations (name, applied_at) VALUES ('008_t06_partition_events.sql', UTC_TIMESTAMP())"
echo "swapped: events is now partitioned; the original is events_old"

step "Rows per partition (estimates from InnoDB statistics)"
q "ANALYZE TABLE events" > /dev/null
qt "SELECT partition_name, table_rows FROM information_schema.partitions
    WHERE table_schema = DATABASE() AND table_name = 'events' ORDER BY partition_ordinal_position"
echo
echo "PASS: $C_NEW rows in the partitioned events (copy took $COPY_S s)."
echo "Next:"
echo "  1. new full backup (new PITR starting point):  bash db/evidence/t07/backup.sh"
echo "  2. when everything works, free the space:       mysql -udb102 -pdb102 -h127.0.0.1 $DB -e 'DROP TABLE events_old'"
