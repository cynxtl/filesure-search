import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCompanies } from '../../scripts/parse-companies.ts';
import { createCompanySearch } from '../search.ts';
import { companyType } from '../companies.ts';
import { createSearchHandler } from './search-handler.ts';
import { searchPage } from './search-service.ts';

const { companies } = parseCompanies(readFileSync(new URL('../../companies.csv', import.meta.url), 'utf8'));
const search = createCompanySearch(companies);
const handler = createSearchHandler((input) => searchPage({ search: async (query) => search(query), options: async () => ({ states: [], statuses: [] }) }, input));
const run = (params: string) => handler(new Request('https://example.test/api/search?' + params));

it('calculates self-excluding counts before sorting and paging', async () => {
  const first = await (await run('q=Manthan&sort=name-asc')).json();
  const second = await (await run('q=Manthan&sort=name-desc&page=2')).json();
  expect(first.facets.type).toEqual({ PTC: 30, PLC: 3 });
  expect(second.facets).toEqual(first.facets);
  expect(first.facets.status.Active).toBe(18);
  const selected = await (await run('q=Manthan&status=Active&status=Amalgamated&status=Active')).json();
  expect(selected.pagination.total).toBe(28);
  expect(selected.facets.status).toEqual(first.facets.status);
  expect(Object.values(selected.facets.type).reduce((a, b) => Number(a) + Number(b), 0)).toBe(28);
});

it('handles inclusive ranges and overlapping recovery groups', async () => {
  const query = 'q=Kaveriya+Trading+Private+Limited&state=Maharashtra&status=Active';
  const existing = await (await run(query)).json();
  expect(existing.result.diagnostics.recoveries).toContainEqual({ clear: ['status'], count: 2, byTier: { exact: 2 } });
  const constrained = await (await run(query + '&capitalMin=12000000')).json();
  expect(constrained.result.diagnostics.recoveries).toContainEqual({ clear: ['status'], count: 1, byTier: { exact: 1 } });
  expect(constrained.result.diagnostics.recoveries).toContainEqual({ clear: ['state', 'status', 'capital'], count: 6, byTier: { exact: 5, partial: 1 } });
  const exact = await (await run('q=U34950MH2019PTC101370&capitalMin=8500000&capitalMax=8500000&incorporatedFrom=2019-05-11&incorporatedTo=2019-05-11')).json();
  expect(exact.pagination.total).toBe(1);
  expect(exact.facets.incorporated).toEqual({ min: '2019-05-11', max: '2019-05-11' });
});

it.each(['incorporatedFrom=2024-02-30','capitalMin=-1','capitalMax=9007199254740992','capitalMin=2&capitalMax=1','type=XYZ','sort=wat','sort=name-asc&sort=name-desc'])('rejects invalid criteria %s', async (params) => {
  expect((await run('q=Manthan&' + params)).status).toBe(400);
});

it.each([
  ['name-asc', 'name', 1], ['name-desc', 'name', -1],
  ['date-asc', 'incorporated', 1], ['date-desc', 'incorporated', -1],
  ['capital-asc', 'paidUpCapitalInr', 1], ['capital-desc', 'paidUpCapitalInr', -1],
] as const)('keeps %s deterministic across pages', async (sort, field, direction) => {
  const baseline = search('Manthan');
  if (baseline.kind !== 'name') throw new Error('Expected a name query');
  const expected = [...baseline.matches].sort((a, b) => {
    const left = a.company[field]; const right = b.company[field];
    return (left < right ? -1 : left > right ? 1 : 0) * direction;
  });
  const rows = [];
  for (const page of [1, 2]) {
    const response = await (await run('q=Manthan&sort=' + sort + '&page=' + page)).json();
    rows.push(...response.result.matches);
  }
  expect(rows).toEqual(expected);
});

it('does not let a custom sort or the requested page determine the strongest visible tier', async () => {
  const [a, b, c] = companies;
  const response = await searchPage({
    options: async () => ({ states: [], statuses: [] }),
    search: async () => ({ kind: 'name', matches: [
      { company: { ...a, state: 'Excluded' }, field: 'current', tier: 'exact', matchedName: a.name },
      { company: { ...b, state: 'Visible', paidUpCapitalInr: 1 }, field: 'current', tier: 'partial', matchedName: b.name },
      { company: { ...c, state: 'Visible', paidUpCapitalInr: 2 }, field: 'current', tier: 'fuzzy', matchedName: c.name },
    ] }),
  }, { query: 'fixture', page: 1, sort: 'capital-desc', filters: { state: 'Visible' } });
  expect(response.result).toMatchObject({
    matches: [{ tier: 'fuzzy' }, { tier: 'partial' }],
    diagnostics: { kind: 'stronger-hidden', hiddenByTier: { exact: 1 },
      recoveries: [{ clear: ['state'], count: 1, byTier: { exact: 1 } }] },
  });
});

it('keeps an excluded exact CIN exact and preserves contextual type counts', async () => {
  const response = await (await run('q=U34950MH2019PTC101370&type=PLC')).json();
  expect(response.result).toMatchObject({
    kind: 'cin-exact', company: null, diagnostics: { kind: 'all-hidden', recoveries: [{ clear: ['type'], count: 1 }] },
  });
  expect(response.facets.type).toEqual({ PTC: 1 });
});

it('uses the CIN class independently of company names and allows future classes', () => {
  expect(companyType('U33535DL1998PTC182063')).toBe('PTC');
  expect(companyType('U72868GJ2008PLC181926')).toBe('PLC');
  expect(companyType('U72868GJ2008XYC181926')).toBe('other');
});
