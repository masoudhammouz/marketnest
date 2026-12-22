# T01: the 10 slowest queries on `shopdb_full`

- generated 2026-12-22 02:25, MySQL 8.0.46-0ubuntu0.24.04.6
- load: kit workload, 8 threads for 300 s (`python3 workload/run_workload.py --target full --threads 8 --duration 300`)
- table sizes (InnoDB estimates): events 43,281,350, order_items 13,980,486, orders 5,808,463, payments 5,796,909, customers 1,492,713, products 59,656, stores 200, tenants 180
- ranked by TOTAL time (calls x average): what costs the server most, not only what is slowest once
- source: `performance_schema.events_statements_summary_by_digest`, cleared right before the workload
- reproduce: `bash db/evidence/t01/run.sh full`; raw files in `raw-shopdb_full/`

## Ranking

| # | calls | total s | avg ms | p95 ms | rows examined / sent | full scans | tmp tables (disk) | sorts | statement |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 2,584 | 561.73 | 217.4 | 363.1 | 194,464 / 18 | 0 | 2,584 (0) | 2,584 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ DATE ( `created_at` ) AS `d` , COUNT ( *...` |
| 2 | 1,315 | 530.59 | 403.5 | 1584.9 | 2,655 / 1 | 0 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ COUNT ( * ) FROM EVENTS `e` WHERE `e` . ...` |
| 3 | 5,335 | 437.53 | 82.0 | 363.1 | 32,253 / 10 | 0 | 5,335 (0) | 5,335 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `p` . `id` , `p` . `title` , SUM ( `oi` ...` |
| 4 | 15,965 | 314.56 | 19.7 | 30.2 | 0 / 0 | 0 | 0 (0) | 0 | `INSERT INTO EVENTS ( `tenant_id` , `store_id` , `customer_id` , `session_id` ...` |
| 5 | 10,728 | 118.96 | 11.1 | 47.9 | 4,780 / 1 | 0 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ COUNT ( * ) , SUM ( `total` ) , AVG ( `t...` |
| 6 | 13,380 | 111.06 | 8.3 | 26.3 | 1,703 / 46 | 0 | 0 (0) | 2,931 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `id` , `order_number` , `total` , `creat...` |
| 7 | 2,684 | 55.45 | 20.7 | 100.0 | 17,249 / 7 | 0 | 2,684 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `event_type` , COUNT ( * ) FROM EVENTS W...` |
| 8 | 23,969 | 31.18 | 1.3 | 1.7 | 20 / 20 | 0 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `id` , `order_number` , STATUS , `total`...` |
| 9 | 37,337 | 29.31 | 0.8 | 2.4 | 5 / 2 | 0 | 0 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ `oi` . `id` , `oi` . `quantity` , `oi` ....` |
| 10 | 2,720 | 26.54 | 9.8 | 21.9 | 261 / 1 | 0 | 2,720 (0) | 0 | `SELECT /*+ MAX_EXECUTION_TIME (?) */ COUNT ( DISTINCTROW `session_id` ) FROM ...` |

## Plans

### #1: 2,584 calls, 561.73 s in total

avg 217.4 ms, p95 363.1 ms, max 2498.4 ms; examined 194,464 rows per call, returned 18; 0 full scans, 0 without an index, 2,584 tmp tables (0 on disk), 2,584 sorts (47,780 rows sorted).

Example that was explained (took 2391.2 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ DATE(created_at) AS d, COUNT(*) AS orders_, SUM(total) AS revenue FROM orders WHERE created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 29 DAY) AND status IN ('paid','fulfilled','shipped','delivered') GROUP BY d ORDER BY d
```

```
-> Sort: d  (actual time=164..164 rows=29 loops=1)
    -> Table scan on <temporary>  (actual time=164..164 rows=29 loops=1)
        -> Aggregate using temporary table  (actual time=164..164 rows=29 loops=1)
            -> Filter: ((orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 29 day))) and (orders.`status` in ('paid','fulfilled','shipped','delivered')))  (cost=123364 rows=304691) (actual time=0.0461..100 rows=270772 loops=1)
                -> Covering index range scan on orders using ix_orders_created_status_total over ('2026-08-15 00:00:00' <= created_at AND 'paid' <= status)  (cost=123364 rows=609382) (actual time=0.0431..43.8 rows=303985 loops=1)

```

**Root cause:** 

### #2: 1,315 calls, 530.59 s in total

avg 403.5 ms, p95 1584.9 ms, max 22188.3 ms; examined 2,655 rows per call, returned 1; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted), 2 errors/timeouts.

