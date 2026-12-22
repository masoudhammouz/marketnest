# T02: indexes for the T01 slow queries on `shopdb_full`

- before: 2026-12-21T22:51:14.295Z, after: 2026-12-21T23:24:12.371Z, MySQL 8.0.46-0ubuntu0.24.04.6
- indexes: `db/migrations/007_t02_indexes.sql` (why each one, which T01 rank it fixes); undo: `db/down/007_t02_indexes.down.sql`
- same statements and parameter values before and after (picked once from the data: session `578d0382bf6e153525d84d33cf2fab02`, order `S027-00028185`, store 1, product 4573)
- time: median of 5 runs, or 1 run when a statement takes over 2 s; statements are capped at 60 s with MAX_EXECUTION_TIME
- rows examined: `performance_schema.events_statements_history.ROWS_EXAMINED`, what the server itself counted
- reproduce (PowerShell, in `backend/`): `node --import tsx scripts/t02-indexes.ts full before`, then `... full build`, then `... full after` (see the README in this folder)

## Before and after

| T01 # | query | index | time before | time after | speed-up | rows examined before | rows examined after |
|---|---|---|---:|---:|---:|---:|---:|
| 1 | events of one session | `ix_events_session_type_time` | 46.14 s | 1.1 ms | 42,733x | 44,000,077 | 6 |
| 2 | order by its number | `uq_orders_number` | 4.30 s | 0.6 ms | 7,477x | 6,000,009 | 1 |
| 3 | event counts of a store, last 7 days | `ix_events_store_time_type` | 9.51 s | 36.3 ms | 262x | 44,000,074 | 64,687 |
| 4 | distinct sessions that viewed a product | `ix_events_product_type_session` | 10.04 s | 0.9 ms | 11,557x | 44,000,074 | 410 |
| 5 | abandoned checkouts of a store, last 3 days | `ix_events_store_time_type + ix_events_session_type_time` | 48.68 s | 48.4 ms | 1,006x | 88,004,188 | 8,338 |
| 6 | platform revenue per day, last 14 days | `ix_orders_created_status_total` | 3.33 s | 74.8 ms | 45x | 6,000,023 | 146,779 |
| 8 | customers of a store by last-name prefix | `ix_customers_store_last_name` | 6.8 ms | 0.8 ms | 8x | 6,851 | 20 |
| 9 | a store's orders to one city, newest first | `ix_orders_store_city_created` | 115.0 ms | 0.9 ms | 134x | 35,206 | 50 |

A statement that hit the cap was stopped by MySQL: its real time is longer and its rows examined are only what it read before being stopped.

## Plans

### #1: events of one session

```sql
SELECT id, event_type, product_id, occurred_at FROM events WHERE session_id = '578d0382bf6e153525d84d33cf2fab02' ORDER BY occurred_at
```

Before: events: ALL, ~43799706 rows

```
(EXPLAIN without ANALYZE: the statement itself takes 46.1 s)
-> Sort: `events`.occurred_at  (cost=4.47e+6 rows=43.8e+6)
    -> Filter: (`events`.session_id = '578d0382bf6e153525d84d33cf2fab02')  (cost=4.47e+6 rows=43.8e+6)
        -> Table scan on events  (cost=4.47e+6 rows=43.8e+6)
```

After: events: ref (ix_events_session_type_time), ~3 rows

```
-> Sort: `events`.occurred_at  (cost=3.3 rows=3) (actual time=0.095..0.0952 rows=3 loops=1)
    -> Index lookup on events using ix_events_session_type_time (session_id='578d0382bf6e153525d84d33cf2fab02'), with index condition: (`events`.session_id = '578d0382bf6e153525d84d33cf2fab02')  (cost=3.3 rows=3) (actual time=0.0386..0.0401 rows=3 loops=1)
```

### #2: order by its number

```sql
SELECT id, store_id, status, total, created_at FROM orders WHERE order_number = 'S027-00028185'
```

