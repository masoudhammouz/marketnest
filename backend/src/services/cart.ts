import type { PoolConnection } from 'mysql2/promise';
import { z } from 'zod';
import type { Db, Row } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';

export const positiveId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const pathId = z.string().regex(/^\d+$/).transform(Number).pipe(positiveId);
export const maxQuantity = 65_535; // SMALLINT UNSIGNED on order_items and orders
export const quantityField = z.number().int().min(1).max(maxQuantity);

export async function lockCart(conn: PoolConnection, userId: number): Promise<string> {
  // Cart writes and checkout take the same lock, including when the cart is empty.
  const [rows] = await conn.execute<Row[]>('SELECT country_code FROM app_users WHERE id = ? FOR UPDATE', [userId]);
  if (!rows.length) throw new HttpError(401, 'Please sign in', 'unauthenticated');
  return rows[0].country_code;
}

export interface CartItem extends Row {
  productId: number;
  storeId: number;
  storeName: string;
  tenantId: number;
  currency: string;
  title: string;
  price: string;
  stockQty: number;
  quantity: number;
  available: number;
}

export async function readCart(db: Db, userId: number) {
  const [items] = await db.execute<CartItem[]>(
    `SELECT c.product_id AS productId, c.store_id AS storeId, c.tenant_id AS tenantId,
            s.name AS storeName, s.currency, p.title, p.price, p.stock_qty AS stockQty, c.quantity,
            p.price * c.quantity AS lineTotal,
            (a.id IS NOT NULL AND p.is_active = 1) AS available
     FROM cart_items c
     JOIN products p ON p.id = c.product_id AND p.tenant_id = c.tenant_id AND p.store_id = c.store_id
     JOIN stores s ON s.id = c.store_id AND s.tenant_id = c.tenant_id
     LEFT JOIN active_stores a ON a.id = s.id
     WHERE c.user_id = ? ORDER BY c.product_id`,
    [userId],
  );
  return items;
}

export function insufficientStock(title: string) {
  return new HttpError(409, `Insufficient stock for ${title}`, 'insufficient_stock');
}
