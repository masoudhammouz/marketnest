#!/usr/bin/env bash
# Day 1 (Masoud): build and load the full dataset (shopdb_full, ~78M rows) on the demo laptop.
# Run inside WSL (Ubuntu-24.04), from anywhere:
#   bash /mnt/d/Dev/projects/marketnest/db/evidence/setup/load-full.sh
# Asks for the local MySQL password once. Takes ~30-50 min; everything is logged to load-full.log.
set -euo pipefail
KIT="${KIT:-$HOME/db102-capstone-kit}"
HERE="$(cd "$(dirname "$0")" && pwd)"
exec > >(tee -a "$HERE/load-full.log") 2>&1
echo "===== $(date '+%F %T') load-full start"

[ -d "$KIT" ] || { echo "Kit not found at $KIT (set KIT=/path/to/db102-capstone-kit)"; exit 1; }
cd "$KIT"

mem_gb=$(free -g | awk '/^Mem/{print $2}')
echo "== WSL memory: ${mem_gb} GB, free disk: $(df -h --output=avail / | tail -1)"
if [ "$mem_gb" -lt 11 ]; then
  echo "!! WSL has less than 11 GB. Did you create .wslconfig and run 'wsl --shutdown'? Continuing anyway."
fi

# shellcheck source=/dev/null
source scripts/common.sh full          # asks for the MySQL password once
export DB102_PASSWORD                  # so load.sh does not ask again

echo "== server tuning for the full dataset"
$MYSQL -e "SET PERSIST innodb_buffer_pool_size = 4294967296;
           SET PERSIST innodb_redo_log_capacity = 2147483648;
           SELECT @@innodb_buffer_pool_size DIV 1048576 AS buffer_pool_mb,
                  @@innodb_redo_log_capacity DIV 1048576 AS redo_log_mb;"

if [ ! -f data-full/orders.csv ]; then
  if [ ! -d .venv ]; then python3 -m venv .venv; fi
  # shellcheck source=/dev/null
  source .venv/bin/activate
  pip install -q -r generator/requirements.txt
  echo "== generating CSVs (~8 min)"
  python3 generator/generate.py --target full
else
  echo "== CSVs already in data-full/, skipping generation"
fi

echo "== loading (15-40 min)"
scripts/load.sh full

echo "== row counts"
$MYSQL --table -e "
  SELECT 'tenants' t, COUNT(*) n FROM shopdb_full.tenants UNION ALL
  SELECT 'stores', COUNT(*) FROM shopdb_full.stores UNION ALL
  SELECT 'products', COUNT(*) FROM shopdb_full.products UNION ALL
  SELECT 'customers', COUNT(*) FROM shopdb_full.customers UNION ALL
  SELECT 'orders', COUNT(*) FROM shopdb_full.orders UNION ALL
  SELECT 'order_items', COUNT(*) FROM shopdb_full.order_items UNION ALL
  SELECT 'payments', COUNT(*) FROM shopdb_full.payments UNION ALL
  SELECT 'events', COUNT(*) FROM shopdb_full.events;" | tee "$HERE/row-counts-full.txt"

echo "===== $(date '+%F %T') load-full done. Next: in PowerShell, npm run full:migrate"
