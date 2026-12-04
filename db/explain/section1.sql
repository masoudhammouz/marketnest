-- Section 1 — the queries behind login and the admin panel, with the plan we expect.
-- Run:  mysql -u root -p shopdb --table < db/explain/section1.sql
-- (or in the kit:  scripts/db.sh --table < ../marketnest/db/explain/section1.sql)
-- Keep the output for the milestone report: plan + actual rows + time (T01 Part 2).
USE shopdb;

-- 1. Login: one probe of uq_app_users_email (expected: "Single-row index lookup ... using uq_app_users_email")
EXPLAIN ANALYZE
SELECT id, email, password_hash, full_name, role, status, failed_logins, locked_until > UTC_TIMESTAMP()
FROM app_users WHERE email = 'owner1@marketnest.test';

-- 2. Merchant's tenant at login: ix_tenant_members_user
EXPLAIN ANALYZE
SELECT tenant_id FROM tenant_members WHERE user_id = 3 ORDER BY member_role = 'owner' DESC LIMIT 1;

-- 3. Admin users page, filtered by role, newest first, keyset pagination.
--    ix_app_users_role is really (role, id): equality on role, then a backward range on id — no sort.
--    Measured on our data: ~98 % of accounts are merchants, so the optimizer prefers walking the
--    PRIMARY key backwards and filtering role (low selectivity, T01). Try role = 'admin' to see it
--    switch to ix_app_users_role.
EXPLAIN ANALYZE
SELECT u.id, u.email FROM app_users u
LEFT JOIN tenant_members tm ON tm.user_id = u.id
WHERE u.role = 'merchant' AND u.id < 100
ORDER BY u.id DESC LIMIT 21;

-- 4. Admin email search: a prefix LIKE is a range on uq_app_users_email ('%owner' would be a full scan).
--    The few matches are then sorted by id (tiny sort, "limit input to 21 rows").
EXPLAIN ANALYZE
SELECT id, email FROM app_users WHERE email LIKE 'owner12%' ORDER BY id DESC LIMIT 21;

-- 5. Admin stores page: per-store counts are computed only for the 20 stores on the page,
--    each one an index-only range on an index that starts with store_id ("Covering index lookup").
EXPLAIN ANALYZE
SELECT s.id, s.name,
       (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id) AS products,
       (SELECT COUNT(*) FROM orders o WHERE o.store_id = s.id) AS orders
FROM stores s
JOIN tenants t ON t.id = s.tenant_id
LEFT JOIN store_moderation m ON m.store_id = s.id
WHERE s.id > 0
ORDER BY s.id LIMIT 21;

-- 6. One tenant's newest activity: ix_audit_tenant = (tenant_id, id), read backwards, no filesort
EXPLAIN ANALYZE
SELECT id, action, created_at FROM audit_log WHERE tenant_id = 1 ORDER BY id DESC LIMIT 21;

-- 7. The storefront's view of stores (for Section 2): merged into the query, store_moderation by PK
EXPLAIN FORMAT=TREE
SELECT id, name, slug FROM active_stores ORDER BY id LIMIT 20;
