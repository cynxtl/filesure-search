import { parse } from 'csv-parse/sync';
import type { Company, CompanyCatalog } from '../src/companies.ts';

const expectedHeader = [
  'company_number',
  'name',
  'old_name',
  'state',
  'incorporated',
  'status',
  'paid_up_capital_inr',
];

const cinPattern = /^[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

interface CsvRecord {
  record: string[];
  info: { lines: number };
}

export function parseCompanies(source: string): CompanyCatalog {
  // The parser wraps each row in an info object when info is enabled.
  const parsed: unknown = parse(source, {
    bom: true,
    info: true,
    skip_empty_lines: true,
  });
  const [header, ...rows] = parsed as CsvRecord[];

  if (header?.record.length !== expectedHeader.length ||
      expectedHeader.some((column, index) => header.record[index] !== column)) {
    throw new Error(`Expected CSV header: ${expectedHeader.join(',')}`);
  }
  if (rows.length === 0) {
    throw new Error('No company records found');
  }

  const seenCins = new Set<string>();
  const states = new Set<string>();
  const statuses = new Set<string>();
  const companies: Company[] = [];

  for (const { record, info } of rows) {
    const [cin, name, formerName, state, incorporated, status, capital] = record;
    const line = info.lines;

    if (!cinPattern.test(cin)) {
      throw new Error(`Line ${line}: company_number must be a 21-character CIN`);
    }
    if (seenCins.has(cin)) {
      throw new Error(`Line ${line}: duplicate company_number ${cin}`);
    }
    for (const [field, value] of [['name', name], ['state', state], ['status', status]]) {
      if (!value.trim()) {
        throw new Error(`Line ${line}: ${field} is required`);
      }
    }
    const date = new Date(incorporated);
    if (!datePattern.test(incorporated) || Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== incorporated) {
      throw new Error(`Line ${line}: incorporated must be a valid YYYY-MM-DD date`);
    }
    const paidUpCapitalInr = Number(capital);
    if (!/^\d+$/.test(capital) || !Number.isSafeInteger(paidUpCapitalInr)) {
      throw new Error(`Line ${line}: paid_up_capital_inr must be a non-negative safe integer`);
    }

    seenCins.add(cin);
    states.add(state);
    statuses.add(status);
    companies.push({
      cin,
      name,
      formerName: formerName.trim() ? formerName : null,
      state,
      incorporated,
      status,
      paidUpCapitalInr,
    });
  }

  return {
    companies,
    states: [...states].sort(),
    statuses: [...statuses].sort(),
  };
}
