import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { Company } from '../src/companies.ts';
import { createCompanyFilter } from '../src/filters.ts';
import type { CompanyFilters } from '../src/filters.ts';
import { createCompanySearch, normalizeName } from '../src/search.ts';
import { indexedSearchSql, searchIndexed } from '../src/server/retrieve.ts';
import type { SqlSession } from '../src/server/sql-session.ts';
import { relevanceCases } from '../tests/fixtures/relevance-cases.ts';
import { prepareCatalog, replaceCatalog } from './catalog-import.ts';
import { DatabaseCommandError, runDatabaseCommand } from './db-connection.ts';
import { parseCompanies } from './parse-companies.ts';
import { catalogCsv, syntheticCatalog } from './generate-synthetic-companies.ts';

const source = await readFile(new URL('../companies.csv', import.meta.url));
const original = parseCompanies(source.toString('utf8')).companies;

const specialQueries = [
  ' ', 'x'.repeat(161), '!!', 'limited', 'man', 'Manthan', 'Manthan Argo', 'Everline Fods',
  'Mnathan Agro pr', 'manhtan agro pr', 'Manthan Agro Limited', 'a', 'pr', 'Pvt Lim', 'Girnr', 'Udayn',
  'mnthan argo', 'mnthan axgro', 'mqnthan aqrgo', 'Eerline Foxods Coastal', 'Mnathan argo', 'Eevrline fodos', 'Mnathan argo zqxvob', 'Fodo argo',
  'Bluepeak Inrfa India Private Limited', 'Manthn', 'Kaveryia Tradnig', 'xmantha', 'xmantha Trading',
  'U91543WB1991PTC10041\0', 'Kaveriya Trading Private Limited', 'Amberland Trading Limited', 'xamberlan Trading',
  'xamberlan Distribution', 'zzxvt Unrelated', 'Everline Fods irrelevant', "' OR 1=1 --",
];
const filtersToCheck: CompanyFilters[] = [
  {}, { state: 'Maharashtra' }, { status: 'Active' }, { state: 'Maharashtra', status: 'Active' },
];

function cinTypos(cin: string): string[] {
  return [cin.slice(0, 7) + cin.slice(8), cin.slice(0, 7) + 'Z' + cin.slice(7),
    cin.slice(0, 7) + '9' + cin.slice(8)];
}

function sample<T>(values: readonly T[], count: number): T[] {
  return Array.from({ length: Math.min(count, values.length) }, (_, i) => values[Math.floor(i * values.length / count)]);
}

async function compare(session: SqlSession, companies: Company[], queries: string[]) {
  const exhaustive = createCompanySearch(companies);
  const filter = createCompanyFilter(companies);
  let accepted = 0;
  let filterChecks = 0;
  const selectiveCandidates: number[] = [];
  const distinct = [...new Set(queries)];
  for (const query of distinct) {
    const expected = exhaustive(query);
    let candidates = 0;
    const actual = await searchIndexed({ async query(sql, params) {
      const result = await session.query(sql, params);
      if (sql === indexedSearchSql.companies) candidates += result.rows.length;
      return result;
    } }, query);
    if (expected.kind === 'name' && expected.matches.length > 0 && expected.matches.length <= 20) {
      selectiveCandidates.push(candidates);
    }
    // Deep comparison covers company values, CIN order, match tier and field, and suggestion payload.
    deepStrictEqual(actual, expected, 'Search parity for ' + JSON.stringify(query));
    if (expected.kind === 'name') accepted += expected.matches.length;
    if (expected.kind === 'cin') accepted += Number(Boolean(expected.exact)) + expected.suggestions.length;
    if (actual.kind !== 'blank' && actual.kind !== 'too-long') {
      for (const filters of filtersToCheck) {
        deepStrictEqual(filter(actual, filters), filter(expected, filters), 'Filter parity for ' + JSON.stringify(query));
        filterChecks++;
      }
    }
  }
  const sortedCandidates = selectiveCandidates.sort((a, b) => a - b);
  const selective = sortedCandidates.length ? {
    queries: sortedCandidates.length,
    candidatesP95: sortedCandidates[Math.ceil(.95 * sortedCandidates.length) - 1],
    candidatesMax: sortedCandidates.at(-1),
  } : null;
  console.log({ records: companies.length, queries: distinct.length, accepted, filterChecks, selective });
}

