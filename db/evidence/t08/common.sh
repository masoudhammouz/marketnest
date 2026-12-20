# Shared T08 helpers. Source from a script with lab|full as its first argument.
case "${1:-}" in
  lab) SOURCE_DB=shopdb ;;
  full) SOURCE_DB=shopdb_full ;;
  *) echo 'Usage: bash db/evidence/t08/<script>.sh lab|full' >&2; exit 2 ;;
esac
DEMO_DB="${SOURCE_DB}_t08"
T08_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$T08_DIR/../../.." && pwd)"
cd "$ROOT"

compose() { docker compose --profile replica "$@"; }
primary() { compose exec -T -e MYSQL_PWD=primary mysql-primary mysql --protocol=TCP -h 127.0.0.1 -uroot "$@"; }
replica() { compose exec -T -e MYSQL_PWD=replica mysql-replica mysql --protocol=TCP -h 127.0.0.1 -uroot "$@"; }
pquery() { primary -NB -e "$1"; }
rquery() { replica -NB -e "$1"; }
source_sql() {
  MYSQL_PWD="${DB102_PASSWORD-db102}" mysql --protocol=TCP -h "${DB102_HOST:-127.0.0.1}" -P "${DB102_PORT:-3306}" -u "${DB102_USER:-db102}" "$SOURCE_DB" "$@"
}
source_dump() {
  MYSQL_PWD="${DB102_PASSWORD-db102}" mysqldump --protocol=TCP -h "${DB102_HOST:-127.0.0.1}" -P "${DB102_PORT:-3306}" -u "${DB102_USER:-db102}" \
    --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-triggers --skip-add-locks --skip-disable-keys "$@"
}
replica_status() { replica -e 'SHOW REPLICA STATUS\G'; }
status_fields() {
  replica_status | awk '/^[[:space:]]*(Source_Host|Source_Server_Id|Replica_IO_Running|Replica_SQL_Running|Seconds_Behind_Source|Retrieved_Gtid_Set|Executed_Gtid_Set|Auto_Position|SQL_Delay|SQL_Remaining_Delay|Last_IO_Error|Last_SQL_Error):/ {sub(/[[:space:]]+$/, ""); print}'
}
assert_replication() {
  local status
  status=$(replica_status)
  grep -q 'Replica_IO_Running: Yes' <<< "$status" &&
    grep -q 'Replica_SQL_Running: Yes' <<< "$status" &&
    grep -q 'Auto_Position: 1' <<< "$status" &&
    [ "$(rquery 'SELECT @@global.super_read_only')" = 1 ]
}
wait_gtid() {
  local gtid
  gtid=$(pquery 'SELECT @@GLOBAL.gtid_executed')
  [ "$(rquery "SELECT WAIT_FOR_EXECUTED_GTID_SET('$gtid', 90)")" = 0 ] || { echo 'Replica did not catch up in 90 seconds.' >&2; return 1; }
}
