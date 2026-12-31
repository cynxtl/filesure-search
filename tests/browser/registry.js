async (page) => {
  const url = page.url();
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const attach = (target) => ({
    query: target.locator('#query'),
    filterButton: target.locator('#toggle-state'),
    statusButton: target.locator('#toggle-status'),
    state: target.locator('#state-options label').filter({ hasText: /^Maharashtra/ }).locator('input'),
    status: target.locator('#status-options').getByRole('checkbox', { name: /^Active/ }),
    records: target.locator('#records .record'),
    cins: () => target.locator('#records .company-cin').allTextContents(),
    count: (text) => target.getByText(text, { exact: true }).first().waitFor(),
  });
  const landingLayout = (target) => target.evaluate(() =>
    ['.landing-title', '.search-field', '#landing-examples', '#hero-art'].map((selector) => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return [x + window.scrollX, y + window.scrollY, width, height];
    }));

  async function checkDropdown(target, baseline) {
    const [field, dropdown, button] = await target.evaluate(() =>
      ['.search-field', '#company-suggestions', '#submit-search'].map((selector) =>
        document.querySelector(selector).getBoundingClientRect().toJSON()));
    const aligned = Math.abs(dropdown.left - field.left) < 1 && Math.abs(dropdown.width - field.width) < 1;
    const stacked = button.top >= field.bottom;
    assert(aligned && (stacked || dropdown.right < button.left), 'Dropdown does not match the input width');
    const anchor = stacked ? button : field;
    assert(dropdown.top >= anchor.bottom && dropdown.top - anchor.bottom <= 8, 'Dropdown is not below the active controls');
    assert(JSON.stringify(await landingLayout(target)) === JSON.stringify(baseline), 'Opening suggestions shifted the landing layout');
  }

  const errors = [];
  const watchFilters = (target) => target.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/search') {
      const hidden = [...url.searchParams.keys()].filter((key) => !['q', 'page', 'state', 'status'].includes(key));
      if (hidden.length) errors.push('Hidden filter sent: ' + hidden.join(', '));
    }
  });
  watchFilters(page);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  const desktop = attach(page);
  assert(await desktop.filterButton.isDisabled() && await desktop.statusButton.isDisabled(), 'Blank filters are enabled');
  assert(!await page.getByRole('heading', { name: 'Results' }).isVisible(), 'Blank search shows results');
  assert(await desktop.query.getAttribute('placeholder') === 'Company name or CIN'
    && await page.getByLabel('Company name or CIN', { exact: true }).count() === 1,
    'Search is missing its placeholder or accessible field label');
  assert((await page.locator('#landing-examples button').allTextContents()).map((label) => label.trim()).join()
    === 'Manthan Agro,Everline Foods', 'Unexpected example pills');
  const landingHeadline = page.getByRole('heading', { name: 'Find the right company. Not just the right name.' });
  const artwork = page.locator('#hero-art');
  await landingHeadline.waitFor();
  await artwork.waitFor();
  assert(!await desktop.filterButton.isVisible(), 'Landing shows a filter toolbar');
  assert(await page.locator('#directory-strip li').count() === 3
    && await page.locator('#directory-strip').isVisible() && await page.locator('#landing-backdrop').isVisible(),
    'Landing is missing the directory information or backdrop');
    assert(!await page.locator('.site-header').getByText(/fictional/i).count(), 'Dataset disclosure is in the landing header');
  await page.evaluate(() => document.fonts.ready);
  const headlineStyles = await landingHeadline.evaluate((headline) => ({
    family: getComputedStyle(headline).fontFamily,
    weights: [...headline.children].map((sentence) => getComputedStyle(sentence).fontWeight),
    styles: [...headline.children].map((sentence) => getComputedStyle(sentence).fontStyle),
  }));
  assert(headlineStyles.family.startsWith('Georgia') && headlineStyles.weights.join(',') === '700,700'
    && headlineStyles.styles.join(',') === 'normal,italic', 'Headline does not use Georgia Bold and Bold Italic');
  await artwork.locator('img').evaluate((image) => image.decode());
  const art = await artwork.boundingBox();
  const heading = await landingHeadline.boundingBox();
  const field = await page.locator('.search-field').boundingBox();
  assert(art.x >= heading.x + heading.width && field.y >= art.y + art.height, 'Desktop hero rows are misaligned');
  assert(await artwork.getAttribute('aria-hidden') === 'true', 'Decorative art is exposed to assistive technology');
  const beforeMotion = await landingLayout(page);
  await page.screenshot({ path: 'output/playwright/directory-review-desktop.png' });
  await page.mouse.move(art.x + 10, art.y + 10);
  await page.waitForFunction(() => {
    const positions = [...document.querySelectorAll('.hero-layer')].map((layer) => getComputedStyle(layer).transform);
    return positions.length === 3 && new Set(positions).size === 3;
  });
  assert(JSON.stringify(await landingLayout(page)) === JSON.stringify(beforeMotion), 'Pointer motion shifted the hero');
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => !document.querySelector('#hero-art').style.getPropertyValue('--pointer-x'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(art.x + 10, art.y + 10);
  assert(await artwork.locator('.hero-layer').evaluateAll((layers) =>
    layers.every((layer) => getComputedStyle(layer).transform === 'none')), 'Reduced motion still moves artwork');
  await page.mouse.move(0, 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  async function checkExample(buttonName, queryValue, result) {
    await page.getByRole('button', { name: buttonName, exact: true }).press('Enter');
    assert(await desktop.query.inputValue() === queryValue, 'Example did not populate the query');
    assert(await desktop.query.evaluate((input) => input === document.activeElement), 'Example did not focus search');
    assert(!await landingHeadline.isVisible() && !await artwork.isVisible(), 'Landing remains during search');
    await result();
    assert(!await page.locator('#directory-strip').isVisible() && !await page.locator('#landing-backdrop').isVisible(),
      'Landing decoration leaked into results');
    await page.getByRole('button', { name: 'Clear search' }).press('Enter');
    await landingHeadline.waitFor();
    assert(await desktop.query.evaluate((input) => input === document.activeElement), 'Clearing did not keep search focus');
  }

  await checkExample('Manthan Agro', 'Manthan Agro Private Limited', () =>
    desktop.records.getByRole('heading', { name: 'Manthan Agro Private Limited' }).first().waitFor());
  await checkExample('Everline Foods', 'Everline Foods Pvt Ltd', () =>
    desktop.records.getByText('Former name match: Everline Foods Pvt Ltd', { exact: true }).waitFor());
  const desktopLanding = await landingLayout(page);
  await desktop.query.pressSequentially('Manthan');
  const options = page.getByRole('option');
  await options.nth(4).waitFor();
  assert(await options.count() === 5 && await landingHeadline.isVisible() && await artwork.isVisible(),
    'Typing did not preserve the hero with exactly five suggestions');
  assert(!await page.getByRole('heading', { name: 'Results' }).isVisible(), 'Typing opened full results');
  await checkDropdown(page, desktopLanding);
  const suggestedCins = await options.locator('.suggestion-cin').allTextContents();
  await page.screenshot({ path: 'output/playwright/v2-autocomplete-desktop.png' });
  await desktop.query.press('ArrowDown');
  assert(await options.first().getAttribute('aria-selected') === 'true', 'Down arrow did not highlight a suggestion');
  await desktop.query.press('Escape');
  assert(!await options.first().isVisible() && await desktop.query.inputValue() === 'Manthan', 'Escape changed the query or left suggestions open');
  assert(JSON.stringify(await landingLayout(page)) === JSON.stringify(desktopLanding), 'Closing suggestions shifted desktop layout');
  await desktop.query.press('ArrowDown');
  await options.first().waitFor();
  for (let step = 0; step < 3; step++) await page.keyboard.press('Tab');
  const viewAll = page.getByRole('button', { name: 'View all matching companies' });
  assert(await viewAll.evaluate((element) => document.activeElement === element), 'Tab cannot reach View all');
  await viewAll.press('Enter');
  await desktop.count('Showing 1–20 of 33 companies');
  assert((await desktop.cins()).slice(0, 5).join() === suggestedCins.join(), 'Suggestion order differs from full results');
  assert(await desktop.query.inputValue() === 'Manthan'
    && await desktop.query.evaluate((input) => input === document.activeElement
      && input.selectionStart === input.value.length), 'Submitting lost input focus or caret during transition');
  await page.screenshot({ path: 'output/playwright/v2-editorial-results.png' });
  await desktop.query.fill('x'.repeat(161));
  await page.getByText('Enter up to 160 characters.', { exact: true }).first().waitFor();
  assert(await desktop.query.getAttribute('aria-invalid') === 'true' && await desktop.filterButton.isDisabled(), 'Long search is not invalid');
  const note = page.locator('#query-note');
  assert(await desktop.query.getAttribute('aria-describedby') === 'query-note' && await note.getAttribute('aria-live') === 'polite',
    'Validation is not attached to the field and announced');
  assert(await note.evaluate((element) => getComputedStyle(element).color !== getComputedStyle(document.body).color),
    'Validation has no visual treatment');
  await desktop.query.fill('...');
  assert(await desktop.filterButton.isDisabled(), 'Punctuation enables filters');

  await desktop.query.fill('Kaveriya Trading Private Limited');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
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
  const registrationLayout = (card) => card.evaluate((element) => {
    const facts = element.querySelector('.record-facts');
    const identity = element.querySelector('.record-identity').getBoundingClientRect();
    const status = element.querySelector('.record-status').getBoundingClientRect();
    const cin = element.querySelector('.record-cin-row').getBoundingClientRect();
    const panel = facts.getBoundingClientRect();
    const cells = [...facts.children];
    return {
      cells: cells.length,
      columns: new Set(cells.map((cell) => cell.getBoundingClientRect().left)).size,
      dividers: getComputedStyle(cells[1]).borderInlineStartWidth === '1px'
        && getComputedStyle(cells[2]).borderBlockStartWidth === '1px',
      panelOnRight: panel.left >= identity.right,
      statusBelowCin: status.top >= cin.bottom,
    };
  });
  const desktopCard = await registrationLayout(first);
  assert(desktopCard.cells === 4 && desktopCard.columns === 2 && desktopCard.dividers
    && desktopCard.panelOnRight && desktopCard.statusBelowCin, 'Desktop card hierarchy or registration grid is incorrect');

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
  const copyFirst = first.getByRole('button', { name: 'Copy CIN ' + cin });
  await copyFirst.press('Enter');
  await copyFirst.getByText('Copied', { exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: /^CIN copied\.$/ }).waitFor();
  assert(await page.evaluate(() => navigator.clipboard.readText()) === cin, 'Desktop copied the wrong CIN');

  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('Clipboard denied', 'NotAllowedError'));
  });
  await copyFirst.click();
  await copyFirst.getByText('Failed', { exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: /^Could not copy the CIN/ }).waitFor();
  await page.evaluate(() => { delete navigator.clipboard.writeText; });
  await page.mouse.move(0, 0);
  const normalBorder = await first.evaluate((element) => getComputedStyle(element).borderTopColor);
  await first.hover();
  assert(await first.evaluate((element) => getComputedStyle(element).borderTopColor) !== normalBorder, 'Desktop card hover is missing');
  await desktop.records.getByText('Former name: Rangoliya Steels Pvt Ltd', { exact: true }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'output/playwright/v2-result-cards-desktop.png' });

  await desktop.filterButton.press('Enter');
  await page.keyboard.press('Tab');
  assert(await page.locator('#state-options input:focus').count() === 1, 'Tab did not enter the State dropdown');
  await page.keyboard.press('Escape');
  assert(await desktop.filterButton.evaluate((button) => button === document.activeElement), 'Escape did not return desktop focus');
  await desktop.filterButton.click();
  await page.locator('.site-header').click();
  assert(!await page.locator('#state-panel').isVisible(), 'Click away did not close the desktop dropdown');
  await desktop.filterButton.click();
  await desktop.state.check();
  assert(await page.locator('#state-panel').isVisible(), 'A State selection closed the dropdown');
  assert(await desktop.filterButton.getByText('Maharashtra', { exact: true }).isVisible(), 'Selected State is missing from its control');
  await desktop.count('2 companies');
  await desktop.statusButton.click();
  assert(!await page.locator('#state-panel').isVisible(), 'Both filter groups are open');
  await desktop.status.check();
  await desktop.status.press('Escape');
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
  await page.getByRole('option').nth(2).waitFor();
  page.off('request', trackTyping);
  assert(typed.join(',') === 'Manthan Argo', 'Typing issued requests for intermediate edits');
  await desktop.query.press('Enter');
  await desktop.count('3 companies');
  await page.getByText('Close name match', { exact: true }).first().waitFor();

  await desktop.filterButton.press('Enter');
  await page.locator('#state-options').getByRole('checkbox', { name: /^Delhi/ }).check();
  await page.locator('#filter-notice').getByText('Your filters hide 3 matches.', { exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: /Your filters hide 3 matches\./ }).waitFor();
  await page.getByRole('button', { name: 'Remove State: Delhi filter' }).click();
  await desktop.count('3 companies');
  await desktop.filterButton.press('Escape');
  assert(!await page.locator('#state-panel').isVisible(), 'Escape did not close the state filter');

  await desktop.query.fill('xmantha');
  await page.getByRole('button', { name: 'Search for “manthan”' }).click();
  await desktop.count('Showing 1–20 of 33 companies');
  assert(await desktop.query.inputValue() === 'manthan', 'Spelling action did not replace the query');
  assert(await desktop.query.evaluate((element) => document.activeElement === element), 'Spelling action lost search focus');
  const firstPage = await desktop.cins();
  assert(await page.getByRole('button', { name: 'Previous page' }).isDisabled()
    && await page.getByRole('button', { name: 'Page 1' }).isDisabled(), 'First-page navigation states are incorrect');
  await page.getByRole('button', { name: 'Page 2' }).press('Enter');
  await desktop.count('Showing 21–33 of 33 companies');
  const secondPage = await desktop.cins();
  assert(firstPage.length === 20 && secondPage.length === 13 && new Set([...firstPage, ...secondPage]).size === 33, 'Page results overlap');
  assert(await page.getByRole('button', { name: 'Page 2' }).getAttribute('aria-current') === 'page'
    && await page.getByRole('button', { name: 'Next page' }).isDisabled(), 'Active or last-page state is missing');
  assert(await page.locator('#results-title').evaluate((element) => document.activeElement === element), 'Explicit navigation did not focus results');
  await page.getByRole('status').filter({ hasText: 'Showing 21–33 of 33 companies' }).waitFor();

  await desktop.statusButton.click();
  const statusCounts = page.locator('#status-options .facet-count');
  assert((await statusCounts.allTextContents()).join() === '18,10,3,2', 'Facet counts only describe the current page');
  await desktop.status.check();
  await desktop.count('18 companies');
  await page.locator('#status-options').getByRole('checkbox', { name: /^Amalgamated/ }).check();
  await desktop.count('Showing 1–20 of 28 companies');
  assert(await page.locator('#status-panel').isVisible(), 'Multiple selections closed the Status dropdown');
  assert(await desktop.statusButton.getByText('Active, Amalgamated', { exact: true }).isVisible()
    && await desktop.statusButton.locator('.filter-count').innerText() === '2', 'Desktop summary lost the selection or count');
  await page.screenshot({ path: 'output/playwright/v2-filter-dropdown-desktop.png' });
  assert((await statusCounts.allTextContents()).join() === '18,10,3,2', 'Status facet is not self-excluding');
  await page.getByRole('button', { name: 'Remove Status: Active filter' }).click();
  await desktop.count('10 companies');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await desktop.count('Showing 1–20 of 33 companies');
  await desktop.statusButton.click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'output/playwright/v2-simplified-desktop.png' });

  await desktop.query.fill('Everline Foods Pvt Ltd');
  await page.getByText('Former name match: Everline Foods Pvt Ltd', { exact: true }).waitFor();
  await desktop.query.fill('Everline Fods');
  const formerMatch = desktop.records.filter({ has: page.getByText('Former name match: Everline Foods Pvt Ltd (close spelling)', { exact: true }) });
  await formerMatch.first().waitFor();
  assert(await formerMatch.first().getByText(/Everline Foods Pvt Ltd/).count() === 1, 'Former name is repeated');
  assert(await formerMatch.first().locator('.record-status + .company-former').isVisible(), 'Former name is missing from the company identity');
  await desktop.query.fill(cin);
  await page.getByRole('heading', { name: 'Exact CIN match' }).waitFor();
  await desktop.filterButton.click();
  await page.locator('#state-options').getByRole('checkbox', { name: /^Delhi/ }).check();
  await page.getByText('Your filters hide the exact CIN match.', { exact: true }).first().waitFor();
  assert(!await page.getByRole('heading', { name: 'Possible CIN matches' }).count(), 'Hidden exact CIN became a suggestion');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await desktop.query.fill(cin.slice(0, -1));
  await page.getByText('Possible CIN matches', { exact: true }).waitFor();
  await desktop.query.press('Enter');
  await page.getByRole('heading', { name: 'Possible CIN matches' }).waitFor();
  assert((await desktop.cins()).includes(cin), 'Near CIN did not suggest the expected company');
  await desktop.query.fill('qzxv unrelated zz');
  await page.getByText('No companies match your search.', { exact: true }).first().waitFor();
  assert(await page.locator('#result-message .result-illustration').isVisible() && !await page.locator('#result-count').isVisible(),
    'Empty results are missing artwork or show a redundant count');
  await page.screenshot({ path: 'output/playwright/v21-no-results-desktop.png' });
  assert(errors.length === 0, 'Live desktop flow logged browser errors: ' + errors.join('; '));

  for (const width of [320, 375, 390, 430]) {
    const mobileContext = await page.context().browser().newContext({
      viewport: { width, height: 850 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    });
    try {
      const mobilePage = await mobileContext.newPage();
      watchFilters(mobilePage);
      mobilePage.on('pageerror', (error) => errors.push(error.message));
      await mobilePage.goto(url);
      const mobile = attach(mobilePage);
      assert(await mobile.filterButton.isDisabled() && await mobile.statusButton.isDisabled(),
        'Blank mobile query enables a filter');
      const mobileArt = mobilePage.locator('#hero-art');
      await mobileArt.locator('img').evaluate((image) => image.decode());
      await mobilePage.evaluate(() => document.fonts.ready);
      const searchBox = await mobilePage.locator('.search-field').boundingBox();
      const artBox = await mobileArt.boundingBox();
      const introBox = await mobilePage.locator('.intro').boundingBox();
      const buttonBox = await mobilePage.locator('#submit-search').boundingBox();
      assert(artBox.y + artBox.height <= introBox.y + 1 && introBox.y + introBox.height < searchBox.y,
        width + 'px illustration or description overlaps the search panel');
      assert(buttonBox.x >= searchBox.x + searchBox.width && Math.abs(buttonBox.y + buttonBox.height / 2 - searchBox.y - searchBox.height / 2) < 1,
        width + 'px Search button is not beside the input');
      assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth === innerWidth),
        width + 'px landing overflows the viewport');
      assert(await mobileArt.locator('.hero-layer').evaluateAll((layers) =>
        layers.every((layer) => getComputedStyle(layer).transform === 'none')), 'Mobile artwork is not static');
      const mobileTypography = await mobilePage.evaluate(() => ({
        headlineLines: [...document.querySelector('.landing-title').children].map((sentence) => {
          const range = document.createRange();
          range.selectNodeContents(sentence);
          return range.getClientRects().length;
        }),
        exampleRows: new Set([...document.querySelectorAll('#landing-examples button')]
          .map((button) => button.getBoundingClientRect().top)).size,
      }));
      assert(mobileTypography.headlineLines.join() === '1,1', width + 'px headline is not exactly two lines');
      const heroTitleBox = await mobilePage.locator('.landing-title').boundingBox();
      const center = (box) => box.x + box.width / 2;
      assert(artBox.y + artBox.height <= heroTitleBox.y && Math.abs(center(artBox) - center(heroTitleBox)) < 1,
        width + 'px artwork is not centred above the headline');
      const strip = mobilePage.locator('#directory-strip');
      assert(await strip.locator('li').evaluateAll((items) =>
        new Set(items.map((item) => item.getBoundingClientRect().y)).size === 3
        && items.every((item) =>
          item.querySelector('svg').getBoundingClientRect().right < item.querySelector('h2').getBoundingClientRect().left
        )), width + 'px directory items are not stacked with their icons on the left');
      assert((await strip.getByRole('heading').allInnerTexts()).join('|')
        === 'Company profiles|Corporate information|Refine your search', width + 'px directory headings are incorrect');
      assert((await strip.locator('p').allInnerTexts()).join('|')
        === 'Registered and former names|CIN, dates and capital|Filter by state and status',
        width + 'px mobile directory descriptions are incorrect');
      assert(buttonBox.y + buttonBox.height < 520, width + 'px search controls are unnecessarily low');
      assert(mobileTypography.exampleRows === 1, width + 'px examples do not fit on one row');
      await mobilePage.screenshot({ path: 'output/playwright/directory-masthead-' + width + '.png', fullPage: true });
      if (width === 320) {
        for (const [label, value] of [
          ['Manthan Agro', 'Manthan Agro Private Limited'],
          ['Everline Foods', 'Everline Foods Pvt Ltd'],
        ]) {
          await mobilePage.getByRole('button', { name: label, exact: true }).tap();
          assert(await mobile.query.inputValue() === value, label + ' changed its actual query');
          assert(await mobile.query.evaluate((input) => input !== document.activeElement), label + ' opened the mobile keyboard');
          await mobile.records.first().waitFor();
          await mobilePage.getByRole('button', { name: 'Clear search' }).tap();
          assert(await mobile.query.evaluate((input) => input !== document.activeElement), 'Clear refocused the mobile input');
        }
      }
      await mobile.query.fill('Kaveriya Trading Private Limited');
      await mobilePage.getByRole('button', { name: 'Search', exact: true }).tap();
      await mobile.count('6 companies');
      assert(!await mobile.records.locator('details, summary').count(), 'Mobile cards still have a disclosure');
      await mobile.records.nth(0).getByText('Paid-up capital').waitFor();
      assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth === innerWidth), width + 'px cards overflow the viewport');
      await mobilePage.evaluate(() => window.scrollTo(0, 0));
      await mobile.filterButton.tap();
      const sheet = mobilePage.locator('#filter-sheet');
      await mobilePage.getByRole('dialog', { name: 'Filter by state' }).waitFor();
      const submittedQuery = await mobile.query.inputValue();
      assert(!await mobile.status.isVisible(), 'State sheet shows status options');
      assert(await mobilePage.locator('#close-filters').evaluate((button) => button === document.activeElement),
        'Sheet did not focus its Close button');
      assert(await mobilePage.evaluate(() => getComputedStyle(document.documentElement).overflowY === 'hidden'),
        'Sheet did not lock scrolling');
      assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth === innerWidth), width + 'px sheet overflows');
      await mobile.state.check();
      assert(await mobilePage.locator('#result-count').innerText() === '6 companies'
        && !await mobilePage.locator('#filter-chips').isVisible(), 'Draft edits changed committed results or chips');
      if (width === 320) {
        await mobilePage.screenshot({ path: 'output/playwright/v2-filter-sheet-320.png' });
        await mobilePage.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
        assert(await mobile.filterButton.evaluate((button) => button === document.activeElement), 'Escape did not restore sheet trigger focus');
        await mobile.filterButton.tap();
        assert(!await mobile.state.isChecked(), 'Escape kept uncommitted selections');
        await mobile.state.check();
        const box = await sheet.boundingBox();
        await mobilePage.touchscreen.tap(4, Math.max(1, box.y / 2));
        await sheet.waitFor({ state: 'hidden' });
        await mobile.filterButton.tap();
        assert(!await mobile.state.isChecked(), 'Backdrop dismissal kept an uncommitted selection');
        await mobile.state.check();
      }
      await sheet.getByRole('button', { name: 'Apply filters' }).tap();
      await mobile.count('2 companies');
      await mobile.statusButton.tap();
      await mobilePage.getByRole('dialog', { name: 'Filter by status' }).waitFor();
      assert(!await mobile.state.isVisible(), 'Status sheet shows state options');
      await sheet.getByRole('checkbox', { name: 'Active 0', exact: true }).waitFor();
      await mobile.status.check();
      await sheet.getByRole('button', { name: 'Apply filters' }).tap();
      await sheet.waitFor({ state: 'hidden' });
      await mobilePage.getByRole('button', { name: 'Clear status filter (2)' }).waitFor();
      assert(await mobile.filterButton.getAttribute('aria-label') === 'State, Maharashtra'
        && await mobile.statusButton.getAttribute('aria-label') === 'Status, Active'
        && await mobile.query.inputValue() === submittedQuery, 'Applying status changed the state or query');
      assert(await mobilePage.evaluate(() => getComputedStyle(document.documentElement).overflowY !== 'hidden'), 'Sheet did not unlock scrolling');

      await mobile.statusButton.tap();
      await sheet.getByRole('button', { name: 'Clear', exact: true }).tap();
      assert(!await mobile.status.isChecked()
        && await mobile.statusButton.getAttribute('aria-label') === 'Status, Active', 'Clear applied the draft before Apply filters');
      await sheet.getByRole('button', { name: 'Apply filters' }).tap();
      await mobile.count('2 companies');
      assert(await mobile.filterButton.getAttribute('aria-label') === 'State, Maharashtra'
        && await mobile.query.inputValue() === submittedQuery, 'Clearing status changed the state or query');

      await mobile.filterButton.tap();
      assert(await mobile.state.isChecked(), 'Clearing status removed the committed state');
      await sheet.getByRole('button', { name: 'Clear', exact: true }).tap();
      await sheet.getByRole('button', { name: 'Close' }).tap();
      await sheet.waitFor({ state: 'hidden' });
      await mobile.count('2 companies');
      await mobilePage.getByRole('button', { name: 'Remove State: Maharashtra filter' }).tap();
      await mobile.count('6 companies');
      await mobilePage.getByRole('button', { name: 'Clear search' }).tap();
      const mobileLanding = await landingLayout(mobilePage);
      await mobile.query.fill('Everline Fods');
      const option = mobilePage.getByRole('option');
      await option.getByText('Former name match: Everline Foods Pvt Ltd', { exact: true }).waitFor();
      await checkDropdown(mobilePage, mobileLanding);
      assert(await mobileArt.isVisible() && await option.getByText('West Bengal').isVisible()
        && await option.getByText('Active', { exact: true }).isVisible(), 'Mobile suggestion is missing company details');
      assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth === innerWidth), width + 'px suggestions overflow');
      await mobilePage.screenshot({ path: 'output/playwright/v2-autocomplete-' + width + '.png', fullPage: true });
      await option.tap();
      await mobilePage.getByRole('heading', { name: 'Exact CIN match' }).waitFor();
      assert(await mobile.query.inputValue() === 'U91543WB1991PTC100411', 'Tap did not submit the selected company CIN');
      await mobilePage.getByRole('button', { name: 'Clear search' }).tap();
      await mobile.query.fill('xmantha');
      await mobilePage.locator('#suggestion-message').filter({ hasText: /^No company suggestions\./ }).waitFor();
      if (width === 320) {
        await mobilePage.locator('#autocomplete-spelling').tap();
      } else {
        await mobilePage.getByRole('button', { name: 'Search', exact: true }).tap();
        await mobilePage.getByRole('button', { name: /Search for/ }).tap();
      }
      await mobile.count('Showing 1–20 of 33 companies');
      await mobilePage.getByRole('button', { name: 'Next page' }).tap();
      await mobile.count('Showing 21–33 of 33 companies');
      assert(await mobilePage.evaluate(() => document.documentElement.scrollWidth === innerWidth), width + 'px pagination overflows');
      if (width === 320) {
        await mobile.statusButton.tap();
        await mobile.status.check();
        await sheet.getByRole('button', { name: 'Apply filters' }).tap();
        await mobile.count('18 companies');
        assert(await mobile.records.count() === 18, 'Applying filters from page two did not return page one');
        await mobilePage.getByRole('button', { name: 'Remove Status: Active filter' }).tap();
        await mobile.count('Showing 1–20 of 33 companies');
      }
      await mobile.query.fill('Manthan Argo');
      await mobile.count('3 companies');
      await mobile.query.fill('Everline Fods');
      await mobilePage.getByText('Former name match: Everline Foods Pvt Ltd (close spelling)', { exact: true }).waitFor();
      assert(await mobile.records.locator('.record-status + .company-former').first().isVisible(), 'Former name is missing from the mobile company identity');
      await mobilePage.evaluate(() => window.scrollTo(0, 0));
      await mobilePage.screenshot({ path: 'output/playwright/v2-result-cards-' + width + '.png' });
      await mobile.query.fill(cin);
      await mobilePage.getByRole('heading', { name: 'Exact CIN match' }).waitFor();
      await mobile.query.fill(cin.slice(0, -1));
      await mobilePage.getByRole('heading', { name: 'Possible CIN matches' }).waitFor();
      await mobile.query.fill('U21285UP1992PTC156855');
      await mobilePage.getByRole('heading', { name: 'Orchidale Electricals (India) Private Limited', exact: true }).waitFor();
      assert((await mobile.cins()).includes('U21285UP1992PTC156855'), 'Long-name card lost part of its CIN');
      assert(await mobile.records.first().evaluate((card) => card.scrollWidth <= card.clientWidth),
        width + 'px longest registered name overflows its card');
      const longCard = mobile.records.first();
      const mobileCard = await registrationLayout(longCard);
      assert(mobileCard.facts === 4 && mobileCard.columns === 2 && mobileCard.divider === 'solid',
        width + 'px card does not use two registration columns');
      if (width === 320) {
        await mobileContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
        const copy = longCard.getByRole('button', { name: 'Copy CIN U21285UP1992PTC156855' });
        await copy.tap();
        await copy.getByText('Copied', { exact: true }).waitFor();
        assert(await mobilePage.evaluate(() => navigator.clipboard.readText()) === 'U21285UP1992PTC156855',
          'Mobile copied the wrong CIN');
        assert(await longCard.locator('.company-cin').evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getClientRects().length === 1;
        }), 'The full CIN wraps at 320px after copying');
        await mobilePage.screenshot({ path: 'output/playwright/v2-card-copy-320.png', fullPage: true });
      }
      await mobile.query.fill('qzxv unrelated zz');
      await mobilePage.getByText('No companies match your search.', { exact: true }).first().waitFor();
      assert(await mobilePage.locator('#result-message .result-illustration').isVisible()
        && await mobilePage.evaluate(() => document.documentElement.scrollWidth === innerWidth), width + 'px empty state overflows');
      if (width === 320) {
        await mobilePage.evaluate(() => window.scrollTo(0, 0));
        await mobilePage.screenshot({ path: 'output/playwright/v21-no-results-320.png' });
      }
      assert(errors.length === 0, 'Live browser flow logged errors: ' + errors.join('; '));
    } finally {
      await mobileContext.close();
    }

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
  await desktop.query.fill('Manthan');
  await page.locator('html[data-old-response="pending"]').waitFor({ state: 'attached' });
  await page.getByText('Searching companies…', { exact: true }).first().waitFor();
  await desktop.query.fill('Everline Fods');
  await page.getByRole('option').getByText('Former name match: Everline Foods Pvt Ltd', { exact: true }).waitFor();
  await page.evaluate(() => dispatchEvent(new Event('release-old-response')));
  await page.locator('html[data-old-response="released"]').waitFor({ state: 'attached' });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await page.getByRole('option').getByText('Former name match: Everline Foods Pvt Ltd', { exact: true }).isVisible(),
    'Old response overwrote the current suggestions');
  await desktop.query.press('ArrowDown');
  await desktop.query.press('Enter');
  await page.getByRole('heading', { name: 'Exact CIN match' }).waitFor();

  await page.reload();
  await desktop.query.fill('Manthan');
  await desktop.query.press('Enter');
  await page.locator('html[data-old-response="pending"]').waitFor({ state: 'attached' });
  await page.evaluate(() => dispatchEvent(new Event('release-old-response')));
  await desktop.count('Showing 1–20 of 33 companies');
  const isSecondPage = (endpoint) => endpoint.pathname === '/api/search' && endpoint.searchParams.get('page') === '2';
  await page.route(isSecondPage, (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }), { times: 1 });
  await page.getByRole('button', { name: 'Page 2' }).click();
  await page.getByText('Search is temporarily unavailable.', { exact: true }).waitFor();
  const indicator = page.locator('.results-heading #page-loading');
  assert((await desktop.cins()).length === 20
    && await page.getByRole('button', { name: 'Page 1' }).getAttribute('aria-current') === 'page'
    && !await indicator.isVisible(), 'Page failure erased the current page or left loading feedback');

  let releaseRetry;
  const retryGate = new Promise((resolve) => { releaseRetry = resolve; });
  await page.route(isSecondPage, async (route) => {
    await retryGate;
    await route.continue();
  }, { times: 1 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Retry' }).press('Enter');
  await indicator.waitFor();
  assert(await indicator.evaluate((element) => getComputedStyle(element).animationName === 'none'),
    'Reduced motion did not stop the loading animation');
  await page.locator('#announcement').filter({ hasText: 'Loading page…' }).waitFor();
  assert(await page.locator('#records').evaluate((element) => element.getAttribute('aria-busy') === 'true'
    && Number(getComputedStyle(element).opacity) < 1), 'Pending cards are not muted or marked busy');
  assert((await desktop.cins()).length === 20 && !await page.locator('#request-feedback').isVisible(),
    'Loading removed the current cards or displayed feedback below pagination');
  assert(await page.getByRole('button', { name: 'Page 1' }).getAttribute('aria-current') === 'page'
    && (await page.locator('#result-count').innerText()).includes('1–20'), 'Loading changed the current page or count');
  releaseRetry();
  await desktop.count('Showing 21–33 of 33 companies');
  assert((await desktop.cins()).length === 13 && !await indicator.isVisible(), 'Retry did not update the page or clear the indicator');
  assert(await page.getByRole('button', { name: 'Page 2' }).getAttribute('aria-current') === 'page', 'Retry did not update the active page');
  assert(await page.locator('.results-section').evaluate((element) => Math.abs(element.getBoundingClientRect().top - 12) <= 1),
    'Successful pagination did not scroll to the results');

  await page.getByRole('button', { name: 'Page 1' }).click();
  await page.locator('html[data-old-response="pending"]').waitFor({ state: 'attached' });
  await indicator.waitFor();
  await desktop.query.fill('Everline Fods');
  await desktop.records.getByText(/Former name match:.*close spelling/).first().waitFor();
  await page.evaluate(() => dispatchEvent(new Event('release-old-response')));
  await page.locator('html[data-old-response="released"]').waitFor({ state: 'attached' });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert((await desktop.cins()).includes('U91543WB1991PTC100411') && !await indicator.isVisible(),
    'Stale page response overwrote the newer search');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  return 'Desktop and 320, 375, 390, and 430 px touch checks passed, including loading, scroll, stale responses and page retry.';
}
