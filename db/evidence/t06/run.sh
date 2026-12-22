#!/usr/bin/env bash
# T06 evidence: the partitioned events table, partition pruning, cross-partition queries and
# partition maintenance. Reads only, except a small demo table zz_t06_demo it creates and drops.
#   bash db/evidence/t06/run.sh full      → db/evidence/t06/results-shopdb_full.md (~2–4 min)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh" "${1:-}"
OUT="$T06_DIR/results-$DB.md"
NOW="2026-09-13 00:00:00"   # the kit's "today"
CAP="/*+ MAX_EXECUTION_TIME(120000) */"
raw() { $MYSQL -N -B -r -e "$1"; }   # raw: keeps the line breaks of EXPLAIN ANALYZE
explain_block() {  # $1 title, $2 sql: EXPLAIN (which partitions) + EXPLAIN ANALYZE (real time)
  echo "### $1"; echo; echo '```sql'; echo "$2"; echo '```'; echo
  echo 'EXPLAIN (the `partitions` column lists every partition the query will open):'; echo; echo '```'
  $MYSQL -B -e "EXPLAIN $2" | awk -F'\t' '{ n = (NR == 1) ? "partitions read" : ($4 == "NULL" ? "not partitioned" : split($4, a, ",") " of " total);
    printf "%-10s | %-18s | %-6s | %-28s | %8s | %s\n", $3, n, $5, $7, $10, $12;
    if (NR > 1 && $4 != "NULL") printf "%-10s   %s\n", "", $4 }' total="$NPARTS"
  echo '```'; echo; echo 'EXPLAIN ANALYZE:'; echo; echo '```'
  raw "EXPLAIN ANALYZE $2" 2>&1 | sed "s#$CAP ##" | cut -c1-400
  echo '```'; echo
}

is_partitioned || { echo "events is not partitioned yet: run bash db/evidence/t06/partition.sh $1 first" >&2; exit 1; }
STORE=$(q "SELECT store_id FROM events WHERE id >= (SELECT FLOOR(MAX(id) * 0.6) FROM events) ORDER BY id LIMIT 1")
SESSION=$(q "SELECT session_id FROM events WHERE id >= (SELECT FLOOR(MAX(id) * 0.6) FROM events) ORDER BY id LIMIT 1")
PRODUCT=$(q "SELECT product_id FROM events WHERE id >= (SELECT FLOOR(MAX(id) * 0.6) FROM events) AND event_type = 'product_view' AND product_id IS NOT NULL ORDER BY id LIMIT 1")
HAS_OLD=$(q "SHOW TABLES LIKE 'events_old'")
NPARTS=$(q "SELECT COUNT(*) FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events'")
echo "Writing $OUT ..."

