# FileSure Company Search

A static company lookup for CAs, lawyers, and business owners who have an incomplete name, a former name, or a slightly mistyped company identification number (CIN). The supplied CSV contains 600 fictional records.

[Open the live FileSure demo](https://filesure-search-ten.vercel.app/)

## Setup

Use Node.js 22.18 or a newer 22.x release.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The dev and build commands validate the original CSV and generate `public/companies.json`.

## Development catalog

Copy [.env.example](.env.example) to `.env.local` if it does not exist. Set `DATABASE_MIGRATION_URL` to the direct development-branch connection and set `NEON_DEVELOPMENT_ENDPOINT` to the compute ID confirmed independently in Neon. The database commands reject other compute IDs and pooled migration connections. Keep the pooled `DATABASE_URL` reserved for the runtime role.

```sh
npm run db:migrate
npm run db:import -- --file companies.csv
npm run db:verify
```

The import validates a complete CSV snapshot, then replaces the catalog in one transaction. A missing CIN is removed from the target catalog, so use a complete export for future updates. The source CSV stays unchanged. `db:verify` expects the original fixture and checks all fields, read-only permissions, concurrent visibility, the import lock, and rollback on the confirmed development compute.

The migration creates `filesure_runtime` with read access to the catalog tables and no password. We’ll set its development password and use its pooled connection when the search endpoint is ready. Keep connection values in ignored local files or server-side secrets.


## Architecture and search

- [Data preparation](scripts/prepare-data.ts) validates required fields and CIN uniqueness, preserves display values, and derives state and status options. `companies.csv` stays read-only.
- [Search](src/search.ts) builds a CIN map and tokenizes company names once. It ranks normalized complete names first, then token and prefix matches, then close spelling matches. Exact current names outrank exact former names, and exact former names outrank fuzzy current names. Explicit legal suffixes help resolve close matches. Record order is deterministic.
- A typo may be one insertion, deletion, substitution, or adjacent transposition. Short words require stronger evidence. Two unambiguous word corrections are attempted only when standard matching finds no results. A nearly complete CIN can suggest a record one edit away, with a separate **Possible CIN matches** label. Exact CINs remain exact lookups even when filters exclude them.
- [Filtering](src/filters.ts) reuses ranked candidates and reports what clearing each filter would recover. [The interface](src/main.ts) shows full CINs and incorporation dates for comparison, explains relevant matches, and reveals 20 records at a time in rank order.

## Trade-offs

The browser downloads the catalog once and searches locally, which keeps this 600-record demo simple to host. Site visitors can download the full fictional catalog. Larger or access-controlled catalogs would call for a separate evaluation of indexing, updates, and server-side search. Queries are capped at 160 characters after trimming. General partial CIN lookup is outside the current scope. Ambiguous spellings may return no results, and identical registered names still require the user to compare CINs or incorporation dates.

## Evaluation and testing

```sh
npm run typecheck
npm test
npm run build
node scripts/evaluate-search.ts --examples
```

The dataset sweep recovered 600/600 exact registered names, 90/90 exact former-name records, and 600/600 exact CINs. It recovered 61/61 short-word transpositions with supporting name context, 526/690 two-word transpositions, and 600/600 CINs in each one-character insertion and deletion cohort. The intended records in the CIN typo cohorts were suggestions. All 60 negative queries and 690 unrelated-extra-word cases returned zero results. These are controlled mutations of this dataset.

The automated suite exercises data validation, search ranking, and filter diagnostics. The production preview was also checked with Playwright for the search and recovery flows, paging, keyboard navigation, live-region updates in Chromium’s accessibility tree, and layouts from 320 to 1440 px. Spoken screen-reader announcements still need a manual check.

## Deploy on Vercel

Import this GitHub repository into Vercel and select the branch to serve in production. The checked-in [Vercel configuration](vercel.json) selects Vite, installs with `npm ci --include=dev`, and runs `npm run build`. The build generates the catalog from `companies.csv` before Vite writes the site to `dist/`. The project uses Node.js 22.x and needs no environment variables.

The live demo deploys from `main`. Playwright verified that the public HTTPS site loads all 600 records and supports name search, former-name matches, exact and possible CIN matches, filter recovery, and mobile use.

To preview the same output locally, run `npm run build` and then `npm exec -- vite preview`.
