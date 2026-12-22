# T02: indexes for the T01 slow queries on `shopdb`

- before: 2026-12-21T22:37:41.335Z, after: 2026-12-21T22:37:54.777Z, MySQL 8.0.46-0ubuntu0.24.04.5
- indexes: `db/migrations/007_t02_indexes.sql` (why each one, which T01 rank it fixes); undo: `db/down/007_t02_indexes.down.sql`
- same statements and parameter values before and after (picked once from the data: session `6790cb63842110b92b595b148380ebe6`, order `S003-00003712`, store 28, product 1208)
- time: median of 5 runs, or 1 run when a statement takes over 2 s; statements are capped at 60 s with MAX_EXECUTION_TIME
- rows examined: `performance_schema.events_statements_history.ROWS_EXAMINED`, what the server itself counted
- reproduce: `bash db/evidence/t02/run.sh full` (see the README in this folder)

## Before and after

| T01 # | query | index | time before | time after | speed-up | rows examined before | rows examined after |
|---|---|---|---:|---:|---:|---:|---:|
| 1 | events of one session | `ix_events_session_type_time` | 153.3 ms | 0.8 ms | 181x | 880,005 | 10 |
| 2 | order by its number | `uq_orders_number` | 31.0 ms | 0.6 ms | 55x | 120,012 | 1 |
| 3 | event counts of a store, last 7 days | `ix_events_store_time_type` | 173.7 ms | 0.4 ms | 392x | 880,000 | 85 |
| 4 | distinct sessions that viewed a product | `ix_events_product_type_session` | 208.0 ms | 0.4 ms | 549x | 880,000 | 33 |
| 5 | abandoned checkouts of a store, last 3 days | `ix_events_store_time_type + ix_events_session_type_time` | 752.3 ms | 0.4 ms | 1,876x | 1,760,005 | 10 |
| 6 | platform revenue per day, last 14 days | `ix_orders_created_status_total` | 25.2 ms | 2.1 ms | 12x | 120,026 | 2,964 |
| 8 | customers of a store by last-name prefix | `ix_customers_store_last_name` | 0.9 ms | 0.4 ms | 2x | 232 | 4 |
| 9 | a store's orders to one city, newest first | `ix_orders_store_city_created` | 11.0 ms | 0.3 ms | 40x | 6,200 | 6 |

A statement that hit the cap was stopped by MySQL: its real time is longer and its rows examined are only what it read before being stopped.

## Plans

### #1: events of one session

```sql
SELECT id, event_type, product_id, occurred_at FROM events WHERE session_id = '6790cb63842110b92b595b148380ebe6' ORDER BY occurred_at
```

Before: events: ALL, ~873614 rows

```
-> Sort: `events`.occurred_at  (cost=88731 rows=873614) (actual time=249..249 rows=5 loops=1)
    -> Filter: (`events`.session_id = '6790cb63842110b92b595b148380ebe6')  (cost=88731 rows=873614) (actual time=150..249 rows=5 loops=1)
        -> Table scan on events  (cost=88731 rows=873614) (actual time=0.146..193 rows=880000 loops=1)
```

After: events: ref (ix_events_session_type_time), ~5 rows

```
-> Sort: `events`.occurred_at  (cost=1.75 rows=5) (actual time=0.0331..0.0335 rows=5 loops=1)
    -> Index lookup on events using ix_events_session_type_time (session_id='6790cb63842110b92b595b148380ebe6'), with index condition: (`events`.session_id = '6790cb63842110b92b595b148380ebe6')  (cost=1.75 rows=5) (actual time=0.024..0.0255 rows=5 loops=1)
```

### #2: order by its number

```sql
SELECT id, store_id, status, total, created_at FROM orders WHERE order_number = 'S003-00003712'
```

Before: orders: ALL, ~119119 rows

```
-> Filter: (orders.order_number = 'S003-00003712')  (cost=12145 rows=11912) (actual time=22.8..38 rows=1 loops=1)
    -> Table scan on orders  (cost=12145 rows=119119) (actual time=0.0903..28.7 rows=120012 loops=1)
```

After: orders: const (uq_orders_number), ~1 rows

```
-> Rows fetched before execution  (cost=0..0 rows=1) (actual time=78e-6..139e-6 rows=1 loops=1)
```

### #3: event counts of a store, last 7 days

```sql
SELECT event_type, COUNT(*) FROM events WHERE store_id = 28 AND occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 7 DAY) GROUP BY event_type
```

Before: events: ALL, ~873614 rows

```
-> Table scan on <temporary>  (actual time=228..228 rows=6 loops=1)
    -> Aggregate using temporary table  (actual time=228..228 rows=6 loops=1)
        -> Filter: ((`events`.store_id = 28) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=88731 rows=29118) (actual time=226..228 rows=85 loops=1)
            -> Table scan on events  (cost=88731 rows=873614) (actual time=0.131..180 rows=880000 loops=1)
```

After: events: range (ix_events_store_time_type), ~85 rows

