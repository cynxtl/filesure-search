import { companyType, companyTypes } from './companies.ts';
import type { Company } from './companies.ts';
import type { FilterKey, FilterDiagnostics, FilteredSearchResult } from './filters.ts';
import type { NameMatch } from './search.ts';
import type { SearchPagination } from './search-api.ts';
import { filterLabels } from './filter-controls.ts';
import { legalSuffixMismatchNote, nameQueryGuidance } from './search-feedback.ts';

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

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function recoveryMessage(kind: FilteredSearchResult['kind'], diagnostics: FilterDiagnostics): string {
  if (kind === 'cin-exact') return 'Your filters hide the exact CIN match.';

  const exact = diagnostics.hiddenByTier.exact ?? 0;
  const other = diagnostics.hiddenCount - exact;
  const qualifier = kind === 'cin-suggestions' ? 'possible CIN ' :
    exact ? 'other ' : diagnostics.kind === 'stronger-hidden' ? 'stronger ' : '';
  const otherLabel = kind === 'browse' ? countLabel(other, 'company', 'companies') :
    countLabel(other, qualifier + 'match', qualifier + 'matches');
  const exactLabel = countLabel(exact, 'exact match', 'exact matches');
  const hidden = exact ? (other ? `${exactLabel} and ${otherLabel}` : exactLabel) : otherLabel;
  return `Your filters hide ${hidden}.`;
}

