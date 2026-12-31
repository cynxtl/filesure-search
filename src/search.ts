import { CIN_SHAPE, cinShape, compareCompanies, compareText } from './companies.ts';
import type { Company } from './companies.ts';
import { isOneEditApart, isWithinTwoEdits } from './edit-distance.ts';

export const MAX_QUERY_LENGTH = 160;
const MIN_ANCHOR_LENGTH = 5;
const MIN_SHORT_TYPO_LENGTH = 4;
const MIN_FALLBACK_WORD_LENGTH = 6;
const MAX_TWO_EDIT_MATCH_COST = 0.42;
const MAX_TWO_EDIT_SUGGESTION_COST = 0.45;
export const nameMatchTierOrder = { exact: 0, partial: 1, fuzzy: 2 } as const;

type LegalSuffix = 'limited' | 'private limited';

export interface NameMatch {
  company: Company;
  tier: keyof typeof nameMatchTierOrder;
  field: 'current' | 'former';
  matchedName: string;
  legalSuffixMismatch?: { requested: LegalSuffix; registered: LegalSuffix };
}

export type SearchResult =
  | { kind: 'blank' }
  | { kind: 'too-long'; maxLength: number }
  | { kind: 'name'; matches: NameMatch[]; spellingSuggestion?: string }
  | { kind: 'cin'; exact: Company | null; suggestions: Company[] };

export interface NameForm {
  literal: string;
  normalized: string;
  tokens: string[];
  legalSuffix: LegalSuffix | null;
}

interface PreparedName extends NameForm {
  original: string;
  field: NameMatch['field'];
}

interface PreparedCompany {
  company: Company;
  names: PreparedName[];
}

interface Evidence {
  tier: NameMatch['tier'];
  field: NameMatch['field'];
  literal: boolean;
  exactTokens: number;
  extraTokens: number;
  suffixMatches: boolean;
}

interface TokenMatches {
  prefixes: Set<string>;
  typos: Set<string>;
}

export function normalizeName(value: string): NameForm {
  const literal = value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const normalized = literal
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim()
    .replace(/(?:^| )(?:private|pvt) (?:limited|ltd)$/u, ' private limited')
    .replace(/(?:^| )ltd$/u, ' limited')
    .trim();
  const suffix = normalized.match(/(?:^| )((?:private )?limited|private|pvt)$/u);
  const legalSuffix = suffix ? (suffix[1] === 'limited' ? 'limited' : 'private limited') : null;
  const core = suffix ? normalized.slice(0, suffix.index) : normalized;
  const tokens = core ? [...new Set(core.split(' '))] : [];
  return { literal, normalized, tokens, legalSuffix };
}

// Query-time only. Indexed company names keep the same normalization.
function completedLegalSuffix(form: NameForm): NameForm | undefined {
  if (form.legalSuffix) return undefined;
  const words = form.normalized.split(' ');
  const fragment = words.pop()!;
  if (fragment.length < 2) return undefined;
  const hasPrivate = words.at(-1) === 'private' || words.at(-1) === 'pvt';
  if ('limited'.startsWith(fragment)) {
    if (hasPrivate) words.pop();
    return normalizeName([...words, hasPrivate ? 'private limited' : 'limited'].join(' '));
  }
  if (!hasPrivate && 'private'.startsWith(fragment)) return normalizeName([...words, 'private limited'].join(' '));
  return undefined;
}

export function incompleteLegalSuffix(form: NameForm): NameForm | undefined {
  const completed = completedLegalSuffix(form);
  return completed?.tokens.some((token) => token.length >= MIN_ANCHOR_LENGTH) ? completed : undefined;
}

export function isLegalSuffixOnly(form: NameForm): boolean {
  return Boolean(form.legalSuffix && !form.tokens.length) || completedLegalSuffix(form)?.tokens.length === 0;
}

function prepareName(original: string, field: NameMatch['field']): PreparedName {
  return { original, field, ...normalizeName(original) };
}

function compareEvidence(left: Evidence, right: Evidence): number {
  const tier = nameMatchTierOrder[left.tier] - nameMatchTierOrder[right.tier];
  const field = Number(left.field === 'former') - Number(right.field === 'former');
  if (tier) return tier;
  if (left.tier === 'exact') return field || Number(right.literal) - Number(left.literal);

  return right.exactTokens - left.exactTokens ||
    Number(right.suffixMatches) - Number(left.suffixMatches) ||
    left.extraTokens - right.extraTokens || field;
}

