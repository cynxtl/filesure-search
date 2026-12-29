# FileSure Company Search

Search 600 fictional companies by registered name, former name, or CIN. The current public demo runs v1 from `main`.

[Open the v1 demo](https://filesure-search-ten.vercel.app/)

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

- The Vite frontend uses vanilla TypeScript. A Vercel Node function retrieves candidates from Neon Postgres, runs the shared TypeScript ranker, applies state and status filters, and returns 20 results plus totals and recovery counts. The client downloads only the requested page. The register shows numbered pages and compact cards with company type, paid-up capital and any former name visible.
- Exact registered names rank above exact former names, which rank above fuzzy registered names. Token and prefix matching handle incomplete queries. Indexed deletion keys find potential typos, including adjacent swaps. Global spelling ambiguity and context still control whether a typo can be accepted.
- Exact CINs use indexed equality. A missing exact CIN can produce separate one-edit suggestions. An exact CIN hidden by filters remains an exact-match result with recovery information.
- `GET /api/search` accepts `q`, `state`, `status`, and a positive integer `page`. Repeat state, status, or type parameters for multiple values in a group. The endpoint also accepts incorporation and capital bounds and a sort option. Facet counts apply the other filters across all results. A blank `q` returns filter options. Queries over 160 trimmed characters return 400. A valid page beyond the result count returns an empty page with the true totals. Database failures return a retryable 503.
- One repeatable-read transaction per search protects against concurrent catalog changes. Numbered pages are stable on a fixed catalog. An import between requests can change the contents of later pages. The Neon WebSocket client supports the dependent queries inside that transaction through the pooled endpoint.

## Evaluation and verification

```sh
npm test
npm run typecheck
npm run build
node --env-file=.env.local scripts/verify-search-api.ts --runtime
```

The [indexed retrieval report](docs/v2-milestone-3-indexed-search.md) records 100% ordered parity on the tested original and synthetic workloads and documents the costs of common terms. The [relevance report](docs/v2-milestone-1-relevance.md) records the spelling precision and recall baseline. The runtime check verifies the actual pooled credential, including write denial, and checks pagination, filters, former names, and CIN behavior. The [registry UI verification](docs/v2-milestone-5-ui.md) includes Playwright reproduction steps and development dependency findings. Spoken screen-reader announcements still need a manual check.

## Vercel configuration

The [Vercel configuration](vercel.json) uses Node.js 22.x from `package.json`, a Singapore function region, and Vite's `dist/` output. The frontend build uses neither the source CSV nor generated catalog JSON.

For a v2 preview, configure `DATABASE_URL` as a sensitive, server-only variable scoped to the v2 preview branch and point it to the isolated Neon development pool. Set `NEON_DEVELOPMENT_ENDPOINT` to the matching compute ID. Keep the direct migration credential local. The v1 production demo uses its existing configuration.

To run a local production preview, use `npm run build` followed by `npm exec -- vite preview`.
