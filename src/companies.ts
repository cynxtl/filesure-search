export interface Company {
  cin: string;
  name: string;
  formerName: string | null;
  state: string;
  incorporated: string;
  status: string;
  paidUpCapitalInr: number;
}

export interface CompanyCatalog {
  companies: Company[];
  states: string[];
  statuses: string[];
}

export function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function compareCompanies(left: Company, right: Company): number {
  return compareText(left.name, right.name) ||
    compareText(left.state, right.state) ||
    compareText(left.cin, right.cin);
}

export const CIN_SHAPE = 'LDDDDDLLDDDDLLLDDDDDD';

export function cinShape(value: string): string {
  return value.replace(/[A-Z]/g, 'L').replace(/[0-9]/g, 'D');
}

export const companyTypes = { PTC: 'Private limited', PLC: 'Public limited', other: 'Other company type' } as const;
export type CompanyType = keyof typeof companyTypes;

export function companyType(cin: string): CompanyType {
  const code = cin.slice(12, 15);
  return code === 'PTC' || code === 'PLC' ? code : 'other';
}
