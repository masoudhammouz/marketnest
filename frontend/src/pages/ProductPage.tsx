import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';

interface Product {
  id: number; sku: string; title: string; category: string; price: string; stockQty: number;
  storeId: number; storeName: string; storeSlug: string; currency: string;
}

export function ProductPage() {
  const { id = '' } = useParams();
  const [product, setProduct] = useState<Product | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    setProduct(null);
    setError('');
    api<{ product: Product }>(`/catalog/products/${encodeURIComponent(id)}`)
      .then((r) => { if (current) setProduct(r.product); })
      .catch((e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [id]);

  if (error) {
    return (
      <section className="card">
        <h1>Product not found</h1>
        <p className="muted">{error === 'Product not found' ? 'This product does not exist or is no longer for sale.' : error}</p>
        <p><Link to="/">← Back to the shop</Link></p>
      </section>
    );
  }
  if (!product) return <p className="muted">Loading…</p>;
  return (
    <section className="card">
      <p><Link to={`/stores/${product.storeSlug}`}>← {product.storeName}</Link></p>
      <h1>{product.title}</h1>
      <p className="muted">{product.category} · SKU {product.sku}</p>
      <h2>{product.price} {product.currency}</h2>
      <span className={`badge ${product.stockQty > 0 ? 'active' : 'suspended'}`}>
        {product.stockQty > 0 ? `In stock (${product.stockQty})` : 'Out of stock'}
      </span>
      <AddToCart key={product.id} product={product} />
    </section>
  );
}

function AddToCart({ product }: { product: Product }) {
  const { user, ready } = useAuth();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState('');

  if (!ready || product.stockQty <= 0) return null;
  if (!user) return <p><Link to="/login" state={{ from: `/products/${product.id}` }}>Sign in to add to cart</Link></p>;
  if (user.role !== 'customer') return null;

  async function add() {
    setBusy(true);
    setAdded(false);
    setError('');
    try {
      await api('/cart/items', { method: 'POST', body: { productId: product.id, quantity: 1 } });
      setAdded(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="commerce-actions">
      <button disabled={busy} onClick={add}>{busy ? 'Adding…' : 'Add to cart'}</button>
      {added && <span role="status">Added. <Link to="/cart">View cart</Link></span>}
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  );
}
