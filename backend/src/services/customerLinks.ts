import type { PoolConnection } from 'mysql2/promise';
import type { Result, Row } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';

/**
 * For Section 3 (checkout): returns the shopdb.customers.id of this signed-in shopper in `storeId`,
 * creating the customer row the first time they order from that store.
 *
 * Call it INSIDE the checkout transaction (pass its connection), so the customer row and the order
 * commit together. Safe under concurrency (two checkouts by the same shopper at once):
 *  - the customer row is upserted against UNIQUE (store_id, email); `id = LAST_INSERT_ID(id)` makes
 *    insertId return the existing row's id when it already exists (the shopper may already be one of
 *    the store's generated customers with the same email)
 *  - the link is upserted against PRIMARY KEY (user_id, store_id)
 */
export async function customerIdInStore(conn: PoolConnection, userId: number, storeId: number): Promise<number> {
  const [linked] = await conn.execute<Row[]>(
    'SELECT customer_id FROM customer_links WHERE user_id = ? AND store_id = ?',
    [userId, storeId],
  );
  if (linked.length) return linked[0].customer_id;

  const [u] = await conn.execute<Row[]>('SELECT email, full_name, country_code FROM app_users WHERE id = ?', [userId]);
  const [s] = await conn.execute<Row[]>('SELECT tenant_id FROM active_stores WHERE id = ?', [storeId]);
  if (!u.length) throw new HttpError(401, 'Please sign in', 'unauthenticated');
  if (!s.length) throw new HttpError(404, 'Store not found', 'not_found');

  const [first, ...rest] = String(u[0].full_name).split(' ');
  const [c] = await conn.execute<Result>(
    `INSERT INTO customers (tenant_id, store_id, email, first_name, last_name, country_code, created_at)
     VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [s[0].tenant_id, storeId, u[0].email, first.slice(0, 60), (rest.join(' ') || '-').slice(0, 60), u[0].country_code],
  );
  await conn.execute(
    `INSERT INTO customer_links (user_id, store_id, tenant_id, customer_id, created_at)
     VALUES (?, ?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE customer_id = customer_id`,
    [userId, storeId, s[0].tenant_id, c.insertId],
  );
  return c.insertId;
}
