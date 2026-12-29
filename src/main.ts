import './styles.css';
import type { CompanyCatalog } from './companies.ts';
import { createCompanyFilter } from './filters.ts';
import type { CompanyFilters } from './filters.ts';
import { createRegistryView } from './registry-view.ts';
import { createCompanySearch } from './search.ts';
import type { SearchResult } from './search.ts';

const query = document.querySelector<HTMLInputElement>('#query')!;
const queryNote = document.querySelector<HTMLParagraphElement>('#query-note')!;
const clearQuery = document.querySelector<HTMLButtonElement>('#clear-query')!;
const resetFilters = document.querySelector<HTMLButtonElement>('#reset-filters')!;
const selects = {
  state: document.querySelector<HTMLSelectElement>('#state')!,
  status: document.querySelector<HTMLSelectElement>('#status')!,
};

let search: ReturnType<typeof createCompanySearch> | undefined;
let filter: ReturnType<typeof createCompanyFilter> | undefined;
let ranked: SearchResult = { kind: 'blank' };
let lastQuery: string | undefined;

const view = createRegistryView(clearFilters);

function render() {
  resetFilters.hidden = !selects.state.value && !selects.status.value;
  const filters = { state: selects.state.value, status: selects.status.value };
  if (filter) view.render(filter(ranked, filters), filters);
}

function updateQuery() {
  const current = query.value;
  clearQuery.hidden = !current;
  if (!search || current === lastQuery) return;

  lastQuery = current;
  ranked = search(current);
  const tooLong = ranked.kind === 'too-long';
  if (tooLong) query.setAttribute('aria-invalid', 'true');
  else query.removeAttribute('aria-invalid');
  queryNote.hidden = !tooLong;
  queryNote.textContent = ranked.kind === 'too-long' ? `Maximum ${ranked.maxLength} characters.` : '';
  render();
}

function clearFilters(keys: (keyof CompanyFilters)[]) {
  for (const key of keys) selects[key].value = '';
  render();
  selects[keys[0]]?.focus();
}

async function loadCatalog(fromRetry = false) {
  view.loading();
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}companies.json`);
    if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
    const catalog = await response.json() as CompanyCatalog;
    search = createCompanySearch(catalog.companies);
    filter = createCompanyFilter(catalog.companies);
    for (const [select, values] of [[selects.state, catalog.states], [selects.status, catalog.statuses]] as const) {
      select.append(...values.map((value) => new Option(value, value)));
      select.disabled = false;
    }
    updateQuery();
    if (fromRetry && document.activeElement === document.body) query.focus();
  } catch {
    view.loadError(() => { void loadCatalog(true); }, fromRetry && document.activeElement === document.body);
  }
}

document.querySelector<HTMLFormElement>('#search-form')!.addEventListener('submit', (event) => event.preventDefault());
query.addEventListener('input', (event) => {
  if (!(event instanceof InputEvent) || !event.isComposing) updateQuery();
});
query.addEventListener('compositionend', updateQuery);
clearQuery.addEventListener('click', () => {
  query.value = '';
  query.focus();
  updateQuery();
});
selects.state.addEventListener('change', render);
selects.status.addEventListener('change', render);
resetFilters.addEventListener('click', () => clearFilters(['state', 'status']));
void loadCatalog();
