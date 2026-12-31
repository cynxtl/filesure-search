async (page) => {
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const query = page.locator('#query');
  const results = page.locator('.results-section');
  const submit = page.getByRole('button', { name: 'Search', exact: true });
  const skeletons = page.locator('#result-skeletons');
  const tips = page.locator('#search-tips');
  const requests = [];
  const options = { states: ['Delhi'], statuses: ['Active'] };
  const empty = {
    result: {
      kind: 'name', matches: [], spellingSuggestion: 'Manthan',
      diagnostics: { kind: 'no-candidates', totalCount: 0, visibleCount: 0, recoveries: [] },
    },
    pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
  };
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let attempts = 0;
  await page.route('**/api/search**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params.toString());
    if (!params.has('q')) return route.fulfill({ json: { options } });
    attempts++;
    if (attempts === 1) {
      await pending;
      return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    }
    return route.fulfill({ json: empty });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await query.fill('   ');
  assert(await submit.isDisabled() && await page.locator('#landing-intro').isVisible(), 'Whitespace left the landing state');
  await query.fill('...');
  assert(await query.getAttribute('aria-invalid') === 'true' && await submit.isDisabled(), 'Invalid name enabled submission');
  const long = 'x'.repeat(161);
  await query.fill(long);
  await page.getByText('Enter up to 160 characters.', { exact: true }).waitFor();
  assert(await query.inputValue() === long && await submit.isDisabled(), 'Overlong input was truncated or could be submitted');
  assert(!await results.isVisible() && !requests.length, 'Blank or invalid input called the API or opened results');
  await query.fill('A & B');
  assert(await submit.isEnabled(), 'Punctuation alongside valid terms was rejected');
  await query.fill('x');
  assert(await submit.isEnabled(), 'A one-letter query was rejected');
  await query.evaluate((input) => {
    input.value = 'xmantha';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.form.requestSubmit();
  });
  await skeletons.waitFor();
  assert(await skeletons.locator('.record').count() === 2 && !await page.locator('#pagination').isVisible(),
    'Initial loading did not show decorative skeletons in the results area');
  release();
  await page.getByText('Search is temporarily unavailable.', { exact: true }).waitFor();
  assert(!await skeletons.isVisible() && !await tips.isVisible(), 'Error left a loading or empty state visible');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('No companies match your search.', { exact: true }).waitFor();
  assert(await tips.evaluate((element) => element.open) && await tips.getByRole('heading', { name: 'Search tips' }).isVisible(),
    'Search tips are not expanded on desktop');
  assert(attempts === 2 && requests.filter((request) => request === 'q=xmantha&page=1').length === 2
    && await query.inputValue() === 'xmantha', 'Retry changed the submitted query or requested page');

  await page.setViewportSize({ width: 390, height: 844 });
  const summary = tips.locator('summary');
  await summary.waitFor();
  assert(!await tips.evaluate((element) => element.open), 'Mobile search tips are not collapsed');
  await summary.press('Enter');
  assert(await tips.getByText('Enter the full CIN to look up a specific company.', { exact: true }).isVisible(),
    'Search tips could not be opened from the keyboard');
  await page.getByRole('button', { name: /Search for.*Manthan/ }).click();
  await page.getByText('No companies match your search.', { exact: true }).waitFor();
  assert(requests.includes('q=Manthan&page=1'), 'The spelling suggestion did not submit a new search');
  await page.getByRole('button', { name: 'Clear search' }).click();
  const afterSearch = requests.length;
  await query.fill('   ');
  assert(await page.locator('#landing-intro').isVisible() && !await results.isVisible()
    && requests.length === afterSearch, 'Clearing the query reopened results or called the API');

  return 'Search-state checks passed without a live database or screenshots.';
}
