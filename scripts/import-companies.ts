import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { prepareCatalog, replaceCatalog } from './catalog-import.ts';
import { DatabaseCommandError, runDatabaseCommand } from './db-connection.ts';

await runDatabaseCommand(async (client) => {
  const { values } = parseArgs({ options: { file: { type: 'string', default: 'companies.csv' } } });
  const source = await readFile(values.file);
  let snapshot;
  try {
    snapshot = prepareCatalog(source);
  } catch (error) {
    const line = error instanceof Error ? /\bline (\d+)\b/i.exec(error.message)?.[1] : undefined;
    throw new DatabaseCommandError(line ? 'CSV validation failed at line ' + line + '.' : 'CSV validation failed. Check the headers and record values.');
  }
  await replaceCatalog(client, snapshot);
  console.log('Imported ' + snapshot.companies.length + ' companies, ' + snapshot.terms.length + ' terms, and ' +
    snapshot.postings.length + ' name postings. CSV SHA-256: ' + snapshot.checksum);
});
