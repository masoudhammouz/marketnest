-- MarketNest — Section 1: accounts, roles, admin
-- Adds tables NEXT TO the capstone-kit schema (sql/schema.sql). The 8 kit tables are not changed,
-- so the kit's loader, workload and evidence script keep working.
--
-- Design notes (DB-102 topics):
--  * T03 slide 6: "authentication is per user, not per tenant". A login identity (app_users) is
--    platform-level, so its email is unique globally. Tenant-owned rows stay scoped by tenant:
--    a shopper becomes a row in shopdb.customers (UNIQUE (store_id, email)) per store they buy from,
--    linked through customer_links.
--  * T03 rule 1/2: every tenant-owned table carries tenant_id, and its indexes start with it.
--  * T02: every index below is written for a named query (see db/explain/section1.sql);
--    InnoDB appends the primary key to each secondary index, so KEY (role) is really (role, id).
--  * T04/T05: multi-table writes (merchant sign-up, suspending a store) run in one transaction
--    in the backend, locking rows in a fixed order (user -> tenant -> store).

USE shopdb;

-- 1. Login identity (platform level, not tenant-owned)
CREATE TABLE app_users (
  id              BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  email           VARCHAR(190)      NOT NULL,
  password_hash   CHAR(60)          NOT NULL,            -- bcrypt, never the password
  full_name       VARCHAR(120)      NOT NULL,
  country_code    CHAR(2)           NOT NULL DEFAULT 'PS', -- copied to shopdb.customers on a first order
  role            ENUM('customer','merchant','admin') NOT NULL,
  status          ENUM('active','suspended')          NOT NULL DEFAULT 'active',
  failed_logins   SMALLINT UNSIGNED NOT NULL DEFAULT 0,  -- updated atomically (no lost update, T04)
  locked_until    DATETIME          NULL,
  last_login_at   DATETIME          NULL,
  created_at      DATETIME          NOT NULL,            -- UTC
  updated_at      DATETIME          NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_app_users_email (email),                 -- login lookup + email LIKE 'prefix%' search
  KEY ix_app_users_role (role)                           -- admin list: WHERE role=? AND id<? ORDER BY id DESC
) ENGINE=InnoDB;

-- 2. Which tenant (merchant account) a merchant user works for
CREATE TABLE tenant_members (
  tenant_id       INT UNSIGNED      NOT NULL,
  user_id         BIGINT UNSIGNED   NOT NULL,
  member_role     ENUM('owner','staff') NOT NULL DEFAULT 'owner',
  created_at      DATETIME          NOT NULL,
  PRIMARY KEY (tenant_id, user_id),                      -- tenant first (T03 rule 2)
  KEY ix_tenant_members_user (user_id),                  -- login: "which tenant is this user in?"
  CONSTRAINT fk_tm_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id),
  CONSTRAINT fk_tm_user   FOREIGN KEY (user_id)   REFERENCES app_users (id)
) ENGINE=InnoDB;

-- 3. A shopper's identity in one store (created on their first order there — used by Section 3)
CREATE TABLE customer_links (
  user_id         BIGINT UNSIGNED   NOT NULL,
  store_id        INT UNSIGNED      NOT NULL,
  tenant_id       INT UNSIGNED      NOT NULL,
  customer_id     BIGINT UNSIGNED   NOT NULL,
  created_at      DATETIME          NOT NULL,
  PRIMARY KEY (user_id, store_id),                       -- "my customer row in store X"
  UNIQUE KEY uq_customer_links_store_customer (store_id, customer_id),
  CONSTRAINT fk_cl_user     FOREIGN KEY (user_id)     REFERENCES app_users (id),
  CONSTRAINT fk_cl_store    FOREIGN KEY (store_id)    REFERENCES stores (id),
  CONSTRAINT fk_cl_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
) ENGINE=InnoDB;

-- 4. Admin moderation of stores. No row = active. Kept outside `stores` so the kit table is unchanged.
CREATE TABLE store_moderation (
  store_id        INT UNSIGNED      NOT NULL,
  tenant_id       INT UNSIGNED      NOT NULL,
  status          ENUM('active','suspended') NOT NULL,
  reason          VARCHAR(255)      NULL,
  changed_by      BIGINT UNSIGNED   NOT NULL,
  changed_at      DATETIME          NOT NULL,
  PRIMARY KEY (store_id),
  KEY ix_store_moderation_tenant (tenant_id, status),
  CONSTRAINT fk_sm_store FOREIGN KEY (store_id)   REFERENCES stores (id),
  CONSTRAINT fk_sm_admin FOREIGN KEY (changed_by) REFERENCES app_users (id)
) ENGINE=InnoDB;

-- 5. Append-only activity log (admin "monitor activity"; shipped to Elasticsearch/Kibana later).
-- Like the kit's events table: no foreign keys, so inserts stay cheap and old rows can be purged.
CREATE TABLE audit_log (
  id              BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  tenant_id       INT UNSIGNED      NULL,                -- NULL = platform-level action
  actor_user_id   BIGINT UNSIGNED   NULL,                -- NULL = anonymous (failed login)
  action          VARCHAR(60)       NOT NULL,            -- 'auth.login', 'admin.store.suspend', ...
  target_type     VARCHAR(30)       NULL,
  target_id       BIGINT UNSIGNED   NULL,
  ip              VARCHAR(45)       NULL,
  details         JSON              NULL,
  created_at      DATETIME(3)       NOT NULL,
  PRIMARY KEY (id),                                      -- id order = time order: the admin feed reads the PK backwards
  -- InnoDB appends the PK to every secondary index, so these are really (tenant_id, id) and
  -- (actor_user_id, id): "one tenant's newest activity" is a backward range scan, no sort.
  KEY ix_audit_tenant (tenant_id),
  KEY ix_audit_actor (actor_user_id)
) ENGINE=InnoDB;
