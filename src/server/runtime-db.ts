import { Client } from '@neondatabase/serverless';
import type { SqlSession } from './sql-session.ts';

export function validateRuntimeUrl(value: string | undefined, expectedEndpoint?: string): string {
  if (!value) throw new Error('Missing runtime database configuration.');
  const url = new URL(value);
  const host = /^(ep-[a-z0-9-]+)-pooler(?:\.c-\d+)?\.[a-z0-9-]+\.(?:aws|azure)\.neon\.tech$/u.exec(url.hostname);
  const modes = url.searchParams.getAll('sslmode');
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !host ||
      url.username !== 'filesure_runtime' || !url.password || (url.port && url.port !== '5432') ||
      (expectedEndpoint && host[1] !== expectedEndpoint) ||
      modes.length !== 1 || !['require', 'verify-ca', 'verify-full'].includes(modes[0]) ||
      [...url.searchParams.keys()].some((key) => key !== 'sslmode' && key !== 'channel_binding')) {
    throw new Error('Expected a TLS-enabled pooled Neon URL for the runtime role.');
  }
  return value;
}

export async function withRuntimeSession<T>(
  url: string | undefined, expectedEndpoint: string | undefined, signal: AbortSignal,
  action: (session: SqlSession) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const connectionString = validateRuntimeUrl(url, expectedEndpoint);
  const client = new Client({ connectionString, connectionTimeoutMillis: 5_000 });
  // A cancellation can close the socket before Neon flushes its queued writes.
  client.neonConfig.coalesceWrites = false;
  client.on('error', () => {});

  let closing: Promise<void> | undefined;
  const close = () => { closing ??= client.end().catch(() => {}); };
  try {
    await client.connect();
    signal.throwIfAborted();
    signal.addEventListener('abort', close, { once: true });
    const session: SqlSession = {
      query(sql, params) {
        signal.throwIfAborted();
        return client.query(sql, params);
      },
    };
    return await action(session);
  } finally {
    signal.removeEventListener('abort', close);
    close();
    await closing;
  }
}