type Plan = {
  'Node Type': string;
  'Index Name'?: string;
  'Relation Name'?: string;
  'Index Cond'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  'Shared Hit Blocks'?: number;
  'Shared Read Blocks'?: number;
  Plans?: Plan[];
};

async function explain(session: SqlSession, label: string, sql: string, params: unknown[]) {
  const { rows } = await session.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql, params);
  const [{ Plan: plan }] = rows[0]['QUERY PLAN'] as { Plan: Plan }[];
  function summarize(node: Plan): string[] {
    const target = node['Index Name'] ?? node['Relation Name'];
    const entry = (target || node === plan) ? [
      node['Node Type'] + (target ? ' ' + target : '') + ' [' + node['Actual Rows'] + ' x ' + node['Actual Loops'] + ']',
    ] : [];
    return entry.concat(node.Plans?.flatMap(summarize) ?? []);
  }
  console.log(label + ': ' + summarize(plan).join('; ') +
    ' | shared blocks hit/read ' + (plan['Shared Hit Blocks'] ?? 0) + '/' + (plan['Shared Read Blocks'] ?? 0));
  return plan;
}

function scansCompanies(plan: Plan): boolean {
  return (plan['Relation Name'] === 'companies' && plan['Node Type'].includes('Seq Scan')) ||
    (plan.Plans?.some(scansCompanies) ?? false);
}

function hasIndexedPostingLookup(plan: Plan): boolean {
  return (plan['Index Name'] === 'company_name_terms_pkey' && Boolean(plan['Index Cond'])) ||
    (plan.Plans?.some(hasIndexedPostingLookup) ?? false);
}

async function inspect(session: SqlSession, selectiveCompany: Company, synthetic = false) {
  const cin = await explain(session, 'Exact CIN', indexedSearchSql.exactCin, [selectiveCompany.cin]);
  ok(!scansCompanies(cin), 'Exact CIN used a sequential catalog scan');
  const scenarios = [
    ['Selective exact name', selectiveCompany.name],
    ['Selective prefix', normalizeName(selectiveCompany.name).tokens[0].slice(0, -1)],
    ['Anchored transposition', 'Manthan Argo'],
    ['Broad brand', 'Manthan'],
    ['Near CIN', cinTypos(selectiveCompany.cin)[0]],
  ];
  if (synthetic) scenarios.push(['Common synthetic sector', 'Trading']);
  for (const [label, input] of scenarios) {
    const statements: { sql: string; params: unknown[] }[] = [];
    const capture: SqlSession = { query(sql, params) {
      if (params) statements.push({ sql, params });
      return session.query(sql, params);
    } };
    await searchIndexed(capture, input);
    for (const { sql, params } of statements) {
      const stage = sql === indexedSearchSql.companies ? 'companies'
        : sql === indexedSearchSql.vocabulary ? 'vocabulary' : 'CIN';
      const plan = await explain(session, label + ' / ' + stage, sql, params);
      if (label.startsWith('Selective') || label === 'Near CIN') {
        ok(!scansCompanies(plan), label + ' used a sequential catalog scan');
        if (stage === 'companies') {
          ok(hasIndexedPostingLookup(plan), label + ' did not use a term-constrained posting lookup');
        }
      }
    }
  }
}

async function checkTrigram(session: SqlSession, compareLabeled: boolean) {
  const { rows: [row] } = await session.query(
    "SELECT similarity('argo', 'agro') AS score, 'agro' % 'argo' AS present",
  );
  equal(row.present, false);
  const tip = await searchIndexed(session, 'Manthan Argo');
  ok(tip.kind === 'name' && tip.matches.length > 0);
  console.log('Default trigram loses anchored Argo to Agro (similarity ' + Number(row.score).toFixed(3) +
    '); deletion-key retrieval retains ' + tip.matches.length + ' ranked companies.');
  await explain(session, 'Trigram experiment', 'SELECT term FROM filesure.search_terms WHERE term % $1', ['argo']);
  if (!compareLabeled) return;

  const experimental: SqlSession = { async query(sql, params) {
    if (sql !== indexedSearchSql.vocabulary) return session.query(sql, params);
    // Keep exact and prefix lookup and substitute default trigram candidates for deletion keys.
    const literal = await session.query(sql, [params?.[0], []]);
    const trigram = await session.query([
      'SELECT DISTINCT term FROM jsonb_to_recordset($1::jsonb) AS q(token text)',
      'CROSS JOIN LATERAL (SELECT term FROM filesure.search_terms WHERE term % token OFFSET 0) AS trigram_terms',
    ].join(' '), [params?.[0]]);
    return { rows: [...new Set([...literal.rows, ...trigram.rows].map(({ term }) => term))].map((term) => ({ term })) };
  } };
  const exhaustive = createCompanySearch(original);
  const queries = [...new Set([...relevanceCases(original).map(({ query }) => query), 'Manthan Argo'])];
  let accepted = 0;
  let recovered = 0;
  let identical = 0;
  for (const query of queries) {
    const expected = exhaustive(query);
    const actual = await searchIndexed(experimental, query);
    if (expected.kind !== 'name' || actual.kind !== 'name') continue;
    const retrieved = new Set(actual.matches.map(({ company }) => company.cin));
    accepted += expected.matches.length;
    recovered += expected.matches.filter(({ company }) => retrieved.has(company.cin)).length;
    if (isDeepStrictEqual(expected, actual)) identical++;
  }
  console.log({ experiment: 'Default trigram', queries: queries.length, accepted, recovered, identical });
}

