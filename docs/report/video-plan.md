# Final video plan (at most 15 minutes, every member speaks)

**Group 11 · MarketNest** · recorded on Masoud's laptop against `shopdb_full`. Scripts: `video-<name>.md`.

| Time | Who | What | Script |
|---|---|---|---|
| 0:00 – 2:30 | Masoud | what MarketNest is, **tenant isolation attack that fails**, full data, speed | `video-masoud.md` part A |
| 2:30 – 5:00 | Hossam | T01 top-10 slow queries with root cause; Elasticsearch search (bonus) | `video-hossam.md` |
| 5:00 – 7:30 | Saif | T02 indexes before/after + cost; T06 partitioning + pruning; sharding (bonus) | `video-saif.md` |
| 7:30 – 10:00 | Abdulrahman | T04 checkout rollback; T05 deadlock and fix; T08 replica lag + GTID (bonus) | `video-abdulrahman.md` |
| 10:00 – 12:30 | Masoud | T07 backup + PITR; T09 dashboard + alert firing (Kibana bonus) | `video-masoud.md` part B |
| 12:30 – 13:30 | everyone, 15 s each | each member's own pages in the browser: shopper (cart, checkout, orders), seller dashboard, admin panel, search | below |
| 13:30 – 15:00 | | spare time: do not plan to use it | |

## The UI round (12:30 – 13:30)
Every flow is shown from the UI at least once, with no dead end:

| Member | Show |
|---|---|
| Hossam | search "cotton" from the shop page, open a store, filter a category, open a product |
| Abdulrahman | as `shopper@marketnest.test`: cart with two stores, checkout, "2 orders placed", order details |
| Saif | as `owner1@marketnest.test`: overview (set **Up to = 2026-09-13**, the last day of the kit data), products, change stock, an order → mark paid |
| Masoud | as `admin@marketnest.test`: overview numbers, users, suspend and activate a store |

## Rules for the recording
- **Before:** open the Ubuntu window (`mysqld is alive`), start Docker (`docker compose up -d elasticsearch kibana`),
  run `npm run full:dev:api`, `npm run dev:web` and `npm run full:monitor`, then wait 5 minutes.
- **Never run the long jobs on camera.** Show their results instead: `t06/partition.sh` (~45 min), the T02 index build
  (~30 min), `t01/run.sh` (6 min), `full:speed`, and `restore-full.sh` (16 min).
- **Safe to run live, under 1 minute each:** `full:isolation`, `t07/pitr-demo.sh`, `t09/alert-demo.sh deadlock`,
  `t05` deadlocks, `t04` rollback, `t08/lag-demo.sh`, `t06/run.sh`, `t06/shard-demo.sh`, and the `EXPLAIN` lines in
  the scripts.
- **Rehearse once with a stopwatch.** If a part runs long, cut its talking, not its evidence.
