import { Link } from 'react-router-dom';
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
