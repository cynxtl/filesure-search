import { MAX_QUERY_LENGTH } from '../search.ts';
import type { SearchRequest, SearchResponse } from '../search-api.ts';

type Search = (request: SearchRequest, signal: AbortSignal) => Promise<SearchResponse>;

function parseRequest(url: URL): SearchRequest | null {
  if (url.search.length > 4096) return null;
  const params = url.searchParams;
  const fields = ['q', 'state', 'status', 'page'];
  if ([...params.keys()].some((key) => !fields.includes(key) || params.getAll(key).length > 1)) return null;
  const query = (params.get('q') ?? '').trim();
  const state = (params.get('state') ?? '').trim();
  const status = (params.get('status') ?? '').trim();
  const rawPage = params.get('page') ?? '1';
  const page = Number(rawPage);
  if (query.length > MAX_QUERY_LENGTH || state.length > 120 || status.length > 120 ||
      !/^[1-9][0-9]*$/u.test(rawPage) || !Number.isSafeInteger(page * 20)) return null;
  return { query, filters: { state: state || undefined, status: status || undefined }, page };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

export function createSearchHandler(search: Search, timeoutMs = 8_000) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') {
      return json({ error: 'Method not allowed.' }, 405, { allow: 'GET' });
    }
    const input = parseRequest(new URL(request.url));
    if (!input) {
      return json({ error: 'Invalid search parameters.' }, 400);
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
      return json(await Promise.race([search(input, signal), aborted]));
    } catch {
      return json({ error: 'Search is temporarily unavailable. Try again.' }, 503, { 'retry-after': '1' });
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
    }
  };
}
