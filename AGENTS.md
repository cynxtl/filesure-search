# FileSure Search v2

- Keep the frontend static with vanilla TypeScript, Vite, HTML, and CSS. Use one TypeScript search endpoint on Vercel and Neon Postgres for persistent data and indexed candidate retrieval.
- Apply KISS, DRY, and YAGNI. Prefer direct data flow, reuse existing rules, and add dependencies or infrastructure only to solve an identified need.
- Treat `companies.csv` as a read-only source of truth. Validate CSV snapshots and import them explicitly through a reproducible command. Preserve original display values and derive normalized fields with the same TypeScript rules used at query time.
- Keep retrieval, ranking, filter diagnostics, and DOM rendering separate. Retrieve indexed candidates, score them with the shared ranker, and paginate after ranking and filtering. Keep an exhaustive implementation available for comparison tests.
- Keep match quality explicit. Preserve distinct companies by CIN, label former-name and close-name matches, separate approximate CINs, and explain when filters hide stronger results.
- Keep credentials server-side and out of Git, logs, exported AI chats, and artifacts. Parameterize SQL, use a read-only application role and separate migration/import credentials, and isolate preview and production data. Read each search from one consistent catalog snapshot.
- Use semantic HTML, keyboard-accessible controls, visible focus, readable contrast, and responsive layouts. Use frontend-design for UI work and Playwright for browser verification.
- Use strict TypeScript and TDD for changed behavior. Run tests, type checking, and the production build at each milestone. Verify precision, recall, retrieval parity, and benchmark repeatability before claiming improvements.
- Make a focused Git commit after each verified milestone. Keep generated datasets, build output, credentials, and dependencies out of Git. Preserve the `v1.0.0` tag, `main`, and the existing production deployment during v2 development.
- Run larger benchmarks locally or on isolated infrastructure within verified free-tier limits. Keep production data and traffic out of those runs.
