#!/usr/bin/env bash
# T07 step 0: check the binary log and set the durability settings point-in-time recovery relies on.
#   bash db/evidence/t07/configure.sh
set -euo pipefail
source "$(dirname "$0")/common.sh"

step "Settings (SET PERSIST survives a restart)"
q "SET PERSIST binlog_expire_logs_seconds = 604800" >/dev/null   # keep 7 days of binlog = 7 days of PITR window
q "SET PERSIST sync_binlog = 1" >/dev/null                        # binlog flushed at every commit
q "SET PERSIST innodb_flush_log_at_trx_commit = 1" >/dev/null     # the kit used 2 for fast loading; 1 = no committed write lost on a crash
qt "SELECT @@log_bin AS log_bin, @@binlog_format AS binlog_format, @@server_id AS server_id,
           @@sync_binlog AS sync_binlog, @@innodb_flush_log_at_trx_commit AS flush_at_commit,
           @@binlog_expire_logs_seconds DIV 86400 AS binlog_days, @@gtid_mode AS gtid_mode"

if [ "$(q 'SELECT @@log_bin')" != "1" ]; then
  echo "!! The binary log is OFF. Point-in-time recovery needs it: add log_bin to mysqld.cnf and restart MySQL."
  exit 1
fi

step "Binary logs on the server"
qt "SHOW BINARY LOGS"
step "Backups folder: $BACKUP_DIR ($(df -h --output=avail "$BACKUP_DIR" | tail -1 | tr -d ' ') free)"
ls -lh "$BACKUP_DIR"/*.sql.gz 2>/dev/null || echo "(no backups yet: run backup.sh)"
