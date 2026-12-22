# T06: partitioning `events` on `shopdb`

- run: 2026-12-22T00:15:38Z, MySQL 8.0.46-0ubuntu0.24.04.5
- built by `db/evidence/t06/partition.sh` (chunked copy + atomic swap), layout as in `db/migrations/008_t06_partition_events.sql`
- reproduce: `bash db/evidence/t06/run.sh lab`; parameter values picked from the data: store 28, session `6790cb63842110b92b595b148380ebe6`, product 1208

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
) ENGINE=InnoDB AUTO_INCREMENT=880001 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
PARTITION BY RANGE COLUMNS(occurred_at): 29 partitions, p202409 ... p202612, pmax
```

Rows per partition (InnoDB estimates after `ANALYZE TABLE`):

```
+----------------+------------+---------+----------+
| PARTITION_NAME | TABLE_ROWS | data_mb | index_mb |
+----------------+------------+---------+----------+
| p202409        |      25953 |       4 |        7 |
| p202410        |      27064 |       4 |        7 |
| p202411        |      33399 |       4 |        7 |
| p202412        |      33526 |       4 |        7 |
| p202501        |      29280 |       4 |        7 |
| p202502        |      27020 |       4 |        7 |
| p202503        |      33084 |       4 |        7 |
| p202504        |      31113 |       4 |        7 |
| p202505        |      32130 |       4 |        7 |
| p202506        |      30566 |       4 |        7 |
| p202507        |      34486 |       4 |        7 |
| p202508        |      35171 |       4 |        7 |
| p202509        |      33555 |       4 |        7 |
| p202510        |      36153 |       4 |        7 |
| p202511        |      45024 |       5 |        9 |
| p202512        |      43308 |       5 |        9 |
| p202601        |      38620 |       5 |        8 |
| p202602        |      35211 |       4 |        7 |
| p202603        |      43712 |       5 |        9 |
| p202604        |      39631 |       5 |        8 |
| p202605        |      40791 |       5 |        9 |
| p202606        |      39779 |       5 |        8 |
| p202607        |      42585 |       5 |        9 |
| p202608        |      43294 |       5 |        9 |
| p202609        |      17130 |       3 |        3 |
| p202610        |          0 |       0 |        0 |
| p202611        |          0 |       0 |        0 |
| p202612        |          0 |       0 |        0 |
| pmax           |          0 |       0 |        0 |
+----------------+------------+---------+----------+
```

## 2. Partition pruning: queries that carry the key read only their months

### One store's event counts, last 7 days (T01 #3)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events WHERE store_id = 28 AND occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 7 DAY) GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 5 of 29            | range  | ix_events_store_time_type    |       85 | Using where; Using index; Using temporary
             p202609,p202610,p202611,p202612,pmax
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=0.209..0.21 rows=6 loops=1)
    -> Aggregate using temporary table  (actual time=0.207..0.207 rows=6 loops=1)
        -> Filter: ((`events`.store_id = 28) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=17.3 rows=85) (actual time=0.04..0.083 rows=85 loops=1)
            -> Covering index range scan on events using ix_events_store_time_type over (store_id = 28 AND '2026-09-06 00:00:00.000' <= occurred_at)  (cost=17.3 rows=85) (actual time=0.0365..0.0696 rows=85 loops=1)

```

### Platform-wide events of August 2026 (monthly report, no store filter, no index on occurred_at alone)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events WHERE occurred_at >= '2026-08-01' AND occurred_at < '2026-09-01' GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 1 of 29            | index  | ix_events_store_time_type    |    43294 | Using where; Using index; Using temporary
             p202608
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=37.4..37.4 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=37.4..37.4 rows=7 loops=1)
        -> Filter: ((`events`.occurred_at >= TIMESTAMP'2026-08-01 00:00:00') and (`events`.occurred_at < TIMESTAMP'2026-09-01 00:00:00'))  (cost=4402 rows=4809) (actual time=0.122..13.8 rows=43461 loops=1)
            -> Covering index scan on events using ix_events_store_time_type  (cost=4402 rows=43294) (actual time=0.119..9.14 rows=43461 loops=1)

```

### The same August report on events_old (the unpartitioned original, kept until it is dropped)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events_old WHERE occurred_at >= '2026-08-01' AND occurred_at < '2026-09-01' GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events_old | not partitioned    | index  | ix_events_store_time_type    |   875357 | Using where; Using index; Using temporary
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=1165..1165 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=1165..1165 rows=7 loops=1)
        -> Filter: ((events_old.occurred_at >= TIMESTAMP'2026-08-01 00:00:00') and (events_old.occurred_at < TIMESTAMP'2026-09-01 00:00:00'))  (cost=93016 rows=97242) (actual time=122..1144 rows=43461 loops=1)
            -> Covering index scan on events_old using ix_events_store_time_type  (cost=93016 rows=875357) (actual time=0.9..1094 rows=880000 loops=1)

```

