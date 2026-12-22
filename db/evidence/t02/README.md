# T02: indexing

Input: the ten slowest queries of T01 (`db/evidence/t01/results-shopdb_full.md`), each with its root cause.
Fix: `db/migrations/007_t02_indexes.sql` (seven indexes; the header explains which T01 rank each one fixes and
why its columns are in that order). Undo: `db/down/007_t02_indexes.down.sql`.

## Reproduce

PowerShell, from `backend/` (Node runs on Windows), with MySQL running in WSL. The script connects as
`db102`/`db102` on 127.0.0.1:3306 (override with `DB102_USER`, `DB102_PASSWORD`, `DB102_HOST`, `DB102_PORT`).

```powershell
cd backend
node --import tsx scripts/t02-indexes.ts full before   # ~5 min: measure without the indexes, pick the parameter values
node --import tsx scripts/t02-indexes.ts full build    # ~10-25 min: apply migration 007, time each ALTER, record it
node --import tsx scripts/t02-indexes.ts full after    # ~2 min: measure again, write results-shopdb_full.md
```

Use `lab` instead of `full` for `shopdb` (seconds). `before` refuses to run if the indexes already exist, so
"before" is always measured on a table without them. To measure from scratch again: run the down file, delete
`007_t02_indexes.sql` from `schema_migrations`, then the three steps.

## What is measured

| | how |
|---|---|
| time | wall-clock time of the statement from the client; median of 5 runs, or 1 run when it takes over 2 s; capped at 60 s (`MAX_EXECUTION_TIME`, `T02_CAP_MS`) |
| rows examined | `performance_schema.events_statements_history.ROWS_EXAMINED`: the server's own count for that statement |
| plan | `EXPLAIN` (access type, index, estimated rows) and `EXPLAIN ANALYZE` (skipped "before" when the statement takes over 5 s, to keep the run short) |
| same input | `before` picks real values once (a session, an order number, a store, a product, a name prefix, a city) by primary-key probes and saves them in `before-<db>.json`; `after` reuses them |
| storage | `mysql.innodb_index_stats` size per index, and `information_schema.tables` data/index size, after `ANALYZE TABLE` |
| write cost | 20,000 rows (`T02_WRITE_ROWS`) inserted into `events` and `orders` in batches of 500 inside a transaction that is rolled back (median of 3): rows/s before vs after. Nothing is left behind; only AUTO_INCREMENT values are used up |
| build cost | seconds of each `ALTER TABLE ... ADD INDEX` (online: `ALGORITHM=INPLACE, LOCK=NONE`) |

## Files

- `results-<db>.md`: the before/after table, plans, storage, write and build cost
- `before-<db>.json`, `after-<db>.json`, `build-<db>.json`: the raw measurements
- `t01-after/`: T01 re-run on the full data with the indexes in place (the new top-10)

## Application change

`order_number` is now UNIQUE. The checkout used to insert every new order with `order_number = ''` and set the
real number right after; with a unique index, two concurrent checkouts would then wait on each other's `''`.
`backend/src/routes/orders.ts` now inserts a unique placeholder (`tmp-` + 20 random hex characters, fits
`VARCHAR(24)`) and renames it to `MN-<id>` in the same transaction, as before.
