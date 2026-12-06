import { Router } from 'express';
import { z } from 'zod';
import { pool, type Db, type Result, type Row } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import { requireRole, tenantOf } from '../auth/middleware.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';

// Section 4 · Seller dashboard.
// Rule for every route in this file: the tenant comes from tenantOf(req.user) and is the FIRST
// condition of every WHERE clause (T03 rules 1 and 2). Ids from the URL or the body are only ever
// looked up together with that tenant, so changing an id in the request can't reach another
// merchant's store, product or order: it simply isn't found (404).
export const merchantRouter = Router();
merchantRouter.use(requireRole('merchant'));

const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const limit = z.coerce.number().int().min(1).max(100).default(20);
const money = z.union([z.string(), z.number()])
  .transform(String)
  .pipe(z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use a price like 19.99'));

/** n + 1 rows were fetched: return n and the keyset cursor for the next page. */
function page<T extends Row>(rows: T[], n: number) {
  const more = rows.length > n;
  const items = more ? rows.slice(0, n) : rows;
  return { items, nextAfter: more ? (items[items.length - 1].id as number) : null };
}

/** The store must belong to the signed-in merchant's tenant (fk_stores_tenant = (tenant_id, id)). */
async function ownStore(db: Db, tenantId: number, storeId: number, lock = '') {
  const [rows] = await db.execute<Row[]>(
    `SELECT id, name, slug, currency FROM stores WHERE tenant_id = ? AND id = ? ${lock}`,
    [tenantId, storeId],
  );
  if (!rows.length) throw new HttpError(404, 'Store not found', 'not_found');
  return rows[0];
}

// ---------- Stores ----------
merchantRouter.get('/stores', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const [rows] = await pool.execute<Row[]>(
    `SELECT s.id, s.name, s.slug, s.currency, s.created_at AS createdAt,
            COALESCE(m.status, 'active') AS status, m.reason
     FROM stores s
     LEFT JOIN store_moderation m ON m.store_id = s.id
     WHERE s.tenant_id = ?            -- fk_stores_tenant index
     ORDER BY s.id`,
    [tenantId],
  );
  const [tenant] = await pool.execute<Row[]>('SELECT id, name, plan, country_code AS countryCode FROM tenants WHERE id = ?', [tenantId]);
  res.json({ tenant: tenant[0], stores: rows });
});

const storeBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  currency: z.string().trim().regex(/^[a-z]{3}$/i, 'Use a 3-letter code like USD').transform((c) => c.toUpperCase()).optional(),
}).refine((b) => b.name !== undefined || b.currency !== undefined, 'Nothing to change');

merchantRouter.patch('/stores/:id', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const storeId = id.parse(req.params.id);
  const body = storeBody.parse(req.body ?? {});

  const store = await withTransaction(async (conn) => {
    const before = await ownStore(conn, tenantId, storeId, 'FOR UPDATE');
    await conn.execute(
      `UPDATE stores SET name = COALESCE(?, name), currency = COALESCE(?, currency)
       WHERE tenant_id = ? AND id = ?`,
      [body.name ?? null, body.currency ?? null, tenantId, storeId],
    );
    await audit(conn, {
      action: 'merchant.store.update', actorUserId: req.user!.id, tenantId, targetType: 'store', targetId: storeId,
      ip: req.ip, details: { from: { name: before.name, currency: before.currency }, to: body },
    });
    return ownStore(conn, tenantId, storeId);
  });
  res.json({ store });
});

// ---------- Products ----------
const productQuery = z.object({
  storeId: id,
  category: z.string().trim().min(1).max(60).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  after: id.optional(),
  limit,
});

const productColumns = `p.id, p.store_id AS storeId, p.sku, p.title, p.category, p.price,
                        p.stock_qty AS stockQty, p.is_active AS isActive, p.created_at AS createdAt`;

