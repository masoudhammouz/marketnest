import { useCallback, useEffect, useState } from 'react';
import { api, qs, type Page } from '../api';

interface Stats {
  users: { role: string; status: string; n: number }[];
  platform: Record<string, number>;
  recentActivity: { action: string; n: number }[];
}
interface UserRow { id: number; email: string; fullName: string; role: string; status: string; failedLogins: number; lastLoginAt: string | null; tenantId: number | null }
interface StoreRow { id: number; name: string; slug: string; tenantName: string; plan: string; ownerEmail: string | null; status: string; reason: string | null; products: number; orders: number }
interface AuditRow { id: number; action: string; actorEmail: string | null; tenantId: number | null; targetType: string | null; targetId: number | null; createdAt: string }

const fmt = (n: number | string) => Number(n).toLocaleString();
const when = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');

/** Loads a keyset-paginated list; "Load more" asks for the page after the last id we have. */
function usePaged<T>(path: string, filters: Record<string, string>) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const key = JSON.stringify(filters);

  const load = useCallback(async (after?: number) => {
    try {
      const page = await api<Page<T>>(path + qs({ ...JSON.parse(key), after, limit: 20 }));
      setItems((prev) => (after ? [...prev, ...page.items] : page.items));
      setNext(page.nextAfter);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [path, key]);

  useEffect(() => { void load(); }, [load]);
  return { items, next, error, reload: () => load(), more: () => next && load(next) };
}

export function AdminPage() {
  const [tab, setTab] = useState<'overview' | 'users' | 'stores' | 'activity'>('overview');
  return (
    <section>
      <h1>Admin dashboard</h1>
      <div className="tabs">
        {(['overview', 'users', 'stores', 'activity'] as const).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'users' && <Users />}
      {tab === 'stores' && <Stores />}
      {tab === 'activity' && <Activity />}
    </section>
  );
}

function Overview() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Stats>('/admin/stats').then(setStats).catch((e) => setError(e.message)); }, []);
  if (error) return <p className="error">{error}</p>;
  if (!stats) return <p className="muted">Loading…</p>;
  const byRole = (role: string) => stats.users.filter((u) => u.role === role).reduce((s, u) => s + Number(u.n), 0);
  const tiles: [string, number][] = [
    ['Tenants', stats.platform.tenants], ['Stores', stats.platform.stores], ['Suspended stores', stats.platform.suspended_stores],
    ['Products', stats.platform.products], ['Store customers', stats.platform.customers], ['Orders', stats.platform.orders],
    ['Customer logins', byRole('customer')], ['Merchant logins', byRole('merchant')], ['Admins', byRole('admin')],
  ];
  return (
    <>
      <div className="tiles">{tiles.map(([label, v]) => <div key={label} className="tile"><span>{label}</span><strong>{fmt(v)}</strong></div>)}</div>
      <h2>Recent activity (last 1,000 events)</h2>
      <table><thead><tr><th>Action</th><th>Count</th></tr></thead>
        <tbody>{stats.recentActivity.map((a) => <tr key={a.action}><td><code>{a.action}</code></td><td>{fmt(a.n)}</td></tr>)}</tbody>
      </table>
    </>
  );
}

function Users() {
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const list = usePaged<UserRow>('/admin/users', { role, status, q: search });

  async function toggle(u: UserRow) {
    const next = u.status === 'active' ? 'suspended' : 'active';
    if (next === 'suspended' && !confirm(`Suspend ${u.email}? They are signed out at once.`)) return;
    try {
      await api(`/admin/users/${u.id}/status`, { method: 'PATCH', body: { status: next } });
      list.reload();
    } catch (e) { alert((e as Error).message); }
  }

  return (
    <>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}>
        <input placeholder="Email starts with…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option><option value="customer">Customers</option><option value="merchant">Merchants</option><option value="admin">Admins</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option>
        </select>
        <button>Search</button>
      </form>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead><tr><th>#</th><th>Email</th><th>Name</th><th>Role</th><th>Tenant</th><th>Last login</th><th>Status</th><th /></tr></thead>
        <tbody>
          {list.items.map((u) => (
            <tr key={u.id}>
              <td>{u.id}</td><td>{u.email}</td><td>{u.fullName}</td><td>{u.role}</td><td>{u.tenantId ?? '—'}</td><td>{when(u.lastLoginAt)}</td>
              <td><span className={`badge ${u.status}`}>{u.status}</span>{u.failedLogins > 0 && <small className="muted"> {u.failedLogins} failed</small>}</td>
              <td>{u.role !== 'admin' && <button className={`small ${u.status === 'active' ? 'danger' : ''}`} onClick={() => toggle(u)}>{u.status === 'active' ? 'Suspend' : 'Activate'}</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.next && <button className="secondary" onClick={list.more}>Load more</button>}
    </>
  );
}

function Stores() {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const list = usePaged<StoreRow>('/admin/stores', { status, q: search });

  async function toggle(s: StoreRow) {
    const next = s.status === 'active' ? 'suspended' : 'active';
    const reason = next === 'suspended' ? prompt(`Why suspend "${s.name}"?`) : undefined;
    if (reason === null) return;
    try {
      await api(`/admin/stores/${s.id}/status`, { method: 'PATCH', body: { status: next, reason: reason || undefined } });
      list.reload();
    } catch (e) { alert((e as Error).message); }
  }

  return (
    <>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}>
        <input placeholder="Store name or slug…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option>
        </select>
        <button>Search</button>
      </form>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead><tr><th>#</th><th>Store</th><th>Tenant</th><th>Owner</th><th>Products</th><th>Orders</th><th>Status</th><th /></tr></thead>
        <tbody>
          {list.items.map((s) => (
            <tr key={s.id}>
              <td>{s.id}</td><td>{s.name}<br /><small className="muted">/{s.slug}</small></td>
              <td>{s.tenantName}<br /><small className="muted">{s.plan}</small></td><td>{s.ownerEmail ?? '—'}</td>
              <td>{fmt(s.products)}</td><td>{fmt(s.orders)}</td>
              <td><span className={`badge ${s.status}`}>{s.status}</span>{s.reason && <><br /><small className="muted">{s.reason}</small></>}</td>
              <td><button className={`small ${s.status === 'active' ? 'danger' : ''}`} onClick={() => toggle(s)}>{s.status === 'active' ? 'Suspend' : 'Activate'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.next && <button className="secondary" onClick={list.more}>Load more</button>}
    </>
  );
}

function Activity() {
  const [tenantId, setTenantId] = useState('');
  const [filter, setFilter] = useState('');
  const list = usePaged<AuditRow>('/admin/audit', { tenantId: filter });
  return (
    <>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setFilter(tenantId); }}>
        <input placeholder="Tenant id (optional)" inputMode="numeric" value={tenantId} onChange={(e) => setTenantId(e.target.value.replace(/\D/g, ''))} />
        <button>Filter</button>
      </form>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead><tr><th>Time</th><th>Action</th><th>By</th><th>Tenant</th><th>Target</th></tr></thead>
        <tbody>
          {list.items.map((a) => (
            <tr key={a.id}>
              <td>{when(a.createdAt)}</td><td><code>{a.action}</code></td><td>{a.actorEmail ?? 'anonymous'}</td>
              <td>{a.tenantId ?? '—'}</td><td>{a.targetType ? `${a.targetType} #${a.targetId}` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.next && <button className="secondary" onClick={list.more}>Load more</button>}
    </>
  );
}
