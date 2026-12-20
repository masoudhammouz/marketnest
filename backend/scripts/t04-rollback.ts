import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { datasetInfo, evidenceConfig } from './t04-t05-db.js';

const { database, connection, suffix } = evidenceConfig();
// Use the actual app and transaction helper with this script's explicit database settings.
Object.assign(process.env, {
  DB_NAME: database, DB_HOST: connection.host, DB_PORT: String(connection.port),
  DB_USER: connection.user, DB_PASSWORD: connection.password, DB_SSL: 'false',
  JWT_SECRET: suffix, SEARCH_ENGINE: 'mysql',
});
const { app } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const db = await mysql.createConnection(connection);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}/api`;
const tenants: number[] = [];
const stores: number[] = [];
const products: number[] = [];
let userId: number | undefined;
let token = '';
const report: string[] = [`# T04 rollback evidence — ${database}`, '', `Run: ${new Date().toISOString()}`, await datasetInfo(db), ''];

async function request(path: string, body: unknown) {
  const response = await fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as any };
}

async function snapshot(conn: mysql.Connection | mysql.PoolConnection) {
  assert(userId !== undefined && stores.length === 2 && products.length === 2);
  const [[row]] = await conn.execute<mysql.RowDataPacket[]>(
    `SELECT
      (SELECT COUNT(*) FROM orders WHERE store_id IN (?,?)) AS orders,
      (SELECT COALESCE(SUM(total),0) FROM orders WHERE store_id IN (?,?)) AS order_total,
      (SELECT COUNT(*) FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.store_id IN (?,?)) AS items,
      (SELECT COALESCE(SUM(i.line_total),0) FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.store_id IN (?,?)) AS item_total,
      (SELECT COUNT(*) FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.store_id IN (?,?)) AS payments,
      (SELECT COALESCE(SUM(p.amount),0) FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.store_id IN (?,?)) AS payment_total,
      (SELECT stock_qty FROM products WHERE id=?) AS stock_first,
      (SELECT stock_qty FROM products WHERE id=?) AS stock_second,
      (SELECT COUNT(*) FROM cart_items WHERE user_id=?) AS cart_rows,
      (SELECT COALESCE(SUM(quantity),0) FROM cart_items WHERE user_id=?) AS cart_quantity,
      (SELECT GROUP_CONCAT(CONCAT(product_id,':',quantity) ORDER BY product_id) FROM cart_items WHERE user_id=?) AS cart_contents,
      (SELECT COUNT(*) FROM customers WHERE store_id IN (?,?)) AS customers,
      (SELECT COUNT(*) FROM customer_links WHERE user_id=?) AS customer_links`,
    [...stores, ...stores, ...stores, ...stores, ...stores, ...stores, ...products, userId, userId, userId, ...stores, userId],
  );
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value)]));
}

function show(label: string, before: Record<string, string>, after: Record<string, string>, midway?: Record<string, string>) {
  const lines = [label, '', `| Metric | Before | ${midway ? 'Inside transaction | ' : ''}After rollback |`,
    `|---|---:|${midway ? '---:|' : ''}---:|`,
    ...Object.keys(before).map((key) => `| ${key} | ${before[key]} | ${midway ? `${midway[key]} | ` : ''}${after[key]} |`), ''];
  console.log(lines.join('\n'));
  report.push(...lines);
  assert.deepEqual(after, before, 'The committed fixture state must be identical');
}

