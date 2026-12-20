# T04 rollback evidence — shopdb_full

Run: 2026-12-20T16:16:02.848Z
MySQL 8.0.46-0ubuntu0.24.04.6; session isolation REPEATABLE-READ; 202 stores and 6000009 orders before the demo.

## Stock shortage in the second store (HTTP 409)

| Metric | Before | After rollback |
|---|---:|---:|
| orders | 0 | 0 |
| order_total | 0.00 | 0.00 |
| items | 0 | 0 |
| item_total | 0.00 | 0.00 |
| payments | 0 | 0 |
| payment_total | 0.00 | 0.00 |
| stock_first | 5 | 5 |
| stock_second | 1 | 1 |
| cart_rows | 2 | 2 |
| cart_quantity | 4 | 4 |
| cart_contents | 60004:2,60005:2 | 60004:2,60005:2 |
| customers | 0 | 0 |
| customer_links | 0 | 0 |

## Injected MySQL error at second order (errno 1644, HTTP 500)

| Metric | Before | Inside transaction | After rollback |
|---|---:|---:|---:|
| orders | 0 | 1 | 0 |
| order_total | 0.00 | 20.00 | 0.00 |
| items | 0 | 1 | 0 |
| item_total | 0.00 | 20.00 | 0.00 |
| payments | 0 | 1 | 0 |
| payment_total | 0.00 | 20.00 | 0.00 |
| stock_first | 5 | 3 | 5 |
| stock_second | 5 | 3 | 5 |
| cart_rows | 2 | 2 | 2 |
| cart_quantity | 4 | 4 | 4 |
| cart_contents | 60004:2,60005:2 | 60004:2,60005:2 | 60004:2,60005:2 |
| customers | 0 | 2 | 0 |
| customer_links | 0 | 2 | 0 |

## Injected MySQL error at cart deletion (errno 1644, HTTP 500)

| Metric | Before | Inside transaction | After rollback |
|---|---:|---:|---:|
| orders | 0 | 2 | 0 |
| order_total | 0.00 | 40.00 | 0.00 |
| items | 0 | 2 | 0 |
| item_total | 0.00 | 40.00 | 0.00 |
| payments | 0 | 2 | 0 |
| payment_total | 0.00 | 40.00 | 0.00 |
| stock_first | 5 | 3 | 5 |
| stock_second | 5 | 3 | 5 |
| cart_rows | 2 | 0 | 2 |
| cart_quantity | 4 | 0 | 4 |
| cart_contents | 60004:2,60005:2 | null | 60004:2,60005:2 |
| customers | 0 | 2 | 0 |
| customer_links | 0 | 2 | 0 |

PASS: all attempts rolled back; committed fixture values match their respective baseline.
