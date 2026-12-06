import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth/middleware.js';
import { pool, type Row } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import { HttpError } from '../lib/errors.js';
import { insufficientStock, lockCart, maxQuantity, pathId, positiveId, quantityField, readCart } from '../services/cart.js';

export const cartRouter = Router();
cartRouter.use(requireRole('customer'));

cartRouter.get('/', async (req, res) => {
  res.json({ items: await readCart(pool, req.user!.id) });
});

const itemInput = z.object({ productId: positiveId, quantity: quantityField });

async function saveItem(userId: number, productId: number, quantity: number, add: boolean) {
  return withTransaction(async (conn) => {
    await lockCart(conn, userId);
    const [rows] = await conn.execute<Row[]>(
      `SELECT p.title, p.store_id, p.tenant_id, p.stock_qty, p.is_active, s.id AS active_store,
              c.quantity
       FROM products p
       LEFT JOIN active_stores s ON s.id = p.store_id AND s.tenant_id = p.tenant_id
       LEFT JOIN cart_items c ON c.product_id = p.id AND c.user_id = ?
       WHERE p.id = ?`,
      [userId, productId],
    );
    const product = rows[0];
    if (!product || (!add && product.quantity === null)) {
      throw new HttpError(404, add ? 'Product not found' : 'Cart item not found', 'not_found');
    }
    if (!product.active_store || !product.is_active) {
      throw new HttpError(409, `${product.title} is unavailable`, 'product_unavailable');
    }
    const desired = add ? quantity + (product.quantity ?? 0) : quantity;
    if (desired > product.stock_qty) throw insufficientStock(product.title);
    if (desired > maxQuantity) throw new HttpError(409, 'Quantity exceeds the order limit', 'quantity_limit');

    await conn.execute(
      `INSERT INTO cart_items (user_id, store_id, tenant_id, product_id, quantity)
       VALUES (?, ?, ?, ?, ?) AS item ON DUPLICATE KEY UPDATE quantity = item.quantity`,
      [userId, product.store_id, product.tenant_id, productId, desired],
    );
    return { productId, quantity: desired };
  });
}

cartRouter.post('/items', async (req, res) => {
  const { productId, quantity } = itemInput.parse(req.body);
  res.json(await saveItem(req.user!.id, productId, quantity, true));
});

cartRouter.patch('/items/:productId', async (req, res) => {
  const productId = pathId.parse(req.params.productId);
  const { quantity } = itemInput.pick({ quantity: true }).parse(req.body);
  res.json(await saveItem(req.user!.id, productId, quantity, false));
});

cartRouter.delete('/items/:productId', async (req, res) => {
  const userId = req.user!.id;
  const productId = pathId.parse(req.params.productId);
  await withTransaction(async (conn) => {
    await lockCart(conn, userId);
    await conn.execute('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?', [userId, productId]);
  });
  res.sendStatus(204);
});
