-- MarketNest — T06: partition `events` by month (RANGE COLUMNS on occurred_at).
-- Why events: 44M of the ~72M rows, append-only clickstream, and its reports ask for "the last N
-- days" (T01 #3, #5). With one partition per month those queries read 1–2 partitions (pruning),
-- and an old month is archived with DROP PARTITION instead of a DELETE of ~1.8M rows.
-- Why occurred_at and not store_id: see docs/report/t06-partitioning.md (skew: the biggest stores
-- hold many times the rows of the smallest; and a hash on store_id prunes nothing for time windows).
-- MySQL rules this has to follow:
--   * every unique key must contain the partitioning column → PRIMARY KEY (id, occurred_at)
--     (id stays AUTO_INCREMENT and first in the key, so it is still unique in practice);
--   * no foreign keys on a partitioned table → events has none;
--   * secondary indexes become local (one B-tree per partition): the T02 indexes stay.
-- The partition list is built from the data: one per month from the first event to three months
-- after the last one, plus pmax for anything later (db/evidence/t06/partition.sh adds months).
--
-- On shopdb_full do NOT let this file rebuild 44M rows in one statement: run
--   bash db/evidence/t06/partition.sh full
-- first. It copies the table in chunks with progress, swaps it in, and records this migration,
-- so `npm run full:migrate` skips it. On a small database (lab) this file does the job itself.
-- If `events` is already partitioned, this file does nothing.
USE shopdb;

SET SESSION cte_max_recursion_depth = 1000, SESSION group_concat_max_len = 65535;
SET @done := (SELECT COUNT(*) FROM information_schema.partitions
              WHERE table_schema = DATABASE() AND table_name = 'events' AND partition_name IS NOT NULL);
SET @first := (SELECT DATE_FORMAT(MIN(occurred_at), '%Y-%m-01') FROM events);
SET @last := (SELECT DATE_FORMAT(MAX(occurred_at), '%Y-%m-01') + INTERVAL 3 MONTH FROM events);
SET @parts := (
  WITH RECURSIVE m (d) AS (
    SELECT CAST(COALESCE(@first, DATE_FORMAT(CURDATE(), '%Y-%m-01')) AS DATE)
    UNION ALL
    SELECT d + INTERVAL 1 MONTH FROM m WHERE d < COALESCE(@last, CURDATE() + INTERVAL 3 MONTH)
  )
  SELECT GROUP_CONCAT(CONCAT('PARTITION p', DATE_FORMAT(d, '%Y%m'),
                             ' VALUES LESS THAN (''', d + INTERVAL 1 MONTH, ''')') ORDER BY d SEPARATOR ', ')
  FROM m);
SET @sql := IF(@done > 0, 'DO 0', CONCAT(
  'ALTER TABLE events DROP PRIMARY KEY, ADD PRIMARY KEY (id, occurred_at) ',
  'PARTITION BY RANGE COLUMNS (occurred_at) (', @parts, ', PARTITION pmax VALUES LESS THAN (MAXVALUE))'));
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