### Same month written with a function on the column: pruning is lost, every partition is read

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ event_type, COUNT(*) FROM events WHERE DATE_FORMAT(occurred_at, '%Y-%m') = '2026-08' GROUP BY event_type
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 29 of 29           | index  | ix_events_store_time_type    |   871585 | Using where; Using index; Using temporary
             p202409,p202410,p202411,p202412,p202501,p202502,p202503,p202504,p202505,p202506,p202507,p202508,p202509,p202510,p202511,p202512,p202601,p202602,p202603,p202604,p202605,p202606,p202607,p202608,p202609,p202610,p202611,p202612,pmax
```

EXPLAIN ANALYZE:

```
-> Table scan on <temporary>  (actual time=248..248 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=248..248 rows=7 loops=1)
        -> Filter: (date_format(`events`.occurred_at,'%Y-%m') = '2026-08')  (cost=88694 rows=871585) (actual time=211..227 rows=43461 loops=1)
            -> Covering index scan on events using ix_events_store_time_type  (cost=88694 rows=871585) (actual time=0.123..139 rows=880000 loops=1)

```

### Naming a partition directly

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ COUNT(*) FROM events PARTITION (p202608)
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 1 of 29            | index  | ix_events_store_time_type    |    43294 | Using index
             p202608
```

EXPLAIN ANALYZE:

```
-> Count rows in events  (actual time=4.23..4.23 rows=1 loops=1)

```

## 3. Cross-partition queries: no filter on occurred_at, so every partition is opened

These queries do not carry the partitioning key, so MySQL cannot prune. They stay fast only because of
the T02 indexes, which are local: one small B-tree per partition, probed once each.

### Events of one session (T01 #1)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ id, event_type, product_id, occurred_at FROM events WHERE session_id = '6790cb63842110b92b595b148380ebe6' ORDER BY occurred_at
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 29 of 29           | ref    | ix_events_session_type_time  |        5 | Using index condition; Using filesort
             p202409,p202410,p202411,p202412,p202501,p202502,p202503,p202504,p202505,p202506,p202507,p202508,p202509,p202510,p202511,p202512,p202601,p202602,p202603,p202604,p202605,p202606,p202607,p202608,p202609,p202610,p202611,p202612,pmax
```

EXPLAIN ANALYZE:

```
-> Sort: `events`.occurred_at  (cost=1.75 rows=5) (actual time=0.12..0.12 rows=5 loops=1)
    -> Index lookup on events using ix_events_session_type_time (session_id='6790cb63842110b92b595b148380ebe6'), with index condition: (`events`.session_id = '6790cb63842110b92b595b148380ebe6')  (cost=1.75 rows=5) (actual time=0.0761..0.101 rows=5 loops=1)

```

### Distinct sessions that viewed a product (T01 #4)

```sql
SELECT /*+ MAX_EXECUTION_TIME(120000) */ COUNT(DISTINCT session_id) FROM events WHERE product_id = 1208 AND event_type = 'product_view'
```

EXPLAIN (the `partitions` column lists every partition the query will open):

```
table      | partitions read    | type   | key                          |     rows | Extra
events     | 29 of 29           | ref    | ix_events_product_type_session |       33 | Using where; Using index
             p202409,p202410,p202411,p202412,p202501,p202502,p202503,p202504,p202505,p202506,p202507,p202508,p202509,p202510,p202511,p202512,p202601,p202602,p202603,p202604,p202605,p202606,p202607,p202608,p202609,p202610,p202611,p202612,pmax
```

EXPLAIN ANALYZE:

```
-> Aggregate: count(distinct `events`.session_id)  (cost=7 rows=1) (actual time=0.144..0.144 rows=1 loops=1)
    -> Filter: (`events`.event_type = 'product_view')  (cost=3.7 rows=33) (actual time=0.0251..0.12 rows=33 loops=1)
        -> Covering index lookup on events using ix_events_product_type_session (product_id=1208, event_type='product_view')  (cost=3.7 rows=33) (actual time=0.0231..0.112 rows=33 loops=1)

```

## 4. Maintenance: archive a month, add a month

On a demo table `zz_t06_demo` with the same layout (the real events rows are not touched).

```
+----------------+------------+
| PARTITION_NAME | TABLE_ROWS |
+----------------+------------+
| p202409        |      26060 |
| p202410        |      27831 |
+----------------+------------+
DELETE FROM zz_t06_demo WHERE occurred_at < '2024-10-01'      -- archive p202409 row by row: 198 ms
ALTER TABLE zz_t06_demo DROP PARTITION p202410               -- archive p202410 as a whole: 72 ms
ALTER TABLE zz_t06_demo REORGANIZE PARTITION pmax INTO (p202701, pmax)  -- add next month: 61 ms
partitions now: 29, last month p202701
```

DROP PARTITION removes a month as a whole file (metadata + one tablespace), so its time does not grow with the number of rows;
DELETE has to find, lock, undo-log and purge every row and every index entry. The same REORGANIZE of the empty `pmax` is how
the real table gets next month before it starts.
