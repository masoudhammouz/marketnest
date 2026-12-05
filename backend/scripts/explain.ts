// Runs db/explain/<name>.sql without needing the mysql client, and saves <name>-results.txt.
//   npx tsx scripts/explain.ts section2      (from the backend folder)
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../db/explain');
const name = process.argv[2] ?? 'section2';

const sql = (await readFile(path.join(dir, `${name}.sql`), 'utf8')).replace(/^\s*--.*$/gm, '');
// Only EXPLAIN statements are run: the connection already uses DB_NAME, and the database is shared.
const statements = sql.split(';').map((s) => s.trim()).filter((s) => /^EXPLAIN\b/i.test(s));

const conn = await mysql.createConnection(config.db);
let out = '';
try {
  for (const [i, statement] of statements.entries()) {
    const [rows] = await conn.query<mysql.RowDataPacket[]>(statement);
    const plan = rows.map((r) => Object.values(r).join(' | ')).join('\n');
    out += `-- query ${i + 1}\n${statement}\n\n${plan}\n\n`;
  }
} finally {
  await conn.end();
}
await writeFile(path.join(dir, `${name}-results.txt`), out);
console.log(out);
