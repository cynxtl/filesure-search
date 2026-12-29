import { companyTypes, type CompanyType } from './companies.ts';
import { categoryKeys, filterKeys, selections, validDate, type CategoryKey, type CompanyFilters, type FilterKey, type SearchFacets } from './filters.ts';

export const filterLabels = {
  state: 'State', status: 'Status', type: 'Company type', incorporated: 'Incorporation date', capital: 'Paid-up capital',
};
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const formatDate = (value: string) => dateFormat.format(new Date(value + 'T00:00:00Z'));
const labelFor = (key: CategoryKey, value: string) => key === 'type' ? companyTypes[value as CompanyType] : value;

export function createFilterControls(onChange: () => void) {
  const toggle = document.querySelector<HTMLButtonElement>('#toggle-filters')!;
  const panel = document.querySelector<HTMLElement>('#filter-panel')!;
  const chips = document.querySelector<HTMLUListElement>('#filter-chips')!;
  const reset = document.querySelector<HTMLButtonElement>('#reset-filters')!;
  const form = document.querySelector<HTMLFormElement>('#range-form')!;
  const dateHint = document.querySelector<HTMLParagraphElement>('#date-hint')!;
  const capitalHint = document.querySelector<HTMLParagraphElement>('#capital-hint')!;
  const error = document.querySelector<HTMLParagraphElement>('#range-error')!;
  const fields = ['date-from', 'date-to', 'capital-min', 'capital-max']
    .map((id) => document.querySelector<HTMLInputElement>('#' + id)!);
  const checkboxes: { key: CategoryKey; value: string; input: HTMLInputElement; count: HTMLSpanElement }[] = [];
  let filters: CompanyFilters = {};
  let facets: SearchFacets | undefined;

  function rangeInputs() {
    const values = [filters.incorporated?.min, filters.incorporated?.max, filters.capital?.min, filters.capital?.max];
    fields.forEach((input, index) => { input.value = values[index]?.toString() ?? ''; });
    clearError();
  }

  function clearError() {
    error.hidden = true;
    for (const field of fields) field.removeAttribute('aria-invalid');
  }

  function showError(indices: number[], message: string) {
    for (const index of indices) fields[index].setAttribute('aria-invalid', 'true');
    error.textContent = message;
    error.hidden = false;
    fields[indices[0]].focus();
  }

  function syncChecks() {
    for (const { key, value, input, count } of checkboxes) {
      const selected = selections(filters[key]).includes(value);
      const hits = facets && Object.hasOwn(facets[key], value) ? facets[key][value] : 0;
      input.checked = selected;
      input.disabled = toggle.disabled;
      count.textContent = facets ? String(hits) : '';
      count.hidden = !facets;
    }
  }

  function removeValue(key: CategoryKey, value: string) {
    filters = { ...filters, [key]: selections(filters[key]).filter((entry) => entry !== value) };
  }

  function addChip(text: string, remove: () => void) {
    const entry = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'chip';
    button.type = 'button';
    button.setAttribute('aria-label', 'Remove ' + text + ' filter');
    button.textContent = text + ' ×';
    button.disabled = toggle.disabled;
    button.addEventListener('click', () => {
      const nextIndex = Array.from(chips.children).indexOf(entry);
      remove();
      changed();
      (chips.children[nextIndex]?.querySelector('button') ?? chips.lastElementChild?.querySelector('button') ?? toggle).focus();
    });
    entry.append(button);
    chips.append(entry);
  }

  function renderChips() {
    chips.replaceChildren();
    for (const key of categoryKeys) {
      for (const value of selections(filters[key])) addChip(filterLabels[key] + ': ' + labelFor(key, value), () => removeValue(key, value));
    }
    for (const key of ['incorporated', 'capital'] as const) {
      const range = filters[key];
      if (!range) continue;
      const format = (value: string | number) => typeof value === 'number' ? currency.format(value) : formatDate(value);
      const lower = range.min === undefined ? '' : format(range.min);
      const upper = range.max === undefined ? '' : format(range.max);
      const value = lower && upper ? lower + ' to ' + upper : lower ? 'from ' + lower : 'through ' + upper;
      addChip(filterLabels[key] + ' ' + value, () => { clear([key]); });
    }
    chips.hidden = !chips.childElementCount;
    reset.hidden = chips.hidden || toggle.disabled;
  }

  function changed() {
    syncChecks();
    renderChips();
    onChange();
  }

  function clear(keys: FilterKey[] = [...filterKeys]) {
    filters = { ...filters };
    for (const key of keys) delete filters[key];
    if (keys.length && (keys.includes('incorporated') || keys.includes('capital'))) rangeInputs();
    syncChecks();
    renderChips();
  }

  function setOpen(open: boolean) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden));
  reset.addEventListener('click', () => {
    clear();
    toggle.focus();
    onChange();
  });
  for (const field of fields) field.addEventListener('input', clearError);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const [first, last, low, high] = fields.map((field) => field.value.trim());
    clearError();
    if (fields.slice(0, 2).some((field) => field.validity.badInput) ||
        (first && !validDate(first)) || (last && !validDate(last))) {
      showError([0, 1], 'Enter valid incorporation dates.');
      return;
    }
    if (first && last && first > last) {
      showError([0, 1], 'The end date must be on or after the start date.');
      return;
    }
    const validCapital = (value: string) => !value || (/^\d+$/u.test(value) && Number.isSafeInteger(Number(value)));
    if (!validCapital(low) || !validCapital(high)) {
      showError([2, 3], 'Enter a whole amount in rupees, zero or more.');
      return;
    }
    if (low && high && Number(low) > Number(high)) {
      showError([2, 3], 'Maximum paid-up capital must be at least the minimum.');
      return;
    }
    filters = { ...filters,
      incorporated: first || last ? { min: first || undefined, max: last || undefined } : undefined,
      capital: low || high ? { min: low ? Number(low) : undefined, max: high ? Number(high) : undefined } : undefined,
    };
    changed();
  });

  return {
    filters: () => filters,
    focus: () => toggle.focus(),
    clear,
    setEnabled(enabled: boolean) {
      if (toggle.disabled === !enabled) return;
      toggle.disabled = !enabled;
      if (!enabled) setOpen(false);
      syncChecks();
      renderChips();
    },
    setOptions(options: { states: string[]; statuses: string[] }) {
      const groups = { state: options.states, status: options.statuses, type: Object.keys(companyTypes) };
      for (const key of categoryKeys) {
        const container = document.querySelector('#' + key + '-options')!;
        for (const value of groups[key]) {
          const label = document.createElement('label');
          const input = document.createElement('input');
          const count = document.createElement('span');
          const name = document.createElement('span');
          name.className = 'facet-name';
          name.textContent = labelFor(key, value);
          count.className = 'facet-count';
          input.type = 'checkbox';
          input.setAttribute('aria-describedby', 'facet-help');
          input.addEventListener('change', () => {
            if (input.checked) filters = { ...filters, [key]: [...selections(filters[key]), value] };
            else removeValue(key, value);
            changed();
          });
          label.append(input, name, count);
          container.append(label);
          checkboxes.push({ key, value, input, count });
        }
      }
      syncChecks();
    },
    updateFacets(next: SearchFacets | undefined) {
      facets = next;
      syncChecks();
      dateHint.hidden = !next?.incorporated;
      if (next?.incorporated) dateHint.textContent = 'Available ' + formatDate(next.incorporated.min) + ' to ' + formatDate(next.incorporated.max);
      capitalHint.hidden = !next?.capital;
      if (next?.capital) capitalHint.textContent = 'Available ' + currency.format(next.capital.min) + ' to ' + currency.format(next.capital.max);
    },
  };
}
