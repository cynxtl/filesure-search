import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRuntimeSearchHandler } from '../api/search.ts';
import type { SearchResponse } from '../src/search-api.ts';
import { validateRuntimeUrl, withRuntimeSession } from '../src/server/runtime-db.ts';
import { createSearchHandler } from '../src/server/search-handler.ts';
import { searchCatalog } from '../src/server/search-service.ts';
import type { SqlSession } from '../src/server/sql-session.ts';
import { prepareCatalog, replaceCatalog, transaction } from './catalog-import.ts';
import { parseCompanies } from './parse-companies.ts';

async function verifyAccess(session: SqlSession) {
  const { rows: [grants] } = await session.query([
    "SELECT current_user = 'filesure_runtime' AS runtime,",
    "has_database_privilege(current_user, current_database(), 'CREATE') AS database_create,",
    "EXISTS (SELECT FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'",
    "AND has_schema_privilege(current_user, oid, 'CREATE')) AS schema_write,",
    "EXISTS (SELECT FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace",
    "WHERE n.nspname = 'filesure' AND c.relkind = 'r' AND has_table_privilege(current_user, c.oid,",
    "'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')) AS table_write",
  ].join(' '));
  deepStrictEqual(grants, { runtime: true, database_create: false, schema_write: false, table_write: false });
  let rejection: unknown;
  try {
    await transaction(session, async () => {
      // The probe would update zero rows even if a future grant allowed it.
      await session.query('UPDATE filesure.companies SET status = status WHERE false');
    });
  } catch (error) {
    rejection = error;
  }
  ok(rejection && typeof rejection === 'object' && 'code' in rejection && rejection.code === '42501');
  console.log('Verified catalog write denial (42501) as the runtime role.');
}

async function verifyCancellation(url: string | undefined, endpoint: string) {
  const connecting = new AbortController();
  const first = withRuntimeSession(url, endpoint, connecting.signal, async () => {
    throw new Error('A canceled connection ran its search.');
  });
  connecting.abort();
  equal(await first.then(() => false, (error: unknown) => error === connecting.signal.reason), true);

  const running = new AbortController();
  await withRuntimeSession(url, endpoint, running.signal, async (session) => {
    const query = session.query('SELECT pg_sleep(0.2)');
    running.abort();
    equal(await query.then(() => false, () => true), true);
  });
  console.log('Verified cancellation during connection setup and during a query.');
}

const source = await readFile(new URL('../companies.csv', import.meta.url));
const original = parseCompanies(source.toString('utf8'));

async function verifyEndpoint(fetchSearch: (request: Request) => Promise<Response>) {
  async function get(params: Record<string, string> = {}, status = 200) {
    const response = await fetchSearch(new Request('http://localhost/api/search?' + new URLSearchParams(params)));
    equal(response.status, status);
    equal(response.headers.get('cache-control'), 'no-store');
    return response.json() as Promise<SearchResponse>;
  }
  const bootstrap = await get();
  equal(bootstrap.result.kind, 'blank');
  deepStrictEqual(bootstrap.options?.states.slice().sort(), original.states.slice().sort());
  deepStrictEqual(bootstrap.options?.statuses.slice().sort(), original.statuses.slice().sort());
  const cins = new Set<string>();
  for (const page of [1, 2, 3]) {
    const response = await get({ q: 'Manthan', page: String(page) });
    deepStrictEqual(response.pagination, { page, pageSize: 20, total: 33, totalPages: 2 });
    ok(response.result.kind === 'name');
    equal(response.result.matches.length, [20, 13, 0][page - 1]);
    for (const { company } of response.result.matches) cins.add(company.cin);
  }
  equal(cins.size, 33);
  const exact = await get({ q: original.companies[0].cin });
  equal(exact.result.kind === 'cin-exact' && exact.result.company?.cin, original.companies[0].cin);
  const hidden = await get({ q: original.companies[0].cin, state: 'Unknown state' });
  ok(hidden.result.kind === 'cin-exact' && hidden.result.company === null && hidden.result.diagnostics.hiddenCount === 1);
  const recovery = await get({ q: 'Kaveriya Trading Private Limited', state: 'Maharashtra', status: 'Active' });
  ok(recovery.result.kind === 'name');
  ok(recovery.result.diagnostics.recoveries.some(({ clear, count, byTier }) =>
    clear.length === 1 && clear[0] === 'status' && count === 2 && byTier.exact === 2));
  const alias = await get({ q: 'Everline Fods' });
  ok(alias.result.kind === 'name' && alias.result.matches.some(({ field, tier }) => field === 'former' && tier === 'fuzzy'));
  const literal = await get({ q: "' OR 1=1 --" });
  equal(literal.pagination.total, 0);
  await get({ q: 'Manthan', page: '0' }, 400);
  await get({ q: 'x'.repeat(161) }, 400);
  console.log('Verified API bootstrap, 20/13 pagination, counts, exact CINs, filter recovery, fuzzy former names, and validation.');
}

try {
  const [, , mode, directory] = process.argv;
  if (mode === '--runtime') {
    const url = process.env.DATABASE_URL;
    const endpoint = process.env.NEON_DEVELOPMENT_ENDPOINT;
    ok(endpoint, 'An independently confirmed development endpoint is required.');
    validateRuntimeUrl(url, endpoint);
    await withRuntimeSession(url, endpoint, AbortSignal.timeout(10_000), verifyAccess);
    await verifyCancellation(url, endpoint);
    await verifyEndpoint(createRuntimeSearchHandler(() => url, () => endpoint));
  } else if (mode === '--local' && directory) {
    const { PGlite } = await import(pathToFileURL(resolve(directory, 'dist/index.js')).href);
    const db = new PGlite();
    try {
      await db.exec('CREATE SCHEMA filesure');
      for (const filename of ['001_catalog.sql', '002_search_indexes.sql']) {
        await db.exec(await readFile(new URL('../db/migrations/' + filename, import.meta.url), 'utf8'));
      }
      await replaceCatalog(db, prepareCatalog(source));
      await db.exec('SET ROLE filesure_runtime');
      await verifyAccess(db);
      await verifyEndpoint(createSearchHandler((input) => searchCatalog(db, input)));
    } finally {
      await db.close();
    }
  } else {
    throw new Error('Pass --runtime or --local <path-to-pglite-package>.');
  }
} catch {
  // Driver errors may contain credentials or SQL parameters. Keep command output generic.
  console.error('Search API or runtime privilege verification failed.');
  process.exitCode = 1;
}
