# T02: Indexes that fix the slow queries

## Method
The input is T01's top 10 on `shopdb_full`, each with its plan and root cause. Six of the ten read a whole table
(`events` 44M rows, or `orders` 6M rows) because no index matched the filter. We added seven indexes in one
migration, `db/migrations/007_t02_indexes.sql`, with one comment per index saying which T01 rank it fixes and why
the columns are in that order. `backend/scripts/t02-indexes.ts` measures the same statements with the same
parameter values (one real session, order number, store and product, picked once) **before** and **after**.
Time is the median of 5 runs (1 run if over 2 s). Rows examined is what MySQL counted
(`performance_schema.events_statements_history`). Evidence: `db/evidence/t02/results-shopdb_full.md`.

## The indexes and why
| Index | Fixes | Column order |
|---|---|---|
| `events(session_id, event_type, occurred_at)` | #1, and the `NOT EXISTS` probe of #5 | equality first; one index serves two queries |
| `events(store_id, occurred_at, event_type)` | #3, outer filter of #5 | equality, then the time range; `event_type` makes #3 covering |
| `events(product_id, event_type, session_id)` | #4 | two equalities; `session_id` inside, so `COUNT(DISTINCT)` never reads the table |
| `UNIQUE orders(order_number)` | #2 | one index dive; 0 duplicates checked first |
| `orders(created_at, status, total)` | #6 | platform report has no `store_id`, so the 006 indexes cannot help; covering |
| `orders(store_id, shipping_city, created_at)` | #9 | two equalities, then the newest 50 already in order |
| `customers(store_id, last_name)` | #8 | `LIKE 'Fra%'` has no leading wildcard, so it is a range inside one store |

Not indexed: #7 is already index-driven (its cost is the amount of data) and #10 is fast. Store-level indexes
start with `store_id`, the tenant key (T03 rule).

## Before and after (`shopdb_full`, 44M events, 6M orders)
| T01 # | Query | Before | After | Rows examined before → after |
|---|---|---:|---:|---|
| 1 | events of one session | 46.14 s | 1.1 ms | 44,000,077 → 6 |
| 2 | order by its number | 4.30 s | 0.6 ms | 6,000,009 → 1 |
| 3 | event counts of a store, 7 days | 9.51 s | 36.3 ms | 44,000,074 → 64,687 |
| 4 | sessions that viewed a product | 10.04 s | 0.9 ms | 44,000,074 → 410 |
| 5 | abandoned checkouts, 3 days | 48.68 s | 48.4 ms | 88,004,188 → 8,338 |
| 6 | platform revenue per day, 14 days | 3.33 s | 74.8 ms | 6,000,023 → 146,779 |
| 8 | customers by last-name prefix | 6.8 ms | 0.8 ms | 6,851 → 20 |
| 9 | a store's orders to one city | 115.0 ms | 0.9 ms | 35,206 → 50 |

Every plan changed from `Table scan` to an index range or lookup, mostly covering (`Using index`).
#5 read `events` twice (88M rows); after, both halves use an index and the anti-join probes 8,338 entries.

## T01 again, with the indexes (`db/evidence/t02/t01-after/`)
The same kit workload (8 threads, 300 s), after T02 and T06: the server ran **305,106 statements (1,005/s)**
against about 1,500 (5/s) before. No statement timed out except 2 of 1,315 abandoned-checkout runs (before:
almost every `events` query hit the 20 s limit). The slowest average is now 367 ms (abandoned checkouts) instead of
20 s, and the new #1 by total time is the platform revenue report (207 ms average, run 2,584 times). The
remaining cost is the amount of data these reports aggregate, not a missing index.

## What the indexes cost
- **Storage:** +6.5 GB on `events` (2.7 + 1.2 + 2.6 GB). That is more than the table data itself (4.3 GB), because
  each secondary index entry also holds the primary key. +0.6 GB on `orders`, +42 MB on `customers`.
- **Writes:** 20,000 inserts in a rolled-back transaction: `events` 9,745 → 8,453 rows/s (**13 % slower**),
  `orders` 8,586 → 8,181 rows/s (**5 % slower**). Every insert now updates 3 more B-trees on `events`.
- **Build:** online (`ALGORITHM=INPLACE, LOCK=NONE`, reads and writes continue): 27 min for `events`,
  2.5 min for `orders`, 12 s for `customers`.
- **Application:** `order_number` is now UNIQUE. Checkout used to insert `''` and then set the number, so concurrent
  checkouts would have waited on each other's `''`. It now inserts a unique placeholder and renames it in the same
  transaction (`backend/src/routes/orders.ts`). All 90 tests still pass.

## Trade-off
`events` is written all the time (the storefront logs every page view), so we kept it to three indexes, each
shared by several queries, instead of one per query. A 13 % slower insert is worth it: the four slowest
analytics queries went from 10–48 s to 1–48 ms. The 6.5 GB is the real price, and it is one reason T06
partitions `events`: old months can be dropped together with their part of every index.
