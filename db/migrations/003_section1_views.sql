-- MarketNest — Section 1: a view the storefront (Section 2) can use instead of `stores`,
-- so a store an admin suspended disappears from browsing and search in one place.
-- MySQL merges this view into the outer query (algorithm MERGE), so it costs nothing extra:
-- EXPLAIN shows stores + an eq_ref lookup on store_moderation's primary key.
USE shopdb;

CREATE OR REPLACE ALGORITHM = MERGE VIEW active_stores AS
SELECT s.*
FROM stores s
LEFT JOIN store_moderation m ON m.store_id = s.id
WHERE m.status IS NULL OR m.status = 'active';
