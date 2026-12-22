# Masoud: opening, tenant isolation, setup and speed, T07, T09 and Kibana (video script)

**Group 11 · MarketNest · DB-102 Advanced Database Systems** · about 5 minutes in two parts (see `video-plan.md`)

## Before recording (not on camera)
1. Open the Ubuntu window first: `wsl -d Ubuntu-24.04`, then run `mysqladmin -udb102 -pdb102 -h127.0.0.1 ping`.
   It must print `mysqld is alive`.
2. Start Docker Desktop. Then, in PowerShell at the repo root, run `docker compose up -d elasticsearch kibana`.
   Wait about 1 minute.
3. Open three PowerShell windows at the repo root:
   - window 1: `npm run full:dev:api`
   - window 2: `npm run dev:web`
   - window 3: `npm run full:monitor` (leave it running at least 5 minutes before the T09 part, so the charts have data)
4. Browser tabs:
   - http://localhost:5173 (signed out)
   - http://localhost:5601/app/dashboards#/view/marketnest-health (time range: last 15 minutes)
5. In VS Code, open these as Markdown preview: `db/evidence/setup/row-counts-full.txt`,
   `db/evidence/speed/speed-shopdb_full.md` and `db/evidence/t07/pitr-result.txt`.
6. Do not run `full:speed` or `t01/run.sh` on camera. They overwrite the evidence files.

## Part A: opening (about 2.5 min)

### 1. What MarketNest is (0:00 – 0:30)
**Screen:** the shop at http://localhost:5173.
**Say:** "Hi, we are Group 11 and this is MarketNest, a multi-tenant marketplace. 180 tenants own 200 stores. Everything
you see runs live on the full dataset: 72 million rows, 44 million events and 6 million orders."
**Click:** a store, then a product. **Sign in** as `shopper@marketnest.test` and add the product to the cart. Show the cart.
(The other members show their flows in their parts.)

### 2. Tenant isolation: an attack that fails (0:30 – 1:30)
**Say:** "In a shared schema, the most important rule is that a merchant never touches another tenant's data. So let us
attack. I sign in as the merchant of tenant 1 and attack a store of tenant 2."
**Run** in PowerShell window 3. Stop the monitor for a moment, or use a fourth window:
```powershell
npm run full:isolation
```
**Point at:**
- the 12 rows of the table. Changing the price to 0.01, cancelling an order and renaming the store all get **404**.
- the **forged token** claiming tenant 2, which gets **401**.
- the before/after table: the rows are unchanged, and the last line reads `PASS`.

**Say:** "Every attempt fails. The tenant comes from the signed token, never from the URL, and it is the first condition
of every merchant query: `WHERE tenant_id = ? AND id = ?`. And we answer 404, not 403, so an attacker cannot even learn
which ids belong to other tenants."

### 3. The data and the speed (1:30 – 2:30)
**Screen:** `row-counts-full.txt`.
**Say:** "One script, load-full.sh, generates and loads the kit's full dataset in about 16 minutes."
**Screen:** `speed-shopdb_full.md`.
**Say:** "We measured every page through the API, on the largest store. Store pages and checkout take 2 to 22
milliseconds, against a target of 1 second. Search and dashboards take at most 1.3 seconds, against 2 seconds. And
all 90 end-to-end tests pass on this data."
*(Then Hossam starts.)*

## Part B: operations (about 2.5 min, after Abdulrahman)

### 4. T07: backup and point-in-time recovery (0:00 – 1:15)
**Screen:** `pitr-result.txt`. Optionally run it live in Ubuntu: `bash db/evidence/t07/pitr-demo.sh`. It takes about 1
minute and is safe to run again.
**Say:** "Every night at 2 a.m. cron takes a full backup with mysqldump --single-transaction, without locking the shop,
and the binary log records every change after it. In the drill, three good edits happen after the backup, and then the
mistake: every product of the largest store set to price 0. We restore the table from the backup in 44 seconds, then
replay the binary log and stop exactly before the mistake. The total is back to the value just before it, and the
three later edits are kept. So no committed change is lost: RPO is zero. A full restore of all 72 million rows takes
16 minutes; that is our RTO for losing the whole database."

### 5. T09 and Kibana: dashboard and alerts (1:15 – 2:30)
**Screen:** the Kibana dashboard.
**Say:** "Every 10 seconds our collector reads MySQL's own counters: response time of a real page, queries per second,
running threads, slow queries, lock waits, deadlocks and buffer pool hits, plus the slowest statements from
performance_schema. Everything goes to Elasticsearch, and this dashboard and six alert rules are built from code."
**Run** in Ubuntu: `bash db/evidence/t09/alert-demo.sh deadlock`. Wait about 1 minute and refresh the dashboard.
**Point at:** the deadlocks chart going up, and the **Fired alerts** table showing "Deadlock detected".
**Say:** "We caused three real deadlocks, and within a minute the alert fired. The same works for MySQL down, slow
queries and too many running queries. If the monitor itself stops, the 'No health data' alert fires, so a broken
monitor cannot stay silent. Thank you."
