import { Router } from 'express';
import { z } from 'zod';
import { pool, type Row } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';

// Section 2: store directory, catalogue and search. Public (visitors included) and read-only.
// Rules for every query here: stores are read through `active_stores` (suspended stores vanish),
// products need is_active = 1, and paging is keyset (id > :after), never OFFSET.
export const catalogRouter = Router();

const limit = z.coerce.number().int().min(1).max(100).default(20);
const after = z.coerce.number().int().min(0).default(0);
const category = z.string().trim().max(60).optional();
const text = z.string().trim().max(100).optional();

/** Fetch n + 1 rows: the extra one only tells us whether another page exists. */
function page(rows: Row[], n: number) {
  const more = rows.length > n;
  const items = more ? rows.slice(0, n) : rows;
  return { items, nextAfter: more ? (items[items.length - 1].id as number) : null };
}

/** %, _ and \ typed by the visitor are ordinary characters, not LIKE wildcards. */
const likeContains = (s: string) => `%${s.replace(/[%_\\]/g, '\\$&')}%`;

/**
 * "oak desk!" → "+oak* +desk*": every word required, matched as a word prefix.
 * Only letters and digits survive, so boolean-mode operators typed by the visitor have no effect.
 * Words under 3 characters are dropped (InnoDB's default innodb_ft_min_token_size is 3).
 */
function booleanQuery(q: string): string {
  const words = q.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((w) => w.length >= 3).map((w) => `+${w}*`).join(' ');
}

async function findStore(slug: string) {
  const [rows] = await pool.execute<Row[]>(
    'SELECT id, name, slug, currency FROM active_stores WHERE slug = ?', // uq_stores_slug
    [slug],
  );
  if (!rows.length) throw new HttpError(404, 'Store not found', 'not_found');
  return rows[0];
}

// ---------- Store directory ----------
const storeQuery = z.object({ q: text, after, limit });

catalogRouter.get('/stores', async (req, res) => {
  const f = storeQuery.parse(req.query);
  const where = ['id > ?'];
  const args: (string | number)[] = [f.after];
  if (f.q) { where.push('name LIKE ?'); args.push(likeContains(f.q)); } // about 200 stores: a scan is fine
  const [rows] = await pool.query<Row[]>(
    `SELECT id, name, slug, currency FROM active_stores
     WHERE ${where.join(' AND ')}
     ORDER BY id LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json(page(rows, f.limit));
});

// ---------- One store's products ----------
const productQuery = z.object({ category, q: text, after, limit });

catalogRouter.get('/stores/:slug/products', async (req, res) => {
  const f = productQuery.parse(req.query);
  const store = await findStore(String(req.params.slug));
  const where = ['store_id = ?', 'is_active = 1', 'id > ?'];
  const args: (string | number)[] = [store.id, f.after];
  if (f.category) { where.push('category = ?'); args.push(f.category); } // ix_products_store_category
  // The store index narrows to one store first, so this LIKE only filters that store's rows
  if (f.q) { where.push('title LIKE ?'); args.push(likeContains(f.q)); }
  const [rows] = await pool.query<Row[]>(
    `SELECT id, title, category, price, stock_qty AS stockQty FROM products
     WHERE ${where.join(' AND ')}
     ORDER BY id LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json({ store, ...page(rows, f.limit) });
});

// ---------- Categories (of one store with ?store=slug, otherwise of the whole marketplace) ----------
catalogRouter.get('/categories', async (req, res) => {
  const { store: slug } = z.object({ store: z.string().max(120).optional() }).parse(req.query);
  const [rows] = slug
    ? await pool.execute<Row[]>(
        // ix_products_store_category = (store_id, category, id): one store, already grouped by category
        `SELECT category, COUNT(*) AS products FROM products
         WHERE store_id = ? AND is_active = 1
         GROUP BY category ORDER BY category`,
        [(await findStore(slug)).id],
      )
    : await pool.query<Row[]>(
        // reads every product (about 12k rows); a candidate for the Redis cache later
        `SELECT p.category, COUNT(*) AS products
         FROM products p JOIN active_stores s ON s.id = p.store_id
         WHERE p.is_active = 1
         GROUP BY p.category ORDER BY p.category`,
      );
  res.json({ items: rows });
});

// ---------- Product details ----------
catalogRouter.get('/products/:id', async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const [rows] = await pool.execute<Row[]>(
    `SELECT p.id, p.sku, p.title, p.category, p.price, p.stock_qty AS stockQty,
            s.id AS storeId, s.name AS storeName, s.slug AS storeSlug, s.currency
     FROM products p JOIN active_stores s ON s.id = p.store_id
     WHERE p.id = ? AND p.is_active = 1`,
    [id],
  );
  if (!rows.length) throw new HttpError(404, 'Product not found', 'not_found');
  res.json({ product: rows[0] });
});

// ---------- Search across all stores ----------
const searchQuery = z.object({ q: z.string().trim().min(1).max(100), category, after, limit });

catalogRouter.get('/search', async (req, res) => {
  const f = searchQuery.parse(req.query);
  const match = booleanQuery(f.q);
  if (!match) throw new HttpError(400, 'Type at least 3 letters or digits', 'short_query');
  const where = ['MATCH(p.title) AGAINST (? IN BOOLEAN MODE)', 'p.is_active = 1', 'p.id > ?'];
  const args: (string | number)[] = [match, f.after];
  if (f.category) { where.push('p.category = ?'); args.push(f.category); }
  const [rows] = await pool.query<Row[]>(
    `SELECT p.id, p.title, p.category, p.price, p.stock_qty AS stockQty,
            s.name AS storeName, s.slug AS storeSlug, s.currency
     FROM products p JOIN active_stores s ON s.id = p.store_id   -- ftx_products_title
     WHERE ${where.join(' AND ')}
     ORDER BY p.id LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json(page(rows, f.limit));
});
