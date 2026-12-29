import { describe, expect, it, vi } from 'vitest';
import { assertDevelopmentTarget } from './db-connection.ts';
import { prepareCatalog, replaceCatalog, type SqlSession } from './catalog-import.ts';

const header = 'company_number,name,old_name,state,incorporated,status,paid_up_capital_inr';
const row = 'U91543WB1991PTC100411,Quillon Agro India Private Limited,Everline Foods Pvt Ltd,West Bengal,1991-10-04,Active,47400000';
const source = Buffer.from(header + '\n' + row + '\n');
const devEndpoint = 'ep-example-development-12345678';
const example = 'postgresql://fixture@' + devEndpoint + '.ap-southeast-1.aws.neon.tech/catalog?sslmode=require';

describe('development branch guard', () => {
  it('requires a separately confirmed direct Neon endpoint', () => {
    expect(() => assertDevelopmentTarget(example, devEndpoint)).not.toThrow();
    expect(() => assertDevelopmentTarget(example.replace('.ap-southeast-1', '.c-2.ap-southeast-1'), devEndpoint)).not.toThrow();
    expect(() => assertDevelopmentTarget(example, undefined)).toThrow(/confirm/i);
    expect(() => assertDevelopmentTarget(example, 'ep-example-other-12345678')).toThrow(/match/i);
    expect(() => assertDevelopmentTarget(example.replace(devEndpoint, devEndpoint + '-pooler'), devEndpoint)).toThrow(/direct/i);
  });

  it('rejects routing overrides and does not include connection details in errors', () => {
    expect(() => assertDevelopmentTarget(example + '&host=override.invalid', devEndpoint)).toThrow(/options/i);
    expect(() => assertDevelopmentTarget(example.replace('sslmode=require', 'sslmode=disable'), devEndpoint)).toThrow(/TLS/i);
    expect(() => assertDevelopmentTarget('invalid-input', devEndpoint)).toThrow(/^Invalid migration connection configuration\.$/);
  });
});

describe('catalog snapshot import', () => {
  it('preserves display values and creates independently labeled name postings', () => {
    const snapshot = prepareCatalog(source);
    expect(snapshot.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(snapshot.companies).toEqual([{
      cin: 'U91543WB1991PTC100411', name: 'Quillon Agro India Private Limited',
      former_name: 'Everline Foods Pvt Ltd', normalized_name: 'quillon agro india private limited',
      normalized_former_name: 'everline foods private limited', state: 'West Bengal', status: 'Active',
      incorporated: '1991-10-04', paid_up_capital_inr: 47400000,
    }]);
    expect(snapshot.postings).toContainEqual({ term: 'everline', cin: 'U91543WB1991PTC100411', field: 'former' });
    expect(snapshot.terms).toEqual(['agro', 'everline', 'foods', 'india', 'quillon']);
  });

  it('validates the complete snapshot before an import can begin', () => {
    expect(() => prepareCatalog(Buffer.from(header + '\n' + row + '\n' + row))).toThrow(/duplicate/);
  });

  it('serializes replacements and commits a complete import', async () => {
    const query = vi.fn<SqlSession['query']>().mockResolvedValue({ rows: [] });
    await replaceCatalog({ query }, prepareCatalog(source));
    const statements = query.mock.calls.map(([sql]) => sql.trim());
    expect(statements[0]).toBe('BEGIN');
    expect(statements[1]).toMatch(/pg_advisory_xact_lock/);
    expect(statements).toContain('DELETE FROM filesure.companies');
    expect(statements.some((sql) => sql.startsWith('INSERT INTO filesure.company_name_terms'))).toBe(true);
    expect(statements.at(-1)).toBe('COMMIT');
  });

  it('rolls back a failed write after company rows have been inserted', async () => {
    const failure = new Error('injected posting failure');
    const query = vi.fn<SqlSession['query']>().mockImplementation(async (sql) => {
      if (sql.includes('INSERT INTO filesure.company_name_terms')) throw failure;
      return { rows: [] };
    });
    await expect(replaceCatalog({ query }, prepareCatalog(source))).rejects.toBe(failure);
    const statements = query.mock.calls.map(([sql]) => sql.trim());
    expect(statements.some((sql) => sql.startsWith('INSERT INTO filesure.companies'))).toBe(true);
    expect(statements).not.toContain('COMMIT');
    expect(statements.at(-1)).toBe('ROLLBACK');
  });
});
