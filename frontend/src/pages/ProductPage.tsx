import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';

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

  if (error) return <p className="error">{error} — <Link to="/">back to the shop</Link></p>;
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
    </section>
  );
}
