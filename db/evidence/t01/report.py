#!/usr/bin/env python3
"""Second half of run.sh: rank the slowest statements, run EXPLAIN ANALYZE on them, write the results.
Not meant to be run on its own: use `bash db/evidence/t01/run.sh [lab|full]`.
Connection settings come from DB102_USER / DB102_PASSWORD / DB102_HOST / DB102_PORT (set by run.sh)."""
import argparse
import csv
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

import pymysql

TOP_N = 10

# Statements that belong to the measuring itself (this script, the T09 monitor), not to the application.
NOISE = re.compile(
    r"performance_schema|information_schema|\bsys\b|INNODB_METRICS|SQL_NO_CACHE"
    r"|^\s*(EXPLAIN|TRUNCATE|SET|SHOW|USE|COMMIT|BEGIN|ROLLBACK)\b"
    r"|^\s*SELECT\s+(\?|VERSION|@@|DATABASE)"
    r"|COALESCE\s*\(\s*MAX\s*\(\s*id\s*\)",
    re.IGNORECASE,
)

TOP_SQL = """
SELECT DIGEST_TEXT AS digest_text,
       COUNT_STAR AS calls,
       ROUND(SUM_TIMER_WAIT / 1e12, 2) AS total_s,
       ROUND(AVG_TIMER_WAIT / 1e9, 1) AS avg_ms,
       ROUND(QUANTILE_95 / 1e9, 1) AS p95_ms,
       ROUND(MAX_TIMER_WAIT / 1e9, 1) AS max_ms,
       ROUND(SUM_ROWS_EXAMINED / COUNT_STAR) AS rows_examined_avg,
       ROUND(SUM_ROWS_SENT / COUNT_STAR) AS rows_sent_avg,
       SUM_SELECT_SCAN + SUM_SELECT_FULL_JOIN AS full_scans,
       SUM_NO_INDEX_USED AS no_index_used,
       SUM_CREATED_TMP_TABLES AS tmp_tables,
       SUM_CREATED_TMP_DISK_TABLES AS tmp_disk_tables,
       SUM_SORT_RANGE + SUM_SORT_SCAN AS sorts,
       SUM_SORT_ROWS AS rows_sorted,
       SUM_ERRORS AS errors,
       QUERY_SAMPLE_TEXT AS sample_sql,
       ROUND(QUERY_SAMPLE_TIMER_WAIT / 1e9, 1) AS sample_ms
FROM performance_schema.events_statements_summary_by_digest
WHERE SCHEMA_NAME = %s AND COUNT_STAR > 0 AND DIGEST_TEXT IS NOT NULL
ORDER BY SUM_TIMER_WAIT DESC
LIMIT 100
"""
CSV_COLUMNS = ["rank", "calls", "total_s", "avg_ms", "p95_ms", "max_ms", "rows_examined_avg", "rows_sent_avg",
               "full_scans", "no_index_used", "tmp_tables", "tmp_disk_tables", "sorts", "rows_sorted", "errors", "digest_text"]


def oneline(text, width=0):
    s = " ".join(text.split())
    return s if not width or len(s) <= width else s[: width - 3] + "..."


