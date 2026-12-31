async (page) => {
  const origin = new URL(page.url()).origin;
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  for (const width of [1440, 390]) {
    const context = await page.context().browser().newContext({
      viewport: { width, height: 900 }, hasTouch: width === 390, isMobile: width === 390,
    });
    const tab = await context.newPage();
    tab.setDefaultTimeout(6000);
    const requests = [];
    const errors = [];
    tab.on('pageerror', (error) => errors.push(error.message));
    tab.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    tab.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/search') requests.push(url.searchParams);
    });
    const response = await tab.goto(origin);
    const headers = response.headers();
    const csp = headers['content-security-policy'];
    check(csp?.includes("frame-ancestors 'none'") && csp.includes("connect-src 'self'") &&
      !csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'), 'Strict CSP was not served');
    check(headers['x-content-type-options'] === 'nosniff' && headers['x-frame-options'] === 'DENY' &&
      headers['referrer-policy'] === 'no-referrer', 'Required response headers are missing');
    check(await tab.evaluate(async () => {
      const art = document.querySelector('#hero-art img');
      await art.decode();
      const fonts = await document.fonts.load('16px "Instrument Sans"');
      return art.naturalWidth > 0 && fonts.length > 0 && fonts.every((font) => font.status === 'loaded');
    }), 'CSP blocked the self-hosted illustration or font');
    if (width === 1440) {
      const art = tab.locator('#hero-art');
      const box = await art.boundingBox();
      await tab.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7);
      await tab.waitForFunction(() => document.querySelector('#hero-art').style.getPropertyValue('--pointer-x') !== '');
      check(await art.evaluate((element) => getComputedStyle(element.querySelector('.hero-building')).transform !== 'none'),
        'The policy blocked the CSSOM-driven parallax');
    }

    await tab.clock.install();
    const query = tab.locator('#query');
    const submit = tab.locator('#submit-search');
    await query.fill('Manthan');
    const suggestions = tab.getByRole('option');
    await suggestions.first().waitFor();
    await query.press('ArrowDown');
    await query.press('Escape');
    await submit.click();
    await tab.locator('#records .record').first().waitFor();
    await submit.click();
    const manthanRequests = () => requests.filter((params) => params.get('q') === 'Manthan');
    check(manthanRequests().length === 1 && requests.filter((params) => !params.has('q')).length === 1,
      'Completed suggestions or a recent identical submit made a duplicate request');
    await tab.clock.fastForward(5100);
    const refreshed = tab.waitForResponse((result) => new URL(result.url()).searchParams.get('q') === 'Manthan' && result.ok());
    await submit.click();
    await refreshed;
    await tab.locator('#results-update').first().waitFor({ state: 'hidden' });
    check(manthanRequests().length === 2, 'An expired result was reused');
    check(requests.filter((params) => !params.has('q')).length === 1, 'Filter options were fetched again');
    check(errors.length === 0, errors.join(', '));
    await context.close();
  }
  return 'Strict headers, same-origin assets, parallax and request reuse passed at 1440 and 390 px.';
}
