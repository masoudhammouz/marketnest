// T02 indexing evidence: the T01 slow queries measured before and after migration 007.
//   node --import tsx scripts/t02-indexes.ts lab|full before   measure without the T02 indexes
//   node --import tsx scripts/t02-indexes.ts lab|full build    apply migration 007, timing each ALTER
//   node --import tsx scripts/t02-indexes.ts lab|full after    measure again and write the report
// "before" also picks the parameter values (a real session, order number, store, ...) and saves
// them, so "after" runs exactly the same statements. Output: db/evidence/t02/.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { evidenceConfig } from './t04-t05-db.js';

type Row = mysql.RowDataPacket;
const { database, connection } = evidenceConfig();
const mode = process.argv[3];
assert(mode === 'before' || mode === 'build' || mode === 'after', 'Usage: t02-indexes.ts lab|full before|build|after');

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(repo, 'db/evidence/t02');
const savedFile = path.join(outDir, `before-${database}.json`);
const buildFile = path.join(outDir, `build-${database}.json`);
const NOW = '2026-09-13 00:00:00'; // the kit's "today" (workload/run_workload.py)
const CAP_MS = Number(process.env.T02_CAP_MS ?? 60000);
const WRITE_ROWS = Number(process.env.T02_WRITE_ROWS ?? 20000);
const T02_INDEXES = {
  events: ['ix_events_session_type_time', 'ix_events_store_time_type', 'ix_events_product_type_session'],
  orders: ['uq_orders_number', 'ix_orders_created_status_total', 'ix_orders_store_city_created'],
  customers: ['ix_customers_store_last_name'],
} as const;

const db = await mysql.createConnection({ ...connection, multipleStatements: true });
await mkdir(outDir, { recursive: true });

type Params = { session: string; orderNumber: string; store: number; product: number; custStore: number;
  prefix: string; cityStore: number; city: string };
type Case = { rank: number; name: string; index: string; sql: (p: Params) => string };

const q = (v: string | number) => db.escape(v);
const cap = `/*+ MAX_EXECUTION_TIME(${CAP_MS}) */`;
// The statements are the kit workload's own (T01 ranks), with fixed parameter values.
const CASES: Case[] = [
  { rank: 1, name: 'events of one session', index: 'ix_events_session_type_time',
    sql: (p) => `SELECT ${cap} id, event_type, product_id, occurred_at FROM events WHERE session_id = ${q(p.session)} ORDER BY occurred_at` },
  { rank: 2, name: 'order by its number', index: 'uq_orders_number',
    sql: (p) => `SELECT ${cap} id, store_id, status, total, created_at FROM orders WHERE order_number = ${q(p.orderNumber)}` },
  { rank: 3, name: 'event counts of a store, last 7 days', index: 'ix_events_store_time_type',
    sql: (p) => `SELECT ${cap} event_type, COUNT(*) FROM events WHERE store_id = ${p.store} AND occurred_at >= DATE_SUB('${NOW}', INTERVAL 7 DAY) GROUP BY event_type` },
  { rank: 4, name: 'distinct sessions that viewed a product', index: 'ix_events_product_type_session',
    sql: (p) => `SELECT ${cap} COUNT(DISTINCT session_id) FROM events WHERE product_id = ${p.product} AND event_type = 'product_view'` },
  { rank: 5, name: 'abandoned checkouts of a store, last 3 days', index: 'ix_events_store_time_type + ix_events_session_type_time',
    sql: (p) => `SELECT ${cap} COUNT(*) FROM events e WHERE e.store_id = ${p.store} AND e.event_type = 'checkout_started' AND e.occurred_at >= DATE_SUB('${NOW}', INTERVAL 3 DAY) AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed')` },
  { rank: 6, name: 'platform revenue per day, last 14 days', index: 'ix_orders_created_status_total',
    sql: () => `SELECT ${cap} DATE(created_at) AS d, COUNT(*) AS orders_, SUM(total) AS revenue FROM orders WHERE created_at >= DATE_SUB('${NOW}', INTERVAL 14 DAY) AND status IN ('paid','fulfilled','shipped','delivered') GROUP BY d ORDER BY d` },
  { rank: 8, name: 'customers of a store by last-name prefix', index: 'ix_customers_store_last_name',
    sql: (p) => `SELECT ${cap} id, email, first_name, last_name FROM customers WHERE store_id = ${p.custStore} AND last_name LIKE ${q(p.prefix + '%')} LIMIT 20` },
  { rank: 9, name: "a store's orders to one city, newest first", index: 'ix_orders_store_city_created',
    sql: (p) => `SELECT ${cap} id, order_number, total, created_at FROM orders WHERE store_id = ${p.cityStore} AND shipping_city = ${q(p.city)} ORDER BY created_at DESC LIMIT 50` },
];

