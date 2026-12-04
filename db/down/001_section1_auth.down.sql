-- Removes the Section 1 tables (children first).
-- Run this BEFORE the kit's scripts/load.sh: load.sh drops `tenants`, `stores` and `customers`,
-- and MySQL refuses while our foreign keys still point at them (error 3730).
USE shopdb;
DROP VIEW IF EXISTS active_stores;
DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS store_moderation;
DROP TABLE IF EXISTS customer_links;
DROP TABLE IF EXISTS tenant_members;
DROP TABLE IF EXISTS app_users;
