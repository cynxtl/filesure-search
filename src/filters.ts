import { compareCompanies } from './companies.ts';
import type { Company } from './companies.ts';
import { nameMatchTierOrder } from './search.ts';
import type { NameMatch, SearchResult } from './search.ts';

export interface CompanyFilters {
  state?: string;
  status?: string;
}

type FilterKey = keyof CompanyFilters;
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
  blockedBy: FilterKey | 'both';
  tier?: Tier;
}

function countTiers(excluded: Exclusion[]): TierCounts {
  const counts: TierCounts = {};
  for (const { tier } of excluded) {
    if (tier) counts[tier] = (counts[tier] ?? 0) + 1;
  }
  return counts;
}

function recoveryOptions(excluded: Exclusion[]): FilterRecovery[] {
  const state = excluded.filter(({ blockedBy }) => blockedBy === 'state');
  const status = excluded.filter(({ blockedBy }) => blockedBy === 'status');
  const options: FilterRecovery[] = [];
  if (state.length) options.push({ clear: ['state'], count: state.length, byTier: countTiers(state) });
  if (status.length) options.push({ clear: ['status'], count: status.length, byTier: countTiers(status) });

  // Clearing both is useful when it recovers more than either single action.
  if (excluded.length > Math.max(state.length, status.length)) {
    options.push({ clear: ['state', 'status'], count: excluded.length, byTier: countTiers(excluded) });
  }
  return options;
}

function filterCandidates<T>(
  ranked: readonly T[],
  filters: CompanyFilters,
  companyOf: (entry: T) => Company,
  tierOf?: (entry: T) => Tier,
): { visible: T[]; diagnostics: FilterDiagnostics } {
  const visible: T[] = [];
  const excluded: Exclusion[] = [];
  for (const entry of ranked) {
    const company = companyOf(entry);
    const stateBlocked = Boolean(filters.state && company.state !== filters.state);
    const statusBlocked = Boolean(filters.status && company.status !== filters.status);
    if (!stateBlocked && !statusBlocked) {
      visible.push(entry);
    } else {
      excluded.push({
        blockedBy: stateBlocked && statusBlocked ? 'both' : stateBlocked ? 'state' : 'status',
        tier: tierOf?.(entry),
      });
    }
  }

  // Name candidates arrive in rank order. Only tiers above the best visible tier need a recovery notice.
  const visibleTier = visible.length ? tierOf?.(visible[0]) : undefined;
  let inScope = excluded;
  if (visible.length) {
    inScope = visibleTier ? excluded.filter(({ tier }) => tier && nameMatchTierOrder[tier] < nameMatchTierOrder[visibleTier]) : [];
  }

  let kind: FilterDiagnostics['kind'] = 'visible';
  if (!ranked.length) kind = 'no-candidates';
  else if (!visible.length) kind = 'all-hidden';
  else if (inScope.length) kind = 'stronger-hidden';

  return {
    visible,
    diagnostics: {
      kind,
      totalCount: ranked.length,
      visibleCount: visible.length,
      hiddenCount: inScope.length,
      hiddenByTier: countTiers(inScope),
      recoveries: recoveryOptions(inScope),
    },
  };
}

export function createCompanyFilter(companies: readonly Company[]) {
  const catalog = [...companies].sort(compareCompanies);
  const companyOf = (company: Company) => company;

  return (result: SearchResult, filters: CompanyFilters = {}): FilteredSearchResult => {
    switch (result.kind) {
      case 'too-long':
        return result;
      case 'blank': {
        if (!filters.state && !filters.status) return result;
        const { visible, diagnostics } = filterCandidates(catalog, filters, companyOf);
        return { kind: 'browse', companies: visible, diagnostics };
      }
      case 'name': {
        const { visible, diagnostics } = filterCandidates(
          result.matches, filters, (match) => match.company, (match) => match.tier,
        );
        return result.spellingSuggestion
          ? { kind: 'name', matches: visible, spellingSuggestion: result.spellingSuggestion, diagnostics }
          : { kind: 'name', matches: visible, diagnostics };
      }
      case 'cin': {
        if (result.exact) {
          const { visible, diagnostics } = filterCandidates([result.exact], filters, companyOf);
          return { kind: 'cin-exact', company: visible[0] ?? null, diagnostics };
        }
        const { visible, diagnostics } = filterCandidates(result.suggestions, filters, companyOf);
        return { kind: 'cin-suggestions', suggestions: visible, diagnostics };
      }
    }
  };
}
