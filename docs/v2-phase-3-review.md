# Phase 3 performance and security review

## Scope and baseline

The comparison starts from the v2 worktree after phases 1 and 2. The existing Node handler opens and closes one Neon WebSocket client per request through the Neon pooled endpoint. The search uses a read-only, repeatable-read transaction. Local parity and scale tests use isolated PGlite catalogs. The only hosted database experiment used the independently confirmed Singapore development endpoint and its read-only role. No hosting configuration or catalog data was changed.

The before-and-after handler timings below were collected locally. They measure either a workstation calling the development database or an in-process PGlite database, as labeled. The deployed Vercel API performance figures are historical. This pass did not deploy or measure the new implementation on the public API.

## Connection lifecycle

Each cell is median / p95 in milliseconds, with 12 measured requests per scenario and path after two warm-up rounds. The two paths were interleaved from the same workstation against the same warm development compute. Fresh timings include connection and cleanup. The pool used at most two clients and a five-second idle timeout. It stayed in the local benchmark.

| Scenario | Fresh checkout | Pool checkout | Fresh SQL | Pool SQL | Fresh handler | Pool handler |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Selective exact CIN | 186.24 / 237.39 | 0.05 / 0.06 | 182.44 / 231.74 | 243.68 / 252.93 | 429.47 / 545.92 | 244.23 / 253.46 |
| Broad brand | 185.52 / 229.13 | 0.04 / 0.06 | 242.46 / 297.83 | 328.14 / 349.85 | 489.78 / 602.23 | 329.07 / 350.96 |
| Long miss | 189.30 / 228.90 | 0.04 / 0.05 | 241.88 / 298.17 | 335.46 / 361.63 | 506.89 / 605.94 | 345.09 / 370.65 |

The local harness checked separate concurrent transaction clients, repeatable-read isolation, read-only settings and role privileges, rollback recovery and eviction of an aborted client. It does not establish Vercel suspension behavior, idle-client cleanup across invocations, or pool demand across instances. The production connection implementation stays as it is. A deployment experiment would need a separately approved Vercel environment, confirmed driver support for the lifecycle hook, cancellation and reuse tests across real invocations, and a connection budget that accounts for horizontal scaling. [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver) · [Vercel pool lifecycle](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package)

