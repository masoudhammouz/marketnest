-- MarketNest — Section 4 (seller dashboard): the main queries, BEFORE and AFTER 006.
-- Run AFTER db/migrations/006_section4_seller_indexes.sql is applied. The "before" queries use
-- IGNORE INDEX so only ix_orders_store (store_id, id) is left, which is exactly what the kit's
-- fk_orders_store index gave before 006:
--   npx tsx scripts/explain.ts section4        (from the backend folder) → section4-results.txt
-- Store 1 (tenant 1) is the biggest store in the kit (~144k orders), so the difference shows best there.
-- The window is the last 30 days of the kit's data (it stops on 2026-09-13).
USE shopdb;

-- 1a. Sales per day, BEFORE: only the store_id index helps, so MySQL reads every order
--     of store 1 (~144k rows, each one a lookup in the clustered index) and throws most away.
EXPLAIN ANALYZE
SELECT DATE_FORMAT(o.created_at, '%Y-%m-%d') AS day, COUNT(*) AS orders, SUM(o.total) AS revenue
FROM orders o IGNORE INDEX (ix_orders_store_created, ix_orders_store_status)
WHERE o.tenant_id = 1 AND o.store_id = 1
  AND o.created_at > '2026-08-14 23:59:59' AND o.created_at <= '2026-09-13 23:59:59'
  AND o.status NOT IN ('cancelled', 'refunded')
GROUP BY day ORDER BY day;

-- 1b. Sales per day, AFTER: a range on ix_orders_store_created (store_id, created_at) reads only the
--     orders inside the 30 days.
EXPLAIN ANALYZE
SELECT DATE_FORMAT(o.created_at, '%Y-%m-%d') AS day, COUNT(*) AS orders, SUM(o.total) AS revenue
FROM orders o
WHERE o.tenant_id = 1 AND o.store_id = 1
  AND o.created_at > '2026-08-14 23:59:59' AND o.created_at <= '2026-09-13 23:59:59'
  AND o.status NOT IN ('cancelled', 'refunded')
GROUP BY day ORDER BY day;

-- 2a. The store's newest order, BEFORE: read all of the store's orders, then sort them (filesort).
EXPLAIN ANALYZE
SELECT o.created_at FROM orders o IGNORE INDEX (ix_orders_store_created, ix_orders_store_status)
WHERE o.tenant_id = 1 AND o.store_id = 1 ORDER BY o.created_at DESC LIMIT 1;

-- 2b. AFTER: the index is already in created_at order, so MySQL reads it backwards and stops at
--     the first row (no sort).
EXPLAIN ANALYZE
SELECT o.created_at FROM orders o
WHERE o.tenant_id = 1 AND o.store_id = 1 ORDER BY o.created_at DESC LIMIT 1;

-- 3a. "Pending orders, newest first" (first page), BEFORE: walk the store's orders backwards
--     through the store_id index until 21 pending ones are found.
EXPLAIN ANALYZE
SELECT o.id, o.order_number, o.status, o.channel, o.currency, o.total, o.item_count,
       o.shipping_country, o.created_at, CONCAT(c.first_name, ' ', c.last_name) AS customer
FROM orders o IGNORE INDEX (ix_orders_store_created, ix_orders_store_status)
JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
WHERE o.tenant_id = 1 AND o.store_id = 1 AND o.status = 'pending'
ORDER BY o.id DESC LIMIT 21;

-- 3b. AFTER: ix_orders_store_status is really (store_id, status, id) (InnoDB appends the PK), so it is
--     a backward range that reads exactly 21 entries. Keyset paging (AND o.id < ?) keeps every page
--     this cheap; OFFSET would not.
EXPLAIN ANALYZE
SELECT o.id, o.order_number, o.status, o.channel, o.currency, o.total, o.item_count,
       o.shipping_country, o.created_at, CONCAT(c.first_name, ' ', c.last_name) AS customer
FROM orders o
JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
WHERE o.tenant_id = 1 AND o.store_id = 1 AND o.status = 'pending'
ORDER BY o.id DESC LIMIT 21;

-- 4. Top 5 products in the window: the same date range on orders, then the kit's
--    fk_items_order (order_id) for the lines and the products primary key.
EXPLAIN ANALYZE
SELECT i.product_id, p.title, SUM(i.quantity) AS units, SUM(i.line_total) AS revenue
FROM orders o
JOIN order_items i ON i.order_id = o.id AND i.tenant_id = o.tenant_id
JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
WHERE o.tenant_id = 1 AND o.store_id = 1
  AND o.created_at > '2026-08-14 23:59:59' AND o.created_at <= '2026-09-13 23:59:59'
  AND o.status NOT IN ('cancelled', 'refunded')
GROUP BY i.product_id, p.title ORDER BY revenue DESC LIMIT 5;

-- 5. One merchant's product list, newest first: ix_products_store (store_id, id) from 004,
--    tenant_id checked on the rows it reads.
EXPLAIN ANALYZE
SELECT p.id, p.sku, p.title, p.category, p.price, p.stock_qty, p.is_active
FROM products p
WHERE p.tenant_id = 1 AND p.store_id = 1
ORDER BY p.id DESC LIMIT 21;
