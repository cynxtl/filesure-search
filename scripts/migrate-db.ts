import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { lockCatalog, transaction } from './catalog-import.ts';
import { DatabaseCommandError, runDatabaseCommand } from './db-connection.ts';

const directory = new URL('../db/migrations/', import.meta.url);

await runDatabaseCommand(async (client) => {
  const files = (await readdir(directory)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  if (!files.length) throw new DatabaseCommandError('No SQL migrations were found.');

  for (const name of files) {
    const migration = await readFile(new URL(name, directory), 'utf8');
    const checksum = createHash('sha256').update(migration.replace(/\r\n/g, '\n')).digest('hex');
    const applied = await transaction(client, async () => {
      await lockCatalog(client);
      await client.query('CREATE SCHEMA IF NOT EXISTS filesure');
      await client.query(
        'CREATE TABLE IF NOT EXISTS filesure.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
      );
      const existing = await client.query('SELECT checksum FROM filesure.schema_migrations WHERE name = $1', [name]);
      if (existing.rows.length) {
        if (existing.rows[0].checksum !== checksum) throw new DatabaseCommandError('An applied migration has a different checksum.');
        return false;
      }
      await client.query(migration);
      await client.query('INSERT INTO filesure.schema_migrations(name, checksum) VALUES ($1, $2)', [name, checksum]);
      return true;
    });
    console.log(applied ? 'Applied ' + name : 'Already applied ' + name);
  }
});
