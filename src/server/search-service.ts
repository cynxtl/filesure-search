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

export async function searchPage(source: SearchSource, { query, filters, page }: SearchRequest): Promise<SearchResponse> {
  if (!query) {
    return {
      result: { kind: 'blank' },
      pagination: { page, pageSize, total: 0, totalPages: 0 },
      options: await source.options(),
    };
  }

  const result = filter(await source.search(query), filters);
  const total = 'diagnostics' in result ? result.diagnostics.visibleCount : 0;
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  if (result.kind === 'name') result.matches = result.matches.slice(start, end);
  if (result.kind === 'cin-suggestions') result.suggestions = result.suggestions.slice(start, end);
  if (result.kind === 'cin-exact' && page > 1) result.company = null;

  return { result, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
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
