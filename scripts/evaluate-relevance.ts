import { readFileSync } from 'node:fs';
import { parseCompanies } from './parse-companies.ts';
import { createCompanySearch } from '../src/search.ts';
import { relevanceCases } from '../tests/fixtures/relevance-cases.ts';

const { companies } = parseCompanies(readFileSync(new URL('../companies.csv', import.meta.url), 'utf8'));
const search = createCompanySearch(companies);
const observations = relevanceCases(companies).map((fixture) => {
  const result = search(fixture.query);
  const returned = result.kind === 'name' ? result.matches.map(({ company }) => company.cin) : [];
  // V1 has no spelling suggestion field. Keep the same evaluator usable for the before and after runs.
  const spelling = 'spellingSuggestion' in result && typeof result.spellingSuggestion === 'string'
    ? result.spellingSuggestion : null;
  const expected = new Set(fixture.expectedCins);
  const topFive = returned.slice(0, 5);
  const correct = (cins: string[]) => cins.filter((cin) => expected.has(cin)).length;
  return {
    ...fixture,
    returned,
    spelling,
    precisionAtFive: topFive.length ? correct(topFive) / topFive.length : null,
    recallAtFive: expected.size ? correct(topFive) / expected.size : null,
    fullRecall: expected.size ? correct(returned) / expected.size : null,
  };
});

function mean(values: (number | null)[]): number | null {
  const measured = values.filter((value) => value !== null);
  return measured.length ? measured.reduce((sum, value) => sum + value, 0) / measured.length : null;
}

const cohorts = [...new Set(observations.map(({ cohort }) => cohort))].map((cohort) => {
  const cases = observations.filter((item) => item.cohort === cohort);
  const negatives = cases.filter(({ expectedCins }) => !expectedCins.length);
  const expectedSuggestions = cases.filter(({ expectedSpelling }) => expectedSpelling);
  const suggestions = cases.filter(({ spelling }) => spelling !== null);
  const correctSuggestions = suggestions.filter(({ spelling, expectedSpelling }) => spelling === expectedSpelling).length;
  return {
    cohort,
    cases: cases.length,
    precisionAtFive: mean(cases.map((item) => item.precisionAtFive)),
    recallAtFive: mean(cases.map((item) => item.recallAtFive)),
    fullRecall: mean(cases.map((item) => item.fullRecall)),
    abstentions: cases.filter(({ returned }) => returned.length === 0).length,
    falsePositiveQueries: negatives.filter(({ returned }) => returned.length > 0).length,
    falseSuggestionQueries: negatives.filter(({ spelling }) => spelling !== null).length,
    suggestionPrecision: suggestions.length ? correctSuggestions / suggestions.length : null,
    suggestionRecall: expectedSuggestions.length ? correctSuggestions / expectedSuggestions.length : null,
  };
});

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(cohorts, null, 2));
} else if (process.argv.includes('--cases')) {
  console.log(JSON.stringify(observations, null, 2));
} else {
  console.table(cohorts);
}