Example that was explained (took 3893.3 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ COUNT(*) FROM events e WHERE e.store_id = 1 AND e.event_type = 'checkout_started' AND e.occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 7 DAY) AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed')
```

```
-> Aggregate: count(0)  (cost=115204 rows=1) (actual time=890..890 rows=1 loops=1)
    -> Nested loop antijoin  (cost=97988 rows=172159) (actual time=3.51..890 rows=600 loops=1)
        -> Index range scan on e using ix_events_store_time_type over (store_id = 1 AND '2026-09-06 00:00:00.000' <= occurred_at AND 'checkout_started' <= event_type), with index condition: ((e.event_type = 'checkout_started') and (e.store_id = 1) and (e.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=61236 rows=136080) (actual time=1.87..22.6 rows=9424 loops=1)
        -> Filter: (x.event_type = 'order_placed')  (cost=1.27 rows=1.27) (actual time=0.0918..0.0918 rows=0.936 loops=9424)
            -> Covering index lookup on x using ix_events_session_type_time (session_id=e.session_id, event_type='order_placed')  (cost=1.27 rows=1.27) (actual time=0.0916..0.0916 rows=0.936 loops=9424)

```

**Root cause:** 

### #3: 5,335 calls, 437.53 s in total

avg 82.0 ms, p95 363.1 ms, max 18446743050.3 ms; examined 32,253 rows per call, returned 10; 0 full scans, 0 without an index, 5,335 tmp tables (0 on disk), 5,335 sorts (53,350 rows sorted).

Example that was explained (took 2573.8 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ p.id, p.title, SUM(oi.quantity) AS qty FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id WHERE o.store_id = 1 AND o.created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 28 DAY) GROUP BY p.id, p.title ORDER BY qty DESC LIMIT 10
```

```
-> Limit: 10 row(s)  (actual time=229..229 rows=10 loops=1)
    -> Sort: qty DESC, limit input to 10 row(s) per chunk  (actual time=229..229 rows=10 loops=1)
        -> Table scan on <temporary>  (actual time=229..229 rows=2544 loops=1)
            -> Aggregate using temporary table  (actual time=229..229 rows=2544 loops=1)
                -> Nested loop inner join  (cost=230563 rows=157670) (actual time=0.0838..177 rows=84155 loops=1)
                    -> Nested loop inner join  (cost=175084 rows=157670) (actual time=0.0773..119 rows=84155 loops=1)
                        -> Filter: ((o.store_id = 1) and (o.created_at >= <cache>(('2026-09-13 00:00:00' - interval 28 day))))  (cost=13357 rows=66248) (actual time=0.0358..9.5 rows=34970 loops=1)
                            -> Covering index range scan on o using ix_orders_store_created over (store_id = 1 AND '2026-08-16 00:00:00' <= created_at)  (cost=13357 rows=66248) (actual time=0.0342..6.11 rows=34970 loops=1)
                        -> Index lookup on oi using fk_items_order (order_id=o.id)  (cost=2.2 rows=2.38) (actual time=0.00257..0.00301 rows=2.41 loops=34970)
                    -> Single-row index lookup on p using PRIMARY (id=oi.product_id)  (cost=0.252 rows=1) (actual time=603e-6..615e-6 rows=1 loops=84155)

```

**Root cause:** 

### #4: 15,965 calls, 314.56 s in total

avg 19.7 ms, p95 30.2 ms, max 2186.3 ms; examined 0 rows per call, returned 0; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 55.9 ms):

```sql
INSERT INTO events (tenant_id, store_id, customer_id, session_id, event_type, product_id, order_id, device, country_code, properties, occurred_at) VALUES (30, 30, NULL, '691cac254f77398bc436932c9628989f', 'page_view', NULL, NULL, 'mobile', 'EG', '{\"ref\": \"google\"}', '2026-12-22 02:25:38')
```

```
id=1 | select_type=INSERT | table=events | partitions=p202612 | type=ALL | possible_keys=None | key=None | key_len=None | ref=None | rows=None | filtered=None | Extra=None
(plain EXPLAIN: EXPLAIN ANALYZE only works for SELECT)
```

**Root cause:** 

### #5: 10,728 calls, 118.96 s in total

avg 11.1 ms, p95 47.9 ms, max 18446743023.3 ms; examined 4,780 rows per call, returned 1; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 113.0 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ COUNT(*), SUM(total), AVG(total) FROM orders WHERE store_id = 1 AND created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 28 DAY)
```

```
-> Aggregate: count(0), sum(orders.total), avg(orders.total)  (cost=36437 rows=1) (actual time=35.4..35.4 rows=1 loops=1)
    -> Index range scan on orders using ix_orders_store_created over (store_id = 1 AND '2026-08-16 00:00:00' <= created_at), with index condition: ((orders.store_id = 1) and (orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 28 day))))  (cost=29812 rows=66248) (actual time=0.291..32.4 rows=34970 loops=1)

