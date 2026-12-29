import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCompanies } from '../scripts/parse-companies.ts';
import type { Company } from './companies.ts';
import { createCompanyFilter } from './filters.ts';
import { createCompanySearch } from './search.ts';
import type { NameMatch } from './search.ts';

const { companies } = parseCompanies(readFileSync(new URL('../companies.csv', import.meta.url), 'utf8'));
const search = createCompanySearch(companies);
const filter = createCompanyFilter(companies);

function fixture(id: number, tier: NameMatch['tier'], state: string, status: string): NameMatch {
  const name = `Example ${id} Limited`;
  return {
    company: {
      cin: `U12345DL2000PTC${String(id).padStart(6, '0')}`,
      name, formerName: null, state, status, incorporated: '2000-01-01', paidUpCapitalInr: 0,
    },
    tier,
    field: 'current',
    matchedName: name,
  };
}

describe('name filter diagnostics', () => {
  it('reuses a ranked search and counts single-filter and combined recoveries against the CSV', () => {
    const ranked = search('Kaveriya Trading Private Limited');
    const filtered = filter(ranked, { state: 'Maharashtra', status: 'Active' });
    expect(filtered).toEqual({
      kind: 'name',
      matches: [],
      diagnostics: {
        kind: 'all-hidden',
        totalCount: 6,
        visibleCount: 0,
        hiddenCount: 6,
        hiddenByTier: { exact: 5, partial: 1 },
        recoveries: [
          { clear: ['state'], count: 2, byTier: { exact: 2 } },
          { clear: ['status'], count: 2, byTier: { exact: 2 } },
          { clear: ['state', 'status'], count: 6, byTier: { exact: 5, partial: 1 } },
        ],
      },
    });

    const afterClearingStatus = filter(ranked, { state: 'Maharashtra' });
    if (afterClearingStatus.kind !== 'name' || ranked.kind !== 'name') throw new Error('Expected name results');
    expect(afterClearingStatus.matches).toEqual(ranked.matches.filter(({ company }) => company.state === 'Maharashtra'));
    expect(filter(ranked)).toMatchObject({ matches: ranked.matches, diagnostics: { kind: 'visible' } });
  });

  it('counts only stronger hidden tiers when weaker matches survive', () => {
    const visible = fixture(5, 'fuzzy', 'Maharashtra', 'Active');
    const matches = [
      fixture(1, 'exact', 'Karnataka', 'Active'),
      fixture(2, 'exact', 'Maharashtra', 'Strike Off'),
      fixture(3, 'partial', 'Delhi', 'Strike Off'),
      fixture(4, 'fuzzy', 'Maharashtra', 'Strike Off'),
      visible,
    ];
    Object.freeze(matches);
    const ranked = { kind: 'name', matches } as const;

    expect(filter(ranked, { state: 'Maharashtra', status: 'Active' })).toEqual({
      kind: 'name',
      matches: [visible],
      diagnostics: {
        kind: 'stronger-hidden',
        totalCount: 5,
        visibleCount: 1,
        hiddenCount: 3,
        hiddenByTier: { exact: 2, partial: 1 },
        recoveries: [
          { clear: ['state'], count: 1, byTier: { exact: 1 } },
          { clear: ['status'], count: 1, byTier: { exact: 1 } },
          { clear: ['state', 'status'], count: 3, byTier: { exact: 2, partial: 1 } },
        ],
      },
    });
    expect(filter(ranked, { state: 'Maharashtra' })).toMatchObject({
      diagnostics: { kind: 'visible', visibleCount: 3, hiddenCount: 0, recoveries: [] },
    });
  });

  it('offers only a combined recovery when each hidden stronger match requires clearing both', () => {
    const matches = [
      fixture(1, 'exact', 'Delhi', 'Strike Off'),
      fixture(2, 'partial', 'Maharashtra', 'Active'),
    ];
    expect(filter({ kind: 'name', matches }, { state: 'Maharashtra', status: 'Active' })).toMatchObject({
      diagnostics: {
        kind: 'stronger-hidden', hiddenCount: 1, hiddenByTier: { exact: 1 },
        recoveries: [{ clear: ['state', 'status'], count: 1, byTier: { exact: 1 } }],
      },
    });
  });

  it('gives no recovery action when the query has no candidates or only same-tier results are hidden', () => {
    expect(filter(search('Zqxvob Pmrgtk'), { state: 'Delhi' })).toMatchObject({
      kind: 'name', matches: [], diagnostics: { kind: 'no-candidates', recoveries: [] },
    });
    const matches = [fixture(1, 'exact', 'Delhi', 'Active'), fixture(2, 'exact', 'Maharashtra', 'Active')];
    expect(filter({ kind: 'name', matches }, { state: 'Maharashtra' })).toMatchObject({
      matches: [matches[1]], diagnostics: { kind: 'visible', totalCount: 2, visibleCount: 1, recoveries: [] },
    });
  });
});

