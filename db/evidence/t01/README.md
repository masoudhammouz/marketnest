# T01: the 10 slowest queries (Hossam)

One command finds the queries that cost the database the most under load, and saves the evidence.

```bash
# WSL / Linux, from any folder
bash db/evidence/t01/run.sh lab      # shopdb, the small lab data
bash db/evidence/t01/run.sh full     # shopdb_full, the demo data (Masoud's laptop)
```

## What it does

| Step | What | Why |
|---|---|---|
| 1 | `TRUNCATE performance_schema.events_statements_summary_by_digest` | a clean measurement window: only this run is counted |
| 2 | `python3 workload/run_workload.py --target <lab\|full> --threads 8 --duration 300` | the kit's workload: a weighted mix of storefront, checkout, dashboard, report and analytics queries, some of them bad on purpose |
| 3 | ranks the 10 statement shapes with the most **total time** (`SUM_TIMER_WAIT`) | total time = calls x average, so a 5 ms query called a million times counts as much as it should |
| 4 | `EXPLAIN ANALYZE` of a real recorded example (`QUERY_SAMPLE_TEXT`) of each one | the plan shows where the time goes; it really runs the query, so each one has a timeout (120 s) |
| 5 | writes the results | see below |

Not counted: the measuring itself (`performance_schema`, `information_schema`, `EXPLAIN`, `TRUNCATE`,
`SET`, `SHOW`) and the T09 monitor's queries. Stop the monitor for the cleanest list.

## Output

| File | Content |
|---|---|
| `results-<db>.md` | the ranked table (calls, total s, avg/p95 ms, rows examined per row sent, full scans, tmp tables, sorts), then the plan of each query and an empty **Root cause** line to fill in after reading the plan |
| `raw-<db>/workload.txt` | the workload's own report (throughput and latency per query type) |
| `raw-<db>/top10.csv`, `top10.json` | the numbers behind the table |
| `raw-<db>/explain.txt` | every example query with its full plan |
| `raw-<db>/top10-queries.txt` | the 10 query shapes, for whoever designs the indexes (T02) |

## Time and requirements

About **6-7 minutes** on the lab data: 5 min workload plus the plans. On the full data allow more:
the heavy report queries on 6M orders can take tens of seconds each (the timeout stops any plan after 2 min).

Needs the `mysql` client and `python3` with `pymysql` (the kit's workload needs it too), the kit in
`~/db102-capstone-kit`, and a MySQL account that can read `performance_schema` and truncate it
(the kit user `db102`).

| Variable | Default | Meaning |
|---|---|---|
| `DB102_USER`, `DB102_PASSWORD` | `db102`, `db102` | account for TRUNCATE and the ranking |
| `DB102_HOST`, `DB102_PORT` | `127.0.0.1`, `3306` | server |
| `KIT` | `~/db102-capstone-kit` | folder of the capstone kit |
| `APP_USER`, `APP_PASSWORD` | the kit's `app`/`app` | account the workload runs as |
| `THREADS`, `DURATION` | `8`, `300` | workload size; `DURATION=20` is a quick dry run |
| `EXPLAIN_TIMEOUT` | `120` | seconds allowed per `EXPLAIN ANALYZE` |

Run it against your **own local** MySQL: the workload inserts `events` rows.

## Limits to know

- `performance_schema` keeps one example per statement shape (the slowest one it saw) and cuts it at
  `performance_schema_max_sql_text_length` (1024 characters). A cut example cannot be explained; the
  results say so instead of failing.
- Only `SELECT` can be `EXPLAIN ANALYZE`d. Other statements get a plain `EXPLAIN`.
- The ranking changes a little between runs (random parameters). Numbers in the report must come from
  the `results-<db>.md` of the run you cite.
