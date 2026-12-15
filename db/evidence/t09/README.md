# T09: Health dashboard and alerts, on Kibana (Masoud; Kibana bonus)

```
MySQL (WSL, shopdb_full) ──> monitor.ts every 10 s ──> Elasticsearch (mn-health, mn-slow, mn-audit)
                                                              │
                         Kibana dashboard "MarketNest health" <┤
                         Kibana alert rules (every 1 min) ────>┘──> mn-alerts index + Kibana server log
```

**What is watched** (every 10 s, `backend/scripts/monitor.ts`): MySQL up or down, response time of a
real store page through the API and of `SELECT 1`, queries per second, threads connected/running,
new slow queries (`Slow_queries`), row lock waits, deadlocks (`INNODB_METRICS.lock_deadlocks`),
buffer pool hit %, commits/rollbacks, undo history length, new orders, replica lag (when T08 runs).
Every minute: the 10 statements with the most total time on our database
(`performance_schema.events_statements_summary_by_digest`). Continuously: the app's `audit_log`.

**Alerts** (Kibana rules, checked every minute, written to `mn-alerts` and the Kibana server log):

| Rule | Fires when | Severity |
|---|---|---|
| MySQL down | a sample with `up = 0` in the last minute | critical |
| No health data | no sample at all in 2 minutes (monitor or Elasticsearch stopped) | critical |
| Store page slower than 1 s | average store-page time > 1000 ms over 2 minutes (the project's target) | warning |
| Slow queries spike | more than 20 new slow queries in 2 minutes | warning |
| Deadlock detected | any deadlock in the last 5 minutes | warning |
| Too many queries running | more than 20 threads running at once | warning |

## Commands

```bash
# PowerShell, repo root (Docker running)
npm run kibana:setup          # once: mappings, data views, dashboard, rules (safe to run again)
npm run full:monitor          # leave running in its own window
# open http://localhost:5601/app/dashboards#/view/marketnest-health

# WSL, to make alerts fire for the video
bash db/evidence/t09/alert-demo.sh deadlock   # 3 deadlocks on a demo table   -> "Deadlock detected"
bash db/evidence/t09/alert-demo.sh load       # kit workload, 24 threads, 3 min -> "Slow queries spike"
bash db/evidence/t09/alert-demo.sh down       # MySQL stopped 2 min (sudo)     -> "MySQL down"
```
