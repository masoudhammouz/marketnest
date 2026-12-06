// End-to-end check of Section 4 (seller dashboard) against a running API.
//   npm run test:merchant        (API running: npm run dev:api)
// Signs in as owner1@marketnest.test, works only on one throwaway product it creates (hidden from
// the shop at the end) and on orders a throwaway shopper places for that product, so it is safe to
// run on the shared database.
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
const login = async (email: string) => (await call('POST', '/auth/login', { email, password: PASS })).body?.token as string;

const owner = await login('owner1@marketnest.test');
const shopper = (await call('POST', '/auth/register', { email: `merchant_test_${rnd}@test.dev`, password: PASS, fullName: 'Seller Tester' })).body.token as string;
if (!owner || !shopper) throw new Error('could not sign in (is the API running and the database migrated?)');

const stores = await call('GET', '/merchant/stores', undefined, owner);
const store = stores.body?.stores?.[0];
// a store and a product that belong to some OTHER tenant
const [[foreign]] = await db.query<mysql.RowDataPacket[]>(
  `SELECT s.id AS storeId, p.id AS productId FROM stores s JOIN products p ON p.store_id = s.id
   WHERE s.tenant_id <> ? ORDER BY s.id LIMIT 1`, [stores.body?.tenant?.id ?? 0]);
const [[foreignOrder]] = await db.query<mysql.RowDataPacket[]>('SELECT id FROM orders WHERE tenant_id <> ? ORDER BY id LIMIT 1', [stores.body?.tenant?.id ?? 0]);

