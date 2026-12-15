// T09 health collector: every 10 s it reads MySQL's own health counters and writes one document to
// Elasticsearch (index mn-health), so Kibana can chart it and alert on it. Every minute it also
// snapshots the slowest statements (mn-slow), and it ships the app's audit_log (mn-audit).
//   npm run full:monitor     (leave it running in its own window; Ctrl+C to stop)
// When MySQL does not answer, it still writes a document with up = 0: that is what the
// "MySQL down" alert fires on.
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';

const ES = process.env.ES_URL ?? 'http://localhost:9200';
const API = process.env.API_URL ?? 'http://localhost:4000/api';
const EVERY_MS = Number(process.env.MONITOR_EVERY_MS ?? 10_000);
const db = config.db.database;
// performance_schema and SHOW REPLICA STATUS need more than the app user: use the admin account
const conn_opts = {
  ...config.db,
  user: process.env.MIGRATE_DB_USER ?? config.db.user,
  password: process.env.MIGRATE_DB_PASSWORD ?? config.db.password,
  connectTimeout: 3000,
};
type Row = mysql.RowDataPacket;

let conn: mysql.Connection | null = null;
let prev: Record<string, number> | null = null;
let prevAt = 0;
let lastAuditId = -1;
let lastOrderId = 0;
let tick = 0;

async function connect() {
  if (!conn) conn = await mysql.createConnection(conn_opts);
  return conn;
}

