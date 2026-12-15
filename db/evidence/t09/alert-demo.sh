#!/usr/bin/env bash
# T09: make an alert fire on purpose, for the video. Run in WSL while `npm run full:monitor` runs.
# Kibana checks every rule once a minute: the alert shows on the dashboard ("Fired alerts")
# within about 1-2 minutes.
#   bash db/evidence/t09/alert-demo.sh deadlock   two transactions lock rows in opposite order (on a demo table)
#   bash db/evidence/t09/alert-demo.sh load       the kit workload with 24 threads for 3 minutes -> slow queries
#   bash db/evidence/t09/alert-demo.sh down       stop MySQL for 2 minutes, then start it again (needs sudo)
set -euo pipefail
U="${DB102_USER:-db102}"; P="${DB102_PASSWORD:-db102}"; DB="${DB:-shopdb_full}"
KIT="${KIT:-$HOME/db102-capstone-kit}"
my() { mysql -u"$U" -p"$P" -h127.0.0.1 "$@" 2>/dev/null; }

case "${1:-}" in
  deadlock)
    # a two-row demo table, kept out of the binlog so it never reaches backups or a replica
    my -e "SET sql_log_bin=0; CREATE TABLE IF NOT EXISTS $DB.zz_deadlock_demo (id INT PRIMARY KEY, v INT NOT NULL);
           INSERT IGNORE INTO $DB.zz_deadlock_demo VALUES (1, 0), (2, 0);"
    for round in 1 2 3; do
      my -e "SET sql_log_bin=0; START TRANSACTION; UPDATE $DB.zz_deadlock_demo SET v = v + 1 WHERE id = 1; DO SLEEP(1);
             UPDATE $DB.zz_deadlock_demo SET v = v + 1 WHERE id = 2; COMMIT;" & a=$!
      my -e "SET sql_log_bin=0; START TRANSACTION; UPDATE $DB.zz_deadlock_demo SET v = v + 1 WHERE id = 2; DO SLEEP(1);
             UPDATE $DB.zz_deadlock_demo SET v = v + 1 WHERE id = 1; COMMIT;" & b=$!
      wait $a || true; wait $b || true
      echo "round $round: one of the two transactions was chosen as the deadlock victim (error 1213) and rolled back"
    done
    mysql -u"$U" -p"$P" -h127.0.0.1 -e "SHOW ENGINE INNODB STATUS\G" 2>/dev/null | sed -n '/LATEST DETECTED DEADLOCK/,/WE ROLL BACK/p' | head -40
    echo "== 3 deadlocks done: watch 'Deadlocks' on the dashboard and the alert 'Deadlock detected'"
    ;;
  load)
    cd "$KIT"
    # shellcheck source=/dev/null
    [ -d .venv ] && source .venv/bin/activate
    echo "== the kit workload on $DB: 24 threads for 3 minutes (Ctrl+C stops it early)"
    python3 workload/run_workload.py --target full --threads 24 --duration 180
    echo "== watch 'Slow queries' and 'Threads running', and the alert 'Slow queries spike'"
    ;;
  down)
    echo "== stopping MySQL (sudo asks for your Ubuntu password)"
    sudo service mysql stop
    echo "== MySQL is down: the dashboard shows 'MySQL up' = 0 and the alert 'MySQL down' fires in about a minute"
    sleep 120
    sudo service mysql start
    echo "== MySQL is back"
    ;;
  *)
    sed -n '2,9p' "$0"; exit 1 ;;
esac