try {
  for (let index = 0; index < 2; index++) {
    const [tenant] = await db.execute<mysql.ResultSetHeader>(
      "INSERT INTO tenants (name, country_code, created_at) VALUES (?, 'PS', UTC_TIMESTAMP())", [`T04 ${suffix} ${index}`],
    );
    tenants.push(tenant.insertId);
    const [store] = await db.execute<mysql.ResultSetHeader>(
      "INSERT INTO stores (tenant_id,name,slug,currency,created_at) VALUES (?,?,?,'USD',UTC_TIMESTAMP())",
      [tenant.insertId, `T04 store ${index}`, `t04-${suffix}-${index}`],
    );
    stores.push(store.insertId);
    const [product] = await db.execute<mysql.ResultSetHeader>(
      "INSERT INTO products (tenant_id,store_id,sku,title,category,price,stock_qty,created_at) VALUES (?,?,?,'T04 demo product','Demo',10.00,5,UTC_TIMESTAMP())",
      [tenant.insertId, store.insertId, `t04-${suffix}-${index}`],
    );
    products.push(product.insertId);
  }
  const registered = await request('/auth/register', { email: `t04-${suffix}@example.test`, fullName: 'T04 Demo', password: 'MarketNest@2026' });
  assert.equal(registered.status, 201);
  userId = registered.body.user.id;
  token = registered.body.token;
  for (const productId of products) assert.equal((await request('/cart/items', { productId, quantity: 2 })).status, 200);

  // Actual checkout checks every product before inserting any orders.
  await db.execute('UPDATE products SET stock_qty=1 WHERE id=?', [products[1]]);
  const stockBefore = await snapshot(db);
  const shortage = await request('/orders/checkout', {});
  assert.equal(shortage.status, 409);
  assert.equal(shortage.body.error, 'insufficient_stock');
  show('## Stock shortage in the second store (HTTP 409)', stockBefore, await snapshot(db));

  // Late faults: raise an actual MySQL error using the test-only connection wrapper.
  // The first fault interrupts the next store; the next proves cart deletion also rolls back.
  await db.execute('UPDATE products SET stock_qty=5 WHERE id=?', [products[1]]);
  for (const fault of ['second order', 'cart deletion'] as const) {
    const lateBefore = await snapshot(db);
    const getConnection = pool.getConnection;
    let midway: Record<string, string> | undefined;
    let orderInserts = 0;
    let signalRaised = false;
    async function fail(conn: mysql.PoolConnection) {
      midway = await snapshot(conn);
      const expectedOrders = fault === 'second order' ? '1' : '2';
      assert.equal(midway.orders, expectedOrders);
      assert.equal(midway.items, expectedOrders);
      assert.equal(midway.payments, expectedOrders);
      assert.equal(midway.cart_rows, fault === 'cart deletion' ? '0' : '2');
      assert.equal(midway.stock_first, '3');
      assert.equal(midway.stock_second, '3');
      try {
        await conn.query("SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='T04 injected transaction failure'");
      } catch (error) {
        signalRaised = (error as { errno?: number }).errno === 1644;
        throw error;
      }
    }
    pool.getConnection = async () => {
      const conn = await getConnection.call(pool);
      return new Proxy(conn, {
        get(target, property) {
          if (property === 'execute') return async (sql: string, values?: any) => {
            if (/^\s*INSERT INTO orders\s*\(/i.test(sql) && ++orderInserts === 2 && fault === 'second order') {
              await fail(target);
            }
            const result = await target.execute(sql, values);
            if (/^\s*DELETE FROM cart_items/i.test(sql) && fault === 'cart deletion') await fail(target);
            return result;
          };
          const value = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };
    try {
      const failed = await request('/orders/checkout', {});
      assert.equal(failed.status, 500);
      assert.equal(orderInserts, 2);
      assert(midway);
      assert(signalRaised, 'MySQL must actually raise the injected error (errno 1644)');
    } finally {
      pool.getConnection = getConnection;
    }
    show(`## Injected MySQL error at ${fault} (errno 1644, HTTP 500)`, lateBefore, await snapshot(db), midway);
  }
  report.push('PASS: all attempts rolled back; committed fixture values match their respective baseline.');
  console.log(report.at(-1));
} finally {
  // Delete only rows belonging to this run, in reverse foreign-key order.
  if (userId !== undefined) {
    await db.execute('DELETE FROM cart_items WHERE user_id=?', [userId]);
    await db.execute('DELETE FROM customer_links WHERE user_id=?', [userId]);
  }
  for (const store of stores) {
    await db.execute('DELETE p FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.store_id=?', [store]);
    await db.execute('DELETE i FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.store_id=?', [store]);
    await db.execute('DELETE FROM orders WHERE store_id=?', [store]);
    await db.execute('DELETE FROM customers WHERE store_id=?', [store]);
    await db.execute('DELETE FROM products WHERE store_id=?', [store]);
    await db.execute('DELETE FROM stores WHERE id=?', [store]);
  }
  for (const tenant of tenants) await db.execute('DELETE FROM tenants WHERE id=?', [tenant]);
  if (userId !== undefined) {
    await db.execute('DELETE FROM audit_log WHERE actor_user_id=?', [userId]);
    await db.execute('DELETE FROM app_users WHERE id=?', [userId]);
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
  await db.end();
}
await writeFile(new URL(`../../db/evidence/t04/results-${database}.md`, import.meta.url), report.join('\n') + '\n');