let productId = 0;
try {
  // ---- access
  check('visitor → 401', (await call('GET', `/merchant/products?storeId=${store?.id}`)).status === 401);
  check('customer → 403', (await call('GET', `/merchant/products?storeId=${store?.id}`, undefined, shopper)).status === 403);
  check('owner sees own stores', stores.status === 200 && !!store, stores.body);

  // ---- products
  const created = await call('POST', '/merchant/products', {
    storeId: store.id, sku: `TEST-${rnd}`, title: `Smoke test product ${rnd}`, category: 'test', price: '12.50', stockQty: 3,
  }, owner);
  productId = created.body?.product?.id;
  check('create product → 201', created.status === 201 && created.body.product.stockQty === 3, created.body);
  check('same SKU again → 409', (await call('POST', '/merchant/products', {
    storeId: store.id, sku: `TEST-${rnd}`, title: 'Dup', category: 'test', price: '1.00' }, owner)).status === 409);
  const edited = await call('PATCH', `/merchant/products/${productId}`, { price: '10.00', title: `Smoke test product ${rnd} v2` }, owner);
  check('edit price and title', edited.body?.product?.price === '10.00', edited.body);
  const listed = await call('GET', `/merchant/products?storeId=${store.id}&q=${rnd}`, undefined, owner);
  check('search finds it', listed.body?.items?.length === 1, listed.body);
  check('bad price → 400', (await call('PATCH', `/merchant/products/${productId}`, { price: '1.234' }, owner)).status === 400);

  // ---- stock: atomic add / remove, never below zero, no lost update
  check('stock +7 → 10', (await call('PATCH', `/merchant/products/${productId}/stock`, { delta: 7 }, owner)).body?.product?.stockQty === 10);
  check('stock -11 → 409', (await call('PATCH', `/merchant/products/${productId}/stock`, { delta: -11 }, owner)).status === 409);
  await Promise.all(Array.from({ length: 5 }, () => call('PATCH', `/merchant/products/${productId}/stock`, { delta: 2 }, owner)));
  const [[afterRace]] = await db.query<mysql.RowDataPacket[]>('SELECT stock_qty FROM products WHERE id = ?', [productId]);
  check('5 parallel +2 → 20 (no lost update)', afterRace.stock_qty === 20, afterRace);

  // ---- tenant isolation: another tenant's ids are simply not found
  check("other tenant's product → 404", (await call('PATCH', `/merchant/products/${foreign.productId}`, { title: 'hacked' }, owner)).status === 404);
  check("other tenant's stock → 404", (await call('PATCH', `/merchant/products/${foreign.productId}/stock`, { delta: 1 }, owner)).status === 404);
  check("other tenant's store products → empty", (await call('GET', `/merchant/products?storeId=${foreign.storeId}`, undefined, owner)).body?.items?.length === 0);
  check("other tenant's sales → 404", (await call('GET', `/merchant/sales?storeId=${foreign.storeId}`, undefined, owner)).status === 404);
  check("other tenant's store settings → 404", (await call('PATCH', `/merchant/stores/${foreign.storeId}`, { name: 'hacked' }, owner)).status === 404);
  check("other tenant's order → 404", (await call('GET', `/merchant/orders/${foreignOrder.id}`, undefined, owner)).status === 404);
  check("other tenant's order status → 404", (await call('PATCH', `/merchant/orders/${foreignOrder.id}/status`, { status: 'cancelled' }, owner)).status === 404);

  // ---- orders: a shopper buys 2 units twice
  const buy = async () => {
    await call('POST', '/cart/items', { productId, quantity: 2 }, shopper);
    return (await call('POST', '/orders/checkout', {}, shopper)).body?.orders?.[0]?.id as number;
  };
  const o1 = await buy();
  const o2 = await buy();
  check('two orders placed', !!o1 && !!o2, { o1, o2 });
  const pending = await call('GET', `/merchant/orders?storeId=${store.id}&status=pending`, undefined, owner);
  check('pending list shows the new order first', pending.body?.items?.[0]?.id === o2, pending.body?.items?.[0]);
  const detail = await call('GET', `/merchant/orders/${o1}`, undefined, owner);
  check('order detail: items, payment, next steps', detail.body?.order?.items?.length === 1
    && detail.body.order.nextStatuses.join() === 'paid,cancelled', detail.body);

  // order 1: the happy path
  for (const s of ['paid', 'fulfilled', 'shipped', 'delivered']) {
    check(`order 1 → ${s}`, (await call('PATCH', `/merchant/orders/${o1}/status`, { status: s }, owner)).body?.order?.status === s);
  }
  const [[pay1]] = await db.query<mysql.RowDataPacket[]>(`SELECT status FROM payments WHERE order_id = ? ORDER BY id LIMIT 1`, [o1]);
  check('paid → payment captured', pay1.status === 'captured', pay1);
  check('delivered → pending is refused (409)', (await call('PATCH', `/merchant/orders/${o1}/status`, { status: 'pending' }, owner)).status === 409);
  check('delivered → refunded', (await call('PATCH', `/merchant/orders/${o1}/status`, { status: 'refunded' }, owner)).status === 200);
  const [[refund]] = await db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM payments WHERE order_id = ? AND status = 'refunded'`, [o1]);
  check('refund payment recorded', refund.n === 1, refund);

  // order 2: two staff act at once — exactly one wins; cancelling puts the stock back
  const [[beforeCancel]] = await db.query<mysql.RowDataPacket[]>('SELECT stock_qty FROM products WHERE id = ?', [productId]);
  const [a, b] = await Promise.all([
    call('PATCH', `/merchant/orders/${o2}/status`, { status: 'cancelled' }, owner),
    call('PATCH', `/merchant/orders/${o2}/status`, { status: 'cancelled' }, owner),
  ]);
  check('double cancel → one 200, one 409', [a.status, b.status].sort().join() === '200,409', [a, b]);
  const [[afterCancel]] = await db.query<mysql.RowDataPacket[]>('SELECT stock_qty FROM products WHERE id = ?', [productId]);
  check('cancel put the 2 units back once', afterCancel.stock_qty === beforeCancel.stock_qty + 2, { beforeCancel, afterCancel });

  // ---- sales summary
  const sales = await call('GET', `/merchant/sales?storeId=${store.id}&days=30`, undefined, owner);
  check('sales summary', sales.status === 200 && Array.isArray(sales.body?.daily) && typeof sales.body?.totals?.revenue === 'string', sales.body);
  const past = await call('GET', `/merchant/sales?storeId=${store.id}&days=30&to=2026-09-13`, undefined, owner);
  check('sales for a past window (kit data ends 2026-09-13)', past.status === 200 && past.body?.to?.startsWith('2026-09-13')
    && past.body.daily.every((d: { day: string }) => d.day > '2026-08-14' && d.day <= '2026-09-13'), past.body);
  check('bad date → 400', (await call('GET', `/merchant/sales?storeId=${store.id}&to=2026-13-45`, undefined, owner)).status === 400);
  check('days > 90 → 400', (await call('GET', `/merchant/sales?storeId=${store.id}&days=365`, undefined, owner)).status === 400);

  // ---- store settings (put the name back afterwards)
  const renamed = await call('PATCH', `/merchant/stores/${store.id}`, { name: `${store.name} ✓` }, owner);
  check('rename store', renamed.body?.store?.name === `${store.name} ✓`, renamed.body);
  await call('PATCH', `/merchant/stores/${store.id}`, { name: store.name }, owner);
} finally {
  // hide the throwaway product from the shop (order lines still reference it, so it isn't deleted)
  if (productId) await db.query('UPDATE products SET is_active = 0, stock_qty = 0 WHERE id = ?', [productId]);
  await db.end();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