merchantRouter.get('/products', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const f = productQuery.parse(req.query);
  // ix_products_store = (store_id, id) and ix_products_store_category = (store_id, category, id), both
  // from 004: newest first is a backward range on the index, keyset paging (no OFFSET).
  const where = ['p.tenant_id = ?', 'p.store_id = ?'];
  const args: (string | number)[] = [tenantId, f.storeId];
  if (f.category) { where.push('p.category = ?'); args.push(f.category); }
  if (f.q) { where.push('(p.title LIKE ? OR p.sku LIKE ?)'); const like = `%${f.q.replace(/[%_\\]/g, '\\$&')}%`; args.push(like, like); }
  if (f.after) { where.push('p.id < ?'); args.push(f.after); }
  const [rows] = await pool.query<Row[]>(
    `SELECT ${productColumns} FROM products p WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json(page(rows, f.limit));
});

merchantRouter.get('/categories', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const storeId = id.parse(req.query.storeId);
  // Answered from ix_products_store_category: a loose index scan over (store_id, category)
  const [rows] = await pool.execute<Row[]>(
    `SELECT DISTINCT category FROM products WHERE tenant_id = ? AND store_id = ? ORDER BY category`,
    [tenantId, storeId],
  );
  res.json({ categories: rows.map((r) => r.category) });
});

const productFields = {
  sku: z.string().trim().min(1).max(40),
  title: z.string().trim().min(2).max(200),
  category: z.string().trim().min(1).max(60),
  price: money,
  isActive: z.boolean(),
};
const newProduct = z.object({
  storeId: z.number().int().positive(),
  ...productFields,
  stockQty: z.number().int().min(0).max(1_000_000).default(0),
  isActive: productFields.isActive.default(true),
});
const productPatch = z.object(productFields).partial()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to change');

async function readProduct(db: Db, tenantId: number, productId: number) {
  const [rows] = await db.execute<Row[]>(`SELECT ${productColumns} FROM products p WHERE p.tenant_id = ? AND p.id = ?`, [tenantId, productId]);
  if (!rows.length) throw new HttpError(404, 'Product not found', 'not_found');
  return rows[0];
}

merchantRouter.post('/products', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const b = newProduct.parse(req.body ?? {});
  const product = await withTransaction(async (conn) => {
    await ownStore(conn, tenantId, b.storeId, 'FOR SHARE');
    // UNIQUE (store_id, sku) in the kit schema rejects a repeated SKU → errno 1062 → 409
    const [r] = await conn.execute<Result>(
      `INSERT INTO products (tenant_id, store_id, sku, title, category, price, stock_qty, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [tenantId, b.storeId, b.sku, b.title, b.category, b.price, b.stockQty, b.isActive ? 1 : 0],
    );
    await audit(conn, {
      action: 'merchant.product.create', actorUserId: req.user!.id, tenantId, targetType: 'product',
      targetId: r.insertId, ip: req.ip, details: { storeId: b.storeId, sku: b.sku },
    });
    return readProduct(conn, tenantId, r.insertId);
  });
  res.status(201).json({ product });
});

merchantRouter.patch('/products/:id', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const productId = id.parse(req.params.id);
  const b = productPatch.parse(req.body ?? {});
  const sets: string[] = [];
  const args: (string | number)[] = [];
  if (b.sku !== undefined) { sets.push('sku = ?'); args.push(b.sku); }
  if (b.title !== undefined) { sets.push('title = ?'); args.push(b.title); }
  if (b.category !== undefined) { sets.push('category = ?'); args.push(b.category); }
  if (b.price !== undefined) { sets.push('price = ?'); args.push(b.price); }
  if (b.isActive !== undefined) { sets.push('is_active = ?'); args.push(b.isActive ? 1 : 0); }

  const product = await withTransaction(async (conn) => {
    const [r] = await conn.execute<Result>(
      `UPDATE products SET ${sets.join(', ')} WHERE tenant_id = ? AND id = ?`,
      [...args, tenantId, productId],
    );
    if (r.affectedRows === 0) throw new HttpError(404, 'Product not found', 'not_found');
    await audit(conn, {
      action: 'merchant.product.update', actorUserId: req.user!.id, tenantId, targetType: 'product',
      targetId: productId, ip: req.ip, details: b,
    });
    return readProduct(conn, tenantId, productId);
  });
  res.json({ product });
});