export function nameTokenEditBudget(tokens: string[], token: string, suffixFragment = false): number {
  const single = tokens.length === 1;
  if (token.length < (single ? 6 : MIN_SHORT_TYPO_LENGTH)) return 0;
  const canUseTwo = single ? token.length >= 7 : token.length >= MIN_FALLBACK_WORD_LENGTH &&
    tokens.some((other) => other !== token && other.length >= MIN_ANCHOR_LENGTH);
  return !suffixFragment && canUseTwo ? 2 : 1;
}

function findTokenMatches(query: string[], vocabulary: Set<string>): Map<string, TokenMatches> {
  const single = query.length === 1;
  const prefixMinimum = single ? 4 : 3;
  const typedMinimum = single ? 6 : MIN_SHORT_TYPO_LENGTH;
  const candidateMinimum = single ? 7 : MIN_SHORT_TYPO_LENGTH;
  const matches = new Map<string, TokenMatches>();

  for (const token of query) {
    const prefixes = new Set<string>();
    const typos = new Set<string>();
    for (const candidate of vocabulary) {
      if (candidate === token) continue;
      if (token.length >= prefixMinimum && candidate.startsWith(token)) {
        prefixes.add(candidate);
      } else if (token.length >= typedMinimum && candidate.length >= candidateMinimum &&
                 isOneEditApart(token, candidate)) {
        typos.add(candidate);
      }
    }

    // An uncorroborated typo is useful only if it points to one likely spelling.
    if (single && (vocabulary.has(token) || prefixes.size > 0 || typos.size !== 1)) {
      typos.clear();
    }
    matches.set(token, { prefixes, typos });
  }
  return matches;
}

function fitsPrefixes(tokens: string[], words: string[], alternatives: Map<string, TokenMatches>): boolean {
  const available = new Set(words);
  for (const token of tokens) {
    const choices = alternatives.get(token)?.prefixes;
    const word = words.find((candidate) => available.has(candidate) && choices?.has(candidate));
    if (!word) return false;
    available.delete(word);
  }
  return true;
}

function fitsOneTypo(
  tokens: string[],
  words: string[],
  alternatives: Map<string, TokenMatches>,
  hasExactAnchor: boolean,
): boolean {
  for (const token of tokens) {
    const choices = alternatives.get(token)?.typos;
    if (!choices?.size || (token.length === MIN_SHORT_TYPO_LENGTH && !hasExactAnchor)) continue;

    // Reserve the corrected word so a prefix cannot consume it first.
    const otherTokens = tokens.filter((other) => other !== token);
    for (const word of words) {
      if ((word.length > MIN_SHORT_TYPO_LENGTH || hasExactAnchor) && choices.has(word) &&
          fitsPrefixes(otherTokens, words.filter((other) => other !== word), alternatives)) {
        return true;
      }
    }
  }
  return false;
}

function nameEvidence(query: NameForm, name: PreparedName, tier: NameMatch['tier'], exactTokens: number): Evidence {
  return {
    tier,
    field: name.field,
    literal: query.literal === name.literal,
    exactTokens,
    extraTokens: name.tokens.length - query.tokens.length,
    suffixMatches: query.legalSuffix !== null && query.legalSuffix === name.legalSuffix,
  };
}

function matchName(
  query: NameForm, name: PreparedName, alternatives: Map<string, TokenMatches>, suffixFragment: boolean,
): Evidence | null {
  if (suffixFragment && name.legalSuffix !== query.legalSuffix) return null;
  if (!suffixFragment && query.normalized === name.normalized) {
    return nameEvidence(query, name, 'exact', query.tokens.length);
  }
  if (name.tokens.length < query.tokens.length) return null;

  const available = new Set(name.tokens);
  let hasExactAnchor = false;
  let hasFourLetterAnchor = false;
  const remaining = query.tokens.filter((token) => {
    if (!available.delete(token)) return true;
    if (token.length >= MIN_ANCHOR_LENGTH) hasExactAnchor = true;
    if (token.length >= MIN_SHORT_TYPO_LENGTH) hasFourLetterAnchor = true;
    return false;
  });
  const exactTokens = query.tokens.length - remaining.length;
  const words = [...available];
  if ((!suffixFragment || hasExactAnchor) && fitsPrefixes(remaining, words, alternatives)) {
    return nameEvidence(query, name, 'partial', exactTokens);
  }
  if (suffixFragment) {
    const [typed] = remaining;
    if (!hasFourLetterAnchor || remaining.length !== 1 || typed.length < MIN_ANCHOR_LENGTH) return null;
    const choices = alternatives.get(typed);
    if (choices?.prefixes.size || choices?.typos.size !== 1) return null;
    const [word] = choices.typos;
    return word.length >= MIN_ANCHOR_LENGTH && available.has(word) ? nameEvidence(query, name, 'fuzzy', exactTokens) : null;
  }
  if (fitsOneTypo(remaining, words, alternatives, hasExactAnchor)) return nameEvidence(query, name, 'fuzzy', exactTokens);
  return null;
}

