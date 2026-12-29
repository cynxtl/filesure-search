import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseCompanies } from './parse-companies.ts';

const source = new URL('../companies.csv', import.meta.url);
const output = new URL('../public/companies.json', import.meta.url);

try {
  const catalog = parseCompanies(await readFile(source, 'utf8'));
  await mkdir(new URL('.', output), { recursive: true });
  await writeFile(output, JSON.stringify(catalog) + '\n', 'utf8');
  console.log(`Prepared ${catalog.companies.length} companies in public/companies.json`);
} catch (error) {
  console.error('Company data preparation failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
