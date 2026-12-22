# T06: partitioning `events` on `shopdb_full`

- run: 2026-12-22T00:16:50Z, MySQL 8.0.46-0ubuntu0.24.04.6
- built by `db/evidence/t06/partition.sh` (chunked copy + atomic swap), layout as in `db/migrations/008_t06_partition_events.sql`
- reproduce: `bash db/evidence/t06/run.sh full`; parameter values picked from the data: store 1, session `578d0382bf6e153525d84d33cf2fab02`, product 4573

## 1. The table

Key: `occurred_at`, `RANGE COLUMNS`, one partition per month, plus `pmax` for anything later.
The primary key became `(id, occurred_at)` because MySQL requires every unique key to contain the partitioning column.

```
CREATE TABLE `events` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` int unsigned NOT NULL,
  `store_id` int unsigned NOT NULL,
  `customer_id` bigint unsigned DEFAULT NULL,
  `session_id` char(32) NOT NULL,
  `event_type` enum('page_view','product_view','search','add_to_cart','remove_from_cart','checkout_started','order_placed') NOT NULL,
  `product_id` bigint unsigned DEFAULT NULL,
  `order_id` bigint unsigned DEFAULT NULL,
  `device` enum('desktop','mobile','tablet','app') NOT NULL,
  `country_code` char(2) NOT NULL,
  `properties` json DEFAULT NULL,
  `occurred_at` datetime(3) NOT NULL,
  PRIMARY KEY (`id`,`occurred_at`),
  KEY `ix_events_product_type_session` (`product_id`,`event_type`,`session_id`),
  KEY `ix_events_session_type_time` (`session_id`,`event_type`,`occurred_at`),
  KEY `ix_events_store_time_type` (`store_id`,`occurred_at`,`event_type`)
) ENGINE=InnoDB AUTO_INCREMENT=44000075 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
PARTITION BY RANGE COLUMNS(occurred_at): 33 partitions, p202408 ... p202703, pmax
```

Rows per partition (InnoDB estimates after `ANALYZE TABLE`):

```
+----------------+------------+---------+----------+
| PARTITION_NAME | TABLE_ROWS | data_mb | index_mb |
+----------------+------------+---------+----------+
| p202408        |         75 |       0 |        0 |
| p202409        |    1076965 |     105 |      168 |
| p202410        |    1176360 |     115 |      184 |
| p202411        |    1528886 |     150 |      238 |
| p202412        |    1588898 |     155 |      248 |
| p202501        |    1335563 |     131 |      209 |
| p202502        |    1252423 |     123 |      196 |
| p202503        |    1612604 |     158 |      251 |
| p202504        |    1430835 |     140 |      223 |
| p202505        |    1535951 |     150 |      240 |
| p202506        |    1529248 |     150 |      239 |
| p202507        |    1629457 |     159 |      254 |
| p202508        |    1708982 |     167 |      266 |
| p202509        |    1683255 |     164 |      262 |
| p202510        |    1797650 |     176 |      280 |
| p202511        |    2315331 |     232 |      372 |
| p202512        |    2346679 |     235 |      377 |
| p202601        |    1985178 |     193 |      309 |
| p202602        |    1828638 |     178 |      285 |
| p202603        |    2274930 |     227 |      365 |
| p202604        |    2016718 |     201 |      324 |
| p202605        |    2129709 |     213 |      343 |
| p202606        |    2085402 |     209 |      335 |
| p202607        |    2211032 |     222 |      356 |
| p202608        |    2277577 |     228 |      366 |
| p202609        |     922922 |      91 |      145 |
| p202610        |          0 |       0 |        0 |
| p202611        |          0 |       0 |        0 |
| p202612        |         82 |       0 |        0 |
| p202701        |          0 |       0 |        0 |
| p202702        |          0 |       0 |        0 |
| p202703        |          0 |       0 |        0 |
| pmax           |          0 |       0 |        0 |
+----------------+------------+---------+----------+
```

## 2. Partition pruning: queries that carry the key read only their months

### One store's event counts, last 7 days (T01 #3)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events WHERE store_id = 1 AND occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 7 DAY) GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 8 of 33            | range  | ix_events_store_time_type    |   134133 | Using where; Using index; Using temporary
             p202609,p202610,p202611,p202612,p202701,p202702,p202703,pmax
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=54.1..54.1 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=54..54 rows=7 loops=1)
        -> Filter: ((`events`.store_id = 1) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=26945 rows=134133) (actual time=0.155..27.3 rows=64687 loops=1)
            -> Covering index range scan on events using ix_events_store_time_type over (store_id = 1 AND '2026-09-06 00:00:00.000' <= occurred_at)  (cost=26945 rows=134133) (actual time=0.136..22.6 rows=64687 loops=1)

```

### Platform-wide events of August 2026 (monthly report, no store filter, no index on occurred_at alone)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events WHERE occurred_at >= '2026-08-01' AND occurred_at < '2026-09-01' GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 1 of 33            | index  | ix_events_store_time_type    |  2277577 | Using where; Using index; Using temporary
             p202608
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=1753..1753 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=1753..1753 rows=7 loops=1)
        -> Filter: ((`events`.occurred_at >= TIMESTAMP'2026-08-01 00:00:00') and (`events`.occurred_at < TIMESTAMP'2026-09-01 00:00:00'))  (cost=231404 rows=253013) (actual time=0.223..828 rows=2.35e+6 loops=1)
            -> Covering index scan on events using ix_events_store_time_type  (cost=231404 rows=2.28e+6) (actual time=0.22..653 rows=2.35e+6 loops=1)

