# Speed check: shopdb_full

2026-12-15 09:04 UTC. 6000005 orders, 43999992 events. Store 1 (rodriguez-figueroa-and-sanchez-market-1), the largest store. Median of 5 runs after one warm-up, measured at the client (HTTP + JSON).

## Store pages and checkout (target < 1 s)

| Call | Median (ms) | Max (ms) | Result |
|---|---:|---:|---|
| stores list | 3 | 5 | OK |
| store 1 products, page 1 | 3 | 3 | OK |
| store 1 products, page 2 | 3 | 3 | OK |
| store 1 categories | 7 | 8 | OK |
| product page | 2 | 2 | OK |
| add to cart | 12 | 13 | OK |
| cart | 3 | 3 | OK |
| checkout (1 item) | 17 | 18 | OK |
| my orders | 3 | 3 | OK |
| order details | 6 | 7 | OK |

## Search and dashboards (target < 2 s)

| Call | Median (ms) | Max (ms) | Result |
|---|---:|---:|---|
| search "Travel" | 15 | 17 | OK |
| search "Organic Cotton" | 8 | 8 | OK |
| seller: products of store 1 | 34 | 35 | OK |
| seller: pending orders of store 1 | 4 | 4 | OK |
| seller: all orders of store 1 | 12 | 142 | OK |
| seller: sales, last 30 days | 323 | 460 | OK |
| seller: sales, last 90 days | 1148 | 1528 | OK |
| admin: stats | 588 | 588 | OK |
| admin: users | 4 | 4 | OK |
| admin: stores | 580 | 650 | OK |
| admin: audit | 3 | 4 | OK |

Every call is within its target.
