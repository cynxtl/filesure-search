# FileSure Company Search Implementation Plan

**Goal** Help CAs, lawyers, and business owners find and distinguish companies when they have an incomplete name, a former name, or a mistyped CIN.

**Architecture** Generate validated JSON from the original CSV. Load it once in the browser, prepare search data once, then keep ranking and filter diagnostics in TypeScript modules independent of the DOM. Vanilla TypeScript, Vite, HTML, CSS, and Vitest are sufficient for the 600-record dataset.

**Scope** The browser-based approach keeps deployment static and fits the current dataset. Partial CIN lookup is deferred. Finish each milestone with focused verification and a meaningful Git commit, such as `feat: validate and prepare company data`. Keep later milestones out of that commit.

## 1. Prepare and validate the data

**Files** `scripts/prepare-data.ts`, `scripts/parse-companies.ts`, `src/companies.ts`, `package.json`, `tsconfig.json`, a minimal Vite HTML entry, and data-preparation tests.

- [x] Configure Vite, strict TypeScript, and Vitest. Provide `npm run dev`, `npm run typecheck`, `npm test`, and `npm run build`.
- [x] Generate JSON for development and production with a CSV parser that handles quoted fields. Validate the expected columns, required values, and unique CINs. Treat a blank former name as valid and preserve original display strings. Derive state and status options from the data.

**Acceptance** All 600 source records are available with their original display values. A malformed row or duplicate CIN fails generation with an actionable error. A quoted field and a blank former name survive conversion. `companies.csv` remains byte-for-byte intact.

**Verified** Strict type checking, 15 automated tests, and the production build passed. Every field in the 600 built records matched the source, and the source checksum was unchanged.

## 2. Implement and test name and CIN matching

**Files** `src/search.ts`, `src/edit-distance.ts`, `src/search.test.ts`, and `scripts/evaluate-search.ts`.

- [x] Build a CIN lookup and prepare normalized current and former names and their tokens once. Normalize the query once per change.
- [x] Rank complete name matches first, token and prefix matches next, and close spelling matches last. Within a tier, prefer current-name matches when match quality is equivalent. Preserve exact punctuation as a tiebreaker for equivalent normalized names. For partial and fuzzy matches, favor an explicitly matching legal suffix after comparing exact word coverage.
- [x] For remaining ties, sort by registered name, state, and full CIN using a fixed comparison rule. Apply the same tie order to CIN suggestions. Check trimmed input length before matching and return a length message for queries over 160 characters.
- [x] Return one result per CIN with its strongest match and the name field that matched. For a CIN, normalize case and whitespace and check equality first. For plausible 20–22 character CIN queries with no exact hit, offer suggestions one substitution, adjacent transposition, insertion, or deletion away. Require the query to be within one edit of the CIN character format.

**Thresholds** Each meaningful query word must be accounted for. Prefixes require four characters on a single-word query and three in a multi-word query. A word can be one edit away if both spellings have at least five characters and the other words match by exact token or prefix. If either spelling has only four characters, another word of at least five characters must match exactly. A single-word typo requires at least six typed characters, a corrected word of at least seven characters, one eligible corrected spelling, and no exact token or prefix match. If standard matching returns zero results, allow two independently unambiguous one-edit corrections of words at least six characters long, with every resulting word matched exactly.

**Acceptance**

- `Indrayani Healthcare Private Limited` returns two exact current records above two exact former-name records. A focused test confirms an exact former name outranks a fuzzy current name.
- `Everline Foods Private Limited` finds Quillon Agro India Private Limited via `Everline Foods Pvt Ltd`. The two Indrayani Packaging records with and without parentheses remain separate.
- `Kaveri Trad` reaches Kaveriya Trading candidates through prefixes, and `Kaveryia Trading` recovers them through a transposition. A weak match on a legal suffix alone is excluded.
- A lowercase, whitespace-padded `U91543WB1991PTC100411` resolves to the exact record. `U91543WB1991PTC100441` yields no exact hit and can suggest the original CIN. Test a transposition, an unrelated CIN, and suppression of suggestions when an exact hit exists.
- A 160-character query is accepted for matching. A 161-character query and a much longer paste receive length feedback without fuzzy scoring. An unrelated name such as `Zqxvob Pmrgtk` returns zero results. Shuffling input records leaves ranked results and suggestions in the same order.
- `Wetsbrooke` recovers Westbrooke matches across multiple companies. Synthetic fixtures check that two plausible single-word corrections are rejected and that a prefix and typo must match distinct words. Unrelated extra words and short ambiguous prefixes return zero results.
- `node scripts/evaluate-search.ts` repeats the CSV relevance sweep and negative controls. Use `--examples` to print individual misses and ranking examples.

