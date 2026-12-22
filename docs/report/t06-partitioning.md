# T06: Partitioning `events` (and sharding, bonus)

## Which table and which key
`events` holds 44M of the ~72M rows. It is append-only clickstream, and its reports ask for a time window
("last 7 days", "August"). We partition it **by month on `occurred_at`** (`PARTITION BY RANGE COLUMNS`):
33 partitions on `shopdb_full`, from `p202408` to `p202703`, plus `pmax` for anything later. A month holds
1.1–2.3M rows.

Keys we rejected:
- **`store_id` (HASH or LIST):** stores are very uneven (orders per store on `shopdb_full`: largest 719,317, smallest 490, average 30,000; one store holds 12 % of all orders), so hash partitions would be uneven too. It also
  prunes nothing for platform reports by month, and the session and product queries do not carry `store_id` either.
- **`tenant_id`:** same skew, and a tenant can own several stores.
- **`id` (RANGE):** prunes only id lookups, which the primary key already serves. It does not help archiving by date.

MySQL rules we had to follow:
- Every unique key must contain the partitioning column, so the primary key became `(id, occurred_at)`.
- A partitioned table cannot have foreign keys; `events` has none.
- Secondary indexes become local, one B-tree per partition. The three T02 indexes were rebuilt that way.

**How:** `db/evidence/t06/partition.sh` built the partitioned copy, filled it in chunks of 250k ids (510 s for
44M rows), built the indexes (32 min), checked that both tables had the same row count and max id, and swapped
the names in one atomic `RENAME TABLE`. The same layout is in `db/migrations/008_t06_partition_events.sql`,
which does it in one `ALTER` on the small lab database.

## Pruning: queries that carry the key (`db/evidence/t06/results-shopdb_full.md`)
| Query | Partitions read (`EXPLAIN`) | Time (`EXPLAIN ANALYZE`) |
|---|---|---:|
| Events in August 2026, all stores | **1 of 33** (`p202608`) | **1.29 s** |
| Same query on the unpartitioned original (`events_old`) | whole table, 44M index entries | 11.21 s |
| Same month written as `DATE_FORMAT(occurred_at, '%Y-%m') = '2026-08'` | **33 of 33**: pruning lost | 16.01 s |
| One store, last 7 days (T01 #3) | 8 of 33 (Sept. + the 7 empty future months) | 42 ms |
| `SELECT COUNT(*) FROM events PARTITION (p202608)` | 1 of 33 | 206 ms |

The monthly report has no filter that any index starts with, so before partitioning it read all 44M entries.
Pruning makes it read only August's 2.35M entries: **8.7× faster** with no new index. Wrapping the column in a
function hides the range from the optimizer, so every partition is read again. The predicate must be on the
bare column.

## Cross-partition queries: queries without the key
| Query | Partitions read | Time |
|---|---|---:|
| Events of one session (T01 #1) | 33 of 33 | 0.9 ms |
| Distinct sessions that viewed a product (T01 #4) | 33 of 33 | 0.7 ms |

These queries cannot be pruned because they do not filter on `occurred_at`. They stay fast only because of the
local T02 indexes: one small lookup in each of the 33 index trees. This is the cost of partitioning: every query
without the key pays one probe per partition. With hundreds of partitions that would add up, which is one
reason we use months and not days.

## Maintenance
On a demo table with the same layout (200k rows per month): `DELETE` of one month row by row versus
`ALTER TABLE ... DROP PARTITION` of the next month, and `REORGANIZE PARTITION pmax` to add a new month.
The real rows are not touched. Result on `shopdb_full`: `DELETE` of 200,000 rows **1,651 ms**, `DROP PARTITION` of
200,000 rows **368 ms**, adding a month **367 ms**. `DROP PARTITION` drops one file, so its time does not grow with the number of
rows. `DELETE` must find, lock, undo-log and purge every row and every index entry. Archiving a month of
2M events is therefore a metadata change instead of a 2M-row transaction.

## Costs
- The rebuild took 510 s of copy plus 32 min of index builds, and needed room for a second copy during the swap
  (`events_old` is dropped afterwards).
- The primary key is 8 bytes wider, `(id, occurred_at)`.
- Every query without `occurred_at` probes all partitions.
- The copy was not written to the binary log (44M rows), so a new full backup was taken right after as the new
  starting point for PITR (T07).

## Bonus: sharding by `store_id` (`db/evidence/t06/shard-demo.sh`, `shard-results-shopdb_full.md`)
Partitioning splits a table inside one server. Sharding splits the data across servers.
- **Setup:** shard 1 is a database on the local MySQL 8.0. Shard 2 is a second server, MySQL 8.4 in Docker.
  Shard key: `store_id`. Every seller, cart and checkout query names one store, so its transaction stays on one
  shard.
- **Routing:** a **directory** table `shard_map(store_id → shard)` tells the router where each store lives.
  Four real stores were spread over the two shards, with their products, customers, orders, items and payments
  (3,553 orders).
- **Routed query:** a store's sales since June goes to exactly one shard. All four results equal the
  single-server result.
- **Scatter-gather:** a platform total has no store key, so every shard computes a partial result and the router
  adds them: 210 + 253 = 463 orders and 54,841.35 in revenue, equal to the single server. A JOIN across shards is
  not possible in SQL; that work moves to the router.
- **Resharding:** store 198 was moved from shard 1 to shard 2 by copying its rows, switching its `shard_map` row,
  and deleting the old copy (1.8 s). The routed and scatter-gather answers were unchanged.
- **Why a directory:** with `hash(store_id) mod N`, adding a shard would remap most stores. A directory moves one
  store at a time. Consistent hashing would be the next step.
