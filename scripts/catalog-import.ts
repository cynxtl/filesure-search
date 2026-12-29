import { createHash } from 'node:crypto';
import { normalizeName } from '../src/search.ts';
import { parseCompanies } from './parse-companies.ts';

export interface SqlSession {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

interface CompanyRow {
  cin: string;
  name: string;
  former_name: string | null;
  normalized_name: string;
  normalized_former_name: string | null;
  state: string;
  status: string;
  incorporated: string;
  paid_up_capital_inr: number;
}

interface Posting {
  term: string;
  cin: string;
  field: 'current' | 'former';
}

interface CatalogSnapshot {
  checksum: string;
  companies: CompanyRow[];
  terms: string[];
  postings: Posting[];
}

export function prepareCatalog(source: Uint8Array): CatalogSnapshot {
  const { companies } = parseCompanies(Buffer.from(source).toString('utf8'));
  const postings: Posting[] = [];
  const terms = new Set<string>();
  const rows = companies.sort((left, right) => left.cin.localeCompare(right.cin)).map((company) => {
    const current = normalizeName(company.name);
    const former = company.formerName ? normalizeName(company.formerName) : null;
    for (const term of current.tokens) {
      postings.push({ term, cin: company.cin, field: 'current' });
      terms.add(term);
    }
    for (const term of former?.tokens ?? []) {
      postings.push({ term, cin: company.cin, field: 'former' });
      terms.add(term);
    }
    return {
      cin: company.cin, name: company.name, former_name: company.formerName,
      normalized_name: current.normalized, normalized_former_name: former?.normalized ?? null,
      state: company.state, status: company.status, incorporated: company.incorporated,
      paid_up_capital_inr: company.paidUpCapitalInr,
    };
  });
  return {
    checksum: createHash('sha256').update(source).digest('hex'),
    companies: rows,
    terms: [...terms].sort(),
    postings,
  };
}

export async function transaction<T>(session: SqlSession, action: () => Promise<T>, begin = 'BEGIN'): Promise<T> {
  await session.query(begin);
  try {
    const result = await action();
    await session.query('COMMIT');
    return result;
  } catch (error) {
    await session.query('ROLLBACK');
    throw error;
  }
}

export const catalogLockKey = [887511, 1] as const;

export async function lockCatalog(session: SqlSession): Promise<void> {
  await session.query('SELECT pg_advisory_xact_lock($1, $2)', [...catalogLockKey]);
}

async function insertBatches<T>(session: SqlSession, sql: string, rows: readonly T[]): Promise<void> {
  const batchSize = 500;
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    await session.query(sql, [JSON.stringify(rows.slice(offset, offset + batchSize))]);
  }
}

export async function writeCatalogSnapshot(session: SqlSession, snapshot: CatalogSnapshot): Promise<void> {
  // DELETE preserves old snapshots for concurrent readers. The company FK cascades to name postings.
  await session.query('DELETE FROM filesure.companies');
  await session.query('DELETE FROM filesure.search_terms');
  await insertBatches(session, [
    'INSERT INTO filesure.companies SELECT * FROM jsonb_to_recordset($1::jsonb) AS incoming(',
    'cin text, name text, former_name text, normalized_name text, normalized_former_name text,',
    'state text, status text, incorporated date, paid_up_capital_inr bigint)',
  ].join(' '), snapshot.companies);
  await insertBatches(session,
    'INSERT INTO filesure.search_terms(term) SELECT value FROM jsonb_array_elements_text($1::jsonb)',
    snapshot.terms,
  );
  await insertBatches(session,
    'INSERT INTO filesure.company_name_terms(term, cin, field) SELECT term, cin, field FROM jsonb_to_recordset($1::jsonb) AS incoming(term text, cin text, field text)',
    snapshot.postings,
  );
}

export async function replaceCatalog(session: SqlSession, snapshot: CatalogSnapshot): Promise<void> {
  await transaction(session, async () => {
    await lockCatalog(session);
    await writeCatalogSnapshot(session, snapshot);
  });
}
