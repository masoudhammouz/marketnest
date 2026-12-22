#!/usr/bin/env bash
# T06 bonus: horizontal sharding by store_id across two MySQL servers, with a directory (lookup) table.
#   bash db/evidence/t06/shard-demo.sh full     → db/evidence/t06/shard-results-shopdb_full.md (~1–3 min)
# Shard 1: database shopdb_shard1 on the local MySQL (WSL, :3306).
# Shard 2: database shopdb_shard2 on a second server, the Docker service mysql-shard2 (profile "shard").
# The source database (shopdb_full) is only read. The demo works on four stores, so the single-server
# answer for those stores can be computed from the source and compared with what the shards return.
#   1. pick four stores and spread them over the two shards; the directory shard_map says which is where
#   2. copy each store's rows (tenant, store, products, customers, orders, order items, payments)
#   3. routed query: look up the store in shard_map, run the query on that shard only
#   4. scatter-gather: run a platform report on every shard and merge the partial results
#   5. resharding: move one store from shard 1 to shard 2 (copy, switch its shard_map row, delete the
#      old copy) and show that the answers do not change
# events are left out to keep the demo short; they would be sharded the same way (they carry store_id).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh" "${1:-}"
OUT="$T06_DIR/shard-results-$DB.md"
exec > >(tee "$OUT") 2>&1
cd "$ROOT"

DUMP="mysqldump --defaults-extra-file=$T06_CNF --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-triggers --compact"
s1() { mysql --defaults-extra-file="$T06_CNF" "$@"; }
if [ "${SHARD2:-docker}" = docker ]; then
  # TCP, not the socket: during its first start the image runs a temporary server without networking.
  s2() { docker compose --profile shard exec -T -e MYSQL_PWD=shard mysql-shard2 mysql --protocol=TCP -h 127.0.0.1 -uroot "$@"; }
else  # for a test without Docker: a second database on the same server
  s2() { mysql --defaults-extra-file="$T06_CNF" "$@"; }
fi
on() { if [ "$1" = 1 ]; then s1 shopdb_shard1 -N -B -e "$2"; else s2 shopdb_shard2 -N -B -e "$2"; fi; }
ont() { if [ "$1" = 1 ]; then s1 shopdb_shard1 --table -e "$2"; else s2 shopdb_shard2 --table -e "$2"; fi; }
ms() { echo $(( ($(date +%s%N) - $1) / 1000000 )); }
TABLES="tenants stores products customers orders order_items payments"

echo "# T06 bonus: sharding by store_id (\`$DB\` → two shards)"; echo
echo "- run: $(date -u +%FT%TZ); shard 1 = shopdb_shard1 on the local MySQL, shard 2 = shopdb_shard2 on the Docker server mysql-shard2"
echo "- reproduce: \`bash db/evidence/t06/shard-demo.sh ${1}\` (Docker Desktop running)"
echo; echo '```'

step "0. Start shard 2"
if [ "${SHARD2:-docker}" = docker ]; then
  docker compose --profile shard up -d mysql-shard2 >/dev/null
  for i in $(seq 1 90); do s2 -N -e 'SELECT 1' >/dev/null 2>&1 && break; sleep 2; done
fi
echo "shard 1: MySQL $(s1 -N -e 'SELECT VERSION()'), shard 2: MySQL $(s2 -N -e 'SELECT VERSION()')"

step "1. Four stores and the directory"
# Four real but small stores (the fewest orders among stores with at least 500) keep the copy short.
mapfile -t PICK < <(q "SELECT store_id FROM orders GROUP BY store_id HAVING COUNT(*) >= 500 ORDER BY COUNT(*), store_id LIMIT 4")
A=${PICK[0]}; B=${PICK[1]}; C=${PICK[2]}; D=${PICK[3]}
STORES="$A,$B,$C,$D"
s1 -e "DROP DATABASE IF EXISTS shopdb_shard1; CREATE DATABASE shopdb_shard1"
s2 -e "DROP DATABASE IF EXISTS shopdb_shard2; CREATE DATABASE shopdb_shard2"
# Same table definitions on both shards (taken from the source).
$DUMP --no-data "$DB" $TABLES > /tmp/t06_shard_ddl.sql
s1 shopdb_shard1 < /tmp/t06_shard_ddl.sql
s2 shopdb_shard2 < /tmp/t06_shard_ddl.sql
# The directory lives with the router (here on shard 1). Directory-based sharding: any store can be
# moved by changing one row, unlike hash(store_id) mod N where adding a shard remaps most stores.
on 1 "CREATE TABLE shard_map (store_id INT UNSIGNED PRIMARY KEY, shard TINYINT UNSIGNED NOT NULL, since DATETIME NOT NULL);
      INSERT INTO shard_map VALUES ($A, 1, NOW()), ($B, 1, NOW()), ($C, 2, NOW()), ($D, 2, NOW())"
ont 1 "SELECT store_id, shard FROM shard_map ORDER BY shard, store_id"

