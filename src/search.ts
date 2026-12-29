import { CIN_SHAPE, cinShape } from './companies.ts';
import type { Company } from './companies.ts';
import { isOneEditApart } from './edit-distance.ts';

const MAX_QUERY_LENGTH = 160;
const tierOrder = { exact: 0, partial: 1, fuzzy: 2 } as const;

export interface NameMatch {
  company: Company;
  tier: keyof typeof tierOrder;
  field: 'current' | 'former';
  matchedName: string;
}

export type SearchResult =
  | { kind: 'blank' }
  | { kind: 'too-long'; maxLength: number }
  | { kind: 'name'; matches: NameMatch[] }
  | { kind: 'cin'; exact: Company | null; suggestions: Company[] };

interface NameForm {
  literal: string;
  normalized: string;
  tokens: string[];
}

interface PreparedName extends NameForm {
  original: string;
  field: NameMatch['field'];
}

interface Evidence {
  tier: NameMatch['tier'];
  field: NameMatch['field'];
  literal: boolean;
  exactTokens: number;
  extraTokens: number;
}

interface TokenMatches {
  prefixes: Set<string>;
  typos: Set<string>;
}

function normalizeName(value: string): NameForm {
  const literal = value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const normalized = literal
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim()
    .replace(/(?:^| )(?:private|pvt) (?:limited|ltd)$/u, ' private limited')
    .replace(/(?:^| )ltd$/u, ' limited')
    .trim();
  const core = normalized.replace(/(?:^| )(?:(?:private )?limited|private|pvt)$/u, '').trim();
  const tokens = core ? [...new Set(core.split(' '))] : [];
  return { literal, normalized, tokens };
}

function prepareName(original: string, field: NameMatch['field']): PreparedName {
  return { original, field, ...normalizeName(original) };
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareCompanies(left: Company, right: Company): number {
  return compareText(left.name, right.name) ||
    compareText(left.state, right.state) ||
    compareText(left.cin, right.cin);
}

function compareEvidence(left: Evidence, right: Evidence): number {
  const tier = tierOrder[left.tier] - tierOrder[right.tier];
  const field = Number(left.field === 'former') - Number(right.field === 'former');
  if (tier) return tier;
  if (left.tier === 'exact') return field || Number(right.literal) - Number(left.literal);

  return right.exactTokens - left.exactTokens || left.extraTokens - right.extraTokens || field;
}

function findTokenMatches(query: string[], vocabulary: Set<string>): Map<string, TokenMatches> {
  const single = query.length === 1;
  const prefixMinimum = single ? 4 : 3;
  const typoMinimum = single ? 7 : 5;
  const matches = new Map<string, TokenMatches>();

  for (const token of query) {
    const prefixes = new Set<string>();
    const typos = new Set<string>();
    for (const candidate of vocabulary) {
      if (candidate === token) continue;
      if (token.length >= prefixMinimum && candidate.startsWith(token)) {
        prefixes.add(candidate);
      } else if (token.length >= typoMinimum && candidate.length >= typoMinimum &&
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

function fitsOneTypo(tokens: string[], words: string[], alternatives: Map<string, TokenMatches>): boolean {
  for (const token of tokens) {
    const choices = alternatives.get(token)?.typos;
    if (!choices?.size) continue;

    // Reserve the corrected word so a prefix cannot consume it first.
    const otherTokens = tokens.filter((other) => other !== token);
    for (const word of words) {
      if (choices.has(word) &&
          fitsPrefixes(otherTokens, words.filter((other) => other !== word), alternatives)) {
        return true;
      }
    }
  }
  return false;
}

function matchName(query: NameForm, name: PreparedName, alternatives: Map<string, TokenMatches>): Evidence | null {
  if (query.normalized === name.normalized) {
    return {
      tier: 'exact',
      field: name.field,
      literal: query.literal === name.literal,
      exactTokens: query.tokens.length,
      extraTokens: 0,
    };
  }
  if (name.tokens.length < query.tokens.length) return null;

  const available = new Set(name.tokens);
  const remaining = query.tokens.filter((token) => !available.delete(token));
  const exactTokens = query.tokens.length - remaining.length;
  const words = [...available];
  const partial = fitsPrefixes(remaining, words, alternatives);
  if (!partial && !fitsOneTypo(remaining, words, alternatives)) return null;

  return {
    tier: partial ? 'partial' : 'fuzzy',
    field: name.field,
    literal: false,
    exactTokens,
    extraTokens: name.tokens.length - query.tokens.length,
  };
}

export function createCompanySearch(companies: readonly Company[]): (query: string) => SearchResult {
  const ordered = [...companies].sort(compareCompanies);
  const byCin = new Map(ordered.map((company) => [company.cin, company]));
  const vocabulary = new Set<string>();
  const prepared = ordered.map((company) => {
    const names = [prepareName(company.name, 'current')];
    if (company.formerName) names.push(prepareName(company.formerName, 'former'));
    for (const { tokens } of names) {
      for (const token of tokens) vocabulary.add(token);
    }
    return { company, names };
  });

  return (input) => {
    const query = input.trim();
    if (!query) return { kind: 'blank' };
    if (query.length > MAX_QUERY_LENGTH) return { kind: 'too-long', maxLength: MAX_QUERY_LENGTH };

    const cin = query.replace(/\s/gu, '').replace(/[a-z]/g, (letter) => letter.toUpperCase());
    if (cin.length === CIN_SHAPE.length) {
      const shape = cinShape(cin);
      if (shape === CIN_SHAPE || isOneEditApart(shape, CIN_SHAPE)) {
        const exact = byCin.get(cin) ?? null;
        const suggestions = exact ? [] : ordered.filter((company) => isOneEditApart(cin, company.cin));
        return { kind: 'cin', exact, suggestions };
      }
    }

    const nameQuery = normalizeName(query);
    if (nameQuery.tokens.length === 0) return { kind: 'name', matches: [] };

    // Assign longer prefixes first, so a shorter prefix can still match the other word.
    nameQuery.tokens.sort((left, right) => right.length - left.length || compareText(left, right));
    const alternatives = findTokenMatches(nameQuery.tokens, vocabulary);
    const ranked: { match: NameMatch; evidence: Evidence }[] = [];
    for (const { company, names } of prepared) {
      let best: { name: PreparedName; evidence: Evidence } | undefined;
      for (const name of names) {
        const evidence = matchName(nameQuery, name, alternatives);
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
    return { kind: 'name', matches: ranked.map(({ match }) => match) };
  };
}
