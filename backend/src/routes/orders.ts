import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth/middleware.js';
import { pool, type Result, type Row } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import { HttpError } from '../lib/errors.js';
import { insufficientStock, lockCart, maxQuantity, pathId, readCart, type CartItem } from '../services/cart.js';
import { customerIdInStore } from '../services/customerLinks.js';

export const ordersRouter = Router();
ordersRouter.use(requireRole('customer'));

const shippingInput = z.object({
  shippingCountry: z.string().trim().regex(/^[a-z]{2}$/i).transform((value) => value.toUpperCase()).optional(),
  shippingCity: z.string().trim().min(1).max(80).optional(),
});

const cents = (price: string) => BigInt(price.replace('.', ''));
const decimal = (amount: bigint) => {
  const digits = amount.toString().padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
};

ordersRouter.post('/checkout', async (req, res) => {
  const shipping = shippingInput.parse(req.body ?? {});
  const userId = req.user!.id;

  const orders = await withTransaction(async (conn) => {
    const accountCountry = await lockCart(conn, userId);
    const country = shipping.shippingCountry ?? accountCountry;
    const items = await readCart(conn, userId);
    if (!items.length) throw new HttpError(409, 'Your cart is empty', 'empty_cart');

    const stores = new Map<number, { items: CartItem[]; itemCount: number; subtotal: bigint }>();
    // readCart returns items in global product-ID order, even across stores.
    for (const item of items) {
      if (!item.available) throw new HttpError(409, `${item.title} is unavailable`, 'product_unavailable');
      const scope = [item.tenantId, item.storeId, item.productId];
      const [stock] = await conn.execute<Result>(
        `UPDATE products SET stock_qty = stock_qty - ?
         WHERE tenant_id = ? AND store_id = ? AND id = ? AND is_active = 1 AND stock_qty >= ?`,
        [item.quantity, ...scope, item.quantity],
      );
      if (stock.affectedRows !== 1) throw insufficientStock(item.title);

      // The successful UPDATE holds the product lock while we read the current price.
      const [[product]] = await conn.execute<Row[]>(
        `SELECT p.price, s.currency FROM products p
         JOIN active_stores s ON s.tenant_id = p.tenant_id AND s.id = p.store_id
         WHERE p.tenant_id = ? AND p.store_id = ? AND p.id = ?`,
        scope,
      );
      if (!product) throw new HttpError(409, `${item.storeName} is unavailable`, 'product_unavailable');
      item.price = product.price;
      item.currency = product.currency;

      const group = stores.get(item.storeId) ?? { items: [], itemCount: 0, subtotal: 0n };
      group.items.push(item);
      group.itemCount += item.quantity;
      const price = cents(item.price);
      group.subtotal += price * BigInt(item.quantity);
      if (group.itemCount > maxQuantity || price < 0n || group.subtotal > 999_999_999_999n) {
        throw new HttpError(409, `Order for ${item.storeName} exceeds the supported limits`, 'order_limit');
      }
      stores.set(item.storeId, group);
    }

    const placed = [];
    for (const storeId of [...stores.keys()].sort((a, b) => a - b)) {
      const { items: lines, itemCount, subtotal } = stores.get(storeId)!;
      const { tenantId, currency } = lines[0];
      const customerId = await customerIdInStore(conn, userId, storeId);
      const total = decimal(subtotal);
      const [order] = await conn.execute<Result>(
        `INSERT INTO orders (tenant_id, store_id, customer_id, order_number, status, channel, currency,
                             subtotal, shipping_fee, discount, total, item_count, shipping_city,
                             shipping_country, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', 'web', ?, ?, 0, 0, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
        // order_number is UNIQUE (migration 007) and the real number needs the new id, so the row is
        // inserted with a unique placeholder and renamed below in the same transaction. A shared
        // placeholder such as '' would make concurrent checkouts wait on each other's unique check.
        [tenantId, storeId, customerId, `tmp-${randomUUID().replaceAll('-', '').slice(0, 20)}`,
          currency, total, total, itemCount, shipping.shippingCity ?? null, country],
      );
      const orderNumber = `MN-${order.insertId}`;
      await conn.execute('UPDATE orders SET order_number = ? WHERE tenant_id = ? AND id = ?',
        [orderNumber, tenantId, order.insertId]);

      for (const line of lines) {
        await conn.execute(
          `INSERT INTO order_items (tenant_id, order_id, product_id, quantity, unit_price, line_total)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [tenantId, order.insertId, line.productId, line.quantity, line.price, decimal(cents(line.price) * BigInt(line.quantity))],
        );
      }
      // COD uses the kit's authorized status to record the amount due on delivery.
      await conn.execute(
        `INSERT INTO payments (tenant_id, order_id, provider, status, amount, currency, created_at)
         VALUES (?, ?, 'cod', 'authorized', ?, ?, UTC_TIMESTAMP())`,
        [tenantId, order.insertId, total, currency],
      );
      placed.push({ id: order.insertId, orderNumber, storeId, total, currency });
    }

    await conn.execute('DELETE FROM cart_items WHERE user_id = ?', [userId]);
    return placed;
  }, { isolation: 'READ COMMITTED' });

  res.status(201).json({ orders });
});

