#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh" "$@"

echo '=== Start the isolated Docker primary and replica'
compose up -d mysql-primary mysql-replica
for role in primary replica; do
  for ((i=0; i<90; i++)); do
    if "$role" -NB -e 'SELECT 1' >/dev/null 2>&1; then break; fi
    sleep 2
  done
  "$role" -NB -e 'SELECT VERSION(), @@server_id, @@gtid_mode, @@binlog_format'
done

# The image initializes its root account on first boot with read_only only. Enable the
# stronger flag after initialization and persist it for subsequent container restarts.
rquery 'SET PERSIST super_read_only=ON; SET PERSIST read_only=ON;'
status=$(replica_status)
host=$(awk -F ': ' '/^[[:space:]]*Source_Host:/ {print $2}' <<< "$status")
if [ -n "$host" ] && [ "$host" != mysql-primary ]; then
  echo "Replica already follows $host. Use a fresh dedicated T08 replica volume." >&2
  exit 1
fi
if [ -z "$host" ]; then
  pquery "CREATE USER IF NOT EXISTS 't08_repl'@'%' IDENTIFIED BY 't08-replication-demo'; GRANT REPLICATION SLAVE ON *.* TO 't08_repl'@'%';"
  rquery "CHANGE REPLICATION SOURCE TO SOURCE_HOST='mysql-primary', SOURCE_PORT=3306, SOURCE_USER='t08_repl', SOURCE_PASSWORD='t08-replication-demo', SOURCE_AUTO_POSITION=1, GET_SOURCE_PUBLIC_KEY=1; START REPLICA;"
else
  if ! grep -Eq 'Replica_IO_Running: (Yes|Connecting)' <<< "$status"; then rquery 'START REPLICA IO_THREAD'; fi
  if ! grep -q 'Replica_SQL_Running: Yes' <<< "$status"; then rquery 'START REPLICA SQL_THREAD'; fi
fi
wait_gtid

echo "=== Seed $DEMO_DB from $SOURCE_DB (one store, up to 1000 orders)"
if [ "$(pquery "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$DEMO_DB' AND table_name='t08_seed_meta'")" -eq 0 ]; then
  # All source reads are bounded by store ID and the selected order range. No WSL DDL/writes.
  read -r store tenant <<< "$(source_sql -NB -e 'SELECT s.id,s.tenant_id FROM stores s WHERE EXISTS (SELECT 1 FROM orders o WHERE o.store_id=s.id) ORDER BY s.id LIMIT 1')"
  [[ "$store" =~ ^[0-9]+$ && "$tenant" =~ ^[0-9]+$ ]]
  cutoff=$(source_sql -NB -e "SELECT MAX(id) FROM (SELECT id FROM orders WHERE store_id=$store ORDER BY id LIMIT 1000) chosen")
  [[ "$cutoff" =~ ^[0-9]+$ ]]
  where="store_id=$store AND id<=$cutoff"
  # A pre-existing incomplete database is explicitly rejected rather than overwritten.
  pquery "CREATE DATABASE \`$DEMO_DB\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
  created=1
  trap 'if [ "${created:-0}" = 1 ]; then pquery "DROP DATABASE \`$DEMO_DB\`"; fi' EXIT
  source_dump --no-data --skip-add-drop-table "$SOURCE_DB" tenants stores products customers orders | primary "$DEMO_DB"
  source_dump --no-create-info "$SOURCE_DB" tenants --where="id=$tenant" | primary "$DEMO_DB"
  source_dump --no-create-info "$SOURCE_DB" stores --where="id=$store" | primary "$DEMO_DB"
  source_dump --no-create-info "$SOURCE_DB" products --where="store_id=$store" | primary "$DEMO_DB"
  source_dump --no-create-info "$SOURCE_DB" customers --where="store_id=$store AND id IN (SELECT customer_id FROM orders WHERE $where)" | primary "$DEMO_DB"
  source_dump --no-create-info "$SOURCE_DB" orders --where="$where" | primary "$DEMO_DB"
  pquery "CREATE TABLE \`$DEMO_DB\`.t08_lag_events (run_id CHAR(32) NOT NULL, seq INT NOT NULL, payload VARCHAR(255) NOT NULL, PRIMARY KEY(run_id,seq)) ENGINE=InnoDB;
          CREATE TABLE \`$DEMO_DB\`.t08_seed_meta (source_store INT PRIMARY KEY, order_cutoff BIGINT NOT NULL) ENGINE=InnoDB;
          INSERT INTO \`$DEMO_DB\`.t08_seed_meta VALUES ($store,$cutoff)"
  created=0
fi

wait_gtid
counts="SELECT 'tenants' AS table_name,COUNT(*) AS rows_in_slice FROM \`$DEMO_DB\`.tenants UNION ALL SELECT 'stores',COUNT(*) FROM \`$DEMO_DB\`.stores UNION ALL SELECT 'products',COUNT(*) FROM \`$DEMO_DB\`.products UNION ALL SELECT 'customers',COUNT(*) FROM \`$DEMO_DB\`.customers UNION ALL SELECT 'orders',COUNT(*) FROM \`$DEMO_DB\`.orders"
p=$(pquery "$counts")
r=$(rquery "$counts")
[ "$p" = "$r" ]
assert_replication
primary --table -e "$counts"
status_fields
echo 'PASS: seed counts match on primary and read-only replica.'
