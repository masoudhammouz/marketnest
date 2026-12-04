// End-to-end check of Section 1 against a running API (npm run dev in another terminal).
//   npm run test:api
// Creates a few throwaway accounts with random emails; safe to run many times.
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  → ${JSON.stringify(info)}`}`);
  if (!ok) failures++;
}

const rnd = Math.random().toString(36).slice(2, 8);

// visitor → customer
const reg = await call('POST', '/auth/register', { email: `c_${rnd}@test.dev`, password: PASS, fullName: 'Test Shopper' });
check('register customer → 201', reg.status === 201 && reg.body.user.role === 'customer', reg);
const dup = await call('POST', '/auth/register', { email: `c_${rnd}@test.dev`, password: PASS, fullName: 'Again' });
check('same email again → 409 (UNIQUE key)', dup.status === 409, dup);
const weak = await call('POST', '/auth/register', { email: `w_${rnd}@test.dev`, password: '123', fullName: 'Weak' });
check('short password → 400', weak.status === 400, weak);

// visitor → merchant (one transaction: user + tenant + store + membership)
const m = await call('POST', '/auth/register-merchant', {
  email: `m_${rnd}@test.dev`, password: PASS, fullName: 'Test Merchant', storeName: `Olive Corner ${rnd}`,
});
check('register merchant → 201 with tenant + store', m.status === 201 && m.body.user.tenantId > 0 && m.body.store.id > 0, m);
const m2 = await call('POST', '/auth/register-merchant', {
  email: `m2_${rnd}@test.dev`, password: PASS, fullName: 'Second', storeName: `Olive Corner ${rnd}`,
});
check('same store name → new unique slug', m2.status === 201 && m2.body.store.slug !== m.body.store.slug, m2);
const mFail = await call('POST', '/auth/register-merchant', {
  email: `m_${rnd}@test.dev`, password: PASS, fullName: 'Dup', storeName: `Ghost ${rnd}`,
});
check('merchant with taken email → 409, nothing half-created', mFail.status === 409, mFail);

// roles
const merchantStores = await call('GET', '/merchant/stores', undefined, m.body.token);
check('merchant sees only own tenant stores', merchantStores.status === 200 && merchantStores.body.stores.length === 1, merchantStores);
const customerToMerchant = await call('GET', '/merchant/stores', undefined, reg.body.token);
check('customer on merchant API → 403', customerToMerchant.status === 403, customerToMerchant);
const visitorToAdmin = await call('GET', '/admin/stats');
check('visitor on admin API → 401', visitorToAdmin.status === 401, visitorToAdmin);
const merchantToAdmin = await call('GET', '/admin/stats', undefined, m.body.token);
check('merchant on admin API → 403', merchantToAdmin.status === 403, merchantToAdmin);

// seeded owner of a generated tenant
const owner = await call('POST', '/auth/login', { email: 'owner1@marketnest.test', password: PASS });
check('seeded owner1 logs in with tenant 1', owner.status === 200 && owner.body.user.tenantId === 1, owner);

// admin
const admin = await call('POST', '/auth/login', { email: 'admin@marketnest.test', password: PASS });
check('admin logs in', admin.status === 200 && admin.body.user.role === 'admin', admin);
const A = admin.body.token;
const stats = await call('GET', '/admin/stats', undefined, A);
check('admin stats', stats.status === 200 && Number(stats.body.platform.stores) >= 200, stats);
const p1 = await call('GET', '/admin/users?role=merchant&limit=5', undefined, A);
const p2 = await call('GET', `/admin/users?role=merchant&limit=5&after=${p1.body.nextAfter}`, undefined, A);
check('users keyset pages do not overlap', p1.body.items.length === 5 && p2.body.items[0].id < p1.body.items[4].id, { p1: p1.body, p2: p2.body });
const search = await call('GET', '/admin/users?q=owner12', undefined, A);
check('email prefix search', search.status === 200 && search.body.items.every((u: any) => u.email.startsWith('owner12')), search);
const stores = await call('GET', '/admin/stores?limit=3', undefined, A);
check('stores list with counts', stores.status === 200 && stores.body.items[0].orders > 0, stores);

// suspend store, then account
const sus = await call('PATCH', `/admin/stores/${m.body.store.id}/status`, { status: 'suspended', reason: 'test' }, A);
check('suspend store', sus.status === 200, sus);
const after = await call('GET', '/merchant/stores', undefined, m.body.token);
check('merchant sees store as suspended', after.body.stores[0].status === 'suspended', after);
const susUser = await call('PATCH', `/admin/users/${reg.body.user.id}/status`, { status: 'suspended' }, A);
check('suspend customer', susUser.status === 200, susUser);
const meSuspended = await call('GET', '/auth/me', undefined, reg.body.token);
check('suspended customer: old token rejected at once', meSuspended.status === 403, meSuspended);
const self = await call('PATCH', `/admin/users/${admin.body.user.id}/status`, { status: 'suspended' }, A);
check('admin cannot suspend self', self.status === 400, self);

// brute force: 5 wrong passwords → locked (atomic counter)
for (let i = 0; i < 5; i++) await call('POST', '/auth/login', { email: `m2_${rnd}@test.dev`, password: 'wrong-password' });
const locked = await call('POST', '/auth/login', { email: `m2_${rnd}@test.dev`, password: PASS });
check('5 wrong passwords → locked (423) even with the right one', locked.status === 423, locked);

const log = await call('GET', '/admin/audit?limit=5', undefined, A);
check('audit feed', log.status === 200 && log.body.items.length === 5, log);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