function correctTwoTypos(
  tokens: string[], vocabulary: Set<string>, alternatives: Map<string, TokenMatches>,
): string[] | null {
  const corrected: string[] = [];
  let edits = 0;
  for (const token of tokens) {
    if (vocabulary.has(token)) {
      corrected.push(token);
      continue;
    }
    const typos = alternatives.get(token)?.typos;
    if (token.length < MIN_FALLBACK_WORD_LENGTH || typos?.size !== 1 || edits === 2) return null;
    const [replacement] = typos;
    if (replacement.length < MIN_FALLBACK_WORD_LENGTH) return null;
    corrected.push(replacement);
    edits++;
  }
  return edits === 2 && new Set(corrected).size === tokens.length ? corrected : null;
}

function isAdjacentSwap(typed: string, word: string): boolean {
  if (typed.length !== word.length) return false;
  let index = 0;
  while (index < typed.length && typed[index] === word[index]) index++;
  return index + 1 < typed.length && typed[index] === word[index + 1] &&
    typed[index + 1] === word[index] && typed.slice(index + 2) === word.slice(index + 2);
}

function correctTransposedPair(
  tokens: string[], vocabulary: Set<string>, alternatives: Map<string, TokenMatches>, prepared: PreparedCompany[],
): { tokens: [string, string]; ambiguous: boolean } | null {
  if (tokens.length !== 2 || tokens.some((token) => token.length < MIN_SHORT_TYPO_LENGTH || vocabulary.has(token)) ||
      !tokens.some((token) => token.length >= MIN_FALLBACK_WORD_LENGTH)) return null;

  const [first, second] = tokens;
  const left = alternatives.get(first)?.typos;
  const right = alternatives.get(second)?.typos;
  if (!left?.size || !right?.size) return null;
  const isSwapPair = (a: string, b: string) => a !== b && isAdjacentSwap(first, a) && isAdjacentSwap(second, b);
  if (left.size === 1 && right.size === 1) {
    const [a] = left;
    const [b] = right;
    return isSwapPair(a, b) ? { tokens: [a, b], ambiguous: false } : null;
  }

  // An alternative elsewhere in the catalog blocks automatic correction. Suggest a phrase
  // only when exactly one distinct pair of one-edit alternatives occurs in the same name.
  let supported: [string, string] | undefined;
  for (const { names } of prepared) {
    for (const name of names) {
      for (const a of name.tokens.filter((word) => left.has(word))) {
        for (const b of name.tokens.filter((word) => right.has(word) && word !== a)) {
          if (!isSwapPair(a, b) || (supported && (supported[0] !== a || supported[1] !== b))) return null;
          supported = [a, b];
        }
      }
    }
  }
  return supported ? { tokens: supported, ambiguous: true } : null;
}

function guardedTwoEdits(
  tokens: string[], vocabulary: Set<string>, alternatives: Map<string, TokenMatches>, prepared: PreparedCompany[],
): { tokens: string[]; suggestOnly: boolean } | null {
  const unknown = tokens.filter((token) => !vocabulary.has(token));
  if (unknown.length !== 2 || unknown.some((token) => token.length < MIN_SHORT_TYPO_LENGTH)) return null;
  const [first, second] = unknown;
  const oneEditWords = (token: string) => {
    const choices = alternatives.get(token)!;
    // Ordinary matching classifies a dropped final letter as a prefix first.
    const oneLetterCompletions = [...choices.prefixes].filter((word) => word.length === token.length + 1);
    return new Set([...choices.typos, ...oneLetterCompletions]);
  };
  const left = oneEditWords(first);
  const right = oneEditWords(second);
  if (!left.size || !right.size) return null;

  const known = tokens.filter((token) => vocabulary.has(token));
  let supported: [string, string] | undefined;
  for (const { names } of prepared) {
    for (const name of names) {
      if (!known.every((token) => name.tokens.includes(token))) continue;
      for (const a of name.tokens.filter((word) => left.has(word) && !known.includes(word))) {
        for (const b of name.tokens.filter((word) => right.has(word) && word !== a && !known.includes(word))) {
          if (supported && (supported[0] !== a || supported[1] !== b)) return null;
          supported = [a, b];
        }
      }
    }
  }
  if (!supported) return null;

  // Each correction costs one edit, weighted by the shorter side of the pair.
  // A good phrase score cannot override ambiguity elsewhere in the catalog.
  const [a, b] = supported;
  const firstLength = Math.min(first.length, a.length);
  const secondLength = Math.min(second.length, b.length);
  const cost = 1 / firstLength + 1 / secondLength;
  if (cost > MAX_TWO_EDIT_SUGGESTION_COST) return null;
  const longEvidence = Math.max(firstLength, secondLength) >= MIN_FALLBACK_WORD_LENGTH ||
    known.some((token) => token.length >= MIN_FALLBACK_WORD_LENGTH);
  return {
    tokens: tokens.map((token) => token === first ? a : token === second ? b : token),
    suggestOnly: left.size > 1 || right.size > 1 || !longEvidence || cost > MAX_TWO_EDIT_MATCH_COST,
  };
}

