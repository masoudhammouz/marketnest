# Shared by the T07 scripts: connection, paths, helpers. Not run on its own.
# Defaults fit the demo laptop (kit user db102 on the local WSL MySQL); override with env vars.
DB="${DB:-shopdb_full}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups}"
T07_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$BACKUP_DIR"

T07_CNF="$(mktemp)"
chmod 600 "$T07_CNF"
trap 'rm -f "$T07_CNF"' EXIT
printf '[client]\nuser=%s\npassword="%s"\nhost=%s\nport=%s\n' \
  "${DB102_USER:-db102}" "${DB102_PASSWORD:-db102}" "${DB102_HOST:-127.0.0.1}" "${DB102_PORT:-3306}" > "$T07_CNF"

MYSQL="mysql --defaults-extra-file=$T07_CNF"
q()  { $MYSQL -N -B -e "$1"; }          # one value / tab-separated rows, no header
qt() { $MYSQL --table -e "$1"; }        # pretty table for the video
step() { echo; echo "=== $*"; }

# Current binlog file and position (SHOW BINARY LOG STATUS on 8.2+, SHOW MASTER STATUS before)
binlog_now() { q "SHOW BINARY LOG STATUS" 2>/dev/null || q "SHOW MASTER STATUS"; }

latest_backup() { ls -1t "$BACKUP_DIR"/"$DB"-*.sql.gz 2>/dev/null | head -1; }

# Binlog coordinates a dump was taken at (mysqldump --source-data=2 writes them as a comment)
backup_coords() {
  zcat "$1" | head -n 60 | sed -nE "s/.*SOURCE_LOG_FILE='([^']+)', SOURCE_LOG_POS=([0-9]+).*/\1 \2/p; s/.*MASTER_LOG_FILE='([^']+)', MASTER_LOG_POS=([0-9]+).*/\1 \2/p" | head -1
}