const listInput = z.object({
  after: pathId.optional(),
  limit: pathId.pipe(z.number().max(100)).optional(),
});

const orderSummary = `o.id, o.order_number AS orderNumber, o.status, o.currency, o.total,
                      o.item_count AS itemCount, o.created_at AS createdAt, s.name AS storeName`;
const ownedOrders = `FROM customer_links c
                     JOIN orders o ON o.customer_id = c.customer_id AND o.tenant_id = c.tenant_id AND o.store_id = c.store_id
                                  -- only orders placed through this account: a store may already have a
                                  -- customer row with the same email from the kit's data
                                  AND o.created_at >= c.created_at
                     JOIN stores s ON s.id = o.store_id AND s.tenant_id = o.tenant_id`;

ordersRouter.get('/', async (req, res) => {
  const { after, limit = 20 } = listInput.parse(req.query);
  const args = after === undefined ? [req.user!.id, limit + 1] : [req.user!.id, after, limit + 1];
  const [rows] = await pool.execute<Row[]>(
    `SELECT ${orderSummary} ${ownedOrders}
     WHERE c.user_id = ? ${after === undefined ? '' : 'AND o.id < ?'}
     ORDER BY o.id DESC LIMIT ?`,
    args,
  );
  const items = rows.slice(0, limit);
  res.json({ items, nextAfter: rows.length > limit ? items[items.length - 1].id : null });
});

ordersRouter.get('/:id', async (req, res) => {
  const id = pathId.parse(req.params.id);
  const order = await withTransaction(async (conn) => {
    const [[order]] = await conn.execute<Row[]>(
      `SELECT ${orderSummary}, o.tenant_id, o.shipping_country AS shippingCountry,
              o.shipping_city AS shippingCity, o.subtotal, o.shipping_fee AS shippingFee,
              o.discount, o.updated_at AS updatedAt
       ${ownedOrders} WHERE c.user_id = ? AND o.id = ?`,
      [req.user!.id, id],
    );
    if (!order) throw new HttpError(404, 'Order not found', 'not_found');
    const { tenant_id: tenantId, ...summary } = order;
    const [items] = await conn.execute<Row[]>(
      `SELECT i.id, i.product_id AS productId, p.title, i.quantity, i.unit_price AS unitPrice, i.line_total AS lineTotal
       FROM order_items i JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
       WHERE i.tenant_id = ? AND i.order_id = ? ORDER BY i.id`,
      [tenantId, id],
    );
    const [payments] = await conn.execute<Row[]>(
      `SELECT id, provider, status, amount, currency FROM payments
       WHERE tenant_id = ? AND order_id = ? ORDER BY id`,
      [tenantId, id],
    );
    return { ...summary, items, payments };
  }, { isolation: 'REPEATABLE READ' });
  res.json({ order });
});
