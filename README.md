# FileSure Company Search

Search 600 fictional companies by registered name, former name, or CIN. V1 and v2 are available as separate public demos.

[Open the v2 demo](https://filesure-search-v2.vercel.app/) · [Browse the current v2 source](https://github.com/cynxtl/filesure-search/tree/v2) · [Open the v1 baseline](https://filesure-search-ten.vercel.app/)

## Using the search

- The Company Directory landing page uses a Georgia headline and Instrument Sans throughout the controls and results. The layered illustration responds to a pointer on desktop and stays static on phones. A unified search bar keeps the Search button beside the input at every width. The two example searches submit real queries from the demo catalog.
- Typing shows up to five ranked suggestions while the landing page stays visible. Each suggestion shows the name, CIN, state and status. Former-name matches and possible CIN matches are identified. Use the arrow keys to highlight a suggestion, Enter to select it, or Escape to close the list. Selecting a company searches by its exact CIN.
- Results show the full name and CIN, a Copy action, status, former-name information where available, and a 2×2 registration panel. Desktop cards place the panel beside the company identity. Mobile cards stack the panel below it.
- State and Status filters sit above the cards, with removable chips for applied selections. Desktop dropdowns apply selections immediately. On phones, each button opens its category in a bottom sheet. **Clear** resets that category's draft and **Apply filters** saves it. Closing the sheet discards unapplied edits.
- Blank input restores the landing page without a search request. Invalid input is explained beside the field. Results show contextual filter recovery, search tips when no companies match, and **Retry** after a failed request. Numbered pagination keeps the current cards visible until the next page arrives.

## Run v2 locally

Use Node.js 22.18 or a newer 22.x release.

```sh
npm ci
npm run dev
```

Use the local Vite URL. The browser calls `/api/search` for suggestions and search pages, and loads filter options on the first submitted search. Vite serves the same endpoint during development and production preview.

Copy [.env.example](.env.example) to `.env.local` if needed. Set `DATABASE_MIGRATION_URL` to the direct development connection for imports and migrations. Add the independently confirmed development compute ID as `NEON_DEVELOPMENT_ENDPOINT`. Set `DATABASE_URL` to the pooled TLS URL for the existing `filesure_runtime` role. Use a trusted external SQL client for first-time password initialization, then use the Neon console for rotations. Keep both URLs in the ignored local file or a server-side secret store.

```sh
npm run db:migrate
npm run db:import -- --file companies.csv
npm run db:verify
```

The import validates and atomically replaces the complete catalog snapshot. Apply it with a complete CSV export when company records change. Catalog updates take effect on subsequent requests without rebuilding the frontend. [Neon role management](https://neon.com/docs/manage/roles)

## Search and API

- The Vite frontend uses vanilla TypeScript. A Vercel Node function retrieves candidates from Neon Postgres, runs the shared TypeScript ranker, returns up to 20 relevance-ranked results with State and Status facet counts and filter recovery. Autocomplete uses the same first ranked page as full search and displays up to five records. Full search downloads one page per request. The register shows numbered pages and compact cards with company type, paid-up capital, any former name, and a Copy CIN action.
- Exact registered names rank above exact former names, which rank above fuzzy registered names. Token and prefix matching handle incomplete queries. Indexed deletion keys find potential typos, including adjacent swaps. Global spelling ambiguity and context still control whether a typo can be accepted. Trailing fragments such as `pr` or `pri` can match a private-company suffix when ordinary matching finds nothing and an exact core name word supports the match.
- When existing name matching produces neither results nor a spelling suggestion, a guarded fallback can recover two words with one edit each in the same registered or former name. Shorter words carry a higher edit cost. The app offers a clickable correction when one phrase fits but the automatic match lacks confidence.
- Exact CINs use indexed equality. A missing exact CIN can produce separate one-edit suggestions. An exact CIN hidden by filters remains an exact-match result with recovery information.
- `GET /api/search` accepts a query and a positive integer page number. The web interface sends only State and Status selections. The API also supports company type, incorporation and capital bounds, and alternative sorts for API callers. Facet counts apply the other filters across all results. A blank API `q` returns filter options. Queries over 160 trimmed characters return 400. A valid page beyond the result count returns an empty page with the true totals. Database failures return a retryable 503.
- One repeatable-read transaction per search protects against concurrent catalog changes. Numbered pages are stable on a fixed catalog. An import between requests can change the contents of later pages. The Neon WebSocket client supports the dependent queries inside that transaction through the pooled endpoint.

## Evaluation and verification

```sh
npm test
npm run typecheck
npm run build
node --env-file=.env.local scripts/verify-search-api.ts --runtime
```

The benchmark generated 24,938 distinct queries from the catalog. Full recall in the two-word cohort rose from 55.8% to 94.1%. The 331 existing cases retained the same results, order and spelling suggestions. Local Postgres parity covered the original 600 records and a 10,000-record synthetic catalog. Run `node scripts/evaluate-multiword-typos.mjs` to repeat the generated sweep. The catalog has 38 searchable terms, and real-world search accuracy has yet to be measured. [Method, negative controls, and limitations](docs/v2-search-results.md#guarded-two-word-correction)

See the [v2.1 verification notes](docs/v2.1-verification.md) for the final UI checks and build payload comparison. See the [measured v1/v2 results](docs/v2-search-results.md), including precision and recall, initial transfer, latency, storage, and import times. The [architecture and rollback notes](docs/v2-architecture.md) explain where v2 spends time and how the deployments are isolated. The runtime check verifies catalog write denial on the actual pooled connection. The [Playwright workflow](tests/browser/registry.js) covers the landing page, autocomplete, keyboard and touch input, matching, filter recovery, and pagination on desktop and at 320, 375, 390 and 430 px. To repeat it, open the production preview in a fresh Playwright CLI session and run:

```sh
npx --yes --package @playwright/cli@0.1.27 playwright-cli -s=registry-check open http://localhost:4173/
npx --yes --package @playwright/cli@0.1.27 playwright-cli -s=registry-check run-code --filename tests/browser/registry.js
```

Spoken screen-reader announcements still need a manual check.

## Vercel configuration

V2 runs in a separate Vercel project from [v1](https://filesure-search-ten.vercel.app/). The [Vercel configuration](vercel.json) uses Node.js 22.x from the package engines, a Singapore function region, and Vite's static output in `dist/`. The frontend build excludes the CSV and generated catalog JSON.

Configure the server-only pooled `DATABASE_URL` as a sensitive value on the v2 project, and pin `NEON_DEVELOPMENT_ENDPOINT` to the matching Singapore compute. Keep the direct migration credential local. The stable v2 domain is public, and the deployed site returns 404 for the source CSV and catalog JSON.

For a CLI deployment, deploy the committed v2 source to the existing v2 project in the correct Vercel scope. The [v2.0.0 tag](https://github.com/cynxtl/filesure-search/tree/v2.0.0) records the original v2 release. The public site reflects the most recent deployment, so it can lag behind changes on the v2 branch.

To run a local production preview, use `npm run build` followed by `npm exec -- vite preview`.