export function createRegistryView(
  onClearFilters: (keys: FilterKey[]) => void,
  onPage: (page: number) => void,
  onSuggestion: (spelling: string) => void,
) {
  const section = document.querySelector<HTMLElement>('.results-section')!;
  const title = document.querySelector<HTMLHeadingElement>('#results-title')!;
  const previous = document.querySelector<HTMLElement>('#results-update')!;
  const pageLoading = document.querySelector<HTMLElement>('#page-loading')!;
  const count = document.querySelector<HTMLParagraphElement>('#result-count')!;
  const announcement = document.querySelector<HTMLParagraphElement>('#announcement')!;
  const clipboardStatus = document.querySelector<HTMLParagraphElement>('#clipboard-status')!;
  const notice = document.querySelector<HTMLDivElement>('#filter-notice')!;
  const message = document.querySelector<HTMLDivElement>('#result-message')!;
  const feedback = document.querySelector<HTMLDivElement>('#request-feedback')!;
  const records = document.querySelector<HTMLUListElement>('#records')!;
  const template = document.querySelector<HTMLTemplateElement>('#record-template')!;
  const artTemplate = document.querySelector<HTMLTemplateElement>('#result-illustration')!;
  const tips = document.querySelector<HTMLDetailsElement>('#search-tips')!;
  const skeletons = document.querySelector<HTMLElement>('#result-skeletons')!;
  const skeletonTemplate = document.querySelector<HTMLTemplateElement>('#result-skeleton')!;
  const pages = document.querySelector<HTMLElement>('#pagination')!;
  let pendingAnnouncement: number | undefined;

  skeletons.append(skeletonTemplate.content.cloneNode(true), skeletonTemplate.content.cloneNode(true));
  const expandedTips = matchMedia('(min-width: 700px)');
  tips.open = expandedTips.matches;
  expandedTips.addEventListener('change', (event) => { tips.open = event.matches; });

  function illustration(icon: 'no-match' | 'filters' | 'retry') {
    const art = artTemplate.content.cloneNode(true) as DocumentFragment;
    art.querySelector('use')!.setAttribute('href', icon === 'filters' ? '#icon-funnel' : '#result-icon-' + icon);
    return art;
  }

  function announce(text: string) {
    window.clearTimeout(pendingAnnouncement);
    pendingAnnouncement = window.setTimeout(() => { announcement.textContent = text; }, 180);
  }

  function showMessage(
    variant: 'empty' | 'hint' | 'error',
    heading: string,
    description?: string,
    container = message,
  ) {
    container.dataset.state = variant;
    const body = document.createElement('div');
    const label = document.createElement('p');
    label.className = variant === 'hint' ? '' : 'message-title';
    label.textContent = heading;
    body.append(label);
    if (description) {
      const detail = document.createElement('p');
      detail.textContent = description;
      body.append(detail);
    }
    container.replaceChildren(body);
    if (variant !== 'hint') container.prepend(illustration(variant === 'empty' ? 'no-match' : 'retry'));
    container.hidden = false;
    return body;
  }

  function clearFeedback() {
    pageLoading.hidden = true;
    skeletons.hidden = true;
    feedback.hidden = true;
    feedback.replaceChildren();
    records.removeAttribute('aria-busy');
  }

  function resumeResults() {
    window.clearTimeout(pendingAnnouncement);
    clearFeedback();
    previous.hidden = true;
    pages.inert = notice.inert = false;
  }

  function showPrevious(updating: boolean) {
    if (records.hidden) return false;
    previous.hidden = false;
    previous.textContent = updating ? 'Updating search. Showing previous results.' : 'Showing previous results.';
    pages.inert = notice.inert = true;
    if (updating) records.setAttribute('aria-busy', 'true');
    else records.removeAttribute('aria-busy');
    return true;
  }

  function reset() {
    window.clearTimeout(pendingAnnouncement);
    announcement.textContent = '';
    section.hidden = false;
    resumeResults();
    title.textContent = 'Results';
    title.classList.remove('visually-hidden');
    count.hidden = true;
    notice.hidden = true;
    notice.replaceChildren();
    message.hidden = true;
    tips.hidden = true;
    records.hidden = true;
    pages.hidden = true;
    records.replaceChildren();
    pages.replaceChildren();
  }

  function makeRow({ company, match }: Row) {
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    fragment.querySelector('.company-name')!.textContent = company.name;
    fragment.querySelector('.company-cin')!.textContent = company.cin;
    const copy = fragment.querySelector<HTMLButtonElement>('.copy-cin')!;
    const copyLabel = copy.querySelector('span')!;
    copy.setAttribute('aria-label', 'Copy CIN ' + company.cin);
    let resetCopy: number | undefined;
    copy.addEventListener('click', async () => {
      window.clearTimeout(resetCopy);
      clipboardStatus.textContent = '';
      let copied = false;
      try {
        await navigator.clipboard.writeText(company.cin);
        copied = true;
      } catch {
        // The visible CIN remains selectable if clipboard access is unavailable.
      }
      if (!copy.isConnected) return;
      copyLabel.textContent = copied ? 'Copied' : 'Failed';
      clipboardStatus.textContent = copied ? 'CIN copied.' : 'Could not copy the CIN. Select the CIN to copy it manually.';
      resetCopy = window.setTimeout(() => { copyLabel.textContent = 'Copy'; }, 2500);
    });
    fragment.querySelector('.company-state')!.textContent = company.state;
    const status = fragment.querySelector<HTMLElement>('.company-status')!;
    status.dataset.status = company.status;
    status.textContent = company.status;

    const time = fragment.querySelector('time')!;
    time.dateTime = company.incorporated;
    time.textContent = dateFormat.format(new Date(company.incorporated));
    fragment.querySelector('.company-type')!.textContent = companyTypes[companyType(company.cin)];
    fragment.querySelector('.company-capital')!.textContent = capitalFormat.format(company.paidUpCapitalInr);
    if (company.formerName) {
      const former = fragment.querySelector<HTMLParagraphElement>('.company-former')!;
      const matchedFormer = match?.field === 'former';
      const label = matchedFormer ? 'Former name match' : 'Former name';
      const spelling = matchedFormer && match?.tier === 'fuzzy' ? ' (close spelling)' : '';
      former.textContent = label + ': ' + company.formerName + spelling;
      former.classList.toggle('matched-former', matchedFormer);
      former.hidden = false;
    }
    const suffixNote = legalSuffixMismatchNote(match);
    const close = match?.field === 'current' && match.tier === 'fuzzy';
    if (close || suffixNote) {
      const note = fragment.querySelector<HTMLParagraphElement>('.match-note')!;
      note.textContent = close ? (suffixNote ? 'Close name match. ' + suffixNote : 'Close name match') : suffixNote!;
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
    count.hidden = !total || result.kind === 'cin-exact';
    if (totalPages <= 1) return;

    const makePageButton = (number: number, label: string, text: string) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button page-button' + (text === '‹' || text === '›' ? ' page-step' : '');
      button.textContent = text;
      button.setAttribute('aria-label', label);
      button.disabled = number < 1 || number > totalPages || number === page;
      if (number === page) button.setAttribute('aria-current', 'page');
      if (!button.disabled) button.addEventListener('click', () => onPage(number));
      return button;
    };

    pages.append(makePageButton(page - 1, 'Previous page', '‹'));
    const firstPage = Math.max(1, Math.min(page - 1, totalPages - 2));
    for (let number = firstPage; number <= Math.min(totalPages, firstPage + 2); number++) {
      pages.append(makePageButton(number, 'Page ' + number, String(number)));
    }
    pages.append(makePageButton(page + 1, 'Next page', '›'));
    pages.hidden = false;
  }

  function render(result: FilteredSearchResult, pagination?: SearchPagination, query = '') {
    reset();

    if (result.kind === 'blank' || result.kind === 'too-long') {
      section.hidden = true;
      announcement.textContent = '';
      return;
    }

    const { diagnostics } = result;
    let feedback = '';
    if (diagnostics.recoveries.length) {
      feedback = recoveryMessage(result.kind, diagnostics);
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
      notice.dataset.state = diagnostics.kind;
      if (diagnostics.kind === 'all-hidden') {
        title.classList.add('visually-hidden');
        notice.append(illustration('filters'));
      }
      notice.append(label, actions);
      notice.hidden = false;
    }

    switch (result.kind) {
      case 'cin-exact':
        if (result.company) {
          title.textContent = 'Exact CIN match';
        }
        break;
      case 'cin-suggestions':
        feedback = ['No exact CIN match.', feedback].filter(Boolean).join(' ');
        if (diagnostics.totalCount) {
          title.textContent = 'Possible CIN matches';
          if (result.suggestions.length) {
            showMessage('hint', 'Compare these CINs with the number you entered.');
          }
        }
        break;
    }

    if (diagnostics.kind === 'no-candidates' && (result.kind === 'name' || result.kind === 'cin-suggestions')) {
      const heading = 'No companies match your search.';
      title.classList.add('visually-hidden');
      const body = showMessage('empty', heading, nameQueryGuidance(query) ?? 'Try a shorter company name, a former name or a full CIN.');
      tips.hidden = false;
      feedback = [feedback, heading].filter(Boolean).join(' ');
      if (result.kind === 'name' && result.spellingSuggestion) {
        const spelling = result.spellingSuggestion;
        const suggestion = document.createElement('button');
        suggestion.type = 'button';
        suggestion.className = 'button';
        suggestion.textContent = 'Search for “' + spelling + '”';
        suggestion.addEventListener('click', () => onSuggestion(spelling));
        body.append(suggestion);
        feedback += ' Try searching for ' + spelling + '.';
      }
    }

    if (pagination) renderPage(result, pagination);
    const resultFeedback = result.kind === 'cin-exact' && result.company ? 'Exact CIN match.' : '';
    const countFeedback = pagination && !count.hidden ? count.textContent + '.' : '';
    announce([countFeedback, resultFeedback, feedback].filter(Boolean).join(' '));
  }

  return {
    render,
    prepareSearch() {
      clearFeedback();
      if (showPrevious(true)) return;
      reset();
      title.classList.add('visually-hidden');
    },
    pauseSearch() {
      clearFeedback();
      window.clearTimeout(pendingAnnouncement);
      if (showPrevious(false)) announce('Showing previous results.');
      else render({ kind: 'blank' });
    },
    resumeResults,
    revealResults(restoreFocus: boolean) {
      if (restoreFocus) title.focus({ preventScroll: true });
      const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      section.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'instant' : 'smooth' });
    },
    loading(navigating = false, announceChange = true) {
      if (!announceChange) {
        window.clearTimeout(pendingAnnouncement);
        announcement.textContent = '';
        clearFeedback();
      }
      section.hidden = false;
      const text = navigating ? 'Loading page…' : previous.hidden ? 'Searching companies…' : previous.textContent!;
      records.setAttribute('aria-busy', 'true');
      message.hidden = true;
      if (navigating) pageLoading.hidden = false;
      else if (previous.hidden && announceChange) skeletons.hidden = false;
      if (announceChange) announce(text);
    },
    loadError(onRetry: () => void, focusRetry: boolean) {
      section.hidden = false;
      clearFeedback();
      if (records.hidden) title.classList.add('visually-hidden');
      else if (!previous.hidden) showPrevious(false);
      const body = showMessage('error', 'Search is temporarily unavailable.', undefined, feedback);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button';
      button.textContent = 'Retry';
      button.addEventListener('click', () => {
        if (document.activeElement === button) title.focus({ preventScroll: true });
        onRetry();
      });
      body.append(button);
      if (focusRetry) button.focus();
      announce('Search is temporarily unavailable. Use Retry to try again.');
    },
  };
}
