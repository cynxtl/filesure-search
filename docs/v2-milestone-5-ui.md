# v2 milestone 5 — Registry interface

The register keeps the existing teal palette and Instrument Sans typography. Each card keeps the name, full CIN, state, status, incorporation date, and match evidence visible. Opening **Details** highlights the card and shows paid-up capital. Opening another card closes the previous disclosure.

The numbered controls request one server page at a time and show the visible range and total. A new query or filter returns to page 1. Clearing the query also clears and disables the filters. A spelling suggestion replaces the query and starts a new search, with focus on the input.

Typing is debounced by 150 ms. Loading feedback appears for requests still pending after 180 ms. The browser cancels superseded searches and ignores older responses even if cancellation cannot stop them. A failed page request keeps the current page available and Retry repeats the failed request. A real database cancellation exposed a late WebSocket write in Neon's driver. The runtime now lets an in-progress connection finish setting up before closing it and disables write coalescing on the request-scoped client.

## Verify locally

```sh
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 4175 --strictPort
```

In another terminal, using the configured development runtime credential:

```sh
npx --yes --package @playwright/cli@0.1.27 playwright-cli -s=filesure-review open http://127.0.0.1:4175/
npx --yes --package @playwright/cli@0.1.27 playwright-cli -s=filesure-review run-code --filename tests/browser/registry.js
npx --yes --package @playwright/cli@0.1.27 playwright-cli -s=filesure-review close
```

The browser flow uses the development-backed production preview at desktop width and in a 320 px Chromium touch context. It covers identical names, keyboard disclosure, filter recovery, ordered pages, spelling corrections, former names, exact and approximate CINs, empty results, query limits, debounce, late responses, and retry. It checks the live region and focus in Chromium. Spoken screen-reader announcements and physical-device tests remain pending. The test deliberately returns one 503 to check the retry flow.

## Development dependency audit

`npm audit --omit=dev` reported zero advisories. The full audit still reports four affected package entries. The fixes lie outside the current version ranges, so this milestone keeps the dependency versions and lockfile in place.

- Vitest 3.2.7 brings in `@vitest/mocker` 3.2.7 and Tinypool 1.1.1. This project runs one-shot tests and does not register standalone browser mocking plugins. The remediation proposed by npm across these entries calls for a Vitest major upgrade. [Vitest mocker advisory](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) · [Mock registration advisory](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) · [Tinypool advisory](https://github.com/advisories/GHSA-85c8-ppgw-ccpr)
- `csv-parse` 6.2.1 is used by the explicit local import and tooling. The parser reads arrays using a fixed positional header. The advisory applies to object-column mode with duplicate-column grouping, which the importer does not enable. The fixed release begins at 7.0.2. [CSV parser advisory](https://github.com/advisories/GHSA-8cw4-87c7-c6xx)