def explain(cur, sample, max_len, timeout_s):
    """EXPLAIN ANALYZE of a real example of the statement. It really executes it (SELECT only)."""
    if not sample:
        return "not run: performance_schema kept no example of this statement."
    if len(sample) >= max_len:
        return (f"not run: the recorded example is cut at {max_len} characters, so it is not valid SQL. "
                "Raise performance_schema_max_sql_text_length (needs a server restart) and run again.")
    body = re.sub(r"^\s*/\*.*?\*/\s*", "", sample, flags=re.S)  # a leading /*+ hint */ is fine
    if not re.match(r"\(?\s*(SELECT|WITH)\b", body, re.I):
        try:
            cur.execute("EXPLAIN " + sample)
            rows = cur.fetchall()
        except pymysql.MySQLError as err:
            return f"EXPLAIN failed: {err}"
        return "\n".join(" | ".join(f"{k}={v}" for k, v in r.items()) for r in rows) + \
               "\n(plain EXPLAIN: EXPLAIN ANALYZE only works for SELECT)"
    try:
        cur.execute(f"SET SESSION max_execution_time = {int(timeout_s) * 1000}")
        cur.execute("EXPLAIN ANALYZE " + sample)
        return "\n".join(str(next(iter(r.values()))) for r in cur.fetchall())
    except pymysql.MySQLError as err:
        if err.args and err.args[0] in (3024, 1317):  # ER_QUERY_TIMEOUT / interrupted
            return f"not finished: EXPLAIN ANALYZE was stopped after {timeout_s} s (max_execution_time)."
        return f"EXPLAIN ANALYZE failed: {err}"


def tables_in(sql):
    names = re.findall(r"\b(?:FROM|JOIN|UPDATE|INTO)\s+`?(\w+)`?", sql, re.I)
    return sorted({n for n in names if n.lower() != "select"})


