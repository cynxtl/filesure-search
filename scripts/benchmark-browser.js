async (page) => {
  const pair = new URL(page.url());
  const v2 = pair.hash.slice(1);
  pair.hash = '';
  if (!v2) throw new Error('Open the v1 URL with the v2 URL as its fragment.');

  const queries = ['Manthan', 'Manthan Argo', 'Everline Fods', 'Kaveriya Trading Private Limited', 'U91543WB1991PTC100411'];
  const browser = page.context().browser();
  const versions = {};
  const summary = (samples) => {
    const sorted = [...samples].sort((a, b) => a - b);
    const quantile = (p) => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(2));
    const middle = (sorted.length - 1) / 2;
    const median = Number(((sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2).toFixed(2));
    return { n: sorted.length, median, p95: quantile(.95), max: quantile(1) };
  };
  const input = (target, query) => target.evaluate(async (typed) => {
    const field = document.querySelector('#query');
    const count = document.querySelector('#result-count');
    const start = performance.now();
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(check);
      const timeout = setTimeout(() => {
        observer.disconnect();
        reject(new Error('No visible result for ' + typed + ' at ' + location.origin + '. ' + document.querySelector('.results-section').innerText.slice(0, 160)));
      }, 10_000);
      function check() {
        if (count.hidden || !document.querySelector('#records li')) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve({ inputToResultsMs: performance.now() - start, navigationToResultsMs: performance.now() });
      }
      observer.observe(document.querySelector('.results-section'), { subtree: true, childList: true, attributes: true });
      field.value = typed;
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      check();
    });
  }, query);

  for (const [label, url] of [['v1', pair.href], ['v2', v2]]) {
    const cold = [];
    const warm = [];
    let requests = [];
    for (let trial = 0; trial < 10; trial++) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      try {
        const target = await context.newPage();
        await target.goto(url, { waitUntil: 'domcontentloaded' });
        const observed = await input(target, queries[0]);
        await target.evaluate(() => document.fonts.ready.then(() => undefined));
        const transfer = await target.evaluate(() => [
          ...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource'),
        ].filter((resource) => new URL(resource.name).origin === location.origin).map((resource) => ({
          path: new URL(resource.name).pathname, transfer: resource.transferSize, encoded: resource.encodedBodySize,
          decoded: resource.decodedBodySize,
        })));
        cold.push({ ...observed, transferBytes: transfer.reduce((total, item) => total + item.transfer, 0),
          payloadBytes: transfer.reduce((total, item) => total + item.encoded, 0) });
        requests = transfer;
        if (trial === 9) {
          for (let round = -2; round < 20; round++) {
            for (const query of queries) {
              const observed = await input(target, query);
              if (round >= 0) warm.push({ query, ...observed });
            }
          }
        }
      } finally {
        await context.close();
      }
    }
    versions[label] = {
      url, coldBrowser: summary(cold.map((item) => item.navigationToResultsMs)),
      warm: summary(warm.map((item) => item.inputToResultsMs)),
      warmByQuery: Object.fromEntries(queries.map((query) => [query, summary(warm.filter((item) => item.query === query).map((item) => item.inputToResultsMs))])),
      transferBytes: summary(cold.map((item) => item.transferBytes)), payloadBytes: summary(cold.map((item) => item.payloadBytes)),
      requests, cold, warmSamples: warm,
    };
  }
  return versions;
}
