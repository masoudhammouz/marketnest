# T05 concurrency evidence — shopdb

Run: 2026-12-20T14:04:43.867Z
MySQL 8.4.13; session isolation REPEATABLE-READ; 200 stores and 1200000 orders before the demo.
16 workers, 4 transactions per worker. Each committed transaction increments both demo rows by one.

Both phases start with row values 0 and 0.

| Metric | Opposite order | Fixed order |
|---|---:|---:|
| attempts | 118 | 64 |
| deadlocks | 54 | 0 |
| timeouts | 0 | 0 |
| retries | 54 | 0 |
| failures | 0 | 0 |
| commits | 64 | 64 |
| seconds | 1.912 | 1.124 |
| throughput | 33.5 | 57 |
| row1 | 64 | 64 |
| row2 | 64 | 64 |

PASS: each phase committed 64 logical transactions; final total = 128.

## InnoDB deadlock trace captured immediately after the wrong phase

```text
LATEST DETECTED DEADLOCK
------------------------
2026-12-20 16:04:45 0x34f8
*** (1) TRANSACTION:
TRANSACTION 1970, ACTIVE 0 sec starting index read
mysql tables in use 1, locked 1
LOCK WAIT 3 lock struct(s), heap size 1128, 2 row lock(s), undo log entries 1
MySQL thread id 32, OS thread handle 11892, query id 1181 localhost 127.0.0.1 db102 updating
UPDATE zz_t05_6b7e04685d1b466ca79b SET value=value+1 WHERE id=1

*** (1) HOLDS THE LOCK(S):
RECORD LOCKS space id 29 page no 4 n bits 72 index PRIMARY of table `shopdb`.`zz_t05_6b7e04685d1b466ca79b` trx id 1970 lock_mode X locks rec but not gap
Record lock, heap no 3 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000002; asc     ;;
 1: len 6; hex 0000000007b2; asc       ;;
 2: len 7; hex 01000000ea03ee; asc        ;;
 3: len 4; hex 80000037; asc    7;;


*** (1) WAITING FOR THIS LOCK TO BE GRANTED:
RECORD LOCKS space id 29 page no 4 n bits 72 index PRIMARY of table `shopdb`.`zz_t05_6b7e04685d1b466ca79b` trx id 1970 lock_mode X locks rec but not gap waiting
Record lock, heap no 2 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000001; asc     ;;
 1: len 6; hex 0000000007b3; asc       ;;
 2: len 7; hex 02000000e903f4; asc        ;;
 3: len 4; hex 80000037; asc    7;;


*** (2) TRANSACTION:
TRANSACTION 1971, ACTIVE 0 sec starting index read
mysql tables in use 1, locked 1
LOCK WAIT 3 lock struct(s), heap size 1128, 2 row lock(s), undo log entries 1
MySQL thread id 37, OS thread handle 14560, query id 1182 localhost 127.0.0.1 db102 updating
UPDATE zz_t05_6b7e04685d1b466ca79b SET value=value+1 WHERE id=2

*** (2) HOLDS THE LOCK(S):
RECORD LOCKS space id 29 page no 4 n bits 72 index PRIMARY of table `shopdb`.`zz_t05_6b7e04685d1b466ca79b` trx id 1971 lock_mode X locks rec but not gap
Record lock, heap no 2 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000001; asc     ;;
 1: len 6; hex 0000000007b3; asc       ;;
 2: len 7; hex 02000000e903f4; asc        ;;
 3: len 4; hex 80000037; asc    7;;


*** (2) WAITING FOR THIS LOCK TO BE GRANTED:
RECORD LOCKS space id 29 page no 4 n bits 72 index PRIMARY of table `shopdb`.`zz_t05_6b7e04685d1b466ca79b` trx id 1971 lock_mode X locks rec but not gap waiting
Record lock, heap no 3 PHYSICAL RECORD: n_fields 4; compact format; info bits 0
 0: len 4; hex 80000002; asc     ;;
 1: len 6; hex 0000000007b2; asc       ;;
 2: len 7; hex 01000000ea03ee; asc        ;;
 3: len 4; hex 80000037; asc    7;;

*** WE ROLL BACK TRANSACTION (2)
```
