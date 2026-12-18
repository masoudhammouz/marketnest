// Copies the active products of active stores from MySQL into Elasticsearch (bonus: faster search).
//   npm run es-sync            database from backend/.env      (the Azure / lab data)
//   npm run full:es-sync       database from backend/.env.full (shopdb_full on the demo laptop)
// Options:  --batch=2000   documents per bulk request
// Env:      ES_URL (default http://localhost:9200), ES_PRODUCTS_INDEX (alias, default mn-products)
//
// Every run builds a NEW index (mn-products-<time>), fills it with the bulk API, checks the document
// count against MySQL, and only then moves the alias `mn-products` to it and deletes the old index.
// Searches keep working on the old index the whole time, and a failed run changes nothing.
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { es } from '../src/lib/elastic.js';

const alias = config.search.index;
const batchArg = process.argv.find((a) => a.startsWith('--batch='));
const BATCH = Math.max(100, Number(batchArg?.split('=')[1] ?? 2000));
const LONG = 120_000; // ms: bulk and refresh calls may take a while on a small laptop

const indexBody = {
  settings: {
    number_of_shards: 1,
    number_of_replicas: 0, // one node: a replica could never be assigned
    refresh_interval: '-1', // no refresh while loading; set back to 1s at the end
    analysis: {
      tokenizer: {
        // "cotton" is also indexed as "co", "cot", "cott", ... so a search for "cott" finds it (word-prefix search)
        title_edge: { type: 'edge_ngram', min_gram: 2, max_gram: 15, token_chars: ['letter', 'digit'] },
      },
      analyzer: {
        // lowercase and accent-insensitive, like MySQL's utf8mb4_0900_ai_ci
        title_std: { type: 'custom', tokenizer: 'standard', filter: ['lowercase', 'asciifolding'] },
        title_prefix: { type: 'custom', tokenizer: 'title_edge', filter: ['lowercase', 'asciifolding'] },
      },
    },
  },
  mappings: {
    dynamic: 'strict',
    _meta: { source: 'MySQL products x active_stores', database: config.db.database },
    properties: {
      id: { type: 'long' },
      title: {
        type: 'text',
        analyzer: 'title_std',
        fields: {
          keyword: { type: 'keyword', ignore_above: 256 },
          prefix: { type: 'text', analyzer: 'title_prefix', search_analyzer: 'title_std' },
        },
      },
      category: { type: 'keyword' },
      price: { type: 'scaled_float', scaling_factor: 100 },
      stock_qty: { type: 'integer' },
      store_id: { type: 'integer' },
      store_name: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      store_slug: { type: 'keyword' },
      currency: { type: 'keyword' },
      created_at: { type: 'date' },
    },
  },
};

async function bulk(docs: Record<string, unknown>[]) {
  const ndjson = docs.map((d) => `{"index":{"_index":"${newIndex}","_id":"${d.id}"}}\n${JSON.stringify(d)}\n`).join('');
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await es<{ errors: boolean; items: { index: { status: number; error?: unknown } }[] }>(
        '/_bulk', { ndjson, timeoutMs: LONG });
      if (!res.errors) return;
      const bad = res.items.filter((i) => i.index.error).slice(0, 3).map((i) => JSON.stringify(i.index.error));
      throw new Error(`bulk request had errors, for example: ${bad.join(' | ')}`);
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 429 && attempt < 4) { // Elasticsearch is busy: wait and send the same batch again
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        continue;
      }
      throw err;
    }
  }
}

const newIndex = `${alias}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
const started = performance.now();

try {
  await es('/_cluster/health?wait_for_status=yellow&timeout=20s', { timeoutMs: 25_000 });
} catch (err) {
  console.error(`Elasticsearch is not answering on ${config.search.esUrl} (${(err as Error).message}).\nStart it with:  docker compose up -d`);
  process.exit(1);
}

// an index named exactly like the alias would block the alias switch
const named = await fetch(`${config.search.esUrl}/${alias}`, { method: 'HEAD' });
const aliasInfo = await fetch(`${config.search.esUrl}/_alias/${alias}`);
if (named.ok && !aliasInfo.ok) {
  console.error(`An index called "${alias}" already exists (not an alias). Delete it first:  curl -X DELETE ${config.search.esUrl}/${alias}`);
  process.exit(1);
}
const oldIndices = aliasInfo.ok ? Object.keys((await aliasInfo.json()) as object) : [];

// timezone 'Z': DATETIME columns hold UTC, so created_at reaches Elasticsearch unshifted (same setting as db/pool.ts)
const db = await mysql.createConnection({ ...config.db, timezone: 'Z', supportBigNumbers: true, bigNumberStrings: false });
let loaded = 0;
let created = false;
try {
  const [[total]] = await db.query<mysql.RowDataPacket[]>(
    'SELECT COUNT(*) AS n FROM products p JOIN active_stores s ON s.id = p.store_id WHERE p.is_active = 1');
  console.log(`MySQL ${config.db.database}: ${Number(total.n).toLocaleString()} active products of active stores -> ${newIndex}`);

  await es(`/${newIndex}`, { method: 'PUT', body: indexBody });
  created = true;

  // keyset batches (id > last id), like every list in the app: no OFFSET, constant cost per batch
  let after = 0;
  for (;;) {
    const [rows] = await db.query<mysql.RowDataPacket[]>(
      `SELECT p.id, p.title, p.category, p.price, p.stock_qty, p.store_id, p.created_at,
              s.name AS store_name, s.slug AS store_slug, s.currency
       FROM products p JOIN active_stores s ON s.id = p.store_id
       WHERE p.is_active = 1 AND p.id > ?
       ORDER BY p.id LIMIT ?`,
      [after, BATCH],
    );
    if (!rows.length) break;
    await bulk(rows.map((r) => ({ ...r, price: Number(r.price), created_at: new Date(r.created_at).toISOString() })));
    after = rows[rows.length - 1].id;
    loaded += rows.length;
    process.stdout.write(`\r  ${loaded.toLocaleString()} / ${Number(total.n).toLocaleString()} documents`);
  }
  process.stdout.write('\n');

  await es(`/${newIndex}/_settings`, { method: 'PUT', body: { index: { refresh_interval: '1s' } } });
  await es(`/${newIndex}/_refresh`, { method: 'POST', timeoutMs: LONG });
  const { count } = await es<{ count: number }>(`/${newIndex}/_count`);
  if (count !== loaded) throw new Error(`the index holds ${count} documents but ${loaded} were sent`);

  // switch the alias in one atomic request, then drop the old index
  await es('/_aliases', {
    body: { actions: [...oldIndices.map((index) => ({ remove: { index, alias } })), { add: { index: newIndex, alias } }] },
  });
  for (const index of oldIndices) await es(`/${index}`, { method: 'DELETE' });

  const secs = (performance.now() - started) / 1000;
  console.log(`Done: ${count.toLocaleString()} documents in ${secs.toFixed(1)} s (${Math.round(count / secs).toLocaleString()} docs/s).`);
  console.log(`Alias ${alias} -> ${newIndex}${oldIndices.length ? ` (removed ${oldIndices.join(', ')})` : ''}`);
} catch (err) {
  console.error(`\nes-sync failed: ${(err as Error).message}`);
  if (created) await es(`/${newIndex}`, { method: 'DELETE' }).catch(() => undefined); // leave the live index untouched
  process.exitCode = 1;
} finally {
  await db.end();
}
