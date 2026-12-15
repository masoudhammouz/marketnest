#!/usr/bin/env bash
# T07: measure the RTO of losing the whole database: restore the newest full backup into a
# separate database and time it. Slow on the full data (about an hour); run it once, not live.
#   bash db/evidence/t07/restore-full.sh
set -euo pipefail
source "$(dirname "$0")/common.sh"
dump="${1:-$(latest_backup)}"
[ -f "$dump" ] || { echo "No backup in $BACKUP_DIR"; exit 1; }
target="${DB}_restore"
step "Restore $(basename "$dump") into $target"
q "DROP DATABASE IF EXISTS $target; CREATE DATABASE $target"
start=$(date +%s)
{ echo "SET sql_log_bin=0;"; zcat "$dump"; } | $MYSQL "$target"
secs=$(( $(date +%s) - start ))
qt "SELECT 'orders' AS t, COUNT(*) AS n FROM $target.orders UNION ALL SELECT 'events', COUNT(*) FROM $target.events"
echo "$(date '+%F %T')  full restore of $(basename "$dump"): ${secs}s ($(( secs / 60 )) min)" | tee -a "$T07_DIR/restore-runs.txt"
echo "Drop it when done:  mysql ... -e 'DROP DATABASE $target'"
