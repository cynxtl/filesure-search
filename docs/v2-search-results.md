# FileSure v1 and v2 search results

The original v1/v2 comparison below is a historical record. Its browser, latency and storage measurements predate the final correctness and usability passes. For the latest local relevance and retrieval verification, see the [phase 3 review](v2-phase-3-review.md).

## Relevance

Both versions used the original 600 records and the same labeled cases. V1 came from `v1.0.0` at `422e368`. V2 used the existing ranker and indexed retrieval. The sweep recovered 600/600 current names, 90/90 former names, and 600/600 exact CINs in both versions. Each one-edit CIN cohort retained 600/600 intended suggestions. Both versions recovered 526/690 controlled two-word transpositions, and all 60 original negative queries stayed empty.

| Labeled cohort | Cases | V1 full recall | V2 full recall |
| --- | ---: | ---: | ---: |
| One insertion, deletion, substitution, or swap | 128 | 100% | 100% |
| Two edits in one word with an exact supporting word | 32 | 0% | 100% |
| Two edits in a standalone word | 23 | 0% | 0% |
| Former-name typo | 24 | 100% | 100% |
| Short typo with an exact supporting word | 22 | 100% | 100% |
| Ambiguous brand | 23 | 100% | 100% |
| Shared company name | 24 | 100% | 100% |

The 23 standalone cases gained 23 correct spelling suggestions in v2. Suggestions are counted separately from ranked results. The 55 expanded negative queries produced zero matches or suggestions in both versions. Top-five precision was 100% in the cohorts that returned results. Broad brands can have many equally relevant companies, so top-five recall for those brands was 18.97% in both versions. The [accuracy report](v2-milestone-1-relevance.md) describes the labeling and precision denominator.

Indexed and exhaustive ranking matched exactly on 3,229 original-catalog queries with 4,814 accepted hits, 130 queries at 10,000 records with 9,501 accepted hits, and 130 queries at 100,000 records with 98,124 accepted hits. The checks included result order, suggestions and filter diagnostics. The large-catalog results cover a fixed synthetic sample.

## Guarded two-word correction

This follow-up compares the pre-change v2 ranker with the guarded fallback on the same 600 records, 690 name fields and 38 core terms. The generator varies deletions, insertions, substitutions and swaps at three positions. Labels contain all CINs whose registered or former name includes the original words. Full recall counts recovered labeled CINs across the complete ranked result set. Suggestions are measured separately.

| Generated cohort | Cases | Prior recall | Guarded recall |
| --- | ---: | ---: | ---: |
| Two-word queries, all edit combinations | 14,876 | 55.8% | 94.1% |
| Two edited words with additional exact words | 7,486 | 76.1% | 97.9% |
| Deletion plus swap in a two-word query | 930 | 60.3% | 93.7% |
| Three edited words | 1,872 | 0% | 0% |

The two-word cohort retained 100% precision against its generated labels and gained 183 suggestions whose follow-up results all matched those labels. The cohort with additional exact words gained 32 such suggestions. All 331 cases in the established relevance benchmark retained their results, order, and suggestions. The exploratory two-word swap sweep recovered 690/690 source CIN observations, up from 637/690 immediately before this change.

The 55 established negatives and 432 generated cross-company negatives returned zero matches or suggestions. A stress test of overlapping spellings produced 80 negative intended cases with a plausible alternate phrase. The baseline already returned results for 36 of those cases. The fallback added zero automatic matches there and offered 44 suggestions that would be wrong under the absent intent. That ambiguity is why the suggested phrase requires a separate user action. These are controlled-query results on a small vocabulary. Real-world accuracy, broader vocabularies, and user intent remain unmeasured.

The local PGlite parity run compared exhaustive ranking with the actual SQL indexes on 3,237 original-catalog queries and 138 queries against a 10,000-record synthetic catalog. It checked result order, spelling suggestions and filter diagnostics, including targeted ambiguity fixtures.

Run the same generated sweep from the v2 worktree. An optional positional argument points to a prior ranker module exporting `createCompanySearch`. Keep its sibling imports available. With a baseline, the evaluator asserts that existing nonempty results and spelling suggestions are identical.

```sh
node scripts/evaluate-multiword-typos.mjs
node scripts/evaluate-relevance.ts
node scripts/evaluate-search.ts
node scripts/verify-indexed-search.ts --local output/playwright/indexed-db/node_modules/@electric-sql/pglite 600 10000
```

## Browser comparison on loopback

Playwright ran both production builds on the same Windows machine using Chromium. Each version had ten fresh browser contexts for navigation to first usable `Manthan` results and 100 warm searches after ten warm-up searches. Warm input-to-results latency includes the 150 ms v2 debounce. Fresh contexts cleared browser cache. The local Postgres process was already running, so these fresh-browser runs are separate from Neon cold starts.

| Measurement | V1 | V2 |
| --- | ---: | ---: |
| Initial transferred bytes through first results, median | 172,096 | 68,546 |
| Initial response payload bytes, median | 170,596 | 66,446 |
| Fresh browser, navigation to results median / max | 71.5 / 77.1 ms | 236.25 / 244.3 ms |
| Warm input to results median / p95 | 0.6 / 1.1 ms | 161.65 / 172.0 ms |