function groupedCin(cin: string): string {
  return [cin.slice(0, 6), cin.slice(6, 8), cin.slice(8, 12), cin.slice(12, 15), cin.slice(15)].join('-');
}

function suffixQueries(companies: Company[]): string[] {
  const forms = companies.flatMap(({ name, formerName }) => [name, formerName].flatMap((value) => {
    if (!value) return [];
    const form = normalizeName(value);
    return form.legalSuffix && form.tokens[0]?.length >= 6 && form.tokens[1]?.length >= 4 ? [form] : [];
  }));
  return sample(forms, 30).flatMap(({ tokens, legalSuffix }) => {
    const [brand, ...rest] = tokens;
    const fragments = legalSuffix === 'private limited' ? ['pr', 'pri', 'priv', 'pvt lim'] : ['li', 'lim'];
    return [brand, brand[0] + brand.slice(2), brand[0] + 'q' + brand.slice(2),
      brand[0] + brand[2] + brand[1] + brand.slice(3)]
      .flatMap((word) => fragments.map((suffix) => [word, ...rest, suffix].join(' ')));
  });
}

function originalQueries(all: boolean) {
  const records = all ? original : sample(original, 12);
  return [
    ...specialQueries, ...records.flatMap(({ name, formerName, cin }) => [name, formerName ?? name, cin, groupedCin(cin), ...cinTypos(cin)]),
    ...sample(records, 20).map(({ cin }) => groupedCin(cin).slice(0, -1)), ...suffixQueries(records),
    ...relevanceCases(original).filter((_, i) => all || i % 12 === 0).map(({ query }) => query),
  ];
}

function syntheticQueries(companies: Company[]) {
  const rare = companies.slice(600).filter(({ name }) => name.startsWith('Vela'));
  const aliases = companies.slice(600).filter(({ formerName }) => formerName);
  return [
    ...specialQueries, ...suffixQueries(sample(companies, 80)), 'Trading', 'Terranova Trading', 'Corvell', 'Corvellaaf Logistics', 'Omnicrest',
    ...sample(rare, 12).flatMap(({ name, cin }) => {
      const [brand] = name.split(' ');
      return [name, cin, brand.slice(0, -2), name.replace(brand, brand.slice(0, -2) + 'xz'),
        name.replace(brand, brand[0] + brand.slice(2)), ...cinTypos(cin)];
    }),
    ...sample(aliases, 8).map(({ formerName }) => formerName!),
  ];
}

