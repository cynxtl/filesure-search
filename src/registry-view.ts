import { companyType, companyTypes } from './companies.ts';
import type { Company } from './companies.ts';
import type { FilterKey, FilterDiagnostics, FilteredSearchResult } from './filters.ts';
import type { NameMatch } from './search.ts';
import type { SearchPagination } from './search-api.ts';
import { filterLabels } from './filter-controls.ts';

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

function recoveryMessage(result: FilteredSearchResult, diagnostics: FilterDiagnostics): string {
  if (result.kind === 'cin-exact') return 'Your filters hide the exact CIN match.';

  const exact = diagnostics.hiddenByTier.exact ?? 0;
  const other = diagnostics.hiddenCount - exact;
  const otherLabel = result.kind === 'cin-suggestions' ? countLabel(other, 'possible CIN match') :
    result.kind === 'browse' ? countLabel(other, 'company', 'companies') :
      countLabel(other, exact ? 'other match' : diagnostics.kind === 'stronger-hidden' ? 'stronger match' : 'match');
  const exactLabel = countLabel(exact, 'exact match', 'exact matches');
  const hidden = exact ? (other ? `${exactLabel} and ${otherLabel}` : exactLabel) : otherLabel;
  return `Your filters hide ${hidden}.`;
}

export function createRegistryView(
  onClearFilters: (keys: FilterKey[]) => void,
  onPage: (page: number) => void,
  onSuggestion: (spelling: string) => void,
) {
  const title = document.querySelector<HTMLHeadingElement>('#results-title')!;
  const count = document.querySelector<HTMLParagraphElement>('#result-count')!;
  const announcement = document.querySelector<HTMLParagraphElement>('#announcement')!;
  const notice = document.querySelector<HTMLDivElement>('#filter-notice')!;
  const message = document.querySelector<HTMLDivElement>('#result-message')!;
  const feedback = document.querySelector<HTMLDivElement>('#request-feedback')!;
  const records = document.querySelector<HTMLUListElement>('#records')!;
  const template = document.querySelector<HTMLTemplateElement>('#record-template')!;
  const pages = document.querySelector<HTMLElement>('#pagination')!;
  let pendingAnnouncement: number | undefined;

  function announce(text: string) {
    window.clearTimeout(pendingAnnouncement);
    pendingAnnouncement = window.setTimeout(() => { announcement.textContent = text; }, 180);
  }

  function showMessage(heading: string, description?: string, container = message) {
    container.replaceChildren();
    const label = document.createElement('p');
    label.className = 'message-title';
    label.textContent = heading;
    container.append(label);
    if (description) {
      const detail = document.createElement('p');
      detail.textContent = description;
      container.append(detail);
    }
    container.hidden = false;
  }

  function clearFeedback() {
    feedback.hidden = true;
    feedback.replaceChildren();
    records.removeAttribute('aria-busy');
  }

  function reset() {
    window.clearTimeout(pendingAnnouncement);
    clearFeedback();
    title.textContent = 'Results';
    count.hidden = true;
    notice.hidden = true;
    notice.replaceChildren();
    message.hidden = true;
    records.hidden = true;
    pages.hidden = true;
    records.replaceChildren();
    pages.replaceChildren();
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
    fragment.querySelector('.company-type')!.textContent = companyTypes[companyType(company.cin)];
    fragment.querySelector('.company-capital')!.textContent = capitalFormat.format(company.paidUpCapitalInr);
    fragment.querySelector('.company-former')!.textContent = company.formerName ?? 'No former name recorded';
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

  function renderPage(result: FilteredSearchResult, pagination: SearchPagination) {
    const rows = resultRows(result);
    for (const row of rows) records.append(makeRow(row));
    records.hidden = !rows.length;

    const { page, pageSize, total, totalPages } = pagination;
    const totalLabel = countLabel(total, 'company', 'companies');
    const start = (page - 1) * pageSize + 1;
    const end = start + rows.length - 1;
    count.textContent = totalPages > 1 && rows.length ? 'Showing ' + start + '–' + end + ' of ' + totalLabel : totalLabel;
    count.hidden = false;
    if (totalPages <= 1) return;

    const visible = new Set([1, totalPages]);
    for (let number = Math.max(1, page - 1); number <= Math.min(totalPages, page + 1); number++) {
      visible.add(number);
    }
    let previous = 0;
    for (const number of [...visible].sort((left, right) => left - right)) {
      if (number - previous > 1) {
        const gap = document.createElement('span');
        gap.className = 'page-gap';
        gap.textContent = '…';
        gap.setAttribute('aria-hidden', 'true');
        pages.append(gap);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button page-button';
      button.textContent = String(number);
      button.setAttribute('aria-label', 'Page ' + number);
      if (number === page) button.setAttribute('aria-current', 'page');
      else button.addEventListener('click', () => onPage(number));
      pages.append(button);
      previous = number;
    }
    pages.hidden = false;
  }

  function render(result: FilteredSearchResult, pagination?: SearchPagination) {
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
      feedback = recoveryMessage(result, diagnostics);
      const label = document.createElement('p');
      label.textContent = feedback;
      const actions = document.createElement('div');
      actions.className = 'notice-actions';
      for (const recovery of diagnostics.recoveries) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button';
        const labels = recovery.clear.map((key) => filterLabels[key].toLowerCase());
        const clear = labels.length === 1 ? 'Clear ' + labels[0] + ' filter' :
          'Clear ' + labels.slice(0, -1).join(', ') + ' and ' + labels.at(-1);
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
          if (result.spellingSuggestion) {
            const spelling = result.spellingSuggestion;
            showMessage(feedback);
            const suggestion = document.createElement('button');
            suggestion.type = 'button';
            suggestion.className = 'button';
            suggestion.textContent = 'Search for “' + spelling + '”';
            suggestion.addEventListener('click', () => onSuggestion(spelling));
            message.append(suggestion);
            feedback += ' Suggested search: ' + spelling + '.';
          } else {
            showMessage(feedback, 'Try a shorter name, a former name, or a full CIN.');
          }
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
          title.textContent = 'Possible CIN matches';
          showMessage('No exact CIN match', result.suggestions.length
            ? 'Compare the full CINs below with the number you entered.'
            : 'Clear a filter above to see possible CIN matches.');
        } else {
          showMessage('No exact CIN match', 'Check the number or search by company name.');
        }
        break;
    }

    if (pagination) renderPage(result, pagination);
    const resultFeedback = result.kind === 'cin-exact' && result.company ? 'Exact CIN match.' : '';
    announce([count.textContent + '.', resultFeedback, feedback].filter(Boolean).join(' '));
  }

  return {
    render,
    prepareSearch: reset,
    clearFeedback,
    focusResults() { title.focus(); },
    loading(navigating = false) {
      const text = navigating ? 'Loading page…' : 'Searching companies…';
      records.setAttribute('aria-busy', 'true');
      message.hidden = true;
      showMessage(text, undefined, feedback);
      announce(text);
    },
    loadError(onRetry: () => void, focusRetry: boolean) {
      records.removeAttribute('aria-busy');
      showMessage('Search is temporarily unavailable', 'Your search can be retried.', feedback);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button';
      button.textContent = 'Retry search';
      button.addEventListener('click', () => {
        if (document.activeElement === button) title.focus({ preventScroll: true });
        onRetry();
      });
      feedback.append(button);
      if (focusRetry) button.focus();
      announce('Search is temporarily unavailable. Retry search.');
    },
  };
}
