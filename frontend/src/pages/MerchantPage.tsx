import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, qs, type Page } from '../api';

// Section 4 · Seller dashboard. Every request goes to /api/merchant/*, where the backend takes the
// tenant from the signed-in user; the store id we send is only ever looked up inside that tenant.

interface Tenant { id: number; name: string; plan: string; countryCode: string }
interface Store { id: number; name: string; slug: string; currency: string; status: string; reason: string | null }
interface Product { id: number; sku: string; title: string; category: string; price: string; stockQty: number; isActive: number }
interface OrderRow { id: number; orderNumber: string; status: string; channel: string; currency: string; total: string; itemCount: number; customerName: string; createdAt: string }
interface OrderDetail extends OrderRow {
  subtotal: string; shippingFee: string; discount: string; shippingCity: string | null; shippingCountry: string;
  customerEmail: string; updatedAt: string; nextStatuses: string[];
  items: { id: number; sku: string; title: string; quantity: number; unitPrice: string; lineTotal: string }[];
  payments: { id: number; provider: string; status: string; amount: string; currency: string }[];
}
interface Sales {
  days: number; from: string; to: string; lastOrderAt: string | null;
  totals: { orders: number; revenue: string; averageOrder: string };
  byStatus: { status: string; orders: number; revenue: string }[];
  daily: { day: string; orders: number; revenue: string }[];
  topProducts: { productId: number; title: string; units: string; revenue: string }[];
}

const ORDER_STATUSES = ['pending', 'paid', 'fulfilled', 'shipped', 'delivered', 'cancelled', 'refunded'];
const fmt = (n: number | string) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const when = (d: string) => new Date(d).toLocaleString();
// Sales windows are in UTC (like every DATETIME in the database), so show their dates in UTC too
const day = (d: string) => new Date(new Date(d).getTime() + 1).toLocaleDateString(undefined, { timeZone: 'UTC' });

/** Keyset-paginated list: "Load more" asks for the page after the last id we already have. */
function usePaged<T>(path: string, filters: Record<string, string | number | undefined>) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(filters);

  const load = useCallback(async (after?: number) => {
    setLoading(true);
    try {
      const page = await api<Page<T>>(path + qs({ ...JSON.parse(key), after, limit: 20 }));
      setItems((prev) => (after ? [...prev, ...page.items] : page.items));
      setNext(page.nextAfter);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path, key]);

  useEffect(() => { void load(); }, [load]);
  const replace = (item: T & { id: number }) =>
    setItems((prev) => prev.map((p) => ((p as T & { id: number }).id === item.id ? item : p)));
  return { items, next, error, loading, reload: () => load(), more: () => next && load(next), replace };
}

type Tab = 'overview' | 'products' | 'orders' | 'settings';