```
-> Table scan on <temporary>  (actual time=0.0905..0.0912 rows=6 loops=1)
    -> Aggregate using temporary table  (actual time=0.0896..0.0896 rows=6 loops=1)
        -> Filter: ((`events`.store_id = 28) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=18.2 rows=85) (actual time=0.0154..0.041 rows=85 loops=1)
            -> Covering index range scan on events using ix_events_store_time_type over (store_id = 28 AND '2026-09-06 00:00:00.000' <= occurred_at)  (cost=18.2 rows=85) (actual time=0.0136..0.0309 rows=85 loops=1)
```

### #4: distinct sessions that viewed a product

```sql
SELECT COUNT(DISTINCT session_id) FROM events WHERE product_id = 1208 AND event_type = 'product_view'
```

Before: events: ALL, ~873614 rows

```
-> Aggregate: count(distinct `events`.session_id)  (cost=89979 rows=1) (actual time=202..202 rows=1 loops=1)
    -> Filter: ((`events`.event_type = 'product_view') and (`events`.product_id = 1208))  (cost=88731 rows=12480) (actual time=3.09..201 rows=33 loops=1)
        -> Table scan on events  (cost=88731 rows=873614) (actual time=0.113..133 rows=880000 loops=1)
```

After: events: ref (ix_events_product_type_session), ~33 rows

```
-> Aggregate: count(distinct `events`.session_id)  (cost=8.16 rows=1) (actual time=0.0364..0.0365 rows=1 loops=1)
    -> Filter: (`events`.event_type = 'product_view')  (cost=4.86 rows=33) (actual time=0.0131..0.0239 rows=33 loops=1)
        -> Covering index lookup on events using ix_events_product_type_session (product_id=1208, event_type='product_view')  (cost=4.86 rows=33) (actual time=0.0121..0.0181 rows=33 loops=1)
```

### #5: abandoned checkouts of a store, last 3 days

```sql
SELECT COUNT(*) FROM events e WHERE e.store_id = 28 AND e.event_type = 'checkout_started' AND e.occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 3 DAY) AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed')
```

Before: e: ALL, ~873614 rows; <subquery2>: eq_ref (<auto_distinct_key>), ~1 rows; x: ALL, ~873614 rows

```
-> Aggregate: count(0)  (cost=727e+6 rows=1) (actual time=777..777 rows=1 loops=1)
    -> Nested loop antijoin  (cost=363e+6 rows=3.63e+9) (actual time=777..777 rows=0 loops=1)
        -> Filter: ((e.event_type = 'checkout_started') and (e.store_id = 28) and (e.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 3 day))))  (cost=88731 rows=4160) (actual time=268..270 rows=5 loops=1)
            -> Table scan on e  (cost=88731 rows=873614) (actual time=0.12..203 rows=880000 loops=1)
        -> Single-row index lookup on <subquery2> using <auto_distinct_key> (session_id=e.session_id)  (cost=176093..176093 rows=1) (actual time=101..101 rows=1 loops=5)
            -> Materialize with deduplication  (cost=176093..176093 rows=873614) (actual time=507..507 rows=120000 loops=1)
                -> Filter: (x.session_id is not null)  (cost=88731 rows=873614) (actual time=0.229..189 rows=120000 loops=1)
                    -> Filter: (x.event_type = 'order_placed')  (cost=88731 rows=873614) (actual time=0.227..182 rows=120000 loops=1)
                        -> Table scan on x  (cost=88731 rows=873614) (actual time=0.225..127 rows=880000 loops=1)
```

After: e: range (ix_events_store_time_type), ~33 rows; x: ref (ix_events_session_type_time), ~1 rows

```
-> Aggregate: count(0)  (cost=28.5 rows=1) (actual time=0.107..0.107 rows=1 loops=1)
    -> Nested loop antijoin  (cost=24.1 rows=43) (actual time=0.106..0.106 rows=0 loops=1)
        -> Index range scan on e using ix_events_store_time_type over (store_id = 28 AND '2026-09-10 00:00:00.000' <= occurred_at AND 'checkout_started' <= event_type), with index condition: ((e.event_type = 'checkout_started') and (e.store_id = 28) and (e.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 3 day))))  (cost=15.1 rows=33) (actual time=0.0357..0.0375 rows=5 loops=1)
        -> Filter: (x.event_type = 'order_placed')  (cost=1.35 rows=1.3) (actual time=0.0134..0.0134 rows=1 loops=5)
            -> Covering index lookup on x using ix_events_session_type_time (session_id=e.session_id, event_type='order_placed')  (cost=1.35 rows=1.3) (actual time=0.00594..0.00594 rows=1 loops=5)
```

### #6: platform revenue per day, last 14 days

```sql
SELECT DATE(created_at) AS d, COUNT(*) AS orders_, SUM(total) AS revenue FROM orders WHERE created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 14 DAY) AND status IN ('paid','fulfilled','shipped','delivered') GROUP BY d ORDER BY d
```

Before: orders: ALL, ~119119 rows

