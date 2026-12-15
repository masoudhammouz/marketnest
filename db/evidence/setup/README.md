# Setup: the demo laptop (Masoud)

The live check and the video run on one machine with the full dataset (`shopdb_full`, ~78M rows).
Everyone else develops on the lab data or Azure and hands over scripts; nobody needs this machine.

| Step | Where | Command | Time |
|---|---|---|---|
| 1. Give WSL 12 GB | PowerShell | see the root README / plan; then `wsl --shutdown` | 1 min |
| 2. Generate + load the full data | WSL (Ubuntu-24.04) | `bash /mnt/d/Dev/projects/marketnest/db/evidence/setup/load-full.sh` | 30-50 min |
| 3. Elasticsearch + Kibana | PowerShell, repo root | `docker compose up -d` | 3-5 min first time |
| 4. Our tables on shopdb_full | PowerShell, repo root | `npm run full:migrate` | 5-15 min (indexes on 6M orders) |
| 5. App on the full data | two PowerShell windows | `npm run full:dev:api` and `npm run dev:web` | - |
| 6. All smoke tests on full | PowerShell | `npm run full:test` | 1 min |

`load-full.sh` writes `row-counts-full.txt` here (evidence for part 1 of the video) and a log
(`load-full.log`, not committed).

`npm run full:*` reads `backend/.env.full` (local WSL MySQL, `shopdb_full`); the plain commands keep
using `backend/.env` (Azure). Copy `backend/.env.full.example` if `.env.full` is missing and put the
local MySQL admin password in `MIGRATE_DB_PASSWORD`.

Note: the kit loads with `sql_log_bin = 0`, so the binlog does not contain the initial data.
A replica (T08) or a point-in-time restore (T07) starts from a dump, then replays the binlog.
