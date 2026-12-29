import { compareText, type Company } from '../companies.ts';
import type { SearchFacets } from '../filters.ts';
import { createCompanyFilter } from '../filters.ts';
import type { SearchRequest, SearchResponse } from '../search-api.ts';
import type { SearchResult } from '../search.ts';
import { searchIndexed } from './retrieve.ts';
import type { SqlSession } from './sql-session.ts';

const pageSize = 20;
const filter = createCompanyFilter([]);

interface SearchSource {
  search(query: string): Promise<SearchResult>;
  options(): Promise<NonNullable<SearchResponse['options']>>;
}

export async function searchPage(source: SearchSource, { query, filters, page, sort = "relevance" }: SearchRequest): Promise<SearchResponse> {
  if (!query) {
    return {
      result: { kind: 'blank' },
      pagination: { page, pageSize, total: 0, totalPages: 0 },
      options: await source.options(),
    };
  }

  const facets: SearchFacets = { state: {}, status: {}, type: {}, incorporated: null, capital: null };
  const result = filter(await source.search(query), filters, facets);
  const compare = (a: Company, b: Company): number => {
    switch (sort) {
      case 'name-asc': return compareText(a.name.toLowerCase(), b.name.toLowerCase());
      case 'name-desc': return compareText(b.name.toLowerCase(), a.name.toLowerCase());
      case 'date-asc': return compareText(a.incorporated, b.incorporated);
      case 'date-desc': return compareText(b.incorporated, a.incorporated);
      case 'capital-asc': return a.paidUpCapitalInr - b.paidUpCapitalInr;
      case 'capital-desc': return b.paidUpCapitalInr - a.paidUpCapitalInr;
      default: return 0;
    }
  };
  if (sort !== 'relevance') {
    if (result.kind === 'name') result.matches.sort((a, b) => compare(a.company, b.company));
    if (result.kind === 'cin-suggestions') result.suggestions.sort(compare);
  }
  const total = 'diagnostics' in result ? result.diagnostics.visibleCount : 0;
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  if (result.kind === 'name') result.matches = result.matches.slice(start, end);
  if (result.kind === 'cin-suggestions') result.suggestions = result.suggestions.slice(start, end);
  if (result.kind === 'cin-exact' && page > 1) result.company = null;

  return { result, facets, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
}

export function searchCatalog(session: SqlSession, request: SearchRequest): Promise<SearchResponse> {
  return searchPage({
    search: (query) => searchIndexed(session, query),
    options: () => readOptions(session),
  }, request);
}

async function readOptions(session: SqlSession): Promise<NonNullable<SearchResponse['options']>> {
  const { rows: [options] } = await session.query([
    'SELECT ARRAY(SELECT DISTINCT state FROM filesure.companies ORDER BY state) AS states,',
    'ARRAY(SELECT DISTINCT status FROM filesure.companies ORDER BY status) AS statuses',
  ].join(' '));
  return { states: options.states as string[], statuses: options.statuses as string[] };
}
