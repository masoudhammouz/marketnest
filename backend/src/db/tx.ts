import type { PoolConnection } from 'mysql2/promise';
import { pool } from './pool.js';

export type IsolationLevel = 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE';

// MySQL errors that mean "the transaction was rolled back, try it again" (T05 Part 2):
//   1213 ER_LOCK_DEADLOCK — InnoDB picked this transaction as the deadlock victim
//   1205 ER_LOCK_WAIT_TIMEOUT — waited innodb_lock_wait_timeout for a row lock
const RETRYABLE = new Set([1213, 1205]);

/**
 * Runs `work` inside START TRANSACTION … COMMIT (T04: all-or-nothing).
 * Any thrown error → ROLLBACK. Deadlock / lock-wait victims are retried with a small backoff,
 * because after a rollback nothing of the attempt is left behind.
 */
export async function withTransaction<T>(
  work: (conn: PoolConnection) => Promise<T>,
  opts: { isolation?: IsolationLevel; retries?: number } = {},
): Promise<T> {
  const retries = opts.retries ?? 3;
  for (let attempt = 0; ; attempt++) {
    const conn = await pool.getConnection();
    try {
      // Applies to the next transaction on this connection only.
      if (opts.isolation) await conn.query(`SET TRANSACTION ISOLATION LEVEL ${opts.isolation}`);
      await conn.beginTransaction();
      const result = await work(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback().catch(() => undefined);
      const code = (err as { errno?: number }).errno;
      if (code !== undefined && RETRYABLE.has(code) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 20 * 2 ** attempt + Math.random() * 20));
        continue;
      }
      throw err;
    } finally {
      conn.release();
    }
  }
}
