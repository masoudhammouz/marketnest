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
