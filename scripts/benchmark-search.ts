import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeName } from '../src/search.ts';
import { indexedSearchSql } from '../src/server/retrieve.ts';
import { createSearchHandler } from '../src/server/search-handler.ts';
import { searchCatalog } from '../src/server/search-service.ts';
import type { SearchResponse } from '../src/search-api.ts';
import type { SqlSession } from '../src/server/sql-session.ts';
import { prepareCatalog, replaceCatalog } from './catalog-import.ts';
import { catalogCsv, syntheticCatalog } from './generate-synthetic-companies.ts';
import { parseCompanies } from './parse-companies.ts';

const source = await readFile(new URL('../companies.csv', import.meta.url));
const original = parseCompanies(source.toString('utf8')).companies;
const [, , modulePath, ...requestedSizes] = process.argv;
if (!modulePath) throw new Error('Pass the local PGlite package directory and optional sizes.');
const { PGlite } = await import(pathToFileURL(resolve(modulePath, 'dist/index.js')).href);
const migrations = await Promise.all(['001_catalog.sql', '002_search_indexes.sql'].map((name) =>
  readFile(new URL('../db/migrations/' + name, import.meta.url), 'utf8')));
const sizes = requestedSizes.length ? requestedSizes.map(Number) : [600, 10_000, 100_000];

type Observation = {
  elapsedMs: number; dbMs: number; candidates: number; accepted: number; visible: number; payloadBytes: number;
};
type Statement = { sql: string; params?: unknown[] };

function summary(samples: number[]) {
  const ordered = samples.slice().sort((a, b) => a - b);
  const percentile = (p: number) => Number(ordered[Math.ceil(p * ordered.length) - 1].toFixed(2));
  const middle = (ordered.length - 1) / 2;
  const median = Number(((ordered[Math.floor(middle)] + ordered[Math.ceil(middle)]) / 2).toFixed(2));
  return { median, p95: percentile(.95), max: percentile(1) };
}

type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string;
  'Actual Rows'?: number; 'Actual Loops'?: number; Plans?: PlanNode[] };

async function explain(session: SqlSession, statement: Statement) {
  const { rows: [row] } = await session.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + statement.sql, statement.params);
  const [{ Plan: root, 'Execution Time': executionMs }] = row['QUERY PLAN'] as { Plan: PlanNode; 'Execution Time': number }[];
  const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];
  const nodes = flatten(root);
  return {
    executionMs,
    indexes: [...new Set(nodes.flatMap((node) => node['Index Name'] ?? []))],
    sequentialRelations: nodes.filter((node) => node['Node Type'] === 'Seq Scan').map((node) => node['Relation Name']),
    postingRows: nodes.filter((node) => node['Relation Name'] === 'company_name_terms' &&
      !node['Node Type'].includes('Bitmap Index')).reduce((sum, node) =>
      sum + (node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 0), 0),
  };
}

async function storage(session: SqlSession) {
  const { rows } = await session.query([
    "SELECT relname, pg_total_relation_size(oid)::int AS total, pg_indexes_size(oid)::int AS indexes",
    "FROM pg_class WHERE relnamespace = 'filesure'::regnamespace AND relkind = 'r' ORDER BY relname",
  ].join(' '));
  const { rows: [meta] } = await session.query([
    "SELECT pg_database_size(current_database())::int AS database,",
    "(SELECT count(*)::int FROM filesure.search_term_keys) AS deletion_keys",
  ].join(' '));
  return { ...meta, catalogBytes: rows.reduce((sum, row) => sum + Number(row.total), 0), relations: rows };
}

