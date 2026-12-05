// Read-only check of Section 2 against a running API (npm run dev:api in another terminal).
//   npx tsx scripts/smoke-catalog.ts      (from the backend folder)
const API = process.env.API_URL ?? 'http://localhost:4000/api';
let failures = 0;

async function get(path: string) {
  const res = await fetch(`${API}/catalog${path}`);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

function check(name: string, ok: boolean, info?: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  → ${JSON.stringify(info)}`}`);
  if (!ok) failures++;
}

const stores = await get('/stores?limit=3');
check('visitor lists stores', stores.status === 200 && stores.body.items.length === 3, stores);
const slug = stores.body.items?.[0]?.slug;

const p1 = await get(`/stores/${slug}/products?limit=5`);
check('store products', p1.status === 200 && p1.body.items.length > 0, p1);
const p2 = await get(`/stores/${slug}/products?limit=5&after=${p1.body.nextAfter}`);
check('keyset pages do not overlap', p2.status === 200 && p2.body.items[0]?.id > p1.body.items.at(-1)?.id, p2);

const cats = await get(`/categories?store=${slug}`);
check('store categories', cats.status === 200 && cats.body.items.length > 0, cats);
const category = cats.body.items?.[0]?.category;
const filtered = await get(`/stores/${slug}/products?category=${encodeURIComponent(category)}`);
check('category filter', filtered.status === 200 && filtered.body.items.every((p: any) => p.category === category), filtered);
const all = await get('/categories');
check('all categories', all.status === 200 && all.body.items.length > 0, all);

const first = p1.body.items?.[0];
const detail = await get(`/products/${first?.id}`);
check('product details', detail.status === 200 && detail.body.product.id === first?.id, detail);

const word = first?.title.split(' ').find((w: string) => w.length >= 3);
const search = await get(`/search?q=${encodeURIComponent(word)}`);
check(`search "${word}"`, search.status === 200 && search.body.items.length > 0, search);
const odd = await get(`/search?q=${encodeURIComponent('+-*"(' + word)}`);
check('search operators are ignored', odd.status === 200, odd);
const short = await get('/search?q=ab');
check('too short search → 400', short.status === 400, short);

check('unknown store → 404', (await get('/stores/no-such-store-xyz/products')).status === 404);
check('unknown product → 404', (await get('/products/999999999')).status === 404);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
