# v2 milestone 3 — Indexed search

Postgres retrieves normalized current and former names, global vocabulary alternatives, name postings, and CINs. The existing TypeScript ranker still decides which matches to accept and in what order. A read-only repeatable-read transaction keeps vocabulary, postings, and companies on one snapshot. State and status filters run after ranking so the recovery counts include stronger matches hidden by filters.

The spelling index stores each term alongside its variants with up to two characters removed. A typo and its original term can share a deletion key even when they have few trigrams in common. The shared ranker still enforces edit distance, ambiguity, and anchor rules. Migration 002 backfills the keys and maintains them when the existing snapshot importer replaces the catalog. Exact CINs use the primary key and end the lookup. A missing exact CIN can return shape-valid one-edit neighbors through a batched primary-key lookup.

## Parity

| Catalog | Terms | Distinct queries | Accepted hits | Filter checks | Ordered parity |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original, local Postgres | 38 | 3,229 | 4,814 | 12,908 | 100% |
| Original, Neon development sample | 38 | 109 | 286 | 428 | 100% |
| Synthetic, local Postgres 10,000 | 3,177 | 130 | 9,501 | 512 | 100% |
| Synthetic, local Postgres 100,000 | 28,100 | 130 | 98,124 | 512 | 100% |

Each check compares ordered results, match tiers and fields, suggestions, and applicable filter diagnostics against exhaustive search. Queries cover every original CIN and all original current and former names, the labeled relevance suite, intentional misses, and controlled CIN mistakes. A separate fixture verifies that a competing former-name spelling can suppress a correction even when the associated company fails the other search token.

At the default trigram threshold of 0.3, exact/prefix plus trigram lookup recovered 1,102 of 1,205 accepted hits (91.5%) across 329 distinct queries. It matched the full response for 279 queries. The similarity between `argo` and `agro` was 0.111, which would have dropped all three `Manthan Argo` hits. The deletion-key route preserved them. The trigram extension and index were used only in the disposable local experiment.

## Execution plans and limitations

- `EXPLAIN (ANALYZE, BUFFERS)` on Neon development showed primary-key CIN and company reads, normalized-name index probes, term-constrained posting index scans, and indexed deletion keys. The planner scanned the 38-row vocabulary for some exact and prefix probes. On the larger local catalogs it used the vocabulary indexes.
- Selective exact-name and prefix queries avoided sequential company scans at all three sizes. At 100,000 rows, the selective prefix loaded three companies. A selective exact name containing a common word still processed about 44,660 matching posting entries to rank one company. The broad synthetic query `Trading` loaded 41,472 candidates at that size.
- The deletion index grows with both vocabulary size and token length. It stored 1,398 entries on the original data, 165,957 at 10,000 companies, and 1,504,759 at 100,000.
- The synthetic catalogs retain the original records and add deterministic rare brands, common terms, duplicate names, similar spellings, aliases, states and statuses. The fixed sample establishes retrieval parity for those workloads. Local plans provide no measurement of deployed API latency, cold starts, or connection-pool behavior.

## Reproduce

Use Node 22 in the v2 worktree. PGlite is installed separately under ignored output and runs the actual Postgres engine locally. Each catalog lives in its own temporary database.

```sh
npm install --prefix output/playwright/indexed-db --no-package-lock --no-audit --no-fund @electric-sql/pglite@0.3.15
node scripts/verify-indexed-search.ts --local output/playwright/indexed-db/node_modules/@electric-sql/pglite
```

Append `600`, `10000`, or `100000` to run an individual catalog. For Neon, use the established gitignored development configuration and independently confirmed endpoint ID. Run `npm run db:migrate` and then `node --env-file=.env.local scripts/verify-indexed-search.ts --neon`. This mode checks the existing original dataset through the read-only runtime role. The script prints plans and aggregate counts.