```

### The same August report on events_old (the unpartitioned original, kept until it is dropped)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events_old WHERE occurred_at >= '2026-08-01' AND occurred_at < '2026-09-01' GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events_old | not partitioned    | index  | ix_events_store_time_type    | 42521875 | Using where; Using index; Using temporary
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=17172..17172 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=17172..17172 rows=7 loops=1)
        -> Filter: ((events_old.occurred_at >= TIMESTAMP'2026-08-01 00:00:00') and (events_old.occurred_at < TIMESTAMP'2026-09-01 00:00:00'))  (cost=4.52e+6 rows=4.72e+6) (actual time=1625..16318 rows=2.35e+6 loops=1)
            -> Covering index scan on events_old using ix_events_store_time_type  (cost=4.52e+6 rows=42.5e+6) (actual time=2.06..14580 rows=44e+6 loops=1)

```

### Same month written with a function on the column: pruning is lost, every partition is read

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events WHERE DATE_FORMAT(occurred_at, '%Y-%m') = '2026-08' GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 33 of 33           | index  | ix_events_store_time_type    | 43281350 | Using where; Using index; Using temporary
             p202408,p202409,p202410,p202411,p202412,p202501,p202502,p202503,p202504,p202505,p202506,p202507,p202508,p202509,p202510,p202511,p202512,p202601,p202602,p202603,p202604,p202605,p202606,p202607,p202608,p202609,p202610,p202611,p202612,p202701,p202702,p202703,pmax
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=30213..30213 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=30213..30213 rows=7 loops=1)
        -> Filter: (date_format(`events`.occurred_at,'%Y-%m') = '2026-08')  (cost=4.6e+6 rows=43.3e+6) (actual time=28204..29329 rows=2.35e+6 loops=1)
            -> Covering index scan on events using ix_events_store_time_type  (cost=4.6e+6 rows=43.3e+6) (actual time=0.0491..23923 rows=44e+6 loops=1)

```

### Naming a partition directly

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ COUNT(*) FROM events PARTITION (p202608)
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 1 of 33            | index  | ix_events_store_time_type    |  2277577 | Using index
             p202608
```

EXPLAIN ANALYZE:

```
-> Count rows in events  (actual time=209..209 rows=1 loops=1)

```

## 3. Cross-partition queries: no filter on occurred_at, so every partition is opened

These queries do not carry the partitioning key, so MySQL cannot prune. They stay fast only because of
the T02 indexes, which are local: one small B-tree per partition, probed once each.

### Events of one session (T01 #1)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ id, event_type, product_id, occurred_at FROM events WHERE session_id = '578d0382bf6e153525d84d33cf2fab02' ORDER BY occurred_at
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 33 of 33           | ref    | ix_events_session_type_time  |        3 | Using index condition; Using filesort
             p202408,p202409,p202410,p202411,p202412,p202501,p202502,p202503,p202504,p202505,p202506,p202507,p202508,p202509,p202510,p202511,p202512,p202601,p202602,p202603,p202604,p202605,p202606,p202607,p202608,p202609,p202610,p202611,p202612,p202701,p202702,p202703,pmax
```

EXPLAIN ANALYZE:

```
-> Sort: `events`.occurred_at  (cost=3.3 rows=3) (actual time=0.858..0.858 rows=3 loops=1)
    -> Index lookup on events using ix_events_session_type_time (session_id='578d0382bf6e153525d84d33cf2fab02'), with index condition: (`events`.session_id = '578d0382bf6e153525d84d33cf2fab02')  (cost=3.3 rows=3) (actual time=0.753..0.843 rows=3 loops=1)

```

### Distinct sessions that viewed a product (T01 #4)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ COUNT(DISTINCT session_id) FROM events WHERE product_id = 4573 AND event_type = 'product_view'
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 33 of 33           | ref    | ix_events_product_type_session |      410 | Using where; Using index
             p202408,p202409,p202410,p202411,p202412,p202501,p202502,p202503,p202504,p202505,p202506,p202507,p202508,p202509,p202510,p202511,p202512,p202601,p202602,p202603,p202604,p202605,p202606,p202607,p202608,p202609,p202610,p202611,p202612,p202701,p202702,p202703,pmax
```

EXPLAIN ANALYZE:

```
-> Aggregate: count(distinct `events`.session_id)  (cost=90.7 rows=1) (actual time=0.335..0.335 rows=1 loops=1)
    -> Filter: (`events`.event_type = 'product_view')  (cost=49.7 rows=410) (actual time=0.0235..0.209 rows=410 loops=1)
        -> Covering index lookup on events using ix_events_product_type_session (product_id=4573, event_type='product_view')  (cost=49.7 rows=410) (actual time=0.0215..0.166 rows=410 loops=1)

```

## 4. Maintenance: archive a month, add a month

On a demo table `zz_t06_demo` with the same layout (the real events rows are not touched).

```
+----------------+------------+
| PARTITION_NAME | TABLE_ROWS |
+----------------+------------+
| p202409        |     200000 |
| p202410        |     200000 |
+----------------+------------+
DELETE FROM zz_t06_demo WHERE occurred_at < '2024-10-01'      -- archive p202409 row by row: 1651 ms
ALTER TABLE zz_t06_demo DROP PARTITION p202410               -- archive p202410 as a whole: 368 ms
ALTER TABLE zz_t06_demo REORGANIZE PARTITION pmax INTO (p202704, pmax)  -- add next month: 367 ms
partitions now: 33, last month p202704
```

DROP PARTITION removes a month as a whole file (metadata + one tablespace), so its time does not grow with the number of rows;
DELETE has to find, lock, undo-log and purge every row and every index entry. The same REORGANIZE of the empty `pmax` is how
the real table gets next month before it starts.
