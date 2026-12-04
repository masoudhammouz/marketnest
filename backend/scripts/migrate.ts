// Applies db/migrations/*.sql in name order and records them in schema_migrations.
//   npm run db:migrate   apply what is new
//   npm run db:status    list applied / pending
//   npm run db:down      drop every Section 1 table (do this before the kit's scripts/load.sh)
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../db');
const dbName = config.db.database;

// Like the kit's load.sh: the SQL files say "USE shopdb"; run them on the configured database.
const forDb = (sql: string) => sql.replace(/\bUSE\s+shopdb\s*;/gi, `USE \`${dbName}\`;`);

async function sqlFiles(dir: string) {
  return (await readdir(path.join(root, dir))).filter((f) => f.endsWith('.sql')).sort();
}

async function main() {
  const cmd = process.argv[2] ?? 'status';
  // The kit's `app` user may only SELECT/INSERT/UPDATE/DELETE (least privilege), so DDL runs as
  // the MySQL account you loaded the kit with (root, or db102 on Ubuntu/WSL).
  const conn = await mysql.createConnection({
    ...config.db,
    user: process.env.MIGRATE_DB_USER ?? 'root',
    password: process.env.MIGRATE_DB_PASSWORD ?? '',
    multipleStatements: true,
  });
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(190) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL) ENGINE=InnoDB`);
    const [rows] = await conn.query<mysql.RowDataPacket[]>('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name as string));
    const all = await sqlFiles('migrations');

    if (cmd === 'status') {
      for (const f of all) console.log(`${applied.has(f) ? '[x]' : '[ ]'} ${f}`);
      return;
    }
    if (cmd === 'up') {
      const pending = all.filter((f) => !applied.has(f));
      if (!pending.length) return console.log(`${dbName}: nothing to apply`);
      for (const f of pending) {
        const sql = forDb(await readFile(path.join(root, 'migrations', f), 'utf8'));
        process.stdout.write(`${dbName}: applying ${f} ... `);
        await conn.query(sql); // DDL commits implicitly in MySQL, so each file is applied as written
        await conn.query('INSERT INTO schema_migrations (name, applied_at) VALUES (?, UTC_TIMESTAMP())', [f]);
        console.log('ok');
      }
      return;
    }
    if (cmd === 'down') {
      for (const f of (await sqlFiles('down')).reverse()) {
        process.stdout.write(`${dbName}: running down/${f} ... `);
        await conn.query(forDb(await readFile(path.join(root, 'down', f), 'utf8')));
        console.log('ok');
      }
      await conn.query('DELETE FROM schema_migrations');
      return;
    }
    throw new Error(`unknown command "${cmd}" (use up | down | status)`);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