describe('blank query and browsing', () => {
  it.each(['', ' \t\n '])('keeps %j in the initial state until a filter is selected', (query) => {
    const ranked = search(query);
    expect(filter(ranked, { state: '', status: '' })).toEqual({ kind: 'blank' });
    expect(filter(ranked, { state: 'Maharashtra' })).toMatchObject({
      kind: 'browse', diagnostics: { totalCount: 600, visibleCount: 60 },
    });
    const browse = filter(ranked, { state: 'Maharashtra', status: 'Active' });
    if (browse.kind !== 'browse') throw new Error('Expected filter-only browsing');
    expect(browse.companies).toHaveLength(32);
    expect(browse.companies.every(({ state, status }) => state === 'Maharashtra' && status === 'Active')).toBe(true);
    expect(filter(ranked, { status: 'Active' })).toMatchObject({
      kind: 'browse', diagnostics: { visibleCount: 339 },
    });
    expect(filter(ranked)).toEqual({ kind: 'blank' });
  });

  it('browses in deterministic company order with no relevance labels', () => {
    const records = [
      fixture(3, 'exact', 'Maharashtra', 'Active').company,
      fixture(2, 'partial', 'Delhi', 'Active').company,
      fixture(1, 'fuzzy', 'Delhi', 'Active').company,
      { ...fixture(4, 'exact', 'Uttar Pradesh', 'Active').company, name: 'Alternate Limited' },
    ].map((company, index) => index === 3 ? company : { ...company, name: 'Same Name Limited' });
    const browse = createCompanyFilter(records)({ kind: 'blank' }, { status: 'Active' });
    if (browse.kind !== 'browse') throw new Error('Expected filter-only browsing');
    expect(browse.companies).toEqual([records[3], records[2], records[1], records[0]]);
  });

  it('can recover an empty filter-only combination while preserving the other filter', () => {
    const companies: Company[] = [
      fixture(1, 'exact', 'Delhi', 'Active').company,
      fixture(2, 'exact', 'Maharashtra', 'Strike Off').company,
    ];
    const browse = createCompanyFilter(companies)({ kind: 'blank' }, { state: 'Delhi', status: 'Strike Off' });
    expect(browse).toMatchObject({
      kind: 'browse', companies: [],
      diagnostics: {
        kind: 'all-hidden', hiddenCount: 2, hiddenByTier: {},
        recoveries: [
          { clear: ['state'], count: 1, byTier: {} },
          { clear: ['status'], count: 1, byTier: {} },
          { clear: ['state', 'status'], count: 2, byTier: {} },
        ],
      },
    });
  });

  it('preserves length feedback when filters are selected', () => {
    expect(filter(search('a'.repeat(161)), { state: 'Delhi' })).toEqual({ kind: 'too-long', maxLength: 160 });
  });
});

describe('CIN filtering', () => {
  const cin = 'U91543WB1991PTC100411';

  it('keeps a hidden exact CIN in the exact branch and offers a state-only recovery', () => {
    const ranked = search(cin);
    expect(filter(ranked, { state: 'Maharashtra', status: 'Active' })).toEqual({
      kind: 'cin-exact',
      company: null,
      diagnostics: {
        kind: 'all-hidden', totalCount: 1, visibleCount: 0, hiddenCount: 1, hiddenByTier: {},
        recoveries: [{ clear: ['state'], count: 1, byTier: {} }],
      },
    });
    expect(filter(ranked, { status: 'Active' })).toMatchObject({
      kind: 'cin-exact', company: { cin }, diagnostics: { kind: 'visible', visibleCount: 1 },
    });
  });

  it('offers clearing both filters when both hide the exact CIN, even with a visible near neighbor', () => {
    const exact = fixture(1, 'exact', 'Delhi', 'Active').company;
    const neighbor = fixture(2, 'fuzzy', 'Maharashtra', 'Strike Off').company;
    const catalog = [exact, neighbor];
    const lookup = createCompanySearch(catalog);
    const apply = createCompanyFilter(catalog);
    const filters = { state: 'Maharashtra', status: 'Strike Off' };
    expect(apply(lookup(exact.cin), filters)).toMatchObject({
      kind: 'cin-exact', company: null,
      diagnostics: { recoveries: [{ clear: ['state', 'status'], count: 1, byTier: {} }] },
    });
    expect(apply(lookup('U12345DL2000PTC000003'), filters)).toMatchObject({
      kind: 'cin-suggestions', suggestions: [neighbor],
    });
  });

  it('filters genuine CIN suggestions and distinguishes a recovery from no suggestions', () => {
    const ranked = search('U91543WB1991PTC100441');
    expect(filter(ranked, { state: 'West Bengal', status: 'Strike Off' })).toMatchObject({
      kind: 'cin-suggestions', suggestions: [],
      diagnostics: { kind: 'all-hidden', recoveries: [{ clear: ['status'], count: 1, byTier: {} }] },
    });
    expect(filter(ranked, { state: 'West Bengal' })).toMatchObject({
      kind: 'cin-suggestions', suggestions: [{ cin }], diagnostics: { kind: 'visible' },
    });
    expect(filter(search('L00000AA2020PLC000000'), { status: 'Active' })).toMatchObject({
      kind: 'cin-suggestions', suggestions: [], diagnostics: { kind: 'no-candidates', recoveries: [] },
    });
  });
});
