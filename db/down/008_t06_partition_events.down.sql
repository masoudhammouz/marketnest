-- Undoes T06: one unpartitioned `events` again with PRIMARY KEY (id), as the kit made it.
-- Rebuilds the whole table (minutes on shopdb_full). Does nothing if events is not partitioned.
USE shopdb;

SET @done := (SELECT COUNT(*) FROM information_schema.partitions
              WHERE table_schema = DATABASE() AND table_name = 'events' AND partition_name IS NOT NULL);
SET @sql := IF(@done = 0, 'DO 0',
  'ALTER TABLE events DROP PRIMARY KEY, ADD PRIMARY KEY (id) REMOVE PARTITIONING');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