type Measure = { rank: number; ms: number; runs: number; rowsExamined: number; rowsSent: number; timedOut: boolean; access: string; plan: string };
type WriteCost = { table: string; rows: number; ms: number; rowsPerSec: number };
type Size = { table: string; index: string; mb: number };
type Snapshot = { at: string; version: string; params: Params; measures: Measure[]; writes: WriteCost[];
  tables: { table: string; rows: number; dataMb: number; indexMb: number }[]; indexSizes: Size[]; duplicates?: number };

async function one<T extends Row>(sql: string) { const [rows] = await db.query<T[]>(sql); return rows[0]; }

async function pickParams(): Promise<Params> {
  // Primary-key probes only, so picking the values is instant even on 44M rows.
  const mid = async (table: string) => Number((await one(`SELECT FLOOR(MAX(id) * 0.6) AS id FROM ${table}`)).id);
  const ev = await one(`SELECT session_id, store_id FROM events WHERE id >= ${await mid('events')} ORDER BY id LIMIT 1`);
  const pv = await one(`SELECT product_id FROM events WHERE id >= ${await mid('events')} AND event_type = 'product_view' AND product_id IS NOT NULL ORDER BY id LIMIT 1`);
  const order = await one(`SELECT order_number, store_id, shipping_city FROM orders WHERE id >= ${await mid('orders')} AND shipping_city IS NOT NULL AND order_number NOT LIKE 'MN-%' ORDER BY id LIMIT 1`);
  const cust = await one(`SELECT store_id, last_name FROM customers WHERE id >= ${await mid('customers')} ORDER BY id LIMIT 1`);
  return { session: ev.session_id, orderNumber: order.order_number, store: Number(ev.store_id), product: Number(pv.product_id),
    custStore: Number(cust.store_id), prefix: String(cust.last_name).slice(0, 3), cityStore: Number(order.store_id), city: order.shipping_city };
}

// Runs a statement and reads what MySQL itself recorded for it (performance_schema history).
async function timed(sql: string) {
  let timedOut = false;
  let rowsSent = 0;
  const t0 = performance.now();
  try { const [rows] = await db.query<Row[]>(sql); rowsSent = rows.length; }
  catch (e) { if ((e as { errno?: number }).errno === 3024) timedOut = true; else throw e; }
  const ms = performance.now() - t0;
  const stat = await one(`SELECT ROWS_EXAMINED AS examined FROM performance_schema.events_statements_history
    WHERE THREAD_ID = PS_CURRENT_THREAD_ID() AND SQL_TEXT NOT LIKE '%performance_schema%' ORDER BY EVENT_ID DESC LIMIT 1`);
  return { ms, rowsExamined: Number(stat?.examined ?? 0), rowsSent, timedOut };
}

async function measure(c: Case, p: Params): Promise<Measure> {
  const sql = c.sql(p);
  const first = await timed(sql);
  const runs = [first];
  // Repeat fast statements and keep the median; a statement that takes seconds is run once.
  if (first.ms < 2000) for (let i = 0; i < 4; i++) runs.push(await timed(sql));
  runs.sort((a, b) => a.ms - b.ms);
  const med = runs[Math.floor(runs.length / 2)];
  const [traditional] = await db.query<Row[]>(`EXPLAIN ${sql}`);
  const access = traditional.map((r) => `${r.table}: ${r.type}${r.key ? ` (${r.key})` : ''}, ~${r.rows} rows${r.partitions ? `, partitions ${r.partitions}` : ''}`).join('; ');
  let plan: string;
  if (med.ms < 5000 && !med.timedOut) {
    const [a] = await db.query<Row[]>(`EXPLAIN ANALYZE ${sql}`);
    plan = String(Object.values(a[0])[0]);
  } else {
    const [t] = await db.query<Row[]>(`EXPLAIN FORMAT=TREE ${sql}`);
    plan = `(EXPLAIN without ANALYZE: the statement itself takes ${(med.ms / 1000).toFixed(1)} s)\n${String(Object.values(t[0])[0])}`;
  }
  console.log(`  #${c.rank} ${c.name}: ${med.timedOut ? `timed out at ${CAP_MS / 1000} s` : `${med.ms.toFixed(1)} ms`}, ${med.rowsExamined.toLocaleString('en-US')} rows examined`);
  return { rank: c.rank, ms: med.ms, runs: runs.length, rowsExamined: med.rowsExamined, rowsSent: med.rowsSent, timedOut: med.timedOut, access, plan };
}

