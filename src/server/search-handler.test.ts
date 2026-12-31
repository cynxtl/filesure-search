import { expect, it, vi } from 'vitest';
import { createSearchHandler } from './search-handler.ts';
import { searchPage } from './search-service.ts';
import { validateRuntimeUrl } from './runtime-db.ts';
import { createCompanySearch } from '../search.ts';
import { parseCompanies } from '../../scripts/parse-companies.ts';
import { readFileSync } from 'node:fs';

const { companies, states, statuses } = parseCompanies(readFileSync(new URL('../../companies.csv', import.meta.url), 'utf8'));
const exhaustive = createCompanySearch(companies);
const source = {
  search: async (query: string) => exhaustive(query),
  options: async () => ({ states, statuses }),
};
const read = (query: string, init?: RequestInit) => new Request('http://localhost/api/search?' + query, init);
const fetchSearch = createSearchHandler((request) => searchPage(source, request));

it('bootstraps from distinct filter options without reading company rows', async () => {
  const search = vi.fn(source.search);
  const fetch = createSearchHandler((request) => searchPage({ ...source, search }, request));
  const response = await fetch(read('q=+++'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    result: { kind: 'blank' }, pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    options: { states, statuses },
  });
  expect(search).not.toHaveBeenCalled();
});

it('returns 33 Manthan companies across two ordered and nonoverlapping pages', async () => {
  const first = await (await fetchSearch(read('q=Manthan'))).json();
  const second = await (await fetchSearch(read('q=Manthan&page=2'))).json();
  expect(first.pagination).toEqual({ page: 1, pageSize: 20, total: 33, totalPages: 2 });
  expect(second.pagination).toEqual({ page: 2, pageSize: 20, total: 33, totalPages: 2 });
  expect(first.result.matches).toHaveLength(20);
  expect(second.result.matches).toHaveLength(13);
  const expected = exhaustive('Manthan');
  if (expected.kind !== 'name') throw new Error('Expected a name match');
  expect([...first.result.matches, ...second.result.matches]).toEqual(expected.matches);
  expect(first.result.diagnostics.visibleCount).toBe(33);
});

it('keeps recovery counts independent of pagination', async () => {
  const query = 'q=Kaveriya+Trading+Private+Limited&state=Maharashtra&status=Active';
  const { result } = await (await fetchSearch(read(query))).json();
  expect(result.diagnostics.recoveries).toContainEqual({ clear: ['status'], count: 2, byTier: { exact: 2 } });
  expect(result.diagnostics.recoveries).toContainEqual({ clear: ['state', 'status'], count: expect.any(Number), byTier: expect.any(Object) });
});

it('preserves close spelling suggestions and keeps hidden exact CINs separate', async () => {
  const suggestion = await (await fetchSearch(read('q=xmantha'))).json();
  expect(suggestion.result.spellingSuggestion).toBe('manthan');
  const { result } = await (await fetchSearch(read('q=' + companies[0].cin + '&state=wrong'))).json();
  expect(result).toMatchObject({ kind: 'cin-exact', company: null, diagnostics: { kind: 'all-hidden', hiddenCount: 1 } });
  expect(result).not.toHaveProperty('suggestions');
});

it.each(['page=0', 'page=-1', 'page=1.5', 'page=1e3', 'page=99999999999999999', 'page=2&page=3', 'q=a&q=b',
  'q=' + 'x'.repeat(161), 'state=' + 'x'.repeat(121), 'unknown=x'])('rejects invalid input before accessing data (%s)', async (query) => {
  const service = vi.fn();
  const response = await createSearchHandler(service)(read(query));
  expect(response.status).toBe(400);
  expect(service).not.toHaveBeenCalled();
});

it('treats SQL metacharacters as input and rejects other methods', async () => {
  const service = vi.fn((request) => searchPage(source, request));
  const fetch = createSearchHandler(service);
  const literal = "x' OR 1=1 --";
  expect((await fetch(read(new URLSearchParams({ q: literal }).toString()))).status).toBe(200);
  expect(service).toHaveBeenCalledWith(expect.objectContaining({ query: literal }), expect.any(AbortSignal));
  const response = await fetch(read('q=Manthan', { method: 'POST' }));
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toBe('GET');
});

it('returns a retryable generic error for failures and aborts a timed-out request', async () => {
  const failing = createSearchHandler(async () => { throw new Error('private database connection error'); });
  const response = await failing(read('q=Manthan'));
  expect(response.status).toBe(503);
  expect(response.headers.get('retry-after')).toBe('1');
  expect(await response.text()).not.toContain('private');
  let signal: AbortSignal | undefined;
  const waiting = createSearchHandler(async (_request, abort) => {
    signal = abort;
    return new Promise(() => {});
  }, 5);
  expect((await waiting(read('q=Manthan'))).status).toBe(503);
  expect(signal?.aborted).toBe(true);
});

it('accepts only the expected pooled TLS role and compute', () => {
  const endpoint = 'ep-test-approved';
  const url = 'postgresql://filesure_runtime:placeholder@ep-test-approved-pooler.ap-southeast-1.aws.neon.tech/catalog?sslmode=require';
  expect(validateRuntimeUrl(url, endpoint)).toBe(url);
  for (const invalid of [
    url.replace('filesure_runtime', 'neondb_owner'),
    url.replace('-pooler', ''),
    url.replace('require', 'disable'),
    url + '&options=unsafe',
  ]) {
    expect(() => validateRuntimeUrl(invalid, endpoint)).toThrow();
  }
  expect(() => validateRuntimeUrl(url, 'ep-other')).toThrow();
});

it('logs only safe failure metadata and returns the same request identifier', async () => {
  const events: unknown[] = [];
  const handler = createSearchHandler(async () => { throw new Error('sensitive internal connection detail'); },
    1000, (event) => events.push(event));
  const reply = await handler(read('q=private-query'));
  expect(reply.status).toBe(503);
  const id = reply.headers.get('x-request-id');
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(events).toEqual([{ requestId: id, category: 'search_failed', status: 503, durationMs: expect.any(Number) }]);
  expect(JSON.stringify(events)).not.toMatch(/private-query|sensitive|connection detail/);
});

it('distinguishes a deadline from backend failures', async () => {
  const events: unknown[] = [];
  const handler = createSearchHandler(() => new Promise(() => {}), 1, (event) => events.push(event));
  expect((await handler(read('q=Manthan'))).status).toBe(503);
  expect(events).toMatchObject([{ category: 'timeout', status: 503 }]);
});
