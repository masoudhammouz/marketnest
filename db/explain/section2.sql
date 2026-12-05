-- Section 2 — catalogue and search queries with EXPLAIN ANALYZE.
-- Run after migration 004, from the backend folder:  npx tsx scripts/explain.ts section2
-- (IGNORE INDEX gives the "before" plan without dropping anything from the shared database.)
USE shopdb;

-- 1a. One store's category page WITHOUT the new indexes
EXPLAIN ANALYZE
SELECT id, title, price FROM products IGNORE INDEX (ix_products_store, ix_products_store_category)
WHERE store_id = 1 AND is_active = 1 AND category = (SELECT category FROM products WHERE id = 1) AND id > 0
ORDER BY id LIMIT 21;

-- 1b. The same page WITH the indexes
EXPLAIN ANALYZE
SELECT id, title, price FROM products
WHERE store_id = 1 AND is_active = 1 AND category = (SELECT category FROM products WHERE id = 1) AND id > 0
ORDER BY id LIMIT 21;

-- 2. One store, all categories, keyset page
EXPLAIN ANALYZE
SELECT id, title, price FROM products
WHERE store_id = 1 AND is_active = 1 AND id > 20
ORDER BY id LIMIT 21;

-- 3a. Search with LIKE '%word%': a B-tree cannot seek on a leading wildcard
EXPLAIN ANALYZE
SELECT p.id, p.title FROM products p JOIN active_stores s ON s.id = p.store_id
WHERE p.title LIKE '%cotton%' AND p.is_active = 1 AND p.id > 0
ORDER BY p.id LIMIT 21;

-- 3b. The same search with the FULLTEXT index
EXPLAIN ANALYZE
SELECT p.id, p.title FROM products p JOIN active_stores s ON s.id = p.store_id
WHERE MATCH(p.title) AGAINST ('+cotton*' IN BOOLEAN MODE) AND p.is_active = 1 AND p.id > 0
ORDER BY p.id LIMIT 21;

-- 4. Store lookup by slug (uq_stores_slug) through the view
EXPLAIN ANALYZE
SELECT id, name, slug, currency FROM active_stores WHERE slug = (SELECT slug FROM stores WHERE id = 1);

-- 5. Product details: two primary-key lookups plus store_moderation
EXPLAIN ANALYZE
SELECT p.id, p.title, s.name FROM products p JOIN active_stores s ON s.id = p.store_id
WHERE p.id = 1 AND p.is_active = 1;
