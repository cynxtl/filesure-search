import './styles.css';
import { createAutocomplete } from './autocomplete.ts';
import { enableHeroParallax } from './hero-parallax.ts';
import type { FilterKey } from './filters.ts';
import { createFilterControls, visibleFilters, type Selections } from './filter-controls.ts';
import { createRegistryView } from './registry-view.ts';
import type { SearchResponse } from './search-api.ts';
import { classifyCompanyQuery } from './search.ts';
import { nameQueryGuidance } from './search-feedback.ts';
import { isValidSearchQuery, readSearchLocation, searchLocationParams, type SearchLocation } from './search-location.ts';

const query = document.querySelector<HTMLInputElement>('#query')!;
const form = document.querySelector<HTMLFormElement>('#search-form')!;
const submitSearch = document.querySelector<HTMLButtonElement>('#submit-search')!;
const homeLink = document.querySelector<HTMLAnchorElement>('#home-link')!;
const autocomplete = createAutocomplete(form, query, fetchSuggestions, searchFor);
const queryNote = document.querySelector<HTMLParagraphElement>('#query-note')!;
const clearQuery = document.querySelector<HTMLButtonElement>('#clear-query')!;
const landing = document.querySelectorAll<HTMLElement>('#landing-backdrop, #landing-intro, #landing-examples, #directory-strip');
const compactTitle = document.querySelector<HTMLElement>('#search-title')!;
const filterToolbar = document.querySelector<HTMLElement>('#search-filters')!;
const controls = createFilterControls(applyFilters);
const view = createRegistryView(clearFilters, goToPage, searchFor);
const typingDelay = 150;
const feedbackDelay = 180;
const responseReuseMs = 5_000;
type Options = NonNullable<SearchResponse['options']>;
let options: Options | undefined;
let pendingOptions: Promise<void> | undefined;
let showingResults = false;
let request: { key: string; controller: AbortController } | undefined;
let debounce: number | undefined;
type RecentResponse = { key: string; response: SearchResponse; receivedAt: number };
let rendered: RecentResponse | undefined;
let landingPreview: RecentResponse | undefined;

async function fetchPage(params: URLSearchParams, signal?: AbortSignal): Promise<SearchResponse> {
  const response = await fetch(import.meta.env.BASE_URL + 'api/search?' + params, { signal });
  if (!response.ok) throw new Error('Search request failed.');
  return response.json() as Promise<SearchResponse>;
}

async function fetchSuggestions(value: string, signal: AbortSignal): Promise<SearchResponse> {
  const response = await fetchPage(new URLSearchParams({ q: value, page: '1' }), signal);
  if (!signal.aborted) {
    landingPreview = { key: historyKey({ query: value, filters: {}, page: 1 }), response, receivedAt: performance.now() };
  }
  return response;
}

function freshResponse(entry: RecentResponse | undefined, key: string): SearchResponse | undefined {
  return entry?.key === key && performance.now() - entry.receivedAt <= responseReuseMs ? entry.response : undefined;
}

function loadOptions(): Promise<void> {
  if (options) return Promise.resolve();
  pendingOptions ??= fetchPage(new URLSearchParams()).then(({ options: data }) => {
    if (!data) throw new Error('Search options missing.');
    options = data;
    controls.setOptions(data);
  }).finally(() => { pendingOptions = undefined; });
  return pendingOptions;
}

function availableFilters(filters: Selections): Selections {
  if (!options) return filters;
  const catalog = { state: options.states, status: options.statuses };
  const selected: Selections = {};
  for (const key of visibleFilters) {
    const matches = filters[key]?.filter((value) => catalog[key].includes(value));
    if (matches?.length) selected[key] = matches;
  }
  return selected;
}

function historyKey(input?: SearchLocation): string {
  return searchLocationParams(input).toString();
}

function writeHistory(input: SearchLocation | undefined, replace = false) {
  const url = new URL(location.href);
  url.search = historyKey(input);
  if (!input) url.hash = '';
  if (url.href === location.href) return;
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
}

function replaceCurrentSearch(previous: SearchLocation, next: SearchLocation) {
  if (historyKey(readSearchLocation(location.search)) === historyKey(previous)) writeHistory(next, true);
}

function cancelSearch() {
  clearTimeout(debounce);
  request?.controller.abort();
  request = undefined;
}

function syncControls() {
  const current = query.value.trim();
  const classified = classifyCompanyQuery(current);
  const tooLong = classified.kind === 'too-long';
  const valid = classified.kind === 'cin' || (classified.kind === 'name' && classified.form.tokens.length > 0);
  for (const element of landing) element.hidden = showingResults;
  compactTitle.hidden = filterToolbar.hidden = !showingResults;
  submitSearch.disabled = !valid;
  clearQuery.hidden = !query.value;
  if (current && !valid) query.setAttribute('aria-invalid', 'true');
  else query.removeAttribute('aria-invalid');
  queryNote.textContent = tooLong ? 'Enter up to ' + classified.maxLength + ' characters.'
    : current && !valid ? nameQueryGuidance(current) ?? 'Enter a company name or CIN.' : '';
  controls.setEnabled(Boolean(options) && showingResults && valid);
  return valid;
}

function resetToLanding() {
  cancelSearch();
  showingResults = false;
  rendered = undefined;
  landingPreview = undefined;
  query.value = '';
  controls.restore({});
  controls.updateFacets(undefined);
  autocomplete.update(true, '');
  syncControls();
  view.render({ kind: 'blank' });
}

