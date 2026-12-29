import { Client } from '@neondatabase/serverless';

export class DatabaseCommandError extends Error {}

export function assertDevelopmentTarget(connectionString: string | undefined, expectedEndpoint: string | undefined): void {
  if (!expectedEndpoint || !/^ep-[a-z0-9-]+$/.test(expectedEndpoint) || expectedEndpoint.endsWith('-pooler')) {
    throw new DatabaseCommandError('Confirm the development compute ID in NEON_DEVELOPMENT_ENDPOINT before connecting.');
  }

  let target: URL;
  try {
    target = new URL(connectionString ?? '');
  } catch {
    throw new DatabaseCommandError('Invalid migration connection configuration.');
  }

  const host = /^(ep-[a-z0-9-]+)(?:\.c-\d+)?\.[a-z0-9-]+\.(aws|azure)\.neon\.tech$/.exec(target.hostname);
  if (!['postgresql:', 'postgres:'].includes(target.protocol) || !host || host[1].endsWith('-pooler') ||
      (target.port && target.port !== '5432')) {
    throw new DatabaseCommandError('A direct Neon connection is required.');
  }
  if (host[1] !== expectedEndpoint) {
    throw new DatabaseCommandError('The connection does not match the confirmed development compute.');
  }
  if ([...target.searchParams.keys()].some((key) => !['sslmode', 'channel_binding'].includes(key))) {
    throw new DatabaseCommandError('Unexpected migration URL options. Use the direct connection from Neon.');
  }
  const modes = target.searchParams.getAll('sslmode');
  if (modes.length !== 1 || !['require', 'verify-ca', 'verify-full'].includes(modes[0])) {
    throw new DatabaseCommandError('The migration URL must require TLS.');
  }
}

export async function connectToDevelopment(): Promise<Client> {
  const connectionString = process.env.DATABASE_MIGRATION_URL;
  assertDevelopmentTarget(connectionString, process.env.NEON_DEVELOPMENT_ENDPOINT);
  const client = new Client({ connectionString, connectionTimeoutMillis: 15_000 });
  // Avoid forwarding driver or transport messages, which can contain connection information.
  client.on('error', () => {});
  try {
    await client.connect();
    await client.query('SELECT 1');
    return client;
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}

export async function runDatabaseCommand(action: (client: Client) => Promise<void>): Promise<void> {
  let client: Client | undefined;
  let phase = 'connecting to the development database';
  try {
    client = await connectToDevelopment();
    console.log('Confirmed and connected to the configured development compute.');
    phase = 'running the database operation';
    await action(client);
  } catch (error) {
    console.error(error instanceof DatabaseCommandError ? error.message : 'Database command failed while ' + phase + '.');
    process.exitCode = 1;
  } finally {
    await client?.end().catch(() => { process.exitCode = 1; });
  }
}
