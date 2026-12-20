#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh" "$@"
log=$(mktemp)
trap 'rm -f "$log"' EXIT
{
  echo "=== $DEMO_DB replication status — $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  echo "Runtime: ${T08_RUN_CONTEXT:-Docker Compose primary and replica}"
  status_fields
  assert_replication
  primary --table -e 'SELECT @@server_id AS server_id, @@gtid_mode AS gtid, @@global.read_only AS read_only'
  replica --table -e 'SELECT @@server_id AS server_id, @@gtid_mode AS gtid, @@global.super_read_only AS super_read_only'
  echo 'Primary seed counts:'
  counts="SELECT 'tenants' AS table_name,COUNT(*) AS rows_in_slice FROM \`$DEMO_DB\`.tenants UNION ALL SELECT 'stores',COUNT(*) FROM \`$DEMO_DB\`.stores UNION ALL SELECT 'products',COUNT(*) FROM \`$DEMO_DB\`.products UNION ALL SELECT 'customers',COUNT(*) FROM \`$DEMO_DB\`.customers UNION ALL SELECT 'orders',COUNT(*) FROM \`$DEMO_DB\`.orders"
  primary --table -e "$counts"
  echo 'Replica seed counts:'
  replica --table -e "$counts"
  [ "$(pquery "$counts")" = "$(rquery "$counts")" ]
} > "$log"
cat "$log"
cp "$log" "$T08_DIR/status-$SOURCE_DB.txt"
