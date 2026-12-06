-- MarketNest — Section 4: indexes for the seller dashboard.
-- Adds indexes only: no column or row of the kit's `orders` table changes.
-- The kit leaves orders(created_at) and orders(status) unindexed on purpose (sql/schema.sql), so a
-- store's sales summary and its "orders by status" list had to read every order of the store
-- through fk_orders_store. Store 1 has ~144k orders, so that is the query this section fixes.
--   ix_orders_store_created  (store_id, created_at): sales summary for the last N days is a range
--                            on one store's rows, and "the store's newest order" is one dive
--   ix_orders_store_status   (store_id, status) — InnoDB appends the PK, so really
--                            (store_id, status, id): "pending orders of my store, newest first"
--                            is a backward range that stops after one page (keyset, no OFFSET)
--   ix_orders_store          (store_id) — really (store_id, id). It replaces fk_orders_store, the index
--                            InnoDB made by itself for FOREIGN KEY fk_orders_store: MySQL silently drops
--                            that implicit index as soon as another index starting with store_id exists.
--                            Replacing it by name in the same ALTER keeps exactly one (store_id, id)
--                            index for the unfiltered order list (ORDER BY id DESC) and the admin's
--                            per-store order count, whether or not the down file ran before.
-- All start with store_id (T03 rule 2). One ALTER, so they are added together or not at all.
-- InnoDB builds secondary indexes online (ALGORITHM=INPLACE, LOCK=NONE): checkout keeps working.
USE shopdb;

ALTER TABLE orders
  DROP INDEX fk_orders_store,
  ADD INDEX ix_orders_store (store_id),
  ADD INDEX ix_orders_store_created (store_id, created_at),
  ADD INDEX ix_orders_store_status (store_id, status),
  ALGORITHM = INPLACE, LOCK = NONE;
