# Shared by the T06 scripts. Source it with lab|full as the first argument. Not run on its own.
# Defaults fit the demo laptop (kit user db102 on the local WSL MySQL); override with env vars.
case "${1:-}" in
  lab) DB=shopdb ;;
  full) DB=shopdb_full ;;
  *) echo "Usage: bash $0 lab|full" >&2; exit 2 ;;
esac
T06_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$T06_DIR/../../.." && pwd)"

T06_CNF="$(mktemp)"
chmod 600 "$T06_CNF"
trap 'rm -f "$T06_CNF"' EXIT
printf '[client]\nuser=%s\npassword="%s"\nhost=%s\nport=%s\n' \
  "${DB102_USER:-db102}" "${DB102_PASSWORD:-db102}" "${DB102_HOST:-127.0.0.1}" "${DB102_PORT:-3306}" > "$T06_CNF"

MYSQL="mysql --defaults-extra-file=$T06_CNF $DB"
q()  { $MYSQL -N -B -e "$1"; }        # values only, tab-separated
qt() { $MYSQL --table -e "$1"; }      # a table for the video
step() { echo; echo "=== $*"; }
now() { date +%s; }
is_partitioned() {
  local n
  n=$(q "SELECT COUNT(*) FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = 'events' AND partition_name IS NOT NULL") ||
    { echo "Cannot reach MySQL ($DB). Is the Ubuntu window with MySQL open?" >&2; exit 1; }
  [ "$n" -gt 0 ]
}
