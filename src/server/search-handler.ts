import { companyTypes, type CompanyType } from '../companies.ts';
import { validDate } from '../filters.ts';
import { MAX_QUERY_LENGTH } from '../search.ts';
import { searchSorts, type SearchSort, type SearchRequest, type SearchResponse } from '../search-api.ts';

export interface SearchFailure {
  requestId: string;
  category: 'timeout' | 'cancelled' | 'search_failed';
  status: 503;
  durationMs: number;
}

type Search = (request: SearchRequest, signal: AbortSignal) => Promise<SearchResponse>;

function parseRequest(url: URL): SearchRequest | null {
  if (url.search.length > 4096) return null;
  const params = url.searchParams;
  const repeated = ['state', 'status', 'type'];
  const scalar = ['q', 'page', 'sort', 'incorporatedFrom', 'incorporatedTo', 'capitalMin', 'capitalMax'];
  for (const key of new Set(params.keys())) {
    const count = params.getAll(key).length;
    if (repeated.includes(key) ? count > 32 : !scalar.includes(key) || count > 1) return null;
  }
  const values = (key: string) => [...new Set(params.getAll(key).map((value) => value.trim()).filter(Boolean))];
  const query = (params.get('q') ?? '').trim();
  const state = values('state');
  const status = values('status');
  const type = values('type');
  const sort = params.get('sort') ?? 'relevance';
  const rawPage = params.get('page') ?? '1';
  const page = Number(rawPage);
  const from = params.get('incorporatedFrom') ?? undefined;
  const to = params.get('incorporatedTo') ?? undefined;
  const lower = params.get('capitalMin');
  const upper = params.get('capitalMax');
  const integer = (value: string | null) => value === null || (/^\d+$/u.test(value) && Number.isSafeInteger(Number(value)));
  const min = lower === null ? undefined : Number(lower);
  const max = upper === null ? undefined : Number(upper);
  if (query.length > MAX_QUERY_LENGTH || [...state, ...status].some((value) => value.length > 120) ||
      type.some((value) => !Object.hasOwn(companyTypes, value)) || !searchSorts.includes(sort as SearchSort) ||
      !/^[1-9][0-9]*$/u.test(rawPage) || !Number.isSafeInteger(page * 20) ||
      (from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to)) ||
      (from !== undefined && to !== undefined && from > to) || !integer(lower) || !integer(upper) ||
      (min !== undefined && max !== undefined && min > max)) return null;
  return { query, page, sort: sort as SearchSort, filters: {
    state, status, type: type as CompanyType[], incorporated: { min: from, max: to }, capital: { min, max },
  } };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

export function createSearchHandler(search: Search, timeoutMs = 8_000, report?: (event: SearchFailure) => void) {
  return async (request: Request): Promise<Response> => {
    const requestId = crypto.randomUUID();
    const started = performance.now();
    const response = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
      json(body, status, { ...headers, 'x-request-id': requestId });
    if (request.method !== 'GET') {
      return response({ error: 'Method not allowed.' }, 405, { allow: 'GET' });
    }
    const input = parseRequest(new URL(request.url));
    if (!input) {
      return response({ error: 'Invalid search parameters.' }, 400);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const signal = AbortSignal.any([controller.signal, request.signal]);
    let onAbort: () => void = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new Error('Search aborted.'));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      signal.throwIfAborted();
      return response(await Promise.race([search(input, signal), aborted]));
    } catch {
      const category = request.signal.aborted ? 'cancelled' : controller.signal.aborted ? 'timeout' : 'search_failed';
      report?.({ requestId, category, status: 503, durationMs: Math.round(performance.now() - started) });
      return response({ error: 'Search is temporarily unavailable. Try again.' }, 503, { 'retry-after': '1' });
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
    }
  };
}
