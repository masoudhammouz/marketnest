# T01: the 10 slowest queries on `shopdb_full`

- generated 2026-12-18 18:50, MySQL 8.0.46-0ubuntu0.24.04.5
- load: kit workload, 8 threads for 300 s (`python3 workload/run_workload.py --target full --threads 8 --duration 300`)
- table sizes (InnoDB estimates): events 43,799,788, order_items 13,980,486, orders 5,806,220, payments 5,796,909, customers 1,489,454, products 59,656, stores 200, tenants 180
- ranked by TOTAL time (calls x average): what costs the server most, not only what is slowest once
- source: `performance_schema.events_statements_summary_by_digest`, cleared right before the workload
- reproduce: `bash db/evidence/t01/run.sh full`; raw files in `raw-shopdb_full/`

## Ranking

| # | calls | total s | avg ms | p95 ms | rows examined / sent | full scans | tmp tables (disk) | sorts | statement |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 52 | 1037.58 | 19953.5 | 20893.0 | 26,567,995 / 0 | 52 | 0 (0) | 52 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `id` , `event_type` , `product_id` , `oc...` |
| 2 | 89 | 467.03 | 5247.6 | 9120.1 | 6,000,009 / 1 | 89 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `id` , `store_id` , STATUS , `total` , `...` |
| 3 | 18 | 360.47 | 20026.3 | 20893.0 | 28,836,371 / 0 | 18 | 18 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `event_type` , COUNT ( * ) FROM EVENTS W...` |
| 4 | 17 | 340.24 | 20014.0 | 20893.0 | 25,726,536 / 0 | 17 | 17 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ COUNT ( DISTINCTROW `session_id` ) FROM ...` |
| 5 | 5 | 100.04 | 20007.5 | 20893.0 | 19,272,464 / 0 | 10 | 5 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ COUNT ( * ) FROM EVENTS `e` WHERE `e` . ...` |
| 6 | 16 | 75.55 | 4722.1 | 10964.8 | 6,000,026 / 17 | 16 | 16 (0) | 16 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ DATE ( `created_at` ) AS `d` , COUNT ( *...` |
| 7 | 30 | 13.0 | 433.3 | 1905.5 | 25,505 / 10 | 0 | 30 (0) | 30 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `p` . `id` , `p` . `title` , SUM ( `oi` ...` |
| 8 | 33 | 8.52 | 258.1 | 1380.4 | 3,565 / 19 | 0 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `id` , `email` , `first_name` , `last_na...` |
| 9 | 27 | 8.1 | 299.8 | 912.0 | 27,419 / 47 | 0 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `id` , `order_number` , `total` , `creat...` |
| 10 | 130 | 4.4 | 33.8 | 109.6 | 20 / 20 | 0 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `id` , `order_number` , STATUS , `total`...` |

## Plans

### #1: 52 calls, 1037.58 s in total

avg 19953.5 ms, p95 20893.0 ms, max 20047.8 ms; examined 26,567,995 rows per call, returned 0; 52 full scans, 52 without an index, 0 tmp tables (0 on disk), 52 sorts (5 rows sorted), 51 errors/timeouts.

Example that was explained (took 17099.8 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ id, event_type, product_id, occurred_at FROM events WHERE session_id = '105501ac8e44d1ed39bbd2558593b14d' ORDER BY occurred_at
```

```
-> Sort: `events`.occurred_at  (cost=4.48e+6 rows=43.8e+6) (actual time=20001..20001 rows=0 loops=1)
    -> Filter: (`events`.session_id = '105501ac8e44d1ed39bbd2558593b14d')  (cost=4.48e+6 rows=43.8e+6) (actual time=13372..20000 rows=5 loops=1)
        -> Table scan on events  (cost=4.48e+6 rows=43.8e+6) (actual time=1.96..17882 rows=41.7e+6 loops=1)

```

**Root cause:**

- **What the plan does:** `Table scan on events` reads 41.7M rows (actual time 1.96..17,882 ms), the filter `session_id = ?` keeps 5 of them, then the 5 rows are sorted by `occurred_at`. The Sort line shows actual time 20,001 ms with rows=0: this run was stopped by the 20 s `MAX_EXECUTION_TIME` hint before it returned, after 41.7M of the 43.8M estimated rows. The statistics say the same: 52 calls, 51 of them ended in a timeout, 0 rows sent, 26.6M rows examined per call, average 19,953 ms.
- **Why:** `events` has no secondary index at all (`schema.sql`: "no secondary indexes: on purpose"), so an equality on `session_id` has nothing to seek on and every row of a 43.8M-row table is read. The predicate itself is fine: plain equality on a `CHAR(32)` column, no function, no type conversion, and very selective (5 matching rows).
- **Fix to try in T02:** an index that starts with `session_id` and continues with `occurred_at`, i.e. `events(session_id, occurred_at)`: seek straight to the session's few rows, already in `occurred_at` order, so no scan and no sort. `events(session_id, event_type, occurred_at)` would also serve the probe inside #5; sorting about 5 rows costs nothing, so Saif can test which one is better.
- **Share of the top-10 time:** 43.0 % (1,037.6 s of 2,414.9 s). Because 51 of 52 calls were cut at 20 s, the real cost is higher than measured.

### #2: 89 calls, 467.03 s in total

avg 5247.6 ms, p95 9120.1 ms, max 11017.8 ms; examined 6,000,009 rows per call, returned 1; 89 full scans, 89 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 5370.7 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ id, store_id, status, total, created_at FROM orders WHERE order_number = 'S026-00027669'
```

```
-> Filter: (orders.order_number = 'S026-00027669')  (cost=619158 rows=580622) (actual time=3080..4666 rows=1 loops=1)
    -> Table scan on orders  (cost=619158 rows=5.81e+6) (actual time=1.7..4330 rows=6e+6 loops=1)

```

**Root cause:**

- **What the plan does:** `Table scan on orders` reads 6.0M rows (actual time 4,330 ms for the scan, 4,666 ms with the filter) and the filter `order_number = ?` returns 1 row. The optimizer expected 580,622 matching rows (`rows=580622`) because the column has no index and no statistics: it guessed. Statistics: 89 calls, 89 full scans, 6,000,009 rows examined per call for 1 returned, average 5,248 ms, maximum 11,018 ms, no timeouts.
- **Why:** there is no index on `order_number` (`schema.sql`: "unique by construction, NOT indexed (yet)"). The indexes of migration 006 all start with `store_id`, and this lookup has no `store_id`, so none of them can be used. The predicate is plain equality on a `VARCHAR(24)` against a string literal: no function, no conversion.
- **Fix to try in T02:** `UNIQUE` index on `orders(order_number)`: a one-row lookup instead of reading 6M rows. The schema comment says the number is unique by construction; Saif should check that no duplicates exist before creating a `UNIQUE` index, and that the order-number generation in Section 3 keeps it unique.
- **Share of the top-10 time:** 19.3 % (467.0 s).

### #3: 18 calls, 360.47 s in total

avg 20026.3 ms, p95 20893.0 ms, max 20175.3 ms; examined 28,836,371 rows per call, returned 0; 18 full scans, 18 without an index, 18 tmp tables (0 on disk), 0 sorts (0 rows sorted), 18 errors/timeouts.

Example that was explained:

```sql
SELECT /*+ MAX_EXECUTION_TIME (?) */ `event_type` , COUNT ( * ) FROM EVENTS WHERE `store_id` = ? AND `occurred_at` >= DATE_SUB ( ? , INTERVAL ? SQL_TSI_DAY ) GROUP BY `event_type`
```

```
not run: performance_schema kept no example of this statement.
```

**Root cause:**

- **What the plan does:** no plan was captured: `performance_schema` kept no example of this statement, so there was nothing to run `EXPLAIN ANALYZE` on. What the statistics show: 18 calls, all 18 ended in a timeout (average 20,026 ms), 28.8M rows examined per call before being cut (the table has about 43.8M), 0 rows sent, 18 full scans, 18 without an index, 18 temporary tables (the `GROUP BY event_type`).
- **Why:** `events` has no index beyond the primary key, so both conditions (`store_id = ?` and the `occurred_at` range) are tested on every row. The range is written on the bare column and compared with a value computed once (`DATE_SUB(constant, INTERVAL ...)`), so an index on `occurred_at` could be used: the predicate is not what blocks it, the missing index is. This reading comes from the statistics and the schema, not from a plan.
- **Fix to try in T02:** `events(store_id, occurred_at)`: one equality, then a range, so only that store's rows inside the time window are read. Adding `event_type` as a third column, `events(store_id, occurred_at, event_type)`, makes the index covering for this query (no table access); the `GROUP BY` temporary table stays. How many rows fall in the window depends on the `INTERVAL` parameter, which the evidence does not show, so the gain has to be measured.
- **Share of the top-10 time:** 14.9 % (360.5 s). Cut at 20 s, so the real cost is higher.

### #4: 17 calls, 340.24 s in total

avg 20014.0 ms, p95 20893.0 ms, max 20078.8 ms; examined 25,726,536 rows per call, returned 0; 17 full scans, 17 without an index, 17 tmp tables (0 on disk), 0 sorts (0 rows sorted), 17 errors/timeouts.

Example that was explained:

```sql
SELECT /*+ MAX_EXECUTION_TIME (?) */ COUNT ( DISTINCTROW `session_id` ) FROM EVENTS WHERE `product_id` = ? AND `event_type` = ?
```

```
not run: performance_schema kept no example of this statement.
```

**Root cause:**

- **What the plan does:** no plan was captured (no example kept). Statistics: 17 calls, all 17 timed out (average 20,014 ms), 25.7M rows examined per call before being cut, 0 rows sent, 17 full scans, 17 without an index, 17 temporary tables (the `COUNT(DISTINCT session_id)`).
- **Why:** no index on `events`, so `product_id = ?` and `event_type = ?` are tested on every row. Both are plain equalities (`product_id` is a nullable `BIGINT`, `event_type` an `ENUM`); nothing in the predicate prevents an index. Counted from the statistics and the schema, not from a plan.
- **Fix to try in T02:** `events(product_id, event_type, session_id)`: two equalities, and `session_id` is stored in the index, so the distinct count reads index entries only and never the table rows. For a very popular product the number of matching entries can still be large; the evidence does not say how large, so Saif has to measure it.
- **Share of the top-10 time:** 14.1 % (340.2 s). Cut at 20 s, so the real cost is higher.

### #5: 5 calls, 100.04 s in total

avg 20007.5 ms, p95 20893.0 ms, max 20019.9 ms; examined 19,272,464 rows per call, returned 0; 10 full scans, 5 without an index, 5 tmp tables (0 on disk), 0 sorts (0 rows sorted), 5 errors/timeouts.

Example that was explained:

```sql
SELECT /*+ MAX_EXECUTION_TIME (?) */ COUNT ( * ) FROM EVENTS `e` WHERE `e` . `store_id` = ? AND `e` . `event_type` = ? AND `e` . `occurred_at` >= DATE_SUB ( ? , INTERVAL ? SQL_TSI_DAY ) AND NOT EXISTS ( SELECT ? FROM EVENTS `x` WHERE `x` . `session_id` = `e` . `session_id` AND `x` . `event_type` = ? )
```

```
not run: performance_schema kept no example of this statement.
```

**Root cause:**

- **What the plan does:** no plan was captured (no example kept). Statistics: 5 calls, all 5 timed out (average 20,008 ms), 19.3M rows examined per call before being cut, 10 full scans for 5 calls (two per call), 5 without an index, 5 temporary tables. Two full scans per call fit a statement that reads `events` twice, the outer query and the `NOT EXISTS` subquery, both without an index; the join method itself cannot be read from the statistics.
- **Why:** the outer query filters `store_id`, `event_type` and an `occurred_at` range, and the correlated subquery looks up `session_id` and `event_type`; `events` has no index for either. Even with indexes the subquery runs once per qualifying outer row, so this shape stays the most expensive one on `events`.
- **Fix to try in T02:** two directions: `events(store_id, event_type, occurred_at)` for the outer filter (two equalities, then a range) and `events(session_id, event_type)` for the subquery probe (`events(session_id, event_type, occurred_at)` would be shared with #1). If it is still slow after that, the shape is the problem, not the missing index, and the abandoned-checkout figure would need a rewrite or a pre-aggregated table.
- **Share of the top-10 time:** 4.1 % (100.0 s). Cut at 20 s, so the real cost is higher.

### #6: 16 calls, 75.55 s in total

avg 4722.1 ms, p95 10964.8 ms, max 10548.0 ms; examined 6,000,026 rows per call, returned 17; 16 full scans, 16 without an index, 16 tmp tables (0 on disk), 16 sorts (272 rows sorted).

Example that was explained (took 3986.0 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ DATE(created_at) AS d, COUNT(*) AS orders_, SUM(total) AS revenue FROM orders WHERE created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 8 DAY) AND status IN ('paid','fulfilled','shipped','delivered') GROUP BY d ORDER BY d
```

```
-> Sort: d  (actual time=1299..1299 rows=8 loops=1)
    -> Table scan on <temporary>  (actual time=1299..1299 rows=8 loops=1)
        -> Aggregate using temporary table  (actual time=1299..1299 rows=8 loops=1)
            -> Filter: ((orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 8 day))) and (orders.`status` in ('paid','fulfilled','shipped','delivered')))  (cost=591873 rows=967607) (actual time=1249..1280 rows=70743 loops=1)
                -> Table scan on orders  (cost=591873 rows=5.81e+6) (actual time=0.761..1043 rows=6e+6 loops=1)

```

**Root cause:**

- **What the plan does:** `Table scan on orders` reads 6.0M rows (actual time 1,043 ms); the filter on `created_at` and `status IN (...)` keeps 70,743 rows (1.2 %); the rows go into a temporary table (8 groups) and are sorted. In this run the whole statement took 1,299 ms, but the average during the workload was 4,722 ms (maximum 10,548 ms) with 8 threads running, so the example was faster than the typical call. The optimizer expected 967,607 rows, 14 times more than the 70,743 found.
- **Why:** the indexes on `orders` are `(store_id, created_at)` and `(store_id, status)` from migration 006, and both start with `store_id`. This is a platform-wide figure with no `store_id`, so neither can be used, and there is no index that starts with `created_at`. The `created_at` condition is on the bare column (so an index on it would work); `DATE(created_at)` is used only in `SELECT` and `GROUP BY`, where it does not block anything.
- **Fix to try in T02:** `orders(created_at, status, total)`: a range scan of the last days only (about 70k entries here) and the index already holds `status` and `total`, so the table is not read. A plain `orders(created_at)` also works but needs a table read per row. If the window grows, a daily summary table is the other option.
- **Share of the top-10 time:** 3.1 % (75.6 s).

### #7: 30 calls, 13.0 s in total

avg 433.3 ms, p95 1905.5 ms, max 5759.1 ms; examined 25,505 rows per call, returned 10; 0 full scans, 0 without an index, 30 tmp tables (0 on disk), 30 sorts (300 rows sorted).

Example that was explained (took 579.7 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ p.id, p.title, SUM(oi.quantity) AS qty FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id WHERE o.store_id = 8 AND o.created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 17 DAY) GROUP BY p.id, p.title ORDER BY qty DESC LIMIT 10
```

```
-> Limit: 10 row(s)  (actual time=105..105 rows=10 loops=1)
    -> Sort: qty DESC, limit input to 10 row(s) per chunk  (actual time=105..105 rows=10 loops=1)
        -> Table scan on <temporary>  (actual time=105..105 rows=934 loops=1)
            -> Aggregate using temporary table  (actual time=105..105 rows=934 loops=1)
                -> Nested loop inner join  (cost=22308 rows=9763) (actual time=1.81..93.2 rows=9822 loops=1)
                    -> Nested loop inner join  (cost=11569 rows=9763) (actual time=0.659..81.4 rows=9822 loops=1)
                        -> Filter: ((o.store_id = 8) and (o.created_at >= <cache>(('2026-09-13 00:00:00' - interval 17 day))))  (cost=830 rows=4102) (actual time=0.0564..1.84 rows=4102 loops=1)
                            -> Covering index range scan on o using ix_orders_store_created over (store_id = 8 AND '2026-08-27 00:00:00' <= created_at)  (cost=830 rows=4102) (actual time=0.0541..1.25 rows=4102 loops=1)
                        -> Index lookup on oi using fk_items_order (order_id=o.id)  (cost=2.38 rows=2.38) (actual time=0.0185..0.0192 rows=2.39 loops=4102)
                    -> Single-row index lookup on p using PRIMARY (id=oi.product_id)  (cost=1 rows=1) (actual time=0.00108..0.0011 rows=1 loops=9822)

```

**Root cause:**

- **What the plan does:** an index-driven plan at every step: covering range scan on `ix_orders_store_created` (4,102 orders, 1.25 ms), then 4,102 lookups into `order_items` through `fk_items_order` (2.39 rows each, about 0.019 ms per loop), then 9,822 primary-key lookups into `products`, then a temporary table (934 groups) and a sort for the top 10. This run took 105 ms; the first nested loop ends at 81.4 ms, so the `order_items` lookups are about three quarters of it. Statistics: 25,505 rows examined for 10 returned, average 433 ms, p95 1,906 ms, maximum 5,759 ms.
- **Why:** no index is missing. The cost is the amount of work: it grows with the number of orders of the store in the window (4,102 for this example store), so large stores and long windows cost more. The plan line is `Index lookup`, not `Covering index lookup`: every item row is also read from the clustered table to get `product_id` and `quantity`. The slow tail (p95, maximum) comes from other parameter values; this one plan cannot explain it.
- **Fix to try in T02:** low priority. Optional: `order_items(order_id, product_id, quantity)` so the item rows are read from the index only. A rewrite that groups by `product_id` first and reads `products` only for the 10 winners would save the 9,822 primary-key lookups. Measure both before keeping either.
- **Share of the top-10 time:** 0.5 % (13.0 s).

### #8: 33 calls, 8.52 s in total

avg 258.1 ms, p95 1380.4 ms, max 2339.8 ms; examined 3,565 rows per call, returned 19; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 127.5 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ id, email, first_name, last_name FROM customers WHERE store_id = 9 AND last_name LIKE 'Fra%' LIMIT 20
```

```
-> Limit: 20 row(s)  (cost=33692 rows=20) (actual time=25.1..58 rows=20 loops=1)
    -> Filter: (customers.last_name like 'Fra%')  (cost=33692 rows=9143) (actual time=25.1..58 rows=20 loops=1)
        -> Index lookup on customers using uq_customers_store_email (store_id=9)  (cost=33692 rows=82296) (actual time=25.1..57.8 rows=2477 loops=1)

```

**Root cause:**

- **What the plan does:** `Index lookup on customers using uq_customers_store_email (store_id=9)` with `Filter: last_name LIKE 'Fra%'`: it read 2,477 index rows to find 20 matches and then stopped at the `LIMIT` (actual time 25.1..57.8 ms). The optimizer estimated 82,296 rows for the store. Statistics: 3,565 rows examined per 19 returned, average 258 ms, p95 1,380 ms, maximum 2,340 ms.
- **Why:** no index contains `last_name` (`schema.sql`: no index on `customers(last_name)`). The only index that starts with `store_id` is `(store_id, email)`, so MySQL walks the store's customers in email order and tests `last_name` on each row. The pattern `'Fra%'` has no leading wildcard, so an index could serve it. The run stops early only because many names match; for a rare prefix it would read the whole store (up to the estimated 82,296 rows), which would explain the slow tail (our reading; the plan shows one case only).
- **Fix to try in T02:** `customers(store_id, last_name)`: a range on the name prefix inside one store, reading about the 20 entries it needs.
- **Share of the top-10 time:** 0.4 % (8.5 s).

### #9: 27 calls, 8.1 s in total

avg 299.8 ms, p95 912.0 ms, max 1175.8 ms; examined 27,419 rows per call, returned 47; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 167.3 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ id, order_number, total, created_at FROM orders WHERE store_id = 3 AND shipping_city = 'Kevintown' ORDER BY created_at DESC LIMIT 50
```

```
-> Limit: 50 row(s)  (cost=39402 rows=50) (actual time=2.61..85.9 rows=50 loops=1)
    -> Filter: (orders.shipping_city = 'Kevintown')  (cost=39402 rows=56492) (actual time=2.61..85.9 rows=50 loops=1)
        -> Index lookup on orders using ix_orders_store_created (store_id=3) (reverse)  (cost=39402 rows=564920) (actual time=1.07..84.3 rows=39201 loops=1)

```

**Root cause:**

- **What the plan does:** `Index lookup on orders using ix_orders_store_created (store_id=3) (reverse)` with `Filter: shipping_city = 'Kevintown'`: it read 39,201 index entries, newest first, to find 50 matching orders, then stopped at the `LIMIT` (actual time 2.61..85.9 ms). Estimated rows for the store: 564,920. Statistics: 27,419 rows examined per 47 returned, average 300 ms, p95 912 ms.
- **Why:** the index from migration 006 already delivers the `ORDER BY created_at DESC` without a sort, but `shipping_city` is not in it, so each entry needs a table row read to test the city: about 784 entries per match here. It is the right index for ordering and the wrong one for filtering. A city with few orders would read the whole store.
- **Fix to try in T02:** `orders(store_id, shipping_city, created_at)`: two equalities, then the newest 50 entries in order, so about 50 rows are read. Keep `ix_orders_store_created`: #10 needs it.
- **Share of the top-10 time:** 0.3 % (8.1 s).

### #10: 130 calls, 4.4 s in total

avg 33.8 ms, p95 109.6 ms, max 1041.8 ms; examined 20 rows per call, returned 20; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 27.5 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ id, order_number, status, total, created_at FROM orders WHERE store_id = 2 ORDER BY created_at DESC LIMIT 20
```

```
-> Limit: 20 row(s)  (cost=87280 rows=20) (actual time=0.899..0.904 rows=20 loops=1)
    -> Index lookup on orders using ix_orders_store_created (store_id=2) (reverse)  (cost=87280 rows=535274) (actual time=0.898..0.902 rows=20 loops=1)

```

**Root cause:**

- **What the plan does:** `Index lookup on orders using ix_orders_store_created (store_id=2) (reverse)` under `Limit: 20`: it reads exactly 20 entries in 0.90 ms (`rows=20 loops=1`). The statistics agree: 20 rows examined, 20 returned.
- **Why:** there is nothing wrong with this plan: it is the index added in migration 006 working as designed (a backward range that stops after one page). The statistics show an average of 33.8 ms (p95 109.6 ms, maximum 1,041.8 ms) against 0.9 ms in the plan. The plan cannot explain that gap. A likely reason is that 8 threads were running the heavy scans above at the same time and competing for CPU, disk and buffer pool, but this evidence does not prove it. It ranks 10th only because it was called 130 times.
- **Fix to try in T02:** none. Treat it as the control case: after the `events` and `orders` fixes, run the workload again; if its average drops, the gap was contention, not this query.
- **Share of the top-10 time:** 0.2 % (4.4 s).

## Summary for T02

Ranked by the share of the top-10 time the statement takes today, which is the most an index could save.
The indexes below are directions to test, not designs: Saif chooses the final columns and measures each one.

| Rank | Table | Index to try | Fixes | Share of top-10 time |
|---|---|---|---|---|
| 1 | events | `(session_id, occurred_at)` or `(session_id, event_type, occurred_at)` | #1 (and the probe in #5) | 43.0 % |
| 2 | orders | `UNIQUE (order_number)` | #2 | 19.3 % |
| 3 | events | `(store_id, occurred_at, event_type)` | #3 | 14.9 % |
| 4 | events | `(product_id, event_type, session_id)` | #4 | 14.1 % |
| 5 | events | `(store_id, event_type, occurred_at)` | #5 outer filter | 4.1 % |
| 6 | orders | `(created_at, status, total)` | #6 | 3.1 % |
| 7 | order_items | optional `(order_id, product_id, quantity)` | #7 | 0.5 % |
| 8 | customers | `(store_id, last_name)` | #8 | 0.4 % |
| 9 | orders | `(store_id, shipping_city, created_at)` | #9 | 0.3 % |
| - | orders | none: `ix_orders_store_created` already serves it | #10 | 0.2 % |

By table:
- **events** (43.8M rows, no secondary index): #1, #3, #4 and #5 are 76.1 % of the top-10 time, and with #2 it is 95.5 %. The four indexes on `events` are the main work of T02. Test whether one index can serve both #3 and #5 before creating four.
- **orders** (6.0M rows): #2, #6 and #9. Migration 006 already added `(store_id)`, `(store_id, created_at)` and `(store_id, status)`; this ranking was measured with them in place.
- **customers** and **order_items**: one small fix each.

Things T02 should measure, because they are not visible here:
- the cost of the new indexes on `events`: build time, size, and slower inserts (the workload's `insert_event` is the baseline: 82 calls, average 49.4 ms in `raw-shopdb_full/workload.txt`);
- the plans of #3, #4 and #5, which were not captured. A plain `EXPLAIN` (without `ANALYZE`) of the statements with real values returns at once and does not run them;
- the same ranking after the changes: `bash db/evidence/t01/run.sh full` (it overwrites this file, so copy it first).

## Limits of this analysis

- #1, #3, #4 and #5 hit the 20 s `MAX_EXECUTION_TIME` of the workload (51, 18, 17 and 5 timeouts). Their real run time is longer than measured, so their total time and the rows examined are lower bounds.
- Plans exist for 7 of the 10 statements. For #3, #4 and #5 the causes come from the statistics and the schema only.
- `p95` comes from `performance_schema` histogram buckets, which is why several statements show the same 20,893 ms.
- The numbers come from one run of 300 s with 8 threads on Masoud's laptop; the example behind each plan is a single execution.
