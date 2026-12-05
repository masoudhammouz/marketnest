-- MarketNest — Section 2: indexes for the catalogue and search.
-- Adds indexes only: no column or row of the kit's `products` table changes.
-- One ALTER, so the three indexes are added together or not at all.
--   ix_products_store          InnoDB appends the PK, so this is (store_id, id):
--                              one store's products in id order (keyset pages)
--   ix_products_store_category (store_id, category, id): the same, filtered by category
--   ftx_products_title         word search on title across all stores
-- The first FULLTEXT index rebuilds the table, so writes to products wait while it runs.
USE shopdb;

ALTER TABLE products
  ADD INDEX ix_products_store (store_id),
  ADD INDEX ix_products_store_category (store_id, category),
  ADD FULLTEXT INDEX ftx_products_title (title);
