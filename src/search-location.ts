import { classifyCompanyQuery } from './search.ts';
import { visibleFilters, type Selections } from './filter-controls.ts';

export interface SearchLocation {
  query: string;
  filters: Selections;
  page: number;
}

export function isValidSearchQuery(query: string): boolean {
  const result = classifyCompanyQuery(query);
  return result.kind === 'cin' || (result.kind === 'name' && result.form.tokens.length > 0);
}

export function readSearchLocation(search: string): SearchLocation | undefined {
  if (search.length > 4096) return undefined;
  const params = new URLSearchParams(search);
  const queries = params.getAll('q');
  const query = queries[0]?.trim() ?? '';
  if (queries.length !== 1 || !isValidSearchQuery(query)) return undefined;
  const filters: Selections = {};
  for (const key of visibleFilters) {
    const values = params.getAll(key);
    if (values.length > 32) continue;
    const selected = [...new Set(values.map((value) => value.trim()).filter((value) => value && value.length <= 120))];
    if (selected.length) filters[key] = selected;
  }
  const pages = params.getAll('page');
  const page = Number(pages[0]);
  return { query, filters, page: pages.length === 1 && /^[1-9][0-9]*$/.test(pages[0]) &&
    Number.isSafeInteger(page * 20) ? page : 1 };
}

export function searchLocationParams(search?: SearchLocation): URLSearchParams {
  const params = new URLSearchParams();
  if (!search) return params;
  params.set('q', search.query);
  for (const key of visibleFilters) {
    for (const value of [...(search.filters[key] ?? [])].sort()) params.append(key, value);
  }
  if (search.page !== 1) params.set('page', String(search.page));
  return params;
}