const stockBody = z.object({ delta: z.number().int().min(-1_000_000).max(1_000_000).refine((d) => d !== 0, 'delta must not be 0') });

merchantRouter.patch('/products/:id/stock', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const productId = id.parse(req.params.id);
  const { delta } = stockBody.parse(req.body ?? {});

  const product = await withTransaction(async (conn) => {
    // One atomic UPDATE (T04 "lost update"): the database adds the delta to the value it holds now,
    // so a checkout that sells units at the same moment is never overwritten. The guard keeps
    // stock from going below zero.
    const [r] = await conn.execute<Result>(
      `UPDATE products SET stock_qty = stock_qty + ?
       WHERE tenant_id = ? AND id = ? AND stock_qty + ? >= 0`,
      [delta, tenantId, productId, delta],
    );
    if (r.affectedRows === 0) {
      await readProduct(conn, tenantId, productId); // 404 if it isn't this merchant's product
      throw new HttpError(409, 'Stock cannot go below zero', 'insufficient_stock');
    }
    await audit(conn, {
      action: 'merchant.product.stock', actorUserId: req.user!.id, tenantId, targetType: 'product',
      targetId: productId, ip: req.ip, details: { delta },
    });
    return readProduct(conn, tenantId, productId);
  });
  res.json({ product });
});

// ---------- Orders ----------
const statuses = ['pending', 'paid', 'fulfilled', 'shipped', 'delivered', 'cancelled', 'refunded'] as const;
type Status = (typeof statuses)[number];

/** Allowed moves of an order's status. Finished orders (cancelled, refunded) can't move. */
const nextStatus: Record<Status, Status[]> = {
  pending: ['paid', 'cancelled'],
  paid: ['fulfilled', 'refunded'],
  fulfilled: ['shipped', 'refunded'],
  shipped: ['delivered'],
  delivered: ['refunded'],
  cancelled: [],
  refunded: [],
};

const orderQuery = z.object({
  storeId: id,
  status: z.enum(statuses).optional(),
  after: id.optional(),
  limit,
});

merchantRouter.get('/orders', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const f = orderQuery.parse(req.query);
  // With a status: ix_orders_store_status = (store_id, status, id) from 006.
  // Without: ix_orders_store = (store_id, id), also from 006. Either way newest-first is a backward index range
  // that stops after limit + 1 rows, even in store 1 with 144k orders.
  const where = ['o.tenant_id = ?', 'o.store_id = ?'];
  const args: (string | number)[] = [tenantId, f.storeId];
  if (f.status) { where.push('o.status = ?'); args.push(f.status); }
  if (f.after) { where.push('o.id < ?'); args.push(f.after); }
  const [rows] = await pool.query<Row[]>(
    `SELECT o.id, o.order_number AS orderNumber, o.status, o.channel, o.currency, o.total,
            o.item_count AS itemCount, o.shipping_country AS shippingCountry, o.created_at AS createdAt,
            CONCAT(c.first_name, ' ', c.last_name) AS customerName
     FROM orders o
     JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
     WHERE ${where.join(' AND ')}
     ORDER BY o.id DESC LIMIT ?`,
    [...args, f.limit + 1],
  );
  res.json(page(rows, f.limit));
});

