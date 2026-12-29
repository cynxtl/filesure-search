import { companyType, compareCompanies } from './companies.ts';
import type { Company, CompanyType } from './companies.ts';
import { nameMatchTierOrder } from './search.ts';
import type { NameMatch, SearchResult } from './search.ts';

export interface Range<T> { min?: T; max?: T }

export interface CompanyFilters {
  state?: string | string[];
  status?: string | string[];
  type?: CompanyType[];
  incorporated?: Range<string>;
  capital?: Range<number>;
}

export const categoryKeys = ['state', 'status', 'type'] as const;
export const filterKeys = [...categoryKeys, 'incorporated', 'capital'] as const;
export type FilterKey = typeof filterKeys[number];
export type CategoryKey = typeof categoryKeys[number];
export interface SearchFacets {
  state: Record<string, number>;
  status: Record<string, number>;
  type: Record<string, number>;
  incorporated: Required<Range<string>> | null;
  capital: Required<Range<number>> | null;
}

export function selections(value: string | readonly string[] | undefined): readonly string[] {
  return typeof value === 'string' ? (value ? [value] : []) : value ?? [];
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

type Tier = NameMatch['tier'];
type TierCounts = Partial<Record<Tier, number>>;

export interface FilterRecovery {
  clear: FilterKey[];
  count: number;
  byTier: TierCounts;
}

export interface FilterDiagnostics {
  kind: 'visible' | 'no-candidates' | 'all-hidden' | 'stronger-hidden';
  totalCount: number;
  visibleCount: number;
  /** Excluded candidates in scope for recovery. This is limited to stronger tiers when results remain. */
  hiddenCount: number;
  hiddenByTier: TierCounts;
  recoveries: FilterRecovery[];
}

export type FilteredSearchResult =
  | Extract<SearchResult, { kind: 'blank' | 'too-long' }>
  | { kind: 'browse'; companies: Company[]; diagnostics: FilterDiagnostics }
  | { kind: 'name'; matches: NameMatch[]; spellingSuggestion?: string; diagnostics: FilterDiagnostics }
  | { kind: 'cin-exact'; company: Company | null; diagnostics: FilterDiagnostics }
  | { kind: 'cin-suggestions'; suggestions: Company[]; diagnostics: FilterDiagnostics };

interface Exclusion {
  blockedBy: FilterKey[];
  tier?: Tier;
}

function recoveryOptions(excluded: Exclusion[], active: FilterKey[]): FilterRecovery[] {
  const action = (clear: FilterKey[]): FilterRecovery => {
    const byTier: TierCounts = {};
    let count = 0;
    for (const entry of excluded) {
      if (!entry.blockedBy.every((key) => clear.includes(key))) continue;
      count++;
      if (entry.tier) byTier[entry.tier] = (byTier[entry.tier] ?? 0) + 1;
    }
    return { clear, count, byTier };
  };
  const singles = active.map((key) => action([key])).filter(({ count }) => count > 0);
  const combinations = [...new Map(excluded.filter(({ blockedBy }) => blockedBy.length > 1)
    .map(({ blockedBy }) => [blockedBy.join(','), blockedBy])).values()]
    .filter((keys) => keys.length < active.length)
    .map(action).sort((left, right) => left.clear.length - right.clear.length || right.count - left.count);
  const contextual = [...singles, ...combinations].slice(0, 3);
  const all = action(active);
  if (all.count > Math.max(0, ...contextual.map(({ count }) => count))) contextual.push(all);
  return contextual;
}

function outside<T extends number | string>(value: T, range: Range<T> | undefined): boolean {
  return Boolean((range?.min !== undefined && value < range.min) || (range?.max !== undefined && value > range.max));
}

function bounds<T extends number | string>(range: Required<Range<T>> | null, value: T): Required<Range<T>> {
  return { min: range && range.min < value ? range.min : value, max: range && range.max > value ? range.max : value };
}

function filterCandidates<T>(
  ranked: readonly T[],
  filters: CompanyFilters,
  companyOf: (entry: T) => Company,
  tierOf?: (entry: T) => Tier,
  facets?: SearchFacets,
): { visible: T[]; diagnostics: FilterDiagnostics } {
  const visible: T[] = [];
  const excluded: Exclusion[] = [];
  const seen = new Set<string>();
  const options = { state: new Set(selections(filters.state)), status: new Set(selections(filters.status)),
    type: new Set(selections(filters.type)) };
  const counts = { state: new Map<string, number>(), status: new Map<string, number>(), type: new Map<string, number>() };
  const active = filterKeys.filter((key) => key === 'incorporated' || key === 'capital'
    ? filters[key]?.min !== undefined || filters[key]?.max !== undefined : options[key].size > 0);

  for (const entry of ranked) {
    const company = companyOf(entry);
    if (seen.has(company.cin)) continue;
    seen.add(company.cin);
    const values = { state: company.state, status: company.status, type: companyType(company.cin) };
    const blockedBy: FilterKey[] = categoryKeys.filter((key) => options[key].size && !options[key].has(values[key]));
    if (outside(company.incorporated, filters.incorporated)) blockedBy.push('incorporated');
    if (outside(company.paidUpCapitalInr, filters.capital)) blockedBy.push('capital');
    if (!blockedBy.length) visible.push(entry);
    else excluded.push({ blockedBy, tier: tierOf?.(entry) });

    if (facets && blockedBy.length < 2) {
      for (const key of categoryKeys) {
        if (!blockedBy.length || blockedBy[0] === key) {
          counts[key].set(values[key], (counts[key].get(values[key]) ?? 0) + 1);
        }
      }
      if (!blockedBy.length || blockedBy[0] === 'incorporated') {
        facets.incorporated = bounds(facets.incorporated, company.incorporated);
      }
      if (!blockedBy.length || blockedBy[0] === 'capital') {
        facets.capital = bounds(facets.capital, company.paidUpCapitalInr);
      }
    }
  }
  if (facets) for (const key of categoryKeys) facets[key] = Object.fromEntries(counts[key]);

  // Filtering consumes the relevance order, before any user-selected sort.
  const visibleTier = visible.length ? tierOf?.(visible[0]) : undefined;
  const inScope = visible.length ? excluded.filter(({ tier }) =>
    tier && visibleTier && nameMatchTierOrder[tier] < nameMatchTierOrder[visibleTier]) : excluded;

  return {
    visible,
    diagnostics: {
      kind: !seen.size ? 'no-candidates' : !visible.length ? 'all-hidden' : inScope.length ? 'stronger-hidden' : 'visible',
      totalCount: seen.size,
      visibleCount: visible.length,
      hiddenCount: inScope.length,
      hiddenByTier: countTiers(inScope),
      recoveries: recoveryOptions(inScope, active),
    },
  };
}

function countTiers(excluded: Exclusion[]): TierCounts {
  const counts: TierCounts = {};
  for (const { tier } of excluded) if (tier) counts[tier] = (counts[tier] ?? 0) + 1;
  return counts;
}

export function createCompanyFilter(companies: readonly Company[]) {
  const catalog = [...companies].sort(compareCompanies);
  const companyOf = (company: Company) => company;

  return (result: SearchResult, filters: CompanyFilters = {}, facets?: SearchFacets): FilteredSearchResult => {
    switch (result.kind) {
      case 'too-long':
        return result;
      case 'blank': {
        if (!filters.state && !filters.status) return result;
        const { visible, diagnostics } = filterCandidates(catalog, filters, companyOf, undefined, facets);
        return { kind: 'browse', companies: visible, diagnostics };
      }
      case 'name': {
        const { visible, diagnostics } = filterCandidates(
          result.matches, filters, (match) => match.company, (match) => match.tier, facets,
        );
        return result.spellingSuggestion
          ? { kind: 'name', matches: visible, spellingSuggestion: result.spellingSuggestion, diagnostics }
          : { kind: 'name', matches: visible, diagnostics };
      }
      case 'cin': {
        if (result.exact) {
          const { visible, diagnostics } = filterCandidates([result.exact], filters, companyOf, undefined, facets);
          return { kind: 'cin-exact', company: visible[0] ?? null, diagnostics };
        }
        const { visible, diagnostics } = filterCandidates(result.suggestions, filters, companyOf, undefined, facets);
        return { kind: 'cin-suggestions', suggestions: visible, diagnostics };
      }
    }
  };
}
