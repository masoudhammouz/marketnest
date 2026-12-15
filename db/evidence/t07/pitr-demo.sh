#!/usr/bin/env bash
# T07: a real mistake, fixed by point-in-time recovery (PITR). Safe to run again and again.
#
# The story (what the video shows):
#   1. last night's full backup exists (backup.sh)
#   2. after it, a merchant legitimately edits 3 prices          <- must survive the recovery
#   3. then someone runs  UPDATE products SET price = 0 WHERE store_id = 1  (forgot the id)
#   4. we find the mistake in the binary log
#   5. restore products from the backup into a side database, replay the binlog from the backup's
#      position up to just before the mistake, and copy the good prices back
#   6. result: the mistake is gone, the 3 legitimate edits are kept (nothing lost: RPO = 0)
#
#   bash db/evidence/t07/pitr-demo.sh              uses the newest backup in ~/backups
#   bash db/evidence/t07/pitr-demo.sh FILE.sql.gz  uses that one
set -euo pipefail
source "$(dirname "$0")/common.sh"
PITR_DB="${DB}_pitr"
STORE=1
log="$T07_DIR/pitr-result.txt"
: > "$log"
say() { echo "$*" | tee -a "$log"; }

dump="${1:-$(latest_backup)}"
[ -n "$dump" ] && [ -f "$dump" ] || { echo "No backup in $BACKUP_DIR: run backup.sh first."; exit 1; }
read -r bfile bpos <<< "$(backup_coords "$dump")"
say "PITR drill on $DB, $(date '+%F %T')"
say "backup: $(basename "$dump"), taken at binlog $bfile:$bpos"

step "1. Store $STORE before anything happens"
qt "SELECT COUNT(*) AS products, ROUND(SUM(price),2) AS total_price, MIN(price) AS min_price
    FROM $DB.products WHERE store_id = $STORE"
before_sum=$(q "SELECT ROUND(SUM(price),2) FROM $DB.products WHERE store_id = $STORE")

step "2. A merchant edits 3 prices AFTER the backup (legitimate, must be kept)"
ids=$(q "SELECT GROUP_CONCAT(id ORDER BY id) FROM (SELECT id FROM $DB.products WHERE store_id = $STORE ORDER BY id LIMIT 3) t")
q "UPDATE $DB.products SET price = price + 1.00 WHERE id IN ($ids)"
qt "SELECT id, title, price FROM $DB.products WHERE id IN ($ids)"
good_sum=$(q "SELECT ROUND(SUM(price),2) FROM $DB.products WHERE store_id = $STORE")
say "after the 3 legitimate edits: total price of store $STORE = $good_sum (was $before_sum)"

# Safety net for the drill only (not part of the recovery): if this script stops halfway,
# the trap puts store 1's prices back so the demo never leaves the real table broken.
q "SET sql_log_bin=0; DROP TABLE IF EXISTS $DB.zz_pitr_safety;
   CREATE TABLE $DB.zz_pitr_safety AS SELECT id, price FROM $DB.products WHERE store_id = $STORE"
undo() {
  echo "!! the drill stopped early: putting store $STORE's prices back from the safety copy"
  q "SET sql_log_bin=0; UPDATE $DB.products p JOIN $DB.zz_pitr_safety s ON s.id = p.id SET p.price = s.price;
     UPDATE $DB.products SET price = price - 1.00 WHERE id IN ($ids); DROP TABLE $DB.zz_pitr_safety"
}
damaged=0
trap 'if [ "$damaged" = 1 ]; then undo; fi; rm -f "$T07_CNF"' EXIT

step "3. The mistake: an UPDATE without its WHERE id = ..."
read -r sfile spos _ <<< "$(binlog_now)"
mistake_time=$(date '+%F %T')
echo "mysql> UPDATE products SET price = 0 WHERE store_id = $STORE;"
damaged=1
q "UPDATE $DB.products SET price = 0 WHERE store_id = $STORE"
qt "SELECT COUNT(*) AS products, SUM(price = 0) AS priced_zero, ROUND(SUM(price),2) AS total_price
    FROM $DB.products WHERE store_id = $STORE"
say "mistake at $mistake_time: every product of store $STORE now costs 0"

step "4. Find the mistake in the binary log"
echo "Searching $sfile from position $spos for the UPDATE on products:"
pcol=$(q "SELECT ORDINAL_POSITION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$DB' AND TABLE_NAME='products' AND COLUMN_NAME='price'")
decoded=$(mysqlbinlog --defaults-extra-file="$T07_CNF" --read-from-remote-server --base64-output=DECODE-ROWS -v \
  --start-position="$spos" "$sfile" 2>/dev/null || true)
