# FileSure Company Search

Search 600 fictional companies by registered name, former name, or CIN. V1 and v2 are available as separate public demos.

[Open the v2 demo](https://filesure-search-v2.vercel.app/) · [Browse the v2.0.0 source](https://github.com/cynxtl/filesure-search/tree/v2.0.0) · [Open the v1 baseline](https://filesure-search-ten.vercel.app/)

## Run v2 locally

Use Node.js 22.18 or a newer 22.x release.

```sh
npm ci
npm run dev
```

Use the local Vite URL. The browser calls `/api/search` to load filter options and search pages. Vite serves the same endpoint during development and production preview.

Copy [.env.example](.env.example) to `.env.local` if needed. Set `DATABASE_MIGRATION_URL` to the direct development connection for imports and migrations. Add the independently confirmed development compute ID as `NEON_DEVELOPMENT_ENDPOINT`. Set `DATABASE_URL` to the pooled TLS URL for the existing `filesure_runtime` role. Use a trusted external SQL client for first-time password initialization, then use the Neon console for rotations. Keep both URLs in the ignored local file or a server-side secret store.

```sh
npm run db:migrate
npm run db:import -- --file companies.csv
npm run db:verify
```

The import validates and atomically replaces the complete catalog snapshot. Apply it with a complete CSV export when company records change. Catalog updates take effect on subsequent requests without rebuilding the frontend. [Neon role management](https://neon.com/docs/manage/roles)

## Search and API

- The Vite frontend uses vanilla TypeScript. A Vercel Node function retrieves candidates from Neon Postgres, runs the shared TypeScript ranker, returns up to 20 relevance-ranked results with State and Status facet counts and filter recovery. The client downloads only the requested page. The register shows numbered pages and compact cards with company type, paid-up capital and any former name visible.
- Exact registered names rank above exact former names, which rank above fuzzy registered names. Token and prefix matching handle incomplete queries. Indexed deletion keys find potential typos, including adjacent swaps. Global spelling ambiguity and context still control whether a typo can be accepted.
- Exact CINs use indexed equality. A missing exact CIN can produce separate one-edit suggestions. An exact CIN hidden by filters remains an exact-match result with recovery information.
- `GET /api/search` accepts a query and a positive integer page number. The web interface sends only State and Status selections. The API also supports company type, incorporation and capital bounds, and alternative sorts for API callers. Facet counts apply the other filters across all results. A blank `q` returns filter options. Queries over 160 trimmed characters return 400. A valid page beyond the result count returns an empty page with the true totals. Database failures return a retryable 503.
- One repeatable-read transaction per search protects against concurrent catalog changes. Numbered pages are stable on a fixed catalog. An import between requests can change the contents of later pages. The Neon WebSocket client supports the dependent queries inside that transaction through the pooled endpoint.

## Evaluation and verification

```sh
npm test
npm run typecheck
npm run build
node --env-file=.env.local scripts/verify-search-api.ts --runtime
```

See the [measured v1/v2 results](docs/v2-search-results.md), including precision and recall, initial transfer, latency, storage, and import times. The [architecture and rollback notes](docs/v2-architecture.md) explain where v2 spends time and how the deployments are isolated. The runtime check verifies catalog write denial on the actual pooled connection. Spoken screen-reader announcements still need a manual check.

## Vercel configuration

V2 runs in a separate Vercel project from [v1](https://filesure-search-ten.vercel.app/). The [Vercel configuration](vercel.json) uses Node.js 22.x from the package engines, a Singapore function region, and Vite's static output in `dist/`. The frontend build excludes the CSV and generated catalog JSON.

Configure the server-only pooled `DATABASE_URL` as a sensitive value on the v2 project, and pin `NEON_DEVELOPMENT_ENDPOINT` to the matching Singapore compute. Keep the direct migration credential local. The stable v2 domain is public, and the deployed site returns 404 for the source CSV and catalog JSON.

To run a local production preview, use `npm run build` followed by `npm exec -- vite preview`.