Loopback served uncompressed responses. V1 transferred 116,878 payload bytes of catalog JSON. V2 transferred 302 bytes of filter options and 6,334 bytes for the first search page. The initial loopback transfer dropped 60%, while warm searches took longer. The timings include changes a user waits for, including DOM updates and debounce.

## Indexed retrieval and faceted filtering

Each scale used a separate in-memory PGlite 0.3.15 database on Node 22.18 and an AMD Ryzen 9 6900HS with about 16 GB RAM. Ten warm-up requests preceded 100 measured requests per scale, with 20 requests per scenario, interleaved in a fixed order. The real API handler, ranker, filters and pagination ran in-process. Database time includes PGlite calls and row decoding. Elapsed time also includes ranking, filters, sorting and response serialization. There is no external network in these timings.

| Scale | Query scenario | Median / p95 elapsed | SQL-path p95 | Candidates / accepted / visible |
| ---: | --- | ---: | ---: | ---: |
| 600 | Exact CIN | 1.33 / 1.74 ms | 1.52 ms | 1 / 1 / 1 |
| 600 | Prefix | 3.10 / 3.40 ms | 3.02 ms | 20 / 20 / 20 |
| 600 | Full name with common word | 2.98 / 3.28 ms | 2.84 ms | 5 / 5 / 5 |
| 600 | Broad | 3.32 / 3.81 ms | 3.22 ms | 33 / 33 / 33 |
| 600 | Broad with facets and sort | 3.33 / 4.18 ms | 3.64 ms | 33 / 33 / 0 |
| 10,000 | Exact CIN | 1.53 / 1.83 ms | 1.50 ms | 1 / 1 / 1 |
| 10,000 | Prefix | 2.83 / 3.36 ms | 2.90 ms | 1 / 1 / 1 |
| 10,000 | Full name with common word | 7.54 / 8.80 ms | 8.32 ms | 1 / 1 / 1 |
| 10,000 | Broad | 65.02 / 70.60 ms | 54.92 ms | 3,972 / 3,972 / 3,972 |
| 10,000 | Broad with facets and sort | 64.07 / 67.65 ms | 53.02 ms | 3,972 / 3,972 / 363 |
| 100,000 | Exact CIN | 1.72 / 3.62 ms | 3.24 ms | 1 / 1 / 1 |
| 100,000 | Prefix | 3.04 / 6.50 ms | 5.94 ms | 3 / 1 / 1 |
| 100,000 | Full name with common word | 63.08 / 75.26 ms | 74.57 ms | 1 / 1 / 1 |
| 100,000 | Broad | 737.49 / 822.38 ms | 627.57 ms | 41,472 / 41,472 / 41,472 |
| 100,000 | Broad with facets and sort | 738.99 / 1,044.69 ms | 856.41 ms | 41,472 / 41,472 / 6,502 |

`Manthan` was the broad case at 600; `Trading` was used at both synthetic sizes. The faceted payload applied Maharashtra, Active, Private limited, a minimum capital of ₹5,00,000, and descending capital sort. Its zero-result 600-row case exercises recovery. All result totals are before pagination. The measured broad queries returned less than 6.4 kB of JSON per first page at every size.

Representative `EXPLAIN ANALYZE` plans at 100,000 used indexed company reads. The prefix visited three posting entries. `Velabyorza Trading Private Limited` visited approximately 44,660 postings to return one company. `Trading` visited 44,658 postings and loaded 41,472 companies. The 100,000-row faceted workload exceeded the proposed 750 ms p95 target even locally. Its SQL-path p95 was already 856.41 ms, so the excess cannot be attributed solely to facet computation. Across 53 separate nonempty name queries with at most 20 accepted matches, the 100,000-row parity sample loaded six company candidates at p95 and ten at most. This met the proposed candidate-count target for that fixed sample.

### Import and storage

Storage below is actual Postgres relation size, including index pages, on fresh local catalogs. Database size includes PostgreSQL system objects. Import timing covers the validated snapshot transaction including creation of derived index entries. CSV parsing and `ANALYZE` are separate.

| Rows | Validate CSV | Import | Analyze | Database bytes | Catalog relation bytes | Deletion-key relation / index bytes | Deletion keys |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 600 | 25.7 ms | 85.3 ms | 69.3 ms | 8,380,943 | 884,736 | 221,184 / 114,688 | 1,398 |
| 10,000 | 142.8 ms | 2,975.1 ms | 142.3 ms | 34,521,615 | 27,017,216 | 19,685,376 / 10,993,664 | 165,957 |
| 100,000 | 1,014.0 ms | 35,855.2 ms | 575.3 ms | 253,084,175 | 245,587,968 | 176,013,312 / 97,443,840 | 1,504,759 |

Catalog checksums matched regenerated CSVs. The generator retains the original records and uses a deterministic modular permutation of record IDs for rare brands, alongside common names, duplicate patterns and close spellings. Added rows all use `PTC` and the same incorporation date, so the synthetic results stress lexical variety and status, state and capital filtering more than the distribution of company types and dates.

