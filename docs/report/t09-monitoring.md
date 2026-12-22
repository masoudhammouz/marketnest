# T09: Health dashboard and alerts (and the Kibana bonus)

**Group 11 · MarketNest · Masoud** · `backend/scripts/monitor.ts`, `db/evidence/t09/`

## Design
```
MySQL (shopdb_full) ──► monitor.ts every 10 s ──► Elasticsearch: mn-health, mn-slow, mn-audit
                                                        │
                          Kibana dashboard "MarketNest health" ◄──┤
                          6 Kibana alert rules, checked every minute ──► mn-alerts + server log
```

The collector reads what MySQL itself reports, so it measures the database, not our guesses:

| Signal | Source |
|---|---|
| Up/down, response time of a real page (the store list, through the API) and of `SELECT 1` | the collector itself |
| Queries/s, threads connected/running, slow queries, row lock waits, commits/rollbacks | `SHOW GLOBAL STATUS` deltas |
| Deadlocks | `information_schema.INNODB_METRICS` (`lock_deadlocks`) |
| Buffer pool hit %, undo history length | InnoDB status counters |
| Top 10 statements by total time, every minute | `performance_schema.events_statements_summary_by_digest` (the same source as T01) |
| Replica lag, when T08 runs | `SHOW REPLICA STATUS` on the replica |
| Business activity: new orders, logins, suspensions | `orders`, and our `audit_log` table |

## Alerts
| Rule | Fires when | Severity |
|---|---|---|
| MySQL down | a sample with `up = 0` in the last minute | critical |
| No health data | no sample in 2 minutes (the monitor or Elasticsearch stopped) | critical |
| Store page slower than 1 s | average store-page time > 1,000 ms over 2 min (the project's own target) | warning |
| Slow queries spike | > 20 new slow queries in 2 min | warning |
| Deadlock detected | any deadlock in the last 5 min | warning |
| Too many queries running | > 20 threads running at once | warning |

**Tested by making them fire** (`alert-demo.sh`):
- `deadlock` creates 3 real deadlocks on a demo table. "Deadlock detected" fired with value 3 within a minute.
- `load` runs the kit workload with 24 threads, which drives slow queries and running threads up.
- `down` stops MySQL for 2 minutes. The store-page probe fails, and "MySQL down" fires.

Stopping the collector made "No health data" fire, so a broken monitor cannot stay silent.

## Kibana (bonus)
`npm run kibana:setup` builds everything from code, and it is safe to run again:
- index mappings and data views;
- the dashboard `marketnest-health`. Six headline numbers: MySQL up, store page ms, queries/s, threads running,
  buffer-pool hit % and deadlocks. Four time charts: response time, load, problems (slow queries, lock waits,
  deadlocks) and business (new orders, commits, rollbacks). Three tables: fired alerts, app activity from
  `audit_log`, and the slowest statements;
- the 6 rules, with an index connector (`mn-alerts`) and a server-log connector.

Nothing is clicked by hand, so the dashboard can be rebuilt on any machine in a minute.

## Why these thresholds
The 1 s page rule is the project's own target, so the alert fires before a user would complain. A deadlock is
rare after T05's fixed lock order, so any deadlock is worth a look. 20 running threads is about twice what the full
workload needs at peak. Each alert checks a window of 2 to 5 minutes rather than a single sample, which avoids
false alarms from one slow request.
