-- Removes the Section 4 indexes. Does nothing if they are not there
-- (for example, after the kit's load.sh has recreated `orders`).
-- FOREIGN KEY fk_orders_store needs an index on store_id at all times, so the kit's index of that
-- name is put back in the same ALTER that drops ours.
USE shopdb;

SET @has := (SELECT COUNT(*) FROM information_schema.statistics
             WHERE table_schema = DATABASE() AND table_name = 'orders'
               AND index_name = 'ix_orders_store_created');
SET @sql := IF(@has > 0,
  'ALTER TABLE orders ADD INDEX fk_orders_store (store_id), DROP INDEX ix_orders_store, DROP INDEX ix_orders_store_created, DROP INDEX ix_orders_store_status',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