function correctOneWordTwice(tokens: string[], vocabulary: Set<string>): { typed: string; replacement: string } | null {
  const unknown = tokens.filter((token) => !vocabulary.has(token));
  if (unknown.length !== 1) return null;

  const [typed] = unknown;
  const single = tokens.length === 1;
  const minimum = single ? 7 : MIN_FALLBACK_WORD_LENGTH;
  if (typed.length < minimum) return null;
  if (!single && !tokens.some((token) => token !== typed && token.length >= MIN_ANCHOR_LENGTH)) return null;

  let replacement: string | undefined;
  for (const word of vocabulary) {
    if (word.length < minimum || !isWithinTwoEdits(typed, word)) continue;
    // A competing spelling or a blocked one-edit interpretation makes this fallback ambiguous.
    if (replacement || isOneEditApart(typed, word)) return null;
    replacement = word;
  }
  return replacement ? { typed, replacement } : null;
}

function rankNames(
  prepared: PreparedCompany[], requested: LegalSuffix | null, scoreName: (name: PreparedName) => Evidence | null,
): NameMatch[] {
  const ranked: { match: NameMatch; evidence: Evidence; registeredSuffixMatches: boolean }[] = [];
  for (const { company, names } of prepared) {
    let best: { name: PreparedName; evidence: Evidence } | undefined;
    for (const name of names) {
      const evidence = scoreName(name);
      if (evidence && (!best || compareEvidence(evidence, best.evidence) < 0)) {
        best = { name, evidence };
      }
    }
    if (best) {
      const match: NameMatch = { company, tier: best.evidence.tier, field: best.name.field, matchedName: best.name.original };
      const registered = names[0].legalSuffix;
      if (requested && registered && registered !== requested) match.legalSuffixMismatch = { requested, registered };
      ranked.push({ match, evidence: best.evidence, registeredSuffixMatches: requested !== null && requested === registered });
    }
  }

  // Stable sort preserves the catalog order for equal evidence.
  ranked.sort((left, right) => compareEvidence(left.evidence, right.evidence) ||
    Number(right.registeredSuffixMatches) - Number(left.registeredSuffixMatches));
  return ranked.map(({ match }) => match);
}

function prepareCompany(company: Company): PreparedCompany {
  const names = [prepareName(company.name, 'current')];
  if (company.formerName) names.push(prepareName(company.formerName, 'former'));
  return { company, names };
}

type ClassifiedQuery =
  | Extract<SearchResult, { kind: 'blank' | 'too-long' }>
  | { kind: 'name'; form: NameForm }
  | { kind: 'cin'; cin: string };

export function classifyCompanyQuery(input: string): ClassifiedQuery {
  const query = input.trim();
  if (!query) return { kind: 'blank' };
  if (query.length > MAX_QUERY_LENGTH) return { kind: 'too-long', maxLength: MAX_QUERY_LENGTH };

  let cin = query.replace(/\s/gu, '').replace(/[a-z]/g, (letter) => letter.toUpperCase());
  // Interpret hyphens as separators only at the conventional CIN group boundaries.
  const groups = cin.split('-');
  const lengths = [6, 2, 4, 3, 6];
  if (groups.length === lengths.length && groups.every((group) => /^[A-Z0-9]+$/.test(group)) &&
      groups.reduce((distance, group, index) => distance + Math.abs(group.length - lengths[index]), 0) <= 1) {
    cin = groups.join('');
  }
  if (Math.abs(cin.length - CIN_SHAPE.length) <= 1) {
    const shape = cinShape(cin);
    if (shape === CIN_SHAPE || isOneEditApart(shape, CIN_SHAPE)) {
      return { kind: 'cin', cin };
    }
  }

  return { kind: 'name', form: normalizeName(query) };
}