echo "$decoded" | grep -E "^BEGIN|Table_map: .*products|Update_rows" | head -3 || true
echo "first changed row as the binlog recorded it (@1 = id, @$pcol = price, before -> after):"
echo "$decoded" | awk -v p="@$pcol=" 'index($0,"### UPDATE")==1 && !n{n=1; print; next}
  n && /^### (WHERE|SET)/{print} n && (index($0,"###   @1=")==1 || index($0,"###   " p)==1){print; c++} c==4{exit}' || true
say "the mistake starts at $sfile:$spos -> replay must stop there"

step "5a. Restore the products table from the backup into $PITR_DB"
t0=$(date +%s)
q "SET sql_log_bin=0; DROP DATABASE IF EXISTS $PITR_DB; CREATE DATABASE $PITR_DB"   # kept out of the binlog
{ echo "SET FOREIGN_KEY_CHECKS=0; SET sql_log_bin=0;"
  zcat "$dump" | awk '/^-- Table structure for table `products`/{on=1}
                      on && /^-- (Table structure for table|Temporary view structure|Final view structure|Dumping routines|Dumping events)/ && !/`products`/{on=0}
                      on{print}'
} | $MYSQL "$PITR_DB"
t_restore=$(( $(date +%s) - t0 ))
qt "SELECT COUNT(*) AS products, ROUND(SUM(price),2) AS total_price FROM $PITR_DB.products WHERE store_id = $STORE"
say "restored products from the backup in ${t_restore}s (this is last night's state: the 3 edits are not in it yet)"

step "5b. Replay the binary log from $bfile:$bpos up to $sfile:$spos (just before the mistake)"
t1=$(date +%s)
files=$(q "SHOW BINARY LOGS" | awk -v a="$bfile" -v b="$sfile" '$1==a{on=1} on{print $1} $1==b{exit}')
# shellcheck disable=SC2086
{ echo "SET FOREIGN_KEY_CHECKS=0; SET sql_log_bin=0;"
  mysqlbinlog --defaults-extra-file="$T07_CNF" --read-from-remote-server --skip-gtids \
    --start-position="$bpos" --stop-position="$spos" \
    --rewrite-db="$DB->$PITR_DB" --database="$PITR_DB" $files 2>/dev/null
} | $MYSQL --force "$PITR_DB" 2> "$BACKUP_DIR/pitr-replay-errors.txt" || true
t_replay=$(( $(date +%s) - t1 ))
skipped=$(grep -c "ERROR" "$BACKUP_DIR/pitr-replay-errors.txt" || true)
qt "SELECT id, price FROM $PITR_DB.products WHERE id IN ($ids)"
say "replayed the binlog in ${t_replay}s (${skipped} events on tables not restored were skipped)"

step "5c. Copy the good prices back into $DB (only the damaged rows)"
t2=$(date +%s)
q "UPDATE $DB.products p JOIN $PITR_DB.products r ON r.id = p.id
   SET p.price = r.price WHERE p.store_id = $STORE AND p.price <> r.price"
t_fix=$(( $(date +%s) - t2 ))

step "6. Result"
qt "SELECT COUNT(*) AS products, SUM(price = 0) AS priced_zero, ROUND(SUM(price),2) AS total_price
    FROM $DB.products WHERE store_id = $STORE"
qt "SELECT id, title, price FROM $DB.products WHERE id IN ($ids)"
after_sum=$(q "SELECT ROUND(SUM(price),2) FROM $DB.products WHERE store_id = $STORE")
total=$(( t_restore + t_replay + t_fix ))
if [ "$after_sum" = "$good_sum" ]; then
  say "RECOVERED: total price $after_sum = the value just before the mistake; the 3 edits made after the backup are kept."
  say "RPO = 0 (no committed change lost). Time to recover this table: ${total}s (restore ${t_restore}s + replay ${t_replay}s + fix ${t_fix}s)."
else
  say "!! total price $after_sum, expected $good_sum"
  exit 1   # the EXIT trap puts the prices back
fi

# put the 3 demo edits back so the drill can be run again on the same data
damaged=0
q "UPDATE $DB.products SET price = price - 1.00 WHERE id IN ($ids); SET sql_log_bin=0; DROP TABLE $DB.zz_pitr_safety"
