-- Replace the sample IDs with one test shopper and one order they placed.
USE shopdb;

-- 1. The cart fetch uses the user-led primary key, with lookups by product and store ID.
EXPLAIN ANALYZE
SELECT c.product_id, c.store_id, c.tenant_id, s.name, s.currency, p.title, p.price,
       p.stock_qty, c.quantity, p.price * c.quantity,
       (a.id IS NOT NULL AND p.is_active = 1) AS available
FROM cart_items c
JOIN products p ON p.id = c.product_id AND p.tenant_id = c.tenant_id AND p.store_id = c.store_id
JOIN stores s ON s.id = c.store_id AND s.tenant_id = c.tenant_id
LEFT JOIN active_stores a ON a.id = s.id
WHERE c.user_id = 1 ORDER BY c.product_id;

-- 2. History reads the shopper's store links and the kit's orders customer index.
EXPLAIN ANALYZE
SELECT o.id, o.order_number, o.status, o.currency, o.total, o.item_count, o.created_at, s.name
FROM customer_links c
JOIN orders o ON o.customer_id = c.customer_id AND o.tenant_id = c.tenant_id AND o.store_id = c.store_id
JOIN stores s ON s.id = o.store_id AND s.tenant_id = o.tenant_id
WHERE c.user_id = 1 ORDER BY o.id DESC LIMIT 21;

-- 3. The ownership check starts from one order ID and checks the user's link to its store.
EXPLAIN ANALYZE
SELECT o.id, o.order_number, o.status, o.currency, o.total, o.item_count, o.created_at,
       s.name, o.tenant_id, o.shipping_country, o.shipping_city, o.subtotal, o.shipping_fee,
       o.discount, o.updated_at
FROM customer_links c
JOIN orders o ON o.customer_id = c.customer_id AND o.tenant_id = c.tenant_id AND o.store_id = c.store_id
JOIN stores s ON s.id = o.store_id AND s.tenant_id = o.tenant_id
WHERE c.user_id = 1 AND o.id = 1;

-- 4. The detail query uses the kit's order_items order index after ownership has been checked.
EXPLAIN ANALYZE
SELECT i.id, i.product_id, p.title, i.quantity, i.unit_price, i.line_total
FROM order_items i JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
WHERE i.tenant_id = 1 AND i.order_id = 1 ORDER BY i.id;
