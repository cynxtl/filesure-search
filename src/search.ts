import { CIN_SHAPE, cinShape, compareCompanies, compareText } from './companies.ts';
import type { Company } from './companies.ts';
import { isOneEditApart, isWithinTwoEdits } from './edit-distance.ts';

export const MAX_QUERY_LENGTH = 160;
const MIN_ANCHOR_LENGTH = 5;
const MIN_SHORT_TYPO_LENGTH = 4;
const MIN_FALLBACK_WORD_LENGTH = 6;
export const nameMatchTierOrder = { exact: 0, partial: 1, fuzzy: 2 } as const;

export interface NameMatch {
  company: Company;
  tier: keyof typeof nameMatchTierOrder;
  field: 'current' | 'former';
  matchedName: string;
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
  legalSuffix: 'limited' | 'private limited' | null;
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

function matchName(query: NameForm, name: PreparedName, alternatives: Map<string, TokenMatches>): Evidence | null {
  if (query.normalized === name.normalized) {
    return nameEvidence(query, name, 'exact', query.tokens.length);
  }
  if (name.tokens.length < query.tokens.length) return null;

  const available = new Set(name.tokens);
  let hasExactAnchor = false;
  const remaining = query.tokens.filter((token) => {
    if (!available.delete(token)) return true;
    if (token.length >= MIN_ANCHOR_LENGTH) hasExactAnchor = true;
    return false;
  });
  const exactTokens = query.tokens.length - remaining.length;
  const words = [...available];
  if (fitsPrefixes(remaining, words, alternatives)) return nameEvidence(query, name, 'partial', exactTokens);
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

function rankNames(prepared: PreparedCompany[], scoreName: (name: PreparedName) => Evidence | null): NameMatch[] {
  const ranked: { match: NameMatch; evidence: Evidence }[] = [];
  for (const { company, names } of prepared) {
    let best: { name: PreparedName; evidence: Evidence } | undefined;
    for (const name of names) {
      const evidence = scoreName(name);
      if (evidence && (!best || compareEvidence(evidence, best.evidence) < 0)) {
        best = { name, evidence };
      }
    }
    if (best) {
      ranked.push({
        match: { company, tier: best.evidence.tier, field: best.name.field, matchedName: best.name.original },
        evidence: best.evidence,
      });
    }
  }

  // Stable sort preserves the catalog order for equal evidence.
  ranked.sort((left, right) => compareEvidence(left.evidence, right.evidence));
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

  const cin = query.replace(/\s/gu, '').replace(/[a-z]/g, (letter) => letter.toUpperCase());
  if (Math.abs(cin.length - CIN_SHAPE.length) <= 1) {
    const shape = cinShape(cin);
    if (shape === CIN_SHAPE || isOneEditApart(shape, CIN_SHAPE)) {
      return { kind: 'cin', cin };
    }
  }

  return { kind: 'name', form: normalizeName(query) };
}

function rankPreparedNames(nameQuery: NameForm, prepared: PreparedCompany[], vocabulary: Set<string>): Extract<SearchResult, { kind: 'name' }> {
  if (nameQuery.tokens.length === 0) return { kind: 'name', matches: [] };

  // Assign longer prefixes first, so a shorter prefix can still match the other word.
  const tokens = [...nameQuery.tokens].sort((left, right) => right.length - left.length || compareText(left, right));
  nameQuery = { ...nameQuery, tokens };
  const alternatives = findTokenMatches(nameQuery.tokens, vocabulary);
  const matches = rankNames(prepared, (name) => matchName(nameQuery, name, alternatives));
  if (matches.length) return { kind: 'name', matches };

  const rankCorrected = (tokens: string[], unchangedTokenCount: number) => rankNames(prepared, (name) =>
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

  const correction = correctOneWordTwice(nameQuery.tokens, vocabulary);
  if (!correction) return { kind: 'name', matches };
  if (nameQuery.tokens.length === 1) {
    return { kind: 'name', matches, spellingSuggestion: correction.replacement };
  }

  const corrected = nameQuery.tokens.map((token) => token === correction.typed ? correction.replacement : token);
  if (new Set(corrected).size !== corrected.length) return { kind: 'name', matches };
  return { kind: 'name', matches: rankCorrected(corrected, corrected.length - 1) };
}

export function rankCompanyNames(form: NameForm, companies: readonly Company[], vocabulary: Set<string>): Extract<SearchResult, { kind: 'name' }> {
  return rankPreparedNames(form, [...companies].sort(compareCompanies).map(prepareCompany), vocabulary);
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
    if (query.kind === 'name') return rankPreparedNames(query.form, prepared, vocabulary);
    if (query.kind !== 'cin') return query;
    const exact = byCin.get(query.cin) ?? null;
    const suggestions = exact ? [] : ordered.filter((company) => isOneEditApart(query.cin, company.cin));
    return { kind: 'cin', exact, suggestions };
  };
}
