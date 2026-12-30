import type { FilterKey, SearchFacets } from './filters.ts';

export const visibleFilters = ['state', 'status'] as const;
type VisibleFilter = typeof visibleFilters[number];
export const filterLabels = {
  state: 'State', status: 'Status', type: 'Company type', incorporated: 'Incorporation date', capital: 'Paid-up capital',
};

type Selections = Partial<Record<VisibleFilter, string[]>>;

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

export function createFilterControls(
  onChange: () => void,
  fetchFacets: (filters: Selections, signal: AbortSignal) => Promise<SearchFacets | undefined>,
) {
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
  const sheetOptions = document.querySelector<HTMLElement>('#sheet-options')!;
  const sheetTrigger = document.querySelector<HTMLButtonElement>('#open-filters')!;
  const closeButton = document.querySelector<HTMLButtonElement>('#close-filters')!;
  const clearDraft = document.querySelector<HTMLButtonElement>('#clear-draft')!;
  const apply = document.querySelector<HTMLButtonElement>('#apply-filters')!;
  const sheetFeedback = document.querySelector<HTMLParagraphElement>('#sheet-feedback')!;
  const desktop = matchMedia('(min-width: 768px)');
  const checkboxes: { key: VisibleFilter; value: string; input: HTMLInputElement; count: HTMLSpanElement }[] = [];
  let filters: Selections = {};
  let draft: Selections | undefined;
  let facets: SearchFacets | undefined;
  let draftFacets: SearchFacets | undefined;
  let previewTimer: number | undefined;
  let preview: AbortController | undefined;
  let openGroup: VisibleFilter | undefined;
  let backdropPressed = false;

  function setOpen(selected?: VisibleFilter) {
    openGroup = selected;
    for (const { key, button, panel } of groups) {
      panel.hidden = desktop.matches ? key !== selected : !sheet.open;
      button.setAttribute('aria-expanded', String(selected === key));
    }
  }

  function focus(key?: FilterKey) {
    const group = groups.find((entry) => entry.key === key) ?? groups[0];
    const button = desktop.matches ? group.button : sheetTrigger;
    if (button.disabled) document.querySelector<HTMLInputElement>('#query')?.focus();
    else button.focus({ preventScroll: true });
  }

  function syncChecks() {
    const selections = draft ?? filters;
    const displayedFacets = draft && !sameSelections(draft, filters) ? draftFacets : facets;
    for (const { key, value, input, count } of checkboxes) {
      input.checked = selections[key]?.includes(value) ?? false;
      const hits = displayedFacets?.[key];
      count.textContent = hits ? String(Object.hasOwn(hits, value) ? hits[value] : 0) : '';
      count.hidden = !hits;
    }
  }

  function syncSummaries() {
    let total = 0;
    for (const { key, button } of groups) {
      const values = filters[key] ?? [];
      button.querySelector('.filter-summary')!.textContent = values.join(', ') || (key === 'state' ? 'All states' : 'All statuses');
      const count = button.querySelector<HTMLElement>('.filter-count')!;
      count.textContent = String(values.length);
      count.hidden = values.length < 2;
      button.setAttribute('aria-label', filterLabels[key] + (values.length ? ', ' + values.join(', ') : '') +
        (values.length > 1 ? ', ' + values.length + ' selected' : ''));
      total += values.length;
    }
    const count = sheetTrigger.querySelector<HTMLElement>('.filter-count')!;
    count.textContent = String(total);
    count.hidden = !total;
    sheetTrigger.setAttribute('aria-label', total ? 'Filters, ' + total + ' selected' : 'Filters');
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

  function feedback(text: string) {
    sheetFeedback.textContent = text;
    sheetFeedback.hidden = !text;
  }

  function cancelPreview() {
    clearTimeout(previewTimer);
    preview?.abort();
    preview = undefined;
    draftFacets = undefined;
    feedback('');
  }

  function updateDraft(next: Selections) {
    draft = next;
    cancelPreview();
    syncChecks();
    if (sameSelections(next, filters)) return;
    feedback('Updating counts…');
    previewTimer = window.setTimeout(async () => {
      const controller = new AbortController();
      preview = controller;
      try {
        const counts = await fetchFacets(next, controller.signal);
        if (preview !== controller) return;
        draftFacets = counts;
        feedback(counts ? '' : 'Counts unavailable.');
        syncChecks();
      } catch {
        if (preview === controller) feedback('Counts unavailable.');
      } finally {
        if (preview === controller) preview = undefined;
      }
    }, 130);
  }

  function closeSheet(restoreFocus = true) {
    if (!sheet.open) return;
    draft = undefined;
    cancelPreview();
    sheet.close();
    setOpen();
    syncChecks();
    if (restoreFocus) focus();
  }

  function placePanels() {
    const hadFocus = openGroup !== undefined || disclosures.contains(document.activeElement) || sheet.contains(document.activeElement) ||
      document.activeElement === sheetTrigger;
    closeSheet(false);
    for (const { host, panel } of groups) (desktop.matches ? host : sheetOptions).append(panel);
    setOpen();
    if (hadFocus) focus();
  }

  for (const { key, button } of groups) {
    button.addEventListener('click', () => setOpen(openGroup === key ? undefined : key));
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
  sheetTrigger.addEventListener('click', () => {
    draft = filters;
    sheet.showModal();
    setOpen();
    sheetOptions.scrollTop = 0;
    syncChecks();
    closeButton.focus();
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
  clearDraft.addEventListener('click', () => updateDraft({}));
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
    setEnabled(enabled: boolean) {
      for (const { button, panel } of groups) {
        button.disabled = !enabled;
        panel.disabled = !enabled;
      }
      sheetTrigger.disabled = !enabled;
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
            if (draft) updateDraft(next);
            else commit(next);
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