async function bulk(index: string, docs: object[]) {
  if (!docs.length) return;
  const body = docs.map((d) => `{"index":{"_index":"${index}"}}\n${JSON.stringify(d)}\n`).join('');
  const res = await fetch(`${ES}/_bulk`, { method: 'POST', headers: { 'Content-Type': 'application/x-ndjson' }, body });
  if (!res.ok) throw new Error(`Elasticsearch ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function timeIt<T>(f: () => Promise<T>): Promise<[T | null, number]> {
  const t0 = performance.now();
  try {
    const v = await f();
    return [v, Math.round((performance.now() - t0) * 10) / 10];
  } catch {
    return [null, Math.round(performance.now() - t0)];
  }
}

async function sample() {
  const now = new Date().toISOString();
  // the app itself: is the API answering, and how fast is a real store page?
  const [apiOk, api_ms] = await timeIt(async () => {
    const r = await fetch(`${API}/catalog/stores?limit=20`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(String(r.status));
    return true;
  });

  let c: mysql.Connection;
  try {
    c = await connect();
  } catch (e) {
    conn = null;
    prev = null;
    await bulk('mn-health', [{ '@timestamp': now, db, up: 0, api_up: apiOk ? 1 : 0, api_ms, error: String((e as Error).message).slice(0, 200) }]);
    console.log(`${now}  MySQL DOWN  (${(e as Error).message})`);
    return;
  }

  try {
    const [, mysql_ms] = await timeIt(() => c.query('SELECT 1'));
    const [statusRows] = await c.query<Row[]>(
      `SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Threads_running','Questions','Slow_queries',
        'Connections','Aborted_connects','Innodb_buffer_pool_read_requests','Innodb_buffer_pool_reads',
        'Innodb_row_lock_waits','Innodb_row_lock_current_waits','Uptime','Com_commit','Com_rollback')`);
    const s: Record<string, number> = {};
    for (const r of statusRows) s[r.Variable_name] = Number(r.Value);
    const [[dl]] = await c.query<Row[]>(
      `SELECT COALESCE(MAX(CASE WHEN NAME = 'lock_deadlocks' THEN COUNT END), 0) AS deadlocks,
              COALESCE(MAX(CASE WHEN NAME = 'trx_rseg_history_len' THEN COUNT END), 0) AS history_len
       FROM information_schema.INNODB_METRICS WHERE NAME IN ('lock_deadlocks','trx_rseg_history_len')`);
    s.Deadlocks = Number(dl.deadlocks);
    const [[maxOrder]] = await c.query<Row[]>(`SELECT COALESCE(MAX(id), 0) AS id FROM \`${db}\`.orders`);

    const secs = prev ? (Date.now() - prevAt) / 1000 : 0;
    const d = (k: string) => (prev ? Math.max(0, s[k] - prev[k]) : 0);
    const reqs = d('Innodb_buffer_pool_read_requests');
    const doc = {
      '@timestamp': now,
      db,
      up: 1,
      api_up: apiOk ? 1 : 0,
      api_ms,
      mysql_ms,
      uptime_s: s.Uptime,
      threads_connected: s.Threads_connected,
      threads_running: s.Threads_running,
      qps: secs ? Math.round(d('Questions') / secs) : 0,
      slow_queries: d('Slow_queries'),                      // new slow statements since the last sample
      new_connections: d('Connections'),
      aborted_connects: d('Aborted_connects'),
      buffer_pool_hit_pct: reqs ? Math.round((1 - d('Innodb_buffer_pool_reads') / reqs) * 10000) / 100 : 100,
      row_lock_waits: d('Innodb_row_lock_waits'),
      row_lock_current_waits: s.Innodb_row_lock_current_waits,
      deadlocks: d('Deadlocks'),
      commits: d('Com_commit'),
      rollbacks: d('Com_rollback'),
      history_list_length: Number(dl.history_len),
      new_orders: lastOrderId ? Math.max(0, Number(maxOrder.id) - lastOrderId) : 0,
    };
    prev = s;
    prevAt = Date.now();
    lastOrderId = Number(maxOrder.id);

    // optional replica (T08): lag in seconds, when REPLICA_PORT is set
    if (process.env.REPLICA_PORT) {
      const lag = await timeIt(async () => {
        const r = await mysql.createConnection({
          host: process.env.REPLICA_HOST ?? '127.0.0.1', port: Number(process.env.REPLICA_PORT),
          user: process.env.REPLICA_USER ?? 'root', password: process.env.REPLICA_PASSWORD ?? 'replica', connectTimeout: 2000,
        });
        try {
          const [[st]] = await r.query<Row[]>('SHOW REPLICA STATUS');
          return st ? Number(st.Seconds_Behind_Source ?? -1) : -1;
        } finally { await r.end(); }
      });
      Object.assign(doc, { replica_lag_s: lag[0] ?? -1 });
    }
    await bulk('mn-health', [doc]);

    // the app's own activity: new audit_log rows (logins, lockouts, suspensions, ...)
    if (lastAuditId < 0) {
      const [[a]] = await c.query<Row[]>(`SELECT COALESCE(MAX(id), 0) AS id FROM \`${db}\`.audit_log`);
      lastAuditId = Math.max(0, Number(a.id) - 200); // backfill the last 200 on start
    }
    const [audit] = await c.query<Row[]>(
      `SELECT id, tenant_id, actor_user_id, action, target_type, target_id, ip,
              CONCAT(DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.'), LEFT(DATE_FORMAT(created_at, '%f'), 3), 'Z') AS ts
       FROM \`${db}\`.audit_log WHERE id > ? ORDER BY id LIMIT 1000`, [lastAuditId]);
    if (audit.length) {
      await bulk('mn-audit', audit.map((r) => ({
        '@timestamp': r.ts,
        audit_id: Number(r.id), action: r.action, tenant_id: r.tenant_id, actor_user_id: r.actor_user_id,
        target: r.target_type ? `${r.target_type} ${r.target_id ?? ''}`.trim() : null, ip: r.ip,
      })));
      lastAuditId = Number(audit[audit.length - 1].id);
    }

    // every minute: the slowest statements on our database (performance_schema)
    if (tick % Math.max(1, Math.round(60_000 / EVERY_MS)) === 0) {
      const [slow] = await c.query<Row[]>(
        `SELECT DIGEST, LEFT(DIGEST_TEXT, 300) AS query, COUNT_STAR AS calls,
                ROUND(AVG_TIMER_WAIT / 1e9, 1) AS avg_ms, ROUND(MAX_TIMER_WAIT / 1e9, 1) AS max_ms,
                ROUND(SUM_TIMER_WAIT / 1e12, 1) AS total_s, ROUND(SUM_ROWS_EXAMINED / NULLIF(COUNT_STAR, 0)) AS rows_examined_avg,
                SUM_NO_INDEX_USED AS no_index_used
         FROM performance_schema.events_statements_summary_by_digest
         WHERE SCHEMA_NAME = ?
           -- the app's own statements only: not the bulk load, DDL, mysqldump or this monitor
           AND (DIGEST_TEXT LIKE 'SELECT%' OR DIGEST_TEXT LIKE 'INSERT%' OR DIGEST_TEXT LIKE 'UPDATE%' OR DIGEST_TEXT LIKE 'DELETE%')
           AND DIGEST_TEXT NOT LIKE 'SELECT SQL_NO_CACHE%' AND DIGEST_TEXT NOT LIKE 'SELECT ? %'
           AND DIGEST_TEXT NOT LIKE '%INNODB_METRICS%' AND DIGEST_TEXT NOT LIKE 'SELECT COALESCE ( MAX (%'
         ORDER BY SUM_TIMER_WAIT DESC LIMIT 10`, [db]);
      await bulk('mn-slow', slow.map((r, i) => ({
        '@timestamp': now, db, rank: i + 1, digest: r.DIGEST, query: r.query, calls: Number(r.calls),
        avg_ms: Number(r.avg_ms), max_ms: Number(r.max_ms), total_s: Number(r.total_s),
        rows_examined_avg: Number(r.rows_examined_avg ?? 0), no_index_used: Number(r.no_index_used),
      })));
    }
    tick++;
    console.log(`${now}  up  api ${api_ms}ms  mysql ${mysql_ms}ms  running ${doc.threads_running}  qps ${doc.qps}  slow +${doc.slow_queries}  deadlocks +${doc.deadlocks}  hit ${doc.buffer_pool_hit_pct}%`);
  } catch (e) {
    // the connection broke mid-sample (server stopped?): next tick reconnects or reports it down
    try { await conn?.end(); } catch { /* already gone */ }
    conn = null;
    console.log(`${now}  sample failed: ${(e as Error).message}`);
  }
}

console.log(`T09 monitor: ${db} -> ${ES} every ${EVERY_MS / 1000}s (Ctrl+C to stop)`);
for (;;) {
  await sample().catch((e) => console.log(`${new Date().toISOString()}  ${(e as Error).message}`));
  await new Promise((r) => setTimeout(r, EVERY_MS));
}
