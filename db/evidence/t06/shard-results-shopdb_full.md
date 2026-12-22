# T06 bonus: sharding by store_id (`shopdb_full` → two shards)

- run: 2026-12-22T00:14:13Z; shard 1 = shopdb_shard1 on the local MySQL, shard 2 = shopdb_shard2 on the Docker server mysql-shard2
- reproduce: `bash db/evidence/t06/shard-demo.sh full` (Docker Desktop running)

```

=== 0. Start shard 2
 Volume marketnest_shard2 Creating 
 Volume marketnest_shard2 Created 
 Container marketnest-mysql-shard2-1 Creating 
 Container marketnest-mysql-shard2-1 Created 
 Container marketnest-mysql-shard2-1 Starting 
 Container marketnest-mysql-shard2-1 Started 
shard 1: MySQL 8.0.46-0ubuntu0.24.04.6, shard 2: MySQL 8.4.13

=== 1. Four stores and the directory
+----------+-------+
| store_id | shard |
+----------+-------+
|      198 |     1 |
|      199 |     1 |
|      195 |     2 |
|      196 |     2 |
+----------+-------+

=== 2. Copy each store to its shard
store 199 → shard 1 (3827 ms)
store 198 → shard 1 (4164 ms)
store 195 → shard 2 (2071 ms)
store 196 → shard 2 (2400 ms)
shard 1:
+--------+----------+-----------+--------+-------+----------+
| stores | products | customers | orders | items | payments |
+--------+----------+-----------+--------+-------+----------+
|      2 |       85 |       399 |   1614 |  3818 |     1604 |
+--------+----------+-----------+--------+-------+----------+
shard 2:
+--------+----------+-----------+--------+-------+----------+
| stores | products | customers | orders | items | payments |
+--------+----------+-----------+--------+-------+----------+
|      2 |       98 |       501 |   1939 |  4671 |     1915 |
+--------+----------+-----------+--------+-------+----------+

=== 3. Routed queries (store key known → exactly one shard)
store 199 → shard 1: orders, revenue = 82	7987.69   (single server: 82	7987.69)  OK
store 198 → shard 1: orders, revenue = 128	17555.73   (single server: 128	17555.73)  OK
store 195 → shard 2: orders, revenue = 120	17606.69   (single server: 120	17606.69)  OK
store 196 → shard 2: orders, revenue = 133	11691.24   (single server: 133	11691.24)  OK

=== 4. Scatter-gather (no store key → every shard, then merge)
shard 1 partial: 210	25543.42
shard 2 partial: 253	29297.93
merged by the router: 463	54841.35   (single server, same four stores: 463	54841.35)  OK
A JOIN across shards is not possible in SQL: anything that needs rows of two shards is merged by the router like this.

=== 5. Resharding: move store 198 from shard 1 to shard 2
moved in 1843 ms (in production writes to that store pause between a and b)
+----------+-------+
| store_id | shard |
+----------+-------+
|      199 |     1 |
|      195 |     2 |
|      196 |     2 |
|      198 |     2 |
+----------+-------+
shard 1:
+--------+----------+-----------+--------+-------+----------+
| stores | products | customers | orders | items | payments |
+--------+----------+-----------+--------+-------+----------+
|      1 |       38 |       166 |    673 |  1598 |      667 |
+--------+----------+-----------+--------+-------+----------+
shard 2:
+--------+----------+-----------+--------+-------+----------+
| stores | products | customers | orders | items | payments |
+--------+----------+-----------+--------+-------+----------+
|      3 |      145 |       734 |   2880 |  6891 |     2852 |
+--------+----------+-----------+--------+-------+----------+
store 198 → shard 2: orders, revenue = 128	17555.73   (single server: 128	17555.73)  OK
shard 1 partial: 82	7987.69
shard 2 partial: 381	46853.66
merged by the router: 463	54841.35   (single server, same four stores: 463	54841.35)  OK

PASS: routed and scatter-gather answers match the single server before and after the move.
```

Shard key store_id: every seller, cart and checkout query names one store, so it runs on one shard and its
transactions stay inside one server. Only platform-wide reports need scatter-gather.
