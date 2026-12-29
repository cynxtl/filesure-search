import type { Company } from '../../src/companies.ts';

export interface RelevanceCase {
  cohort: string;
  query: string;
  expectedCins: string[];
  expectedSpelling?: string;
}

function coreWords(name: string): string[] {
  const words = name.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (['limited', 'ltd'].includes(words.at(-1) ?? '')) {
    words.pop();
    if (['private', 'pvt'].includes(words.at(-1) ?? '')) words.pop();
  }
  return words;
}

function sample<T>(items: T[], count: number): T[] {
  return Array.from({ length: Math.min(count, items.length) }, (_, index) => items[Math.floor(index * items.length / Math.min(count, items.length))]);
}

function transpose(word: string): string {
  const index = [...word].findIndex((letter, position) => position > 0 && position + 2 < word.length && letter !== word[position + 1]);
  return index < 0 ? word : word.slice(0, index) + word[index + 1] + word[index] + word.slice(index + 2);
}

function combinedEdit(word: string, index: number): string {
  switch (index % 4) {
    case 0: return 'z' + word.slice(0, -1); // Stray leading letter and omitted final letter.
    case 1: return transpose(word).slice(0, -1); // Adjacent swap and deletion.
    case 2: return word[0] + 'x' + word.slice(2, -2) + 'q' + word.at(-1); // Two substitutions.
    default: return word[0] + 'vv' + word.slice(1); // Two insertions.
  }
}

export function relevanceCases(companies: readonly Company[]): RelevanceCase[] {
  const entries = companies.flatMap(({ cin, name, formerName }) => [
    { cin, words: coreWords(name), former: false },
    ...(formerName ? [{ cin, words: coreWords(formerName), former: true }] : []),
  ]);
  // Labels come from literal words in the CSV, independently of the ranker's normalization and scoring.
  const expected = (words: string[]) => [...new Set(entries
    .filter((entry) => words.every((word) => entry.words.includes(word)))
    .map(({ cin }) => cin))].sort();
  const fixture = (cohort: string, query: string, words: string[]) => ({ cohort, query, expectedCins: words.length ? expected(words) : [] });
  const distinctPhrases = [...new Set(entries.filter(({ words }) => words[0].length >= 7 && words[1].length >= 5)
    .map(({ words }) => words.join(' ')))].sort();
  const phrases = sample(distinctPhrases, 32).map((phrase) => phrase.split(' '));
  const brands = [...new Set(entries.map(({ words }) => words[0]).filter((word) => word.length >= 7))].sort();
  const aliases = sample([...new Set(entries.filter(({ former, words }) => former && words[0].length >= 7)
    .map(({ words }) => words.join(' ')))].sort(), 24);
  const shortPhrases = sample([...new Set(entries.filter(({ words }) => words[1] === 'agro')
    .map(({ words }) => words.slice(0, 2).join(' ')))].sort(), 24);
  const duplicatePhrases = [...new Set(entries.map(({ words }) => words.join(' ')))].sort()
    .filter((phrase) => expected(phrase.split(' ')).length > 1);

  return [
    ...phrases.flatMap(([brand, ...rest], index) => [
      fixture('One insertion', [brand[0] + 'z' + brand.slice(1), ...rest].join(' '), [brand, ...rest]),
      fixture('One deletion', [brand[0] + brand.slice(2), ...rest].join(' '), [brand, ...rest]),
      fixture('One substitution', [brand[0] + 'q' + brand.slice(2), ...rest].join(' '), [brand, ...rest]),
      fixture('One adjacent swap', [transpose(brand), ...rest].join(' '), [brand, ...rest]),
      fixture('Two edits in one anchored word', [combinedEdit(brand, index), ...rest].join(' '), [brand, ...rest]),
      fixture('Extra unrelated word', [brand, ...rest, 'zqxvob'].join(' '), []),
    ]),
    ...brands.map((brand, index) => ({
      ...fixture('Two edits in an unanchored word', combinedEdit(brand, index), [brand]),
      expectedSpelling: brand,
    })),
    ...aliases.map((name) => {
      const words = name.split(' ');
      return fixture('Former-name typo', [transpose(words[0]), ...words.slice(1)].join(' '), words);
    }),
    ...shortPhrases.map((phrase) => fixture('Short anchored typo', phrase.replace(/agro$/, 'agor'), phrase.split(' '))),
    ...brands.map((brand) => fixture('Ambiguous brand', brand, [brand])),
    ...sample(duplicatePhrases, 24).map((phrase) => fixture('Shared company name', phrase, phrase.split(' '))),
    ...brands.map((brand, index) => fixture('Unrelated typo pair', combinedEdit(brand, index) + ' qmrpzk', [])),
  ];
}
