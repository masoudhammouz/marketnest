# T08: GTID primary/replica and lag (Abdulrahman)

The Docker services are isolated from the WSL MySQL instance. The primary uses port 3309 and server ID 1. The replica uses port 3307 and server ID 2. Both use GTID mode, enforced GTID consistency and ROW binlogs. The replica starts in read-only mode and `setup.sh` persists `super_read_only=ON` after the image initializes its account. The replication applier can still write.

Run from the repository root in WSL with Docker Desktop running and the course data available in local MySQL:

```bash
bash db/evidence/t08/setup.sh lab
bash db/evidence/t08/status.sh lab
bash db/evidence/t08/lag-demo.sh lab
```

For the final demonstration on the full data, use `full` in the same three commands. Setup starts only the two MySQL containers, establishes `SOURCE_AUTO_POSITION=1`, and copies one store's tenant, store, products and up to 1,000 orders with their customers. It reads `shopdb` or `shopdb_full` using `DB102_USER` / `DB102_PASSWORD` (both default to `db102`), optionally `DB102_HOST` / `DB102_PORT`, and imports into the dedicated Docker `shopdb_t08` or `shopdb_full_t08` database. It waits for the primary's executed GTID set and verifies matching row counts. The volumes retain the seed for repeated runs. A replica that already follows a foreign source requires a fresh dedicated replica volume; setup refuses to reset it automatically.

`status.sh` displays both thread states, lag seconds, retrieved/executed GTID sets, auto-position, SQL delay and SQL/IO errors. It checks matching seed counts and saves `status-<db>.txt`. `lag-demo.sh` sets a controlled five-second SQL apply delay and inserts six batches of 100 demo rows. The replica IO thread keeps receiving events; the script samples actual source/replica counts, the backlog and `Seconds_Behind_Source`. It restores zero delay, waits for GTIDs, checks matching counts and lag zero, and verifies a root INSERT is rejected with error 1290. The script removes only its uniquely tagged rows, restores the delay on exit and saves evidence as `results-<db>.txt` after success.

The first run can take several minutes for image downloads. A seeded setup normally takes seconds; the lag demo takes roughly 10–30 seconds. The delay is intentionally configured to make asynchronous apply visible on fast hardware. It is not a production latency measurement.

To show live lag in Kibana, run the existing T09 collector in another terminal with the app and Elasticsearch running:

```bash
REPLICA_PORT=3307 REPLICA_USER=root REPLICA_PASSWORD=replica npm run full:monitor
```

When done, stop only the two T08 containers (the data volumes are preserved):

```bash
docker compose --profile replica stop mysql-primary mysql-replica
```