function rankPreparedNames(
  nameQuery: NameForm, prepared: PreparedCompany[], vocabulary: Set<string>, suffixFragment = false,
): Extract<SearchResult, { kind: 'name' }> {
  if (nameQuery.tokens.length === 0 || isLegalSuffixOnly(nameQuery)) return { kind: 'name', matches: [] };

  // Assign longer prefixes first, so a shorter prefix can still match the other word.
  const typedOrder = nameQuery.tokens;
  const tokens = [...typedOrder].sort((left, right) => right.length - left.length || compareText(left, right));
  nameQuery = { ...nameQuery, tokens };
  const alternatives = findTokenMatches(nameQuery.tokens, vocabulary);
  const matches = rankNames(prepared, nameQuery.legalSuffix, (name) => matchName(nameQuery, name, alternatives, suffixFragment));
  if (matches.length || suffixFragment) return { kind: 'name', matches };

  const rankCorrected = (tokens: string[], unchangedTokenCount: number) => rankNames(prepared, nameQuery.legalSuffix, (name) =>
    tokens.every((token) => name.tokens.includes(token))
      ? nameEvidence(nameQuery, name, 'fuzzy', unchangedTokenCount)
      : null,
  );

  if (nameQuery.tokens.length > 1) {
    const corrected = correctTwoTypos(nameQuery.tokens, vocabulary, alternatives);
    if (corrected) {
      const results = rankCorrected(corrected, corrected.length - 2);
      if (results.length) return { kind: 'name', matches: results };
    }
  }

  const transposed = correctTransposedPair(typedOrder, vocabulary, alternatives, prepared);
  if (transposed) {
    if (transposed.ambiguous) {
      const spellingSuggestion = [...transposed.tokens, nameQuery.legalSuffix].filter(Boolean).join(' ');
      return { kind: 'name', matches, spellingSuggestion };
    }
    return { kind: 'name', matches: rankCorrected(transposed.tokens, 0) };
  }

  const correction = correctOneWordTwice(nameQuery.tokens, vocabulary);
  if (correction) {
    if (nameQuery.tokens.length === 1) {
      return { kind: 'name', matches, spellingSuggestion: correction.replacement };
    }
    const corrected = nameQuery.tokens.map((token) => token === correction.typed ? correction.replacement : token);
    if (new Set(corrected).size !== corrected.length) return { kind: 'name', matches };
    return { kind: 'name', matches: rankCorrected(corrected, corrected.length - 1) };
  }

  // Leave trailing legal fragments to the existing indexed suffix fallback.
  const guarded = incompleteLegalSuffix(nameQuery)
    ? null : guardedTwoEdits(typedOrder, vocabulary, alternatives, prepared);
  if (!guarded) return { kind: 'name', matches };
  if (guarded.suggestOnly) {
    const spellingSuggestion = [...guarded.tokens, nameQuery.legalSuffix].filter(Boolean).join(' ');
    return { kind: 'name', matches, spellingSuggestion };
  }
  return { kind: 'name', matches: rankCorrected(guarded.tokens, guarded.tokens.length - 2) };
}

export function rankCompanyNames(
  form: NameForm, companies: readonly Company[], vocabulary: Set<string>, suffixFragment = false,
): Extract<SearchResult, { kind: 'name' }> {
  return rankPreparedNames(form, [...companies].sort(compareCompanies).map(prepareCompany), vocabulary, suffixFragment);
}

export function createCompanySearch(companies: readonly Company[]): (query: string) => SearchResult {
  const ordered = [...companies].sort(compareCompanies);
  const byCin = new Map(ordered.map((company) => [company.cin, company]));
  const prepared = ordered.map(prepareCompany);
  const vocabulary = new Set<string>();
  for (const { names } of prepared) {
    for (const { tokens } of names) {
      for (const token of tokens) vocabulary.add(token);
    }
  }

  return (input) => {
    const query = classifyCompanyQuery(input);
    if (query.kind === 'name') {
      const result = rankPreparedNames(query.form, prepared, vocabulary);
      const fallback = result.matches.length || result.spellingSuggestion ? undefined : incompleteLegalSuffix(query.form);
      return fallback ? rankPreparedNames(fallback, prepared, vocabulary, true) : result;
    }
    if (query.kind !== 'cin') return query;
    const exact = byCin.get(query.cin) ?? null;
    const suggestions = exact ? [] : ordered.filter((company) => isOneEditApart(query.cin, company.cin));
    return { kind: 'cin', exact, suggestions };
  };
}
