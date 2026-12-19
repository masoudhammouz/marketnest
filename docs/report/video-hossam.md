# Video script: Hossam (about 2.5 minutes)

Speaker: Hossam. Screen: Masoud's laptop (MySQL with `shopdb_full`, Docker, the repo in VS Code).
The text under "Say" is the content; say it in your own words.

## Before recording (not on camera)
- Do **not** run `bash db/evidence/t01/run.sh full` or `npm run full:search-compare` while recording: they overwrite
  `results-shopdb_full.md` and `compare-shopdb_full.md`, which hold the numbers used in the report. If you want to run the
  comparison live anyway, restore the file afterwards: `git restore db/evidence/es/compare-shopdb_full.md`.
- MySQL is running with `shopdb_full`, and `docker compose up -d` has been run (Elasticsearch on http://localhost:9200).
- Open in VS Code, as Markdown preview (Ctrl+Shift+V): `db/evidence/t01/results-shopdb_full.md` and
  `db/evidence/es/compare-shopdb_full.md`.
- Open a terminal in the repo root, and the MySQL client ready: `mysql -u db102 -p shopdb_full` (type the password off screen).
- Do a dry run of the live steps once before recording, so you know how long they take.

## Part 1: T01, the 10 slowest queries (0:00 - 1:15)

**Screen:** the terminal in the repo root.

**Say:** "Hi, I am Hossam. My part is finding the slowest queries. One command does it all: it clears the statistics
table of MySQL, runs the course workload for five minutes on the full data, ranks the statements, and runs EXPLAIN ANALYZE
on each one."

**Type (show only, do not run):**
```
bash db/evidence/t01/run.sh full
```
**Say:** "We already ran it on this laptop, so I show the result."

**Screen:** `results-shopdb_full.md`, scroll to the **Ranking** table.

**Say:** "We rank by total time, not by the slowest single call, because that is what an index can save. The first four
statements are all on the `events` table, 43 million rows, and together with number 2 they are 95 percent of the time
of the top ten. Most of them were killed by our 20 second limit, so the real cost is even higher."

**Screen:** terminal, MySQL prompt. Run live (about 5 seconds):
```
EXPLAIN ANALYZE SELECT id, store_id, status, total, created_at FROM orders WHERE order_number = 'S026-00027669'\G
```
**Say:** "Number 2: find an order by its order number. Look at the plan: Table scan on orders, 6 million rows read
to return one. There is no index on order_number, and our store_id indexes cannot help because the query has no store.
This is the root cause, and T02 will test a unique index on it."

*If T02's index on `order_number` is already applied on this laptop, the live plan will show an index lookup. Then say:
"This is after the fix; before it, the same query read 6 million rows", and show the **#2** plan in the results file.*

**Screen:** the **Summary for T02** table at the end of the results file.

**Say:** "For every statement we wrote the root cause and the index to try. Saif designs and measures them in T02."

## Part 2: Elasticsearch bonus (1:15 - 2:30)

**Screen:** terminal in the repo root.

**Say:** "The bonus: product search on Elasticsearch. First we copy the products from MySQL."

**Type:**
```
npm run full:es-sync
```
**Say:** "It builds a new index with the bulk API, checks the document count, then switches an alias to it, so search never stops."
Wait for the line `Done: ... documents`.

**Type** (a second terminal; bash form, use the PowerShell form below on Windows):
```
SEARCH_ENGINE=es npm run full:dev:api
```
PowerShell: `$env:SEARCH_ENGINE="es"; npm run full:dev:api`. Start the website in another terminal: `npm run dev:web`.

**Screen:** browser at http://localhost:5173, search "cotton", with DevTools open (F12) on the **Network** tab.
Click the `search?q=cotton` request and show **Response Headers**: `X-Search-Engine: es`.

**Say:** "Same website, same API. This header shows that Elasticsearch answered. Elasticsearch only finds the ids; MySQL
reads the rows, so price and stock are always current. If Elasticsearch is down, the request falls back to MySQL."

*Optional, if time allows (10 seconds):* `docker compose stop elasticsearch`, search again, the header becomes
`X-Search-Engine: mysql`. Then `docker compose start elasticsearch`.

**Screen:** `compare-shopdb_full.md`, the table.

**Say:** "We compared the same ten searches on both engines. The results are identical: same hits, same first page.
Elasticsearch alone answers in 1 to 2 milliseconds; MySQL takes 3 to 10, and it is slower for frequent words like cotton.
But end to end, with the MySQL read and the HTTP call, MySQL is still faster at this size: 3.3 against 6.2 milliseconds.
So Elasticsearch is not faster here yet; it should pay off as the catalogue grows and when we add typo tolerance and
relevance. Thank you."

## Timing
| Part | Time |
|---|---|
| Intro and the command | 0:00 - 0:20 |
| Ranking table | 0:20 - 0:45 |
| Live plan of #2 and the T02 summary | 0:45 - 1:15 |
| `es-sync` and the website with the header | 1:15 - 2:00 |
| Comparison table and conclusion | 2:00 - 2:30 |
