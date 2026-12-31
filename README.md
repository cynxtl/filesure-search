# FileSure Company Search

A company directory search prototype for CAs, lawyers, and business owners who may have only part of a registered name, an earlier name, or a CIN. The demo catalog contains 600 fictional companies.

- [Public v2 demo](https://filesure-search-v2.vercel.app/) · [Last deployed v2 source](https://github.com/cynxtl/filesure-search/tree/ab3219a2c9b76a6d5a9da628728d32ef5f8a288a)
- [Public v1 baseline](https://filesure-search-ten.vercel.app/) · [v1.0.0 source](https://github.com/cynxtl/filesure-search/tree/v1.0.0)

This README describes the current v2 source. The public demo still serves `ab3219a`. The later correctness, URL state, and security changes were verified locally.

## Try the search

- Search for `mnthan argo` to see close matches, including a former-name match. Try `Everline Foods Pvt Ltd` for a former-name lookup or `U98838TN2007PTC117673` for an exact CIN. The current source also accepts conventional hyphenated CINs and anchored suffix fragments such as `Mnathan Agro pr`.
- The search bar suggests up to five companies on the landing page and while editing results. Use the arrow keys, Enter, or Escape. Selecting a company searches by its CIN. The full cards show the CIN, Copy action, registered and former names where available, status, state, incorporation date, type, capital, and relevant match explanations.
- State and Status support multiple selections, removable chips, and counts across the full matching set. Desktop dropdowns apply immediately. Each mobile sheet has a category-specific draft that **Apply filters** saves. Closing the sheet discards the draft. Recovery actions identify filters that hide matches.
- Submit a query, apply filters, or change page to share that state in the URL. Refresh and browser Back or Forward restore it. Live edits update the displayed search while the URL retains the last committed state. The FileSure home link clears the search and filters. Previous cards stay labeled while an update is pending, and **Retry** repeats the failed request.

## Why two versions?

| | v1 | v2 |
| --- | --- | --- |
| Data and search | Vite delivers the complete catalog as JSON. A browser-side TypeScript ranker runs search and filtering. | Vite delivers the interface. One Vercel Node function uses Neon Postgres indexes to retrieve candidates and reuse the TypeScript ranker. |
| Benefits | Simple static hosting and fast repeat queries after the initial download. Appropriate for a fixed 600-row catalog. | Smaller initial transfer, catalog updates without rebuilding the frontend, and one 20-row page at a time. |
| Costs | Full dataset transfer up front and a frontend rebuild for catalog updates. | Network, function, and database overhead. Broad queries can still require substantial work to compute accurate facets. |

V2 uses indexed registered and former names, prefix lookups, and deletion keys. Postgres retrieves candidates within one read-only, repeatable-read transaction. The server ranks them, computes self-excluding facet counts and filter recovery across all matches, then paginates. Requests for different pages can see different snapshots if a catalog import happens between them.

The deletion index costs storage, particularly at larger scales. The tuned trigram and hybrid experiments reduced storage but missed supported spelling suggestions. A bounded pool reduced warm checkout latency on the workstation, but it did not establish safe cleanup across suspended or scaled Vercel instances. The request-scoped WebSocket client and existing indexes remain in use. [Architecture and rollback](docs/v2-architecture.md) · [Phase 3 experiments](docs/v2-phase-3-review.md)

## Ranking and recovery

- Exact normalized names come first, with a registered-name match ahead of a former-name match. Exact former names stay ahead of fuzzy registered names. Token and prefix matches precede fuzzy matches. The ranker uses exact words, suffix agreement and deterministic tie-breaking, keeping distinct CINs for duplicate names.
- An explicit legal suffix helps rank otherwise comparable matches. If the registered suffix differs, the card explains the mismatch. Incomplete suffixes such as `pr`, `pri`, `priv`, `li`, and `lim` require compatible name evidence. A distinct exact supporting word can anchor a single, globally unambiguous typo in the company name. Suffix-only queries yield no companies.
- Fuzzy matching supports edits including transpositions. A guarded fallback can recover two independently mistyped words in the same registered or former name when existing search yields neither matches nor a suggestion. Shorter words cost more. A single supported phrase can be offered as a clickable suggestion when the evidence is insufficient for automatic matching. Multiple plausible phrases cause the fallback to abstain.
- A formatted CIN such as `U16488-TG-1997-PTC-100685` is normalized at the standard group boundaries. Exact CINs take priority. One-edit alternatives are labeled possible CIN matches. An exact CIN excluded by filters keeps its exact-match recovery message.

## Run and verify locally

Use Node.js **22.18 or a newer 22.x release**. Copy the empty [.env.example](.env.example) to an ignored `.env.local` and set the independently confirmed development compute ID as `NEON_DEVELOPMENT_ENDPOINT`. Set `DATABASE_URL` to the pooled TLS connection for the read-only `filesure_runtime` role. The application and frontend build keep that value server-side.

```sh
npm ci
npm run dev
npm test
npm run typecheck
npm run build
```

Unit tests, relevance evaluation and the build can run without Neon. A database-backed dev server or production preview needs the runtime connection. To initialize an isolated development catalog, configure `DATABASE_MIGRATION_URL` with the direct migration connection. Run the migrations to create the runtime role, then set its password with a trusted SQL client on the confirmed development compute and configure the pooled runtime URL. Use the same import command when replacing the catalog with a complete snapshot.

```sh
npm run db:migrate
npm run db:import -- --file companies.csv
npm run db:verify
node --env-file=.env.local scripts/verify-search-api.ts --runtime
```

The import preserves the original CSV and replaces the catalog and derived indexes atomically. Use the [local parity setup](docs/v2-milestone-3-indexed-search.md#reproduce) for an isolated PGlite catalog. Browser regression scripts cover the [registry flow](tests/browser/registry.js), [search states](tests/browser/search-states.js), [URL history](tests/browser/search-history.js), and [security and request reuse](tests/browser/security-and-reuse.js).

## API and deployment

`GET /api/search` accepts `q`, repeated `state` and `status`, and a positive `page`. API callers can also use company type, date and capital bounds, and alternate sorts. An omitted or blank query returns filter options. Inputs over 160 trimmed characters and invalid parameters return 400. A failed search returns a generic retryable 503. Application logs for failures contain a request ID, category, status and elapsed time. Responses use `Cache-Control: no-store`. Browser reuse is limited to identical query, filter and page state within five seconds.

[vercel.json](vercel.json) builds the static frontend to `dist/`, runs the Node API in Singapore, and sets a same-origin Content Security Policy, framing denial, `nosniff` and a no-referrer policy. The build excludes the CSV and derived catalog from public assets. Deploy only the committed v2 source to the existing v2 Vercel project. Configure the runtime URL and matching compute ID as server-side variables there and keep the migration URL local. The v1 project and domain are independent. [Hosting and rollback](docs/v2-architecture.md#hosting-and-rollback)

## Evidence and known limits

- **Search quality.** Across 24,938 distinct generated queries, full recall rose from 55.8% to 94.1% for the two-word cohort and from 76.1% to 97.9% when additional exact words were present. The later retrieval optimization retained those figures and all 331 established cases. Indexed and exhaustive results agreed on the 600-row catalog and on local synthetic catalogs of 10,000 and 100,000 records. These are controlled evaluations over a small vocabulary. They do not measure real-world search accuracy. [Relevance methodology and results](docs/v2-search-results.md#guarded-two-word-correction)
- **Performance.** In the historical public comparison, median initial transfer through first results was 57,971 bytes for v1 and 43,808 for v2. The earlier hosted v2 API sample measured 128.90 ms median and 145.15 ms p95. The later 10,000-row local handler benchmark reduced a 140-character miss from 74.53 / 80.27 ms to 3.37 / 4.04 ms (median / p95), with small regressions on some broad and exact long-name cases. The optimization has no new deployed latency measurement. [Hosted results](docs/v2-search-results.md#hosted-results) · [Local before-and-after measurements](docs/v2-phase-3-review.md#indexed-retrieval)
- **Verification limits.** Short standalone misspellings can still abstain, and a new catalog snapshot can move results between pages. Chromium tests used emulated mobile widths. Spoken screen-reader announcements and physical-device checks remain pending. The production dependency audit reported zero findings. Four development package findings remain pending an upgrade review. [Security and dependency findings](docs/v2-phase-3-review.md#dependency-advisories)
- **Development evidence.** The [AI steering transcripts directory](ai-chats/) and [implementation plans](docs/superpowers/plans/) preserve the development record. The plans describe historical milestones.
