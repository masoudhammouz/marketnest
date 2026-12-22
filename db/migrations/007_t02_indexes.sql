-- MarketNest — T02: indexes for the slow queries found in T01 (db/evidence/t01/results-shopdb_full.md).
-- Adds indexes only: no column or row changes. Measured before/after with backend/scripts/t02-indexes.ts.
--
-- events (44M rows on shopdb_full, and the kit gives it no secondary index at all)
--   ix_events_session_type_time (session_id, event_type, occurred_at)
--        T01 #1 "events of one session": equality on session_id, ~5 rows per session, so the sort
--        on occurred_at is free. The same index answers the NOT EXISTS probe of #5
--        (session_id = ? AND event_type = 'order_placed'): one index for two queries.
--   ix_events_store_time_type (store_id, occurred_at, event_type)
--        T01 #3 "event counts of a store in the last N days": equality, then a range, and
--        event_type is in the index, so the GROUP BY reads index entries only (covering).
--        It is also the outer filter of #5 (event_type is checked inside the index).
--        Leading store_id follows the T03 rule (tenant/store key first).
--   ix_events_product_type_session (product_id, event_type, session_id)
--        T01 #4 "distinct sessions that viewed a product": two equalities, and session_id is in
--        the index, so COUNT(DISTINCT session_id) never reads the table.
-- orders (6M rows)
--   uq_orders_number UNIQUE (order_number)
--        T01 #2 "find an order by its number": one index dive instead of reading 6M rows.
--        UNIQUE because an order number must identify one order; checked for duplicates first
--        (t02-indexes.ts prints the check). The checkout now inserts a unique placeholder
--        before it knows the id (routes/orders.ts), so checkouts never wait on each other here.
--   ix_orders_created_status_total (created_at, status, total)
--        T01 #6 "platform revenue per day": no store_id in this report, so the (store_id, ...)
--        indexes of migration 006 cannot help. Range on created_at, and status/total come from
--        the index (covering), so only the last N days of index entries are read.
--   ix_orders_store_city_created (store_id, shipping_city, created_at)
--        T01 #9 "a store's orders to one city, newest first": two equalities, then the newest
--        50 entries already in order, instead of walking all of the store's orders.
-- customers (1.5M rows)
--   ix_customers_store_last_name (store_id, last_name)
--        T01 #8 "customer search by last-name prefix": LIKE 'Fra%' has no leading wildcard,
--        so it is a range inside one store.
-- Not indexed: T01 #7 (already index-driven, the cost is the amount of data) and #10 (fast).
--
-- Each ALTER builds its indexes online (ALGORITHM=INPLACE, LOCK=NONE): reads and writes go on.
-- On shopdb_full the three events indexes take several minutes each. That is expected.
USE shopdb;

ALTER TABLE events
  ADD INDEX ix_events_session_type_time (session_id, event_type, occurred_at),
  ADD INDEX ix_events_store_time_type (store_id, occurred_at, event_type),
  ADD INDEX ix_events_product_type_session (product_id, event_type, session_id),
  ALGORITHM = INPLACE, LOCK = NONE;

ALTER TABLE orders
  ADD UNIQUE INDEX uq_orders_number (order_number),
  ADD INDEX ix_orders_created_status_total (created_at, status, total),
  ADD INDEX ix_orders_store_city_created (store_id, shipping_city, created_at),
  ALGORITHM = INPLACE, LOCK = NONE;

ALTER TABLE customers
  ADD INDEX ix_customers_store_last_name (store_id, last_name),
  ALGORITHM = INPLACE, LOCK = NONE;
