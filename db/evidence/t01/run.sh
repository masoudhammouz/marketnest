#!/usr/bin/env bash
# T01: the 10 slowest queries of the workload, with the evidence for why they are slow.
#   bash db/evidence/t01/run.sh [lab|full]        (lab = shopdb, full = shopdb_full; default lab)
# Runs in WSL / Linux from any folder. It:
#   1. clears performance_schema.events_statements_summary_by_digest
#   2. runs the kit workload (8 threads, 5 minutes) and saves its output
#   3. ranks the 10 statements with the most TOTAL time on that database
#   4. runs EXPLAIN ANALYZE on a real example of each one (with a timeout)
#   5. writes db/evidence/t01/results-<db>.md and the raw files in db/evidence/t01/raw-<db>/
# Settings (environment variables):
#   DB102_USER / DB102_PASSWORD   MySQL account for TRUNCATE and performance_schema (default db102 / db102)
#   DB102_HOST / DB102_PORT       default 127.0.0.1 / 3306
#   KIT                           the db102-capstone-kit folder (default ~/db102-capstone-kit)
#   APP_USER / APP_PASSWORD       the account the workload runs as (default: the kit's app / app)
#   THREADS / DURATION            workload size (default 8 / 300 s); DURATION=20 makes a quick dry run
#   EXPLAIN_TIMEOUT               seconds allowed for each EXPLAIN ANALYZE (default 120)
set -euo pipefail

TARGET="${1:-lab}"
case "$TARGET" in
  lab)  DB=shopdb ;;
  full) DB=shopdb_full ;;
  *) echo "usage: bash run.sh [lab|full]" >&2; exit 2 ;;
esac
KIT="${KIT:-$HOME/db102-capstone-kit}"
THREADS="${THREADS:-8}"
DURATION="${DURATION:-300}"
EXPLAIN_TIMEOUT="${EXPLAIN_TIMEOUT:-120}"
T01_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAW="$T01_DIR/raw-$DB"
RESULTS="$T01_DIR/results-$DB.md"

export DB102_USER="${DB102_USER:-db102}" DB102_PASSWORD="${DB102_PASSWORD:-db102}"
export DB102_HOST="${DB102_HOST:-127.0.0.1}" DB102_PORT="${DB102_PORT:-3306}"

step() { echo; echo "=== $*"; }
die()  { echo "ERROR: $*" >&2; exit 1; }

# the password goes through a private option file, not onto the command line
CNF="$(mktemp)"; chmod 600 "$CNF"; trap 'rm -f "$CNF"' EXIT
printf '[client]\nuser=%s\npassword="%s"\nhost=%s\nport=%s\n' "$DB102_USER" "$DB102_PASSWORD" "$DB102_HOST" "$DB102_PORT" > "$CNF"
MYSQL="mysql --defaults-extra-file=$CNF"

step "Checking the setup ($TARGET = $DB)"
command -v mysql   >/dev/null || die "the mysql client is not installed (sudo apt install mysql-client)"
command -v python3 >/dev/null || die "python3 is not installed"
python3 -c "import pymysql" 2>/dev/null || die "python3 needs pymysql (pip install pymysql, the kit's workload needs it too)"
[ -f "$KIT/workload/run_workload.py" ] || die "kit not found in $KIT. Set KIT=<folder of db102-capstone-kit>"
$MYSQL -N -B -e "SELECT 1" >/dev/null 2>&1 || die "cannot connect to MySQL as $DB102_USER@$DB102_HOST:$DB102_PORT (set DB102_USER / DB102_PASSWORD)"
has_data="$($MYSQL -N -B -e "SELECT EXISTS(SELECT 1 FROM \`$DB\`.orders)" 2>/dev/null)" || die "database $DB has no orders table: load the kit data first"
[ "$has_data" = "1" ] || die "database $DB is empty: load the kit data first"
[ "$($MYSQL -N -B -e "SELECT @@performance_schema")" = "1" ] || die "performance_schema is OFF (check server_settings.sql of the kit)"
echo "$DB has data. Workload: $THREADS threads x ${DURATION}s."
if [ "$(pgrep -fc 'scripts/monitor.ts' || true)" != "0" ]; then
  echo "NOTE: the T09 monitor is running; its queries are filtered out, but stop it for a cleaner run."
fi

mkdir -p "$RAW"

step "1/4  Clearing the statement statistics"
$MYSQL -e "TRUNCATE TABLE performance_schema.events_statements_summary_by_digest"

step "2/4  Running the kit workload ($DURATION s)"
APP_ARGS=()
[ -n "${APP_USER:-}" ]     && APP_ARGS+=(--user "$APP_USER")
[ -n "${APP_PASSWORD:-}" ] && APP_ARGS+=(--password "$APP_PASSWORD")
{
  echo "\$ python3 run_workload.py --target $TARGET --threads $THREADS --duration $DURATION"
  python3 "$KIT/workload/run_workload.py" --target "$TARGET" --threads "$THREADS" --duration "$DURATION" \
    --host "$DB102_HOST" --port "$DB102_PORT" ${APP_ARGS[@]+"${APP_ARGS[@]}"}
} 2>&1 | tee "$RAW/workload.txt"

step "3/4  Ranking the statements and running EXPLAIN ANALYZE on the top 10"
python3 "$T01_DIR/report.py" --db "$DB" --target "$TARGET" --raw "$RAW" --out "$RESULTS" \
  --threads "$THREADS" --duration "$DURATION" --explain-timeout "$EXPLAIN_TIMEOUT"

step "4/4  Done"
echo "Read:     $RESULTS"
echo "Raw data: $RAW/"
echo "Send $RAW/top10-queries.txt to whoever designs the indexes (T02)."
