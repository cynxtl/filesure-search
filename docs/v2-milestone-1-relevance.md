# FileSure v2 milestone 1 relevance results

Baseline: the unchanged search engine at `77aff90`, whose search source matches deployed `v1.0.0`. The expanded fixtures were run before editing the engine and rerun after the fallback was added. Both runs used the original 600-record CSV.

## Results

| Cohort | Cases | Top-five precision v1 → v2 | Top-five recall v1 → v2 | Full recall v1 → v2 |
| --- | ---: | ---: | ---: | ---: |
| One insertion, deletion, substitution or swap | 128 | 100% → 100% | 100% → 100% | 100% → 100% |
| Two edits in one word with an exact supporting word | 32 | N/A → 100% | 0% → 100% | 0% → 100% |
| Two edits in a standalone word | 23 | N/A → N/A | 0% → 0% | 0% → 0% |
| Former-name typo | 24 | 100% → 100% | 98.81% → 98.81% | 100% → 100% |
| Short anchored typo | 22 | 100% → 100% | 98.70% → 98.70% | 100% → 100% |
| Ambiguous brand | 23 | 100% → 100% | 18.97% → 18.97% | 100% → 100% |
| Shared company name | 24 | 100% → 100% | 98.61% → 98.61% | 100% → 100% |

The 23 standalone queries produced zero ranked results in both runs. Spelling-suggestion recall improved from 0/23 to 23/23, and all 23 returned suggestions matched the expected word. All 55 expanded negative queries stayed empty and received no spelling suggestions.

The original evaluator retained 600/600 exact registered-name hits, 90/90 exact former-name hits, 600/600 exact CINs, and 600/600 suggestions per one-edit CIN cohort. The original two-word transposition cohort stayed at 526/690, with no hits on the 60 original negative queries or the 690 unrelated-extra-word cases.

## Method and limits

Run `node scripts/evaluate-relevance.ts --json` for cohort metrics, `node scripts/evaluate-relevance.ts --cases` for individual labels and results, and `node scripts/evaluate-search.ts` for the unchanged v1 sweep. To reproduce the before-run, use the milestone’s `scripts/evaluate-relevance.ts` and `tests/fixtures/relevance-cases.ts` in a temporary checkout of `77aff90`, keeping its original `src/` and CSV.

Precision averages the relevant share of up to five returned records per query with any results. Recall uses all labeled relevant CINs, with misses counted as zero. Fixture labels use literal CSV name words independently of ranking, and multiple matching CINs can be relevant. Suggestions and negative queries are counted separately.

The new fallback runs after the existing paths. It corrects a single long word by two edits only when there is one eligible spelling. Other words must match exactly, and a standalone correction produces a suggestion without ranked results. Ambiguous corrections deliberately abstain. The engine returns the suggestion separately for the later UI milestone.

These figures describe controlled queries on one fictional catalog. They do not establish performance or relevance on production traffic, larger datasets, or indexed retrieval. No database or hosted benchmark ran for this milestone.

**Verified** All 78 tests, strict type checking, and the production build passed. The source CSV checksum matched v1.
