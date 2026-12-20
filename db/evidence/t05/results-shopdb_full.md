# T05 concurrency evidence — shopdb_full

Run: 2026-12-20T16:16:04.443Z
MySQL 8.0.46-0ubuntu0.24.04.6; session isolation REPEATABLE-READ; 202 stores and 6000009 orders before the demo.
16 workers, 4 transactions per worker. Each committed transaction increments both demo rows by one.

Both phases start with row values 0 and 0.

| Metric | Opposite order | Fixed order |
|---|---:|---:|
| attempts | 129 | 64 |
| deadlocks | 65 | 0 |
| timeouts | 0 | 0 |
| retries | 65 | 0 |
| failures | 0 | 0 |
| commits | 64 | 64 |
| seconds | 2.17 | 1.837 |
| throughput | 29.5 | 34.8 |
| row1 | 64 | 64 |
| row2 | 64 | 64 |

PASS: each phase committed 64 logical transactions; final total = 128.

## InnoDB deadlock trace captured immediately after the wrong phase

```text
LATEST DETECTED DEADLOCK
------------------------
2026-12-20 18:16:06 129411807545024
*** (1) TRANSACTION:
TRANSACTION 18768, ACTIVE 0 sec starting index read
mysql tables in use 1, locked 1
LOCK WAIT 3 lock struct(s), heap size 1128, 2 row lock(s), undo log entries 1
MySQL thread id 26, OS thread handle 129411795982016, query id 792 localhost 127.0.0.1 db102 updating
UPDATE zz_t05_71520a0ae9ba4d71b67a SET value=value+1 WHERE id=2

*** (1) HOLDS THE LOCK(S):
RECORD LOCKS space id 91 page no 4 n bits 72 index PRIMARY of table `shopdb_full`.`zz_t05_71520a0ae9ba4d71b67a` trx id 18768 lock_mode X locks rec but not gap
Record lock, heap no 2 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000001; asc     ;;
 1: len 6; hex 000000004950; asc     IP;;
 2: len 7; hex 010000088006fc; asc        ;;
 3: len 4; hex 8000003b; asc    ;;;


*** (1) WAITING FOR THIS LOCK TO BE GRANTED:
RECORD LOCKS space id 91 page no 4 n bits 72 index PRIMARY of table `shopdb_full`.`zz_t05_71520a0ae9ba4d71b67a` trx id 18768 lock_mode X locks rec but not gap waiting
Record lock, heap no 3 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000002; asc     ;;
 1: len 6; hex 000000004951; asc     IQ;;
 2: len 7; hex 020000800e0151; asc       Q;;
 3: len 4; hex 8000003b; asc    ;;;


*** (2) TRANSACTION:
TRANSACTION 18769, ACTIVE 0 sec starting index read
mysql tables in use 1, locked 1
LOCK WAIT 3 lock struct(s), heap size 1128, 2 row lock(s), undo log entries 1
MySQL thread id 23, OS thread handle 129411799152320, query id 793 localhost 127.0.0.1 db102 updating
UPDATE zz_t05_71520a0ae9ba4d71b67a SET value=value+1 WHERE id=1

*** (2) HOLDS THE LOCK(S):
RECORD LOCKS space id 91 page no 4 n bits 72 index PRIMARY of table `shopdb_full`.`zz_t05_71520a0ae9ba4d71b67a` trx id 18769 lock_mode X locks rec but not gap
Record lock, heap no 3 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000002; asc     ;;
 1: len 6; hex 000000004951; asc     IQ;;
 2: len 7; hex 020000800e0151; asc       Q;;
 3: len 4; hex 8000003b; asc    ;;;


*** (2) WAITING FOR THIS LOCK TO BE GRANTED:
RECORD LOCKS space id 91 page no 4 n bits 72 index PRIMARY of table `shopdb_full`.`zz_t05_71520a0ae9ba4d71b67a` trx id 18769 lock_mode X locks rec but not gap waiting
Record lock, heap no 2 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000001; asc     ;;
 1: len 6; hex 000000004950; asc     IP;;
 2: len 7; hex 010000088006fc; asc        ;;
 3: len 4; hex 8000003b; asc    ;;;

*** WE ROLL BACK TRANSACTION (2)
```
