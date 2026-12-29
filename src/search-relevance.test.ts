import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCompanies } from '../scripts/parse-companies.ts';
import type { Company } from './companies.ts';
import { isWithinTwoEdits } from './edit-distance.ts';
import { createCompanySearch } from './search.ts';

const { companies } = parseCompanies(readFileSync(new URL('../companies.csv', import.meta.url), 'utf8'));
const search = createCompanySearch(companies);

function company(id: string, name: string): Company {
  return { cin: 'U12345DL2000PTC' + id, name, formerName: null, state: 'Delhi', status: 'Active', incorporated: '2000-01-01', paidUpCapitalInr: 0 };
}

describe('two-edit spelling fallback', () => {
  it('offers a correction without presenting unanchored suggestions as ranked companies', () => {
    expect(search('xmantha')).toEqual({ kind: 'name', matches: [], spellingSuggestion: 'manthan' });
    expect(search('zorchidal')).toEqual({ kind: 'name', matches: [], spellingSuggestion: 'orchidale' });
  });

  it.each(['zbluepea Infra India Private Limited', 'Bllueppeak Infra India Private Limited'])(
    'uses exact context to rank matches for %s',
    (query) => {
      const result = search(query);
      if (result.kind !== 'name') throw new Error('Expected name results');
      expect(result.matches[0]).toMatchObject({ company: { cin: 'U20298TN2003PTC150690' }, tier: 'fuzzy' });
      expect(result.matches.every(({ matchedName }) => /^Bluepeak Infra.*India/.test(matchedName))).toBe(true);
    },
  );

  it('preserves a former-name explanation after an anchored correction', () => {
    const result = search('zeverlin Foods');
    if (result.kind !== 'name') throw new Error('Expected name results');
    expect(result.matches[0]).toMatchObject({
      company: { cin: 'U91543WB1991PTC100411' }, field: 'former', matchedName: 'Everline Foods Pvt Ltd', tier: 'fuzzy',
    });
  });

  it('abstains when multiple spellings fit the same query', () => {
    const lookup = createCompanySearch([
      company('000001', 'Amberland Trading Limited'),
      company('000002', 'Amberlane Trading Limited'),
    ]);
    expect(lookup('xamberlan')).toEqual({ kind: 'name', matches: [] });
    expect(lookup('xamberlan Trading')).toEqual({ kind: 'name', matches: [] });
  });

  it('requires exact context and keeps unrelated words and short queries out', () => {
    expect(search('xmantha Trad')).toEqual({ kind: 'name', matches: [] });
    expect(search('xmantha Trading Zqxvob')).toEqual({ kind: 'name', matches: [] });
    expect(search('xmanth')).toEqual({ kind: 'name', matches: [] });
  });

  it('keeps regular matching ahead of fallback results', () => {
    const literal = company('000001', 'Xmantha Trading Limited');
    const result = createCompanySearch([...companies, literal])('Xmantha Trading Limited');
    if (result.kind !== 'name') throw new Error('Expected name results');
    expect(result.matches.map(({ company }) => company.cin)).toContain(literal.cin);
    expect(result.matches.some(({ company }) => company.name.startsWith('Manthan'))).toBe(false);
  });
});

describe('bounded spelling distance', () => {
  it('counts insertions, deletions, substitutions and adjacent swaps', () => {
    expect(isWithinTwoEdits('zbluepea', 'bluepeak')).toBe(true);
    expect(isWithinTwoEdits('goldefnied', 'goldenfield')).toBe(true); // Insertion and adjacent swap.
    expect(isWithinTwoEdits('abxxef', 'abcdef')).toBe(true);
    expect(isWithinTwoEdits('abxxfz', 'abcdef')).toBe(false);
    expect(isWithinTwoEdits('abc', 'abcdef')).toBe(false);
  });
});
