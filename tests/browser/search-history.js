async (page) => {
  const origin = new URL(page.url()).origin;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };

  for (const width of [1440, 390]) {
    const mobile = width === 390;
    const context = await page.context().browser().newContext({
      viewport: { width, height: 900 }, hasTouch: mobile, isMobile: mobile,
    });
    const tab = await context.newPage();
    tab.setDefaultTimeout(8000);
    const requests = [];
    const errors = [];
    tab.on('pageerror', (error) => errors.push(error.message));
    tab.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/search') requests.push(url.searchParams);
    });
    const query = tab.locator('#query');
    const suggestions = tab.locator('#company-suggestions');
    const submit = tab.locator('#submit-search');
    const count = tab.locator('#result-count');
    const shownPage = (n) => tab.locator('#pagination [aria-current=page]').filter({ hasText: String(n) });
    const params = () => new URL(tab.url()).searchParams;
    const waitCount = (label) => count.getByText(label, { exact: true }).waitFor();
    const checkOverlay = async () => {
      const [bar, dropdown] = await tab.evaluate(() => ['.search-controls', '#company-suggestions'].map(
        (selector) => document.querySelector(selector).getBoundingClientRect().toJSON(),
      ));
      assert(Math.abs(bar.left - dropdown.left) < 1 && Math.abs(bar.right - dropdown.right) < 1 &&
        dropdown.top >= bar.bottom, width + 'px dropdown does not span the unified bar');
    };

    await tab.goto(origin);
    const disabledStyle = await submit.evaluate((button) => ({
      height: button.offsetHeight, width: button.offsetWidth, background: getComputedStyle(button).backgroundColor,
    }));
    assert(await submit.isDisabled(), 'Blank search should be disabled');
    const examples = await tab.locator('#landing-examples').boundingBox();
    await query.fill('Manthan');
    await tab.getByRole('option').first().waitFor();
    await checkOverlay();
    assert((await tab.locator('#landing-examples').boundingBox()).y === examples.y, 'Suggestions moved the examples');
    const enabled = await submit.evaluate((button) => ({
      height: button.offsetHeight, width: button.offsetWidth, background: getComputedStyle(button).backgroundColor,
    }));
    assert(disabledStyle.height === enabled.height && disabledStyle.width === enabled.width &&
      disabledStyle.background !== enabled.background, 'Disabled Search changed size or was indistinguishable');
    assert(!params().has('q'), 'Typing wrote to browser history');
    await query.press('ArrowDown');
    assert(await query.getAttribute('aria-activedescendant'), 'Keyboard could not select a suggestion');
    await query.press('Escape');
    await suggestions.waitFor({ state: 'hidden' });
    await query.press('ArrowDown');
    await suggestions.waitFor();
    await tab.locator('.landing-title').click();
    await suggestions.waitFor({ state: 'hidden' });

    await submit.click();
    await shownPage(1).waitFor();
    assert(params().get('q') === 'Manthan', 'Submitted query is missing from URL');
    await tab.getByRole('button', { name: 'Page 2', exact: true }).click();
    await shownPage(2).waitFor();
    assert(params().get('page') === '2', 'Pagination did not update the URL');

    await tab.locator('#toggle-status').click();
    const active = tab.locator('#status-options').getByRole('checkbox', { name: /^Active/ });
    await active.check();
    if (mobile) await tab.getByRole('button', { name: 'Apply filters' }).tap();
    await waitCount('18 companies');
    assert(params().get('status') === 'Active' && !params().has('page'), 'Filter did not reset the page in the URL');
    const shared = tab.url();
    const priorRequests = requests.length;
    await tab.reload();
    await waitCount('18 companies');
    assert(await tab.getByRole('button', { name: 'Remove Status: Active filter' }).isVisible(), 'Refresh lost applied filters');
    assert(requests.slice(priorRequests).filter((request) => request.has('q')).length === 1, 'Refresh duplicated the search request');

    const guest = await context.newPage();
    await guest.goto(shared.replace('status=Active', 'status=Active&state=Unknown'));
    await guest.getByText('18 companies', { exact: true }).waitFor();
    assert(await guest.locator('#query').inputValue() === 'Manthan' &&
      !new URL(guest.url()).searchParams.has('state'), 'Shared URL did not restore or sanitize filters');
    await guest.close();

    await tab.goBack();
    await shownPage(2).waitFor();
    assert(params().get('page') === '2' && !params().has('status'), 'Back did not restore the previous page');
    await tab.goForward();
    await waitCount('18 companies');
    assert(params().get('status') === 'Active', 'Forward did not restore the filter');

    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    await tab.route((url) => url.pathname === '/api/search' && url.searchParams.get('q') === 'Everline Fods',
      async (route) => { await pending; await route.continue(); }, { times: 1 });
    await query.fill('Everline Fods');
    await tab.getByText('Updating search. Showing previous results.', { exact: true }).waitFor();
    assert(await count.innerText() === '18 companies' && params().get('q') === 'Manthan', 'Live edit replaced the count or committed the URL early');
    release();
    await tab.getByRole('option').getByText('Former name match: Everline Foods Pvt Ltd', { exact: true }).waitFor();
    await checkOverlay();
    assert(requests.filter((request) => request.get('q') === 'Everline Fods').length === 1, 'Live results and autocomplete duplicated the request');
    await query.press('Escape');
    await suggestions.waitFor({ state: 'hidden' });
    await submit.click();
    assert(params().get('q') === 'Everline Fods' && params().get('status') === 'Active', 'Submit lost the edited query or filter');
    assert(requests.filter((request) => request.get('q') === 'Everline Fods').length === 1, 'Submitting already rendered results duplicated the request');
    await tab.getByRole('link', { name: 'FileSure home' }).click();
    await tab.locator('#landing-intro').waitFor();
    assert(!params().has('q') && !params().has('status') && !params().has('page') &&
      await query.inputValue() === '' && !await tab.locator('.results-section').isVisible(), 'Home did not reset the search');
    await tab.goBack();
    await tab.locator('#records').getByText('Former name match: Everline Foods Pvt Ltd (close spelling)').waitFor();
    assert(params().get('q') === 'Everline Fods', 'Back from home lost the committed search');
    if (!mobile) {
      // Deliberately let an older response resolve after its AbortSignal was cancelled.
      await tab.evaluate(() => {
        const originalFetch = window.fetch;
        window.fetch = async (input, init) => {
          const url = new URL(String(input), location.href);
          if (url.pathname !== '/api/search' || url.searchParams.get('q') !== 'Kaveriya Trading') {
            return originalFetch(input, init);
          }
          const response = await originalFetch(input, { ...init, signal: undefined });
          document.documentElement.dataset.staleSearch = 'held';
          await new Promise((resolve) => window.addEventListener('release-stale-search', resolve, { once: true }));
          return response;
        };
      });
      await query.fill('Kaveriya Trading');
      await tab.locator('html[data-stale-search=held]').waitFor({ state: 'attached' });
      await query.fill('Everline Fods');
      await tab.evaluate(async () => {
        window.dispatchEvent(new Event('release-stale-search'));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      assert(await tab.locator('#records').getByText('Former name match: Everline Foods Pvt Ltd (close spelling)').isVisible(),
        'An obsolete response replaced the restored search');
    }
    assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The layout overflows');
    assert(errors.length === 0, errors.join(', '));
    await context.close();
  }
  return 'Search history, refresh, shared URLs, autocomplete, retained results, and Home passed at 1440 and 390 px.';
}