function currentSearch(page = 1): SearchLocation {
  return { query: query.value.trim(), filters: controls.filters(), page };
}

function scheduleSearch(input: SearchLocation, navigating = false, delay = 0, preview?: RecentResponse) {
  const key = historyKey(input);
  if (request?.key === key) return;
  cancelSearch();
  const cached = freshResponse(rendered, key);
  if (cached) {
    view.resumeResults();
    controls.updateFacets(cached.facets);
    autocomplete.show(input.query, cached.result);
    return;
  }
  if (delay) {
    view.prepareSearch();
    debounce = window.setTimeout(() => { void runSearch(input, navigating); }, delay);
  } else {
    if (!navigating) view.prepareSearch();
    void runSearch(input, navigating, preview);
  }
}

async function runSearch(input: SearchLocation, navigating: boolean, preview?: RecentResponse) {
  view.loading(navigating, false);
  const active = document.activeElement;
  const controller = new AbortController();
  const current = { key: historyKey(input), controller };
  request = current;
  const loading = window.setTimeout(() => {
    if (request === current) view.loading(navigating);
  }, feedbackDelay);

  try {
    // Shared links may name unknown facets. Validate them before sending the first search.
    if (!options && visibleFilters.some((key) => input.filters[key]?.length)) await loadOptions();
    if (request !== current) return;
    const next = { ...input, filters: availableFilters(input.filters) };
    const key = historyKey(next);
    if (key !== current.key) {
      replaceCurrentSearch(input, next);
      controls.restore(next.filters);
      current.key = key;
      input = next;
    }
    const params = searchLocationParams(input);
    params.set('page', String(input.page));
    const reused = freshResponse(preview, key);
    const [response] = await Promise.all([reused ?? fetchPage(params, controller.signal), loadOptions()]);
    if (request !== current) return;
    syncControls();

    // A catalog update can remove the last page between requests.
    if (input.page > 1 && input.page > response.pagination.totalPages) {
      const first = { ...input, page: 1 };
      replaceCurrentSearch(input, first);
      void runSearch(first, navigating);
      return;
    }

    rendered = { key, response, receivedAt: reused && preview ? preview.receivedAt : performance.now() };
    controls.updateFacets(response.facets);
    view.render(response.result, response.pagination, input.query);
    autocomplete.show(input.query, response.result);
    if (navigating) view.revealResults(document.activeElement === active || document.activeElement === document.body);
  } catch {
    if (request === current) {
      controller.abort();
      view.loadError(() => { void runSearch(input, navigating); },
        navigating && (document.activeElement === active || document.activeElement === document.body));
    }
  } finally {
    clearTimeout(loading);
    if (request === current) request = undefined;
  }
}

function editQuery() {
  const current = query.value.trim();
  if (!current && showingResults) {
    writeHistory(undefined);
    resetToLanding();
    return;
  }
  const valid = syncControls();
  if (!showingResults) landingPreview = undefined;
  autocomplete.update(true, valid ? current : '', showingResults);
  if (!showingResults) return;
  if (!valid) {
    cancelSearch();
    view.pauseSearch();
    return;
  }
  scheduleSearch(currentSearch(), false, typingDelay);
}

function submitCurrent() {
  if (!isValidSearchQuery(query.value)) return;
  const preview = showingResults ? undefined : landingPreview;
  landingPreview = undefined;
  showingResults = true;
  const input = currentSearch();
  autocomplete.update(false, '');
  syncControls();
  writeHistory(input);
  scheduleSearch(input, false, 0, preview);
}

function applyFilters() {
  if (!showingResults || !isValidSearchQuery(query.value)) return;
  submitCurrent();
}

function goToPage(page: number) {
  const input = currentSearch(page);
  autocomplete.update(false, '');
  writeHistory(input);
  scheduleSearch(input, true);
}

function restoreLocation() {
  const input = readSearchLocation(location.search);
  if (!input) {
    writeHistory(undefined, true);
    resetToLanding();
    return;
  }
  input.filters = availableFilters(input.filters);
  writeHistory(input, true);
  showingResults = true;
  query.value = input.query;
  controls.restore(input.filters);
  autocomplete.update(false, '');
  syncControls();
  scheduleSearch(input);
}

function focusSearchField() {
  if (matchMedia('(pointer: coarse)').matches) query.blur();
  else query.focus();
}

function searchFor(value: string) {
  query.value = value;
  focusSearchField();
  submitCurrent();
}

function clearFilters(keys: FilterKey[]) {
  controls.clear(keys);
  controls.focus(keys[0]);
  applyFilters();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  focusSearchField();
  submitCurrent();
});
query.addEventListener('input', (event) => {
  if (!(event instanceof InputEvent) || !event.isComposing) editQuery();
});
query.addEventListener('compositionend', editQuery);
clearQuery.addEventListener('click', () => {
  writeHistory(undefined);
  resetToLanding();
  focusSearchField();
});
homeLink.addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  writeHistory(undefined);
  resetToLanding();
  window.scrollTo(0, 0);
});
for (const example of document.querySelectorAll<HTMLButtonElement>('[data-search-query]')) {
  example.addEventListener('click', () => searchFor(example.dataset.searchQuery!));
}
window.addEventListener('popstate', restoreLocation);
enableHeroParallax(document.querySelector<HTMLElement>('#hero-art')!);
restoreLocation();