// Insert N rows inside a transaction and roll it back: the cost of keeping the indexes up to date,
// measured on the real tables with their real size, and nothing is left behind.
async function writeCost(p: Params): Promise<WriteCost[]> {
  const out: WriteCost[] = [];
  const store = await one(`SELECT id, tenant_id FROM stores WHERE id = ${p.store}`);
  const cust = await one(`SELECT id FROM customers WHERE store_id = ${p.store} LIMIT 1`);
  const batches = Math.ceil(WRITE_ROWS / 500);
  const bench = async (table: string, rowSql: (i: number) => string, cols: string) => {
    const samples: number[] = [];
    for (let rep = 0; rep < 3; rep++) {
      await db.beginTransaction();
      const t0 = performance.now();
      for (let b = 0; b < batches; b++) {
        const values = Array.from({ length: 500 }, (_, k) => rowSql(rep * 1_000_000 + b * 500 + k)).join(',');
        await db.query(`INSERT INTO ${table} (${cols}) VALUES ${values}`);
      }
      samples.push(performance.now() - t0);
      await db.rollback();
    }
    samples.sort((a, b) => a - b);
    const ms = samples[1];
    out.push({ table, rows: batches * 500, ms, rowsPerSec: Math.round((batches * 500) / (ms / 1000)) });
    console.log(`  write cost ${table}: ${batches * 500} rows in ${ms.toFixed(0)} ms (rolled back)`);
  };
  const run = Date.now().toString(36);
  await bench('events', (i) => `(${store.tenant_id}, ${store.id}, NULL, MD5('${run}-${i % 997}'), 'page_view', ${p.product}, NULL, 'desktop', 'PS', NULL, '${NOW}' - INTERVAL ${i % 86400} SECOND)`,
    'tenant_id, store_id, customer_id, session_id, event_type, product_id, order_id, device, country_code, properties, occurred_at');
  await bench('orders', (i) => `(${store.tenant_id}, ${store.id}, ${cust.id}, 'T02-${run}-${i}', 'paid', 'web', 'USD', 10, 0, 0, 10, 1, 'Nablus', 'PS', '${NOW}' - INTERVAL ${i % 86400} SECOND, '${NOW}')`,
    'tenant_id, store_id, customer_id, order_number, status, channel, currency, subtotal, shipping_fee, discount, total, item_count, shipping_city, shipping_country, created_at, updated_at');
  return out;
}

async function sizes() {
  await db.query('ANALYZE TABLE events, orders, customers');
  const [t] = await db.query<Row[]>(`SELECT table_name AS t, table_rows AS r, data_length AS d, index_length AS i FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name IN ('events', 'orders', 'customers') ORDER BY table_name`);
  const [s] = await db.query<Row[]>(`SELECT table_name AS t, index_name AS i, SUM(stat_value) * @@innodb_page_size / 1048576 AS mb
    FROM mysql.innodb_index_stats WHERE database_name = DATABASE() AND stat_name = 'size'
      AND table_name IN ('events', 'orders', 'customers') GROUP BY table_name, index_name ORDER BY table_name, index_name`);
  return {
    tables: t.map((r) => ({ table: r.t, rows: Number(r.r), dataMb: Number(r.d) / 1048576, indexMb: Number(r.i) / 1048576 })),
    // A partitioned table stores one size row per partition ("events#p#p202409"); they are summed per table.
    indexSizes: s.map((r) => ({ table: String(r.t).split('#')[0], index: r.i, mb: Number(r.mb) }))
      .reduce<Size[]>((acc, x) => { const hit = acc.find((a) => a.table === x.table && a.index === x.index); if (hit) hit.mb += x.mb; else acc.push(x); return acc; }, []),
  };
}

async function present() {
  const [rows] = await db.query<Row[]>(`SELECT DISTINCT table_name AS t, index_name AS i FROM information_schema.statistics WHERE table_schema = DATABASE()`);
  return new Set(rows.map((r) => `${r.t}.${r.i}`));
}

