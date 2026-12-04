-- MarketNest — Section 1 demo accounts (development only).
-- Every demo account uses the password:  MarketNest@2026
-- The hash below is bcrypt(cost 10) of that password, so no plain text is stored.
--
-- Set-based seeding (one INSERT ... SELECT per kind, not one round trip per row — T01, "chatty application"):
--   * 1 platform admin            admin@marketnest.test
--   * 1 owner login per tenant    owner<tenant_id>@marketnest.test   (180 tenants at every scale)
--   * 1 demo shopper              shopper@marketnest.test

USE shopdb;

SET @demo_hash := '$2b$10$Ce1942WYkNjgCoyNGEeKyOymiRiih.lakdMPD89i9eXiJ27ri3d5m';
SET @now := UTC_TIMESTAMP();

INSERT INTO app_users (email, password_hash, full_name, role, created_at, updated_at)
VALUES ('admin@marketnest.test',   @demo_hash, 'Platform Admin', 'admin',    @now, @now),
       ('shopper@marketnest.test', @demo_hash, 'Demo Shopper',   'customer', @now, @now);

INSERT INTO app_users (email, password_hash, full_name, role, created_at, updated_at)
SELECT CONCAT('owner', t.id, '@marketnest.test'), @demo_hash, CONCAT(t.name, ' (owner)'),
       'merchant', t.created_at, @now
FROM tenants t
ORDER BY t.id;

INSERT INTO tenant_members (tenant_id, user_id, member_role, created_at)
SELECT t.id, u.id, 'owner', t.created_at
FROM tenants t
JOIN app_users u ON u.email = CONCAT('owner', t.id, '@marketnest.test');   -- uq_app_users_email lookup per tenant