Before: orders: ALL, ~5806220 rows

```
-> Filter: (orders.order_number = 'S027-00028185')  (cost=591873 rows=580622) (actual time=904..1483 rows=1 loops=1)
    -> Table scan on orders  (cost=591873 rows=5.81e+6) (actual time=0.063..1210 rows=6e+6 loops=1)
```

After: orders: const (uq_orders_number), ~1 rows

```
-> Rows fetched before execution  (cost=0..0 rows=1) (actual time=48e-6..90e-6 rows=1 loops=1)
```

### #3: event counts of a store, last 7 days

```sql
SELECT event_type, COUNT(*) FROM events WHERE store_id = 1 AND occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 7 DAY) GROUP BY event_type
```

Before: events: ALL, ~43799706 rows

```
(EXPLAIN without ANALYZE: the statement itself takes 9.5 s)
-> Table scan on <temporary>
    -> Aggregate using temporary table
        -> Filter: ((`events`.store_id = 1) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=4.49e+6 rows=1.46e+6)
            -> Table scan on events  (cost=4.49e+6 rows=43.8e+6)
```

After: events: range (ix_events_store_time_type), ~134380 rows

```
-> Table scan on <temporary>  (actual time=36.7..36.7 rows=7 loops=1)
    -> Aggregate using temporary table  (actual time=36.7..36.7 rows=7 loops=1)
        -> Filter: ((`events`.store_id = 1) and (`events`.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 7 day))))  (cost=27205 rows=134380) (actual time=0.075..14.1 rows=64687 loops=1)
            -> Covering index range scan on events using ix_events_store_time_type over (store_id = 1 AND '2026-09-06 00:00:00.000' <= occurred_at)  (cost=27205 rows=134380) (actual time=0.0731..9.99 rows=64687 loops=1)
```

### #4: distinct sessions that viewed a product

```sql
SELECT COUNT(DISTINCT session_id) FROM events WHERE product_id = 4573 AND event_type = 'product_view'
```

Before: events: ALL, ~43799706 rows

```
(EXPLAIN without ANALYZE: the statement itself takes 10.0 s)
-> Aggregate: count(distinct `events`.session_id)  (cost=4.53e+6 rows=1)
    -> Filter: ((`events`.event_type = 'product_view') and (`events`.product_id = 4573))  (cost=4.46e+6 rows=625710)
        -> Table scan on events  (cost=4.46e+6 rows=43.8e+6)
```

After: events: ref (ix_events_product_type_session), ~410 rows

```
-> Aggregate: count(distinct `events`.session_id)  (cost=90.2 rows=1) (actual time=0.255..0.255 rows=1 loops=1)
    -> Filter: (`events`.event_type = 'product_view')  (cost=49.2 rows=410) (actual time=0.0145..0.111 rows=410 loops=1)
        -> Covering index lookup on events using ix_events_product_type_session (product_id=4573, event_type='product_view')  (cost=49.2 rows=410) (actual time=0.0132..0.0706 rows=410 loops=1)
```

### #5: abandoned checkouts of a store, last 3 days

```sql
SELECT COUNT(*) FROM events e WHERE e.store_id = 1 AND e.event_type = 'checkout_started' AND e.occurred_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 3 DAY) AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed')
```

Before: e: ALL, ~43799706 rows; <subquery2>: eq_ref (<auto_distinct_key>), ~1 rows; x: ALL, ~43799706 rows