## 3. Apply filters and explain what they removed

**Files** `src/filters.ts` and `src/filters.test.ts`.

- [x] Apply state and status together to the ranked candidates. Reuse the candidates on filter changes. Count how many candidates each recovery action reveals, with a breakdown by match tier for name results.
- [x] Distinguish no candidates, all candidates hidden, and stronger tiers hidden while weaker results remain. A hidden exact CIN stays in the exact result branch and retains its filter recovery actions.
- [x] Treat an empty or whitespace-only query with no filters as the initial prompt, without listing all 600 companies. With one or both filters selected, browse companies matching those filters, using the same name, state, and CIN order and no relevance labels.

**Acceptance** For `Kaveriya Trading Private Limited` with Maharashtra and Active selected, clearing only Active reveals two exact matches. A test with a surviving weaker result still reports the hidden stronger matches. An exact CIN hidden by a filter yields a filter recovery action, and a query with no candidates yields no filter recovery claim. If both filters must be cleared, the recovery action says so.

Blank and whitespace-only searches behave alike. Maharashtra alone lists 60 companies, and Maharashtra plus Active lists 32. Clearing the last filter restores the initial prompt.

## 4. Build the interface and verify the user journey

**Files** `index.html`, `src/main.ts`, `src/registry-view.ts`, and `src/styles.css`.

- [x] Use the approved compact register. Search instantly through a labeled company name or CIN input, with native state and status selectors. Show registered name, full CIN, state, status, incorporation date, and match explanations. Put paid-up capital in expandable details and approximate CINs under **Possible CIN matches**.
- [x] Show total results and reveal 20 at a time with **Load more**, preserving the original order. Handle loading, load error with retry, blank query, no matches, filters hiding all or stronger matches, and no exact CIN match with or without suggestions. Keep the search query when a recovery action clears filters.
- [x] Keep controls and results readable from 320 px to desktop. Use semantic landmarks, visible labels, contrasting text and controls, visible focus, and logical keyboard order. Announce result counts and feedback through a polite status region without moving focus on search updates.

**Acceptance** Type checking, automated tests, and the production build pass. Use Playwright on the built app to cover the blank, filter-only, unrelated and overlong query, filter recovery, CIN suggestion, and data load retry states. Verify narrow and desktop widths and keyboard navigation. Confirm dynamic status announcements with a screen reader.

**Browser review** Playwright covered the listed states, pagination order, records and labels in the accessibility tree, keyboard focus, and overflow checks at 320–1440 px. A spoken screen-reader check is pending.

## 5. Document, deploy, and verify the live site

**Files** `README.md` and hosting configuration if required.

- [x] Document local setup, data generation, ranking and CIN suggestion rules, validation commands, and the static deployment process. Label the catalog as fictional in the interface.
- [x] Deploy the verified production build to a static host. Use Playwright against the live URL to confirm the JSON loads and that name search, filter recovery, and CIN suggestions behave as they do locally.
- [x] Record the live URL and verification results in the README.

**Release preparation** A clean install, 70 tests, strict type checking, the search evaluation, and the production build passed in a fresh checkout. Playwright verified the built site in Chromium with zero console errors during normal use. The retry test deliberately returned HTTP 503. Spoken screen-reader verification remains open.

**Production verification** The [public Vercel deployment](https://filesure-search-ten.vercel.app/) loaded all 600 records over HTTPS. An unauthenticated Playwright session verified typo ranking, former-name matches, exact and possible CINs, filter recovery, and mobile details. The browser console reported no errors during these checks.

**Acceptance** The README commands work from a clean checkout. The live site loads over HTTPS, its data request succeeds, and the three live search journeys pass. Record the URL and verification results with the deployment milestone.
