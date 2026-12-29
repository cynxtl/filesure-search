import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCompanies } from './parse-companies.ts';

const header = 'company_number,name,old_name,state,incorporated,status,paid_up_capital_inr';
const row = 'U91543WB1991PTC100411,Quillon Agro India Private Limited,Everline Foods Pvt Ltd,West Bengal,1991-10-04,Active,47400000';

describe('parseCompanies', () => {
  it('preserves quoted display values, handles a blank former name, and derives filter options', () => {
    const result = parseCompanies([
      '\uFEFF' + header,
      'U26441RJ1988PLC100137,"Bluepeak, ""Infra"" India Limited",,Rajasthan,1988-03-18,Active,1500000',
      'U63241UP2023PTC100000,Chandika Textiles Private Limited,,Uttar Pradesh,2023-07-22,Strike Off,14200000',
      'U62539RJ2000PTC100822,Example Limited,,Rajasthan,2000-02-29,Active,0',
    ].join('\r\n'));

    expect(result.companies[0]).toEqual({
      cin: 'U26441RJ1988PLC100137',
      name: 'Bluepeak, "Infra" India Limited',
      formerName: null,
      state: 'Rajasthan',
      incorporated: '1988-03-18',
      status: 'Active',
      paidUpCapitalInr: 1500000,
    });
    expect(result.states).toEqual(['Rajasthan', 'Uttar Pradesh']);
    expect(result.statuses).toEqual(['Active', 'Strike Off']);
  });

  it('loads all 600 source records and preserves the supplied former name', () => {
    const source = readFileSync(new URL('../companies.csv', import.meta.url), 'utf8');
    const result = parseCompanies(source);

    expect(result.companies).toHaveLength(600);
    expect(result.states).toHaveLength(10);
    expect(result.statuses).toEqual(['Active', 'Amalgamated', 'Strike Off', 'Under Liquidation']);
    expect(result.companies.find(({ cin }) => cin === 'U91543WB1991PTC100411'))
      .toMatchObject({ name: 'Quillon Agro India Private Limited', formerName: 'Everline Foods Pvt Ltd' });
  });

  it('rejects an unexpected header with the expected fields', () => {
    expect(() => parseCompanies('company_number,name\nabc,Example'))
      .toThrow(/expected CSV header.*company_number.*paid_up_capital_inr/i);
  });

  it('rejects a row with missing columns and reports its line', () => {
    expect(() => parseCompanies([header, 'U91543WB1991PTC100411,Incomplete'].join('\n')))
      .toThrow(/line 2/i);
  });

  it('rejects malformed quoting and reports its line', () => {
    expect(() => parseCompanies([header, 'U91543WB1991PTC100411,"Unclosed'].join('\n')))
      .toThrow(/line 2/i);
  });

  it.each([
    [',Quillon Agro India Private Limited,Everline Foods Pvt Ltd,West Bengal,1991-10-04,Active,47400000', 'company_number'],
    [row.replace('U91543WB1991PTC100411', 'not-a-cin'), 'company_number'],
    [row.replace('Quillon Agro India Private Limited', ' '), 'name'],
    [row.replace('West Bengal', ''), 'state'],
    [row.replace('1991-10-04', '1991-02-29'), 'incorporated'],
    [row.replace('Active', ''), 'status'],
    [row.replace('47400000', '-1'), 'paid_up_capital_inr'],
    [row.replace('47400000', '9007199254740993'), 'paid_up_capital_inr'],
  ])('rejects invalid required fields in row %s', (invalidRow, field) => {
    expect(() => parseCompanies([header, invalidRow].join('\n')))
      .toThrow(new RegExp(`line 2.*${field}`, 'i'));
  });

  it('rejects a duplicate CIN and identifies the repeated row', () => {
    const duplicate = row.replace('Quillon Agro India Private Limited', 'Another company');

    expect(() => parseCompanies([header, row, duplicate].join('\n')))
      .toThrow(/line 3.*duplicate.*U91543WB1991PTC100411/i);
  });

  it('rejects a header without any records', () => {
    expect(() => parseCompanies(header)).toThrow(/no company records/i);
  });
});
