import { expect, it, vi } from 'vitest';
import { createCompanySearch } from '../search.ts';
import { createCompanyFilter } from '../filters.ts';
import type { Company } from '../companies.ts';
import { searchIndexed } from './retrieve.ts';

const company: Company = {
  cin: 'U91543WB1991PTC100411', name: 'Example Limited', formerName: null,
  state: 'West Bengal', status: 'Active', incorporated: '1991-10-04', paidUpCapitalInr: 47400000,
};
const row = {
  ...company, former_name: null, paid_up_capital_inr: String(company.paidUpCapitalInr),
};

function sessionWithCompany() {
  const query = vi.fn(async (sql: string, params?: unknown[]) => ({
    rows: sql.includes('FROM filesure.companies') &&
      (params?.[0] === company.cin || (Array.isArray(params?.[0]) && params[0].includes(company.cin)))
      ? [row] : [],
  }));
  return { query };
}

it('short-circuits blank and oversized queries before opening a snapshot', async () => {
  const db = sessionWithCompany();
  expect(await searchIndexed(db, ' ')).toEqual({ kind: 'blank' });
  expect(await searchIndexed(db, 'x'.repeat(161))).toEqual({ kind: 'too-long', maxLength: 160 });
  expect(db.query).not.toHaveBeenCalled();
});

it('looks up an exact CIN once and keeps its identity after filtering', async () => {
  const db = sessionWithCompany();
  const result = await searchIndexed(db, company.cin.toLowerCase());
  expect(result).toEqual({ kind: 'cin', exact: company, suggestions: [] });
  expect(db.query).toHaveBeenNthCalledWith(1, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  expect(db.query.mock.calls.map(([sql]) => sql.split(' ')[0])).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
  expect(createCompanyFilter([])(result, { state: 'Delhi' })).toMatchObject({
    kind: 'cin-exact', company: null, diagnostics: { kind: 'all-hidden', hiddenCount: 1 },
  });
});

it.each(['U91543WB199PTC100411', 'U91543WB1991PTCC100411', 'U91543WB199APT C100411', 'U19543WB1991PTC100411', 'U91543WB1991PTC10041\0'])(
  'matches exhaustive CIN suggestions for %s', async (input) => {
    const db = sessionWithCompany();
    expect(await searchIndexed(db, input)).toEqual(createCompanySearch([company])(input));
    expect(db.query.mock.calls.at(-2)?.[1]?.[0]).toContain(company.cin);
  },
);

it('rolls back a failed snapshot without returning partial results', async () => {
  const db = sessionWithCompany();
  db.query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('lookup failed'));
  await expect(searchIndexed(db, company.cin)).rejects.toThrow('lookup failed');
  expect(db.query).toHaveBeenLastCalledWith('ROLLBACK');
});

it('recovers a private suffix fragment through indexed core postings in one snapshot', async () => {
  const privateCompany = { ...company, name: 'Example Private Limited' };
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('search_terms')) return { rows: [{ term: 'example' }] };
      if (sql.includes('company_name_terms') && params?.[2] === 1) {
        return { rows: [{ ...row, name: privateCompany.name }] };
      }
      return { rows: [] };
    }),
  };
  const result = await searchIndexed(db, 'Example pr');
  expect(result).toEqual(createCompanySearch([privateCompany])('Example pr'));
  expect(result).toMatchObject({ kind: 'name', matches: [{ company: privateCompany, tier: 'partial' }] });
  expect(db.query).toHaveBeenNthCalledWith(1, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  expect(db.query).toHaveBeenLastCalledWith('COMMIT');
  const postingReads = db.query.mock.calls.filter(([sql]) => sql.includes('company_name_terms'));
  expect(postingReads.map(([, params]) => params?.[2])).toEqual([2, 1]);
});

it('uses the length-filtered vocabulary path without packing quadratic keys for a long token', async () => {
  const db = sessionWithCompany();
  const token = 'abcdefghijklmnopqrstuvwxyz'.repeat(5);
  expect(await searchIndexed(db, token)).toEqual({ kind: 'name', matches: [] });
  const lookup = db.query.mock.calls.find(([sql]) => sql.includes('search_term_keys'));
  expect(lookup?.[0]).toContain('eligible_long_tokens');
  expect(lookup?.[1]?.[1]).toEqual([]);
  expect(JSON.parse(String(lookup?.[1]?.[2]))).toEqual([{ token, edits: 2 }]);
});
