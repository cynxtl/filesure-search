# FileSure Search

- Keep the app static and browser-based with vanilla TypeScript, Vite, HTML, and CSS.
- Apply KISS, DRY, and YAGNI. Prefer readable functions and direct data flow. Share logic when it represents the same rule. Add dependencies and abstractions only when they solve a current need.
- Treat `companies.csv` as a read-only source of truth. Generate validated application data during development and build. Preserve registered names, former names, and company numbers for display.
- Keep search, ranking, and filter diagnostics independent of DOM updates. Prepare record tokens and the CIN lookup once, normalize each query once, and reuse ranked candidates when only filters change.
- Keep match quality explicit. Label former-name matches and CIN suggestions, preserve distinct companies by CIN, and explain when filters hide stronger results.
- Use semantic HTML, keyboard-accessible controls, visible focus, readable contrast, and responsive layouts.
- Use strict TypeScript. Add focused automated tests for search behavior and regressions. Run type checking, tests, and the production build before calling a change complete.
- Use the frontend-design skill for UI work and Playwright for browser verification.
- Make a focused Git commit after each verified milestone. Keep generated data, build output, and dependencies out of version control.
