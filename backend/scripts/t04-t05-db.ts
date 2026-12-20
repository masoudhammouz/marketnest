import mysql from 'mysql2/promise';
import { randomUUID } from 'node:crypto';

export function evidenceConfig() {
  const target = process.argv[2];
  if (target !== 'lab' && target !== 'full') throw new Error('Usage: script lab|full');
  const database = target === 'lab' ? 'shopdb' : 'shopdb_full';
  const connection = {
    host: process.env.DB102_HOST ?? '127.0.0.1',
    port: Number(process.env.DB102_PORT ?? 3306),
    user: process.env.DB102_USER ?? 'db102',
    password: process.env.DB102_PASSWORD ?? 'db102',
    database,
    timezone: 'Z',
  };
  return { database, connection, target, suffix: randomUUID().replaceAll('-', '').slice(0, 20) };
}

export async function datasetInfo(conn: mysql.Connection) {
  const [[row]] = await conn.query<mysql.RowDataPacket[]>(
    'SELECT VERSION() AS version, @@session.transaction_isolation AS isolation_level, (SELECT COUNT(*) FROM stores) AS stores, (SELECT COUNT(*) FROM orders) AS orders',
  );
  return `MySQL ${row.version}; session isolation ${row.isolation_level}; ${row.stores} stores and ${row.orders} orders before the demo.`;
}
