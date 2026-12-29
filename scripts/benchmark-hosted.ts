import { createSearchHandler } from '../src/server/search-handler.ts';
import { searchCatalog } from '../src/server/search-service.ts';
import { validateRuntimeUrl, withRuntimeSession } from '../src/server/runtime-db.ts';
import type { SearchResponse } from '../src/search-api.ts';

const [, , mode, target, ...args] = process.argv;
const direct = mode === '--direct';
const cold = (direct ? [target, ...args] : args).includes('--once');
const endpoint = process.env.NEON_DEVELOPMENT_ENDPOINT;
if (direct && !endpoint) throw new Error('Confirm the development endpoint before measuring.');
if (direct) validateRuntimeUrl(process.env.DATABASE_URL, endpoint);
const base = new URL(direct ? 'http://localhost' : target ?? '');
if (!direct && (mode !== '--url' || base.protocol !== 'https:' || base.username || base.password)) {
  throw new Error('Pass --url with the verified public HTTPS v2 URL, or --direct on the confirmed development endpoint.');
}

let dbMs = 0;
let connectMs = 0;
const local = createSearchHandler((input, signal) => {
  const connecting = performance.now();
  return withRuntimeSession(process.env.DATABASE_URL, endpoint, signal, (session) => {
    connectMs += performance.now() - connecting;
    return searchCatalog({
      async query(sql, params) {
        const started = performance.now();
        try { return await session.query(sql, params); }
        finally { dbMs += performance.now() - started; }
      },
    }, input);
  });
});
const cases = [
  { q: 'U91543WB1991PTC100411' },
  { q: 'Quillon Agro India Private Limited' },
  { q: 'Everline Fods' },
  { q: 'Manthan' },
  { q: 'Kaveriya Trading Private Limited', state: 'Maharashtra', status: 'Active', sort: 'capital-desc' },
];

async function request(fields: Record<string, string>) {
  const url = new URL('/api/search?' + new URLSearchParams(fields), base);
  dbMs = 0;
  connectMs = 0;
  const started = performance.now();
  const result = direct ? await local(new Request(url)) : await fetch(url, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
  });
  const headersMs = performance.now() - started;
  const body = await result.text();
  const elapsedMs = performance.now() - started;
  if (!result.ok) return { input: fields, status: result.status, elapsedMs, headersMs, bytes: Buffer.byteLength(body) };
  const { result: search, pagination } = JSON.parse(body) as SearchResponse;
  if (!pagination || !search) throw new Error('Unexpected response from benchmark target.');
  return { input: fields, status: result.status, elapsedMs, headersMs, bytes: Buffer.byteLength(body),
    total: pagination.total, ...(direct ? { dbMs, connectMs } : {}) };
}

try {
  if (cold) {
    // The caller confirms the compute is suspended immediately before this request.
    console.log(JSON.stringify(await request({ q: 'Manthan' })));
  } else {
    for (let round = -2; round < 20; round++) {
      for (const input of cases) {
        const result = await request(input as Record<string, string>);
        if (round >= 0) console.log(JSON.stringify(result));
        if (result.status !== 200) throw new Error('Unexpected HTTP status.');
      }
    }
  }
} catch {
  console.error('Benchmark request failed. Check target, quota, and service status before retrying.');
  process.exitCode = 1;
}
