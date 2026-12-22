# T07: Backup, RPO/RTO and point-in-time recovery

**Group 11 · MarketNest · Masoud** · scripts and evidence: `db/evidence/t07/`

## The schedule
| What | How | Kept |
|---|---|---|
| Full backup | `mysqldump --single-transaction --source-data=2` every night at 02:00 (cron, `install-cron.sh`) | 7 days |
| Every change after it | binary log, ROW format, `sync_binlog = 1`, `innodb_flush_log_at_trx_commit = 1` (`configure.sh`) | 7 days (`binlog_expire_logs_seconds`) |
| Recovery | restore the dump, then replay the binlog from the dump's position up to just before the mistake | |

`--single-transaction` takes a consistent InnoDB snapshot without locking the tables, so shoppers keep buying while
the backup runs. `--source-data=2` writes the exact binlog position of that snapshot into the dump, which is where
the replay must start. With both durability settings at 1, a committed transaction is on disk in the redo log and
the binlog before the client is told "OK".

## Measured on `shopdb_full` (72M rows)
| Run | Result |
|---|---|
| Full backup (`backup.sh`) | 95–266 s, 2.2 GB compressed (`backup-runs.txt`) |
| Full restore into a new database (`restore-full.sh`) | 964 s, 16 min (`restore-runs.txt`) |
| PITR drill (`pitr-demo.sh`) | table back in 44 s, RPO = 0 (`pitr-result.txt`) |

## The PITR drill
1. The nightly backup is taken.
2. Three legitimate price edits are made after it, raising the store total from 96,044.19 to 96,047.19.
3. **The mistake:** `UPDATE products SET price = 0 WHERE store_id = 1`. Every product of the largest store now
   costs 0.
4. We find the mistake's position in the binlog with `mysqlbinlog` (`binlog.000008:110680`).
5. We restore `products` from the dump into a side database in 44 s. That is last night's state, without the three
   edits.
6. We replay the binlog from the dump's position and **stop exactly at the mistake** (`--stop-position`), so the
   three edits come back.
7. We copy the recovered prices back.

**Result:** the total is 96,047.19, the value just before the mistake. The three later edits were kept.
**No committed change was lost (RPO = 0), and recovery took 44 s.** The side database and the replay run with
`sql_log_bin = 0`, so the recovery itself does not pollute the binlog. A safety copy puts the prices back
automatically if the drill stops halfway, so it can be run again and again live.

## RPO and RTO
| Incident | RPO | RTO (measured) |
|---|---|---|
| A bad statement (wrong UPDATE or DELETE) | **0**: replay stops just before it | ~1 min for one table (44 s) |
| Whole database lost, disk intact | 0 (dump + binlog) | ~16 min restore + binlog replay |
| Disk lost | up to 24 h, unless dumps and binlogs are copied off the machine (in production: object storage every 5 min) | ~16 min on new hardware |

**Trade-offs:** `sync_binlog = 1` and `flush_log_at_trx_commit = 1` cost a disk flush per commit, but they are what make
RPO = 0 possible. A logical dump is portable and easy to restore one table from, but it restores slower than a
physical backup (e.g. Percona XtraBackup). At this size, 16 minutes is acceptable for a nightly job.

T06 rebuilt `events` with `sql_log_bin = 0`, so we took a new full backup right after (`backup-runs.txt`, 02:14). A
schema change is a new starting point for PITR.
