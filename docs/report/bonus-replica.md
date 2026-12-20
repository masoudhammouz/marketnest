# Bonus T08 — GTID replication and lag

**Group 11 · MarketNest · Abdulrahman**

The Docker Compose profile provides an independent MySQL primary and read-only replica using GTID auto-positioning and ROW-format binlogs. It copies a bounded store slice from the course data. In the local lab validation, both nodes held 509 products, 975 customers and 1,000 orders; both replica threads were running and retrieved and executed GTID sets matched. [Replica status evidence](../../db/evidence/t08/status-shopdb.txt)

With a controlled apply delay, a burst of 600 inserts produced a peak backlog of 300 rows and a sampled lag of 9 seconds. After removing the delay, both counts were 600 and lag returned to zero. MySQL rejected a root write to the replica with error 1290 (`super_read_only`). These measurements come from two isolated native MySQL 8.4.13 processes using a local Compose command adapter because Docker Desktop was unavailable on the test machine. Docker Compose configuration validation passed. Run the same scripts on the Docker profile on Masoud's laptop to validate the container deployment and record full-data results. [Lag evidence](../../db/evidence/t08/results-shopdb.txt)
