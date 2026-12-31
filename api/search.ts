import { createSearchHandler } from '../src/server/search-handler.ts';
import { searchCatalog } from '../src/server/search-service.ts';
import { withRuntimeSession } from '../src/server/runtime-db.ts';

export function createRuntimeSearchHandler(url: () => string | undefined, endpoint: () => string | undefined) {
  return createSearchHandler((request, signal) =>
    withRuntimeSession(url(), endpoint(), signal, (session) => searchCatalog(session, request)), undefined,
  (event) => console.warn(JSON.stringify({ event: 'search_request_failed', ...event })));
}

export default {
  fetch: createRuntimeSearchHandler(() => process.env.DATABASE_URL, () => process.env.NEON_DEVELOPMENT_ENDPOINT),
};