merchantRouter.get('/orders/:id', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const orderId = id.parse(req.params.id);
  const order = await withTransaction(async (conn) => {
    const [[order]] = await conn.execute<Row[]>(
      `SELECT o.id, o.store_id AS storeId, o.order_number AS orderNumber, o.status, o.channel, o.currency,
              o.subtotal, o.shipping_fee AS shippingFee, o.discount, o.total, o.item_count AS itemCount,
              o.shipping_city AS shippingCity, o.shipping_country AS shippingCountry,
              o.created_at AS createdAt, o.updated_at AS updatedAt,
              CONCAT(c.first_name, ' ', c.last_name) AS customerName, c.email AS customerEmail
       FROM orders o JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
       WHERE o.tenant_id = ? AND o.id = ?`,
      [tenantId, orderId],
    );
    if (!order) throw new HttpError(404, 'Order not found', 'not_found');
    const [items] = await conn.execute<Row[]>(
      `SELECT i.id, i.product_id AS productId, p.sku, p.title, i.quantity, i.unit_price AS unitPrice, i.line_total AS lineTotal
       FROM order_items i JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
       WHERE i.tenant_id = ? AND i.order_id = ? ORDER BY i.id`,
      [tenantId, orderId],
    );
    const [payments] = await conn.execute<Row[]>(
      `SELECT id, provider, status, amount, currency, created_at AS createdAt
       FROM payments WHERE tenant_id = ? AND order_id = ? ORDER BY id`,
      [tenantId, orderId],
    );
    return { ...order, items, payments, nextStatuses: nextStatus[order.status as Status] };
  }, { isolation: 'REPEATABLE READ' });
  res.json({ order });
});

const statusBody = z.object({ status: z.enum(statuses) });

merchantRouter.patch('/orders/:id/status', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const orderId = id.parse(req.params.id);
  const { status } = statusBody.parse(req.body ?? {});

  const order = await withTransaction(async (conn) => {
    // FOR UPDATE takes the order row's X lock first (T05): two staff clicking "ship" and "cancel"
    // at the same time are serialized, and the second one sees the status the first one wrote.
    const [[order]] = await conn.execute<Row[]>(
      `SELECT id, status, total, currency FROM orders WHERE tenant_id = ? AND id = ? FOR UPDATE`,
      [tenantId, orderId],
    );
    if (!order) throw new HttpError(404, 'Order not found', 'not_found');
    const from = order.status as Status;
    if (!nextStatus[from].includes(status)) {
      throw new HttpError(409, `An order that is ${from} can't become ${status}`, 'invalid_transition');
    }

    if (status === 'cancelled') {
      // Put the units back. Lock order is always: order row → products in ascending id, the same
      // product order checkout uses, so a cancel and a checkout can't deadlock on two products.
      const [lines] = await conn.execute<Row[]>(
        `SELECT product_id, SUM(quantity) AS quantity FROM order_items
         WHERE tenant_id = ? AND order_id = ? GROUP BY product_id ORDER BY product_id`,
        [tenantId, orderId],
      );
      for (const line of lines) {
        await conn.execute('UPDATE products SET stock_qty = stock_qty + ? WHERE tenant_id = ? AND id = ?',
          [line.quantity, tenantId, line.product_id]);
      }
      await conn.execute(`UPDATE payments SET status = 'failed' WHERE tenant_id = ? AND order_id = ? AND status = 'authorized'`,
        [tenantId, orderId]);
    }
    if (status === 'paid') {
      // Cash on delivery / card authorization becomes a captured payment
      await conn.execute(`UPDATE payments SET status = 'captured' WHERE tenant_id = ? AND order_id = ? AND status = 'authorized'`,
        [tenantId, orderId]);
    }
    if (status === 'refunded') {
      // Like the kit's data: the captured payment stays, and a 'refunded' payment row records the refund
      const [[captured]] = await conn.execute<Row[]>(
        `SELECT provider FROM payments WHERE tenant_id = ? AND order_id = ? AND status = 'captured' ORDER BY id DESC LIMIT 1`,
        [tenantId, orderId],
      );
      await conn.execute(
        `INSERT INTO payments (tenant_id, order_id, provider, status, amount, currency, created_at)
         VALUES (?, ?, ?, 'refunded', ?, ?, UTC_TIMESTAMP())`,
        [tenantId, orderId, captured?.provider ?? 'cod', order.total, order.currency],
      );
    }

    await conn.execute('UPDATE orders SET status = ?, updated_at = UTC_TIMESTAMP() WHERE tenant_id = ? AND id = ?',
      [status, tenantId, orderId]);
    await audit(conn, {
      action: 'merchant.order.status', actorUserId: req.user!.id, tenantId, targetType: 'order',
      targetId: orderId, ip: req.ip, details: { from, to: status },
    });
    return { id: orderId, status, nextStatuses: nextStatus[status] };
  });
  res.json({ order });
});

