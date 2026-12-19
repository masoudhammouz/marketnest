# T01: Finding the 10 slowest queries

## Method
We cleared `performance_schema.events_statements_summary_by_digest`, then ran the course kit's workload
(21 query shapes, 8 threads, 300 s) on `shopdb_full` (about 72M rows: 43.8M events, 6.0M orders). The digest
table keeps one row per statement shape with its number of calls, total and average time, rows examined and
rows returned, full scans and temporary tables. For each of the 10 slowest shapes we ran `EXPLAIN ANALYZE` on
a real recorded example. Everything is one command: `bash db/evidence/t01/run.sh full`.

We rank by **total time** (calls x average), not by the slowest single call: a statement that takes 4 ms but runs
a million times costs the server more than one that takes 5 s and runs twice. Total time is what an index can save.

## The top 10
| # | Statement | Calls | Total s | Avg ms | Share |
|---|---|---|---|---|---|
| 1 | events of one session | 52 | 1,037.6 | 19,953 | 43.0 % |
| 2 | order by order number | 89 | 467.0 | 5,248 | 19.3 % |
| 3 | events by type, one store | 18 | 360.5 | 20,026 | 14.9 % |
| 4 | product-view funnel | 17 | 340.2 | 20,014 | 14.1 % |
| 5 | abandoned checkouts | 5 | 100.0 | 20,008 | 4.1 % |
| 6 | daily revenue, platform | 16 | 75.6 | 4,722 | 3.1 % |
| 7 | top products of a store | 30 | 13.0 | 433 | 0.5 % |
| 8 | customer search by last name | 33 | 8.5 | 258 | 0.4 % |
| 9 | orders by city | 27 | 8.1 | 300 | 0.3 % |
| 10 | recent orders of a store | 130 | 4.4 | 34 | 0.2 % |

Share = part of the 2,414.9 s that these 10 statements take together. The four slowest `events` statements
were cut by the workload's 20 s limit, so their real cost is higher than shown.

## The three worst
1. **Events of one session (43 %).** The plan is a `Table scan on events` of 41.7M rows (17.9 s) to keep 5 rows.
   `events` has no index except its primary key, so a lookup by `session_id` has nothing to seek on.
   Direction: an index starting with `session_id`.
2. **Order by order number (19 %).** A `Table scan on orders` reads 6.0M rows to return 1 (4.7 s). Nothing indexes
   `order_number`, and our `store_id` indexes cannot help a lookup without a store.
   Direction: a unique index on `order_number`.
3. **Events by type, one store (15 %).** No plan was recorded; the statistics show 18 of 18 calls timed out,
   about 28.8M rows read per call before the cut, and 18 full scans. Again no index on `events`.
   Direction: an index starting with `store_id` and `occurred_at`.

Not everything is a missing index. #10 reads exactly 20 rows in 0.9 ms thanks to the index we added in Section 4, and
#7 is already index-driven at every step. Their time is work or waiting, not a bad plan.

## Directions for T02
- `events` (4 statements, 76 % of the time): indexes on `(session_id, ...)`, `(store_id, occurred_at, ...)`,
  `(product_id, event_type, session_id)`, and one for the outer filter of #5.
- `orders`: unique `(order_number)`, `(created_at, status, total)`, `(store_id, shipping_city, created_at)`.
- `customers`: `(store_id, last_name)`.

These are directions; T02 designs the indexes and measures the cost on inserts. The full per-statement analysis is in
`db/evidence/t01/results-shopdb_full.md`.
