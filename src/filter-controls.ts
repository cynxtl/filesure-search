import type { FilterKey, SearchFacets } from './filters.ts';

export const visibleFilters = ['state', 'status'] as const;
type VisibleFilter = typeof visibleFilters[number];
export const filterLabels = {
  state: 'State', status: 'Status', type: 'Company type', incorporated: 'Incorporation date', capital: 'Paid-up capital',
};

export function createFilterControls(onChange: () => void) {
  const groups = visibleFilters.map((key) => ({
    key,
    button: document.querySelector<HTMLButtonElement>('#toggle-' + key)!,
    panel: document.querySelector<HTMLFieldSetElement>('#' + key + '-panel')!,
    options: document.querySelector<HTMLDivElement>('#' + key + '-options')!,
  }));
  const toolbar = document.querySelector<HTMLElement>('#search-filters')!;
  const chips = document.querySelector<HTMLUListElement>('#filter-chips')!;
  const reset = document.querySelector<HTMLButtonElement>('#reset-filters')!;
  const checkboxes: { key: VisibleFilter; value: string; input: HTMLInputElement; count: HTMLSpanElement }[] = [];
  let filters: Partial<Record<VisibleFilter, string[]>> = {};
  let facets: SearchFacets | undefined;

  function setOpen(selected?: VisibleFilter) {
    for (const { key, button, panel } of groups) {
      panel.hidden = key !== selected;
      button.setAttribute('aria-expanded', String(!panel.hidden));
    }
  }

  function focus(key?: FilterKey) {
    const { button } = groups.find((group) => group.key === key) ?? groups[0];
    if (button.disabled) document.querySelector<HTMLInputElement>('#query')?.focus();
    else button.focus();
  }

  function syncChecks() {
    for (const { key, value, input, count } of checkboxes) {
      input.checked = filters[key]?.includes(value) ?? false;
      const hits = facets?.[key];
      count.textContent = hits ? String(Object.hasOwn(hits, value) ? hits[value] : 0) : '';
      count.hidden = !hits;
    }
  }

  function removeValue(key: VisibleFilter, value: string) {
    filters = { ...filters, [key]: filters[key]?.filter((entry) => entry !== value) };
  }

  function renderChips() {
    chips.replaceChildren();
    for (const key of visibleFilters) {
      for (const value of filters[key] ?? []) {
        const entry = document.createElement('li');
        const button = document.createElement('button');
        const text = filterLabels[key] + ': ' + value;
        button.type = 'button';
        button.className = 'chip';
        button.textContent = text + ' ×';
        button.setAttribute('aria-label', 'Remove ' + text + ' filter');
        button.addEventListener('click', () => {
          const index = Array.from(chips.children).indexOf(entry);
          removeValue(key, value);
          changed();
          const next = chips.children[index] ?? chips.lastElementChild;
          if (next) next.querySelector('button')?.focus();
          else focus(key);
        });
        entry.append(button);
        chips.append(entry);
      }
    }
    chips.hidden = !chips.childElementCount;
    reset.hidden = chips.hidden;
  }

  function changed() {
    syncChecks();
    renderChips();
    onChange();
  }

  function clear(keys: readonly FilterKey[] = visibleFilters) {
    filters = { ...filters };
    for (const key of visibleFilters) if (keys.includes(key)) delete filters[key];
    syncChecks();
    renderChips();
  }

  for (const { key, button, panel } of groups) {
    button.addEventListener('click', () => setOpen(panel.hidden ? key : undefined));
  }
  toolbar.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const open = groups.find(({ panel }) => !panel.hidden);
    if (!open) return;
    setOpen();
    open.button.focus();
    event.preventDefault();
  });
  reset.addEventListener('click', () => {
    clear();
    focus();
    onChange();
  });

  return {
    filters: () => filters,
    focus,
    clear,
    setEnabled(enabled: boolean) {
      for (const { button, panel } of groups) {
        button.disabled = !enabled;
        panel.disabled = !enabled;
      }
      if (!enabled) setOpen();
    },
    setOptions(options: { states: string[]; statuses: string[] }) {
      for (const group of groups) {
        for (const value of group.key === 'state' ? options.states : options.statuses) {
          const label = document.createElement('label');
          const input = document.createElement('input');
          const name = document.createElement('span');
          const count = document.createElement('span');
          input.type = 'checkbox';
          name.textContent = value;
          name.className = 'facet-name';
          count.className = 'facet-count';
          input.addEventListener('change', () => {
            const key = group.key;
            if (input.checked) filters = { ...filters, [key]: [...(filters[key] ?? []), value] };
            else removeValue(key, value);
            changed();
          });
          label.append(input, name, count);
          group.options.append(label);
          checkboxes.push({ key: group.key, value, input, count });
        }
      }
      syncChecks();
    },
    updateFacets(next: SearchFacets | undefined) {
      facets = next;
      syncChecks();
    },
  };
}
