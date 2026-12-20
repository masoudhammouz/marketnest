# T05: concurrency and deadlocks (Abdulrahman)

From the repository root, with the backend dependencies installed and a MySQL account with CREATE/DROP and PROCESS privileges:

```bash
bash db/evidence/t05/run.sh lab
bash db/evidence/t05/run.sh full
```

The first argument selects `shopdb` or `shopdb_full`. Connection overrides: `DB102_USER`, `DB102_PASSWORD` (both default to `db102`), `DB102_HOST`, `DB102_PORT`. Optional `T05_WORKERS` (default 16) and `T05_ROUNDS` (default 4) change the workload.

Each worker increments both rows within one transaction. The first two workers in the wrong phase deliberately obtain opposite row locks before attempting the other row. The wrong phase allows up to 30 retries per logical transaction so the same workload can finish; the fixed phase uses ascending IDs and the app's three-retry policy with exponential backoff and jitter (1213/1205). Both phases use READ COMMITTED and hold the first lock for 10 ms to amplify contention. Throughput measures this demonstration workload, including its synchronized start and retry policy.

Attempts include first attempts and retries. Failures are logical transactions that did not commit. Throughput is committed transactions per wall-clock second, including retry delays. Each phase starts at zero and must finish with both row values equal to the committed count. The script captures the latest InnoDB deadlock, checks it belongs to its unique demo table, and drops that table in `finally`. Evidence is saved in `results-<db>.md` only after assertions succeed.
