# FileSure v2 architecture

V1 remains a static Vite site. The browser downloads the 600-record JSON and runs search locally. V2 keeps the vanilla TypeScript frontend and sends each query to a Node.js Vercel function in Singapore. The function uses a pooled, read-only credential on the isolated Singapore Neon development branch. The browser receives filter options and individual result pages.

## Search request

1. Validate query text, page, filters and sort order. Blank requests return filter options.
2. Open a read-only, repeatable-read Postgres transaction. Query normalized registered and former names, prefix and deletion-key indexes, and name postings. Resolve exact CINs by primary key and handle possible CINs as a separate result type.
3. Apply the shared TypeScript ranker to the shortlisted companies using catalog-wide spelling alternatives. Use accepted matches to compute self-excluding facet counts and filter recovery. Then apply the requested sort and take the 20-row page.

The Neon WebSocket client keeps the dependent queries inside one snapshot. The application opens and closes one client per invocation. The browser debounces typing by 150 ms, discards superseded responses, and offers retries for service failures. The browser sends State and Status filters and uses relevance order. Additional filter and sort options remain available in the API. Each page request has its own snapshot, so an import between requests can change page boundaries.

## Catalog updates and credentials

The existing import validates a full CSV snapshot and writes companies, vocabulary, and name postings in one transaction. The deletion-key trigger maintains the index during the import. The app sees new records on subsequent searches. Use the direct migration credential only for maintenance. The server-only pooled credential cannot write to the catalog.

## Trade-offs

V1 gives quick repeat searches after transferring its full snapshot. V2 transfers fewer initial bytes, supports catalog updates without a frontend rebuild, and sends one page at a time. It adds debounce, network, function and database overhead to each search.

Warm selective lookups at 100,000 local rows remained inexpensive. A selective query containing a common word still scanned tens of thousands of posting entries. Broad terms caused much more database and ranking work because facets and recovery cover all accepted records. The deletion-key table and indexes accounted for most of the local catalog storage at the larger scales. See [benchmark results](v2-search-results.md) for timings, storage, and workload limits.

## Hosting and rollback

Deploy v2 to a separate Vercel project. Set the pooled `DATABASE_URL` as a sensitive server-side variable and pin `NEON_DEVELOPMENT_ENDPOINT` to the independently verified endpoint ID. Keep the Node.js major version and function region pinned by the repository configuration. TypeScript rewrites source imports to `.js` when Vercel emits the server function.

Share [v1](https://filesure-search-ten.vercel.app/) if v2 is unavailable. Restore the last verified deployment within the v2 Vercel project for a v2 rollback. This keeps the v1 project, its domain, and the `v1.0.0` tag independent of v2.

The [v2.0.0 tag](https://github.com/cynxtl/filesure-search/tree/v2.0.0) contains the application and build inputs used for the [original v2.0.0 deployment](https://vercel.com/cynxtls-projects/filesure-search-v2/FFWP3YTgRBv46q9nz8QQZxLKc1xd), plus the final benchmark, test tooling and documentation. Release verification compared the archived deployment inputs with the tagged tree and compared a fresh build's public assets with the live site's responses.
