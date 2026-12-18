# Elasticsearch product search (Hossam, bonus)

Product search can run on **MySQL FULLTEXT** (default) or on **Elasticsearch**. Same API, same
response, same keyset paging. This folder holds the evidence that compares them.

```
GET /api/catalog/search?q=cotton
        │  SEARCH_ENGINE=es ?
        ├─ yes ─> Elasticsearch finds the product ids ──> MySQL reads those rows by primary key ──> response
        │           (down, slow, or no index yet?) ──────────────┐
        └─ no ──────────────────────────────────────────────────┴─> MySQL FULLTEXT (ftx_products_title)
```

- Elasticsearch only decides **which ids match**. Price, stock and visibility come from MySQL, so a
  product deactivated or a store suspended after the last sync disappears at once instead of being shown.
- The response header `X-Search-Engine: es | mysql` says which engine answered (Network tab in the browser).

## Commands

```bash
# repo root, Docker running
docker compose up -d                 # Elasticsearch (+ Kibana); wait until http://localhost:9200 answers
npm run es-sync                      # copy products: the database in backend/.env
npm run full:es-sync                 # copy products: shopdb_full (backend/.env.full)
npm run search-compare               # MySQL vs Elasticsearch, same searches -> compare-<db>.md
npm run full:search-compare

# use Elasticsearch in the app: set SEARCH_ENGINE=es (and ES_URL if not localhost:9200)
#   PowerShell:  $env:SEARCH_ENGINE="es"; npm run full:dev:api
#   bash:        SEARCH_ENGINE=es npm run full:dev:api
```

`es-sync` builds a **new** index (`mn-products-<time>`), fills it with the bulk API in batches of 2000
(`--batch=N`), compares the document count, then moves the alias `mn-products` to it and deletes the
old index. Searches keep working during a run, and a failed run changes nothing. Run it again after
products change: it is a full rebuild, not live replication.

## The index

| Field | Type | Why |
|---|---|---|
| `title` | `text` (lowercase, accent-insensitive) + `.keyword` + `.prefix` | whole-word match, exact value, and word-beginning match (`cott` finds `Cotton`, like MySQL's `+cott*`) |
| `category`, `store_slug`, `currency` | `keyword` | exact filters |
| `price` | `scaled_float` | money in cents, no float drift |
| `stock_qty`, `store_id`, `id` | `integer` / `long` | filters and the keyset sort |
| `store_name` | `text` + `.keyword` | |

Only **active products of active stores** (the view `active_stores`) are copied. Words under 3 letters
are ignored in both engines, so both answer the same way.

## What to show in the video (about 1.5 minutes)

1. `docker compose up -d`, then `npm run full:es-sync`: the progress line and `Done: N documents in S s`.
2. Browser, search "cotton" with `SEARCH_ENGINE=es`: Network tab, response header `X-Search-Engine: es`.
3. `npm run full:search-compare`: the table with both medians. The saved file is
   `db/evidence/es/compare-shopdb_full.md`.
4. Stop Elasticsearch (`docker compose stop elasticsearch`), search again: it still works and the
   header changes to `mysql`. Start it again afterwards.

## Limits

- Results are ordered by `id`, not by relevance, so paging stays a keyset like everywhere else. Elasticsearch
  could rank by score and tolerate typos (`fuzziness`); that would change the result order, so it is left out.
- A product activated after the last `es-sync` is not found until the next sync.
- Elasticsearch runs with security off on `localhost` only (the repo's `docker-compose.yml`): demo setup.