// ---------- Sales summary ----------
const salesQuery = z.object({
  storeId: id,
  days: z.coerce.number().int().min(1).max(90).default(30),
  // Optional last day of the window (YYYY-MM-DD). Defaults to today. The kit's data stops on
  // 2026-09-13, so the dashboard lets the seller look at any period, not only "now".
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const counted = `o.status NOT IN ('cancelled', 'refunded')`;

merchantRouter.get('/sales', async (req, res) => {
  const tenantId = tenantOf(req.user);
  const f = salesQuery.parse(req.query);
  const store = await ownStore(pool, tenantId, f.storeId);

  // (to - days, to]: "to" is the end of the chosen day in UTC, or now
  const to = f.to ? new Date(`${f.to}T23:59:59.999Z`) : new Date();
  if (Number.isNaN(to.getTime())) throw new HttpError(400, 'Invalid date', 'validation_error');
  const from = new Date(to.getTime() - f.days * 86_400_000);

  // The store's newest order, so the page can offer "jump to the latest sales". With
  // ix_orders_store_created this is one dive to the end of the store's (store_id, created_at) range.
  const [[last]] = await pool.execute<Row[]>(
    `SELECT o.created_at FROM orders o WHERE o.tenant_id = ? AND o.store_id = ? ORDER BY o.created_at DESC LIMIT 1`,
    [tenantId, f.storeId],
  );

  // Every query below reads only the window: a range on (store_id, created_at) instead of all of the
  // store's orders (ix_orders_store). See db/explain/section4.sql for before/after.
  const window = 'o.tenant_id = ? AND o.store_id = ? AND o.created_at > ? AND o.created_at <= ?';
  const args = [tenantId, f.storeId, from, to];

  const [[byStatus], [daily], [top]] = await Promise.all([
    pool.query<Row[]>(
      `SELECT o.status, COUNT(*) AS orders, SUM(o.total) AS revenue
       FROM orders o WHERE ${window} GROUP BY o.status ORDER BY orders DESC`, args),
    pool.query<Row[]>(
      `SELECT DATE_FORMAT(o.created_at, '%Y-%m-%d') AS day, COUNT(*) AS orders, SUM(o.total) AS revenue
       FROM orders o WHERE ${window} AND ${counted} GROUP BY day ORDER BY day`, args),
    pool.query<Row[]>(
      `SELECT i.product_id AS productId, p.title, SUM(i.quantity) AS units, SUM(i.line_total) AS revenue
       FROM orders o
       JOIN order_items i ON i.order_id = o.id AND i.tenant_id = o.tenant_id
       JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
       WHERE ${window} AND ${counted}
       GROUP BY i.product_id, p.title ORDER BY revenue DESC LIMIT 5`, args),
  ]);

  // Totals are summed in integer cents (DECIMAL comes back as a string), never as floats
  const cents = (s: string | null) => (s ? BigInt(s.replace('.', '')) : 0n);
  const fmt = (c: bigint) => { const d = c.toString().padStart(3, '0'); return `${d.slice(0, -2)}.${d.slice(-2)}`; };
  let orders = 0;
  let revenue = 0n;
  for (const d of daily) { orders += Number(d.orders); revenue += cents(d.revenue); }

  res.json({
    store, days: f.days, from, to, lastOrderAt: last?.created_at ?? null,
    totals: { orders, revenue: fmt(revenue), averageOrder: orders ? fmt(revenue / BigInt(orders)) : '0.00' },
    byStatus, daily, topProducts: top,
  });
});