{
echo "# T06: partitioning \`events\` on \`$DB\`"; echo
echo "- run: $(date -u +%FT%TZ), MySQL $(q 'SELECT VERSION()')"
echo '- built by `db/evidence/t06/partition.sh` (chunked copy + atomic swap), layout as in `db/migrations/008_t06_partition_events.sql`'
echo "- reproduce: \`bash db/evidence/t06/run.sh ${1}\`; parameter values picked from the data: store $STORE, session \`$SESSION\`, product $PRODUCT"
echo

echo '## 1. The table'; echo
echo 'Key: `occurred_at`, `RANGE COLUMNS`, one partition per month, plus `pmax` for anything later.'
echo 'The primary key became `(id, occurred_at)` because MySQL requires every unique key to contain the partitioning column.'; echo
echo '```'; raw "SHOW CREATE TABLE events" | cut -f2 | sed -n '1,/PARTITION BY/p' | sed '$d'
raw "SELECT CONCAT('PARTITION BY RANGE COLUMNS(occurred_at): ', COUNT(*), ' partitions, ', MIN(partition_name), ' ... ', MAX(IF(partition_name = 'pmax', NULL, partition_name)), ', pmax')
     FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events'"
echo '```'; echo
q "ANALYZE TABLE events" > /dev/null
echo 'Rows per partition (InnoDB estimates after `ANALYZE TABLE`):'; echo; echo '```'
qt "SELECT partition_name, table_rows, ROUND(data_length/1048576) AS data_mb, ROUND(index_length/1048576) AS index_mb
    FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events' ORDER BY partition_ordinal_position"
echo '```'; echo

echo '## 2. Partition pruning: queries that carry the key read only their months'; echo
explain_block "One store's event counts, last 7 days (T01 #3)" \
  "SELECT $CAP event_type, COUNT(*) FROM events WHERE store_id = $STORE AND occurred_at >= DATE_SUB('$NOW', INTERVAL 7 DAY) GROUP BY event_type"
explain_block "Platform-wide events of August 2026 (monthly report, no store filter, no index on occurred_at alone)" \
  "SELECT $CAP event_type, COUNT(*) FROM events WHERE occurred_at >= '2026-08-01' AND occurred_at < '2026-09-01' GROUP BY event_type"
if [ -n "$HAS_OLD" ]; then
  explain_block "The same August report on events_old (the unpartitioned original, kept until it is dropped)" \
    "SELECT $CAP event_type, COUNT(*) FROM events_old WHERE occurred_at >= '2026-08-01' AND occurred_at < '2026-09-01' GROUP BY event_type"
fi
explain_block "Same month written with a function on the column: pruning is lost, every partition is read" \
  "SELECT $CAP event_type, COUNT(*) FROM events WHERE DATE_FORMAT(occurred_at, '%Y-%m') = '2026-08' GROUP BY event_type"
explain_block "Naming a partition directly" \
  "SELECT $CAP COUNT(*) FROM events PARTITION (p202608)"

echo '## 3. Cross-partition queries: no filter on occurred_at, so every partition is opened'; echo
echo 'These queries do not carry the partitioning key, so MySQL cannot prune. They stay fast only because of'
echo 'the T02 indexes, which are local: one small B-tree per partition, probed once each.'; echo
explain_block "Events of one session (T01 #1)" \
  "SELECT $CAP id, event_type, product_id, occurred_at FROM events WHERE session_id = '$SESSION' ORDER BY occurred_at"
explain_block "Distinct sessions that viewed a product (T01 #4)" \
  "SELECT $CAP COUNT(DISTINCT session_id) FROM events WHERE product_id = $PRODUCT AND event_type = 'product_view'"

echo '## 4. Maintenance: archive a month, add a month'; echo
echo 'On a demo table `zz_t06_demo` with the same layout (the real events rows are not touched).'; echo
# The first two full months (an almost empty first month would make the comparison meaningless).
read -r FIRST_P SECOND_P <<< "$(q "SELECT p.partition_name, n.partition_name FROM information_schema.partitions p
  JOIN information_schema.partitions n ON n.table_schema = p.table_schema AND n.table_name = p.table_name
   AND n.partition_ordinal_position = p.partition_ordinal_position + 1
  WHERE p.table_schema = DATABASE() AND p.table_name = 'events' AND p.table_rows >= 20000 AND n.table_rows >= 20000
  ORDER BY p.partition_ordinal_position LIMIT 1")"
SECOND_START=$(q "SELECT REPLACE(partition_description, '''', '') FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events' AND partition_name = '$FIRST_P'")
NOLOG="SET SESSION sql_log_bin = 0;"
q "$NOLOG DROP TABLE IF EXISTS zz_t06_demo; CREATE TABLE zz_t06_demo LIKE events;
   INSERT INTO zz_t06_demo SELECT * FROM events PARTITION ($FIRST_P) LIMIT 200000;
   INSERT INTO zz_t06_demo SELECT * FROM events PARTITION ($SECOND_P) LIMIT 200000;"
echo '```'
qt "SELECT partition_name, table_rows FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'zz_t06_demo' AND partition_name IN ('$FIRST_P', '$SECOND_P')"
T0=$(date +%s%N); q "$NOLOG DELETE FROM zz_t06_demo WHERE occurred_at < '$SECOND_START'"; T1=$(date +%s%N)
echo "DELETE FROM zz_t06_demo WHERE occurred_at < '$SECOND_START'      -- archive $FIRST_P row by row: $(( (T1 - T0) / 1000000 )) ms"
T0=$(date +%s%N); q "$NOLOG ALTER TABLE zz_t06_demo DROP PARTITION $SECOND_P"; T1=$(date +%s%N)
echo "ALTER TABLE zz_t06_demo DROP PARTITION $SECOND_P               -- archive $SECOND_P as a whole: $(( (T1 - T0) / 1000000 )) ms"
LAST_P=$(q "SELECT partition_name FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'zz_t06_demo' AND partition_name <> 'pmax' ORDER BY partition_ordinal_position DESC LIMIT 1")
NEXT=$(q "SELECT DATE_FORMAT(STR_TO_DATE(CONCAT(SUBSTRING('$LAST_P', 2), '01'), '%Y%m%d') + INTERVAL 1 MONTH, '%Y%m')")
NEXT_END=$(q "SELECT STR_TO_DATE(CONCAT('$NEXT', '01'), '%Y%m%d') + INTERVAL 1 MONTH")
T0=$(date +%s%N); q "$NOLOG ALTER TABLE zz_t06_demo REORGANIZE PARTITION pmax INTO (PARTITION p$NEXT VALUES LESS THAN ('$NEXT_END'), PARTITION pmax VALUES LESS THAN (MAXVALUE))"; T1=$(date +%s%N)
echo "ALTER TABLE zz_t06_demo REORGANIZE PARTITION pmax INTO (p$NEXT, pmax)  -- add next month: $(( (T1 - T0) / 1000000 )) ms"
echo "partitions now: $(q "SELECT COUNT(*) FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'zz_t06_demo'"), last month p$NEXT"
q "$NOLOG DROP TABLE zz_t06_demo"
echo '```'; echo
echo 'DROP PARTITION removes a month as a whole file (metadata + one tablespace), so its time does not grow with the number of rows;'
echo 'DELETE has to find, lock, undo-log and purge every row and every index entry. The same REORGANIZE of the empty `pmax` is how'
echo 'the real table gets next month before it starts.'
} > "$OUT"
echo "Done: $OUT"
