# Section 1 — Accounts, roles and the admin panel

## What it covers

- Sign-up as a **customer**, or as a **merchant** (which opens a tenant and its first store).
- Sign-in with JWT, four roles: **visitor** (no token), **customer**, **merchant**, **admin**.
- Admin panel: platform numbers, accounts (search, suspend/activate), stores (suspend/activate with a
  reason), activity log.
- Merchant tenant context, ready for Section 4.
- Building blocks for the other sections: `active_stores` view (Section 2), `customerIdInStore()`
  (Section 3), `audit_log` (Kibana later).

## Data model

The kit's schema has no logins at all. We add five tables and one view next to it
(`db/migrations/001–003`) and change none of the kit's tables.

```
app_users ──< tenant_members >── tenants ──< stores ──< customers
    │                                           │           │
    └──────────────< customer_links >───────────┴───────────┘
store_moderation (0..1 per store)      audit_log (append-only, no FKs)
```

| Table | Why |
|---|---|
| `app_users` | One login per person. Email unique **globally**, because authentication is per user, not per tenant (T03 slide 6). |
| `tenant_members` | Which tenant a merchant login works for. PK `(tenant_id, user_id)` = tenant first (T03 rule 2). |
| `customer_links` | The kit's `customers` are per store (`UNIQUE (store_id, email)`). One shopper gets one `customers` row in each store they buy from; this table links them. |
| `store_moderation` | Admin suspend/activate. Kept outside `stores` so the kit table stays as the instructor wrote it. |
| `audit_log` | Who did what, when. Append-only like the kit's `events`: no FKs, cheap inserts, later shipped to Elasticsearch/Kibana. |
| view `active_stores` | Stores minus suspended ones. Section 2 reads this instead of `stores`. MERGE view = no extra cost. |

### Demo data
`002_section1_seed.sql` creates the admin, one owner login per kit tenant (`owner<id>@marketnest.test`)
and one shopper — with **one set-based `INSERT … SELECT`** each, not 180 round trips (T01, "chatty
application"). All use the bcrypt hash of `MarketNest@2026`.

## How the course topics show up

| Topic | Where in Section 1 |
|---|---|
| **T01 Query processing** | `db/explain/section1.sql`: every admin/login query with its plan. Login is a `const` lookup on `uq_app_users_email`; the stores page counts orders only for the 20 stores on the page, each an index-only range on `ix_orders_store` (the kit's `fk_orders_store` until Section 4's migration 006 replaced it; `db/explain/section1-results.txt` was measured before that, so it still shows the old name). Seen in practice: with 98 % merchants, the optimizer filters by role on the PK instead of using `ix_app_users_role` (selectivity), and switches to the index for `role='admin'`. |
| **T02 Indexing** | InnoDB appends the PK to secondary indexes, so `KEY (role)` serves `WHERE role=? AND id<? ORDER BY id DESC` and `KEY (tenant_id)` on `audit_log` serves "newest activity of a tenant" with no sort. Prefix `LIKE 'abc%'` → range on the unique email index. Keyset pagination (`id < :after`) instead of `OFFSET` (use-the-index-luke). Only indexes that a named query needs. |
| **T03 Multi-tenant design** | Tenant resolved **once**, at login, stored in the JWT, read with `tenantOf(req.user)` — never from the URL. Tenant-first keys. Nothing tenant-specific in pooled connection state. Login identity global, tenant data tenant-scoped. |
| **T04 Transactions** | Merchant sign-up = 4 tables + audit row in one transaction (`withTransaction`). Failed-login counter updated **atomically in SQL** (`failed_logins = failed_logins + 1`), not read-modify-write (the "320 orders for 100 units" lost update). Audit rows written with the same connection so they commit/roll back with the change. bcrypt runs **before** the transaction so no locks are held during slow work. |
| **T05 Concurrency control** | `SELECT … FOR UPDATE` before changing an account status; one fixed lock order (store → store_moderation). Deadlock (1213) and lock-wait timeout (1205) victims are retried with backoff in `withTransaction`. `customerIdInStore()` is safe when the same shopper checks out twice at once (upserts on unique keys, `LAST_INSERT_ID(id)` trick). |
| **Ch. 9 Application development** | Three layers (routes → auth/tenant middleware → data access), connection pool, least privilege: the API runs as the kit's `app` user (DML only); DDL runs as a separate migration user. Passwords bcrypt-hashed, constant-time-ish login (dummy hash for unknown emails), rate limiting, account lockout. |

## Security choices

- Passwords: bcrypt cost 10, 8–72 characters (bcrypt ignores bytes after 72).
- JWT signed with `JWT_SECRET`, 2 h lifetime. Each request also re-checks `app_users.status` by PK, so a
  suspension works immediately (later: cache in Redis with the sessions).
- 5 wrong passwords → locked for 15 minutes; 10 login attempts per minute per IP.
- Unknown email and wrong password give the same answer and take the same time.

## Tests

`npm run test:api` (API running) — 23 checks: registration, duplicates, merchant atomicity, role
guards (401/403), tenant isolation, keyset pages, suspension takes effect on the old token,
lockout after 5 failures, audit feed.

## Later in the course

- **Redis** (with Section 3): sessions / token deny-list, cache of the per-request status check.
- **Kibana**: ship `audit_log` (and the kit's `events`) to Elasticsearch; dashboards for logins,
  failed logins, suspensions per tenant.
- **Partitioning/sharding (T06)**: `audit_log` grows forever → `PARTITION BY RANGE` on time and drop
  old partitions; every table here already carries `tenant_id` where a shard key needs it.
