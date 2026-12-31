import { deepStrictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCompanies } from './parse-companies.ts';
import { createCompanySearch } from '../src/search.ts';
import { relevanceCases } from '../tests/fixtures/relevance-cases.ts';

const { companies } = parseCompanies(readFileSync(new URL('../companies.csv', import.meta.url), 'utf8'));
const search = createCompanySearch(companies);
const baselinePath = process.argv[2];
const baseline = baselinePath
  ? (await import(pathToFileURL(resolve(baselinePath)).href)).createCompanySearch(companies)
  : undefined;

// Label by literal core words in the CSV independently of ranker scoring.
const labelRows = companies.flatMap(({ cin, name, formerName }) =>
  [name, formerName].filter(Boolean).map((companyName) => {
    const terms = companyName.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    if (['limited', 'ltd'].includes(terms.at(-1))) terms.pop();
    if (['private', 'pvt'].includes(terms.at(-1))) terms.pop();
    return { cin, tokens: [...new Set(terms)] };
  }));
const source = labelRows.map(({ tokens }) => tokens);
const vocabulary = new Set(source.flat());
const truthCache = new Map();
function expected(tokens) {
  const key = [...tokens].sort().join(' ');
  if (!truthCache.has(key)) {
    truthCache.set(key, new Set(labelRows.filter(row =>
      tokens.every(token => row.tokens.includes(token))).map(({ cin }) => cin)));
  }
  return truthCache.get(key);
}

const types = ['delete', 'insert', 'substitute', 'swap'];
function mutate(word, type, variant) {
  const indices = [1, Math.floor(word.length / 2), word.length - 1];
  const index = indices[variant];
  const letter = ['x', 'q', 'z'].find(c => c !== word[index] && c !== word[index - 1]);
  if (type === 'delete') return word.slice(0, index) + word.slice(index + 1);
  if (type === 'insert') return word.slice(0, index) + letter + word.slice(index);
  if (type === 'substitute') return word.slice(0, index) + letter + word.slice(index + 1);
  const swaps = [1, Math.floor((word.length - 1) / 2), word.length - 2, 0];
  const swap = [swaps[variant], ...swaps].find(i => word[i] !== word[i + 1]);
  return word.slice(0, swap) + word[swap + 1] + word[swap] + word.slice(swap + 2);
}