```
-> Sort: d  (actual time=33.3..33.3 rows=14 loops=1)
    -> Table scan on <temporary>  (actual time=33.2..33.2 rows=14 loops=1)
        -> Aggregate using temporary table  (actual time=33.2..33.2 rows=14 loops=1)
            -> Filter: ((orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 14 day))) and (orders.`status` in ('paid','fulfilled','shipped','delivered')))  (cost=12145 rows=19851) (actual time=31.4..32.6 rows=2574 loops=1)
                -> Table scan on orders  (cost=12145 rows=119119) (actual time=0.1..25.4 rows=120012 loops=1)
```

After: orders: range (ix_orders_created_status_total), ~2950 rows

```
-> Sort: d  (actual time=1.91..1.92 rows=14 loops=1)
    -> Table scan on <temporary>  (actual time=1.9..1.91 rows=14 loops=1)
        -> Aggregate using temporary table  (actual time=1.9..1.9 rows=14 loops=1)
            -> Filter: ((orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 14 day))) and (orders.`status` in ('paid','fulfilled','shipped','delivered')))  (cost=598 rows=1475) (actual time=0.0436..1.21 rows=2574 loops=1)
                -> Covering index range scan on orders using ix_orders_created_status_total over ('2026-08-30 00:00:00' <= created_at AND 'paid' <= status)  (cost=598 rows=2950) (actual time=0.0418..0.519 rows=2950 loops=1)
```

### #8: customers of a store by last-name prefix

```sql
SELECT id, email, first_name, last_name FROM customers WHERE store_id = 27 AND last_name LIKE 'San%' LIMIT 20
```

Before: customers: ref (uq_customers_store_email), ~232 rows

```
-> Limit: 20 row(s)  (cost=226 rows=20) (actual time=0.0716..0.183 rows=4 loops=1)
    -> Filter: (customers.last_name like 'San%')  (cost=226 rows=25.8) (actual time=0.0712..0.182 rows=4 loops=1)
        -> Index lookup on customers using uq_customers_store_email (store_id=27)  (cost=226 rows=232) (actual time=0.033..0.169 rows=232 loops=1)
```

After: customers: range (ix_customers_store_last_name), ~4 rows

```
-> Limit: 20 row(s)  (cost=2.06 rows=4) (actual time=0.018..0.0201 rows=4 loops=1)
    -> Index range scan on customers using ix_customers_store_last_name over (store_id = 27 AND 'San' <= last_name <= 'San????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????'), with index condition: ((customers.store_id = 27) and (customers.last_name like 'San%'))  (cost=2.06 rows=4) (actual time=0.0176..0.0193 rows=4 loops=1)
```

### #9: a store's orders to one city, newest first

```sql
SELECT id, order_number, total, created_at FROM orders WHERE store_id = 3 AND shipping_city = 'Riosville' ORDER BY created_at DESC LIMIT 50
```

Before: orders: ref (ix_orders_store_created), ~6200 rows

```
-> Limit: 50 row(s)  (cost=760 rows=50) (actual time=0.211..4.86 rows=6 loops=1)
    -> Filter: (orders.shipping_city = 'Riosville')  (cost=760 rows=620) (actual time=0.211..4.85 rows=6 loops=1)
        -> Index lookup on orders using ix_orders_store_created (store_id=3) (reverse)  (cost=760 rows=6200) (actual time=0.192..4.58 rows=6200 loops=1)
```

After: orders: ref (ix_orders_store_city_created), ~6 rows

```
-> Limit: 50 row(s)  (cost=2.1 rows=6) (actual time=0.0192..0.0289 rows=6 loops=1)
    -> Index lookup on orders using ix_orders_store_city_created (store_id=3, shipping_city='Riosville') (reverse)  (cost=2.1 rows=6) (actual time=0.0187..0.028 rows=6 loops=1)
```

## Cost: storage

| table | rows | data MB | indexes MB before | indexes MB after | added |
|---|---:|---:|---:|---:|---:|
| customers | 29,794 | 4 | 4 | 5 | +2 MB |
| events | 875,357 | 86 | 0 | 138 | +138 MB |
| orders | 119,344 | 15 | 14 | 28 | +14 MB |

| new index | size MB |
|---|---:|
| events.ix_events_session_type_time | 61 |
| events.ix_events_store_time_type | 26 |
| events.ix_events_product_type_session | 52 |
| orders.uq_orders_number | 5 |
| orders.ix_orders_created_status_total | 4 |
| orders.ix_orders_store_city_created | 6 |
| customers.ix_customers_store_last_name | 2 |

Sizes from `mysql.innodb_index_stats` (pages x page size) after `ANALYZE TABLE`.

## Cost: writes

20,000 rows inserted in batches of 500 inside a transaction that is rolled back (median of 3), on the real tables. Every new index is one more B-tree to update per inserted row.

| table | rows/s before | rows/s after | slower by |
|---|---:|---:|---:|
| events | 87,769 | 44,984 | 49 % |
| orders | 53,280 | 36,029 | 32 % |

## Cost: build time

| table | seconds to build its new indexes (online, INPLACE, LOCK=NONE) |
|---|---:|
| events | 4.1 |
| orders | 0.4 |
| customers | 0.1 |

Duplicate order numbers checked before the UNIQUE index: 0.
