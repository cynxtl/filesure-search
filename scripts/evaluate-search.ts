import { readFileSync } from 'node:fs';
import { parseCompanies } from './parse-companies.ts';
import type { Company } from '../src/companies.ts';
import { createCompanySearch } from '../src/search.ts';
import type { NameMatch } from '../src/search.ts';

const { companies } = parseCompanies(readFileSync(new URL('../companies.csv', import.meta.url), 'utf8'));
const search = createCompanySearch(companies);
const showExamples = process.argv.includes('--examples');

function words(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function label(value: string): string {
  return words(value).join(' ').replace(/\bpvt ltd$/, 'private limited').replace(/\bltd$/, 'limited');
}

interface NameEntry {
  company: Company;
  name: string;
  field: NameMatch['field'];
}

function coreLabel(value: string): string {
  return label(value).replace(/\s+(?:private )?limited$/, '');
}

const nameFields = companies.flatMap((company) => {
  const entries: NameEntry[] = [{ company, name: company.name, field: 'current' }];
  if (company.formerName) entries.push({ company, name: company.formerName, field: 'former' });
  return entries;
});

function nameMatches(query: string): NameMatch[] {
  const result = search(query);
  return result.kind === 'name' ? result.matches : [];
}

function dropMiddle(word: string): string {
  const index = Math.floor(word.length / 2);
  return word.slice(0, index) + word.slice(index + 1);
}

function transpose(word: string): string {
  const pairs = Array.from({ length: word.length - 1 }, (_, index) => index)
    .filter((index) => word[index] !== word[index + 1]);
  const index = pairs[Math.floor(pairs.length / 2)];
  return index === undefined ? word : word.slice(0, index) + word[index + 1] + word[index] + word.slice(index + 2);
}

function rate(count: number, total: number): string {
  return `${count}/${total} (${(100 * count / total).toFixed(1)}%)`;
}

type Mutation = (value: string[]) => string[] | undefined;

function changeWord(predicate: (word: string, index: number) => boolean, change: (word: string) => string): Mutation {
  return (value) => {
    const index = value.findIndex(predicate);
    return index < 0 ? undefined : value.map((word, position) => position === index ? change(word) : word);
  };
}

function evaluateNames(title: string, entries: NameEntry[], mutate?: Mutation, singleWord = false) {
  const samples = entries.flatMap(({ company, name, field }) => {
    const clean = label(name);
    const core = coreLabel(name).split(' ');
    const changed = mutate?.(core);
    if (mutate && (!changed || changed.join(' ') === core.join(' '))) return [];
    const query = changed ? (
      singleWord ? changed[0] : changed.join(' ') + clean.slice(core.join(' ').length)
    ) : name;
    const matches = nameMatches(query);
    const position = matches.findIndex((match) => match.company.cin === company.cin);
    const first = matches[0];
    const firstMatchesLabel = !!first && (
      singleWord ? words(first.matchedName).includes(core[0]) : label(first.matchedName) === clean
    );
    return [{
      query,
      expectedName: name,
      expectedCin: company.cin,
      rank: position + 1,
      first: first?.matchedName,
      firstField: first?.field,
      firstTier: first?.tier,
      firstMatchesLabel,
      firstDiffersOnlyBySuffix: !!first && !firstMatchesLabel && coreLabel(first.matchedName) === core.join(' '),
      results: matches.length,
      exactField: matches[position]?.tier === 'exact' && matches[position]?.field === field,
    }];
  });

  const count = (test: (row: typeof samples[number]) => boolean) => samples.filter(test).length;
  const total = samples.length;
  const misses = samples.filter((row) => row.rank === 0);
  const offTargetFirst = samples.filter((row) => row.results > 0 && !row.firstMatchesLabel);
  if (showExamples) {
    console.log(`\n${title}`);
    const late = samples.filter((row) => row.rank > 5);
    const unique = (rows: typeof samples) => [...new Map(rows.map((row) => [row.query, row])).values()];
    const examples = [...unique(offTargetFirst).slice(0, 3), ...unique(misses).slice(0, 8), ...late.slice(0, 2)];
    if (examples.length) console.table(examples);
  }
  return {
    cohort: title,
    'Unique queries with a hit': rate(
      new Set(samples.filter((row) => row.rank > 0).map((row) => row.query)).size,
      new Set(samples.map((row) => row.query)).size,
    ),
    'Source CIN found': rate(count((row) => row.rank > 0), total),
    'Source CIN top 5': rate(count((row) => row.rank > 0 && row.rank <= 5), total),
    'Expected label top 1': rate(count((row) => row.firstMatchesLabel), total),
    'Top differs only by suffix': count((row) => row.firstDiffersOnlyBySuffix),
    'Exact source field': mutate ? '—' : rate(count((row) => row.exactField), total),
    'Zero results': count((row) => row.results === 0),
  };
}

const firstWord = (_word: string, index: number) => index === 0;
const twoTranspositions: Mutation = (value) => {
  const changed = value.slice(0, 2).map(transpose);
  if (changed.length < 2 || changed.some((word, index) => word === value[index])) return undefined;
  return [...changed, ...value.slice(2)];
};

console.table([
  evaluateNames('Registered names, exact', nameFields.filter(({ field }) => field === 'current')),
  evaluateNames('Former names, exact query', nameFields.filter(({ field }) => field === 'former')),
  evaluateNames('Middle letter missing from first word', nameFields, changeWord(firstWord, dropMiddle)),
  evaluateNames('Adjacent swap in first word', nameFields, changeWord(firstWord, transpose)),
  evaluateNames('Adjacent swap in 3–4 letter word', nameFields, changeWord((word) => word.length >= 3 && word.length <= 4, transpose)),
  evaluateNames('Middle letter missing from 5-letter word', nameFields, changeWord((word) => word.length === 5, dropMiddle)),
  evaluateNames('Adjacent swaps in two words', nameFields, twoTranspositions),
  evaluateNames('Single word with missing letter', nameFields, changeWord(firstWord, dropMiddle), true),
  evaluateNames('Single word with adjacent swap', nameFields, changeWord(firstWord, transpose), true),
  evaluateNames('Unrelated extra word (negative control)', nameFields, (value) => [...value, 'zqxvob']),
]);

const cinCases: [string, (cin: string) => string][] = [
  ['Exact CIN', (cin) => cin],
  ['Digit substitution', (cin) => cin.slice(0, -1) + (Number(cin.at(-1)) + 1) % 10],
  ['Letter in digit position', (cin) => cin.slice(0, 5) + 'X' + cin.slice(6)],
  ['Letter/digit adjacent swap', (cin) => cin.slice(0, 5) + cin[6] + cin[5] + cin.slice(7)],
  ['Missing character', (cin) => cin.slice(0, 5) + cin.slice(6)],
  ['Extra character', (cin) => cin.slice(0, 5) + '7' + cin.slice(5)],
];
console.table(cinCases.map(([cohort, mutate]) => {
  let exact = 0;
  let suggested = 0;
  let first = 0;
  let otherCandidates = 0;
  let classifiedAsName = 0;
  for (const { cin } of companies) {
    const result = search(mutate(cin));
    if (result.kind !== 'cin') {
      classifiedAsName++;
      continue;
    }
    if (result.exact?.cin === cin) exact++;
    if (result.suggestions.some((company) => company.cin === cin)) suggested++;
    if (result.suggestions[0]?.cin === cin) first++;
    if ((result.exact && result.exact.cin !== cin) ||
        result.suggestions.some((company) => company.cin !== cin)) otherCandidates++;
  }
  return { cohort, cases: companies.length, exact, suggested, 'First suggestion': first, otherCandidates, classifiedAsName };
}));

const coreWords = nameFields.map(({ name }) => coreLabel(name).split(' '));
const brands = [...new Set(coreWords.map(([brand]) => brand))];
const sectors = [...new Set(coreWords.map(([, sector]) => sector))].filter(Boolean);
const absentPairs = brands.flatMap((brand) => sectors
  .filter((sector) => sector !== brand && !coreWords.some((terms) => terms.includes(brand) && terms.includes(sector)))
  .map((sector) => [brand, sector]));
const negativeQueries = [
  { cohort: 'Unrelated names and short unanchored tokens', queries: ['Zqxvob Pmrgtk', 'Waffle Bicycle', 'Qzxqzx', 'Agor', 'Fods', 'Atlo', 'Va', 'UP'] },
  { cohort: 'Known words with no company using both', queries: absentPairs.map((pair) => pair.join(' ')) },
  {
    cohort: 'Two typos of a name absent from the catalog',
    queries: absentPairs.filter((pair) => pair.every((word) => word.length >= 6 && transpose(word) !== word))
      .map((pair) => pair.map(transpose).join(' ')),
  },
  {
    cohort: 'Unrelated or multiply damaged CINs',
    queries: ['L00000AA2020PLC000000', 'L0000AA2020PLC000000', 'L000000AA2020PLC000000', 'U915WB1991PTC100411', 'U91543WB1991PTC100499'],
  },
];

console.table(negativeQueries.map(({ cohort, queries }) => {
  const unique = [...new Set(queries)];
  const hits = unique.filter((query) => {
    const result = search(query);
    return result.kind === 'name' ? result.matches.length > 0 :
      result.kind === 'cin' && Boolean(result.exact || result.suggestions.length);
  });
  if (showExamples && hits.length) console.log(cohort, 'examples with unexpected results:', hits.slice(0, 10));
  return { cohort, cases: unique.length, 'Unexpected results': hits.length };
}));

const examples = [
  ['Bluepeak Inrfa India Private Limited', 'Bluepeak Infra India Private Limited', true],
  ['Manthan Argo', 'Manthan Agro', false],
  ['Everline Fods', 'Everline Foods', false],
  ['Manthn', 'Manthan', false],
  ['Kaveryia Tradnig', 'Kaveriya Trading', false],
] as const;

for (const [query, corrected, complete] of examples) {
  const expected = nameFields.filter(({ name }) => {
    const clean = label(name);
    const target = label(corrected);
    return clean === target || (!complete && clean.startsWith(target + ' '));
  });
  const actual = nameMatches(query);
  const correctCins = new Set(expected.map(({ company }) => company.cin));
  const found = actual.filter(({ company }) => correctCins.has(company.cin)).length;
  console.log(`\n${query}: expected ${correctCins.size}, got ${actual.length}, recovered ${found}`);
  const displayExpected = showExamples ? expected : expected.slice(0, 8);
  console.log('Expected:', displayExpected.map(({ company, name, field }) => `${company.cin} ${name} [${field}]`).join(' | '),
    expected.length > displayExpected.length ? `(+${expected.length - displayExpected.length} more)` : '');
  if (actual.length) console.table(actual.map(({ company, matchedName, field, tier }, index) => ({
    rank: index + 1, cin: company.cin, registered: company.name, matchedName, field, tier, expected: correctCins.has(company.cin),
  })));
}
