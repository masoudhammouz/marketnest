# Contribution table

**Group 11 · MarketNest** · each member checks their own row before submission and corrects it if needed.

| Member | ID | Application section | Database objectives and bonuses | Report and video |
|---|---|---|---|---|
| Masoud Hammouz | 12113089 | 1. Accounts, roles, admin panel; tenant isolation demo; UI fixes | full-data setup and speed check; T07 backup, RPO/RTO, PITR; T09 dashboard and alerts; Kibana (bonus) | setup and speed, T07, T09 pages; opening and operations parts of the video |
| Hussam Dwabshieh | 12028682 | 2. Store directory, catalogue, search | T01 slow queries with root cause; Elasticsearch (bonus) | T01 and Elasticsearch pages; T01/ES part of the video |
| Abdulrahman Hassoun | 12027846 | 3. Cart, checkout, order history | T04 transactions; T05 deadlocks; T08 replica, lag and GTID (bonus); full DDL and ERD | T04–T05 and replica pages; T04/T05/T08 part of the video |
| Saif Owda | 12220915 | 4. Seller dashboard (products, stock, orders, sales) and its indexes (migration 006) | T02 indexes; T06 partitioning; sharding (bonus) | T02 and T06 pages; T02/T06 part of the video |

**Project management and infrastructure (Masoud Hammouz).** Besides his section, Masoud led the project:

- split the work into the four sections and the objectives, assigned them, and followed each member's progress to the deadline;
- set up the GitHub repository and its structure, reviewed and merged the pull requests, and kept `main` working;
- set up the shared database server for the team, and the machine that holds the full 72M-row dataset, with the servers in Docker (Elasticsearch, Kibana, the replica and the shard);
- wrote the README, assembled the final report, and edited and assembled the video.

T02, T06 and the sharding bonus were run and committed from Masoud's laptop, because Saif's laptop was broken
(the full dataset and every demo live on that laptop anyway).

Shared by all: the schema rules (tenant key first in every query and index), code review of each other's pull
requests, the 90 end-to-end checks, and the rehearsal.
