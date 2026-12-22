# Speed check: shopdb_full

2026-12-22 00:27 UTC. 6000009 orders, 44016061 events. Store 1 (rodriguez-figueroa-and-sanchez-market-1), the largest store. Median of 5 runs after one warm-up, measured at the client (HTTP + JSON).

## Store pages and checkout (target < 1 s)

| Call | Median (ms) | Max (ms) | Result |
|---|---:|---:|---|
| stores list | 3 | 5 | OK |
| store 1 products, page 1 | 4 | 4 | OK |
| store 1 products, page 2 | 3 | 3 | OK |
| store 1 categories | 6 | 6 | OK |
| product page | 2 | 2 | OK |
| add to cart | 16 | 18 | OK |
| cart | 3 | 3 | OK |
| checkout (1 item) | 22 | 30 | OK |
| my orders | 3 | 3 | OK |
| order details | 4 | 4 | OK |

## Search and dashboards (target < 2 s)

| Call | Median (ms) | Max (ms) | Result |
|---|---:|---:|---|
| search "Travel" | 17 | 21 | OK |
| search "Organic Cotton" | 9 | 12 | OK |
| seller: products of store 1 | 25 | 26 | OK |
| seller: pending orders of store 1 | 3 | 3 | OK |
| seller: all orders of store 1 | 4 | 4 | OK |
| seller: sales, last 30 days | 345 | 489 | OK |
| seller: sales, last 90 days | 1280 | 1761 | OK |
| admin: stats | 577 | 588 | OK |
| admin: users | 2 | 2 | OK |
| admin: stores | 644 | 662 | OK |
| admin: audit | 3 | 4 | OK |

Every call is within its target.
