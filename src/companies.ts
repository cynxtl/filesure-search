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

export const CIN_SHAPE = 'LDDDDDLLDDDDLLLDDDDDD';

export function cinShape(value: string): string {
  return value.replace(/[A-Z]/g, 'L').replace(/[0-9]/g, 'D');
}