| Records | SHA-256 |
| ---: | --- |
| 600 | `fad7d590ec092e0fd3c67a2cd499b39f7e7a84906cfc5357fde6277b1a572e09` |
| 10,000 | `013fd95b854bd9ad973eccce26533d5c2d42b086677ac663ef639f954e6b53e1` |
| 100,000 | `98f949ebbfaa542ee49e52b6387787ac50b22b673f55f9ef978152060fa790f6` |

## Hosted results

The historical measured v2 deployment used Node.js 22 in Vercel region sin1 with Neon in Singapore. The two public URLs were compared in separate fresh Chromium contexts on the same workstation, with no login. The public browser runs included production compression and used the same fixtures and counts as the loopback runs.

| Public browser measurement | V1 | V2 |
| --- | ---: | ---: |
| Initial bytes transferred through first results, median | 57,971 | 43,808 |
| Fresh browser, navigation to results median / max | 162.75 / 222.90 ms | 420.65 / 454.40 ms |
| Warm input to results median / p95 | 0.90 / 1.60 ms | 296.10 / 330.80 ms |

The public initial transfer fell by 24%. Chromium recorded 18,241 encoded payload bytes for v1's full catalog and 216 plus 1,313 bytes for v2's filter options and first page. Asset and response sizes were measured separately from latency.

The warm 600-record API sample was 100 requests after ten warm-ups. Public HTTP latency was 128.90 ms median, 145.15 ms p95 and 164.81 ms maximum. Vercel recorded 28 ms median and 36 ms p95 function duration over the same 100 measured calls. The separate loopback handler against hosted Neon measured 483.70 ms median and 597.31 ms p95, including a 185.17 ms median connection and 237.80 ms median SQL round-trip work. Those numbers reflect the workstation's network path to the pooler. Vercel function duration and direct SQL timings measure different paths.

Ten public cold samples used the first HTTP request after the Neon control plane confirmed the development compute was idle. All ten returned HTTP 200 and 33 Manthan matches. Public latency was 981.41 ms median and 1,399.29 ms maximum. Vercel marked all ten function invocations as hot. Their function duration was 761.5 ms median and 1,178 ms maximum. These samples isolate a cold database paired with a warm function. They do not measure simultaneous database and function cold starts.

The first v2 deployment returned an API startup error because emitted imports still pointed to TypeScript files. The verified redeployment enables TypeScript extension rewriting. Its application snapshot was the archived v2 tree at 47f5c35 with that build configuration change. V1 continued to serve its original release. [Verified v2 deployment](https://vercel.com/cynxtls-projects/filesure-search-v2/FFWP3YTgRBv46q9nz8QQZxLKc1xd)

Playwright verified the public journey at 1440 px and 320 px with touch emulation. Coverage included former names, exact and suggested CINs, facets, ranges, company sorting, pagination, filter recovery, stale responses and retry. The only HTTP 503 in that browser script was injected to verify the retry behavior. Both catalog file URLs returned 404 on v2. Screen-reader speech and real-device checks remain pending.

The hosted measurements used only the original data. Before the run the Neon project reported 987 compute seconds and 2,142,359 bytes of transfer consumed in the period. Check Neon's current Free limits before repeating the benchmark. The benchmark used a fixed request count and only the confirmed development compute. The quota counters showed the same values immediately after the experiment, so they cannot establish exact usage for the run. PGlite results do not establish hosted latency, storage billing or cold behavior at synthetic scales. [Neon Free plan](https://neon.com/docs/introduction/plans)

## Reproduce

Install PGlite under ignored output using the command in the [indexed retrieval report](v2-milestone-3-indexed-search.md). Then run:

```sh
node scripts/benchmark-search.ts output/playwright/indexed-db/node_modules/@electric-sql/pglite
node scripts/verify-indexed-search.ts --local output/playwright/indexed-db/node_modules/@electric-sql/pglite 600 10000 100000
node scripts/evaluate-search.ts
node scripts/evaluate-relevance.ts --json
```

For v1 accuracy, run the v2 evaluator and fixtures against an archive of `v1.0.0` using that archive's ranker and CSV. Build the two snapshots and run `node scripts/benchmark-preview.ts <PGlite package path> <v1 dist path>`. Open the v1 URL with `#http://127.0.0.1:4181/` appended and use Playwright CLI `run-code --filename scripts/benchmark-browser.js`. To compare deployed versions, use the public v1 URL with the public v2 URL after `#`. The script reports per-request samples.

Use `node scripts/benchmark-hosted.ts --url <public v2 HTTPS URL>` for the 600-record hosted warm sample. `node --env-file=.env.local scripts/benchmark-hosted.ts --direct` measures the local handler against the development pooler. For a controlled cold run, use a separately approved, isolated environment. Confirm that the compute is idle before the first request and record the endpoint configuration and measurement scope. Record the outcome even if it fails. Keep the large runs local.

A deployment check should use the public alias or a fresh signed-out browser rather than a Vercel-authenticated preview session. The production instance for v2 belongs to the separate v2 project. See [architecture and rollback](v2-architecture.md).
