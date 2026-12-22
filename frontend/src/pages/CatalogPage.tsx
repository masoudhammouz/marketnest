import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, qs, type Page } from '../api';

interface Store { id: number; name: string; slug: string; currency: string }
interface Product {
  id: number; title: string; category: string; price: string; stockQty: number;
  storeName?: string; storeSlug?: string; currency?: string;
}
interface Category { category: string; products: number }

const cardLink: CSSProperties = { textDecoration: 'none', color: 'inherit' };

/** Keyset list. A reply that arrives after the filters changed is ignored. */
function useList<T, E = unknown>(url: string) {
  const [data, setData] = useState<(Page<T> & E) | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (after?: number, previous: T[] = []) => {
    const mine = ++latest.current;
    setBusy(true);
    setError('');
    try {
      const sep = url.includes('?') ? '&' : '?';
      const res = await api<Page<T> & E>(after ? `${url}${sep}after=${after}` : url);
      if (mine === latest.current) setData({ ...res, items: [...previous, ...res.items] });
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message);
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }, [url]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const more = () => {
    if (data?.nextAfter) void load(data.nextAfter, data.items);
  };
  return { data, error, busy, more };
}

function SearchForm({ placeholder }: { placeholder: string }) {
  const [params, setParams] = useSearchParams();
  const current = params.get('q') ?? '';
  const [q, setQ] = useState(current);
  useEffect(() => setQ(current), [current]);
  return (
    <form className="filters" onSubmit={(e) => {
      e.preventDefault();
      const next = new URLSearchParams(params);
      if (q.trim()) next.set('q', q.trim()); else next.delete('q');
      setParams(next);
    }}>
      <input placeholder={placeholder} value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
      <button>Search</button>
    </form>
  );
}

function ProductGrid({ items }: { items: Product[] }) {
  return (
    <div className="tiles">
      {items.map((p) => (
        <Link key={p.id} to={`/products/${p.id}`} className="tile" style={cardLink}>
          <span>{p.category}{p.storeName ? ` · ${p.storeName}` : ''}</span>
          <b>{p.title}</b>
          <strong>{p.price} <small>{p.currency}</small></strong>
          {p.stockQty <= 0 && <span className="badge suspended">Out of stock</span>}
        </Link>
      ))}
    </div>
  );
}

/** "/" = store directory, or search results when ?q= is set. "/stores/:slug" = one store. */
export function CatalogPage() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  if (slug) return <StoreProducts key={slug} slug={slug} />;
  return (
    <section>
      <h1>Shop</h1>
      <SearchForm placeholder="Search all products…" />
      {q ? <SearchResults q={q} /> : <StoreDirectory />}
    </section>
  );
}

function StoreDirectory() {
  const { data, error, busy, more } = useList<Store>('/catalog/stores?limit=24');
  return (
    <>
      <h2>Stores</h2>
      {error && <p className="error">{error}</p>}
      <div className="tiles">
        {data?.items.map((s) => (
          <Link key={s.id} to={`/stores/${s.slug}`} className="tile" style={cardLink}>
            <b>{s.name}</b><span>Prices in {s.currency}</span>
          </Link>
        ))}
      </div>
      {busy && <p className="muted">Loading…</p>}
      {data?.nextAfter && <button className="secondary" disabled={busy} onClick={more}>Load more</button>}
    </>
  );
}

function SearchResults({ q }: { q: string }) {
  const { data, error, busy, more } = useList<Product>(`/catalog/search${qs({ q })}`);
  return (
    <>
      <p><Link to="/">← All stores</Link></p>
      {error && <p className="error">{error}</p>}
      {data && !data.items.length && <p className="muted">No products match “{q}”.</p>}
      {data && <ProductGrid items={data.items} />}
      {busy && <p className="muted">Loading…</p>}
      {data?.nextAfter && <button className="secondary" disabled={busy} onClick={more}>Load more</button>}
    </>
  );
}

function StoreProducts({ slug }: { slug: string }) {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const path = `/catalog/stores/${encodeURIComponent(slug)}/products${qs({ q, category })}`;
  const { data, error, busy, more } = useList<Product, { store: Store }>(path);
  const [categories, setCategories] = useState<Category[]>([]);

  useEffect(() => {
    api<{ items: Category[] }>(`/catalog/categories${qs({ store: slug })}`)
      .then((r) => setCategories(r.items))
      .catch(() => setCategories([])); // the product list shows the error
  }, [slug]);

  const pick = (value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set('category', value); else next.delete('category');
    setParams(next);
  };

  if (error && !data) {
    return (
      <section className="card">
        <h1>Store not found</h1>
        <p className="muted">{error === 'Store not found' ? `No store is listed at /stores/${slug}.` : error}</p>
        <p><Link to="/">← All stores</Link></p>
      </section>
    );
  }

  return (
    <section>
      <p><Link to="/">← All stores</Link></p>
      <h1>{data?.store.name ?? 'Store'}</h1>
      <div className="tabs" style={{ flexWrap: 'wrap' }}>
        <button className={category ? '' : 'active'} onClick={() => pick('')}>All</button>
        {categories.map((c) => (
          <button key={c.category} className={category === c.category ? 'active' : ''} onClick={() => pick(c.category)}>
            {c.category} ({c.products})
          </button>
        ))}
      </div>
      <SearchForm placeholder="Search in this store…" />
      {error && <p className="error">{error}</p>}
      {data && !data.items.length && <p className="muted">No products found.</p>}
      {data && <ProductGrid items={data.items.map((p) => ({ ...p, currency: data.store.currency }))} />}
      {busy && <p className="muted">Loading…</p>}
      {data?.nextAfter && <button className="secondary" disabled={busy} onClick={more}>Load more</button>}
    </section>
  );
}
