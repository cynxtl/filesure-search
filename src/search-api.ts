import type { CompanyFilters, FilteredSearchResult } from './filters.ts';

export interface SearchRequest {
  query: string;
  filters: CompanyFilters;
  page: number;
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
  options?: { states: string[]; statuses: string[] };
}