```
(EXPLAIN without ANALYZE: the statement itself takes 48.7 s)
-> Aggregate: count(0)  (cost=1.83e+12 rows=1)
    -> Nested loop antijoin  (cost=913e+9 rows=9.13e+12)
        -> Filter: ((e.event_type = 'checkout_started') and (e.store_id = 1) and (e.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 3 day))))  (cost=4.52e+6 rows=208549)
            -> Table scan on e  (cost=4.52e+6 rows=43.8e+6)
        -> Single-row index lookup on <subquery2> using <auto_distinct_key> (session_id=e.session_id)  (cost=8.9e+6..8.9e+6 rows=1)
            -> Materialize with deduplication  (cost=8.9e+6..8.9e+6 rows=43.8e+6)
                -> Filter: (x.session_id is not null)  (cost=4.52e+6 rows=43.8e+6)
                    -> Filter: (x.event_type = 'order_placed')  (cost=4.52e+6 rows=43.8e+6)
                        -> Table scan on x  (cost=4.52e+6 rows=43.8e+6)
```

After: e: range (ix_events_store_time_type), ~58854 rows; x: ref (ix_events_session_type_time), ~1 rows

```
-> Aggregate: count(0)  (cost=93716 rows=1) (actual time=47.4..47.4 rows=1 loops=1)
    -> Nested loop antijoin  (cost=86076 rows=76403) (actual time=6.24..47.3 rows=258 loops=1)
        -> Index range scan on e using ix_events_store_time_type over (store_id = 1 AND '2026-09-10 00:00:00.000' <= occurred_at AND 'checkout_started' <= event_type), with index condition: ((e.event_type = 'checkout_started') and (e.store_id = 1) and (e.occurred_at >= <cache>(('2026-09-13 00:00:00' - interval 3 day))))  (cost=69984 rows=58854) (actual time=5.51..18.7 rows=4298 loops=1)
        -> Filter: (x.event_type = 'order_placed')  (cost=1.3 rows=1.3) (actual time=0.00644..0.00644 rows=0.94 loops=4298)
            -> Covering index lookup on x using ix_events_session_type_time (session_id=e.session_id, event_type='order_placed')  (cost=1.3 rows=1.3) (actual time=0.00626..0.00626 rows=0.94 loops=4298)
```

### #6: platform revenue per day, last 14 days

```sql
SELECT DATE(created_at) AS d, COUNT(*) AS orders_, SUM(total) AS revenue FROM orders WHERE created_at >= DATE_SUB('2026-09-13 00:00:00', INTERVAL 14 DAY) AND status IN ('paid','fulfilled','shipped','delivered') GROUP BY d ORDER BY d
```

Before: orders: ALL, ~5806220 rows

```
-> Sort: d  (actual time=1350..1350 rows=14 loops=1)
    -> Table scan on <temporary>  (actual time=1350..1350 rows=14 loops=1)
        -> Aggregate using temporary table  (actual time=1350..1350 rows=14 loops=1)
            -> Filter: ((orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 14 day))) and (orders.`status` in ('paid','fulfilled','shipped','delivered')))  (cost=591873 rows=967607) (actual time=1262..1317 rows=129255 loops=1)
                -> Table scan on orders  (cost=591873 rows=5.81e+6) (actual time=0.0588..1061 rows=6e+6 loops=1)
```

After: orders: range (ix_orders_created_status_total), ~275402 rows

```
-> Sort: d  (actual time=75.9..75.9 rows=14 loops=1)
    -> Table scan on <temporary>  (actual time=75.8..75.8 rows=14 loops=1)
        -> Aggregate using temporary table  (actual time=75.8..75.8 rows=14 loops=1)
            -> Filter: ((orders.created_at >= <cache>(('2026-09-13 00:00:00' - interval 14 day))) and (orders.`status` in ('paid','fulfilled','shipped','delivered')))  (cost=55753 rows=137701) (actual time=0.0317..45.6 rows=129255 loops=1)
                -> Covering index range scan on orders using ix_orders_created_status_total over ('2026-08-30 00:00:00' <= created_at AND 'paid' <= status)  (cost=55753 rows=275402) (actual time=0.0296..20.9 rows=146765 loops=1)
```

### #8: customers of a store by last-name prefix