async function snapshot(params: Params): Promise<Snapshot> {
  const version = String((await one('SELECT VERSION() AS v')).v);
  console.log(`Measuring ${database} (${mode})`);
  const measures: Measure[] = [];
  for (const c of CASES) measures.push(await measure(c, params));
  const writes = await writeCost(params);
  return { at: new Date().toISOString(), version, params, measures, writes, ...(await sizes()) };
}

const fmtMs = (m: Measure) => (m.timedOut ? `> ${CAP_MS / 1000} s (timed out)` : m.ms >= 1000 ? `${(m.ms / 1000).toFixed(2)} s` : `${m.ms.toFixed(1)} ms`);
const n = (x: number) => Math.round(x).toLocaleString('en-US');

if (mode === 'before') {
  const have = await present();
  const left = Object.entries(T02_INDEXES).flatMap(([t, list]) => list.filter((i) => have.has(`${t}.${i}`)).map((i) => `${t}.${i}`));
  assert(left.length === 0, `The T02 indexes are already there (${left.join(', ')}). To measure "before" again, remove them first with db/down/007_t02_indexes.down.sql and delete the 007 row from schema_migrations`);
  const params = await pickParams();
  const snap = await snapshot(params);
  // The UNIQUE index needs unique data: count duplicate order numbers first (a full read of orders).
  snap.duplicates = Number((await one('SELECT COUNT(*) AS c FROM (SELECT order_number FROM orders GROUP BY order_number HAVING COUNT(*) > 1) d')).c);
  console.log(`  duplicate order numbers: ${snap.duplicates}`);
  await writeFile(savedFile, JSON.stringify(snap, null, 2));
  console.log(`Saved ${path.relative(repo, savedFile)}. Next: build.`);
}

