// Same searches on MySQL FULLTEXT and on Elasticsearch, timed side by side.
//   npm run search-compare        database from backend/.env
//   npm run full:search-compare   shopdb_full (the demo data)
// Needs: the API is NOT required. Run `npm run es-sync` (or full:es-sync) first, with Elasticsearch up.
// Env:   RUNS (default 15 timed runs per search and engine, after 3 warm-up runs), ES_URL
// Writes db/evidence/es/compare-<database>.md. Times are medians in ms of the same code the API runs:
//   MySQL: searchMysql()    Elasticsearch: searchElastic() = the ES query + one primary-key read in MySQL
// "ES engine" is Elasticsearch's own `took` for the query alone.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';
import { es } from '../src/lib/elastic.js';
import { countElastic, countMysql, searchElastic, searchMysql } from '../src/services/productSearch.js';

const RUNS = Number(process.env.RUNS ?? 15);
const WARMUP = 3;
const LIMIT = 20;
const TERMS = ['cotton', 'hoodie', 'leather boots', 'olive oil', 'smart watch', 'organic honey', 'yoga mat', 'bamboo', 'coffee beans', 'deluxe ring'];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const ms = (n: number) => (n < 10 ? n.toFixed(1) : n.toFixed(0));

async function time<T>(fn: () => Promise<T>) {
  const t0 = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - t0 };
}

try {
  const { count } = await es<{ count: number }>(`/${config.search.index}/_count`);
  console.log(`Elasticsearch index ${config.search.index}: ${count.toLocaleString()} documents. Database ${config.db.database}.\n`);
} catch (err) {
  console.error(`Elasticsearch is not ready (${(err as Error).message}).\nStart it with "docker compose up -d" and load it with "npm run es-sync" (or "npm run full:es-sync").`);
  await pool.end();
  process.exit(1);
}

type Row = { term: string; hitsMysql: number; hitsEs: number; mysql: number; es: number; engine: number; same: boolean };
const rows: Row[] = [];
console.log('search                  hits MySQL   hits ES   MySQL ms   ES ms (engine)   same first page');
for (const q of TERMS) {
  const f = { q, after: 0, limit: LIMIT };
  const my: number[] = [];
  const el: number[] = [];
  const took: number[] = [];
  let firstMy: number[] = [];
  let firstEs: number[] = [];
  for (let i = 0; i < WARMUP + RUNS; i++) {
    const a = await time(() => searchMysql(f));
    const b = await time(() => searchElastic(f));
    if (i >= WARMUP) { my.push(a.ms); el.push(b.ms); took.push(b.value.engineMs); }
    firstMy = a.value.items.map((r) => r.id as number);
    firstEs = b.value.items.map((r) => r.id as number);
  }
  const row: Row = {
    term: q, hitsMysql: await countMysql(q), hitsEs: await countElastic(q),
    mysql: median(my), es: median(el), engine: median(took),
    same: firstMy.length === firstEs.length && firstMy.every((id, i) => id === firstEs[i]),
  };
  rows.push(row);
  console.log(`${q.padEnd(22)}${String(row.hitsMysql).padStart(11)}${String(row.hitsEs).padStart(10)}${ms(row.mysql).padStart(11)}${(ms(row.es) + ' (' + ms(row.engine) + ')').padStart(17)}   ${row.same ? 'yes' : 'NO'}`);
}

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../db/evidence/es');
await mkdir(dir, { recursive: true });
const file = path.join(dir, `compare-${config.db.database}.md`);
const [[{ n }]] = (await pool.query('SELECT COUNT(*) AS n FROM products')) as unknown as [[{ n: number }]];
await writeFile(file, [
  `# Search: MySQL FULLTEXT vs Elasticsearch on \`${config.db.database}\``,
  '',
  `- generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, ${Number(n).toLocaleString()} products in MySQL`,
  `- ${RUNS} timed runs per search and engine after ${WARMUP} warm-up runs; the table shows the **median** in ms`,
  `- first page of ${LIMIT} results, the same query shape as \`GET /api/catalog/search\``,
  '- **MySQL**: `MATCH(title) AGAINST (+word* ... IN BOOLEAN MODE)` on `ftx_products_title`, joined with `active_stores`',
  '- **Elasticsearch**: the query on index `mn-products` plus one primary-key read in MySQL for current price and stock (what the API does). "engine" is Elasticsearch\'s own `took` for the query alone',
  '- hits = all matching products (the page above shows the first 20)',
  '- reproduce: `' + (process.argv.includes('--full') ? 'npm run full:search-compare' : 'npm run search-compare') + '`',
  '',
  '| search | hits MySQL | hits ES | MySQL ms | Elasticsearch ms | ES engine ms | same first page |',
  '|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.term} | ${r.hitsMysql.toLocaleString()} | ${r.hitsEs.toLocaleString()} | ${ms(r.mysql)} | ${ms(r.es)} | ${ms(r.engine)} | ${r.same ? 'yes' : 'no'} |`),
  '',
  `Median over all searches: MySQL ${ms(median(rows.map((r) => r.mysql)))} ms, Elasticsearch ${ms(median(rows.map((r) => r.es)))} ms (query alone ${ms(median(rows.map((r) => r.engine)))} ms).`,
  '',
].join('\n'));
console.log(`\nSaved ${file}`);
await pool.end();
