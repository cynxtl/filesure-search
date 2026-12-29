import type { Company } from './companies.ts';
import type { CompanyFilters, FilterDiagnostics, FilteredSearchResult } from './filters.ts';
import type { NameMatch } from './search.ts';
import type { SearchPagination } from './search-api.ts';

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const capitalFormat = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0,
});

interface Row {
  company: Company;
  match?: NameMatch;
}

function countLabel(count: number, singular: string, plural = singular + 's'): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function recoveryMessage(result: FilteredSearchResult, diagnostics: FilterDiagnostics, filters: CompanyFilters): string {
  if (result.kind === 'cin-exact') return 'Your filters hide the exact CIN match.';

  const exact = diagnostics.hiddenByTier.exact ?? 0;
  const other = diagnostics.hiddenCount - exact;
  const otherLabel = result.kind === 'cin-suggestions' ? countLabel(other, 'possible CIN match') :
    result.kind === 'browse' ? countLabel(other, 'company', 'companies') :
      countLabel(other, exact ? 'other match' : diagnostics.kind === 'stronger-hidden' ? 'stronger match' : 'match');
  const exactLabel = countLabel(exact, 'exact match', 'exact matches');
  const hidden = exact ? (other ? `${exactLabel} and ${otherLabel}` : exactLabel) : otherLabel;
  const [only] = diagnostics.recoveries;
  if (diagnostics.recoveries.length === 1 && only.clear.length === 1) {
    const key = only.clear[0];
    const value = filters[key];
    const state = key === 'status' && filters.state ? ` in ${filters.state}` : '';
    return `The ${value} ${key} filter hides ${hidden}${state}.`;
  }
  return `Your filters hide ${hidden}.`;
}

