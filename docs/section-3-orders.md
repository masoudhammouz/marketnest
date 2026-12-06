# Section 3 · Cart and orders

Customers add products from the catalog, manage quantities in **Cart**, and review order status,
items, totals, shipping destination and payments in **Orders**. Checkout creates one order per
store, with amounts in each store's currency. The current payment method is cash on delivery.
New orders start as `pending`, and the kit's `authorized` payment status records the amount due on
delivery. Shipping fees and discounts default to zero.

## API

All routes require the customer role and use the signed-in user ID.

| Method and path | Input and result |
|---|---|
| `GET /api/cart` | Cart entries, current pricing, availability and stock |
| `POST /api/cart/items` | `{ productId, quantity }` adds that quantity to an entry |
| `PATCH /api/cart/items/:productId` | `{ quantity }` replaces an entry's quantity |
| `DELETE /api/cart/items/:productId` | Removes the entry and returns 204 |
| `POST /api/orders/checkout` | Optional `shippingCountry` and `shippingCity`. Country defaults to the customer's account country. Returns 201 with the created orders |
| `GET /api/orders?after=&limit=` | Order summaries sorted by descending ID with a keyset cursor |
| `GET /api/orders/:id` | Owned order with items and payments, or 404 |

## Data and transactions

Apply `db/migrations/005_section3_cart.sql` with the migration account before running this section.
The new cart table uses `(user_id, product_id)` for cart reads, line updates and checkout cleanup.
It stores the product's tenant and store from the catalog, with foreign keys for the user, store
and product. The store and product indexes serve those foreign keys. The course schema is reused
for orders, order items and payments. History uses `customer_links` and existing order indexes.
Store, tenant and customer IDs must all agree when reading orders.

Each cart write acquires a row lock on the account inside `withTransaction`. That same lock
serializes checkout with cart changes and prevents duplicate orders from simultaneous checkout
requests against one cart. In the checkout transaction, products are updated in ascending ID order
using a stock predicate. Prices are read while the product locks are held and summed in integer
cents. `customerIdInStore` resolves the shopper in each store. Orders, lines, payment records,
stock changes and cart cleanup commit together. An unavailable store, insufficient stock or any
failed insert rolls back the entire checkout.

## Query plans

Set sample IDs in `db/explain/section3.sql` to a test shopper and order, then run
`npx tsx scripts/explain.ts section3` from `backend` against the configured database. The script
records the cart, history, ownership check and order item plans. Test with orders placed in two
stores and with a product that runs out after being added to the cart.
