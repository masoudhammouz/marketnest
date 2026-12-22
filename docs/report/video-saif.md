# Saif — T02, T06 and the sharding bonus (video script)

**Group 11 · MarketNest · DB-102 Advanced Database Systems** · about 2.5 minutes · on `shopdb_full`

## Before recording
Ubuntu window open (MySQL running), Docker Desktop running, repository at `/mnt/d/Dev/projects/marketnest`.
Have these files open in the editor: `db/migrations/007_t02_indexes.sql`, `db/evidence/t02/results-shopdb_full.md`,
`db/evidence/t06/results-shopdb_full.md`.

## 1. T02: indexes (about 1 min)
**Say:** "Hossam's T01 found that six of the ten slowest queries read the whole events or orders table. Migration
007 adds seven indexes. Each comment says which slow query it fixes and why the columns are in that order:
equality columns first, then the range, plus extra columns so the index covers the query."

**Show** `007_t02_indexes.sql`, then run the slowest one live, in Ubuntu:
```bash
mysql -udb102 -pdb102 -h127.0.0.1 shopdb_full -e "EXPLAIN ANALYZE SELECT id, event_type, occurred_at FROM events WHERE session_id = (SELECT session_id FROM events WHERE id = 26400000) ORDER BY occurred_at\G"
```
**Point at** `Index lookup on events using ix_events_session_type_time`, rows=3, about 1 ms.

**Say:** "Before the index this took 46 seconds and examined 44 million rows. Now it takes 1 ms and examines 6."
**Show** the table in `results-shopdb_full.md`: #1 46 s → 1.1 ms, #5 48.7 s → 48 ms, #2 4.3 s → 0.6 ms.
**Then the cost:** "The indexes are not free. They add 6.5 GB on events, more than the data itself. Inserts into
events are 13 % slower, and the events indexes took 27 minutes to build, online, while the app kept working.
That is why we kept three shared indexes on events instead of one per query."

## 2. T06: partitioning (about 1 min)
**Say:** "Events is append-only and its reports ask for months, so we partitioned it by month on occurred_at:
33 partitions. The primary key had to become (id, occurred_at), because every unique key must contain the
partitioning column."

**Run live:**
```bash
mysql -udb102 -pdb102 -h127.0.0.1 shopdb_full -e "EXPLAIN SELECT event_type, COUNT(*) FROM events WHERE occurred_at >= '2026-08-01' AND occurred_at < '2026-09-01' GROUP BY event_type\G" | grep partitions
mysql -udb102 -pdb102 -h127.0.0.1 shopdb_full -e "EXPLAIN SELECT event_type, COUNT(*) FROM events WHERE DATE_FORMAT(occurred_at, '%Y-%m') = '2026-08' GROUP BY event_type\G" | grep partitions
mysql -udb102 -pdb102 -h127.0.0.1 shopdb_full -e "EXPLAIN SELECT * FROM events WHERE session_id = 'x'\G" | grep partitions
```
**Say:** "The August report reads one partition, p202608: 1.3 seconds, against 11.2 seconds on the old table.
With a function on the column, the optimizer cannot prune, so all 33 partitions are read and it takes 16 seconds.
The session lookup has no date, so it is a cross-partition query. It opens all 33, but stays at 1 ms thanks to
the local T02 indexes. Archiving a month is DROP PARTITION, not a DELETE of 2 million rows."

## 3. Bonus: sharding (about 30 s)
**Run** `bash db/evidence/t06/shard-demo.sh full` (about 1 min), or show `shard-results-shopdb_full.md`.
**Say:** "Shard key store_id, because every seller and checkout query names one store. A directory table says
which server holds each store. A routed query goes to one shard. A platform total runs on both shards and the
router adds them up: 463 orders, the same as one server. Then we move store 198 to the other shard and the
answers do not change."
