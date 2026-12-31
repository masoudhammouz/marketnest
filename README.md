# MarketNest

Multi-tenant marketplace for **DB-102 Advanced Database Systems** (An-Najah, Fall 2026), **Group 11**.
180 tenants run 200 stores. Shoppers browse, search and check out across stores, merchants run their own stores,
and the admin manages accounts and stores. It runs on the course kit's full dataset: **72 million rows**
(44M events, 14.4M order items, 6M orders, 6M payments, 1.5M customers).

React + TypeScript · Node.js + Express (raw SQL with `mysql2`) · MySQL 8.0 · Elasticsearch + Kibana 8.15
· Docker for the extra MySQL servers (replica, shard).

**Project files on Google Drive (15-min video, report):** [MarketNest folder](https://drive.google.com/drive/folders/135r7eFEWsbgZ8iISAuRabE_bYpCDqyuC?usp=sharing) · **Report:** [docs/report/DB102-Final-11-MarketNest.pdf](docs/report/DB102-Final-11-MarketNest.pdf)

| Section | Owner | Notes |
|---|---|---|
| 1. Accounts, roles, admin panel | Masoud Hammouz | [docs/section-1-auth-admin.md](docs/section-1-auth-admin.md) |
| 2. Store directory, catalogue, search | Hussam Darawsheh | [docs/section-2-catalog.md](docs/section-2-catalog.md) |
| 3. Cart, checkout, order history | Abdulrahman Hassoun | [docs/section-3-orders.md](docs/section-3-orders.md) |
| 4. Seller dashboard | Saif Owda | [docs/section-4-seller.md](docs/section-4-seller.md) |

Schema: [db/schema/ddl.sql](db/schema/ddl.sql) (full DDL, dumped from `shopdb_full`) and [docs/erd.md](docs/erd.md).
Report pages: [docs/report/](docs/report/). Who did what: [docs/report/contributions.md](docs/report/contributions.md).

## Results and how to reproduce them

Every number below comes from a script in this repository, run on `shopdb_full`. The command writes the evidence
file again. "PS" = PowerShell at the repo root (Node runs on Windows). "WSL" = Ubuntu, in `/mnt/d/Dev/projects/marketnest`.

| Objective | Result on the full data | Reproduce | Evidence |
|---|---|---|---|
| Tenant isolation | 12 attacks on another tenant's store: all refused, rows unchanged | PS: `npm run full:isolation` (API running) | [db/evidence/tenant](db/evidence/tenant) |
| Speed | store pages and checkout 2–22 ms (< 1 s); search and dashboards ≤ 1.3 s (< 2 s) | PS: `npm run full:speed` | [db/evidence/speed](db/evidence/speed) |
| Flows | 90 end-to-end checks pass | PS: `npm run full:test` (API running) | |
| T01 slow queries | top 10 with `EXPLAIN ANALYZE` and root cause; 6 of 10 were full scans | WSL: `bash db/evidence/t01/run.sh full` | [db/evidence/t01](db/evidence/t01) |
| T02 indexes | 7 indexes: 46 s → 1.1 ms, 48.7 s → 48 ms; +6.5 GB, inserts 13 % slower; workload 5 → 1,005 statements/s | PS: `node --import tsx scripts/t02-indexes.ts full before / build / after` (in `backend/`) | [db/evidence/t02](db/evidence/t02) |
| T04 transactions | 3 injected checkout failures, all rolled back | PS: `node --import tsx scripts/t04-rollback.ts full` (in `backend/`) | [db/evidence/t04](db/evidence/t04) |
| T05 deadlocks | opposite lock order 65 deadlocks; fixed order 0, 18 % more throughput | PS: `node --import tsx scripts/t05-deadlocks.ts full` (in `backend/`) | [db/evidence/t05](db/evidence/t05) |
| T06 partitioning | `events` by month (33 partitions); monthly report 11.2 s → 1.3 s by pruning | WSL: `bash db/evidence/t06/partition.sh full` once, then `bash db/evidence/t06/run.sh full` | [db/evidence/t06](db/evidence/t06) |
| Sharding (bonus) | 2 servers, `store_id` directory; routed and scatter-gather answers match, also after moving a store | WSL: `bash db/evidence/t06/shard-demo.sh full` | [db/evidence/t06](db/evidence/t06) |
| T07 backup and PITR | nightly dump + binlog; bad UPDATE undone in 44 s, RPO = 0; full restore 16 min | WSL: `bash db/evidence/t07/pitr-demo.sh` | [db/evidence/t07](db/evidence/t07) |
| T08 replica (bonus) | GTID replica, lag rises to 8 s and returns to 0, writes refused | WSL: `bash db/evidence/t08/setup.sh full && bash db/evidence/t08/lag-demo.sh full` | [db/evidence/t08](db/evidence/t08) |
| T09 monitoring | collector every 10 s, Kibana dashboard, 6 alert rules (tested by firing them) | PS: `npm run kibana:setup`, `npm run full:monitor` | [db/evidence/t09](db/evidence/t09) |
| Elasticsearch (bonus) | product search on ES with MySQL fallback; same hits as MySQL on 10 searches | PS: `npm run full:es-sync`, `npm run full:search-compare` | [db/evidence/es](db/evidence/es) |
| Kibana (bonus) | dashboard and rules built from code | PS: `npm run kibana:setup` | [db/evidence/t09](db/evidence/t09) |

## 1. Before you start

- **MySQL 8** with the [capstone kit](https://github.com/firasshakaa-najah/db102-capstone-kit). On Windows,
  MySQL runs inside WSL (Ubuntu), and Node and VS Code stay on Windows; WSL forwards `127.0.0.1:3306`.
  **Keep an Ubuntu window open: MySQL stops when WSL stops.**
- **Node.js 20+** on Windows.
- **Docker Desktop**, with WSL integration enabled for Ubuntu (for Elasticsearch, Kibana, replica and shard).

## 2. Run it on the lab data (`shopdb`, minutes)

```bash
npm run install:all                       # backend + frontend packages
cp backend/.env.example backend/.env      # then set MIGRATE_DB_USER / MIGRATE_DB_PASSWORD
npm run db:migrate                        # our tables, indexes and demo accounts, next to the kit's tables
npm run dev:api                           # terminal 1: http://localhost:4000/api/health
npm run dev:web                           # terminal 2: http://localhost:5173
npm run test:all                          # terminal 3: all end-to-end checks
```

## 3. Run it on the full data (`shopdb_full`, the demo machine)

```bash
# WSL: generate and load the kit's full dataset (~16 min), see db/evidence/setup/README.md
bash db/evidence/setup/load-full.sh
```
```powershell
# PowerShell, repo root
copy backend\.env.full.example backend\.env.full   # set MIGRATE_DB_PASSWORD
npm run full:migrate                               # our tables and indexes (T02 indexes take ~30 min)
docker compose up -d elasticsearch kibana
npm run full:dev:api                               # window 1
npm run dev:web                                    # window 2
npm run full:test                                  # window 3
```
Every `npm run full:*` command reads `backend/.env.full` instead of `backend/.env`. Then partition `events` once
(WSL, ~45 min): `bash db/evidence/t06/partition.sh full`.

### Demo accounts (password `MarketNest@2026`)

| Email | Role |
|---|---|
| `admin@marketnest.test` | platform admin |
| `owner1@marketnest.test` … `owner180@marketnest.test` | merchant, owner of kit tenant 1 … 180 |
| `shopper@marketnest.test` | customer |

The kit data ends on **2026-09-13**: in the seller dashboard, set "Up to" to that date to see the kit's sales.

## 4. Reloading the kit data

The kit's `scripts/load.sh` drops and recreates `tenants`, `stores` and `customers`, and MySQL refuses while our
foreign keys point at them:

```bash
npm run db:down          # 1. remove our tables and indexes
scripts/load.sh          # 2. (in the kit folder) reload shopdb
npm run db:migrate       # 3. add them back
```

## 5. Layout

```
marketnest/
├── backend/            Express API (src/routes: auth, catalog, cart, orders, merchant, admin)
│   └── scripts/        migrate, tests, speed check, T02/T04/T05 evidence, monitor, isolation demo, ES sync
├── frontend/           React app (Vite)
├── db/
│   ├── migrations/     001–008: our tables, indexes (T02) and partitioning (T06), next to the kit's tables
│   ├── down/           undo files for every migration
│   ├── schema/         ddl.sql (full DDL) and dump-ddl.sh
│   └── evidence/       one folder per objective: scripts + results on lab and full data
├── docs/               erd.md, section notes, report/ (report pages, video scripts, contributions)
└── docker-compose.yml  Elasticsearch, Kibana, replica pair (profile replica), shard 2 (profile shard)
```

## 6. Rules every section follows

1. **Never change the kit's tables.** Changes are new files `db/migrations/NNN_*.sql`, each with a down file.
2. **The tenant comes from the signed-in user**, never from the URL or the request body:
   `const tenantId = tenantOf(req.user)`, and it is the first condition in the `WHERE`.
3. **Every index a tenant query uses starts with `tenant_id` or `store_id`.**
4. **Writes that belong together go in one `withTransaction(...)`.** Slow work (bcrypt, HTTP calls) happens before
   it, and rows are locked in one fixed order.
5. **Counters are updated in SQL** (`SET stock_qty = stock_qty - ? WHERE ... AND stock_qty >= ?`), never by
   reading, computing in JavaScript and writing back.
6. **Lists use keyset pagination** (`WHERE id < ? ORDER BY id DESC LIMIT n`), never `OFFSET`.

## API

| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/register-merchant`, `/api/auth/login` | visitor |
| GET | `/api/auth/me` | signed in |
| GET | `/api/catalog/stores`, `/api/catalog/stores/:slug/products`, `/api/catalog/categories`, `/api/catalog/products/:id`, `/api/catalog/search?q=` | anyone |
| GET / POST / PATCH / DELETE | `/api/cart`, `/api/cart/items`, `/api/cart/items/:productId` | customer |
| POST | `/api/orders/checkout` | customer |
| GET | `/api/orders`, `/api/orders/:id` | customer (own orders only) |
| GET / PATCH | `/api/merchant/stores`, `/api/merchant/stores/:id` | merchant (own tenant only) |
| GET / POST / PATCH | `/api/merchant/products`, `/api/merchant/products/:id`, `/api/merchant/products/:id/stock` | merchant |
| GET / PATCH | `/api/merchant/orders`, `/api/merchant/orders/:id`, `/api/merchant/orders/:id/status` | merchant |
| GET | `/api/merchant/sales?storeId=&days=&to=` | merchant |
| GET / PATCH | `/api/admin/stats`, `/api/admin/users`, `/api/admin/users/:id/status`, `/api/admin/stores`, `/api/admin/stores/:id/status`, `/api/admin/audit` | admin |

Send the token from login as `Authorization: Bearer <token>`.