if (mode === 'build') {
  const [done] = await db.query<Row[]>(`SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'schema_migrations'`);
  const applied = Number(done[0].c) ? Number((await one(`SELECT COUNT(*) AS c FROM schema_migrations WHERE name = '007_t02_indexes.sql'`)).c) : 0;
  assert(!applied, '007_t02_indexes.sql is already applied');
  const file = await readFile(path.join(repo, 'db/migrations/007_t02_indexes.sql'), 'utf8');
  const statements = file.split('\n').filter((l) => !l.startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter((s) => /^ALTER/i.test(s));
  const timings: { table: string; seconds: number }[] = [];
  for (const s of statements) {
    const table = s.match(/^ALTER TABLE (\w+)/i)![1];
    process.stdout.write(`  building indexes on ${table} ... `);
    const t0 = performance.now();
    await db.query(s);
    const seconds = (performance.now() - t0) / 1000;
    timings.push({ table, seconds });
    console.log(`${seconds.toFixed(1)} s`);
  }
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(190) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL) ENGINE=InnoDB`);
  await db.query(`INSERT INTO schema_migrations (name, applied_at) VALUES ('007_t02_indexes.sql', UTC_TIMESTAMP())`);
  await writeFile(buildFile, JSON.stringify({ at: new Date().toISOString(), timings }, null, 2));
  console.log('Migration 007 applied and recorded. Next: after.');
}

if (mode === 'after') {
  const before: Snapshot = JSON.parse(await readFile(savedFile, 'utf8'));
  const build: { timings: { table: string; seconds: number }[] } | null = await readFile(buildFile, 'utf8').then(JSON.parse).catch(() => null);
  const have = await present();
  const missing = Object.entries(T02_INDEXES).flatMap(([t, list]) => list.filter((i) => !have.has(`${t}.${i}`)).map((i) => `${t}.${i}`));
  assert(missing.length === 0, `Missing T02 indexes: ${missing.join(', ')}`);
  const after = await snapshot(before.params);
  await writeFile(path.join(outDir, `after-${database}.json`), JSON.stringify(after, null, 2));

  const L: string[] = [];
  L.push(`# T02: indexes for the T01 slow queries on \`${database}\``, '');
  L.push(`- before: ${before.at}, after: ${after.at}, MySQL ${after.version}`);
  L.push('- indexes: `db/migrations/007_t02_indexes.sql` (why each one, which T01 rank it fixes); undo: `db/down/007_t02_indexes.down.sql`');
  L.push(`- same statements and parameter values before and after (picked once from the data: session \`${before.params.session}\`, order \`${before.params.orderNumber}\`, store ${before.params.store}, product ${before.params.product})`);
  L.push(`- time: median of 5 runs, or 1 run when a statement takes over 2 s; statements are capped at ${CAP_MS / 1000} s with MAX_EXECUTION_TIME`);
  L.push('- rows examined: `performance_schema.events_statements_history.ROWS_EXAMINED`, what the server itself counted');
  L.push('- reproduce (PowerShell, in `backend/`): `node --import tsx scripts/t02-indexes.ts full before`, then `... full build`, then `... full after` (see the README in this folder)', '');
  L.push('## Before and after', '');
  L.push('| T01 # | query | index | time before | time after | speed-up | rows examined before | rows examined after |');
  L.push('|---|---|---|---:|---:|---:|---:|---:|');
  for (const c of CASES) {
    const b = before.measures.find((m) => m.rank === c.rank)!;
    const a = after.measures.find((m) => m.rank === c.rank)!;
    const speed = b.timedOut ? `> ${n(CAP_MS / a.ms)}x` : `${n(b.ms / a.ms)}x`;
    L.push(`| ${c.rank} | ${c.name} | \`${c.index}\` | ${fmtMs(b)} | ${fmtMs(a)} | ${speed} | ${n(b.rowsExamined)} | ${n(a.rowsExamined)} |`);
  }
  L.push('', 'A statement that hit the cap was stopped by MySQL: its real time is longer and its rows examined are only what it read before being stopped.', '');
  L.push('## Plans', '');
  for (const c of CASES) {
    const b = before.measures.find((m) => m.rank === c.rank)!;
    const a = after.measures.find((m) => m.rank === c.rank)!;
    L.push(`### #${c.rank}: ${c.name}`, '', '```sql', c.sql(before.params).replace(`/*+ MAX_EXECUTION_TIME(${CAP_MS}) */ `, ''), '```', '');
    L.push(`Before: ${b.access}`, '', '```', b.plan.trim(), '```', '');
    L.push(`After: ${a.access}`, '', '```', a.plan.trim(), '```', '');
  }
  L.push('## Cost: storage', '');
  L.push('| table | rows | data MB | indexes MB before | indexes MB after | added |', '|---|---:|---:|---:|---:|---:|');
  for (const t of after.tables) {
    const b = before.tables.find((x) => x.table === t.table)!;
    L.push(`| ${t.table} | ${n(t.rows)} | ${n(t.dataMb)} | ${n(b.indexMb)} | ${n(t.indexMb)} | +${n(t.indexMb - b.indexMb)} MB |`);
  }
  L.push('', '| new index | size MB |', '|---|---:|');
  for (const [t, list] of Object.entries(T02_INDEXES)) for (const i of list) {
    const s = after.indexSizes.find((x) => x.table === t && x.index === i);
    L.push(`| ${t}.${i} | ${s ? n(s.mb) : '?'} |`);
  }
  L.push('', 'Sizes from `mysql.innodb_index_stats` (pages x page size) after `ANALYZE TABLE`.', '');
  L.push('## Cost: writes', '');
  L.push(`${WRITE_ROWS.toLocaleString('en-US')} rows inserted in batches of 500 inside a transaction that is rolled back (median of 3), on the real tables. Every new index is one more B-tree to update per inserted row.`, '');
  L.push('| table | rows/s before | rows/s after | slower by |', '|---|---:|---:|---:|');
  for (const w of after.writes) {
    const b = before.writes.find((x) => x.table === w.table)!;
    L.push(`| ${w.table} | ${n(b.rowsPerSec)} | ${n(w.rowsPerSec)} | ${(((b.rowsPerSec - w.rowsPerSec) / b.rowsPerSec) * 100).toFixed(0)} % |`);
  }
  if (build) {
    L.push('', '## Cost: build time', '', '| table | seconds to build its new indexes (online, INPLACE, LOCK=NONE) |', '|---|---:|');
    for (const t of build.timings) L.push(`| ${t.table} | ${t.seconds.toFixed(1)} |`);
  }
  L.push('', `Duplicate order numbers checked before the UNIQUE index: ${before.duplicates ?? '?'}.`, '');
  await writeFile(path.join(outDir, `results-${database}.md`), L.join('\n'));
  console.log(`Wrote db/evidence/t02/results-${database}.md`);
}

await db.end();