console.log(JSON.stringify({ engine: 'PGlite local in-memory', node: process.version, cpu: cpus()[0]?.model, memory: totalmem() }));
for (const size of sizes) {
  const db = new PGlite();
  try {
    const bootStarted = performance.now();
    await db.exec('CREATE SCHEMA filesure');
    for (const migration of migrations) await db.exec(migration);
    const setupMs = performance.now() - bootStarted;
    const companies = size === original.length ? original : syntheticCatalog(original, size);
    const csv = size === original.length ? source : Buffer.from(catalogCsv(companies));
    const repeat = size === original.length ? source : Buffer.from(catalogCsv(syntheticCatalog(original, size)));
    const prepareStarted = performance.now();
    const snapshot = prepareCatalog(csv);
    const prepareMs = performance.now() - prepareStarted;
    if (snapshot.companies.length !== size || createHash('sha256').update(repeat).digest('hex') !== snapshot.checksum) {
      throw new Error('Synthetic catalog is not reproducible.');
    }
    const importStarted = performance.now();
    await replaceCatalog(db, snapshot);
    const importMs = performance.now() - importStarted;
    const analyzeStarted = performance.now();
    await db.exec('ANALYZE');
    const analyzeMs = performance.now() - analyzeStarted;
    console.log(JSON.stringify({ size, csvBytes: csv.length, checksum: snapshot.checksum, setupMs, prepareMs, importMs,
      analyzeMs, vocabulary: snapshot.terms.length, postings: snapshot.postings.length, storage: await storage(db) }));
    await db.exec('SET ROLE filesure_runtime');

    const rare = companies.find(({ name }) => name.startsWith('Vela')) ?? original[0];
    const prefix = normalizeName(rare.name).tokens[0].slice(0, -1);
    const broad = size === original.length ? 'Manthan' : 'Trading';
    const scenarios = [
      { name: 'exact-cin', q: rare.cin },
      { name: 'selective-prefix', q: prefix },
      { name: 'selective-full-name-with-common-word', q: rare.name },
      { name: 'broad', q: broad },
      { name: 'broad-faceted-sorted', q: broad, filters: { state: 'Maharashtra', status: 'Active', type: 'PTC',
        capitalMin: '500000', sort: 'capital-desc' } },
    ];
    let dbMs = 0;
    let candidates = 0;
    const statements: Statement[] = [];
    const session: SqlSession = { async query(sql, params) {
      const start = performance.now();
      try {
        const result = await db.query(sql, params);
        if (sql === indexedSearchSql.companies || sql === indexedSearchSql.exactCin || sql === indexedSearchSql.cinNeighbors) {
          candidates += result.rows.length;
        }
        if (params) statements.push({ sql, params });
        return result;
      } finally {
        dbMs += performance.now() - start;
      }
    } };
    const handle = createSearchHandler((input) => searchCatalog(session, input));
    const measurements = scenarios.map(() => [] as Observation[]);
    // Two complete rounds warm up each case. Then measure 20 interleaved rounds.
    for (let round = -2; round < 20; round++) {
      for (const [index, scenario] of scenarios.entries()) {
        dbMs = 0;
        candidates = 0;
        statements.length = 0;
        const params = new URLSearchParams({ q: scenario.q, ...scenario.filters });
        const start = performance.now();
        const response = await handle(new Request('http://localhost/api/search?' + params));
        const payload = await response.text();
        const elapsedMs = performance.now() - start;
        if (!response.ok) throw new Error('Local benchmark returned ' + response.status);
        const { result, pagination } = JSON.parse(payload) as SearchResponse;
        if (round < 0) continue;
        measurements[index].push({ elapsedMs, dbMs, candidates,
          accepted: 'diagnostics' in result ? result.diagnostics.totalCount : 0,
          visible: pagination.total, payloadBytes: Buffer.byteLength(payload) });
        if (round === 19 && scenario.name !== 'broad-faceted-sorted') {
          console.log(JSON.stringify({ size, scenario: scenario.name,
            plans: await Promise.all(statements.map((statement) => explain(db, statement))) }));
        }
      }
    }
    for (const [index, scenario] of scenarios.entries()) {
      const runs = measurements[index];
      console.log(JSON.stringify({ size, scenario: scenario.name, input: scenario, requests: runs.length,
        elapsedMs: summary(runs.map((run) => run.elapsedMs)), dbMs: summary(runs.map((run) => run.dbMs)),
        nonDbMs: summary(runs.map((run) => run.elapsedMs - run.dbMs)),
        candidates: runs[0].candidates, accepted: runs[0].accepted, visible: runs[0].visible,
        payloadBytes: runs[0].payloadBytes, samples: runs }));
    }
  } finally {
    await db.close();
  }
}