async function runLocal(modulePath: string, sizes: string[]) {
  const { PGlite } = await import(pathToFileURL(resolve(modulePath, 'dist/index.js')).href);
  const { pg_trgm } = await import(pathToFileURL(resolve(modulePath, 'dist/contrib/pg_trgm.js')).href);
  const migrations = await Promise.all(['001_catalog.sql', '002_search_indexes.sql'].map((filename) =>
    readFile(new URL('../db/migrations/' + filename, import.meta.url), 'utf8')));
  for (const size of sizes.length ? sizes.map(Number) : [600, 10_000, 100_000]) {
    const target = new PGlite({ extensions: { pg_trgm } });
    try {
      await target.exec('CREATE SCHEMA filesure');
      for (const migration of migrations) await target.exec(migration);
      const companies = size === 600 ? original : syntheticCatalog(original, size);
      const snapshot = prepareCatalog(size === 600 ? source : Buffer.from(catalogCsv(companies)));
      await replaceCatalog(target, snapshot);
      await target.exec('ANALYZE');
      const { rows: [{ keys }] } = await target.query('SELECT count(*)::int AS keys FROM filesure.search_term_keys');
      console.log({ vocabulary: snapshot.terms.length, postings: snapshot.postings.length, keys, sha256: snapshot.checksum });
      await target.exec('CREATE EXTENSION pg_trgm; CREATE INDEX experimental_trgm ON filesure.search_terms USING gin (term gin_trgm_ops)');
      await target.exec('SET ROLE filesure_runtime');
      await compare(target, companies, size === 600 ? originalQueries(true) : syntheticQueries(companies));
      const sampleCompany = companies.find(({ name }) => name.startsWith('Vela')) ?? original[0];
      await inspect(target, sampleCompany, size !== 600);
      await checkTrigram(target, size === 600);
      if (size === 600) {
        await checkGlobalAmbiguity(target);
        await checkTransposedPairAmbiguity(target);
        await checkLongTokenRetrieval(target);
      }
    } finally {
      await target.close();
    }
  }
}

async function checkGlobalAmbiguity(target: SqlSession) {
  await target.query('RESET ROLE');
  const anchored = { ...original[0], name: 'Amberland Trading Limited', formerName: null };
  const competitor = { ...original[1], name: 'Other Holdings Limited', formerName: 'Amberlane Distribution Limited' };
  for (const companies of [[anchored], [anchored, competitor]]) {
    await replaceCatalog(target, prepareCatalog(Buffer.from(catalogCsv(companies))));
    await target.query('SET ROLE filesure_runtime');
    const result = await searchIndexed(target, 'xamberlan Trading');
    equal(result.kind === 'name' && result.matches.length, companies.length === 1 ? 1 : 0);
    await compare(target, companies, ['xamberlan Trading', 'xamberlan Distribution']);
    await target.query('RESET ROLE');
  }
}

async function checkTransposedPairAmbiguity(target: SqlSession) {
  const anchored = { ...original[0], name: 'Manthan Agro Private Limited', formerName: null };
  const competitor = { ...original[1], name: 'Ergo Logistics Limited', formerName: null };
  const competingPhrase = { ...original[2], name: 'Manthan Ergo Limited', formerName: null };
  const queries = ['Mnathan argo', 'mnthan argo'];
  for (const companies of [[anchored, competitor], [anchored, competingPhrase]]) {
    await replaceCatalog(target, prepareCatalog(Buffer.from(catalogCsv(companies))));
    await target.query('SET ROLE filesure_runtime');
    for (const query of queries) {
      const result = await searchIndexed(target, query);
      deepStrictEqual(result, companies.includes(competitor)
        ? { kind: 'name', matches: [], spellingSuggestion: 'manthan agro' }
        : { kind: 'name', matches: [] });
    }
    await compare(target, companies, queries);
    await target.query('RESET ROLE');
  }
}

async function checkLongTokenRetrieval(target: SqlSession) {
  const long = 'Aureliaquaternionsprototypingandregistrygroup';
  const companies = [
    { ...original[0], name: long + ' Bombay Private Limited', formerName: null },
    { ...original[1], formerName: 'Echovisionmultidisciplinaryregistryorganisation Coastal Limited' },
  ];
  await replaceCatalog(target, prepareCatalog(Buffer.from(catalogCsv(companies))));
  await target.query('SET ROLE filesure_runtime');
  await compare(target, companies, [
    long, long + ' Bombay Private Limited', long.slice(0, -1),
    long.replace('quaternions', 'quaternioms') + ' Bombay pr',
    'Echovisionmultidisciplinaryregistryorganisaton Coastal lim',
    long.slice(0, -2) + 'xz', 'abcdefghijklmnopqrstuvwxyz'.repeat(5), 'x'.repeat(160),
  ]);
  await target.query('RESET ROLE');
}

const [, , mode, ...args] = process.argv;
if (mode === '--local' && args[0]) {
  await runLocal(args[0], args.slice(1));
} else if (mode === '--neon') {
  await runDatabaseCommand(async (client) => {
    await client.query('SET ROLE filesure_runtime');
    try {
      await compare(client, original, originalQueries(false));
      await inspect(client, original[0]);
    } catch {
      throw new DatabaseCommandError('Indexed parity or query-plan assertion failed on the development database.');
    }
  });
} else {
  throw new Error('Pass --neon or --local <path-to-pglite-package> [sizes...]');
}
