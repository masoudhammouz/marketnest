# Section 4 · Seller dashboard

A merchant signs in and opens **My store**. The page has four tabs for the selected store:

- **Overview**: orders, revenue and average order for the last 7, 30 or 90 days up to a chosen
  day, plus revenue per day, totals by status and the top 5 products. Cancelled and refunded
  orders are not counted as sales. The kit's data stops on 2026-09-13, so the page offers
  *Show up to the latest order*.
- **Products**: newest first, search by title or SKU, filter by category, add a product, edit it
  (SKU, title, category, price, visible in the shop), and add or remove stock (`+10`, `-2`).
- **Orders**: newest first, filter by status, open an order to see its lines, payments and
  customer, and move it to its next status.
- **Settings**: store name and currency. The slug (the store's link) does not change.

Try it with `owner1@marketnest.test` / `MarketNest@2026` (store 1, the biggest store in the kit).

## API

All routes are under `/api/merchant` and require the merchant role.

| Method and path | Input and result |
|---|---|
| `GET /stores` | The tenant and its stores (Section 1) |
| `PATCH /stores/:id` | `{ name?, currency? }` → the updated store |
| `GET /products?storeId=&q=&category=&after=&limit=` | Keyset page of the store's products, newest first |
| `GET /categories?storeId=` | The store's distinct categories |
| `POST /products` | `{ storeId, sku, title, category, price, stockQty?, isActive? }` → 201. A repeated SKU in the store → 409 |
| `PATCH /products/:id` | Any of `{ sku, title, category, price, isActive }` |
| `PATCH /products/:id/stock` | `{ delta }` adds (or with a minus, removes) units. Below zero → 409 |
| `GET /orders?storeId=&status=&after=&limit=` | Keyset page of the store's orders, newest first |
| `GET /orders/:id` | Order with lines, payments, customer and `nextStatuses` |
| `PATCH /orders/:id/status` | `{ status }` → moves the order. A move that isn't allowed → 409 |
| `GET /sales?storeId=&days=&to=` | Summary for `days` (1–90, default 30) ending on `to` (`YYYY-MM-DD`, default today) |

Order statuses move only forward:

```
pending → paid → fulfilled → shipped → delivered
   ↓        ↓        ↓                     ↓
cancelled  refunded  refunded           refunded
```

- **paid**: the order's `authorized` payment becomes `captured` (cash on delivery was collected).
- **cancelled** (only from pending): every line's units go back into stock and the `authorized`
  payment becomes `failed`.
- **refunded**: like the kit's own data, the captured payment stays and a second payment row
  with status `refunded` records the refund. Stock does not change (the goods were sold).

## Tenant isolation (T03)

The first line of every route is `const tenantId = tenantOf(req.user)`, and every query's `WHERE`
starts with `tenant_id = ?`, even when the row is found by its id:
`WHERE tenant_id = ? AND id = ?`. An id from the URL or the body is only ever looked up inside the
merchant's own tenant, so another merchant's store, product or order is simply *not found* (404).
It doesn't matter which id is sent. `npm run test:merchant` checks this for products, stock,
stores, sales and orders of another tenant.

## Transactions and concurrency (T04, T05)

- **Stock is changed in SQL, never read → compute → write.** `PATCH /products/:id/stock` runs one
  statement: `UPDATE products SET stock_qty = stock_qty + ? WHERE tenant_id = ? AND id = ? AND stock_qty + ? >= 0`.
  The database adds the delta to the value it holds at that moment, so a checkout selling units at
  the same time is never overwritten (no lost update). The condition stops stock going below zero.
  The test sends five `+2` requests at once and checks that all ten units arrive.
- **Order status runs in `withTransaction` with `SELECT … FOR UPDATE`.** The order row is locked
  first, so two staff clicking at the same time are serialized. The second one sees the status the
  first one wrote, and its move is refused if it's no longer allowed (the test cancels the same
  order twice at once: one 200 and one 409, and the stock goes back only once).
- **Cancelling locks in a fixed order**: the order row, then its products in ascending id. That is
  the same product order checkout (Section 3) uses, so a cancel and a checkout can't deadlock on
  two products. Stock, payments, the status and the `audit_log` row commit together or not at all.
- **Creating a product** takes a shared lock on the store row (`FOR SHARE`) while inserting, and
  `UNIQUE (store_id, sku)` from the kit schema rejects a repeated SKU (errno 1062 → 409).
- Every change writes an `audit_log` row inside the same transaction (`merchant.product.create`,
  `merchant.product.stock`, `merchant.order.status`, `merchant.store.update`, …), so the admin's
  activity feed shows what each merchant did.

## Indexes: query performance (T02)

The kit leaves `orders(created_at)` and `orders(status)` without an index on purpose. Before this
section, the store's sales summary and the "orders by status" list could only use
`fk_orders_store (store_id)`, which means reading **every** order of the store. For store 1 that's
about 144k orders on every page load.

`db/migrations/006_section4_seller_indexes.sql` adds these indexes. All of them start with
`store_id` (T03 rule 2):

| Index | Query it serves | Why |
|---|---|---|
| `ix_orders_store_created (store_id, created_at)` | Sales summary, the store's newest order | A 30-day window is a range on one store's rows; the newest order is one dive to the end of the range, with no sort |
| `ix_orders_store_status (store_id, status)` → really `(store_id, status, id)` | Orders filtered by status, newest first | InnoDB appends the primary key, so `ORDER BY id DESC LIMIT 21` is a backward range that reads 21 entries |
| `ix_orders_store (store_id)` → really `(store_id, id)` | Orders without a filter, newest first; the admin's order count per store | Replaces `fk_orders_store` (see below) |

**A MySQL detail we ran into:** InnoDB creates an index by itself for every foreign key
(`fk_orders_store` on `store_id`), and silently drops it as soon as another index that starts
with `store_id` exists, because that index can serve the foreign key now. Adding only
`(store_id, created_at)` would have taken the `(store_id, id)` index away from the unfiltered
order list, and the down file could not have removed our indexes ("needed in a foreign key
constraint"). So 006 replaces `fk_orders_store` with `ix_orders_store` by name in the same
`ALTER`, and the down file puts `fk_orders_store` back in the `ALTER` that drops ours. Up, down,
up always ends with the same indexes. The product list uses `ix_products_store` and `ix_products_store_category`
from Section 2. All lists use keyset pagination (`id < ?`), never `OFFSET`.

The indexes are built with `ALGORITHM = INPLACE, LOCK = NONE`, so checkouts keep running while
they are created. Like every index, they make each `INSERT INTO orders` a little more expensive
(two more B-tree entries). That's a good trade on a table that is read far more often per store
than it is written.

## Query plans

`db/explain/section4.sql` has each main query **before** (`IGNORE INDEX`, the plan without 006)
and **after**, on store 1 and the last 30 days of the kit's data. After 006 is applied, run from
`backend`:

```bash
npx tsx scripts/explain.ts section4     # writes db/explain/section4-results.txt
```

Compare `rows=` and `actual time=` between each `a` and `b` query for the report: the "before"
plans read all of store 1's orders, the "after" plans only the window or the 21 rows on the page.

## Setup and test

1. `006_section4_seller_indexes.sql` needs the migration account (the `app` user cannot create
   indexes). On the shared Azure database, Masoud applies it.
2. `npm run dev:api`, then `npm run test:merchant` → `all checks passed`. The test works only on a
   throwaway product it creates (hidden at the end) and on orders a throwaway shopper places for
   it, so it is safe on the shared database.