The earlier ten cold-database requests over public HTTPS measured 981.41 ms median and 1,399.29 ms nearest-rank p95. They paired a cold database with a warm function. This pass did not force a Neon cold start or combine that historical sample with the warm workstation run. Vercel function cold-start latency remains unmeasured. [Original hosted measurements](v2-search-results.md#hosted-results)

## Indexed retrieval

The ranker already distinguishes one-edit eligibility from the limited paths that allow two edits in one word. Retrieval now uses those same edit budgets. For a token whose deletion-key upper bound exceeds the normal client batch budget, the vocabulary query checks which character lengths actually exist in the same snapshot. It only generates that token's keys when at least one term length is compatible. Exact and prefix paths are unchanged. The budget determines where the keys are generated, so it does not limit the length of a legitimate name. The schema, indexes and import format stay the same.

The next table compares identical requests on the 10,000-record synthetic workload with one extra long-name fixture. Timings use 18 measured requests per case per path after three warm-up rounds. All results use milliseconds, median / p95. Rank time covers the interval from company candidate SQL completion to transaction commit, including row mapping. SQL includes the transaction and PostgreSQL work. Handler time also includes token preparation, filtering, pagination and serialization.

| Query | Prior handler | New handler | Prior SQL | New SQL | Prior rank | New rank | Keys sent, prior / new |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Selective former-name typo | 3.62 / 5.11 | 3.66 / 4.10 | 3.38 / 4.83 | 3.42 / 3.86 | 0.029 / 0.061 | 0.027 / 0.038 | 47 / 14 |
| Broad sector | 63.56 / 66.91 | 64.18 / 69.42 | 50.58 / 52.64 | 50.78 / 54.83 | 11.34 / 13.30 | 11.54 / 14.47 | 29 / 29 |
| 140-character miss | 74.53 / 80.27 | 3.37 / 4.04 | 55.28 / 59.83 | 3.15 / 3.77 | 0.025 / 0.032 | 0.008 / 0.021 | 9,732 / 0 |
| Exact long company name | 7.91 / 11.75 | 9.07 / 10.13 | 6.81 / 10.03 | 8.82 / 9.73 | 0.033 / 0.041 | 0.025 / 0.034 | 1,056 / 22 |
| Long typo with a suffix fragment | 14.13 / 16.16 | 10.14 / 10.52 | 12.23 / 14.18 | 9.70 / 10.01 | 0.032 / 0.059 | 0.022 / 0.028 | 2,112 / 75 |

For the 140-character miss, client key preparation fell from 19.08 / 20.07 ms to 0.009 / 0.011 ms. Broad sector queries still retrieved 3,972 candidates, and handler p95 rose from 66.91 to 69.42 ms in this sample. The exact long-name median rose from 7.91 to 9.07 ms as the length check added SQL work. The optimization primarily improves long misses and should not be read as a general speedup. On the 600-record workload with the same long fixture, the 140-character miss moved from 49.32 / 52.08 ms to 2.39 / 2.92 ms. These local timings do not estimate hosted API latency.

### Offline trigram alternatives

The experiment kept exact and prefix retrieval and the same ranker. It compared the existing deletion index with trigram thresholds of 0.30 and 0.10, plus a hybrid using short-token deletion keys and trigrams for longer tokens. The rightmost timings are local SQL median / p95 on the 10,000-record run with one long-name fixture. The alternate paths retained baseline client key preparation in the harness, so the table compares SQL separately from client prep.

| Strategy | Accepted hits recovered | Exact output parity | Candidate rows | Retrieval storage | Selective SQL | Broad SQL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Deletion index, prior | 5,183 / 5,183 | 337 / 337 | 5,986 | 19.15 MiB | 3.38 / 4.83 | 50.58 / 52.64 |
| Deletion index, optimized retrieval | 5,183 / 5,183 | 337 / 337 | 5,814 | 19.15 MiB | 3.42 / 3.86 | 50.78 / 54.83 |
| Trigram 0.30 | 5,080 / 5,183 | 287 / 337 | 5,493 | 0.60 MiB | 3.38 / 3.66 | 50.76 / 54.57 |
| Trigram 0.10 | 5,183 / 5,183 | 337 / 337 | 5,986 | 0.60 MiB | 3.60 / 4.88 | 52.73 / 60.43 |
| Hybrid 0.10 | 5,183 / 5,183 | 337 / 337 | 5,986 | 0.70 MiB | 4.09 / 4.72 | 50.50 / 55.01 |

At 600 records, the 0.30 threshold recovered 1,141 of 1,244 accepted hits. The other strategies recovered all 1,244 in the main workload. A separate generated challenge found 48 of 567 supported standalone two-swap suggestions had similarity below 0.10. These longer queries also miss the short-token hybrid route. Some had zero similarity. The storage savings therefore do not justify an index change with the current relevance guarantees.

The indexed parity suite passed 4,297 original-catalog queries, 490 queries at 10,000 rows and 602 at 100,000 rows, plus the targeted long-name and ambiguity fixtures. The 331 relevance cases, generated-query benchmark and negative controls were unchanged. The guarded two-edit cohorts stayed at 94.1% and 97.9% full recall on generated inputs.

## Request sharing and headers

On the local production build, selecting Search after completed suggestions and immediately submitting the identical search again went from two query requests to one. Filter options stayed at one request per document. Only the exact query, filter and page key can reuse a completed response, within five seconds of arrival. A completed landing response applies only to the first unfiltered page. Expired results trigger a fresh request. The history and results-edit request sharing from phase 2 remain in place.

Production configuration sets a same-origin Content Security Policy for script, styles, images, fonts and fetches. It blocks framing, objects and base URLs and sets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. The actual production resources are a built script and stylesheet, self-hosted Instrument Sans, the WebP hero and local SVG markup, and the same-origin search API. The policy avoids inline and eval exceptions. Local Chromium verified the headers, resources, pointer-driven CSS updates, search and request reuse at desktop and mobile widths. Vercel delivery remains to be checked after approval. [Vercel headers configuration](https://vercel.com/docs/project-configuration/vercel-json#headers)

Search failures log a generated request ID, category, HTTP status and elapsed milliseconds. Categories distinguish deadline, client cancellation and other search errors. The API response exposes the request ID for correlation and keeps the existing generic retryable 503 body. Application logging excludes request values, database diagnostics, credentials and error objects.

## Dependency advisories

`npm audit --omit=dev` reported zero advisories. The full audit reported four development package findings. There is no fix within the currently selected major ranges. Dependencies were kept unchanged.

| Package | Severity | Remediation to evaluate separately |
| --- | --- | --- |
| `csv-parse` | Moderate | 7.0.2 or later. Verify CSV imports and its API changes before adopting the new major. |
| `vitest` | Critical | 5.1.2 is the audit's recommended upgrade. Verify the test runner and configuration on Node 22. |
| `@vitest/mocker` | Moderate | Resolved through the Vitest upgrade. |
| `tinypool` | Critical | Resolved through the Vitest upgrade. |

CSV parsing is used in catalog tooling and the test runner is a development tool. Keep imports limited to reviewed catalog inputs and do not expose local development tooling publicly. [CSV advisory](https://github.com/advisories/GHSA-8cw4-87c7-c6xx) · [Vitest advisory](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) · [Tinypool advisory](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3)
