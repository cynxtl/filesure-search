import './styles.css';
import { categoryKeys, selections, type FilterKey } from './filters.ts';
import { createFilterControls } from './filter-controls.ts';
import { createRegistryView } from './registry-view.ts';
import type { SearchRequest, SearchResponse, SearchSort } from './search-api.ts';
import { classifyCompanyQuery } from './search.ts';

const query = document.querySelector<HTMLInputElement>('#query')!;
const queryNote = document.querySelector<HTMLParagraphElement>('#query-note')!;
const clearQuery = document.querySelector<HTMLButtonElement>('#clear-query')!;
const sort = document.querySelector<HTMLSelectElement>('#sort')!;
const controls = createFilterControls(() => searchChanged());
const view = createRegistryView(clearFilters, goToPage, useSuggestion);
const typingDelay = 150;
const feedbackDelay = 180;
let ready = false;
let request: AbortController | undefined;
let debounce: number | undefined;

async function fetchPage(params: URLSearchParams, signal?: AbortSignal): Promise<SearchResponse> {
  const response = await fetch(import.meta.env.BASE_URL + 'api/search?' + params, { signal });
  if (!response.ok) throw new Error('Search request failed.');
  return response.json() as Promise<SearchResponse>;
}

function cancelSearch() {
  clearTimeout(debounce);
  request?.abort();
  request = undefined;
}

function searchChanged(delay = 0) {
  cancelSearch();
  const current = query.value.trim();
  const classified = classifyCompanyQuery(current);
  const tooLong = classified.kind === 'too-long';
  const hasTerms = classified.kind !== 'name' || classified.form.tokens.length > 0;
  const valid = Boolean(current) && !tooLong && hasTerms;

  clearQuery.hidden = !query.value;
  if (current && !valid) query.setAttribute('aria-invalid', 'true');
  else query.removeAttribute('aria-invalid');
  queryNote.textContent = tooLong ? 'Maximum ' + classified.maxLength + ' characters.'
    : current && !hasTerms ? 'Enter a company name or CIN.' : '';
  queryNote.hidden = !queryNote.textContent;
  if (!current) {
    controls.clear();
    sort.value = 'relevance';
  }
  controls.setEnabled(ready && valid);
  sort.disabled = !ready || !valid;
  controls.updateFacets(undefined);
  if (!ready) return;
  if (tooLong) view.render(classified);
  else if (!valid) view.render({ kind: 'blank' });
  else {
    view.prepareSearch();
    const input = currentSearch(1);
    debounce = window.setTimeout(() => { void runSearch(input, false); }, delay);
  }
}

function currentSearch(page: number): SearchRequest {
  return {
    query: query.value.trim(),
    filters: controls.filters(),
    sort: sort.value as SearchSort,
    page,
  };
}

async function runSearch(input: SearchRequest, navigating: boolean) {
  cancelSearch();
  view.clearFeedback();
  const active = document.activeElement;
  const controller = new AbortController();
  request = controller;
  const params = new URLSearchParams({ q: input.query, page: String(input.page) });
  for (const key of categoryKeys) for (const value of selections(input.filters[key])) params.append(key, value);
  if (input.sort && input.sort !== 'relevance') params.set('sort', input.sort);
  const { incorporated, capital } = input.filters;
  if (incorporated?.min !== undefined) params.set('incorporatedFrom', incorporated.min);
  if (incorporated?.max !== undefined) params.set('incorporatedTo', incorporated.max);
  if (capital?.min !== undefined) params.set('capitalMin', String(capital.min));
  if (capital?.max !== undefined) params.set('capitalMax', String(capital.max));

  const loading = window.setTimeout(() => {
    if (request === controller) view.loading(navigating);
  }, feedbackDelay);
  try {
    const response = await fetchPage(params, controller.signal);
    if (request !== controller) return;
    // A catalog update can remove the last page between two requests.
    if (input.page > 1 && input.page > response.pagination.totalPages) {
      void runSearch({ ...input, page: 1 }, navigating);
      return;
    }
    controls.updateFacets(response.facets);
    view.render(response.result, response.pagination);
    if (navigating && (document.activeElement === active || document.activeElement === document.body)) {
      view.focusResults();
    }
  } catch {
    if (request === controller) {
      view.loadError(() => { void runSearch(input, navigating); },
        navigating && (document.activeElement === active || document.activeElement === document.body));
    }
  } finally {
    clearTimeout(loading);
    if (request === controller) request = undefined;
  }
}

function goToPage(page: number) {
  void runSearch(currentSearch(page), true);
}

function useSuggestion(spelling: string) {
  query.value = spelling;
  query.focus();
  searchChanged();
}

function clearFilters(keys: FilterKey[]) {
  controls.clear(keys);
  controls.focus();
  searchChanged();
}

async function loadOptions() {
  view.loading();
  try {
    const { options } = await fetchPage(new URLSearchParams());
    if (!options) throw new Error('Search options missing.');
    controls.setOptions(options);
    ready = true;
    searchChanged();
  } catch {
    view.loadError(() => { void loadOptions(); }, false);
  }
}

document.querySelector<HTMLFormElement>('#search-form')!.addEventListener('submit', (event) => {
  event.preventDefault();
  searchChanged();
});
query.addEventListener('input', (event) => {
  if (!(event instanceof InputEvent) || !event.isComposing) searchChanged(typingDelay);
});
query.addEventListener('compositionend', () => searchChanged(typingDelay));
clearQuery.addEventListener('click', () => {
  query.value = '';
  query.focus();
  searchChanged();
});
sort.addEventListener('change', () => searchChanged());
void loadOptions();
