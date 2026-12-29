import type { CompanyFilters, FilteredSearchResult, SearchFacets } from './filters.ts';

export const searchSorts = ['relevance', 'name-asc', 'name-desc', 'date-desc', 'date-asc', 'capital-desc', 'capital-asc'] as const;
export type SearchSort = typeof searchSorts[number];

export interface SearchRequest {
  query: string;
  filters: CompanyFilters;
  page: number;
  sort?: SearchSort;
}

export interface SearchPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface SearchResponse {
  result: FilteredSearchResult;
  pagination: SearchPagination;
  facets?: SearchFacets;
  options?: { states: string[]; statuses: string[] };
}
