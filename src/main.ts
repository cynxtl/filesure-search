import './styles.css';
import { createAutocomplete } from './autocomplete.ts';
import { enableHeroParallax } from './hero-parallax.ts';
import type { FilterKey } from './filters.ts';
import { createFilterControls, visibleFilters } from './filter-controls.ts';
import { createRegistryView } from './registry-view.ts';
import type { SearchResponse } from './search-api.ts';
import { classifyCompanyQuery } from './search.ts';

const query = document.querySelector<HTMLInputElement>('#query')!;
const form = document.querySelector<HTMLFormElement>('#search-form')!;
const submitSearch = document.querySelector<HTMLButtonElement>('#submit-search')!;
const autocomplete = createAutocomplete(form, query, (value, signal) =>
  fetchPage(new URLSearchParams({ q: value, page: '1' }), signal), searchFor);
const queryNote = document.querySelector<HTMLParagraphElement>('#query-note')!;
const clearQuery = document.querySelector<HTMLButtonElement>('#clear-query')!;
const landing = document.querySelectorAll<HTMLElement>('#landing-intro, #landing-examples');
const compactTitle = document.querySelector<HTMLHeadingElement>('#search-title')!;
const filterToolbar = document.querySelector<HTMLElement>('#search-filters')!;
const controls = createFilterControls(() => searchChanged(), async (filters, signal) => {
  const { facets } = await fetchPage(searchParams({ ...currentSearch(1), filters }), signal);
  return facets;
});
const view = createRegistryView(clearFilters, goToPage, searchFor);
const typingDelay = 150;
const feedbackDelay = 180;
let ready = false;
let showingResults = false;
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

function searchChanged(delay = 0, submit = false) {
  cancelSearch();
  const current = query.value.trim();
  const classified = classifyCompanyQuery(current);
  const tooLong = classified.kind === 'too-long';
  const hasTerms = classified.kind !== 'name' || classified.form.tokens.length > 0;
  const valid = Boolean(current) && !tooLong && hasTerms;

  if (!current) showingResults = false;
  if (submit && valid && ready) showingResults = true;
  const isLanding = !showingResults;
  for (const element of landing) element.hidden = !isLanding;
  compactTitle.hidden = isLanding;
  filterToolbar.hidden = isLanding;
  submitSearch.disabled = !ready || !valid;
  clearQuery.hidden = !query.value;
  if (current && !valid) query.setAttribute('aria-invalid', 'true');
  else query.removeAttribute('aria-invalid');
  queryNote.textContent = tooLong ? 'Enter up to ' + classified.maxLength + ' characters.'
    : current && !hasTerms ? 'Enter a company name or CIN.' : '';
  if (!current) controls.clear();
  controls.setEnabled(ready && showingResults && valid);
  controls.updateFacets(undefined);
  autocomplete.update(isLanding, ready && valid ? current : '');
  if (!ready) return;
  if (isLanding) view.render({ kind: 'blank' });
  else if (tooLong) view.render(classified);
  else if (!valid) view.render({ kind: 'blank' });
  else {
    view.prepareSearch();
    const input = currentSearch(1);
    debounce = window.setTimeout(() => { void runSearch(input, false); }, delay);
  }
}

function currentSearch(page: number) {
  return {
    query: query.value.trim(),
    filters: controls.filters(),
    page,
  };
}

function searchParams(input: ReturnType<typeof currentSearch>) {
  const params = new URLSearchParams({ q: input.query, page: String(input.page) });
  for (const key of visibleFilters) {
    for (const value of input.filters[key] ?? []) params.append(key, value);
  }
  return params;
}

async function runSearch(input: ReturnType<typeof currentSearch>, navigating: boolean) {
  cancelSearch();
  if (navigating) view.clearFeedback();
  else view.loading(false, false);
  const active = document.activeElement;
  const controller = new AbortController();
  request = controller;
  const params = searchParams(input);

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

function focusSearchField() {
  if (matchMedia('(pointer: coarse)').matches) query.blur();
  else query.focus();
}

function searchFor(value: string) {
  query.value = value;
  focusSearchField();
  searchChanged(0, true);
}

function clearFilters(keys: FilterKey[]) {
  controls.clear(keys);
  controls.focus(keys[0]);
  searchChanged();
}

async function loadOptions() {
  view.render({ kind: 'blank' });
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

form.addEventListener('submit', (event) => {
  event.preventDefault();
  focusSearchField();
  searchChanged(0, true);
});
query.addEventListener('input', (event) => {
  if (!(event instanceof InputEvent) || !event.isComposing) searchChanged(typingDelay);
});
query.addEventListener('compositionend', () => searchChanged(typingDelay));
clearQuery.addEventListener('click', () => {
  query.value = '';
  focusSearchField();
  searchChanged();
});
for (const example of document.querySelectorAll<HTMLButtonElement>('[data-search-query]')) {
  example.addEventListener('click', () => searchFor(example.dataset.searchQuery!));
}
enableHeroParallax(document.querySelector<HTMLElement>('#hero-art')!);
void loadOptions();
