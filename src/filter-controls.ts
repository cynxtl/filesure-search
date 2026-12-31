import type { FilterKey, SearchFacets } from './filters.ts';

export const visibleFilters = ['state', 'status'] as const;
type VisibleFilter = typeof visibleFilters[number];
export const filterLabels = {
  state: 'State', status: 'Status', type: 'Company type', incorporated: 'Incorporation date', capital: 'Paid-up capital',
};

export type Selections = Partial<Record<VisibleFilter, string[]>>;

function sameSelections(left: Selections, right: Selections): boolean {
  return visibleFilters.every((key) => {
    const values = left[key] ?? [];
    const other = right[key] ?? [];
    return values.length === other.length && values.every((value) => other.includes(value));
  });
}

function withSelection(selections: Selections, key: VisibleFilter, value: string, checked: boolean): Selections {
  const values = selections[key] ?? [];
  return { ...selections, [key]: checked ? [...values, value] : values.filter((entry) => entry !== value) };
}

export function createFilterControls(onChange: () => void) {
  const groups = visibleFilters.map((key) => ({
    key,
    host: document.querySelector<HTMLDivElement>('#' + key + '-filter')!,
    button: document.querySelector<HTMLButtonElement>('#toggle-' + key)!,
    panel: document.querySelector<HTMLFieldSetElement>('#' + key + '-panel')!,
    options: document.querySelector<HTMLDivElement>('#' + key + '-options')!,
  }));
  const toolbar = document.querySelector<HTMLElement>('#search-filters')!;
  const disclosures = toolbar.querySelector<HTMLElement>('.filter-disclosures')!;
  const chips = document.querySelector<HTMLUListElement>('#filter-chips')!;
  const reset = document.querySelector<HTMLButtonElement>('#reset-filters')!;
  const sheet = document.querySelector<HTMLDialogElement>('#filter-sheet')!;
  const sheetTitle = document.querySelector<HTMLHeadingElement>('#filter-sheet-title')!;
  const sheetOptions = document.querySelector<HTMLElement>('#sheet-options')!;
  const closeButton = document.querySelector<HTMLButtonElement>('#close-filters')!;
  const clearDraft = document.querySelector<HTMLButtonElement>('#clear-draft')!;
  const apply = document.querySelector<HTMLButtonElement>('#apply-filters')!;
  const desktop = matchMedia('(min-width: 768px)');
  const checkboxes: { key: VisibleFilter; value: string; input: HTMLInputElement; count: HTMLSpanElement }[] = [];
  let filters: Selections = {};
  let draft: Selections | undefined;
  let facets: SearchFacets | undefined;
  let openGroup: VisibleFilter | undefined;
  let sheetGroup: VisibleFilter | undefined;
  let backdropPressed = false;

  function setOpen(selected?: VisibleFilter) {
    openGroup = selected;
    for (const { key, button, panel } of groups) {
      panel.hidden = key !== (desktop.matches ? selected : sheetGroup);
      button.setAttribute('aria-expanded', String((desktop.matches ? selected : sheetGroup) === key));
    }
  }

  function focus(key?: FilterKey) {
    const group = groups.find((entry) => entry.key === key) ?? groups[0];
    const { button } = group;
    if (button.disabled) document.querySelector<HTMLInputElement>('#query')?.focus();
    else button.focus({ preventScroll: true });
  }

  function syncChecks() {
    const selections = draft ?? filters;
    for (const { key, value, input, count } of checkboxes) {
      input.checked = selections[key]?.includes(value) ?? false;
      // Facets exclude their own category, so editing this sheet cannot change its counts.
      const hits = facets?.[key];
      count.textContent = hits ? String(Object.hasOwn(hits, value) ? hits[value] : 0) : '';
      count.hidden = !hits;
    }
  }

  function syncSummaries() {
    for (const { key, button } of groups) {
      const values = filters[key] ?? [];
      button.querySelector('.filter-summary')!.textContent = values.join(', ') || (key === 'state' ? 'All states' : 'All statuses');
      const count = button.querySelector<HTMLElement>('.filter-count')!;
      count.textContent = String(values.length);
      count.hidden = values.length < 2;
      button.setAttribute('aria-label', filterLabels[key] + (values.length ? ', ' + values.join(', ') : '') +
        (values.length > 1 ? ', ' + values.length + ' selected' : ''));
    }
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
          commit(withSelection(filters, key, value, false));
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

  function renderApplied() {
    syncSummaries();
    syncChecks();
    renderChips();
  }

  function commit(next: Selections) {
    if (sameSelections(filters, next)) return;
    filters = next;
    renderApplied();
    onChange();
  }

  function clear(keys: readonly FilterKey[] = visibleFilters) {
    filters = { ...filters };
    for (const key of visibleFilters) if (keys.includes(key)) delete filters[key];
    renderApplied();
  }

  function closeSheet(restoreFocus = true) {
    if (!sheet.open) return;
    draft = undefined;
    const trigger = sheetGroup;
    sheetGroup = undefined;
    sheet.close();
    setOpen();
    syncChecks();
    if (restoreFocus) focus(trigger);
  }

  function placePanels() {
    const focusedGroup = openGroup ?? sheetGroup ?? groups.find(({ host }) => host.contains(document.activeElement))?.key;
    closeSheet(false);
    for (const { host, button, panel } of groups) {
      (desktop.matches ? host : sheetOptions).append(panel);
      button.setAttribute('aria-controls', desktop.matches ? panel.id : sheet.id);
      if (desktop.matches) button.removeAttribute('aria-haspopup');
      else button.setAttribute('aria-haspopup', 'dialog');
    }
    setOpen();
    if (focusedGroup) focus(focusedGroup);
  }

  for (const { key, button } of groups) {
    button.addEventListener('click', () => {
      if (desktop.matches) {
        setOpen(openGroup === key ? undefined : key);
        return;
      }
      draft = filters;
      sheetGroup = key;
      sheetTitle.textContent = 'Filter by ' + key;
      setOpen();
      sheet.showModal();
      syncChecks();
      closeButton.focus();
      sheetOptions.scrollTop = 0;
    });
  }
  document.addEventListener('pointerdown', (event) => {
    backdropPressed = event.target === sheet;
    const open = groups.find(({ key }) => key === openGroup);
    if (open && event.target instanceof Node && !open.host.contains(event.target)) setOpen();
  });
  toolbar.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !openGroup) return;
    const key = openGroup;
    setOpen();
    focus(key);
    event.preventDefault();
  });
  disclosures.addEventListener('focusout', (event) => {
    const open = groups.find(({ key }) => key === openGroup);
    if (open && event.relatedTarget instanceof Node && !open.host.contains(event.relatedTarget)) setOpen();
  });
  reset.addEventListener('click', () => {
    focus();
    commit({});
  });
  closeButton.addEventListener('click', () => closeSheet());
  sheet.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const from = event.shiftKey ? closeButton : apply;
    if (document.activeElement !== from) return;
    event.preventDefault();
    (event.shiftKey ? apply : closeButton).focus();
  });
  sheet.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeSheet();
  });
  sheet.addEventListener('click', (event) => {
    if (backdropPressed && event.target === sheet) closeSheet();
  });
  clearDraft.addEventListener('click', () => {
    if (!draft || !sheetGroup) return;
    draft = { ...draft, [sheetGroup]: [] };
    syncChecks();
  });
  apply.addEventListener('click', () => {
    const next = draft;
    closeSheet();
    if (next) commit(next);
  });
  desktop.addEventListener('change', placePanels);
  placePanels();

  return {
    filters: () => filters,
    focus,
    clear,
    restore(next: Selections) {
      closeSheet(false);
      setOpen();
      filters = next;
      renderApplied();
    },
    setEnabled(enabled: boolean) {
      chips.inert = reset.inert = !enabled;
      for (const { button, panel } of groups) {
        button.disabled = !enabled;
        panel.disabled = !enabled;
      }
      if (!enabled) {
        closeSheet(false);
        setOpen();
      }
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
            const next = withSelection(draft ?? filters, group.key, value, input.checked);
            if (draft) {
              draft = next;
              syncChecks();
            } else commit(next);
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