export function createRegistryView(
  onClearFilters: (keys: (keyof CompanyFilters)[]) => void,
  onLoadMore: () => void,
) {
  const title = document.querySelector<HTMLHeadingElement>('#results-title')!;
  const count = document.querySelector<HTMLParagraphElement>('#result-count')!;
  const announcement = document.querySelector<HTMLParagraphElement>('#announcement')!;
  const notice = document.querySelector<HTMLDivElement>('#filter-notice')!;
  const message = document.querySelector<HTMLDivElement>('#result-message')!;
  const register = document.querySelector<HTMLDivElement>('#register')!;
  const records = document.querySelector<HTMLUListElement>('#records')!;
  const template = document.querySelector<HTMLTemplateElement>('#record-template')!;
  const more = document.querySelector<HTMLDivElement>('#more-controls')!;
  const loadMore = document.querySelector<HTMLButtonElement>('#load-more')!;
  const suggestionsTitle = 'Possible CIN matches';

  let pendingAnnouncement: number | undefined;

  function announce(text: string) {
    window.clearTimeout(pendingAnnouncement);
    // Keep the results immediate while limiting feedback during rapid typing.
    pendingAnnouncement = window.setTimeout(() => { announcement.textContent = text; }, 180);
  }

  function showMessage(heading: string, description?: string) {
    message.replaceChildren();
    const label = document.createElement('p');
    label.className = 'message-title';
    label.textContent = heading;
    message.append(label);
    if (description) {
      const detail = document.createElement('p');
      detail.textContent = description;
      message.append(detail);
    }
    message.hidden = false;
  }

  function reset() {
    title.textContent = 'Results';
    count.hidden = true;
    notice.hidden = true;
    notice.replaceChildren();
    message.hidden = true;
    register.hidden = true;
    more.hidden = true;
    records.replaceChildren();
  }

  function makeRow({ company, match }: Row) {
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    fragment.querySelector('.company-name')!.textContent = company.name;
    fragment.querySelector('.company-cin')!.textContent = company.cin;
    fragment.querySelector('.company-state')!.textContent = company.state;
    const status = fragment.querySelector<HTMLElement>('.company-status')!;
    status.dataset.status = company.status;
    status.textContent = company.status;

    const time = fragment.querySelector('time')!;
    time.dateTime = company.incorporated;
    time.textContent = dateFormat.format(new Date(company.incorporated));
    fragment.querySelector('.record-details dd')!.textContent = capitalFormat.format(company.paidUpCapitalInr);
    fragment.querySelector('summary')!.setAttribute('aria-label', `Details for ${company.name}, ${company.cin}`);

    if (match?.field === 'former' || match?.tier === 'fuzzy') {
      const note = fragment.querySelector<HTMLParagraphElement>('.match-note')!;
      note.textContent = match.field === 'former'
        ? `Former name match: ${match.matchedName}${match.tier === 'fuzzy' ? ' (close spelling)' : ''}`
        : 'Close name match';
      note.hidden = false;
    }
    return fragment;
  }

  function resultRows(result: FilteredSearchResult): Row[] {
    switch (result.kind) {
      case 'name': return result.matches.map((match) => ({ company: match.company, match }));
      case 'browse': return result.companies.map((company) => ({ company }));
      case 'cin-exact': return result.company ? [{ company: result.company }] : [];
      case 'cin-suggestions': return result.suggestions.map((company) => ({ company }));
      default: return [];
    }
  }

  function appendResults(result: FilteredSearchResult, pagination: SearchPagination, focusNewRow = true) {
    if (focusNewRow) {
      message.hidden = true;
      if (result.kind === 'cin-suggestions' && result.suggestions.length) {
        showMessage('No exact CIN match', 'Compare the full CINs below with the number you entered.');
      }
    }
    const start = records.children.length;
    const page = document.createDocumentFragment();
    for (const row of resultRows(result)) page.append(makeRow(row));
    records.append(page);
    const shown = records.children.length;
    const total = countLabel(pagination.total, 'company', 'companies');
    count.textContent = shown < pagination.total ? `Showing ${shown} of ${total}` : total;
    count.hidden = false;
    register.hidden = !shown;
    more.hidden = pagination.page >= pagination.totalPages;

    if (focusNewRow) {
      records.children[start]?.querySelector<HTMLElement>('.company-name')?.focus();
      announce(`Showing ${shown} of ${total}.`);
    }
  }

  loadMore.addEventListener('click', onLoadMore);

  function render(result: FilteredSearchResult, filters: CompanyFilters, pagination?: SearchPagination) {
    reset();

    if (result.kind === 'blank') {
      showMessage('Search for a company', 'Enter a registered name, former name, or CIN above.');
      announce('Ready to search.');
      return;
    }
    if (result.kind === 'too-long') {
      showMessage('Shorten your search', `Enter up to ${result.maxLength} characters.`);
      announce(`Shorten your search to ${result.maxLength} characters.`);
      return;
    }

    const { diagnostics } = result;
    let feedback = '';
    if (diagnostics.recoveries.length) {
      feedback = recoveryMessage(result, diagnostics, filters);
      const label = document.createElement('p');
      label.textContent = feedback;
      const actions = document.createElement('div');
      actions.className = 'notice-actions';
      for (const recovery of diagnostics.recoveries) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button';
        const clear = recovery.clear.length === 2 ? 'Clear both filters' : `Clear ${recovery.clear[0]} filter`;
        button.textContent = diagnostics.recoveries.length === 1 ? clear : `${clear} (${recovery.count})`;
        button.addEventListener('click', () => onClearFilters(recovery.clear));
        actions.append(button);
      }
      notice.append(label, actions);
      notice.hidden = false;
    }

    switch (result.kind) {
      case 'name':
        if (diagnostics.kind === 'no-candidates') {
          feedback = 'No companies match your search.';
          showMessage(feedback, 'Try a shorter name, a former name, or a full CIN.');
        }
        break;
      case 'cin-exact':
        if (result.company) {
          title.textContent = 'Exact CIN match';
        }
        break;
      case 'cin-suggestions':
        feedback = ['No exact CIN match.', feedback].filter(Boolean).join(' ');
        if (diagnostics.totalCount) {
          title.textContent = suggestionsTitle;
          showMessage('No exact CIN match', result.suggestions.length
            ? 'Compare the full CINs below with the number you entered.'
            : 'Clear a filter above to see possible CIN matches.');
        } else {
          showMessage('No exact CIN match', 'Check the number or search by company name.');
        }
        break;
    }

    if (pagination) appendResults(result, pagination, false);
    const resultFeedback = result.kind === 'cin-exact' && result.company ? 'Exact CIN match.' : '';
    announce([count.textContent + '.', resultFeedback, feedback].filter(Boolean).join(' '));
  }

  return {
    render,
    appendResults,
    pageError() {
      showMessage('More companies could not be loaded', 'Try Load more again.');
      announce('More companies could not be loaded.');
    },
    loading() {
      reset();
      showMessage('Loading companies…');
      announce('Loading companies.');
    },
    loadError(onRetry: () => void, focusRetry: boolean) {
      showMessage('Companies could not be loaded', 'Try loading the register again.');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button';
      button.textContent = 'Retry loading companies';
      button.addEventListener('click', onRetry);
      message.append(button);
      if (focusRetry) button.focus();
      announce('Companies could not be loaded. Retry loading companies.');
    },
  };
}