def write_files(args, version, sizes, rows, plans):
    raw = Path(args.raw)
    with open(raw / "top10.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=CSV_COLUMNS, extrasaction="ignore")
        w.writeheader()
        for i, r in enumerate(rows, 1):
            w.writerow({**r, "rank": i, "digest_text": oneline(r["digest_text"])})
    (raw / "top10.json").write_text(json.dumps(rows, indent=2, default=str), encoding="utf-8")
    with open(raw / "explain.txt", "w", encoding="utf-8") as f:
        for i, (r, plan) in enumerate(zip(rows, plans), 1):
            f.write(f"===== #{i}: {r['calls']} calls, {r['total_s']} s total, avg {r['avg_ms']} ms =====\n")
            f.write(f"{r['sample_sql'] or r['digest_text']}\n\n{plan}\n\n")
    with open(raw / "top10-queries.txt", "w", encoding="utf-8") as f:
        f.write(f"The 10 slowest query shapes on {args.db} (ranked by total time), for index design (T02)\n\n")
        for i, r in enumerate(rows, 1):
            f.write(f"#{i}  tables: {', '.join(tables_in(r['digest_text'])) or '?'}\n")
            f.write(f"    {r['calls']:,} calls, total {r['total_s']} s, avg {r['avg_ms']} ms, p95 {r['p95_ms']} ms, "
                    f"examined {int(r['rows_examined_avg']):,} rows per {int(r['rows_sent_avg']):,} returned\n")
            f.write(f"    {oneline(r['digest_text'])}\n\n")

    with open(args.out, "w", encoding="utf-8") as f:
        f.write(f"# T01: the 10 slowest queries on `{args.db}`\n\n")
        f.write(f"- generated {datetime.now():%Y-%m-%d %H:%M}, MySQL {version}\n")
        f.write(f"- load: kit workload, {args.threads} threads for {args.duration} s (`python3 workload/run_workload.py "
                f"--target {args.target} --threads {args.threads} --duration {args.duration}`)\n")
        f.write("- table sizes (InnoDB estimates): " + ", ".join(f"{k} {int(v):,}" for k, v in sizes.items()) + "\n")
        f.write("- ranked by TOTAL time (calls x average): what costs the server most, not only what is slowest once\n")
        f.write("- source: `performance_schema.events_statements_summary_by_digest`, cleared right before the workload\n")
        f.write("- reproduce: `bash db/evidence/t01/run.sh " + args.target + "`; raw files in `" + f"raw-{args.db}/`\n\n")
        f.write("## Ranking\n\n")
        f.write("| # | calls | total s | avg ms | p95 ms | rows examined / sent | full scans | tmp tables (disk) | sorts | statement |\n")
        f.write("|---|---|---|---|---|---|---|---|---|---|\n")
        for i, r in enumerate(rows, 1):
            f.write(f"| {i} | {r['calls']:,} | {r['total_s']} | {r['avg_ms']} | {r['p95_ms']} | "
                    f"{int(r['rows_examined_avg']):,} / {int(r['rows_sent_avg']):,} | {int(r['full_scans']):,} | "
                    f"{int(r['tmp_tables']):,} ({int(r['tmp_disk_tables']):,}) | {int(r['sorts']):,} | "
                    f"`{oneline(r['digest_text'], 80).replace('|', '/')}` |\n")
        f.write("\n## Plans\n")
        for i, (r, plan) in enumerate(zip(rows, plans), 1):
            f.write(f"\n### #{i}: {r['calls']:,} calls, {r['total_s']} s in total\n\n")
            f.write(f"avg {r['avg_ms']} ms, p95 {r['p95_ms']} ms, max {r['max_ms']} ms; "
                    f"examined {int(r['rows_examined_avg']):,} rows per call, returned {int(r['rows_sent_avg']):,}; "
                    f"{int(r['full_scans']):,} full scans, {int(r['no_index_used']):,} without an index, "
                    f"{int(r['tmp_tables']):,} tmp tables ({int(r['tmp_disk_tables']):,} on disk), "
                    f"{int(r['sorts']):,} sorts ({int(r['rows_sorted']):,} rows sorted)"
                    f"{', ' + str(int(r['errors'])) + ' errors/timeouts' if r['errors'] else ''}.\n\n")
            f.write("Example that was explained" + (f" (took {r['sample_ms']} ms)" if r["sample_ms"] else "") + ":\n\n")
            shown = r["sample_sql"] or r["digest_text"]
            f.write("```sql\n" + (shown if len(shown) < 1500 else shown[:1500] + "\n... (cut)") + "\n```\n\n")
            f.write("```\n" + plan + "\n```\n\n")
            f.write("**Root cause:** \n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--raw", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--threads", default="8")
    ap.add_argument("--duration", default="300")
    ap.add_argument("--explain-timeout", type=int, default=120)
    args = ap.parse_args()

    conn = pymysql.connect(
        host=os.environ.get("DB102_HOST", "127.0.0.1"), port=int(os.environ.get("DB102_PORT", "3306")),
        user=os.environ.get("DB102_USER", "db102"), password=os.environ.get("DB102_PASSWORD", "db102"),
        database=args.db, autocommit=True, cursorclass=pymysql.cursors.DictCursor,
        read_timeout=args.explain_timeout + 30,  # backstop in case the server-side timeout does not fire
    )
    try:
        cur = conn.cursor()
        cur.execute(TOP_SQL, (args.db,))
        rows = [r for r in cur.fetchall() if not NOISE.search(r["digest_text"])][:TOP_N]
        if not rows:
            sys.exit("performance_schema has no statements for this database. Did the workload run?")
        cur.execute("SELECT VERSION() AS v, @@performance_schema_max_sql_text_length AS n")
        info = cur.fetchone()
        cur.execute(
            "SELECT TABLE_NAME AS t, TABLE_ROWS AS n FROM information_schema.tables "
            "WHERE table_schema = %s AND table_type = 'BASE TABLE' AND table_name IN "
            "('tenants','stores','products','customers','orders','order_items','payments','events') "
            "ORDER BY TABLE_ROWS DESC", (args.db,))
        sizes = {r["t"]: r["n"] or 0 for r in cur.fetchall()}
        plans = []
        for i, r in enumerate(rows, 1):
            print(f"  #{i}  {r['calls']:>8,} calls  {r['total_s']:>9} s  {oneline(r['digest_text'], 70)}", flush=True)
            conn.ping(reconnect=True)  # a timed-out EXPLAIN can leave the connection broken
            plans.append(explain(cur, r["sample_sql"], info["n"], args.explain_timeout))
    finally:
        conn.close()
    write_files(args, info["v"], sizes, rows, plans)


if __name__ == "__main__":
    main()