```sql
SELECT id, email, first_name, last_name FROM customers WHERE store_id = 25 AND last_name LIKE 'Pal%' LIMIT 20
```

Before: customers: ref (uq_customers_store_email), ~28314 rows

```
-> Limit: 20 row(s)  (cost=28451 rows=20) (actual time=0.117..5.98 rows=20 loops=1)
    -> Filter: (customers.last_name like 'Pal%')  (cost=28451 rows=3146) (actual time=0.116..5.98 rows=20 loops=1)
        -> Index lookup on customers using uq_customers_store_email (store_id=25)  (cost=28451 rows=28314) (actual time=0.113..5.7 rows=6851 loops=1)
```

After: customers: range (ix_customers_store_last_name), ~30 rows

```
-> Limit: 20 row(s)  (cost=13.8 rows=20) (actual time=0.0983..0.236 rows=20 loops=1)
    -> Index range scan on customers using ix_customers_store_last_name over (store_id = 25 AND 'Pal' <= last_name <= 'Pal????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????????'), with index condition: ((customers.store_id = 25) and (customers.last_name like 'Pal%'))  (cost=13.8 rows=30) (actual time=0.0977..0.233 rows=20 loops=1)
```

### #9: a store's orders to one city, newest first

```sql
SELECT id, order_number, total, created_at FROM orders WHERE store_id = 27 AND shipping_city = 'Carloshaven' ORDER BY created_at DESC LIMIT 50
```

Before: orders: ref (ix_orders_store_created), ~89728 rows

```
-> Limit: 50 row(s)  (cost=23335 rows=50) (actual time=4.19..68.4 rows=50 loops=1)
    -> Filter: (orders.shipping_city = 'Carloshaven')  (cost=23335 rows=8973) (actual time=4.19..68.4 rows=50 loops=1)
        -> Index lookup on orders using ix_orders_store_created (store_id=27) (reverse)  (cost=23335 rows=89728) (actual time=0.652..67 rows=35206 loops=1)
```

After: orders: ref (ix_orders_store_city_created), ~76 rows

```
-> Limit: 50 row(s)  (cost=26.6 rows=50) (actual time=0.0452..0.155 rows=50 loops=1)
    -> Index lookup on orders using ix_orders_store_city_created (store_id=27, shipping_city='Carloshaven') (reverse)  (cost=26.6 rows=76) (actual time=0.0447..0.153 rows=50 loops=1)
```

## Cost: storage

| table | rows | data MB | indexes MB before | indexes MB after | added |
|---|---:|---:|---:|---:|---:|
| customers | 1,492,713 | 171 | 115 | 157 | +42 MB |
| events | 42,521,875 | 4,254 | 0 | 6,462 | +6,462 MB |
| orders | 5,808,463 | 703 | 600 | 1,195 | +595 MB |

| new index | size MB |
|---|---:|
| events.ix_events_session_type_time | 2,656 |
| events.ix_events_store_time_type | 1,239 |
| events.ix_events_product_type_session | 2,567 |
| orders.uq_orders_number | 183 |
| orders.ix_orders_created_status_total | 170 |
| orders.ix_orders_store_city_created | 243 |
| customers.ix_customers_store_last_name | 42 |

Sizes from `mysql.innodb_index_stats` (pages x page size) after `ANALYZE TABLE`.

## Cost: writes

20,000 rows inserted in batches of 500 inside a transaction that is rolled back (median of 3), on the real tables. Every new index is one more B-tree to update per inserted row.

| table | rows/s before | rows/s after | slower by |
|---|---:|---:|---:|
| events | 9,745 | 8,453 | 13 % |
| orders | 8,586 | 8,181 | 5 % |

## Cost: build time

| table | seconds to build its new indexes (online, INPLACE, LOCK=NONE) |
|---|---:|
| events | 1631.0 |
| orders | 150.5 |
| customers | 12.2 |

Duplicate order numbers checked before the UNIQUE index: 0.
