# MarketNest

Multi-vendor marketplace for **DB-102 Advanced Database Systems** (An-Najah, Fall 2026) — Group 11.
React + TypeScript · Node.js + Express · MySQL 8.4 (course `shopdb`) · later Redis, Elasticsearch, Kibana.

| Section | Owner | Status |
|---|---|---|
| 1. Accounts, roles, admin panel | Masoud | ✅ [implemented](docs/section-1-auth-admin.md) |
| 2. Store directory, catalogue, search | Hossam | ✅ [implemented](docs/section-2-catalog.md) |
| 3. Cart, checkout, order history | Abdulrahman | ✅ [implemented](docs/section-3-orders.md) |
| 4. Seller dashboard | Moqtada | ✅ [implemented](docs/section-4-seller.md) |

```
marketnest/
├── db/
│   ├── migrations/   our tables, added NEXT TO the kit's 8 tables (never edits them)
│   ├── down/         removes our tables (run before reloading the kit)
│   └── explain/      EXPLAIN ANALYZE of our main queries, for the milestone report
├── backend/          Express API (src/routes/*, one file per area)
├── frontend/         React app (Vite)
└── docs/             design notes per section
```

## 1. Before you start

You need the course database from **Assignment 1**: MySQL 8.4 with the
[capstone kit](https://github.com/firasshakaa-najah/db102-capstone-kit) loaded into `shopdb`
(`scripts/setup.sh`, `python3 generator/generate.py`, `scripts/load.sh`).
On Windows MySQL runs inside WSL; Node and VS Code can stay on Windows — WSL forwards `127.0.0.1:3306`.

You also need **Node.js 20+** (`node -v`).

## 2. First run

```bash
npm run install:all                       # backend + frontend packages
cp backend/.env.example backend/.env      # then set MIGRATE_DB_USER / MIGRATE_DB_PASSWORD
npm run db:migrate                        # adds the Section 1 tables + demo accounts to shopdb
```

Then two terminals:

```bash
npm run dev:api     # http://localhost:4000/api/health
npm run dev:web     # http://localhost:5173
```

Check everything works (with the API running): `npm run test:api` → `all checks passed`.

### Demo accounts (password `MarketNest@2026`)

| Email | Role |
|---|---|
| `admin@marketnest.test` | platform admin |
| `owner1@marketnest.test` … `owner180@marketnest.test` | owner of kit tenant 1 … 180 |
| `shopper@marketnest.test` | customer |

## 3. Reloading the kit data

The kit's `scripts/load.sh` drops and recreates `tenants`, `stores`, `customers`, and MySQL refuses
while our foreign keys point at them. So:

```bash
npm run db:down          # 1. remove our tables
scripts/load.sh          # 2. (in the kit folder) reload shopdb
npm run db:migrate       # 3. add our tables back
```

The kit's `scripts/evidence.py` lists every table in `shopdb`. Before running it for a graded
assignment, run `npm run db:down` so it sees the kit's schema only, then `npm run db:migrate` again.

For the full dataset set `DB_NAME=shopdb_full` in `backend/.env` and run `npm run db:migrate` once more.

## 4. Rules for every section

1. **Never change the kit's tables.** Add new tables or views in a new file `db/migrations/NNN_*.sql`.
2. **The tenant comes from the signed-in user**, never from the URL or the request body:
   `const tenantId = tenantOf(req.user)` — and it is the first condition in the `WHERE`.
3. **Every index a tenant query uses starts with `tenant_id` or `store_id`.** Add the query to
   `db/explain/` with its `EXPLAIN ANALYZE`.
4. **Several writes that belong together go in one `withTransaction(...)`**; do slow work
   (bcrypt, HTTP calls) before it, and lock rows in one fixed order.
5. **Counters are updated in SQL** (`SET stock_qty = stock_qty - ? WHERE ... AND stock_qty >= ?`),
   never read → compute in JS → write back.

## API so far

| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/register` | visitor → customer |
| POST | `/api/auth/register-merchant` | visitor → merchant (user + tenant + store) |
| POST | `/api/auth/login` | anyone |
| GET | `/api/auth/me` | signed in |
| GET | `/api/merchant/stores` | merchant (own tenant only) |
| GET | `/api/admin/stats` | admin |
| GET | `/api/admin/users?role=&status=&q=&after=` | admin |
| PATCH | `/api/admin/users/:id/status` | admin |
| GET | `/api/admin/stores?status=&q=&after=` | admin |
| PATCH | `/api/admin/stores/:id/status` | admin |
| GET | `/api/admin/audit?tenantId=&after=` | admin |
| PATCH | `/api/merchant/stores/:id` | merchant (own tenant only) |
| GET / POST / PATCH | `/api/merchant/products`, `/api/merchant/products/:id` | merchant |
| PATCH | `/api/merchant/products/:id/stock` | merchant |
| GET / PATCH | `/api/merchant/orders?storeId=&status=&after=`, `/api/merchant/orders/:id/status` | merchant |
| GET | `/api/merchant/sales?storeId=&days=&to=` | merchant |

Send the token from login as `Authorization: Bearer <token>`.
