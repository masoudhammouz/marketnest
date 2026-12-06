// End-to-end check of Section 3 (cart, checkout, order history) against a running API.
//   npm run test:orders        (API running: npm run dev:api)
// Creates two throwaway shoppers and a few small orders. Stock of the two products it uses is
// put back at the end, so it is safe to run on the shared database.
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';

const API = process.env.API_URL ?? 'http://localhost:4000/api';
const PASS = 'MarketNest@2026';
let failures = 0;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

function check(name: string, ok: boolean, info?: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  → ${JSON.stringify(info)?.slice(0, 300)}`}`);
  if (!ok) failures++;
}

const db = await mysql.createConnection(config.db);
const rnd = Math.random().toString(36).slice(2, 8);
const register = async (email: string) =>
  (await call('POST', '/auth/register', { email, password: PASS, fullName: 'Order Tester' })).body.token as string;

const A = await register(`orders_a_${rnd}@test.dev`);
const B = await register(`orders_b_${rnd}@test.dev`);

// two in-stock products from two different active stores
const [picked] = await db.query<mysql.RowDataPacket[]>(
  `SELECT id, store_id, stock_qty FROM products
   WHERE id IN (SELECT MIN(p.id) FROM products p JOIN active_stores s ON s.id = p.store_id
                WHERE p.is_active = 1 AND p.stock_qty >= 5 GROUP BY p.store_id)
   ORDER BY store_id LIMIT 2`,
);
const [p1, p2] = picked;

try {
  // cart
  check('visitor cart → 401', (await call('GET', '/cart')).status === 401);
  check('add product 1 x2', (await call('POST', '/cart/items', { productId: p1.id, quantity: 2 }, A)).status === 200);
  check('add product 1 again → quantity 3', (await call('POST', '/cart/items', { productId: p1.id, quantity: 1 }, A)).body?.quantity === 3);
  check('add product 2 (another store)', (await call('POST', '/cart/items', { productId: p2.id, quantity: 1 }, A)).status === 200);
  check('more than the stock → 409', (await call('POST', '/cart/items', { productId: p2.id, quantity: p2.stock_qty + 1 }, A)).status === 409);
  check('set product 1 to 2', (await call('PATCH', `/cart/items/${p1.id}`, { quantity: 2 }, A)).body?.quantity === 2);
  const cart = await call('GET', '/cart', undefined, A);
  check('cart has 2 lines', cart.body?.items?.length === 2, cart);

  // two checkouts of the same cart at the same moment
  const [c1, c2] = await Promise.all([call('POST', '/orders/checkout', {}, A), call('POST', '/orders/checkout', {}, A)]);
  const codes = [c1.status, c2.status].sort();
  check('double checkout → one 201, one 409 (empty cart)', codes[0] === 201 && codes[1] === 409, [c1, c2]);
  const placed = (c1.status === 201 ? c1 : c2).body.orders;
  check('one order per store', placed?.length === 2, placed);

  const [[after1]] = await db.query<mysql.RowDataPacket[]>('SELECT stock_qty FROM products WHERE id = ?', [p1.id]);
  check('stock of product 1 went down by 2', after1.stock_qty === p1.stock_qty - 2, after1);
  const [[sums]] = await db.query<mysql.RowDataPacket[]>(
    `SELECT o.total, SUM(i.line_total) AS lines_total,
            (SELECT amount FROM payments WHERE order_id = o.id) AS paid
     FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.id = ? GROUP BY o.id`,
    [placed[0].id],
  );
  check('order total = sum of lines = payment', sums.total === sums.lines_total && sums.total === sums.paid, sums);
  check('cart empty after checkout', (await call('GET', '/cart', undefined, A)).body?.items?.length === 0);

  // history
  const history = await call('GET', '/orders', undefined, A);
  check('history shows exactly the 2 new orders', history.body?.items?.length === 2, history);
  const detail = await call('GET', `/orders/${placed[0].id}`, undefined, A);
  check('order details with items and payment', detail.body?.order?.items?.length >= 1 && detail.body.order.payments.length === 1, detail);
  check("another shopper can't open it → 404", (await call('GET', `/orders/${placed[0].id}`, undefined, B)).status === 404);

  // two shoppers race for the last unit
  await db.query('UPDATE products SET stock_qty = 1 WHERE id = ?', [p2.id]);
  await call('POST', '/cart/items', { productId: p2.id, quantity: 1 }, A);
  await call('POST', '/cart/items', { productId: p2.id, quantity: 1 }, B);
  const [r1, r2] = await Promise.all([call('POST', '/orders/checkout', {}, A), call('POST', '/orders/checkout', {}, B)]);
  const raced = [r1.status, r2.status].sort();
  check('last unit → one 201, one 409', raced[0] === 201 && raced[1] === 409, [r1, r2]);
  const [[after2]] = await db.query<mysql.RowDataPacket[]>('SELECT stock_qty FROM products WHERE id = ?', [p2.id]);
  check('stock never below 0', after2.stock_qty === 0, after2);
  const loser = r1.status === 409 ? A : B;
  const winner = loser === A ? B : A;
  check("loser's cart is kept", (await call('GET', '/cart', undefined, loser)).body?.items?.length === 1);
  check('checkout with an empty cart → 409', (await call('POST', '/orders/checkout', {}, winner)).status === 409);
  await call('DELETE', `/cart/items/${p2.id}`, undefined, loser);
} finally {
  // put the stock back
  await db.query('UPDATE products SET stock_qty = ? WHERE id = ?', [p1.stock_qty, p1.id]);
  await db.query('UPDATE products SET stock_qty = ? WHERE id = ?', [p2.stock_qty, p2.id]);
  await db.end();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
