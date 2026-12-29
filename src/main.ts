import './styles.css';
import type { CompanyFilters } from './filters.ts';
import { createRegistryView } from './registry-view.ts';
import type { SearchRequest, SearchResponse } from './search-api.ts';
import { classifyCompanyQuery } from './search.ts';

const query = document.querySelector<HTMLInputElement>('#query')!;
const queryNote = document.querySelector<HTMLParagraphElement>('#query-note')!;
const clearQuery = document.querySelector<HTMLButtonElement>('#clear-query')!;
const resetFilters = document.querySelector<HTMLButtonElement>('#reset-filters')!;
const selects = {
  state: document.querySelector<HTMLSelectElement>('#state')!,
  status: document.querySelector<HTMLSelectElement>('#status')!,
};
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
  for (const select of Object.values(selects)) {
    if (!current) select.value = '';
    select.disabled = !ready || !valid;
  }
  resetFilters.hidden = !valid || (!selects.state.value && !selects.status.value);
  if (!ready) return;
  if (tooLong) view.render(classified, {});
  else if (!valid) view.render({ kind: 'blank' }, {});
  else {
    view.prepareSearch();
    const input = currentSearch(1);
    debounce = window.setTimeout(() => { void runSearch(input, false); }, delay);
  }
}

function currentSearch(page: number): SearchRequest {
  return {
    query: query.value.trim(),
    filters: { state: selects.state.value, status: selects.status.value },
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
  for (const [key, value] of Object.entries(input.filters)) if (value) params.set(key, value);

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
    view.render(response.result, input.filters, response.pagination);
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

function clearFilters(keys: (keyof CompanyFilters)[]) {
  for (const key of keys) selects[key].value = '';
  searchChanged();
  selects[keys[0]]?.focus();
}

async function loadOptions() {
  view.loading();
  try {
    const { options } = await fetchPage(new URLSearchParams());
    if (!options) throw new Error('Search options missing.');
    for (const [select, values] of [[selects.state, options.states], [selects.status, options.statuses]] as const) {
      select.append(...values.map((value) => new Option(value, value)));
    }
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
selects.state.addEventListener('change', () => searchChanged());
selects.status.addEventListener('change', () => searchChanged());
resetFilters.addEventListener('click', () => clearFilters(['state', 'status']));
void loadOptions();
