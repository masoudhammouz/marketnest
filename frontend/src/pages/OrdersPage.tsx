import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, qs, type Page } from '../api';

interface OrderSummary {
  id: number;
  orderNumber: string;
  storeName: string;
  status: string;
  total: string;
  currency: string;
  itemCount: number;
  createdAt: string;
}

interface Order extends OrderSummary {
  subtotal: string;
  shippingFee: string;
  discount: string;
  shippingCity: string | null;
  shippingCountry: string;
  updatedAt: string;
  items: { id: number; title: string; quantity: number; unitPrice: string; lineTotal: string }[];
  payments: { id: number; provider: string; status: string; amount: string; currency: string }[];
}

function OrderConfirmation() {
  const placed = (useLocation().state as { placed?: number } | null)?.placed;
  if (!placed) return null;
  return <p role="status">{placed === 1 ? 'Order placed.' : `${placed} orders placed.`}</p>;
}

const readOrders = (after?: number) => api<Page<OrderSummary>>(`/orders${qs({ after })}`);
const stamp = (date: string) => new Date(date).toLocaleString();

export function OrdersPage() {
  const [page, setPage] = useState<Page<OrderSummary> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    readOrders().then((result) => { if (current) setPage(result); })
      .catch((err: Error) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, []);

  async function loadMore() {
    if (!page?.nextAfter) return;
    setBusy(true);
    setError('');
    try {
      const next = await readOrders(page.nextAfter);
      setPage({ items: [...page.items, ...next.items], nextAfter: next.nextAfter });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Orders</h1>
      <OrderConfirmation />
      {error && <p className="error" role="alert">{error}</p>}
      {!page && !error && <p className="muted">Loading…</p>}
      {page?.items.length === 0 && <p>You have no orders yet. <Link to="/">Browse products</Link></p>}
      {!!page?.items.length && (
        <div className="commerce-table">
          <table>
            <thead><tr><th>Order</th><th>Store</th><th>Placed</th><th>Status</th><th>Total</th></tr></thead>
            <tbody>{page.items.map((order) => (
              <tr key={order.id}>
                <td><Link to={`/orders/${order.id}`}>{order.orderNumber}</Link></td>
                <td>{order.storeName}</td><td>{stamp(order.createdAt)}</td>
                <td><span className="badge">{order.status}</span></td><td>{order.total} {order.currency}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {page?.nextAfter && <button className="secondary" disabled={busy} onClick={loadMore}>Load more</button>}
    </>
  );
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const [result, setResult] = useState<{ id: string; order?: Order; error?: string } | null>(null);

  useEffect(() => {
    let current = true;
    api<{ order: Order }>(`/orders/${encodeURIComponent(id)}`)
      .then(({ order }) => { if (current) setResult({ id, order }); })
      .catch((err: Error) => { if (current) setResult({ id, error: err.message }); });
    return () => { current = false; };
  }, [id]);

  const order = result?.id === id ? result.order : undefined;
  const error = result?.id === id ? result.error : undefined;

  return (
    <>
      <p><Link to="/orders">← All orders</Link></p>
      <OrderConfirmation />
      {error && <p className="error" role="alert">{error}</p>}
      {!order && !error && <p className="muted">Loading…</p>}
      {order && (
        <section className="card">
          <h1>Order {order.orderNumber}</h1>
          <p>{order.storeName} · <span className="badge">{order.status}</span></p>
          <p>Placed {stamp(order.createdAt)} · Updated {stamp(order.updatedAt)}</p>
          <p>Shipping to {[order.shippingCity, order.shippingCountry].filter(Boolean).join(', ')}</p>
          <div className="commerce-table">
            <table>
              <thead><tr><th>Product</th><th>Quantity</th><th>Unit price</th><th>Line total</th></tr></thead>
              <tbody>{order.items.map((item) => <tr key={item.id}><td>{item.title}</td><td>{item.quantity}</td>
                <td>{item.unitPrice} {order.currency}</td><td>{item.lineTotal} {order.currency}</td></tr>)}</tbody>
            </table>
          </div>
          <dl className="commerce-totals">
            <dt>Subtotal</dt><dd>{order.subtotal} {order.currency}</dd>
            <dt>Shipping</dt><dd>{order.shippingFee} {order.currency}</dd>
            <dt>Discount</dt><dd>{order.discount} {order.currency}</dd>
            <dt><strong>Total</strong></dt><dd><strong>{order.total} {order.currency}</strong></dd>
          </dl>
          <h2>Payments</h2>
          {order.payments.length === 0 && <p>No payments recorded.</p>}
          {order.payments.map((payment) => <p key={payment.id}>
            {payment.provider === 'cod' ? 'Cash on delivery' : payment.provider.replaceAll('_', ' ')} · {payment.amount} {payment.currency} ·{' '}
            {payment.provider === 'cod' && payment.status === 'authorized' ? 'Due on delivery' : payment.status}
          </p>)}
        </section>
      )}
    </>
  );
}
