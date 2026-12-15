#!/usr/bin/env bash
# T07: schedule backup.sh every night at 02:00 (user crontab, no sudo needed).
#   bash db/evidence/t07/install-cron.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
line="0 2 * * * DB102_USER=${DB102_USER:-db102} DB102_PASSWORD=${DB102_PASSWORD:-db102} bash $here/backup.sh >> \$HOME/backups/cron.log 2>&1"
mkdir -p "$HOME/backups"
( { crontab -l 2>/dev/null || true; } | { grep -v "t07/backup.sh" || true; } ; echo "$line" ) | crontab -
echo "== crontab"
crontab -l
if pgrep -x cron >/dev/null; then
  echo "== cron is running: the backup runs every night at 02:00"
else
  echo "!! cron is not running in WSL. Start it with: sudo service cron start"
fi
