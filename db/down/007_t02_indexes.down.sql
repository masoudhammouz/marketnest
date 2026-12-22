-- Removes the T02 indexes (used to measure "before" again). Drops only the ones that exist,
-- so it is safe to run twice or after the kit's load.sh has recreated the tables.
USE shopdb;

SET @drop := (SELECT GROUP_CONCAT(CONCAT('DROP INDEX ', index_name) SEPARATOR ', ')
              FROM (SELECT DISTINCT index_name FROM information_schema.statistics
                    WHERE table_schema = DATABASE() AND table_name = 'events'
                      AND index_name IN ('ix_events_session_type_time', 'ix_events_store_time_type',
                                         'ix_events_product_type_session')) i);
SET @sql := IF(@drop IS NULL, 'DO 0', CONCAT('ALTER TABLE events ', @drop));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @drop := (SELECT GROUP_CONCAT(CONCAT('DROP INDEX ', index_name) SEPARATOR ', ')
              FROM (SELECT DISTINCT index_name FROM information_schema.statistics
                    WHERE table_schema = DATABASE() AND table_name = 'orders'
                      AND index_name IN ('uq_orders_number', 'ix_orders_created_status_total',
                                         'ix_orders_store_city_created')) i);
SET @sql := IF(@drop IS NULL, 'DO 0', CONCAT('ALTER TABLE orders ', @drop));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @drop := (SELECT GROUP_CONCAT(CONCAT('DROP INDEX ', index_name) SEPARATOR ', ')
              FROM (SELECT DISTINCT index_name FROM information_schema.statistics
                    WHERE table_schema = DATABASE() AND table_name = 'customers'
                      AND index_name = 'ix_customers_store_last_name') i);
SET @sql := IF(@drop IS NULL, 'DO 0', CONCAT('ALTER TABLE customers ', @drop));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