const tests = new Map();
function add(cohort, group, tokens, indices, changes, variant, negative = false) {
  const query = tokens.map((word, i) => indices.includes(i) ? mutate(word, changes[indices.indexOf(i)], variant) : word).join(' ');
  const cins = negative ? new Set() : expected(tokens);
  const key = JSON.stringify([group, cohort, query, tokens]);
  tests.set(key, { cohort, group, query, clean: tokens.join(' '), cins });
}
const phrases = [...new Map(source.map(tokens => [tokens.join(' '), tokens])).values()];
const pairs = new Map();
for (const tokens of phrases) {
  const longEnough = tokens.map((token, i) => token.length >= 4 ? i : -1).filter(i => i >= 0);
  for (const [offset, a] of longEnough.entries()) {
    for (const b of longEnough.slice(offset + 1)) {
      const pair = [tokens[a], tokens[b]];
      pairs.set(pair.join(' '), pair);
    }
  }
  if (tokens.length > 2 && longEnough.length >= 2) {
    for (const a of types) for (const b of types) for (let variant = 0; variant < 3; variant++) {
      add(a + '+' + b, 'With extra exact words', tokens, longEnough.slice(0, 2), [a, b], variant);
    }
  }
  if (longEnough.length >= 3) {
    for (let variant = 0; variant < 3; variant++) {
      for (let start = 0; start < types.length; start++) {
        add('Three edited words', 'Three-word limit', tokens, longEnough.slice(0, 3),
          [types[start], types[(start + 1) % 4], types[(start + 2) % 4]], variant);
      }
    }
  }
}
for (const pair of pairs.values()) {
  for (const a of types) for (const b of types) for (let variant = 0; variant < 3; variant++) {
    add(a + '+' + b, 'Two-word query', pair, [0, 1], [a, b], variant);
  }
}
const roleWords = [0, 1].map(i => [...new Set(phrases.map(p => p[i]).filter(word => word?.length >= 4))]);
for (const a of roleWords[0]) for (const b of roleWords[1]) {
  if (a === b || expected([a, b]).size) continue;
  for (let i = 0; i < types.length; i++) for (let j = 0; j < types.length; j++) {
    add('Words from different companies', 'Cross-company negatives', [a, b], [0, 1], [types[i], types[j]], (i + j) % 3, true);
  }
}
function oneEdits(word) {
  const edits = new Set();
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i <= word.length; i++) {
    for (const c of alphabet) {
      edits.add(word.slice(0, i) + c + word.slice(i));
      if (i < word.length && c !== word[i]) edits.add(word.slice(0, i) + c + word.slice(i + 1));
    }
    if (i < word.length) edits.add(word.slice(0, i) + word.slice(i + 1));
    if (i + 1 < word.length && word[i] !== word[i + 1]) {
      edits.add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
    }
  }
  return edits;
}
const collisions = new Map();
for (const word of vocabulary) {
  for (const edit of oneEdits(word)) {
    if (edit.length < 4 || vocabulary.has(edit)) continue;
    const list = collisions.get(edit) ?? [];
    list.push(word);
    collisions.set(edit, list);
  }
}
const collisionCases = [];
for (const [typed, possible] of collisions) {
  if (possible.length < 2) continue;
  for (const other of vocabulary) {
    if (other.length < 6 || possible.includes(other)) continue;
    const intents = possible.map(word => ({ word, cins: expected([other, word]) }));
    if (!intents.some(intent => intent.cins.size)) continue;
    for (const type of types) {
      const query = mutate(other, type, 1) + ' ' + typed;
      for (const intent of intents) {
        collisionCases.push({ cohort: 'Shared one-edit spelling', query,
          group: intent.cins.size ? 'Collision positives' : 'Collision negatives', clean: other + ' ' + intent.word, cins: intent.cins });
      }
    }
  }
}
const cases = [...tests.values(), ...collisionCases];
const known = relevanceCases(companies).map(entry => ({
  ...entry, group: entry.expectedCins.length ? 'Existing positive benchmark' : 'Existing negative controls',
  cins: new Set(entry.expectedCins),
}));
function metrics(group, rows, method) {
  let expectedTotal = 0, exact = 0, hits = 0, returned = 0, useful = 0, wrong = 0, empty = 0, first = 0;
  const falseQueries = new Set();
  for (const row of rows) {
    const result = row[method];
    const matches = result.kind === 'name' ? result.matches : [];
    expectedTotal += row.cins.size;
    const correct = matches.filter(match => row.cins.has(match.company.cin)).length;
    hits += correct;
    exact += Number(correct > 0);
    first += Number(matches.length > 0 && row.cins.has(matches[0].company.cin));
    returned += matches.length;
    if (!row.cins.size && matches.length) falseQueries.add(row.query);
    if (!matches.length && !result.spellingSuggestion) empty++;
    if (result.spellingSuggestion) {
      const suggestion = (method === 'prior' ? baseline : search)(result.spellingSuggestion);
      const correctSuggestion = suggestion.kind === 'name' && suggestion.matches.length > 0 &&
        suggestion.matches.every(match => row.cins.has(match.company.cin));
      if (correctSuggestion) useful++;
      else wrong++;
    }
  }
  const rate = (n, d) => d ? (100 * n / d).toFixed(1) : '-';
  return { group, method, cases: rows.length, hit: rate(exact, rows.length), top1: rate(first, rows.length),
    recall: rate(hits, expectedTotal), precision: rate(hits, returned), falseQueries: falseQueries.size, useful, wrong, empty };
}
const observed = [...cases, ...known].map(test => {
  const current = search(test.query);
  const prior = baseline?.(test.query);
  if (prior && (test.group.startsWith('Existing') ||
    (prior.kind === 'name' && (prior.matches.length || prior.spellingSuggestion)))) {
    deepStrictEqual(current, prior, 'Existing result changed: ' + test.query);
  }
  return { ...test, current, prior };
});
const methods = baseline ? ['prior', 'current'] : ['current'];
console.log({ records: companies.length, nameFields: labelRows.length, vocabulary: vocabulary.size,
  uniqueGeneratedQueries: new Set(cases.map(({ query }) => query)).size, existingCases: known.length });
console.table([...new Set(observed.map(row => row.group))].flatMap(group => {
  const rows = observed.filter(row => row.group === group);
  return methods.map(method => metrics(group, rows, method));
}));
const twoWord = observed.filter(row => row.group === 'Two-word query');
console.table([...new Set(twoWord.map(row => row.cohort))].map(cohort => {
  const rows = twoWord.filter(row => row.cohort === cohort);
  const current = metrics(cohort, rows, 'current');
  return {
    cohort, cases: rows.length,
    ...(baseline ? { previousRecall: metrics(cohort, rows, 'prior').recall } : {}),
    recall: current.recall, precision: current.precision, suggestions: current.useful,
  };
}));
