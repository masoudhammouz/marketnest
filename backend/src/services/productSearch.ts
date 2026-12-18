import { config } from '../config.js';
import { pool, type Row } from '../db/pool.js';
import { es } from '../lib/elastic.js';

// Marketplace product search, two engines with the same input and the same output:
//   searchMysql    FULLTEXT index ftx_products_title (migration 004)
//   searchElastic  Elasticsearch index `mn-products` (filled by `npm run es-sync`)
// Both: every word must match (as a word beginning), active products of active stores only,
// keyset paging by id (id > :after, ordered by id), words under 3 characters are ignored.

export interface SearchParams {
  q: string;
  category?: string;
  after: number;
  limit: number;
}
export interface SearchPage {
  items: Row[];
  nextAfter: number | null;
}

/** The words that count: letters and digits only, 3+ characters (InnoDB's innodb_ft_min_token_size is 3). */
export function searchWords(q: string): string[] {
  return (q.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3);
}

/** Fetch n + 1 rows: the extra one only tells us whether another page exists. */
function page(rows: Row[], n: number): SearchPage {
  const more = rows.length > n;
  const items = more ? rows.slice(0, n) : rows;
  return { items, nextAfter: more ? (items[items.length - 1].id as number) : null };
}

// ---------------------------------------------------------------- MySQL

/** "oak desk" → "+oak* +desk*". Only letters and digits survive, so typed boolean operators have no effect. */
const booleanQuery = (q: string) => searchWords(q).map((w) => `+${w}*`).join(' ');

export async function searchMysql(f: SearchParams): Promise<SearchPage> {
  const where = ['MATCH(p.title) AGAINST (? IN BOOLEAN MODE)', 'p.is_active = 1', 'p.id > ?'];
  const args: (string | number)[] = [booleanQuery(f.q), f.after];
  if (f.category) { where.push('p.category = ?'); args.push(f.category); }
  const [rows] = await pool.query<Row[]>(
    `SELECT p.id, p.title, p.category, p.price, p.stock_qty AS stockQty,
            s.name AS storeName, s.slug AS storeSlug, s.currency
     FROM products p JOIN active_stores s ON s.id = p.store_id   -- ftx_products_title
     WHERE ${where.join(' AND ')}
     ORDER BY p.id LIMIT ?`,
    [...args, f.limit + 1],
  );
  return page(rows, f.limit);
}

/** How many products match in total (for the comparison script; the API does not count). */
export async function countMysql(q: string, category?: string): Promise<number> {
  const where = ['MATCH(p.title) AGAINST (? IN BOOLEAN MODE)', 'p.is_active = 1'];
  const args: string[] = [booleanQuery(q)];
  if (category) { where.push('p.category = ?'); args.push(category); }
  const [rows] = await pool.query<Row[]>(
    `SELECT COUNT(*) AS n FROM products p JOIN active_stores s ON s.id = p.store_id WHERE ${where.join(' AND ')}`, args);
  return Number(rows[0].n);
}

// ---------------------------------------------------------------- Elasticsearch

/** Every word is a `must` clause: it has to match the whole word (title) or its beginning (title.prefix). */
function esFilters(q: string, category?: string, after = 0) {
  return {
    bool: {
      must: searchWords(q).map((w) => ({ multi_match: { query: w, fields: ['title', 'title.prefix'] } })),
      filter: [
        { range: { id: { gt: after } } },
        ...(category ? [{ term: { category } }] : []),
      ],
    },
  };
}

export const esSearchBody = (f: SearchParams) => ({
  query: esFilters(f.q, f.category, f.after),
  sort: [{ id: 'asc' }],
  size: f.limit + 1,
  _source: ['id'],
  track_total_hits: false,
});

/** Products by primary key from MySQL: price, stock and visibility are always current, never a stale copy. */
async function hydrate(ids: number[]): Promise<Row[]> {
  if (!ids.length) return [];
  const [rows] = await pool.query<Row[]>(
    `SELECT p.id, p.title, p.category, p.price, p.stock_qty AS stockQty,
            s.name AS storeName, s.slug AS storeSlug, s.currency
     FROM products p JOIN active_stores s ON s.id = p.store_id
     WHERE p.id IN (?) AND p.is_active = 1
     ORDER BY p.id`,
    [ids],
  );
  return rows;
}

/**
 * Elasticsearch finds the matching product ids (sorted by id, so paging is the same keyset as in MySQL);
 * one primary-key query then reads the rows. A product deactivated or a store suspended after the last
 * es-sync simply drops out of the page instead of being shown.
 */
export async function searchElastic(f: SearchParams): Promise<SearchPage & { engineMs: number }> {
  const res = await es<{ took: number; hits: { hits: { _source: { id: number } }[] } }>(
    `/${config.search.index}/_search`, { body: esSearchBody(f) });
  const ids = res.hits.hits.map((h) => Number(h._source.id));
  const more = ids.length > f.limit;
  const window = more ? ids.slice(0, f.limit) : ids;
  return { items: await hydrate(window), nextAfter: more ? window[window.length - 1] : null, engineMs: res.took };
}

export async function countElastic(q: string, category?: string): Promise<number> {
  const res = await es<{ count: number }>(`/${config.search.index}/_count`, { body: { query: esFilters(q, category) } });
  return res.count;
}

// ---------------------------------------------------------------- what the API uses

let lastWarning = 0;

/** SEARCH_ENGINE=es → Elasticsearch, and MySQL when Elasticsearch is down, slow or has no index yet. */
export async function search(f: SearchParams): Promise<SearchPage & { engine: 'es' | 'mysql' }> {
  if (config.search.engine === 'es') {
    try {
      const { items, nextAfter } = await searchElastic(f);
      return { items, nextAfter, engine: 'es' };
    } catch (err) {
      if (Date.now() - lastWarning > 30_000) { // one line per 30 s, not one per request
        lastWarning = Date.now();
        console.warn(`Elasticsearch search failed, using MySQL instead: ${(err as Error).message}`);
      }
    }
  }
  return { ...(await searchMysql(f)), engine: 'mysql' };
}
