# Search: MySQL FULLTEXT vs Elasticsearch on `shopdb_full`

- generated 2026-12-18 16:51 UTC, 60,002 products in MySQL
- 15 timed runs per search and engine after 3 warm-up runs; the table shows the **median** in ms
- first page of 20 results, the same query shape as `GET /api/catalog/search`
- **MySQL**: `MATCH(title) AGAINST (+word* ... IN BOOLEAN MODE)` on `ftx_products_title`, joined with `active_stores`
- **Elasticsearch**: the query on index `mn-products` plus one primary-key read in MySQL for current price and stock (what the API does). "engine" is Elasticsearch's own `took` for the query alone
- hits = all matching products (the page above shows the first 20)
- reproduce: `npm run full:search-compare`

| search | hits MySQL | hits ES | MySQL ms | Elasticsearch ms | ES engine ms | same first page |
|---|---|---|---|---|---|---|
| cotton | 3,846 | 3,846 | 10 | 7.4 | 2.0 | yes |
| hoodie | 598 | 598 | 3.2 | 7.3 | 2.0 | yes |
| leather boots | 54 | 54 | 3.1 | 6.7 | 2.0 | yes |
| olive oil | 656 | 656 | 3.2 | 5.7 | 1.0 | yes |
| smart watch | 835 | 835 | 4.0 | 6.1 | 1.0 | yes |
| organic honey | 36 | 36 | 2.7 | 6.0 | 1.0 | yes |
| yoga mat | 911 | 911 | 3.9 | 6.2 | 1.0 | yes |
| bamboo | 3,801 | 3,801 | 10 | 6.7 | 1.0 | yes |
| coffee beans | 695 | 695 | 3.3 | 5.6 | 1.0 | yes |
| deluxe ring | 62 | 62 | 2.7 | 5.3 | 1.0 | yes |

Median over all searches: MySQL 3.3 ms, Elasticsearch 6.2 ms (query alone 1.0 ms).
