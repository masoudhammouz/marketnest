# Setup, full data and speed

**Group 11 · MarketNest · Masoud**

## The platform
MarketNest is a multi-tenant marketplace. The kit's 180 tenants own 200 stores. Shoppers browse, search, and check
out across stores, merchants manage their own stores, and the admin manages accounts and stores. Stack: React and
TypeScript, Express with raw SQL through `mysql2` (no ORM, so every query is visible and explainable), and MySQL 8.0
with the course kit's 8 tables. We add 7 tables and 8 migrations next to the kit's tables, without changing them.
Elasticsearch, Kibana and the T08/T06 extra MySQL servers run in Docker.

**Tenancy model:** shared schema. Every tenant-owned row carries `tenant_id` and/or `store_id`. The merchant's tenant
comes from the signed login token, never from the URL or the body, and it is the first condition of every merchant
query (`WHERE tenant_id = ? AND ...`). Every store-level index starts with `store_id`.

## The full dataset (`db/evidence/setup/`)
One script, `load-full.sh`, generates the kit's full dataset and loads it into `shopdb_full`: **71.9 million rows**
(events 44.0M, order items 14.4M, orders 6.0M, payments 5.98M, customers 1.5M, products 60k, 200 stores, 180 tenants)
in about 16 minutes. Then `npm run full:migrate` adds our tables and indexes. The demo laptop gives WSL 12 GB, with a
4 GB InnoDB buffer pool and a 2 GB redo log. All 90 end-to-end checks (`npm run full:test`) pass on this data.

## Tenant isolation: an attack that fails (`db/evidence/tenant/isolation-shopdb_full.md`)
`npm run full:isolation` signs in as the merchant of tenant 1 and attacks a store of tenant 2 through the real API.
It makes 12 attempts: listing its products, also with `tenantId=2` added to the URL; setting a price to 0.01; hiding a
product; taking stock; reading and cancelling an order; reading sales; renaming the store; a forged token claiming
tenant 2; a shopper account; and no account.

**All 12 are refused.** The forged token gets 401, the shopper gets 403, and every foreign id gets 404, exactly like an
id that does not exist, so the attacker cannot even learn which ids are taken. The victim's rows are identical in the
database before and after.

## Speed on the full data (`db/evidence/speed/speed-shopdb_full.md`, `npm run full:speed`)
Each call is measured through the API, on store 1, the largest store (719k orders), median of 5.

| Page | Median | Target |
|---|---:|---:|
| Store list · store products (page 1 and 2) · product page | 2–6 ms | < 1 s |
| Add to cart · cart · checkout · my orders · order details | 3–22 ms | < 1 s |
| Search ("Travel", "Organic Cotton") | 9–17 ms | < 2 s |
| Seller: products · pending orders · all orders | 3–25 ms | < 2 s |
| Seller: sales, last 30 / 90 days | 345 / 1,280 ms | < 2 s |
| Admin: stats · stores · users · audit | 2–644 ms | < 2 s |

Every page is within target. The slowest is the 90-day sales chart of the largest store: it aggregates tens of thousands of
orders. It is index-driven (`ix_orders_store_created`); its cost is the amount of data, not a scan. Pages that list
data use keyset pagination (`WHERE id < ? ORDER BY id DESC LIMIT n`), so page 1000 costs the same as page 1.
