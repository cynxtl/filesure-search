import './styles.css';
import type { CompanyFilters } from './filters.ts';
import { createRegistryView } from './registry-view.ts';
import type { SearchResponse } from './search-api.ts';
import { MAX_QUERY_LENGTH } from './search.ts';

const query = document.querySelector<HTMLInputElement>('#query')!;
const queryNote = document.querySelector<HTMLParagraphElement>('#query-note')!;
const clearQuery = document.querySelector<HTMLButtonElement>('#clear-query')!;
const resetFilters = document.querySelector<HTMLButtonElement>('#reset-filters')!;
const selects = {
  state: document.querySelector<HTMLSelectElement>('#state')!,
  status: document.querySelector<HTMLSelectElement>('#status')!,
};
const view = createRegistryView(clearFilters, loadMore);
let ready = false;
let page = 1;
let request: AbortController | undefined;
let debounce: number | undefined;

async function fetchPage(params: URLSearchParams, signal?: AbortSignal): Promise<SearchResponse> {
  const response = await fetch(import.meta.env.BASE_URL + 'api/search?' + params, { signal });
  if (!response.ok) throw new Error('Search request failed.');
  return response.json() as Promise<SearchResponse>;
}

function renderBlank() {
  view.render({ kind: 'blank' }, {});
}

function searchChanged(delay = 0) {
  clearTimeout(debounce);
  request?.abort();
  request = undefined;
  page = 1;

  const current = query.value.trim();
  const tooLong = current.length > MAX_QUERY_LENGTH;
  clearQuery.hidden = !query.value;
  if (tooLong) query.setAttribute('aria-invalid', 'true');
  else query.removeAttribute('aria-invalid');
  queryNote.hidden = !tooLong;
  queryNote.textContent = tooLong ? 'Maximum ' + MAX_QUERY_LENGTH + ' characters.' : '';
  for (const select of Object.values(selects)) {
    if (!current) select.value = '';
    select.disabled = !ready || !current || tooLong;
  }
  resetFilters.hidden = !selects.state.value && !selects.status.value;
  if (!ready) return;
  if (tooLong) view.render({ kind: 'too-long', maxLength: MAX_QUERY_LENGTH }, {});
  else if (!current) renderBlank();
  else {
    view.loading();
    debounce = window.setTimeout(() => { void runSearch(1); }, delay);
  }
}

async function runSearch(targetPage: number) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const filters = { state: selects.state.value, status: selects.status.value };
  const params = new URLSearchParams({ q: query.value.trim(), ...filters, page: String(targetPage) });
  try {
    const response = await fetchPage(params, controller.signal);
    if (controller.signal.aborted) return;
    page = targetPage;
    if (targetPage === 1) view.render(response.result, filters, response.pagination);
    else view.appendResults(response.result, response.pagination);
  } catch {
    if (!controller.signal.aborted) {
      if (targetPage === 1) view.loadError(() => searchChanged(), false);
      else view.pageError();
    }
  } finally {
    if (request === controller) request = undefined;
  }
}

function loadMore() {
  if (!request) void runSearch(page + 1);
}

function clearFilters(keys: (keyof CompanyFilters)[]) {
  for (const key of keys) selects[key].value = '';
  searchChanged();
  selects[keys[0]]?.focus();
}

async function loadOptions(fromRetry = false) {
  view.loading();
  try {
    const { options } = await fetchPage(new URLSearchParams());
    if (!options) throw new Error('Search options missing.');
    for (const [select, values] of [[selects.state, options.states], [selects.status, options.statuses]] as const) {
      select.append(...values.map((value) => new Option(value, value)));
    }
    ready = true;
    searchChanged();
    if (fromRetry && document.activeElement === document.body) query.focus();
  } catch {
    view.loadError(() => { void loadOptions(true); }, fromRetry && document.activeElement === document.body);
  }
}

document.querySelector<HTMLFormElement>('#search-form')!.addEventListener('submit', (event) => event.preventDefault());
query.addEventListener('input', (event) => {
  if (!(event instanceof InputEvent) || !event.isComposing) searchChanged(150);
});
query.addEventListener('compositionend', () => searchChanged(150));
clearQuery.addEventListener('click', () => {
  query.value = '';
  query.focus();
  searchChanged();
});
selects.state.addEventListener('change', () => searchChanged());
selects.status.addEventListener('change', () => searchChanged());
resetFilters.addEventListener('click', () => clearFilters(['state', 'status']));
void loadOptions();