copy_store() {  # $1 store, $2 shard: every row of one store, parents first
  local s=$1 target=$2 tenant
  tenant=$(q "SELECT tenant_id FROM stores WHERE id = $s")
  local -A where=(
    [tenants]="id = $tenant" [stores]="id = $s" [products]="store_id = $s" [customers]="store_id = $s" [orders]="store_id = $s"
    [order_items]="order_id IN (SELECT id FROM orders WHERE store_id = $s)"
    [payments]="order_id IN (SELECT id FROM orders WHERE store_id = $s)")
  for t in $TABLES; do
    # A tenant can own stores on both shards: its row is reference data, copied where needed.
    $DUMP --no-create-info --insert-ignore --where="${where[$t]}" "$DB" "$t" |
      if [ "$target" = 1 ]; then s1 shopdb_shard1; else s2 shopdb_shard2; fi
  done
}
step "2. Copy each store to its shard"
for s in $A $B; do T0=$(date +%s%N); copy_store "$s" 1; echo "store $s → shard 1 ($(ms "$T0") ms)"; done
for s in $C $D; do T0=$(date +%s%N); copy_store "$s" 2; echo "store $s → shard 2 ($(ms "$T0") ms)"; done
COUNTS="SELECT (SELECT COUNT(*) FROM stores) AS stores, (SELECT COUNT(*) FROM products) AS products, (SELECT COUNT(*) FROM customers) AS customers,
  (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM order_items) AS items, (SELECT COUNT(*) FROM payments) AS payments"
echo "shard 1:"; ont 1 "$COUNTS"
echo "shard 2:"; ont 2 "$COUNTS"

# The two queries of the demo. Q_STORE is what a seller dashboard asks (one store); Q_ALL is a platform report.
Q_STORE() { echo "SELECT COUNT(*), COALESCE(SUM(total), 0) FROM orders WHERE store_id = $1 AND created_at >= '2026-06-15' AND status <> 'cancelled'"; }
Q_ALL="SELECT COUNT(*), COALESCE(SUM(total), 0) FROM orders WHERE created_at >= '2026-06-15' AND status <> 'cancelled'"
route() { on 1 "SELECT shard FROM shard_map WHERE store_id = $1"; }

routed() {  # the router: one directory lookup, then one shard
  local s=$1 shard truth got
  shard=$(route "$s")
  got=$(on "$shard" "$(Q_STORE "$s")")
  truth=$(q "$(Q_STORE "$s")")
  echo "store $s → shard $shard: orders, revenue = $got   (single server: $truth)  $([ "$got" = "$truth" ] && echo OK || echo MISMATCH)"
  [ "$got" = "$truth" ]
}
scatter() {  # every shard computes a partial result; the router adds them up
  local p1 p2 merged truth
  p1=$(on 1 "$Q_ALL"); p2=$(on 2 "$Q_ALL")
  merged=$(printf '%s\n%s\n' "$p1" "$p2" | awk -F'\t' '{n += $1; s += $2} END {printf "%d\t%.2f", n, s}')
  truth=$(q "SELECT COUNT(*), COALESCE(SUM(total), 0) FROM orders WHERE store_id IN ($STORES) AND created_at >= '2026-06-15' AND status <> 'cancelled'")
  echo "shard 1 partial: $p1"
  echo "shard 2 partial: $p2"
  echo "merged by the router: $merged   (single server, same four stores: $truth)  $([ "$merged" = "$truth" ] && echo OK || echo MISMATCH)"
  [ "$merged" = "$truth" ]
}

step "3. Routed queries (store key known → exactly one shard)"
for s in $A $B $C $D; do routed "$s"; done

step "4. Scatter-gather (no store key → every shard, then merge)"
scatter
echo "A JOIN across shards is not possible in SQL: anything that needs rows of two shards is merged by the router like this."

step "5. Resharding: move store $B from shard 1 to shard 2"
T0=$(date +%s%N)
copy_store "$B" 2                                                     # a. copy to the new shard
on 1 "UPDATE shard_map SET shard = 2, since = NOW() WHERE store_id = $B"  # b. switch the directory (the cut-over)
on 1 "DELETE FROM payments WHERE order_id IN (SELECT id FROM orders WHERE store_id = $B);
      DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE store_id = $B);
      DELETE FROM orders WHERE store_id = $B; DELETE FROM customers WHERE store_id = $B;
      DELETE FROM products WHERE store_id = $B; DELETE FROM stores WHERE id = $B"  # c. remove the old copy
echo "moved in $(ms "$T0") ms (in production writes to that store pause between a and b)"
ont 1 "SELECT store_id, shard FROM shard_map ORDER BY shard, store_id"
echo "shard 1:"; ont 1 "$COUNTS"
echo "shard 2:"; ont 2 "$COUNTS"
routed "$B"
scatter
echo
echo "PASS: routed and scatter-gather answers match the single server before and after the move."
echo '```'
echo
echo "Shard key store_id: every seller, cart and checkout query names one store, so it runs on one shard and its"
echo "transactions stay inside one server. Only platform-wide reports need scatter-gather."
