// Tenant isolation, shown as an attack that fails. Against a running API:
//   npm run isolation          (lab: API started with npm run dev:api)
//   npm run full:isolation     (shopdb_full: API started with npm run full:dev:api)
// The merchant of tenant A (owner1) signs in and tries to read and change the rows of a store that
// belongs to tenant B: its products, stock, orders, sales and settings, then with a forged token.
// Every attempt must fail, and the victim's rows must be unchanged in the database afterwards.
// Nothing is changed (every write is refused). Output: db/evidence/tenant/isolation-<db>.md
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';

const API = process.env.API_URL ?? 'http://localhost:4000/api';
const PASS = 'MarketNest@2026';
const out: string[] = [];
const say = (line = '') => { console.log(line); out.push(line); };

async function call(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(API + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

const db = await mysql.createConnection(config.db);
const one = async (sql: string, args: unknown[] = []) => ((await db.query<mysql.RowDataPacket[]>(sql, args))[0][0]);

const attacker = (await call('POST', '/auth/login', { email: 'owner1@marketnest.test', password: PASS })).body;
if (!attacker?.token) throw new Error('could not sign in as owner1 (is the API running?)');
const token: string = attacker.token;
const mine = (await call('GET', '/merchant/stores', undefined, token)).body;
const myTenant = Number(mine.tenant.id);

// The victim: the first store of another tenant, one of its products and one of its orders.
const victim = await one(`SELECT s.id, s.name, s.tenant_id, t.name AS tenant FROM stores s JOIN tenants t ON t.id = s.tenant_id
  WHERE s.tenant_id <> ? ORDER BY s.id LIMIT 1`, [myTenant]);
const product = await one('SELECT id FROM products WHERE store_id = ? ORDER BY id LIMIT 1', [victim.id]);
const order = await one('SELECT id FROM orders WHERE store_id = ? ORDER BY id DESC LIMIT 1', [victim.id]);
const snapshot = async () => ({
  product: await one('SELECT title, price, stock_qty, is_active FROM products WHERE id = ?', [product.id]),
  order: await one('SELECT status, total FROM orders WHERE id = ?', [order.id]),
  store: await one('SELECT name, currency FROM stores WHERE id = ?', [victim.id]),
});
const before = await snapshot();

say(`# Tenant isolation: a merchant attacks another tenant's store (\`${config.db.database}\`)`);
say();
say(`- run: ${new Date().toISOString()}; reproduce: \`npm run ${config.db.database === 'shopdb' ? '' : 'full:'}isolation\` with the API running`);
say(`- attacker: owner1@marketnest.test, signed in as merchant of tenant ${myTenant} (${mine.tenant.name}), own stores: ${mine.stores.map((s: any) => s.id).join(', ')}`);
say(`- victim: store ${victim.id} "${victim.name}" of tenant ${victim.tenant_id} (${victim.tenant}); product ${product.id}, order ${order.id}`);
say('- rule (backend/src/routes/merchant.ts): the tenant comes from the signed token, never from the URL or the body,');
say('  and is the first condition of every query, e.g. `UPDATE products SET ... WHERE tenant_id = ? AND id = ?`');
say();
say('| # | attempt | request | HTTP | answer |');
say('|---|---|---|---:|---|');

let failures = 0;
let n = 0;
async function attempt(what: string, method: string, url: string, body: unknown, tok: string | undefined, ok: (r: { status: number; body: any }) => boolean) {
  const r = await call(method, url, body, tok);
  const answer = r.body?.items ? `${r.body.items.length} rows` : (r.body?.message ?? r.body?.error ?? '');
  const refused = ok(r);
  if (!refused) failures++;
  say(`| ${++n} | ${what} | \`${method} ${url}\`${body ? ` \`${JSON.stringify(body)}\`` : ''} | ${r.status} | ${answer}${refused ? '' : ' **NOT REFUSED**'} |`);
}

await attempt("list the victim store's products", 'GET', `/merchant/products?storeId=${victim.id}`, undefined, token,
  (r) => r.status === 200 && r.body.items.length === 0);
await attempt("same, with the victim's tenant id added to the URL", 'GET', `/merchant/products?storeId=${victim.id}&tenantId=${victim.tenant_id}`, undefined, token,
  (r) => r.status !== 200 || r.body.items.length === 0);
await attempt('set the price of a victim product to 0.01', 'PATCH', `/merchant/products/${product.id}`, { price: 0.01 }, token, (r) => r.status === 404);
await attempt('hide the victim product from the shop', 'PATCH', `/merchant/products/${product.id}`, { isActive: false }, token, (r) => r.status === 404);
await attempt('take 100 units of its stock', 'PATCH', `/merchant/products/${product.id}/stock`, { delta: -100 }, token, (r) => r.status === 404);
await attempt("read a victim order (customer name, address)", 'GET', `/merchant/orders/${order.id}`, undefined, token, (r) => r.status === 404);
await attempt('cancel that order', 'PATCH', `/merchant/orders/${order.id}/status`, { status: 'cancelled' }, token, (r) => r.status === 404);
await attempt("read the victim store's sales", 'GET', `/merchant/sales?storeId=${victim.id}`, undefined, token, (r) => r.status === 404);
await attempt('rename the victim store', 'PATCH', `/merchant/stores/${victim.id}`, { name: 'Hacked' }, token, (r) => r.status === 404);

// A forged token: same signature, payload edited to claim the victim's tenant.
const [h, p, sig] = token.split('.');
const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
const forged = [h, Buffer.from(JSON.stringify({ ...claims, tid: victim.tenant_id })).toString('base64url'), sig].join('.');
await attempt(`forged token claiming tenant ${victim.tenant_id}`, 'PATCH', `/merchant/products/${product.id}`, { price: 0.01 }, forged, (r) => r.status === 401);

const shopper = (await call('POST', '/auth/login', { email: 'shopper@marketnest.test', password: PASS })).body?.token;
if (shopper) await attempt('a shopper account on the merchant API', 'GET', `/merchant/orders/${order.id}`, undefined, shopper, (r) => r.status === 403);
await attempt('no account at all', 'GET', `/merchant/orders/${order.id}`, undefined, undefined, (r) => r.status === 401);

const after = await snapshot();
const same = JSON.stringify(before) === JSON.stringify(after);
say();
say("The victim's rows, read from the database before and after:");
say();
say('| row | before | after |');
say('|---|---|---|');
for (const k of ['product', 'order', 'store'] as const) say(`| ${k} | ${JSON.stringify(before[k])} | ${JSON.stringify(after[k])} |`);
say();
say('404, not 403: for another tenant\'s id the API answers exactly as for an id that does not exist, so an attacker cannot even');
say('learn which ids belong to other tenants.');
say();
say(failures === 0 && same
  ? `PASS: all ${n} attempts were refused and the victim's rows are unchanged.`
  : `FAIL: ${failures} attempt(s) not refused, rows ${same ? 'unchanged' : 'CHANGED'}.`);

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../db/evidence/tenant');
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, `isolation-${config.db.database}.md`), out.join('\n') + '\n');
await db.end();
if (failures || !same) process.exit(1);
