# Tenant isolation: a merchant attacks another tenant's store (`shopdb_full`)

- run: 2026-12-22T10:50:06.316Z; reproduce: `npm run full:isolation` with the API running
- attacker: owner1@marketnest.test, signed in as merchant of tenant 1 (Rodriguez Figueroa and Sanchez), own stores: 1, 181
- victim: store 2 "Doyle Ltd Shop" of tenant 2 (Doyle Ltd); product 2544, order 6120019
- rule (backend/src/routes/merchant.ts): the tenant comes from the signed token, never from the URL or the body,
  and is the first condition of every query, e.g. `UPDATE products SET ... WHERE tenant_id = ? AND id = ?`

| # | attempt | request | HTTP | answer |
|---|---|---|---:|---|
| 1 | list the victim store's products | `GET /merchant/products?storeId=2` | 200 | 0 rows |
| 2 | same, with the victim's tenant id added to the URL | `GET /merchant/products?storeId=2&tenantId=2` | 200 | 0 rows |
| 3 | set the price of a victim product to 0.01 | `PATCH /merchant/products/2544` `{"price":0.01}` | 404 | Product not found |
| 4 | hide the victim product from the shop | `PATCH /merchant/products/2544` `{"isActive":false}` | 404 | Product not found |
| 5 | take 100 units of its stock | `PATCH /merchant/products/2544/stock` `{"delta":-100}` | 404 | Product not found |
| 6 | read a victim order (customer name, address) | `GET /merchant/orders/6120019` | 404 | Order not found |
| 7 | cancel that order | `PATCH /merchant/orders/6120019/status` `{"status":"cancelled"}` | 404 | Order not found |
| 8 | read the victim store's sales | `GET /merchant/sales?storeId=2` | 404 | Store not found |
| 9 | rename the victim store | `PATCH /merchant/stores/2` `{"name":"Hacked"}` | 404 | Store not found |
| 10 | forged token claiming tenant 2 | `PATCH /merchant/products/2544` `{"price":0.01}` | 401 | Session expired, please sign in again |
| 11 | a shopper account on the merchant API | `GET /merchant/orders/6120019` | 403 | Not allowed for your account type |
| 12 | no account at all | `GET /merchant/orders/6120019` | 401 | Please sign in |

The victim's rows, read from the database before and after:

| row | before | after |
|---|---|---|
| product | {"title":"Modern Ceramic Planter","price":"49.83","stock_qty":219,"is_active":1} | {"title":"Modern Ceramic Planter","price":"49.83","stock_qty":219,"is_active":1} |
| order | {"status":"pending","total":"49.83"} | {"status":"pending","total":"49.83"} |
| store | {"name":"Doyle Ltd Shop","currency":"JOD"} | {"name":"Doyle Ltd Shop","currency":"JOD"} |

404, not 403: for another tenant's id the API answers exactly as for an id that does not exist, so an attacker cannot even
learn which ids belong to other tenants.

PASS: all 12 attempts were refused and the victim's rows are unchanged.
