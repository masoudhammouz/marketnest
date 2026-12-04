import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';

/** Storefront placeholder — Section 2 (catalogue & search) replaces this page. */
export function HomePage() {
  const { user } = useAuth();
  return (
    <section className="card">
      <h1>MarketNest</h1>
      <p>Shop from many independent stores in one place.</p>
      {user ? (
        <p>Signed in as <strong>{user.fullName}</strong> ({user.role}).</p>
      ) : (
        <p><Link to="/login">Sign in</Link> or <Link to="/register">create an account</Link> to shop or open a store.</p>
      )}
      <p className="muted">Store directory and product search arrive with Section 2.</p>
    </section>
  );
}

interface MerchantStores {
  tenant: { id: number; name: string; plan: string; countryCode: string };
  stores: { id: number; name: string; slug: string; currency: string; status: string; reason: string | null }[];
}

/** Seller home — shows the tenant context works; Section 4 (seller dashboard) builds on it. */
export function MerchantPage() {
  const [data, setData] = useState<MerchantStores | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<MerchantStores>('/merchant/stores').then(setData).catch((e) => setError(e.message)); }, []);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <section>
      <h1>{data.tenant.name}</h1>
      <p className="muted">Tenant #{data.tenant.id} · plan {data.tenant.plan}</p>
      <table>
        <thead><tr><th>Store</th><th>Link</th><th>Currency</th><th>Status</th></tr></thead>
        <tbody>
          {data.stores.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td><td>/{s.slug}</td><td>{s.currency}</td>
              <td><span className={`badge ${s.status}`}>{s.status}</span>{s.reason && <small className="muted"> — {s.reason}</small>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Products, stock, orders and sales summary arrive with Section 4.</p>
    </section>
  );
}