```

**Root cause:** 

### #6: 13,380 calls, 111.06 s in total

avg 8.3 ms, p95 26.3 ms, max 3926.0 ms; examined 1,703 rows per call, returned 46; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 2,931 sorts (138,168 rows sorted).

Example that was explained (took 2058.0 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ id, order_number, total, created_at FROM orders WHERE store_id = 8 AND status = 'delivered' AND created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 49 DAY) ORDER BY created_at DESC LIMIT 50
```

```
-> Limit: 50 row(s)  (cost=9862 rows=50) (actual time=3.74..4.06 rows=50 loops=1)
    -> Filter: (orders.`status` = 'delivered')  (cost=9862 rows=3131) (actual time=3.74..4.06 rows=50 loops=1)
        -> Index range scan on orders using ix_orders_store_created over (store_id = 8 AND '2026-07-26 00:00:00' <= created_at) (reverse), with index condition: ((orders.store_id = 8) and (orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 49 day))))  (cost=9862 rows=21914) (actual time=0.559..3.94 rows=2970 loops=1)

```

**Root cause:** 

### #7: 2,684 calls, 55.45 s in total

avg 20.7 ms, p95 100.0 ms, max 18446743018.0 ms; examined 17,249 rows per call, returned 7; 0 full scans, 0 without an index, 2,684 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 234.9 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ event_type, COUNT(*) FROM events WHERE store_id = 1 AND occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 12 DAY) GROUP BY event_type
```

```
-> Table scan on <temporary>  (actual time=66.7..66.7 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=66.7..66.7 rows=7 loops=1)
        -> Filter: ((`events`.store_id = 1) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 12 day))))  (cost=47991 rows=238900) (actual time=0.0792..26.1 rows=113277 loops=1)
            -> Covering index range scan on events using ix_events_store_time_type over (store_id = 1 AND '2026-09-01 00:00:00.000' <= occurred_at)  (cost=47991 rows=238900) (actual time=0.0783..18.9 rows=113277 loops=1)

```

**Root cause:** 

### #8: 23,969 calls, 31.18 s in total

avg 1.3 ms, p95 1.7 ms, max 2169.6 ms; examined 20 rows per call, returned 20; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 5.8 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ id, order_number, status, total, created_at FROM orders WHERE store_id = 18 ORDER BY created_at DESC LIMIT 20
```

```
-> Limit: 20 row(s)  (cost=45461 rows=20) (actual time=0.559..0.562 rows=20 loops=1)
    -> Index lookup on orders using ix_orders_store_created (store_id=18) (reverse)  (cost=45461 rows=129888) (actual time=0.558..0.561 rows=20 loops=1)

```

**Root cause:** 

### #9: 37,337 calls, 29.31 s in total

avg 0.8 ms, p95 2.4 ms, max 54.5 ms; examined 5 rows per call, returned 2; 0 full scans, 0 without an index, 0 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 9.8 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ oi.id, oi.quantity, oi.unit_price, oi.line_total, p.title, p.sku FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = 1927849
```

```
-> Nested loop inner join  (cost=5.51 rows=4) (actual time=0.028..0.0356 rows=4 loops=1)
    -> Index lookup on oi using fk_items_order (order_id=1927849)  (cost=4.1 rows=4) (actual time=0.0205..0.022 rows=4 loops=1)
    -> Single-row index lookup on p using PRIMARY (id=oi.product_id)  (cost=0.277 rows=1) (actual time=0.00293..0.00296 rows=1 loops=4)

```

**Root cause:** 

### #10: 2,720 calls, 26.54 s in total

avg 9.8 ms, p95 21.9 ms, max 952.2 ms; examined 261 rows per call, returned 1; 0 full scans, 0 without an index, 2,720 tmp tables (0 on disk), 0 sorts (0 rows sorted).

Example that was explained (took 79.6 ms):

```sql
SELECT /*+ MAX_EXECUTION_TIME(20000) */ COUNT(DISTINCT session_id) FROM events WHERE product_id = 28380 AND event_type = 'product_view'
```

```
-> Aggregate: count(distinct `events`.session_id)  (cost=53.1 rows=1) (actual time=0.289..0.289 rows=1 loops=1)
    -> Filter: (`events`.event_type = 'product_view')  (cost=29.3 rows=238) (actual time=0.0168..0.178 rows=238 loops=1)
        -> Covering index lookup on events using ix_events_product_type_session (product_id=28380, event_type='product_view')  (cost=29.3 rows=238) (actual time=0.0157..0.153 rows=238 loops=1)

```

**Root cause:** 
