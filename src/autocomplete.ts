import type { Company } from './companies.ts';
import type { SearchResponse } from './search-api.ts';
import { legalSuffixMismatchNote, nameQueryGuidance } from './search-feedback.ts';

const suggestionLimit = 5;
const debounceDelay = 150;
const feedbackDelay = 180;

function suggestionRows(result: SearchResponse['result']): { company: Company; former?: string | null; suffixNote?: string }[] {
  if (result.kind === 'name') {
    return result.matches.slice(0, suggestionLimit).map((match) => ({
      company: match.company,
      former: match.field === 'former' ? match.company.formerName : undefined,
      suffixNote: legalSuffixMismatchNote(match),
    }));
  }
  if (result.kind === 'cin-exact' && result.company) return [{ company: result.company }];
  if (result.kind === 'cin-suggestions') return result.suggestions.slice(0, suggestionLimit).map((company) => ({ company }));
  return [];
}

export function createAutocomplete(
  form: HTMLFormElement,
  input: HTMLInputElement,
  lookup: (query: string, signal: AbortSignal) => Promise<SearchResponse>,
  select: (cin: string) => void,
) {
  const panel = form.querySelector<HTMLElement>('#company-suggestions')!;
  const list = form.querySelector<HTMLUListElement>('#suggestion-list')!;
  const message = form.querySelector<HTMLParagraphElement>('#suggestion-message')!;
  const status = form.querySelector<HTMLParagraphElement>('#suggestion-announcement')!;
  const viewAll = form.querySelector<HTMLButtonElement>('#view-all-matches')!;
  const spellingButton = form.querySelector<HTMLButtonElement>('#autocomplete-spelling')!;
  let spelling = '';
  spellingButton.addEventListener('click', () => select(spelling));
  let rows: ReturnType<typeof suggestionRows> = [];
  let active = -1;
  let value = '';
  let debounce: number | undefined;
  let request: AbortController | undefined;
  let external = false;
  let acceptExternal = false;
  let externalResult: SearchResponse['result'] | undefined;

  function dismiss() {
    clearTimeout(debounce);
    debounce = undefined;
    request?.abort();
    request = undefined;
    acceptExternal = false;
    rows = [];
    active = -1;
    list.replaceChildren();
    spelling = '';
    list.hidden = viewAll.hidden = spellingButton.hidden = panel.hidden = true;
    status.textContent = '';
    input.removeAttribute('aria-activedescendant');
    if (input.hasAttribute('role')) input.setAttribute('aria-expanded', 'false');
  }

  function feedback(text: string) {
    message.textContent = text;
    message.hidden = !text;
    panel.hidden = false;
    status.textContent = text;
  }

  function setActive(index: number) {
    active = index;
    for (const [i, option] of Array.from(list.children).entries()) {
      option.setAttribute('aria-selected', String(i === index));
    }
    const option = list.children[index];
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }

  function render(result: SearchResponse['result']) {
    rows = suggestionRows(result);
    const possibleCin = result.kind === 'cin-suggestions';
    if (!rows.length) {
      spelling = result.kind === 'name' ? result.spellingSuggestion ?? '' : '';
      feedback(nameQueryGuidance(value) ?? 'No company suggestions.');
      if (spelling) {
        spellingButton.textContent = 'Search for “' + spelling + '”';
        spellingButton.hidden = false;
        status.textContent += ' Try searching for ' + spelling + '.';
      }
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const [index, { company, former, suffixNote }] of rows.entries()) {
      const option = document.createElement('li');
      option.id = 'company-suggestion-' + index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');

      const name = document.createElement('strong');
      name.className = 'suggestion-name';
      name.textContent = company.name;
      const cin = document.createElement('span');
      cin.className = 'suggestion-cin';
      cin.textContent = company.cin;
      const state = document.createElement('span');
      state.textContent = company.state;
      const companyStatus = document.createElement('span');
      companyStatus.className = 'company-status';
      companyStatus.dataset.status = company.status;
      companyStatus.textContent = company.status;
      const details = document.createElement('span');
      details.className = 'suggestion-details';
      details.append(cin, state, companyStatus);
      option.append(name, details);
      for (const text of [former ? 'Former name match: ' + former : undefined, suffixNote]) {
        if (!text) continue;
        const detail = document.createElement('span');
        detail.className = 'suggestion-former';
        detail.textContent = text;
        option.append(detail);
      }
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => select(company.cin));
      fragment.append(option);
    }
    list.replaceChildren(fragment);
    list.hidden = viewAll.hidden = false;
    viewAll.textContent = possibleCin ? 'View possible CIN matches' : 'View all matching companies';
    feedback(possibleCin ? 'Possible CIN matches' : '');
    status.textContent = rows.length + (rows.length === 1 ? ' company suggestion' : ' company suggestions')
      + (possibleCin ? ' for a possible CIN match.' : ' available.');
    input.setAttribute('aria-expanded', 'true');
  }

  async function search(query: string) {
    const controller = new AbortController();
    request = controller;
    const loading = window.setTimeout(() => {
      if (request === controller) feedback('Searching companies…');
    }, feedbackDelay);
    try {
      const response = await lookup(query, controller.signal);
      if (request === controller) render(response.result);
    } catch {
      if (request === controller) feedback('Suggestions are unavailable. Use Search to try again.');
    } finally {
      clearTimeout(loading);
      if (request === controller) request = undefined;
    }
  }

  input.addEventListener('keydown', (event) => {
    if (!value || event.isComposing) return;
    if (event.key === 'Escape' && (!panel.hidden || request || debounce !== undefined || acceptExternal)) {
      event.preventDefault();
      dismiss();
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      select(rows[active].company.cin);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!rows.length && !panel.hidden) return;
      event.preventDefault();
      if (!rows.length) {
        if (external) {
          acceptExternal = true;
          if (externalResult) render(externalResult);
        } else if (!request && debounce === undefined) void search(value);
        return;
      }
      const next = event.key === 'ArrowDown' ? active + 1 : active < 0 ? rows.length - 1 : active - 1;
      setActive((next + rows.length) % rows.length);
    }
  });

  form.addEventListener('focusout', (event) => {
    if (event.relatedTarget instanceof Node && !form.contains(event.relatedTarget)) dismiss();
    if (event.target === input && active >= 0) {
      list.children[active].setAttribute('aria-selected', 'false');
      active = -1;
      input.removeAttribute('aria-activedescendant');
    }
  });
  document.addEventListener('click', (event) => {
    if (event.target instanceof Node && !form.contains(event.target)) dismiss();
  });

  return {
    show(query: string, result: SearchResponse['result']) {
      if (!external || query !== value) return;
      externalResult = result;
      if (acceptExternal) render(result);
    },
    update(enabled: boolean, query: string, shared = false) {
      dismiss();
      value = enabled ? query : '';
      external = shared;
      acceptExternal = shared && Boolean(value);
      externalResult = undefined;
      if (enabled) {
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-controls', list.id);
        input.setAttribute('aria-expanded', 'false');
      } else {
        for (const attribute of ['role', 'aria-autocomplete', 'aria-controls', 'aria-expanded']) input.removeAttribute(attribute);
      }
      if (value && !external) debounce = window.setTimeout(() => {
        debounce = undefined;
        void search(value);
      }, debounceDelay);
    },
  };
}
