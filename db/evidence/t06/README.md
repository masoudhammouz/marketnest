# T06: partitioning `events`

`events` is partitioned by month on `occurred_at` (`RANGE COLUMNS`), one partition per month from the first
event to three months after the last one, plus `pmax`. Layout and the reasons: `db/migrations/008_t06_partition_events.sql`
and `docs/report/t06-partitioning.md`.

## Reproduce

In WSL (bash + the mysql client), from the repository root. Connection: `db102`/`db102` on 127.0.0.1:3306
(override with `DB102_USER`, `DB102_PASSWORD`, `DB102_HOST`, `DB102_PORT`).

```bash
bash db/evidence/t06/partition.sh full   # once: ~30-60 min on 44M rows, progress and ETA printed
bash db/evidence/t06/run.sh full         # the evidence, ~2-4 min, any number of times
bash db/evidence/t07/backup.sh           # new full backup: the new starting point for PITR
```

`partition.sh` (log: `partition-<db>.txt`):

1. creates `events_p` with `PRIMARY KEY (id, occurred_at)` and the monthly partitions, without secondary indexes;
2. copies `events` in chunks of 250,000 ids (`T06_CHUNK`), each chunk its own short transaction;
3. builds the secondary indexes (the T02 ones) after the copy, which is faster than updating them row by row;
4. copies rows written meanwhile, checks row count and max id on both tables, and swaps the names with one
   atomic `RENAME TABLE` (`events` → `events_old`, `events_p` → `events`). If the check fails nothing is swapped;
5. records migration 008, so `npm run full:migrate` skips it.

The copy runs with `sql_log_bin = 0`: 44M rows would otherwise go to the binary log as well (several GB).
That is why a new full backup is taken right after. `events_old` stays until you drop it:
`mysql -udb102 -pdb102 -h127.0.0.1 shopdb_full -e 'DROP TABLE events_old'`. While it exists, `run.sh` also
runs the monthly report on it, as the unpartitioned "before".

On `lab`, `npm run db:migrate` does the same through migration 008 in one `ALTER TABLE` (880k rows, seconds).

`run.sh` (output: `results-<db>.md`) shows:

1. the table definition and the rows per partition;
2. pruning: a store's last 7 days and a monthly report read only their partitions (`EXPLAIN` partitions column,
   `EXPLAIN ANALYZE` time); the same month written as `DATE_FORMAT(occurred_at, ...)` loses pruning and reads all;
3. cross-partition queries: by session and by product there is no `occurred_at` filter, so every partition is
   opened; the local T02 indexes keep them fast;
4. maintenance on a demo table with the same layout: `DELETE` of a month vs `DROP PARTITION`, and adding next
   month with `REORGANIZE PARTITION pmax`. The real rows are not touched.
