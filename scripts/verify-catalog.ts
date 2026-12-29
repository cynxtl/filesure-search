import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { catalogLockKey, lockCatalog, prepareCatalog, transaction, writeCatalogSnapshot, type SqlSession } from './catalog-import.ts';
import { connectToDevelopment, DatabaseCommandError, runDatabaseCommand } from './db-connection.ts';

type Snapshot = ReturnType<typeof prepareCatalog>;

async function verifyRows(session: SqlSession, snapshot: Snapshot): Promise<void> {
  const { rows } = await session.query(
    'SELECT cin, name, former_name, normalized_name, normalized_former_name, state, status, incorporated::text, paid_up_capital_inr::text FROM filesure.companies ORDER BY cin COLLATE "C"',
  );
  const actual = rows.map((row) => ({ ...row, paid_up_capital_inr: Number(row.paid_up_capital_inr) }));
  const expected = [...snapshot.companies].sort((left, right) => left.cin < right.cin ? -1 : left.cin > right.cin ? 1 : 0);
  if (!isDeepStrictEqual(actual, expected)) throw new DatabaseCommandError('Stored company values differ from the CSV snapshot.');

  const terms = await session.query('SELECT term FROM filesure.search_terms ORDER BY term COLLATE "C"');
  const postings = await session.query('SELECT term, cin, field FROM filesure.company_name_terms');
  const ordered = (entries: readonly Record<string, unknown>[]) =>
    entries.map(({ term, cin, field }) => JSON.stringify([term, cin, field])).sort();
  if (!isDeepStrictEqual(terms.rows.map(({ term }) => term), snapshot.terms) ||
      !isDeepStrictEqual(ordered(postings.rows), ordered(snapshot.postings.map(({ term, cin, field }) => ({ term, cin, field }))))) {
    throw new DatabaseCommandError('Stored search terms or name postings differ from the CSV snapshot.');
  }
}

function hasSqlState(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

await runDatabaseCommand(async (client) => {
  const original = prepareCatalog(await readFile(new URL('../companies.csv', import.meta.url)));
  await transaction(client, async () => {
    await client.query('SET LOCAL ROLE filesure_runtime');
    await verifyRows(client, original);
    const { rows: [privileges] } = await client.query([
      "SELECT current_user = 'filesure_runtime' AS reader,",
      "has_schema_privilege(current_user, 'filesure', 'CREATE') AS can_create,",
      "EXISTS (SELECT 1 FROM unnest(ARRAY['companies', 'search_terms', 'company_name_terms']) AS t(name)",
      "WHERE has_table_privilege(current_user, 'filesure.' || name, 'INSERT, UPDATE, DELETE, TRUNCATE')) AS can_write",
    ].join(' '));
    if (!privileges.reader || privileges.can_write || privileges.can_create) {
      throw new DatabaseCommandError('The runtime role has unexpected privileges.');
    }
  }, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  console.log('Verified all ' + original.companies.length + ' CSV records and derived terms through the runtime role.');

  try {
    await transaction(client, async () => {
      await client.query('SET LOCAL ROLE filesure_runtime');
      await client.query('UPDATE filesure.companies SET status = status WHERE false');
      throw new DatabaseCommandError('The runtime role unexpectedly accepted an update.');
    });
  } catch (error) {
    if (!hasSqlState(error, '42501')) throw error;
  }
  console.log('Verified that the runtime role cannot update the catalog.');

  const replacement = prepareCatalog(Buffer.from([
    'company_number,name,old_name,state,incorporated,status,paid_up_capital_inr',
    'U91543WB1991PTC100411,Rollback Verification Limited,Former Diagnostic Limited,West Bengal,1991-10-04,Active,47400000',
  ].join('\n')));
  const observer = await connectToDevelopment();
  try {
    try {
      await transaction(client, async () => {
        await lockCatalog(client);
        await writeCatalogSnapshot(client, replacement);
        await verifyRows(client, replacement);
        await transaction(observer, async () => {
          const { rows: [lock] } = await observer.query('SELECT pg_try_advisory_xact_lock($1, $2) AS acquired', [...catalogLockKey]);
          if (lock.acquired) throw new DatabaseCommandError('An overlapping import acquired the migration and import lock.');
          await observer.query('SET LOCAL ROLE filesure_runtime');
          await verifyRows(observer, original);
        }, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await client.query('INSERT INTO filesure.search_terms(term) VALUES ($1)', [replacement.terms[0]]);
        throw new DatabaseCommandError('Expected a duplicate-term failure during rollback verification.');
      });
    } catch (error) {
      if (!hasSqlState(error, '23505')) throw error;
    }
  } finally {
    await observer.end();
  }
  await transaction(client, () => verifyRows(client, original), 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  console.log('Verified that a concurrent reader saw the original catalog and a competing import could not acquire its lock.');
  console.log('Verified that a failed replacement rolled back company updates, removals, terms, and postings.');
});
