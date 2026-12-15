#!/usr/bin/env bash
# T07: the nightly full backup. A consistent snapshot (--single-transaction, no table locks for
# InnoDB) that records the binlog position it was taken at, so the binlog can be replayed from
# exactly there. Keeps 7 days of dumps.
#   bash db/evidence/t07/backup.sh           (cron runs it at 02:00, see install-cron.sh)
set -euo pipefail
source "$(dirname "$0")/common.sh"

ts="$(date +%Y%m%d-%H%M%S)"
out="$BACKUP_DIR/$DB-$ts.sql.gz"
step "Full backup of $DB -> $out"
start=$(date +%s)
mysqldump --defaults-extra-file="$T07_CNF" --single-transaction --quick --source-data=2 \
  --routines --triggers --events --set-gtid-purged=OFF --no-tablespaces "$DB" \
  | gzip -1 > "$out.partial"
mv "$out.partial" "$out"
secs=$(( $(date +%s) - start ))
read -r bfile bpos <<< "$(backup_coords "$out")"
size=$(du -h "$out" | cut -f1)
echo "done in ${secs}s, $size, binlog position $bfile:$bpos"

# history, kept in the repo as evidence of the schedule running
echo "$(date '+%F %T')  $DB  ${secs}s  $size  $bfile:$bpos  $(basename "$out")" >> "$T07_DIR/backup-runs.txt"

# retention: dumps older than 7 days go (the binlog is kept 7 days too)
find "$BACKUP_DIR" -name "$DB-*.sql.gz" -mtime +7 -print -delete
