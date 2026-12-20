# Abdulrahman — T04, T05 and bonus T08 video

**Group 11 · MarketNest · DB-102 Advanced Database Systems**

Target speaking time: about 2–2.5 minutes. Demonstrate against `shopdb_full` on Masoud's laptop. Use the live output and the generated full-data evidence for numerical claims; the checked-in lab evidence is the reference run.

## Preparation (before recording)

From the merged repository root in WSL, with MySQL and Docker Desktop running:

```bash
git checkout main
git pull --ff-only
npm run install:all
export DB102_USER=db102 DB102_PASSWORD=db102 DB102_HOST=127.0.0.1 DB102_PORT=3306
DB_HOST=127.0.0.1 DB_PORT=3306 DB_NAME=shopdb_full DB_USER=db102 DB_PASSWORD=db102 DB_SSL=false MIGRATE_DB_USER=db102 MIGRATE_DB_PASSWORD=db102 npm run db:status
```

Install and status usually take seconds to a minute. If existing migrations are pending, run the following command before the DDL dump and T08 setup (index creation on the full data can take several minutes):

```bash
DB_HOST=127.0.0.1 DB_PORT=3306 DB_NAME=shopdb_full DB_USER=db102 DB_PASSWORD=db102 DB_SSL=false MIGRATE_DB_USER=db102 MIGRATE_DB_PASSWORD=db102 npm run db:migrate
```

Then run:

```bash
bash db/schema/dump-ddl.sh full
bash db/evidence/t08/setup.sh full
```

The DDL dump usually takes seconds. Allow several minutes for the first Docker image download and seed; repeat setup is substantially faster. Open [the transaction inventory](t04-transactions.md) and [ERD](../erd.md) in the editor.

Optional monitor in a separate terminal, if Elasticsearch and the application are already running:

```bash
REPLICA_PORT=3307 REPLICA_USER=root REPLICA_PASSWORD=replica npm run full:monitor
```

## Live recording

| Approximate video time | Action / exact command | Expected execution time |
|---|---|---|
| 0:00–0:15 | Show `docs/report/t04-transactions.md` and `backend/src/db/tx.ts`. | — |
| 0:15–0:55 | `bash db/evidence/t04/rollback-demo full` | roughly 2–10 s |
| 0:55–1:32 | `bash db/evidence/t05/run.sh full` | roughly 3–20 s; deadlock retries vary |
| 1:32–2:10 | `bash db/evidence/t08/status.sh full` then `bash db/evidence/t08/lag-demo.sh full` | status <5 s; lag 10–30 s |
| 2:10–2:25 | Show `docs/erd.md` and `db/schema/ddl.sql`. | — |

Commands are shown as separate actions because each generates its own reproducible evidence. Rehearse once on lab first by replacing `full` with `lab` in the evidence commands.

## Speaking script

Hello, I am Abdulrahman from Group 11. My part in MarketNest covers the customer cart and checkout. For T04, I documented every transaction in our application, including registration, stock changes, cancellation and refund. We use one transaction connection, commit only when every step succeeds and roll back when any step throws an error.

Here is the rollback demonstration. This is the real checkout endpoint with temporary stores, products and a shopper. When stock runs out in the second store, checkout rejects the request. The before and after columns match. We also inject a MySQL error after the first order, its items and payment have been inserted. In the last test the cart has already been deleted inside the transaction. After rollback, stock and the cart are restored, and neither order nor payment remains.

For T05, I run concurrent workers that increment the same two demo rows. The wrong version takes the locks in opposite order, producing an actual InnoDB deadlock. The trace identifies both transactions. The fixed version locks the smaller ID first and retries transient failures with backoff. Look at the commits, retries, final counters and throughput. The final counters account for every committed transaction.

For the replication bonus, I use a Docker primary and replica with GTID auto-positioning. Both replica threads are running. With a controlled apply delay, the source receives writes faster than the replica applies them. We remove the delay, wait for the GTIDs, and see the backlog disappear and lag return to zero. MySQL also refuses a write on the read-only replica.

Finally, the ERD shows our shared tenant schema and the foreign key relationships. The full DDL is generated from MySQL. These scripts save the evidence and clean up the temporary demonstration data.

## Evidence files after the recording

- `db/evidence/t04/results-shopdb_full.md`
- `db/evidence/t05/results-shopdb_full.md`
- `db/evidence/t08/results-shopdb_full.txt`
- `db/evidence/t08/status-shopdb_full.txt`
- `db/schema/ddl.sql`

Stop only the T08 Docker services when finished: `docker compose --profile replica stop mysql-primary mysql-replica`.
