# T07: Backup, RPO/RTO and point-in-time recovery (Masoud)

Runs in WSL on the demo laptop, against `shopdb_full` (~72M rows). Every script uses the kit user
`db102`; set `DB102_USER` / `DB102_PASSWORD` to use another. Backups go to `~/backups` (not the repo).

## The strategy

| What | How | Kept |
|---|---|---|
| Full backup | `mysqldump --single-transaction --source-data=2` every night at 02:00 (cron): a consistent InnoDB snapshot taken without locking the tables, that records the binlog position it was taken at | 7 days |
| Every change since | the binary log (ROW format, `sync_binlog = 1`, `innodb_flush_log_at_trx_commit = 1`) | 7 days (`binlog_expire_logs_seconds`) |
| Recovery | restore the dump, then replay the binlog from the dump's position up to just before the mistake | |

**RPO** (how much committed data can be lost): **0 for a bad statement**, because every committed
transaction is in the binlog and we stop the replay exactly before the mistake. If the disk itself
is lost, the RPO is up to 24 h (the last nightly dump), unless the dumps and binlogs are copied off
the machine; in production they would be.

**RTO** (how long recovery takes), measured on the full data:

| Incident | What we restore | Measured |
|---|---|---|
| A bad UPDATE on one table (the drill) | that table from the dump + binlog replay + fix the damaged rows | see `pitr-result.txt` |
| The whole database lost | the full dump into a new database (`restore-full.sh`) | see `restore-runs.txt` |
| Taking the nightly backup | `backup.sh` | see `backup-runs.txt` |

## Commands (in this order, in WSL)

```bash
cd /mnt/d/Dev/projects/marketnest/db/evidence/t07
bash configure.sh       # 1. binlog on? set 7-day retention and full durability
bash backup.sh          # 2. first full backup (~15-25 min on the full data)
bash install-cron.sh    # 3. schedule it every night at 02:00
bash pitr-demo.sh       # 4. the drill: the mistake and the recovery (the video shows this one)
bash restore-full.sh    # 5. optional, once: time a full restore (~1 h), then drop shopdb_full_restore
```

`pitr-demo.sh` can be run again and again: it puts the 3 demo edits back at the end, and if it
stops halfway a safety copy puts the prices back automatically. The side database
`shopdb_full_pitr` and the replay are kept out of the binlog (`sql_log_bin = 0`).
