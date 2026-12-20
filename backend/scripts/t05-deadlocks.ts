import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { datasetInfo, evidenceConfig } from './t04-t05-db.js';

const { database, connection, suffix } = evidenceConfig();
const workers = Number(process.env.T05_WORKERS ?? 16);
const rounds = Number(process.env.T05_ROUNDS ?? 4);
assert(Number.isInteger(workers) && workers >= 2 && workers <= 64, 'T05_WORKERS must be 2–64');
assert(Number.isInteger(rounds) && rounds >= 1 && rounds <= 100, 'T05_ROUNDS must be 1–100');
const table = `zz_t05_${suffix}`;
const db = await mysql.createConnection(connection);
const pool = mysql.createPool({ ...connection, connectionLimit: workers, waitForConnections: true });
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const report = [`# T05 concurrency evidence — ${database}`, '', `Run: ${new Date().toISOString()}`, await datasetInfo(db),
  `${workers} workers, ${rounds} transactions per worker. Each committed transaction increments both demo rows by one.`, ''];

type Metrics = { attempts: number; deadlocks: number; timeouts: number; retries: number; failures: number; commits: number; seconds: number; throughput: number; row1: number; row2: number };

async function phase(fixed: boolean): Promise<Metrics> {
  await db.query(`UPDATE ${table} SET value=0`);
  const metrics: Metrics = { attempts: 0, deadlocks: 0, timeouts: 0, retries: 0, failures: 0, commits: 0, seconds: 0, throughput: 0, row1: 0, row2: 0 };
  let arrivals = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let abortGate!: () => void;
  const gateFailed = new Promise<void>((resolve) => { abortGate = resolve; });
  // First two wrong workers reliably take different row locks before either asks for the other.
  // Other workers start as soon as those locks are held, so they cannot steal the first lock.
  async function worker(workerId: number) {
    const ids = fixed || workerId % 2 === 0 ? [1, 2] : [2, 1];
    for (let round = 0; round < rounds; round++) {
      const maxRetries = fixed ? 3 : 30;
      for (let attempt = 0; ; attempt++) {
        const conn = await pool.getConnection();
        metrics.attempts++;
        try {
          await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
          await conn.beginTransaction();
          await conn.execute(`UPDATE ${table} SET value=value+1 WHERE id=?`, [ids[0]]);
          if (!fixed && workerId < 2 && round === 0 && attempt === 0) {
            if (++arrivals === 2) release();
            await Promise.race([gate, gateFailed]);
          }
          await sleep(10);
          await conn.execute(`UPDATE ${table} SET value=value+1 WHERE id=?`, [ids[1]]);
          await conn.commit();
          metrics.commits++;
          break;
        } catch (error) {
          await conn.rollback();
          const errno = (error as { errno?: number }).errno;
          if (errno === 1213) metrics.deadlocks++;
          if (errno === 1205) metrics.timeouts++;
          if (!fixed && workerId < 2 && round === 0 && attempt === 0) abortGate();
          if ((errno === 1213 || errno === 1205) && attempt < maxRetries) {
            metrics.retries++;
            await sleep(Math.min(400, 20 * 2 ** attempt) + Math.random() * 20);
            continue;
          }
          metrics.failures++;
          console.error(`Worker ${workerId}, round ${round}, errno ${errno}:`, (error as Error).message);
          break;
        } finally {
          conn.release();
        }
      }
    }
  }
  const start = performance.now();
  if (fixed) {
    await Promise.all(Array.from({ length: workers }, (_, index) => worker(index)));
  } else {
    const first = [worker(0), worker(1)];
    const timer = setTimeout(abortGate, 10_000);
    await Promise.race([gate, gateFailed]);
    clearTimeout(timer);
    await Promise.all([...first, ...Array.from({ length: workers - 2 }, (_, index) => worker(index + 2))]);
  }
  const seconds = (performance.now() - start) / 1000;
  metrics.seconds = Number(seconds.toFixed(3));
  metrics.throughput = Number((metrics.commits / seconds).toFixed(1));
  const [rows] = await db.query<mysql.RowDataPacket[]>(`SELECT value FROM ${table} ORDER BY id`);
  metrics.row1 = Number(rows[0].value);
  metrics.row2 = Number(rows[1].value);
  assert.equal(metrics.row1, metrics.commits);
  assert.equal(metrics.row2, metrics.commits);
  return metrics;
}

let created = false;
try {
  await db.query(`CREATE TABLE ${table} (id INT PRIMARY KEY, value INT NOT NULL) ENGINE=InnoDB`);
  created = true;
  await db.query(`INSERT INTO ${table} VALUES (1,0),(2,0)`);
  const wrong = await phase(false);
  const [[status]] = await db.query<mysql.RowDataPacket[]>('SHOW ENGINE INNODB STATUS');
  const deadlock = String(status.Status).match(/LATEST DETECTED DEADLOCK[\s\S]*?(?=\n[-]+\nTRANSACTIONS\n|$)/)?.[0];
  assert(deadlock?.includes(table), 'The latest InnoDB deadlock must identify this run’s demo table');
  console.log(deadlock);
  const fixed = await phase(true);
  const expected = workers * rounds;
  const comparison = ['| Metric | Opposite order | Fixed order |', '|---|---:|---:|',
    ...Object.keys(wrong).map((key) => `| ${key} | ${wrong[key as keyof Metrics]} | ${fixed[key as keyof Metrics]} |`), ''];
  console.log(comparison.join('\n'));
  assert(wrong.deadlocks > 0, 'The wrong version must produce a real deadlock');
  assert.equal(wrong.failures, 0);
  assert.equal(fixed.failures, 0);
  assert.equal(fixed.deadlocks, 0);
  assert.equal(wrong.commits, expected);
  assert.equal(fixed.commits, expected);
  assert.equal(fixed.row1 + fixed.row2, 2 * expected);
  report.push('Both phases start with row values 0 and 0.', '', ...comparison,
    `PASS: each phase committed ${expected} logical transactions; final total = ${2 * expected}.`, '',
    '## InnoDB deadlock trace captured immediately after the wrong phase', '', '```text', deadlock!, '```', '');
} finally {
  await pool.end();
  if (created) await db.query(`DROP TABLE ${table}`);
  await db.end();
}
await writeFile(new URL(`../../db/evidence/t05/results-${database}.md`, import.meta.url), report.join('\n'));
