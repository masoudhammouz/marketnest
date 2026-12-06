import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';

interface CartItem {
  productId: number;
  storeId: number;
  storeName: string;
  title: string;
  price: string;
  lineTotal: string;
  currency: string;
  stockQty: number;
  quantity: number;
  available: number;
}

function CartLine({ item, busy, update, remove }: {
  item: CartItem;
  busy: boolean;
  update: (quantity: number) => void;
  remove: () => void;
}) {
  const [quantity, setQuantity] = useState(String(item.quantity));
  const max = Math.min(item.stockQty, 65_535);
  const canUpdate = !!item.available && max > 0;
  const name = `Quantity for ${item.title}`;

  return (
    <tr>
      <td>
        {item.available ? <Link to={`/products/${item.productId}`}>{item.title}</Link> : item.title}
        {!canUpdate && <div className="error">Unavailable</div>}
        {canUpdate && item.quantity > max && <div className="error">Only {max} available</div>}
      </td>
      <td>{item.price} {item.currency}</td>
      <td>
        <form className="commerce-actions" onSubmit={(event) => { event.preventDefault(); update(Number(quantity)); }}>
          <input aria-label={name} type="number" min={1} max={max} required value={quantity}
            disabled={busy || !canUpdate} onChange={(event) => setQuantity(event.target.value)} />
          <button className="small secondary" disabled={busy || !canUpdate || Number(quantity) === item.quantity}>Update</button>
        </form>
      </td>
      <td>{item.lineTotal} {item.currency}</td>
      <td><button className="small secondary" disabled={busy} onClick={remove} aria-label={`Remove ${item.title}`}>Remove</button></td>
    </tr>
  );
}

function subtotal(items: CartItem[]) {
  const cents = items.reduce((sum, item) => sum + BigInt(item.lineTotal.replace('.', '')), 0n);
  const amount = (cents < 0n ? -cents : cents).toString().padStart(3, '0');
  return `${cents < 0n ? '-' : ''}${amount.slice(0, -2)}.${amount.slice(-2)}`;
}

const readCart = () => api<{ items: CartItem[] }>('/cart');

export function CartPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<CartItem[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    readCart().then((result) => { if (current) setItems(result.items); })
      .catch((err: Error) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, []);

  async function change(productId: number, quantity?: number) {
    setBusy(true);
    setError('');
    try {
      await api(`/cart/items/${productId}`, quantity === undefined
        ? { method: 'DELETE' }
        : { method: 'PATCH', body: { quantity } });
      setItems((await readCart()).items);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const shippingCountry = String(data.get('country')).trim();
    const shippingCity = String(data.get('city')).trim();
    setBusy(true);
    setError('');
    try {
      const { orders } = await api<{ orders: { id: number }[] }>('/orders/checkout', {
        method: 'POST', body: { shippingCountry: shippingCountry || undefined, shippingCity: shippingCity || undefined },
      });
      navigate(orders.length === 1 ? `/orders/${orders[0].id}` : '/orders', { state: { placed: orders.length } });
    } catch (err) {
      setError((err as Error).message);
      const refreshed = await readCart().catch(() => null);
      if (refreshed) setItems(refreshed.items);
    } finally {
      setBusy(false);
    }
  }

  const stores = new Map<number, CartItem[]>();
  for (const item of items ?? []) {
    const group = stores.get(item.storeId) ?? [];
    group.push(item);
    stores.set(item.storeId, group);
  }
  const blocked = items?.some((item) => !item.available || item.stockQty < item.quantity);

  return (
    <>
      <h1>Cart</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {!items && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && <p>Your cart is empty. <Link to="/">Browse products</Link></p>}
      {[...stores].map(([id, storeItems]) => (
        <section className="commerce-section" key={id}>
          <h2>{storeItems[0].storeName}</h2>
          <div className="commerce-table">
            <table>
              <thead><tr><th>Product</th><th>Unit price</th><th>Quantity</th><th>Line total</th><th>Actions</th></tr></thead>
              <tbody>{storeItems.map((item) => <CartLine key={`${item.productId}:${item.quantity}`} item={item} busy={busy}
                update={(quantity) => change(item.productId, quantity)} remove={() => change(item.productId)} />)}</tbody>
              <tfoot><tr><th colSpan={3}>Subtotal</th><td colSpan={2}>{subtotal(storeItems)} {storeItems[0].currency}</td></tr></tfoot>
            </table>
          </div>
        </section>
      ))}
      {!!items?.length && (
        <section className="card">
          <h2>Checkout</h2>
          <p>Cash on delivery. {stores.size > 1 && `An order will be placed with each of the ${stores.size} stores.`}</p>
          <form className="commerce-checkout" onSubmit={checkout}>
            <label>Shipping country code
              <input name="country" placeholder="Use account country" pattern="[A-Za-z]{2}" maxLength={2} disabled={busy} />
            </label>
            <label>Shipping city (optional)<input name="city" maxLength={80} disabled={busy} /></label>
            {blocked && <p className="error">Update quantities or remove unavailable products to check out.</p>}
            <button disabled={busy || blocked}>Place {stores.size === 1 ? 'order' : 'orders'}</button>
          </form>
        </section>
      )}
    </>
  );
}
