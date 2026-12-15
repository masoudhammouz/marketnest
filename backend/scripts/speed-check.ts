// Speed check: times every page's API call against the targets of the final project.
//   npm run full:speed     (API running on the full data: npm run full:dev:api)
//   npm run speed          (same against the database in backend/.env)
// Store pages and checkout must answer in < 1 s; search and dashboards in < 2 s.
// Uses store 1 (12% of all orders, the worst case). Each call runs RUNS times after one warm-up;
// the median is what counts. Results are printed and saved to db/evidence/speed/speed-<db>.md.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';

const API = process.env.API_URL ?? 'http://localhost:4000/api';
const PASS = 'MarketNest@2026';
const RUNS = Number(process.env.RUNS ?? 5);
const dbName = config.db.database;

async function call(method: string, p: string, body?: unknown, token?: string) {
  const t0 = performance.now();
  const res = await fetch(API + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => null)) as any;
  return { status: res.status, body: json, ms: performance.now() - t0 };
}

type Result = { group: string; name: string; target: number; median: number; max: number; status: number };
const results: Result[] = [];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function measure(group: string, name: string, target: number, run: () => Promise<{ status: number; ms: number }>, runs = RUNS) {
  await run(); // warm-up: first call pays for cold pages in the buffer pool
  const times: number[] = [];
  let status = 0;
  for (let i = 0; i < runs; i++) {
    const r = await run();
    times.push(r.ms);
    status = r.status;
  }
  const res = { group, name, target, median: median(times), max: Math.max(...times), status };
  results.push(res);
  const ok = res.status < 400 && res.median < target;
  console.log(`${ok ? 'OK  ' : 'SLOW'}  ${res.median.toFixed(0).padStart(6)} ms  (max ${res.max.toFixed(0)})  ${name}${res.status >= 400 ? `  HTTP ${res.status}` : ''}`);
}

// ---------- setup ----------
const db = await mysql.createConnection(config.db);
const [[store]] = await db.query<mysql.RowDataPacket[]>('SELECT id, slug FROM stores WHERE id = 1');
const [[product]] = await db.query<mysql.RowDataPacket[]>(
  'SELECT id FROM products WHERE store_id = 1 AND is_active = 1 AND stock_qty > 100 ORDER BY id LIMIT 1');
const [[counts]] = await db.query<mysql.RowDataPacket[]>(
  'SELECT (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM events) AS events');
await db.end();

const login = async (email: string) => (await call('POST', '/auth/login', { email, password: PASS })).body?.token as string;
const admin = await login('admin@marketnest.test');
const owner = await login('owner1@marketnest.test');
const rnd = Math.random().toString(36).slice(2, 8);
const shopper = (await call('POST', '/auth/register', { email: `speed_${rnd}@test.dev`, password: PASS, fullName: 'Speed Check' })).body?.token as string;
if (!admin || !owner || !shopper) throw new Error('could not sign in (is the API running?)');

console.log(`\nSpeed check on ${dbName}: ${counts.orders} orders, ${counts.events} events. Store ${store.slug}, ${RUNS} runs each.\n`);

// ---------- store pages and checkout: < 1 s ----------
const S = 'Store pages and checkout';
await measure(S, 'stores list', 1000, () => call('GET', '/catalog/stores?limit=20'));
await measure(S, 'store 1 products, page 1', 1000, () => call('GET', `/catalog/stores/${store.slug}/products`));
const first = await call('GET', `/catalog/stores/${store.slug}/products`);
const last = first.body?.items?.at(-1)?.id ?? 0;
await measure(S, 'store 1 products, page 2', 1000, () => call('GET', `/catalog/stores/${store.slug}/products?after=${last}`));
await measure(S, 'store 1 categories', 1000, () => call('GET', `/catalog/categories?store=${store.slug}`));
await measure(S, 'product page', 1000, () => call('GET', `/catalog/products/${product.id}`));
await measure(S, 'add to cart', 1000, () => call('POST', '/cart/items', { productId: product.id, quantity: 1 }, shopper));
await measure(S, 'cart', 1000, () => call('GET', '/cart', undefined, shopper));
await measure(S, 'checkout (1 item)', 1000, async () => {
  await call('POST', '/cart/items', { productId: product.id, quantity: 1 }, shopper);
  return call('POST', '/orders/checkout', {}, shopper);
}, 3);
await measure(S, 'my orders', 1000, () => call('GET', '/orders', undefined, shopper));
const myOrder = (await call('GET', '/orders', undefined, shopper)).body?.items?.[0]?.id ?? (await call('GET', '/orders', undefined, shopper)).body?.[0]?.id;
if (myOrder) await measure(S, 'order details', 1000, () => call('GET', `/orders/${myOrder}`, undefined, shopper));

// ---------- search and dashboards: < 2 s ----------
const D = 'Search and dashboards';
await measure(D, 'search "Travel"', 2000, () => call('GET', '/catalog/search?q=Travel'));
await measure(D, 'search "Organic Cotton"', 2000, () => call('GET', `/catalog/search?q=${encodeURIComponent('Organic Cotton')}`));
await measure(D, 'seller: products of store 1', 2000, () => call('GET', `/merchant/products?storeId=${store.id}`, undefined, owner));
await measure(D, 'seller: pending orders of store 1', 2000, () => call('GET', `/merchant/orders?storeId=${store.id}&status=pending`, undefined, owner));
await measure(D, 'seller: all orders of store 1', 2000, () => call('GET', `/merchant/orders?storeId=${store.id}`, undefined, owner));
await measure(D, 'seller: sales, last 30 days', 2000, () => call('GET', `/merchant/sales?storeId=${store.id}&days=30&to=2026-09-13`, undefined, owner));
await measure(D, 'seller: sales, last 90 days', 2000, () => call('GET', `/merchant/sales?storeId=${store.id}&days=90&to=2026-09-13`, undefined, owner));
await measure(D, 'admin: stats', 2000, () => call('GET', '/admin/stats', undefined, admin));
await measure(D, 'admin: users', 2000, () => call('GET', '/admin/users', undefined, admin));
await measure(D, 'admin: stores', 2000, () => call('GET', '/admin/stores', undefined, admin));
await measure(D, 'admin: audit', 2000, () => call('GET', '/admin/audit', undefined, admin));

// ---------- report ----------
const slow = results.filter((r) => r.status >= 400 || r.median >= r.target);
const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
let md = `# Speed check: ${dbName}\n\n${when} UTC. ${counts.orders} orders, ${counts.events} events. Store 1 (${store.slug}), the largest store. ` +
  `Median of ${RUNS} runs after one warm-up, measured at the client (HTTP + JSON).\n`;
for (const g of [S, D]) {
  md += `\n## ${g} (target < ${g === S ? 1 : 2} s)\n\n| Call | Median (ms) | Max (ms) | Result |\n|---|---:|---:|---|\n`;
  for (const r of results.filter((x) => x.group === g)) {
    md += `| ${r.name} | ${r.median.toFixed(0)} | ${r.max.toFixed(0)} | ${r.status >= 400 ? `HTTP ${r.status}` : r.median < r.target ? 'OK' : 'SLOW'} |\n`;
  }
}
md += `\n${slow.length ? `${slow.length} call(s) over target: ${slow.map((r) => r.name).join(', ')}.` : 'Every call is within its target.'}\n`;
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../../db/evidence/speed/speed-${dbName}.md`);
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, md);
console.log(`\n${slow.length ? `${slow.length} SLOW` : 'all within target'}. Saved ${path.relative(process.cwd(), out)}`);
process.exit(slow.length ? 1 : 0);
