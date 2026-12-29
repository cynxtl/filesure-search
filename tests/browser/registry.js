async (page) => {
  const url = page.url();
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const attach = (target) => ({
    query: target.getByRole('searchbox'),
    filterButton: target.getByRole('button', { name: 'Filters', exact: true }),
    state: target.locator('#state-options label').filter({ hasText: /^Maharashtra/ }).locator('input'),
    status: target.locator('#status-options').getByRole('checkbox', { name: /^Active/ }),
    records: target.locator('#records .record'),
    cins: () => target.locator('#records .company-cin').allTextContents(),
    count: (text) => target.getByText(text, { exact: true }).first().waitFor(),
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  const desktop = attach(page);
  await page.getByText('Search for a company', { exact: true }).waitFor();
  assert(await desktop.filterButton.isDisabled(), 'Blank filters are enabled');
  await desktop.query.fill('x'.repeat(161));
  await page.getByText('Search is too long').waitFor();
  assert(await desktop.query.getAttribute('aria-invalid') === 'true' && await desktop.filterButton.isDisabled(), 'Long search is not invalid');
  await desktop.query.fill('...');
  assert(await desktop.filterButton.isDisabled(), 'Punctuation enables filters');

  await desktop.query.fill('Kaveriya Trading Private Limited');
  await desktop.count('6 companies');
  assert(await desktop.filterButton.isEnabled(), 'Valid search did not enable filters');
  const duplicates = desktop.records.filter({ has: page.getByRole('heading', { name: 'Kaveriya Trading Private Limited', exact: true }) });
  assert(await duplicates.count() > 1, 'Duplicate names were collapsed');
  assert(new Set(await desktop.cins()).size === await desktop.records.count(), 'Rows do not have distinct CINs');
  const first = duplicates.nth(0);
  const cin = await first.locator('.company-cin').innerText();
  assert(!await desktop.records.locator('details, summary').count(), 'Cards still have a disclosure');
  await first.getByText('Paid-up capital').waitFor();
  await first.getByText('Private limited', { exact: true }).waitFor();
  assert(!await first.locator('.company-former').isVisible(), 'Card without a former name reserves space for it');
  const normalBorder = await first.evaluate((element) => getComputedStyle(element).borderTopColor);
  await first.hover();
  assert(await first.evaluate((element) => getComputedStyle(element).borderTopColor) !== normalBorder, 'Desktop card hover is missing');
  await desktop.records.getByText('Former name: Rangoliya Steels Pvt Ltd', { exact: true }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'output/playwright/v2-review-desktop.png' });

  await desktop.filterButton.click();
  await desktop.state.check();
  await desktop.count('2 companies');
  await desktop.status.check();
  await page.getByRole('button', { name: 'Clear status filter (2)' }).click();
  await desktop.count('2 companies');
  assert(await desktop.state.isChecked(), 'Recovery cleared the wrong filter');

  await page.getByRole('button', { name: 'Clear search' }).click();
  assert(await desktop.filterButton.isDisabled() && !await desktop.state.isChecked(), 'Clearing search did not reset filters');
  const typed = [];
  const trackTyping = (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/search') typed.push(url.searchParams.get('q'));
  };
  page.on('request', trackTyping);
  await desktop.query.evaluate((element) => {
    for (const value of ['Ma', 'Manthan A', 'Manthan Argo']) {
      element.value = value;
      element.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }
  });
  await desktop.count('3 companies');
  page.off('request', trackTyping);
  assert(typed.join(',') === 'Manthan Argo', 'Typing issued requests for intermediate edits');
  await page.getByText('Close name match', { exact: true }).first().waitFor();

  await desktop.filterButton.click();
  await page.getByLabel('Maximum').fill('0');
  await page.getByRole('button', { name: 'Apply ranges' }).click();
  await page.locator('#filter-notice').getByText('Your filters hide 3 matches.', { exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: /Your filters hide 3 matches\./ }).waitFor();
  await page.getByRole('button', { name: /Remove Paid-up capital/ }).click();
  await desktop.count('3 companies');
  await desktop.filterButton.click();

  await desktop.query.fill('xmantha');
  await page.getByRole('button', { name: 'Search for “manthan”' }).click();
  await desktop.count('Showing 1–20 of 33 companies');
  assert(await desktop.query.inputValue() === 'manthan', 'Spelling action did not replace the query');
  assert(await desktop.query.evaluate((element) => document.activeElement === element), 'Spelling action lost search focus');
  const firstPage = await desktop.cins();
  await page.getByRole('button', { name: 'Page 2' }).press('Enter');
  await desktop.count('Showing 21–33 of 33 companies');
  const secondPage = await desktop.cins();
  assert(firstPage.length === 20 && secondPage.length === 13 && new Set([...firstPage, ...secondPage]).size === 33, 'Page results overlap');
  assert(await page.getByRole('button', { name: 'Page 2' }).getAttribute('aria-current') === 'page', 'Current page is not exposed');
  assert(await page.locator('#results-title').evaluate((element) => document.activeElement === element), 'Explicit navigation did not focus results');
  await page.getByRole('status').filter({ hasText: 'Showing 21–33 of 33 companies' }).waitFor();

  await desktop.filterButton.click();
  const publicType = page.locator('#type-options').getByRole('checkbox', { name: /^Public limited/ });
  await page.locator('#type-options').getByText('3', { exact: true }).waitFor();
  await page.screenshot({ path: 'output/playwright/v2-facets-desktop.png' });
  await publicType.check();
  await desktop.count('3 companies');
  await page.locator('#type-options').getByText('30', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Remove Company type: Public limited filter' }).click();
  await desktop.count('Showing 1–20 of 33 companies');
  await page.getByLabel('Sort by').selectOption('name-desc');
  await desktop.count('Showing 1–20 of 33 companies');
  const names = await desktop.records.locator('.company-name').allTextContents();
  assert(names.every((name, i) => !i || names[i - 1].toLowerCase() >= name.toLowerCase()), 'Name order does not descend');
  await page.getByLabel('Minimum').fill('20000000');
  await page.getByLabel('Maximum').fill('10000000');
  await page.getByRole('button', { name: 'Apply ranges' }).click();
  await page.getByRole('alert').filter({ hasText: 'Maximum paid-up capital' }).waitFor();
  await page.getByLabel('Maximum').fill('');
  await page.getByRole('button', { name: 'Apply ranges' }).click();
  await page.getByRole('button', { name: /Remove Paid-up capital/ }).waitFor();
  await page.getByRole('button', { name: /Remove Paid-up capital/ }).click();
  await desktop.count('Showing 1–20 of 33 companies');
  await page.getByLabel('Sort by').selectOption('relevance');
  await desktop.filterButton.click();

  await desktop.query.fill('Everline Foods Pvt Ltd');
  await page.getByText('Former name match: Everline Foods Pvt Ltd', { exact: true }).waitFor();
  await desktop.query.fill('Everline Fods');
  const formerMatch = desktop.records.filter({ has: page.getByText('Former name match: Everline Foods Pvt Ltd (close spelling)', { exact: true }) });
  await formerMatch.first().waitFor();
  assert(await formerMatch.first().getByText(/Everline Foods Pvt Ltd/).count() === 1, 'Former name is repeated');
  assert(await formerMatch.first().locator('.company-cin + .company-former').isVisible(), 'Former name is not directly below the CIN');
  await desktop.query.fill(cin);
  await page.getByRole('heading', { name: 'Exact CIN match' }).waitFor();
  await desktop.filterButton.click();
  await page.locator('#state-options').getByRole('checkbox', { name: /^Delhi/ }).check();
  await page.getByText('Your filters hide the exact CIN match.', { exact: true }).first().waitFor();
  assert(!await page.getByRole('heading', { name: 'Possible CIN matches' }).count(), 'Hidden exact CIN became a suggestion');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await desktop.query.fill(cin.slice(0, -1));
  await page.getByRole('heading', { name: 'Possible CIN matches' }).waitFor();
  assert((await desktop.cins()).includes(cin), 'Near CIN did not suggest the expected company');
  await desktop.query.fill('qzxv unrelated zz');
  await page.getByText('No companies match your search.', { exact: true }).first().waitFor();
  assert(errors.length === 0, 'Live desktop flow logged browser errors: ' + errors.join('; '));

  const mobileContext = await page.context().browser().newContext({
    viewport: { width: 320, height: 850 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
  });
  try {
    const mobilePage = await mobileContext.newPage();
    mobilePage.on('pageerror', (error) => errors.push(error.message));
    await mobilePage.goto(url);
    const mobile = attach(mobilePage);
    await mobilePage.getByText('Search for a company', { exact: true }).waitFor();
    assert(await mobile.filterButton.isDisabled(), 'Blank mobile query enables filters');
    await mobile.query.fill('Kaveriya Trading Private Limited');
    await mobile.count('6 companies');
    assert(!await mobile.records.locator('details, summary').count(), 'Mobile cards still have a disclosure');
    await mobile.records.nth(0).getByText('Paid-up capital').waitFor();
    assert(await mobilePage.evaluate(() => innerWidth === 320 && document.documentElement.scrollWidth === 320), '320px cards overflow the viewport');
    await mobilePage.evaluate(() => window.scrollTo(0, 0));
    await mobile.filterButton.tap();
    assert(await mobilePage.evaluate(() => innerWidth === 320 && document.documentElement.scrollWidth === 320), 'Open filters overflow 320px');
    await mobile.state.check();
    await mobile.status.check();
    await mobilePage.getByRole('button', { name: 'Clear status filter (2)' }).tap();
    await mobile.count('2 companies');
    await mobilePage.getByRole('button', { name: 'Remove State: Maharashtra filter' }).tap();
    await mobile.count('6 companies');
    await mobilePage.getByRole('button', { name: 'Clear search' }).tap();
    await mobile.query.fill('xmantha');
    await mobilePage.getByRole('button', { name: /Search for/ }).tap();
    await mobile.count('Showing 1–20 of 33 companies');
    await mobilePage.getByRole('button', { name: 'Page 2' }).tap();
    await mobile.count('Showing 21–33 of 33 companies');
    assert(await mobilePage.evaluate(() => innerWidth === 320 && document.documentElement.scrollWidth === 320), '320px pagination overflows');
    await mobile.query.fill('Manthan Argo');
    await mobile.count('3 companies');
    await mobile.query.fill('Everline Fods');
    await mobilePage.getByText('Former name match: Everline Foods Pvt Ltd (close spelling)', { exact: true }).waitFor();
    assert(await mobile.records.locator('.company-cin + .company-former').first().isVisible(), 'Former name is not directly below the mobile CIN');
    await mobilePage.evaluate(() => window.scrollTo(0, 0));
    await mobilePage.screenshot({ path: 'output/playwright/v2-review-mobile.png' });
    await mobile.query.fill(cin);
    await mobilePage.getByRole('heading', { name: 'Exact CIN match' }).waitFor();
    await mobile.query.fill(cin.slice(0, -1));
    await mobilePage.getByRole('heading', { name: 'Possible CIN matches' }).waitFor();
    await mobile.query.fill('qzxv unrelated zz');
    await mobilePage.getByText('No companies match your search.', { exact: true }).first().waitFor();
    assert(errors.length === 0, 'Live browser flow logged errors: ' + errors.join('; '));
  } finally {
    await mobileContext.close();
  }

  // Keep a real response pending even after the browser's AbortController fires.
  await page.addInitScript(() => {
    const fetchNormally = window.fetch;
    window.fetch = async (input, init) => {
      const endpoint = new URL(String(input), location.href);
      if (endpoint.searchParams.get('q') !== 'Manthan') return fetchNormally(input, init);
      const response = await fetchNormally(input, { ...init, signal: undefined });
      if (endpoint.searchParams.get('page') !== '1') return response;
      document.documentElement.dataset.oldResponse = 'pending';
      await new Promise((resolve) => window.addEventListener('release-old-response', resolve, { once: true }));
      document.documentElement.dataset.oldResponse = 'released';
      return response;
    };
  });
  await page.reload();
  await page.getByText('Search for a company', { exact: true }).waitFor();
  await desktop.query.fill('Manthan');
  await page.locator('html[data-old-response="pending"]').waitFor({ state: 'attached' });
  await page.getByText('Searching companies…', { exact: true }).first().waitFor();
  await desktop.query.fill('Everline Fods');
  await page.getByText(/Former name match:.*close spelling/).first().waitFor();
  await page.evaluate(() => dispatchEvent(new Event('release-old-response')));
  await page.locator('html[data-old-response="released"]').waitFor({ state: 'attached' });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await page.getByText(/Former name match:.*close spelling/).first().isVisible(), 'Old response overwrote the current results');

  await page.reload();
  await page.getByText('Search for a company', { exact: true }).waitFor();
  await desktop.query.fill('Manthan');
  await page.locator('html[data-old-response="pending"]').waitFor({ state: 'attached' });
  await page.evaluate(() => dispatchEvent(new Event('release-old-response')));
  await desktop.count('Showing 1–20 of 33 companies');
  await page.route(/\/api\/search\?.*page=2/, (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }), { times: 1 });
  await page.getByRole('button', { name: 'Page 2' }).click();
  await page.getByText('Search is temporarily unavailable', { exact: true }).waitFor();
  assert((await desktop.cins()).length === 20, 'Page failure erased the current results');
  await page.getByRole('button', { name: 'Retry search' }).click();
  await desktop.count('Showing 21–33 of 33 companies');
  return 'Desktop and 320px touch checks passed, including stale-response isolation and same-page retry.';
}