export function MerchantPage() {
  const [data, setData] = useState<{ tenant: Tenant; stores: Store[] } | null>(null);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState('');

  const loadStores = useCallback(() => api<{ tenant: Tenant; stores: Store[] }>('/merchant/stores')
    .then((d) => { setData(d); setStoreId((cur) => cur ?? d.stores[0]?.id ?? null); })
    .catch((e) => setError(e.message)), []);
  useEffect(() => { void loadStores(); }, [loadStores]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const store = data.stores.find((s) => s.id === storeId);
  if (!store) return <p>This account has no store yet.</p>;

  return (
    <section>
      <h1>{store.name}</h1>
      <p className="muted">
        {data.tenant.name} · tenant #{data.tenant.id} · plan {data.tenant.plan} · /{store.slug} · {store.currency}{' '}
        <span className={`badge ${store.status}`}>{store.status}</span>
        {store.reason && <> — {store.reason}</>}
      </p>
      {data.stores.length > 1 && (
        <div className="filters">
          <label>Store
            <select value={store.id} onChange={(e) => setStoreId(Number(e.target.value))}>
              {data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="tabs">
        {(['overview', 'products', 'orders', 'settings'] as const).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      {tab === 'overview' && <Overview key={store.id} store={store} />}
      {tab === 'products' && <Products key={store.id} store={store} />}
      {tab === 'orders' && <Orders key={store.id} store={store} />}
      {tab === 'settings' && <Settings key={store.id} store={store} onSaved={loadStores} />}
    </section>
  );
}

// ---------- Overview: sales summary ----------
function Overview({ store }: { store: Store }) {
  const [days, setDays] = useState(30);
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [sales, setSales] = useState<Sales | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setSales(null);
    api<Sales>(`/merchant/sales${qs({ storeId: store.id, days, to })}`)
      .then((s) => { if (current) setSales(s); })
      .catch((e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [store.id, days, to]);

  const peak = Math.max(1, ...(sales?.daily.map((d) => Number(d.revenue)) ?? [1]));
  return (
    <>
      <div className="filters">
        <label>Period
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
        </label>
        <label>Up to
          <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {!sales && !error && <p className="muted">Loading…</p>}
      {sales && (
        <>
          <p className="muted">
            {day(sales.from)} – {day(sales.to)}. Cancelled and refunded orders are not counted as sales.{' '}
            {sales.lastOrderAt
              ? <>Latest order: {day(sales.lastOrderAt)}{' '}
                  {sales.lastOrderAt.slice(0, 10) !== to && (
                    <button className="small secondary" onClick={() => setTo(sales.lastOrderAt!.slice(0, 10))}>Show up to the latest order</button>
                  )}</>
              : 'This store has no orders yet.'}
          </p>
          <div className="tiles">
            <div className="tile"><span>Orders</span><strong>{fmt(sales.totals.orders)}</strong></div>
            <div className="tile"><span>Revenue</span><strong>{fmt(sales.totals.revenue)} {store.currency}</strong></div>
            <div className="tile"><span>Average order</span><strong>{fmt(sales.totals.averageOrder)} {store.currency}</strong></div>
          </div>
          {sales.daily.length > 0 && (
            <div className="card commerce-section">
              <h2>Revenue per day</h2>
              <div className="bars" role="img" aria-label="Revenue per day">
                {sales.daily.map((d) => (
                  <div key={d.day} className="bar" style={{ height: `${(Number(d.revenue) / peak) * 100}%` }}
                       title={`${d.day}: ${fmt(d.revenue)} ${store.currency} · ${d.orders} orders`} />
                ))}
              </div>
              <p className="muted">{sales.daily[0].day} → {sales.daily[sales.daily.length - 1].day}</p>
            </div>
          )}
          <div className="commerce-table">
            <h2>By status</h2>
            <table>
              <thead><tr><th>Status</th><th>Orders</th><th>Amount</th></tr></thead>
              <tbody>{sales.byStatus.map((s) => (
                <tr key={s.status}><td><span className="badge">{s.status}</span></td><td>{fmt(s.orders)}</td><td>{fmt(s.revenue)} {store.currency}</td></tr>
              ))}</tbody>
            </table>
            <h2>Top products</h2>
            <table>
              <thead><tr><th>Product</th><th>Units sold</th><th>Revenue</th></tr></thead>
              <tbody>{sales.topProducts.map((p) => (
                <tr key={p.productId}><td>{p.title}</td><td>{fmt(p.units)}</td><td>{fmt(p.revenue)} {store.currency}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

// ---------- Products ----------
function Products({ store }: { store: Store }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const list = usePaged<Product>('/merchant/products', { storeId: store.id, q: search || undefined, category: category || undefined });

  useEffect(() => {
    api<{ categories: string[] }>(`/merchant/categories${qs({ storeId: store.id })}`).then((r) => setCategories(r.categories)).catch(() => undefined);
  }, [store.id]);

  return (
    <>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }}>
        <input placeholder="Search title or SKU" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </select>
        <button type="submit" className="secondary">Search</button>
        <button type="button" onClick={() => setEditing('new')}>+ Add product</button>
      </form>
      {editing && (
        <ProductForm store={store} product={editing === 'new' ? null : editing} categories={categories}
          onCancel={() => setEditing(null)}
          onSaved={(p, created) => { setEditing(null); if (created) list.reload(); else list.replace(p); }} />
      )}
      {list.error && <p className="error">{list.error}</p>}
      <div className="commerce-table">
        <table>
          <thead><tr><th>SKU</th><th>Title</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {list.items.map((p) => (
              <tr key={p.id}>
                <td>{p.sku}</td><td>{p.title}</td><td>{p.category}</td><td>{p.price} {store.currency}</td>
                <td><StockCell product={p} onChange={list.replace} /></td>
                <td><span className={`badge ${p.isActive ? 'active' : 'suspended'}`}>{p.isActive ? 'active' : 'hidden'}</span></td>
                <td><button className="small secondary" onClick={() => setEditing(p)}>Edit</button></td>
              </tr>
            ))}
            {!list.loading && list.items.length === 0 && <tr><td colSpan={7} className="muted">No products found.</td></tr>}
          </tbody>
        </table>
      </div>
      {list.next && <button className="secondary" disabled={list.loading} onClick={() => list.more()}>Load more</button>}
    </>
  );
}

function StockCell({ product, onChange }: { product: Product; onChange: (p: Product) => void }) {
  const [delta, setDelta] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function apply(e: FormEvent) {
    e.preventDefault();
    const n = Number(delta);
    if (!Number.isInteger(n) || n === 0) return setError('Whole number, + or −');
    setBusy(true);
    try {
      const r = await api<{ product: Product }>(`/merchant/products/${product.id}/stock`, { method: 'PATCH', body: { delta: n } });
      onChange(r.product);
      setDelta('');
      setError('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="commerce-actions" onSubmit={apply}>
      <strong>{product.stockQty}</strong>
      <input aria-label="Change stock by" placeholder="+10 / -2" value={delta} onChange={(e) => setDelta(e.target.value)} />
      <button className="small" disabled={busy || !delta}>Apply</button>
      {error && <small className="error">{error}</small>}
    </form>
  );
}

function ProductForm({ store, product, categories, onCancel, onSaved }: {
  store: Store; product: Product | null; categories: string[];
  onCancel: () => void; onSaved: (p: Product, created: boolean) => void;
}) {
  const [f, setF] = useState({
    sku: product?.sku ?? '', title: product?.title ?? '', category: product?.category ?? '',
    price: product?.price ?? '', stockQty: '0', isActive: product ? !!product.isActive : true,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const fields = { sku: f.sku, title: f.title, category: f.category, price: f.price, isActive: f.isActive };
      const r = product
        ? await api<{ product: Product }>(`/merchant/products/${product.id}`, { method: 'PATCH', body: fields })
        : await api<{ product: Product }>('/merchant/products', { method: 'POST', body: { ...fields, storeId: store.id, stockQty: Number(f.stockQty) || 0 } });
      onSaved(r.product, !product);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? 'That SKU is already used in this store' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card commerce-section product-form" onSubmit={save}>
      <h2>{product ? `Edit ${product.sku}` : 'New product'}</h2>
      <label>SKU<input required maxLength={40} value={f.sku} onChange={set('sku')} /></label>
      <label>Title<input required minLength={2} maxLength={200} value={f.title} onChange={set('title')} /></label>
      <label>Category<input required maxLength={60} list="merchant-categories" value={f.category} onChange={set('category')} /></label>
      <datalist id="merchant-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <label>Price ({store.currency})<input required inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" value={f.price} onChange={set('price')} /></label>
      {!product && <label>Opening stock<input type="number" min={0} value={f.stockQty} onChange={set('stockQty')} /></label>}
      <label className="check"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Visible in the shop</label>
      {error && <p className="error">{error}</p>}
      <div className="commerce-actions">
        <button disabled={busy}>{product ? 'Save' : 'Add product'}</button>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// ---------- Orders ----------
function Orders({ store }: { store: Store }) {
  const [status, setStatus] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const list = usePaged<OrderRow>('/merchant/orders', { storeId: store.id, status: status || undefined });

  return (
    <>
      <div className="filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>
      {openId && (
        <OrderPanel id={openId} onClose={() => setOpenId(null)}
          onChanged={(s) => list.replace({ ...list.items.find((o) => o.id === openId)!, status: s })} />
      )}
      {list.error && <p className="error">{list.error}</p>}
      <div className="commerce-table">
        <table>
          <thead><tr><th>Order</th><th>Customer</th><th>Placed</th><th>Channel</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
          <tbody>
            {list.items.map((o) => (
              <tr key={o.id}>
                <td><button className="small secondary" onClick={() => setOpenId(o.id)}>{o.orderNumber}</button></td>
                <td>{o.customerName}</td><td>{when(o.createdAt)}</td><td>{o.channel}</td><td>{o.itemCount}</td>
                <td>{o.total} {o.currency}</td><td><span className="badge">{o.status}</span></td>
              </tr>
            ))}
            {!list.loading && list.items.length === 0 && <tr><td colSpan={7} className="muted">No orders.</td></tr>}
          </tbody>
        </table>
      </div>
      {list.next && <button className="secondary" disabled={list.loading} onClick={() => list.more()}>Load more</button>}
    </>
  );
}

function OrderPanel({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: (status: string) => void }) {
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<{ order: OrderDetail }>(`/merchant/orders/${id}`)
    .then((r) => { setOrder(r.order); setError(''); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { setOrder(null); void load(); }, [load]);

  async function move(status: string) {
    if (status === 'cancelled' && !confirm('Cancel this order? Its items go back into stock.')) return;
    if (status === 'refunded' && !confirm('Refund this order? A refund payment is recorded.')) return;
    setBusy(true);
    try {
      await api(`/merchant/orders/${id}/status`, { method: 'PATCH', body: { status } });
      onChanged(status);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card commerce-section">
      <p><button className="small secondary" onClick={onClose}>✕ Close</button></p>
      {error && <p className="error">{error}</p>}
      {!order && !error && <p className="muted">Loading…</p>}
      {order && (
        <>
          <h2>Order {order.orderNumber} <span className="badge">{order.status}</span></h2>
          <p>{order.customerName} · {order.customerEmail}</p>
          <p className="muted">Placed {when(order.createdAt)} · updated {when(order.updatedAt)} · {order.channel} ·
            ship to {[order.shippingCity, order.shippingCountry].filter(Boolean).join(', ')}</p>
          <table>
            <thead><tr><th>SKU</th><th>Product</th><th>Qty</th><th>Unit</th><th>Line</th></tr></thead>
            <tbody>{order.items.map((i) => (
              <tr key={i.id}><td>{i.sku}</td><td>{i.title}</td><td>{i.quantity}</td><td>{i.unitPrice}</td><td>{i.lineTotal}</td></tr>
            ))}</tbody>
          </table>
          <dl className="commerce-totals">
            <dt>Subtotal</dt><dd>{order.subtotal} {order.currency}</dd>
            <dt>Shipping</dt><dd>{order.shippingFee} {order.currency}</dd>
            <dt>Discount</dt><dd>{order.discount} {order.currency}</dd>
            <dt><strong>Total</strong></dt><dd><strong>{order.total} {order.currency}</strong></dd>
          </dl>
          <h3>Payments</h3>
          {order.payments.length === 0 && <p className="muted">No payments recorded.</p>}
          {order.payments.map((p) => <p key={p.id}>{p.provider.replaceAll('_', ' ')} · {p.amount} {p.currency} · <span className="badge">{p.status}</span></p>)}
          <div className="commerce-actions">
            {order.nextStatuses.length === 0 && <span className="muted">This order is closed.</span>}
            {order.nextStatuses.map((s) => (
              <button key={s} disabled={busy} className={s === 'cancelled' || s === 'refunded' ? 'secondary' : ''} onClick={() => move(s)}>
                Mark {s}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ---------- Settings ----------
function Settings({ store, onSaved }: { store: Store; onSaved: () => void }) {
  const [name, setName] = useState(store.name);
  const [currency, setCurrency] = useState(store.currency);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      await api(`/merchant/stores/${store.id}`, { method: 'PATCH', body: { name, currency } });
      setError('');
      setMsg('Saved.');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card narrow" onSubmit={save}>
      <h2>Store settings</h2>
      <label>Store name<input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Currency<input required pattern="[A-Za-z]{3}" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></label>
      <p className="muted">The currency applies to new orders. Existing orders keep the currency they were placed in.</p>
      <p className="muted">Store link /{store.slug} can't be changed.</p>
      {error && <p className="error">{error}</p>}
      {msg && <p role="status">{msg}</p>}
      <button disabled={busy}>Save</button>
    </form>
  );
}
