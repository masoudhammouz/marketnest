-- Removes the Section 2 indexes. Does nothing if they are not there
-- (for example, after the kit's load.sh has recreated `products`).
USE shopdb;

SET @has := (SELECT COUNT(*) FROM information_schema.statistics
             WHERE table_schema = DATABASE() AND table_name = 'products'
               AND index_name = 'ftx_products_title');
SET @sql := IF(@has > 0,
  'ALTER TABLE products DROP INDEX ix_products_store, DROP INDEX ix_products_store_category, DROP INDEX ftx_products_title',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
