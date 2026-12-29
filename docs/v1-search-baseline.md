# FileSure v1 search baseline

Production reference: `v1.0.0` (`422e368be0710be596b139f3b31d71c485514a52`), confirmed as the active source commit in [Vercel](https://vercel.com/cynxtls-projects/filesure-search). The production URL is [FileSure Company Search](https://filesure-search-ten.vercel.app/).

Dataset: 600 fictional companies, including 90 records with former names. SHA-256 of `companies.csv`: `fad7d590ec092e0fd3c67a2cd499b39f7e7a84906cfc5357fde6277b1a572e09`.

## Reproduce

From a checkout of `v1.0.0`, using Node.js 22.18.0 and npm 10.9.3:

```sh
npm ci --include=dev
node scripts/evaluate-search.ts
node scripts/evaluate-search.ts --examples
```

The evaluator runs deterministic name and CIN queries against the unfiltered catalog. A hit means the source record’s CIN appeared in the results. Several records can share the same query, so the denominators below count record-level cases unless otherwise specified.

## Name recovery

| Cohort | Source CIN found | Source CIN in top five |
| --- | ---: | ---: |
| Exact registered name | 600/600 | 600/600 |
| Exact former name | 90/90 | 90/90 |
| First word missing a middle letter, rest of name intact | 690/690 | 690/690 |
| Adjacent swap in first word, rest of name intact | 690/690 | 690/690 |
| Adjacent swap in a 3–4 letter word | 61/61 | 61/61 |
| Five-letter word missing a middle letter | 283/283 | 283/283 |
| Adjacent swaps in two words | 526/690 (76.2%) | 526/690 (76.2%) |
| Single word missing a letter | 632/690 (91.6%) | 116/690 (16.8%) |
| Single word with an adjacent swap | 632/690 (91.6%) | 116/690 (16.8%) |

Each first-word typo cohort returned the expected full label first in 690/690 cases. Each single-word cohort recovered at least one intended company for 23 of 25 distinct queries. The original five examples recovered 1/1, 3/3, 1/1, 33/33, and 6/6 intended records in the evaluator’s order. The intended Bluepeak record ranked first.

## CIN and negative controls

- Exact CINs resolved in 600/600 cases.
- Each one-edit CIN cohort recovered the intended record as the only suggestion in 600/600 cases. The cohorts cover a digit substitution, a letter in a digit position, an adjacent letter/digit swap, an omitted character, and an extra character.
- All 60 negative queries returned no match. These cover unrelated or short names, absent word pairs with and without typos, and unrelated or multiply damaged CINs. All 690 unrelated-extra-word record cases also returned no match.

This baseline measures relevance on controlled inputs from the fictional catalog. It does not measure browser latency, network cost, or behavior on larger catalogs. The tagged checkout passed all 70 tests, strict type checking, and the production build.
