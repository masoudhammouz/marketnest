# Bonus: product search on Elasticsearch

## Design
- **Same API, two engines.** `GET /api/catalog/search` uses MySQL FULLTEXT by default. With `SEARCH_ENGINE=es` it asks
  Elasticsearch. Same parameters, same response, same keyset paging (ordered by `id`). The response header
  `X-Search-Engine` tells which engine answered.
- **Alias and rebuild.** `npm run full:es-sync` builds a new index (`mn-products-<time>`) with the bulk API, checks the
  document count, then moves the alias `mn-products` to it and deletes the old one. Search never stops, and a failed run
  changes nothing.
- **Prefix search.** Titles are indexed with an edge n-gram analyzer (2 to 15 characters, lowercase, accent-insensitive),
  so `cott` finds `Cotton`, like MySQL's `+cott*`. Words under 3 letters are ignored in both engines.
- **Ids from Elasticsearch, rows from MySQL.** Elasticsearch only returns the matching product ids. One primary-key query
  in MySQL then reads title, price and stock, so these are never stale, and a deactivated product or a suspended store
  disappears at once.
- **Fallback.** If Elasticsearch is down, slow or has no index, the request is answered by MySQL FULLTEXT.

## Comparison (`shopdb_full`, 60,002 products, median of 15 runs, first page of 20)
| Search | Hits | MySQL ms | Elasticsearch ms (end to end) | Elasticsearch engine ms |
|---|---|---|---|---|
| cotton | 3,846 | 10 | 7.4 | 2.0 |
| bamboo | 3,801 | 10 | 6.7 | 1.0 |
| yoga mat | 911 | 3.9 | 6.2 | 1.0 |
| smart watch | 835 | 4.0 | 6.1 | 1.0 |
| olive oil | 656 | 3.2 | 5.7 | 1.0 |
| hoodie | 598 | 3.2 | 7.3 | 2.0 |
| coffee beans | 695 | 3.3 | 5.6 | 1.0 |
| deluxe ring | 62 | 2.7 | 5.3 | 1.0 |
| leather boots | 54 | 3.1 | 6.7 | 2.0 |
| organic honey | 36 | 2.7 | 6.0 | 1.0 |
| **Median** | | **3.3** | **6.2** | **1.0** |

Source: `db/evidence/es/compare-shopdb_full.md`. "End to end" is what the API does (Elasticsearch plus the MySQL read).
"Engine" is Elasticsearch's own `took` for the query alone, with 1 ms resolution.

## Reading
- **Identical results:** all 10 searches return the same number of hits and the same first page in both engines.
- **The engine alone is faster:** 1-2 ms in Elasticsearch against 2.7-10 ms in MySQL. MySQL slows down with frequent words
  (about 10 ms for the two words with about 3,800 hits, 2.7-4.0 ms for the others), while the Elasticsearch query stays at 1-2 ms.
- **End to end, MySQL is faster at this size:** median 3.3 ms against 6.2 ms, and MySQL wins 8 of the 10 searches.
  Elasticsearch is ahead only on the two frequent words (7.4 against 10 ms for cotton, 6.7 against 10 ms for bamboo).
  The 4-5 ms between the engine time and the end-to-end time is the HTTP call, the JSON and the primary-key read in
  MySQL together; the script does not time them separately.
- **Limits:** 60,002 products is small, and MySQL FULLTEXT is already fast on it. Our search sorts by `id` and does not use
  fuzziness, so relevance ranking and typo tolerance are not enabled.
- **Why keep it:** we expect Elasticsearch to pay off as the catalogue and the search features grow (typo tolerance, relevance,
  facets). That is an expectation, not something these measurements show.
