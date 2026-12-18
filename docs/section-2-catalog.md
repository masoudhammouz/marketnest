# Section 2 — Store directory, catalogue and search

## What it covers
Public, read-only pages: no sign-in needed.

| Method | Path | Returns |
|---|---|---|
| GET | `/api/catalog/stores?q=&after=` | active stores |
| GET | `/api/catalog/stores/:slug/products?category=&q=&after=` | one store's active products |
| GET | `/api/catalog/categories?store=` | categories with product counts |
| GET | `/api/catalog/products/:id` | product details |
| GET | `/api/catalog/search?q=&category=&after=` | products across all stores |

Frontend: `/` (stores and search), `/stores/:slug`, `/products/:id`.

## Rules
- Stores are read through the view `active_stores`, so a suspended store and its products disappear.
- Only `is_active = 1` products are shown.
- These pages are public, so there is no tenant in the session. Store pages are scoped by `store_id`;
  the marketplace search reads across tenants on purpose and returns only public columns.
- All values are bound with `?`. `%` and `_` are escaped in `LIKE`; full-text operators are stripped.

## Indexes (`004_section2_catalog_indexes.sql`)

| Index | Query | Why |
|---|---|---|
| `ix_products_store` = (store_id, id) | one store's products | seek to the store and `id > :after`, rows already in id order |
| `ix_products_store_category` = (store_id, category, id) | store + category | two equalities, then a range on id |
| `ftx_products_title` | marketplace search | `LIKE '%word%'` cannot seek in a B-tree |

`is_active` is not indexed: about 95 % of the kit's products are active, so it filters almost nothing.
The price of the indexes is extra work on product inserts and on title or category changes.

## Pagination
Keyset: `WHERE id > :after ORDER BY id LIMIT n+1`. No `OFFSET`, so later pages do not read and
discard the earlier rows.

## LIKE vs FULLTEXT
The two do not return exactly the same rows. `LIKE '%ott%'` finds "cotton"; FULLTEXT matches whole
words or word beginnings (`cott*`) and ignores words under 3 characters here. We accept that for
indexed search. Elasticsearch can later add typo tolerance and ranking.

Results are ordered by id (to keep keyset paging), not by relevance, so MySQL may sort the matches.

## Transactions
None are needed: this section writes nothing, and each statement reads its own consistent snapshot.
A request that runs two statements (find the store, then its products) can see a change made between
them, which is harmless for browsing. Stock shown here is informational; checkout (Section 3) must
check it again.

## Measurements
The queries are in `db/explain/section2.sql`. They have **not been run yet**, so no plans or timings
are reported here. After migration 004 is applied, run this from `backend/`:
`npx tsx scripts/explain.ts section2` (it writes `db/explain/section2-results.txt`).

## Later
Redis cache for categories and popular pages.

## Search on Elasticsearch (bonus)
`SEARCH_ENGINE=es` sends `/api/catalog/search` to Elasticsearch and falls back to the MySQL FULLTEXT
search above when Elasticsearch is down. Same parameters, response and keyset paging. Details,
commands and the MySQL-vs-Elasticsearch measurements: `db/evidence/es/`.
